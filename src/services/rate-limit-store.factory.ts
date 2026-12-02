import { RateLimitStore } from './rate-limit-store.interface';
import { defaultMemoryStore, MemoryRateLimitStore } from './memory-rate-limit-store';
import { RedisRateLimitStore, RedisStoreOptions } from './redis-rate-limit-store';
import { config } from '../config';

export type RateLimitBackendType = 'memory' | 'redis';

export const SUPPORTED_RATE_LIMIT_BACKENDS: readonly string[] = ['memory', 'redis'];

let defaultRedisStore: RedisRateLimitStore | null = null;

/**
 * Resolves the configured rate-limiting store backend.
 * Fails fast with an explicit error if an unsupported backend is requested,
 * preventing silent fallback to single-process in-memory counters in clustered environments.
 *
 * @param backend Name of backend (from configuration / environment)
 * @param options Optional custom Redis options
 * @returns Instantiated RateLimitStore
 */
export function resolveRateLimitStore(backend: string = 'memory', options?: RedisStoreOptions): RateLimitStore {
  const normalized = backend.trim().toLowerCase();

  if (normalized === 'memory') {
    return defaultMemoryStore;
  }

  if (normalized === 'redis') {
    if (options) {
      return new RedisRateLimitStore(options);
    }
    if (!defaultRedisStore) {
      const redisConfig = config.rateLimiting?.redis;
      defaultRedisStore = new RedisRateLimitStore({
        host: redisConfig?.host,
        port: redisConfig?.port,
        password: redisConfig?.password,
        tls: redisConfig?.tls,
        keyPrefix: redisConfig?.keyPrefix,
        connectTimeoutMs: redisConfig?.connectTimeoutMs,
        commandTimeoutMs: redisConfig?.commandTimeoutMs,
      });
    }
    return defaultRedisStore;
  }

  // Explicit failure: never silently degrade to in-memory when unsupported distributed store requested
  throw new Error(
    `[RATE_LIMIT_CONFIG_ERROR] Unsupported rate limit storage backend: '${backend}'. ` +
    `Supported backends in this release: [${SUPPORTED_RATE_LIMIT_BACKENDS.join(', ')}]. ` +
    `Deploying multiple application replicas requires provisioning an atomic shared store (such as Redis) ` +
    `and configuring RATE_LIMIT_STORE=redis.`
  );
}

/**
 * Creates an isolated in-memory store (primarily for unit tests).
 */
export function createMemoryRateLimitStore(): MemoryRateLimitStore {
  return new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
}

/**
 * Creates an isolated Redis rate limit store (for testing or dedicated instances).
 */
export function createRedisRateLimitStore(options: RedisStoreOptions = {}): RedisRateLimitStore {
  return new RedisRateLimitStore(options);
}

/**
 * Safely disconnects and resets the default Redis store singleton.
 * Used during application shutdown and test teardown.
 */
export async function closeDefaultRedisStore(): Promise<void> {
  if (defaultRedisStore) {
    await defaultRedisStore.disconnect();
    defaultRedisStore = null;
  }
}
