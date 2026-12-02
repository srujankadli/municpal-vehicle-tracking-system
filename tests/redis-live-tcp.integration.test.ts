import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express, { Request, Response } from 'express';
import request from 'supertest';
import Redis from 'ioredis';
import {
  createRateLimiter,
  authRateLimiter,
  authAccountRateLimiter,
  paymentPreAuthIpRateLimiter,
  paymentUserRateLimiter,
  telemetryIpRateLimiter,
  telemetryDeviceRateLimiter,
  webhookRateLimiter,
  defaultKeyGenerator,
  authUserTenantKeyGenerator,
  authAccountKeyGenerator,
  telemetryDeviceKeyGenerator,
} from '../src/api/middleware/rate-limit.middleware';
import { RedisRateLimitStore } from '../src/services/redis-rate-limit-store';
import { defaultMemoryStore, MemoryRateLimitStore } from '../src/services/memory-rate-limit-store';
import { resolveRateLimitStore } from '../src/services/rate-limit-store.factory';
import { config } from '../src/config';

const DRILL_REDIS_PORT = 6380;
const DRILL_KEY_PREFIX = 'wm:rl:drill:';

const isOptedIn =
  process.env.RUN_LIVE_REDIS_TESTS === 'true' ||
  process.env.TEST_REDIS_LIVE === 'true' ||
  process.env.npm_lifecycle_event === 'test:redis-live';

