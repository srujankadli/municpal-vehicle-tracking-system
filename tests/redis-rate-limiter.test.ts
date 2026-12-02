import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express, { Request, Response } from 'express';
import request from 'supertest';
import {
  createRateLimiter,
  defaultKeyGenerator,
  authUserTenantKeyGenerator,
  authAccountKeyGenerator,
  telemetryDeviceKeyGenerator,
} from '../src/api/middleware/rate-limit.middleware';
import { RedisRateLimitStore, RedisStoreOptions } from '../src/services/redis-rate-limit-store';
import { RateLimitStore } from '../src/services/rate-limit-store.interface';
import {
  resolveRateLimitStore,
  createRedisRateLimitStore,
  SUPPORTED_RATE_LIMIT_BACKENDS,
} from '../src/services/rate-limit-store.factory';
import { config, validateProductionConfig } from '../src/config';

/**
 * High-fidelity in-memory Redis client double for deterministic distributed store testing.
 * Shares underlying storage between multiple client instances to accurately simulate
 * a clustered, multi-instance application environment.
 */
class MockRedisSharedState {
  public data: Map<string, { c: number; r: number; expiresAt: number }> = new Map();
  public simulateFailure: boolean = false;
  public failureError: Error = new Error('ECONNREFUSED: Connection to Redis server refused at 127.0.0.1:6379');
  public latencyMs: number = 0;

  public clear(): void {
    this.data.clear();
    this.simulateFailure = false;
  }
}

class MockRedisClient {
  constructor(private readonly shared: MockRedisSharedState) {}

  public on(_event: string, _callback: Function): void {}

  private checkFailure(): void {
    if (this.shared.simulateFailure) {
      throw this.shared.failureError;
    }
  }

  public async eval(
    _script: string,
    _numkeys: number,
    key: string,
    windowMs: number,
    now: number
  ): Promise<[number, number]> {
    this.checkFailure();
    if (this.shared.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.shared.latencyMs));
    }

    const window = Number(windowMs);
    const currentTime = Number(now);
    let record = this.shared.data.get(key);

    if (!record || currentTime > record.r) {
      record = {
        c: 1,
        r: currentTime + window,
        expiresAt: currentTime + window,
      };
      this.shared.data.set(key, record);
    } else {
      record.c += 1;
    }

    return [record.c, record.r];
  }

  public async keys(pattern: string): Promise<string[]> {
    this.checkFailure();
    const prefix = pattern.replace(/\*$/, '');
    const matching: string[] = [];
    for (const k of this.shared.data.keys()) {
      if (k.startsWith(prefix)) {
        matching.push(k);
      }
    }
    return matching;
  }

  public async del(...keys: string[]): Promise<number> {
    this.checkFailure();
    let deleted = 0;
    for (const k of keys) {
      if (this.shared.data.delete(k)) {
        deleted++;
      }
    }
    return deleted;
  }

  public async hget(key: string, field: string): Promise<string | null> {
    this.checkFailure();
    const record = this.shared.data.get(key);
    if (!record) return null;
    if (field === 'c') return record.c.toString();
    if (field === 'r') return record.r.toString();
    return null;
  }

  public async quit(): Promise<void> {}
  public disconnect(): void {}
}

