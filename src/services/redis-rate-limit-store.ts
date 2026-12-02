import Redis, { RedisOptions } from 'ioredis';
import { RateLimitRecord, RateLimitStore } from './rate-limit-store.interface';
import { logger } from '../utils/logger';

export interface RedisStoreOptions {
  /** Existing ioredis client or compatible test double */
  client?: any;
  /** Redis host (default: '127.0.0.1') */
  host?: string;
  /** Redis port (default: 6379) */
  port?: number;
  /** Redis password (optional) */
  password?: string;
  /** Enable TLS (default: false) */
  tls?: boolean;
  /** Key prefix namespace for rate limit keys (default: 'wm:rl:') */
  keyPrefix?: string;
  /** Bounded connection timeout in ms (default: 3000ms) */
  connectTimeoutMs?: number;
  /** Bounded command timeout in ms (default: 2000ms) */
  commandTimeoutMs?: number;
  /** Maximum reconnection retries per request (default: 1 for fast fail-closed) */
  maxRetriesPerRequest?: number;
  /** Custom clock function for deterministic testing */
  getTime?: () => number;
}

/**
 * Lua script to atomically increment the rate limit counter and anchor the window.
 *
 * ALGORITHM:
 * KEYS[1]: Full rate limit key
 * ARGV[1]: windowMs (window duration in milliseconds)
 * ARGV[2]: now (current timestamp in milliseconds)
 *
 * Returns: [current_count, reset_time_ms]
 */
const INCREMENT_LUA_SCRIPT = `
local r = redis.call('HGET', KEYS[1], 'r')
local now = tonumber(ARGV[2])
local windowMs = tonumber(ARGV[1])
local count
local resetTime

if r == false or r == nil or now > tonumber(r) then
    count = 1
    resetTime = now + windowMs
    redis.call('HSET', KEYS[1], 'c', count, 'r', resetTime)
    local ttl = math.max(1, resetTime - now)
    redis.call('PEXPIRE', KEYS[1], ttl)
    return {count, resetTime}
else
    count = redis.call('HINCRBY', KEYS[1], 'c', 1)
    resetTime = tonumber(r)
    return {count, resetTime}
end
`;

