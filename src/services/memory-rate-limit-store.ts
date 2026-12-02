import { RateLimitRecord, RateLimitStore } from './rate-limit-store.interface';

export interface MemoryStoreOptions {
  /** Interval in ms for periodic background sweeping of expired keys (0 to disable auto-sweep) */
  cleanupIntervalMs?: number;
  /** Custom clock function for deterministic testing */
  getTime?: () => number;
}

/**
 * In-memory rate-limit store implementation using a fixed window anchored to the first request.
 * Atomic within a single Node.js event-loop process.
 *
 * ALGORITHM & WINDOW SEMANTICS:
 * When a key is first accessed (or accessed after its previous resetTime has passed),
 * a window is established with count = 1 and resetTime = now + windowMs.
 * Subsequent requests within that window increment the count. Once now > resetTime,
 * a fresh window begins with count = 1.
 *
 * NOTE ON BOUNDARY BURSTS:
 * Because the window is anchored to the initial request and resets at resetTime,
 * a client can issue up to maxRequests near the end of one window and another
 * maxRequests at the start of the next window (a burst of 2x maxRequests across
 * the boundary). This is an intentional design trade-off prioritizing O(1) memory
 * and O(1) execution time over the sliding-log memory overhead.
 *
 * NOTE ON MULTI-INSTANCE DEPLOYMENTS:
 * This store maintains state strictly local to one Node.js process. In clustered
 * or horizontally scaled multi-container environments, each container will maintain
 * its own independent counters. Horizontal scaling requires replacing this store
 * with an atomic distributed store (e.g., Redis).
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly store: Map<string, RateLimitRecord> = new Map();
  private readonly getTime: () => number;
  private cleanupTimer?: NodeJS.Timeout;

  constructor(options: MemoryStoreOptions = {}) {
    this.getTime = options.getTime || Date.now;

    const interval = options.cleanupIntervalMs ?? 60_000;
    if (interval > 0) {
      this.cleanupTimer = setInterval(() => {
        this.cleanup();
      }, interval);
      // unref() ensures the background cleanup timer does not block process termination or test exits
      if (this.cleanupTimer.unref) {
        this.cleanupTimer.unref();
      }
    }
  }

  /**
   * Records an attempt and returns the updated count and reset timestamp.
   * State mutation is atomic within the single-threaded Node.js event loop.
   */
  public increment(key: string, windowMs: number): RateLimitRecord {
    const now = this.getTime();
    let record = this.store.get(key);

    if (!record || now > record.resetTime) {
      record = {
        count: 1,
        resetTime: now + windowMs,
      };
      this.store.set(key, record);
    } else {
      record.count += 1;
    }

    return {
      count: record.count,
      resetTime: record.resetTime,
    };
  }

  /**
   * Resets all stored counters.
   */
  public reset(): void {
    this.store.clear();
  }

  /**
   * Cleans up expired entries to prevent unbounded memory growth.
   * Guarantees active entries (resetTime >= now) are never evicted prematurely.
   *
   * @param now Current timestamp in milliseconds
   * @returns Number of expired keys purged
   */
  public cleanup(now: number = this.getTime()): number {
    let purgedCount = 0;
    for (const [key, record] of this.store.entries()) {
      if (now > record.resetTime) {
        this.store.delete(key);
        purgedCount += 1;
      }
    }
    return purgedCount;
  }

  /**
   * Returns the total count of key entries currently held in the in-memory map
   * (including entries that have expired but have not yet been purged by cleanup()).
   */
  public size(): number {
    return this.store.size;
  }

  /**
   * Returns the count of currently active (unexpired) entries in the store.
   *
   * @param now Current timestamp in milliseconds (defaults to this.getTime())
   */
  public activeSize(now: number = this.getTime()): number {
    let active = 0;
    for (const record of this.store.values()) {
      if (now <= record.resetTime) {
        active += 1;
      }
    }
    return active;
  }

  /**
   * Stops the background cleanup timer.
   */
  public destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
  }
}

// Global default singleton instance for default application use
export const defaultMemoryStore = new MemoryRateLimitStore();
