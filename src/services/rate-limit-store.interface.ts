/**
 * Rate Limiter Storage Interface
 *
 * Provides a typed abstraction for rate limiting backends (in-memory, Redis, Memcached)
 * enabling interchangeable storage without altering rate limiting policies or route middleware.
 */

export interface RateLimitRecord {
  /** Total requests recorded within the current window */
  count: number;
  /** Timestamp in epoch milliseconds when the current window resets */
  resetTime: number;
}

export interface RateLimitStore {
  /**
   * Atomically records an attempt for the given key and returns the updated record.
   * If the key does not exist or has expired, a new window is started.
   *
   * @param key Unique rate limiting key (e.g. route + IP or route + tenant + user)
   * @param windowMs Time window duration in milliseconds
   */
  increment(key: string, windowMs: number): Promise<RateLimitRecord> | RateLimitRecord;

  /**
   * Clears all entries in the store. Primarily used in testing and maintenance.
   */
  reset(): Promise<void> | void;

  /**
   * Purges expired entries to prevent unbounded memory growth.
   * Guarantees active entries are not evicted.
   *
   * @param now Current epoch timestamp (defaults to Date.now())
   * @returns Number of expired entries purged
   */
  cleanup?(now?: number): Promise<number> | number;

  /**
   * Inspects the total number of keys currently held in the store (both active and awaiting sweep).
   */
  size?(): Promise<number> | number;

  /**
   * Inspects the number of currently active (unexpired) keys in the store.
   *
   * @param now Current epoch timestamp (defaults to Date.now())
   */
  activeSize?(now?: number): Promise<number> | number;
}