describe('Phase 9K.12: Distributed Redis Rate-Limiter Store and Multi-Instance Readiness', () => {
  let sharedState: MockRedisSharedState;
  let client1: MockRedisClient;
  let client2: MockRedisClient;
  let store1: RedisRateLimitStore;
  let store2: RedisRateLimitStore;

  beforeEach(() => {
    sharedState = new MockRedisSharedState();
    client1 = new MockRedisClient(sharedState);
    client2 = new MockRedisClient(sharedState);
    store1 = new RedisRateLimitStore({ client: client1, keyPrefix: 'test:rl:' });
    store2 = new RedisRateLimitStore({ client: client2, keyPrefix: 'test:rl:' });
  });

  // 1. Interface conformance
  it('Scenario 1: RedisRateLimitStore implements the RateLimitStore interface', () => {
    assert.strictEqual(typeof store1.increment, 'function');
    assert.strictEqual(typeof store1.reset, 'function');
    assert.strictEqual(typeof store1.size, 'function');
    assert.strictEqual(typeof store1.activeSize, 'function');
    assert.strictEqual(typeof store1.cleanup, 'function');
    assert.strictEqual(typeof store1.disconnect, 'function');
  });

  // 2. Atomic increment and window anchoring
  it('Scenario 2: atomically increments count and anchors resetTime across sequential requests', async () => {
    let currentTime = 1000000;
    const store = new RedisRateLimitStore({
      client: client1,
      keyPrefix: 'test:rl:',
      getTime: () => currentTime,
    });

    const windowMs = 60000;
    const r1 = await store.increment('ip_127.0.0.1', windowMs);
    assert.strictEqual(r1.count, 1);
    assert.strictEqual(r1.resetTime, 1060000);

    currentTime += 5000;
    const r2 = await store.increment('ip_127.0.0.1', windowMs);
    assert.strictEqual(r2.count, 2);
    assert.strictEqual(r2.resetTime, 1060000);

    currentTime += 10000;
    const r3 = await store.increment('ip_127.0.0.1', windowMs);
    assert.strictEqual(r3.count, 3);
    assert.strictEqual(r3.resetTime, 1060000);
  });

  // 3. Expiry and window renewal
  it('Scenario 3: entries expire after windowMs and renew cleanly with count = 1', async () => {
    let currentTime = 1000000;
    const store = new RedisRateLimitStore({
      client: client1,
      keyPrefix: 'test:rl:',
      getTime: () => currentTime,
    });

    const windowMs = 30000;
    await store.increment('test_user', windowMs);
    await store.increment('test_user', windowMs);

    // Advance time past the reset window
    currentTime += 30001;

    const renewed = await store.increment('test_user', windowMs);
    assert.strictEqual(renewed.count, 1, 'Expired entry must start a fresh window with count = 1');
    assert.strictEqual(renewed.resetTime, 1060001);
  });

  // 4. Multi-Instance Shared Counter Enforcement (GAP-04 Proof)
  it('Scenario 4: multiple store instances sharing backend enforce collective limits without multiplication', async () => {
    // Simulate App Instance 1 (store1) and App Instance 2 (store2) sharing the same Redis backend
    const windowMs = 60000;
    const key = 'api_login:192.168.1.50';

    // 5 requests routed to Instance 1
    for (let i = 0; i < 5; i++) {
      await store1.increment(key, windowMs);
    }

    // 5 requests routed to Instance 2
    for (let i = 0; i < 5; i++) {
      await store2.increment(key, windowMs);
    }

    // The 11th request routed back to Instance 1 must see total count = 11 (shared counter)
    const resultFromInstance1 = await store1.increment(key, windowMs);
    assert.strictEqual(resultFromInstance1.count, 11, 'Instance 1 must observe requests incremented by Instance 2');

    // The 12th request routed to Instance 2 must see count = 12
    const resultFromInstance2 = await store2.increment(key, windowMs);
    assert.strictEqual(resultFromInstance2.count, 12, 'Instance 2 must observe total collective attempts across all instances');
  });

  // 5. Concurrent Requests Race-Condition Safety
  it('Scenario 5: concurrent requests across multiple instances are handled atomically without lost updates', async () => {
    const windowMs = 60000;
    const key = 'telemetry:dev_tracker_99';
    const totalRequests = 50;

    // Concurrently fire 50 requests distributed randomly across store1 and store2
    const promises = Array.from({ length: totalRequests }, (_, i) => {
      const selectedStore = i % 2 === 0 ? store1 : store2;
      return selectedStore.increment(key, windowMs);
    });

    const results = await Promise.all(promises);
    assert.strictEqual(results.length, 50);

    // Final count in backend must be exactly 50
    const finalCheck = await store1.increment(key, windowMs);
    assert.strictEqual(finalCheck.count, 51, 'All 50 concurrent increments must be recorded atomically without race loss');
  });

  // 6. Key Isolation across Tenants, Users, Accounts and Routes
  it('Scenario 6: maintains strict counter isolation across tenants, users, accounts, and IPs', async () => {
    const windowMs = 60000;

    // Tenant 1 vs Tenant 2
    await store1.increment('route:t_1111:u_userA', windowMs);
    await store1.increment('route:t_1111:u_userA', windowMs);
    const tenant2Result = await store2.increment('route:t_2222:u_userA', windowMs);
    assert.strictEqual(tenant2Result.count, 1, 'Tenant 2 counter must remain completely isolated from Tenant 1');

    // Account HMAC isolation
    const reqAcct1 = { baseUrl: '/api/v1/auth', body: { mobileNumber: '+919876543210' } } as Request;
    const reqAcct2 = { baseUrl: '/api/v1/auth', body: { mobileNumber: '+919876543211' } } as Request;
    const keyAcct1 = authAccountKeyGenerator(reqAcct1);
    const keyAcct2 = authAccountKeyGenerator(reqAcct2);

    assert.notStrictEqual(keyAcct1, keyAcct2);
    assert.ok(!keyAcct1.includes('9876543210'), 'Raw phone number must never appear in key');
    assert.ok(!keyAcct2.includes('9876543211'), 'Raw phone number must never appear in key');

    await store1.increment(keyAcct1, windowMs);
    const acct2Result = await store2.increment(keyAcct2, windowMs);
    assert.strictEqual(acct2Result.count, 1, 'Different accounts must have completely independent rate limit counters');

    // Telemetry device isolation
    const reqDev1 = { baseUrl: '/api/v1/telemetry', device: { id: 'dev-1', tenant_id: 't-1' } } as any;
    const reqDev2 = { baseUrl: '/api/v1/telemetry', device: { id: 'dev-2', tenant_id: 't-1' } } as any;
    const keyDev1 = telemetryDeviceKeyGenerator(reqDev1);
    const keyDev2 = telemetryDeviceKeyGenerator(reqDev2);

    await store1.increment(keyDev1, windowMs);
    const dev2Result = await store2.increment(keyDev2, windowMs);
    assert.strictEqual(dev2Result.count, 1, 'Different devices must have isolated counters');
  });

  // 7. Store Management: Reset, Size, ActiveSize, Cleanup
  it('Scenario 7: reset, size, activeSize, and cleanup operate accurately under key prefix', async () => {
    let currentTime = 1000000;
    const store = new RedisRateLimitStore({
      client: client1,
      keyPrefix: 'prefix_test:',
      getTime: () => currentTime,
    });

    await store.increment('k1', 10000); // expires at 1010000
    await store.increment('k2', 50000); // expires at 1050000

    assert.strictEqual(await store.size(), 2);
    assert.strictEqual(await store.activeSize(currentTime), 2);

    // Advance time past k1 expiration
    currentTime = 1020000;
    assert.strictEqual(await store.activeSize(currentTime), 1, 'Only k2 is currently active');

    const purged = await store.cleanup(currentTime);
    assert.strictEqual(purged, 1, 'Should purge expired k1');
    assert.strictEqual(await store.size(), 1, 'Remaining size should be 1');

    await store.reset();
    assert.strictEqual(await store.size(), 0, 'Reset must clear all matching keys');
  });

  // 8. Fail-Closed Behavior on Redis Outage
  it('Scenario 8: middleware enforces fail-closed HTTP 503 when Redis backend fails', async () => {
    const app = express();
    app.use(express.json());

    const failingLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 5,
      store: store1,
      failClosed: true,
    });

    app.post('/test-protected', failingLimiter, (_req: Request, res: Response) => {
      res.json({ success: true });
    });

    // 1. Normal request passes
    const res1 = await request(app).post('/test-protected').send({});
    assert.strictEqual(res1.status, 200);

    // 2. Trigger Redis failure
    sharedState.simulateFailure = true;

    // 3. Request against failed Redis store MUST fail-closed with HTTP 503
    const res2 = await request(app).post('/test-protected').send({});
    assert.strictEqual(res2.status, 503, 'Must fail-closed with HTTP 503 on store failure');
    assert.strictEqual(res2.body.error.code, 'RATE_LIMIT_SERVICE_UNAVAILABLE');
    assert.ok(
      res2.body.error.message.includes('temporarily unavailable'),
      'Must return security-safe unavailable message'
    );

    // 4. Redis recovers
    sharedState.simulateFailure = false;
    const res3 = await request(app).post('/test-protected').send({});
    assert.strictEqual(res3.status, 200, 'Must recover cleanly when Redis connectivity is restored');
  });

  // 9. Fail-Open Behavior for Explicit Non-Critical Routes
  it('Scenario 9: explicitly configured fail-open route passes through on Redis failure', async () => {
    const app = express();
    const failOpenLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 10,
      store: store1,
      failClosed: false, // Low-risk public informational route
    });

    app.get('/public-info', failOpenLimiter, (_req: Request, res: Response) => {
      res.json({ info: 'available' });
    });

    // Trigger failure
    sharedState.simulateFailure = true;

    const res = await request(app).get('/public-info');
    assert.strictEqual(res.status, 200, 'Non-critical route with failClosed=false must pass through');
    assert.strictEqual(res.body.info, 'available');
  });

  // 10. Prevention of Silent Fallback & Factory Resolution
  it('Scenario 10: resolveRateLimitStore rejects unsupported backends and supports redis without silent fallback', () => {
    assert.deepStrictEqual(SUPPORTED_RATE_LIMIT_BACKENDS, ['memory', 'redis']);

    // Memory backend resolution
    const memoryStore = resolveRateLimitStore('memory');
    assert.ok(memoryStore);

    // Redis backend resolution with custom options
    const redisStore = resolveRateLimitStore('redis', { client: client1 });
    assert.ok(redisStore instanceof RedisRateLimitStore);

    // Unsupported backend must throw explicit error - NEVER silently fallback to memory
    assert.throws(
      () => resolveRateLimitStore('memcached'),
      /\[RATE_LIMIT_CONFIG_ERROR\] Unsupported rate limit storage backend: 'memcached'/
    );
    assert.throws(
      () => resolveRateLimitStore('dynamodb'),
      /\[RATE_LIMIT_CONFIG_ERROR\] Unsupported rate limit storage backend: 'dynamodb'/
    );
  });

  // 11. Configuration Validation for Production & Multi-Instance Deployments
  it('Scenario 11: validateProductionConfig validates Redis configuration rules', () => {
    // Valid memory configuration
    const validMemConfig = {
      ...config,
      rateLimiting: { storeBackend: 'memory', hmacSecret: 'dev_secret' },
    };
    const memResult = validateProductionConfig(validMemConfig);
    const rateLimitMemErrors = memResult.errors.filter((e) => e.includes('RATE_LIMIT_STORE'));
    assert.strictEqual(rateLimitMemErrors.length, 0);

    // Valid redis configuration
    const validRedisConfig = {
      ...config,
      rateLimiting: {
        storeBackend: 'redis',
        hmacSecret: 'dev_secret',
        redis: {
          host: '10.0.0.5',
          port: 6379,
          tls: true,
          keyPrefix: 'staging:rl:',
          connectTimeoutMs: 3000,
          commandTimeoutMs: 2000,
        },
      },
    };
    const redisResult = validateProductionConfig(validRedisConfig);
    const rateLimitRedisErrors = redisResult.errors.filter((e) => e.includes('RATE_LIMIT_STORE') || e.includes('REDIS_'));
    assert.strictEqual(rateLimitRedisErrors.length, 0);

    // Invalid backend
    const invalidBackendConfig = {
      ...config,
      rateLimiting: { storeBackend: 'clustered_memory', hmacSecret: 'dev_secret' },
    };
    const invalidResult = validateProductionConfig(invalidBackendConfig);
    assert.ok(invalidResult.errors.some((e) => e.includes("Unsupported RATE_LIMIT_STORE backend 'clustered_memory'")));

    // Invalid Redis port
    const invalidPortConfig = {
      ...config,
      rateLimiting: {
        storeBackend: 'redis',
        hmacSecret: 'dev_secret',
        redis: { host: 'localhost', port: 99999, tls: false, keyPrefix: 'rl:', connectTimeoutMs: 3000, commandTimeoutMs: 2000 },
      },
    };
    const portResult = validateProductionConfig(invalidPortConfig);
    assert.ok(portResult.errors.some((e) => e.includes('REDIS_PORT must be a valid port number')));
  });
});