/**
 * Redis-backed distributed rate limit store.
 *
 * Guarantees atomic counter updates across multiple Node.js application instances
 * using an atomic Redis Lua script.
 *
 * SAFETY & SECURITY POLICIES:
 * 1. Atomicity: Increments, window initialization, and TTL setting occur in a single atomic Lua script.
 * 2. Fail-Closed Integration: If Redis is unavailable or times out, errors are thrown directly to the
 *    calling middleware, triggering fail-closed HTTP 503 rather than silently falling back to local memory.
 * 3. Namespace Isolation: Prepends a strict keyPrefix ('wm:rl:') to isolate rate limit keys.
 * 4. Bounded Latency: Sets explicit connection and command timeouts to avoid hanging HTTP requests.
 */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly client: any;
  private readonly keyPrefix: string;
  private readonly getTime: () => number;
  private readonly ownsClient: boolean;

  constructor(options: RedisStoreOptions = {}) {
    this.keyPrefix = options.keyPrefix ?? 'wm:rl:';
    this.getTime = options.getTime || Date.now;

    if (options.client) {
      this.client = options.client;
      this.ownsClient = false;
    } else {
      const redisOptions: RedisOptions = {
        host: options.host || '127.0.0.1',
        port: options.port || 6379,
        password: options.password || undefined,
        connectTimeout: options.connectTimeoutMs ?? 3000,
        commandTimeout: options.commandTimeoutMs ?? 2000,
        maxRetriesPerRequest: options.maxRetriesPerRequest ?? 1,
        enableOfflineQueue: false, // Fail fast when disconnected to allow fail-closed middleware handling
        lazyConnect: true,
      };

      if (options.tls) {
        redisOptions.tls = {};
      }

      this.client = new Redis(redisOptions);
      this.ownsClient = true;

      // Handle connection error events to prevent unhandled process crashes
      this.client.on('error', (err: Error) => {
        logger.error(
          { event: 'REDIS_CONNECTION_ERROR', error: err.message },
          `RedisRateLimitStore connection error: ${err.message}`
        );
      });
    }
  }

  /**
   * Ensures the underlying ioredis client is connected when lazyConnect is true.
   */
  private async ensureConnected(): Promise<void> {
    if (this.ownsClient && this.client && typeof this.client.connect === 'function' && this.client.status === 'wait') {
      await this.client.connect();
    }
  }

  /**
   * Prepend the rate limit namespace prefix to user/route keys.
   */
  private formatKey(rawKey: string): string {
    return `${this.keyPrefix}${rawKey}`;
  }

  /**
   * Atomically records an attempt for the given key and returns the updated record.
   */
  public async increment(key: string, windowMs: number): Promise<RateLimitRecord> {
    const fullKey = this.formatKey(key);
    const now = this.getTime();

    try {
      await this.ensureConnected();
      const result = await this.client.eval(INCREMENT_LUA_SCRIPT, 1, fullKey, windowMs, now);
      if (!Array.isArray(result) || result.length < 2) {
        throw new Error(`Unexpected Redis Lua result format: ${JSON.stringify(result)}`);
      }

      return {
        count: Number(result[0]),
        resetTime: Number(result[1]),
      };
    } catch (err: any) {
      logger.error(
        {
          event: 'REDIS_RATE_LIMIT_INCREMENT_ERROR',
          key: fullKey,
          error: err?.message,
        },
        `Failed to execute atomic rate limit increment in Redis: ${err?.message}`
      );
      throw err;
    }
  }

  /**
   * Resets all rate limit keys matching the configured prefix.
   */
  public async reset(): Promise<void> {
    try {
      await this.ensureConnected();
      const pattern = `${this.keyPrefix}*`;
      const keys = await this.client.keys(pattern);
      if (keys && keys.length > 0) {
        await this.client.del(...keys);
      }
    } catch (err: any) {
      logger.error(
        { event: 'REDIS_RATE_LIMIT_RESET_ERROR', error: err?.message },
        `Failed to reset rate limit keys in Redis: ${err?.message}`
      );
      throw err;
    }
  }

  /**
   * Returns the count of all keys currently managed under this store's prefix.
   */
  public async size(): Promise<number> {
    try {
      await this.ensureConnected();
      const keys = await this.client.keys(`${this.keyPrefix}*`);
      return keys ? keys.length : 0;
    } catch (err: any) {
      logger.error({ event: 'REDIS_RATE_LIMIT_SIZE_ERROR', error: err?.message }, 'Failed to get Redis key size');
      throw err;
    }
  }

  /**
   * Returns the count of active (unexpired) keys under this store's prefix.
   */
  public async activeSize(now: number = this.getTime()): Promise<number> {
    try {
      await this.ensureConnected();
      const keys = await this.client.keys(`${this.keyPrefix}*`);
      if (!keys || keys.length === 0) return 0;

      let activeCount = 0;
      for (const k of keys) {
        const r = await this.client.hget(k, 'r');
        if (r && Number(r) >= now) {
          activeCount++;
        }
      }
      return activeCount;
    } catch (err: any) {
      logger.error({ event: 'REDIS_RATE_LIMIT_ACTIVE_SIZE_ERROR', error: err?.message }, 'Failed to get Redis active size');
      throw err;
    }
  }

  /**
   * Scans and purges any keys whose resetTime has passed.
   * (Redis TTL naturally handles eviction, but this supports interface compatibility).
   */
  public async cleanup(now: number = this.getTime()): Promise<number> {
    try {
      await this.ensureConnected();
      const keys = await this.client.keys(`${this.keyPrefix}*`);
      if (!keys || keys.length === 0) return 0;

      let purged = 0;
      for (const k of keys) {
        const r = await this.client.hget(k, 'r');
        if (r && Number(r) < now) {
          await this.client.del(k);
          purged++;
        }
      }
      return purged;
    } catch (err: any) {
      logger.error({ event: 'REDIS_RATE_LIMIT_CLEANUP_ERROR', error: err?.message }, 'Failed to run Redis cleanup');
      throw err;
    }
  }

  /**
   * Disconnects the Redis connection if owned by this store.
   */
  public async disconnect(): Promise<void> {
    if (this.ownsClient && this.client) {
      try {
        if (this.client.status === 'ready' || this.client.status === 'connecting') {
          await this.client.quit();
        } else {
          this.client.disconnect();
        }
      } catch {
        this.client.disconnect();
      }
    }
  }
}