describe(
  'Phase 9K.15: Live Redis TCP Integration and Multi-Instance Verification',
  {
    skip: !isOptedIn
      ? 'Opt-in required: set RUN_LIVE_REDIS_TESTS=true or run npm run test:redis-live (requires Redis server on port 6380)'
      : false,
  },
  () => {
    let directRedis: Redis;
    let storeA: RedisRateLimitStore;
    let storeB: RedisRateLimitStore;

    before(async () => {
      directRedis = new Redis({
        host: '127.0.0.1',
        port: DRILL_REDIS_PORT,
        enableOfflineQueue: false,
        connectTimeout: 2000,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
        lazyConnect: true,
      });
      directRedis.on('error', () => {}); // Handle connection error to avoid unhandled error crash

      try {
        await directRedis.connect();
        await directRedis.ping();
      } catch (err: any) {
        throw new Error(
          `[REDIS_PREREQUISITE_FAILED] Live Redis integration test requested, but cannot connect to Redis at 127.0.0.1:${DRILL_REDIS_PORT} (${err?.message || err}). ` +
          `Please start a local Redis instance on port ${DRILL_REDIS_PORT} per docs/phase-9k15-local-redis-integration-drill.md before running this integration suite.`
        );
      }

      storeA = new RedisRateLimitStore({
        host: '127.0.0.1',
        port: DRILL_REDIS_PORT,
        keyPrefix: DRILL_KEY_PREFIX,
        connectTimeoutMs: 3000,
        commandTimeoutMs: 2000,
      });

      storeB = new RedisRateLimitStore({
        host: '127.0.0.1',
        port: DRILL_REDIS_PORT,
        keyPrefix: DRILL_KEY_PREFIX,
        connectTimeoutMs: 3000,
        commandTimeoutMs: 2000,
      });
    });

    after(async () => {
      if (storeA) {
        try {
          await storeA.reset();
        } catch {}
        await storeA.disconnect();
      }
      if (storeB) {
        await storeB.disconnect();
      }
      if (directRedis) {
        try {
          await directRedis.quit();
        } catch {
          directRedis.disconnect();
        }
      }
    });

  beforeEach(async () => {
    await storeA.reset();
  });

  // 1. Two independent store instances share counters over live TCP
  it('Scenario 1: two independent store instances share counters over TCP (GAP-04 closure)', async () => {
    const key = 'shared:ip_192.168.1.100';
    const windowMs = 60000;

    // 5 increments from Store A
    for (let i = 0; i < 5; i++) {
      await storeA.increment(key, windowMs);
    }

    // 5 increments from Store B
    for (let i = 0; i < 5; i++) {
      await storeB.increment(key, windowMs);
    }

    // Store A increments 11th time -> must see count = 11
    const r11 = await storeA.increment(key, windowMs);
    assert.strictEqual(r11.count, 11, 'Store A must observe increments made by Store B');

    // Store B increments 12th time -> must see count = 12
    const r12 = await storeB.increment(key, windowMs);
    assert.strictEqual(r12.count, 12, 'Store B must observe increments made by Store A');

    // Direct Redis inspection
    const fullKey = `${DRILL_KEY_PREFIX}${key}`;
    const rawCount = await directRedis.hget(fullKey, 'c');
    const rawReset = await directRedis.hget(fullKey, 'r');
    assert.strictEqual(rawCount, '12', 'Direct Redis inspection must show count 12');
    assert.ok(Number(rawReset) > Date.now(), 'Direct Redis inspection must show valid reset time');
  });

  // 2. Concurrent increments are atomic over live TCP socket
  it('Scenario 2: concurrent increments across instances are atomic with zero lost updates', async () => {
    const key = 'concurrent:test_counter';
    const windowMs = 60000;
    const totalRequests = 50;

    // Distribute 50 concurrent requests across Store A and Store B
    const promises = Array.from({ length: totalRequests }, (_, i) => {
      const selectedStore = i % 2 === 0 ? storeA : storeB;
      return selectedStore.increment(key, windowMs);
    });

    const results = await Promise.all(promises);
    assert.strictEqual(results.length, 50);

    // Verify 51st request
    const finalIncrement = await storeA.increment(key, windowMs);
    assert.strictEqual(finalIncrement.count, 51, 'All 50 concurrent requests must be recorded atomically');

    const rawCount = await directRedis.hget(`${DRILL_KEY_PREFIX}${key}`, 'c');
    assert.strictEqual(rawCount, '51');
  });

  // 3. Fixed-window anchoring, reset times, expiry, and reset behavior
  it('Scenario 3: fixed-window anchoring, reset times, TTL expiry, and reset over live TCP', async () => {
    const key = 'anchoring:window_key';
    const windowMs = 2000; // 2 seconds

    const t0 = Date.now();
    const r1 = await storeA.increment(key, windowMs);
    assert.strictEqual(r1.count, 1);
    const expectedReset = r1.resetTime;

    // Small delay within window
    await new Promise((r) => setTimeout(r, 200));

    const r2 = await storeB.increment(key, windowMs);
    assert.strictEqual(r2.count, 2);
    assert.strictEqual(r2.resetTime, expectedReset, 'resetTime must remain anchored to original window');

    // Check TTL in Redis
    const ttl = await directRedis.pttl(`${DRILL_KEY_PREFIX}${key}`);
    assert.ok(ttl > 0 && ttl <= windowMs, `Redis PTTL (${ttl}) must be positive and <= ${windowMs}`);

    // Wait for TTL expiration
    await new Promise((r) => setTimeout(r, 2100));

    // Next request must start a fresh window
    const r3 = await storeA.increment(key, windowMs);
    assert.strictEqual(r3.count, 1, 'Expired window must renew with count = 1');
    assert.ok(r3.resetTime > expectedReset, 'Renewed window must have new resetTime');
  });

  // 4. Key prefixes and tenant/user/device/route isolation
  it('Scenario 4: key prefixes and tenant, user, device, and account isolation over live TCP', async () => {
    const windowMs = 60000;

    // Tenant isolation
    const keyTenant1 = 'route:t_tenant_alpha:u_user1';
    const keyTenant2 = 'route:t_tenant_beta:u_user1';
    await storeA.increment(keyTenant1, windowMs);
    await storeA.increment(keyTenant1, windowMs);
    const rTenant2 = await storeB.increment(keyTenant2, windowMs);
    assert.strictEqual(rTenant2.count, 1, 'Tenant 2 counter must remain completely isolated from Tenant 1');

    // Device isolation
    const reqDev1 = { baseUrl: '/api/v1/telemetry', device: { id: 'dev-alpha', tenant_id: 't-1' } } as any;
    const reqDev2 = { baseUrl: '/api/v1/telemetry', device: { id: 'dev-beta', tenant_id: 't-1' } } as any;
    const keyDev1 = telemetryDeviceKeyGenerator(reqDev1);
    const keyDev2 = telemetryDeviceKeyGenerator(reqDev2);
    await storeA.increment(keyDev1, windowMs);
    const rDev2 = await storeB.increment(keyDev2, windowMs);
    assert.strictEqual(rDev2.count, 1, 'Different tracking devices must have isolated counters');

    // Account HMAC isolation
    const reqAcct1 = { baseUrl: '/api/v1/auth', body: { mobileNumber: '+919876543201' } } as Request;
    const reqAcct2 = { baseUrl: '/api/v1/auth', body: { mobileNumber: '+919876543202' } } as Request;
    const keyAcct1 = authAccountKeyGenerator(reqAcct1);
    const keyAcct2 = authAccountKeyGenerator(reqAcct2);
    await storeA.increment(keyAcct1, windowMs);
    const rAcct2 = await storeB.increment(keyAcct2, windowMs);
    assert.strictEqual(rAcct2.count, 1, 'Different accounts must have isolated counters');

    // Confirm all keys match prefix
    const allKeys = await directRedis.keys(`${DRILL_KEY_PREFIX}*`);
    assert.ok(allKeys.length >= 4);
    for (const k of allKeys) {
      assert.ok(k.startsWith(DRILL_KEY_PREFIX), `Key ${k} must start with ${DRILL_KEY_PREFIX}`);
    }
  });

  // 5. Unavailable Redis and command timeouts
  it('Scenario 5: unavailable Redis and command timeouts fail fast without hanging requests', async () => {
    // Port 6389 has no listener
    const badStore = new RedisRateLimitStore({
      host: '127.0.0.1',
      port: 6389,
      connectTimeoutMs: 1000,
      commandTimeoutMs: 1000,
      maxRetriesPerRequest: 0,
    });

    const start = Date.now();
    await assert.rejects(
      async () => {
        await badStore.increment('timeout:test', 60000);
      },
      /ECONNREFUSED|Command timed out|Connection is closed/
    );
    const duration = Date.now() - start;
    assert.ok(duration < 4000, `Failure must be bounded and fail fast (took ${duration}ms)`);
    await badStore.disconnect();
  });

  // 6. High-risk routes return HTTP 503 when Redis is unavailable (failClosed)
  it('Scenario 6: sensitive routes return HTTP 503 fail-closed when Redis storage is unavailable', async () => {
    const deadStore = new RedisRateLimitStore({
      host: '127.0.0.1',
      port: 6389, // Dead port
      connectTimeoutMs: 500,
      commandTimeoutMs: 500,
      maxRetriesPerRequest: 0,
    });

    const app = express();
    app.use(express.json());

    const protectedLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 5,
      store: deadStore,
      failClosed: true,
    });

    app.post('/api/v1/auth/login', protectedLimiter, (_req, res) => res.json({ ok: true }));

    const res = await request(app).post('/api/v1/auth/login').send({});
    assert.strictEqual(res.status, 503, 'Must return HTTP 503 on store failure');
    assert.strictEqual(res.body.error.code, 'RATE_LIMIT_SERVICE_UNAVAILABLE');
    assert.ok(res.body.error.message.includes('temporarily unavailable'));
    await deadStore.disconnect();
  });

  // 7. No silent fallback to in-memory storage
  it('Scenario 7: store failure does NOT silently fall back to in-memory counters', async () => {
    const deadStore = new RedisRateLimitStore({
      host: '127.0.0.1',
      port: 6389,
      connectTimeoutMs: 500,
      commandTimeoutMs: 500,
      maxRetriesPerRequest: 0,
    });

    const initialMemSize = defaultMemoryStore.size ? await defaultMemoryStore.size() : 0;

    const app = express();
    const limiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 5,
      store: deadStore,
      failClosed: true,
    });

    app.post('/api/v1/payments/create-order', limiter, (_req, res) => res.json({ ok: true }));

    await request(app).post('/api/v1/payments/create-order').expect(503);

    const postFailureMemSize = defaultMemoryStore.size ? await defaultMemoryStore.size() : 0;
    assert.strictEqual(
      postFailureMemSize,
      initialMemSize,
      'Memory store must not receive entries when Redis fails (no silent fallback)'
    );
    await deadStore.disconnect();
  });

  // 8. Application-Level Multi-Instance Rate Limiting Demonstration (Step 5)
  it('Scenario 8: two independent Express application instances enforce shared limits over TCP', async () => {
    // Instance 1 (Application Node A)
    const appA = express();
    appA.use(express.json());
    const limiterA = createRateLimiter({
      windowMs: 60000,
      maxRequests: 3,
      store: storeA,
      errorCode: 'APP_RATE_LIMIT_EXCEEDED',
    });
    appA.post('/api/v1/orders', limiterA, (_req, res) => res.status(201).json({ app: 'A', status: 'created' }));

    // Instance 2 (Application Node B)
    const appB = express();
    appB.use(express.json());
    const limiterB = createRateLimiter({
      windowMs: 60000,
      maxRequests: 3,
      store: storeB,
      errorCode: 'APP_RATE_LIMIT_EXCEEDED',
    });
    appB.post('/api/v1/orders', limiterB, (_req, res) => res.status(201).json({ app: 'B', status: 'created' }));

    const clientIp = '203.0.113.88';

    // Request 1 sent to App A -> OK
    const resA1 = await request(appA).post('/api/v1/orders').set('X-Forwarded-For', clientIp).expect(201);
    assert.strictEqual(resA1.body.app, 'A');
    assert.strictEqual(resA1.headers['ratelimit-remaining'], '2');

    // Request 2 sent to App B -> OK
    const resB1 = await request(appB).post('/api/v1/orders').set('X-Forwarded-For', clientIp).expect(201);
    assert.strictEqual(resB1.body.app, 'B');
    assert.strictEqual(resB1.headers['ratelimit-remaining'], '1');

    // Request 3 sent to App A -> OK (Quota exhausted)
    const resA2 = await request(appA).post('/api/v1/orders').set('X-Forwarded-For', clientIp).expect(201);
    assert.strictEqual(resA2.body.app, 'A');
    assert.strictEqual(resA2.headers['ratelimit-remaining'], '0');

    // Request 4 sent to App B -> BLOCKED with HTTP 429! (Cross-instance rate limiting proven)
    const resB2 = await request(appB).post('/api/v1/orders').set('X-Forwarded-For', clientIp).expect(429);
    assert.strictEqual(resB2.body.error.code, 'APP_RATE_LIMIT_EXCEEDED');
    assert.ok(resB2.headers['retry-after']);

    // Request 5 sent to App A -> Also BLOCKED with HTTP 429!
    const resA3 = await request(appA).post('/api/v1/orders').set('X-Forwarded-For', clientIp).expect(429);
    assert.strictEqual(resA3.body.error.code, 'APP_RATE_LIMIT_EXCEEDED');
  });

  // 9. Store Selection: RATE_LIMIT_STORE=redis vs memory
  it('Scenario 9: RATE_LIMIT_STORE=redis selects Redis store and RATE_LIMIT_STORE=memory preserves local store', () => {
    // Memory store resolution
    const memStore = resolveRateLimitStore('memory');
    assert.strictEqual(memStore, defaultMemoryStore);

    // Redis store resolution
    const redisStore = resolveRateLimitStore('redis', {
      host: '127.0.0.1',
      port: DRILL_REDIS_PORT,
      keyPrefix: 'wm:rl:test:',
    });
    assert.ok(redisStore instanceof RedisRateLimitStore);
    redisStore.disconnect();
  });

  // 10. Redis reconnection and recovery do not hang requests or corrupt counts
  it('Scenario 10: Redis reconnection recovery maintains counter integrity and does not hang', async () => {
    const key = 'reconnect:test_key';
    const windowMs = 60000;

    // 1. Initial increment
    const r1 = await storeA.increment(key, windowMs);
    assert.strictEqual(r1.count, 1);

    // 2. Force socket disconnection with automatic reconnection enabled
    (storeA as any).client.disconnect(true);

    // Give socket brief moment to re-establish connection
    await new Promise((resolve) => setTimeout(resolve, 300));

    // 3. Next increment recovers cleanly without hang or corruption
    const r2 = await storeA.increment(key, windowMs);
    assert.strictEqual(r2.count, 2, 'Counter must increment to 2 following reconnection recovery');
    assert.strictEqual(r2.resetTime, r1.resetTime, 'resetTime must remain consistent across reconnects');
  });
});
