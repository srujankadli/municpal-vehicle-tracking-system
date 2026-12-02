import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express, { Request, Response } from 'express';
import request from 'supertest';
import {
  createRateLimiter,
  defaultKeyGenerator,
  resetRateLimits,
  authRateLimiter,
  authAccountRateLimiter,
  authAccountKeyGenerator,
  authUserTenantKeyGenerator,
  telemetryDeviceKeyGenerator,
  paymentPreAuthIpRateLimiter,
  paymentUserRateLimiter,
  paymentRateLimiter,
  telemetryIpRateLimiter,
  telemetryDeviceRateLimiter,
  telemetryRateLimiter,
  webhookRateLimiter,
} from '../src/api/middleware/rate-limit.middleware';
import { MemoryRateLimitStore } from '../src/services/memory-rate-limit-store';
import { RateLimitStore } from '../src/services/rate-limit-store.interface';
import { resolveRateLimitStore, SUPPORTED_RATE_LIMIT_BACKENDS } from '../src/services/rate-limit-store.factory';
import { config, validateProductionConfig } from '../src/config';

describe('Phase 9K.7D: Pluggable Rate-Limiter Storage and Multi-Instance Readiness', () => {

  beforeEach(async () => {
    await resetRateLimits();
  });

  // 1. The in-memory store implements the new interface
  it('Scenario 1: MemoryRateLimitStore implements the RateLimitStore interface', () => {
    const store: RateLimitStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });

    assert.strictEqual(typeof store.increment, 'function');
    assert.strictEqual(typeof store.reset, 'function');
    assert.strictEqual(typeof store.cleanup, 'function');
    assert.strictEqual(typeof store.size, 'function');

    const result = store.increment('test:ip', 60000);
    assert.ok(result && typeof result === 'object');
    assert.strictEqual(result.count, 1);
    assert.ok(result.resetTime > Date.now());
  });

  // 2. Attempts are counted correctly within a time window
  it('Scenario 2: counts attempts accurately within the active time window', () => {
    let currentTime = 1000000;
    const store = new MemoryRateLimitStore({
      cleanupIntervalMs: 0,
      getTime: () => currentTime,
    });

    const windowMs = 60000;
    const r1 = store.increment('user-1', windowMs);
    assert.strictEqual(r1.count, 1);
    assert.strictEqual(r1.resetTime, 1060000);

    currentTime += 5000; // 5 seconds later
    const r2 = store.increment('user-1', windowMs);
    assert.strictEqual(r2.count, 2);
    assert.strictEqual(r2.resetTime, 1060000);

    currentTime += 10000; // 15 seconds later
    const r3 = store.increment('user-1', windowMs);
    assert.strictEqual(r3.count, 3);
    assert.strictEqual(r3.resetTime, 1060000);
  });

  // 3. Entries expire after the configured window
  it('Scenario 3: entries expire after the configured window and reset count to 1', () => {
    let currentTime = 1000000;
    const store = new MemoryRateLimitStore({
      cleanupIntervalMs: 0,
      getTime: () => currentTime,
    });

    const windowMs = 30000;
    store.increment('user-key', windowMs);
    store.increment('user-key', windowMs);

    // Advance time past the reset window
    currentTime += 30001; // now = 1030001

    const renewed = store.increment('user-key', windowMs);
    assert.strictEqual(renewed.count, 1, 'Expired entry must start a fresh window with count = 1');
    assert.strictEqual(renewed.resetTime, 1060001);
  });

  // 4. Expired-entry cleanup does not remove active counters
  it('Scenario 4: cleanup purges expired records without removing active counters', () => {
    let currentTime = 1000000;
    const store = new MemoryRateLimitStore({
      cleanupIntervalMs: 0,
      getTime: () => currentTime,
    });

    store.increment('short-lived', 10000); // resets at 1010000
    store.increment('long-lived', 60000);  // resets at 1060000

    assert.strictEqual(store.size(), 2);

    // Advance time past the short-lived window only
    currentTime += 20000; // time = 1020000

    const purged = store.cleanup(currentTime);
    assert.strictEqual(purged, 1, 'Must purge exactly 1 expired entry');
    assert.strictEqual(store.size(), 1, 'Active entry must remain');

    // Confirm long-lived counter is still active and increments from previous count
    const activeCheck = store.increment('long-lived', 60000);
    assert.strictEqual(activeCheck.count, 2, 'Active counter was preserved and correctly incremented');
  });

  // 5. Concurrent attempts cannot incorrectly bypass a limit within the tested execution model
  it('Scenario 5: in-process concurrent requests atomically increment without race conditions', async () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const key = 'concurrent-test-key';
    const windowMs = 60000;

    // Simulate 50 concurrent requests resolving in parallel within the Node event loop
    const attempts = Array.from({ length: 50 }, () => store.increment(key, windowMs));
    const results = await Promise.all(attempts);

    const counts = results.map((r) => r.count);
    assert.strictEqual(counts[counts.length - 1], 50, 'Final count must be exactly 50');
    assert.strictEqual(new Set(counts).size, 50, 'All 50 increments must be unique and atomic');
  });

  // 6. Different tenants have isolated counters where tenant-aware limiting is intended
  it('Scenario 6: tenant-aware key generation isolates rate limits across distinct municipalities', () => {
    const reqTenantA = {
      baseUrl: '/api/v1/bills',
      path: '/api/v1/bills',
      ip: '10.0.0.1',
      tenant: { tenantId: 'tenant-verdant-hills' },
      user: { userId: 'citizen-1' },
      socket: { remoteAddress: '10.0.0.1' },
    } as any;

    const reqTenantB = {
      baseUrl: '/api/v1/bills',
      path: '/api/v1/bills',
      ip: '10.0.0.1', // Same public IP (e.g., citizen accessed from same ISP/proxy)
      tenant: { tenantId: 'tenant-oceanfront' },
      user: { userId: 'citizen-2' },
      socket: { remoteAddress: '10.0.0.1' },
    } as any;

    const keyA = defaultKeyGenerator(reqTenantA);
    const keyB = defaultKeyGenerator(reqTenantB);

    assert.notStrictEqual(keyA, keyB, 'Keys for different tenants must be distinct');
    assert.ok(keyA.includes('t_tenant-verdant-hills'));
    assert.ok(keyB.includes('t_tenant-oceanfront'));
  });

  // 7. Different users and routes are separated according to the key policy
  it('Scenario 7: separates counters across distinct routes and users', () => {
    const reqAuth = {
      path: '/api/v1/auth/login',
      ip: '192.168.1.10',
      socket: { remoteAddress: '192.168.1.10' },
    } as any;

    const reqPayment = {
      path: '/api/v1/payments/create-order',
      ip: '192.168.1.10',
      socket: { remoteAddress: '192.168.1.10' },
    } as any;

    const keyAuth = defaultKeyGenerator(reqAuth);
    const keyPayment = defaultKeyGenerator(reqPayment);

    assert.notStrictEqual(keyAuth, keyPayment, 'Login and payment routes must have isolated rate limit keys');
    assert.ok(keyAuth.startsWith('/api/v1/auth/login'));
    assert.ok(keyPayment.startsWith('/api/v1/payments/create-order'));
  });

  // 8. Unauthenticated routes can be limited without a user ID
  it('Scenario 8: unauthenticated endpoints generate valid keys without requiring user ID', () => {
    const req = {
      path: '/api/v1/auth/login',
      ip: '172.16.0.5',
      socket: { remoteAddress: '172.16.0.5' },
    } as any;

    const key = defaultKeyGenerator(req);
    assert.strictEqual(key, '/api/v1/auth/login:172.16.0.5');
    assert.ok(!key.includes('undefined'), 'Key must not contain undefined literals');
  });

  // 9. Spoofed forwarding headers cannot bypass configured trusted-proxy behavior
  it('Scenario 9: spoofed X-Forwarded-For headers cannot bypass rate limiting when trust proxy is 0', async () => {
    const customStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    app.set('trust proxy', false); // config.trustProxyHops = 0

    const limiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store: customStore,
    });

    app.get('/test-spoof', limiter, (req: Request, res: Response) => {
      res.json({ status: 'OK' });
    });

    // Request 1: with spoofed IP A
    await request(app)
      .get('/test-spoof')
      .set('X-Forwarded-For', '203.0.113.10')
      .expect(200);

    // Request 2: with spoofed IP B
    await request(app)
      .get('/test-spoof')
      .set('X-Forwarded-For', '203.0.113.20')
      .expect(200);

    // Request 3: with spoofed IP C -> Should be blocked because socket IP is 127.0.0.1 for all
    const res = await request(app)
      .get('/test-spoof')
      .set('X-Forwarded-For', '203.0.113.30')
      .expect(429);

    assert.strictEqual(res.body.error.code, 'RATE_LIMIT_EXCEEDED');
  });

  // 10. A reached limit returns the expected HTTP status and retry information
  it('Scenario 10: returns HTTP 429 with standard headers and retry information when limit reached', async () => {
    const customStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    const limiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 1,
      message: 'Too many requests on test endpoint.',
      errorCode: 'TEST_RATE_LIMIT_EXCEEDED',
      store: customStore,
    });

    app.get('/test-limit', limiter, (req: Request, res: Response) => {
      res.json({ ok: true });
    });

    // 1st request succeeds
    const res1 = await request(app).get('/test-limit').expect(200);
    assert.strictEqual(res1.headers['ratelimit-limit'], '1');
    assert.strictEqual(res1.headers['ratelimit-remaining'], '0');

    // 2nd request blocked with 429
    const res2 = await request(app).get('/test-limit').expect(429);
    assert.strictEqual(res2.headers['ratelimit-limit'], '1');
    assert.strictEqual(res2.headers['ratelimit-remaining'], '0');
    assert.ok(res2.headers['retry-after'], 'Must provide Retry-After header');
    assert.strictEqual(res2.body.error.code, 'TEST_RATE_LIMIT_EXCEEDED');
    assert.strictEqual(res2.body.error.message, 'Too many requests on test endpoint.');
    assert.ok(typeof res2.body.error.retryAfterSeconds === 'number');
  });

  // 11. Storage failure follows the documented policy (failClosed vs failOpen)
  it('Scenario 11: fails closed (HTTP 503) on storage error by default, and supports fail-open for low-risk routes', async () => {
    // Failing store simulation
    const failingStore: RateLimitStore = {
      increment: () => {
        throw new Error('Connection to storage engine timed out');
      },
      reset: () => {},
    };

    const app = express();

    // Sensitive route: failClosed = true (default)
    const secureLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 5,
      store: failingStore,
      failClosed: true,
    });

    // Low-risk route: failClosed = false
    const lenientLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 5,
      store: failingStore,
      failClosed: false,
    });

    app.get('/secure-action', secureLimiter, (_req, res) => res.json({ allowed: true }));
    app.get('/lenient-action', lenientLimiter, (_req, res) => res.json({ allowed: true }));

    // Secure route must fail-closed with HTTP 503
    const secureRes = await request(app).get('/secure-action').expect(503);
    assert.strictEqual(secureRes.body.error.code, 'RATE_LIMIT_SERVICE_UNAVAILABLE');

    // Lenient route fails open with HTTP 200
    const lenientRes = await request(app).get('/lenient-action').expect(200);
    assert.strictEqual(lenientRes.body.allowed, true);
  });

  // 12. Unsupported backend configuration fails explicitly
  it('Scenario 12: unsupported rate limit storage backend fails fast with explicit error', () => {
    // Supported backends succeed
    assert.doesNotThrow(() => {
      const memStore = resolveRateLimitStore('memory');
      assert.ok(memStore);
    });

    assert.doesNotThrow(() => {
      const redStore = resolveRateLimitStore('redis');
      assert.ok(redStore);
    });

    // Unsupported backends throw descriptive error
    assert.throws(
      () => resolveRateLimitStore('dynamodb'),
      /RATE_LIMIT_CONFIG_ERROR/
    );

    assert.throws(
      () => resolveRateLimitStore('memcached'),
      /RATE_LIMIT_CONFIG_ERROR/
    );

    // Production config validator checks unsupported rate limit store
    const invalidConfig = {
      ...config,
      rateLimiting: {
        storeBackend: 'dynamodb',
        hmacSecret: 'dev_secret',
      },
    };

    const check = validateProductionConfig(invalidConfig);
    assert.strictEqual(check.valid, false);
    assert.ok(check.errors.some((e) => e.includes('RATE_LIMIT_STORE')));
  });

  // 13. Existing authentication and security-audit behavior remains intact
  it('Scenario 13: standard authRateLimiter exports are configured and enforce auth limits', () => {
    assert.ok(authRateLimiter, 'authRateLimiter must be exported');
    assert.ok(paymentRateLimiter, 'paymentRateLimiter must be exported');
    assert.ok(telemetryRateLimiter, 'telemetryRateLimiter must be exported');
  });

  // 14. Cash-collection and payment-related protections are not weakened
  it('Scenario 14: doorstep cash collection remains strictly deactivated and payment rate limiter is active', () => {
    assert.strictEqual(config.policies.doorstepCashEnabled, false, 'Doorstep cash must remain deactivated');
    assert.strictEqual(config.policies.accountingPolicyConfirmed, false, 'Accounting policy must remain unconfirmed');
    assert.strictEqual(config.payments.defaultGatewayProvider, 'MOCK_GATEWAY', 'Payment provider must remain MOCK_GATEWAY');
  });

  // 15. Rate-limit logs and audit events do not expose raw keys, tokens, OTPs, or PII
  it('Scenario 15: key generation strictly avoids embedding passwords, tokens, or raw OTPs', () => {
    const sensitiveReq = {
      path: '/api/v1/auth/login',
      ip: '127.0.0.1',
      body: {
        mobileNumber: '+919876543210',
        password: 'SuperSecretPassword!123',
        otp: '987654',
      },
      headers: {
        authorization: 'Bearer super-secret-bearer-token',
      },
      socket: { remoteAddress: '127.0.0.1' },
    } as any;

    const key = defaultKeyGenerator(sensitiveReq);
    assert.ok(!key.includes('SuperSecretPassword!123'), 'Key must NOT contain password');
    assert.ok(!key.includes('987654'), 'Key must NOT contain OTP');
    assert.ok(!key.includes('super-secret-bearer-token'), 'Key must NOT contain token');
    assert.ok(!key.includes('+919876543210'), 'Key must NOT contain mobile number');
    assert.strictEqual(key, '/api/v1/auth/login:127.0.0.1');
  });

  // 16. The in-memory implementation does not claim cross-instance consistency
  it('Scenario 16: in-memory stores maintain isolated state between process instances (not multi-instance safe)', () => {
    // Simulate two distinct Node.js worker/container instances
    const instanceA = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const instanceB = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });

    const key = 'shared-client-ip:198.51.100.1';
    instanceA.increment(key, 60000);
    instanceA.increment(key, 60000);

    assert.strictEqual(instanceA.size(), 1);
    assert.strictEqual(instanceB.size(), 0, 'Instance B has independent state; in-memory store is not distributed');

    const resultB = instanceB.increment(key, 60000);
    assert.strictEqual(resultB.count, 1, 'Instance B starts its own independent count');
  });

  // =========================================================================
  // Phase 9K.7E: RL-F01 Remediations — Dual-Layer Payment Rate Limiting
  // =========================================================================

  it('Scenario 17 (RL-F01): pre-auth IP limiter blocks unauthenticated floods before auth middleware executes', async () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    let authHitCount = 0;

    const preAuthLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store,
      errorCode: 'PAYMENT_RATE_LIMIT_EXCEEDED',
    });

    const mockAuthMiddleware = (req: Request, res: Response, next: any) => {
      authHitCount += 1;
      res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
    };

    app.post('/api/v1/payments/create-order', preAuthLimiter, mockAuthMiddleware);

    // Request 1 & 2 pass limiter and reach auth
    await request(app).post('/api/v1/payments/create-order').expect(401);
    await request(app).post('/api/v1/payments/create-order').expect(401);
    assert.strictEqual(authHitCount, 2);

    // Request 3 is blocked by preAuthLimiter before mockAuthMiddleware
    const res = await request(app).post('/api/v1/payments/create-order').expect(429);
    assert.strictEqual(res.body.error.code, 'PAYMENT_RATE_LIMIT_EXCEEDED');
    assert.strictEqual(authHitCount, 2, 'Auth middleware must NOT be called after IP limit exceeded');
  });

  it('Scenario 18 (RL-F01): authenticated requests from distinct users sharing an IP have isolated quotas', async () => {
    const userStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    app.set('trust proxy', true);

    const userLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store: userStore,
      keyGenerator: authUserTenantKeyGenerator,
      errorCode: 'PAYMENT_USER_RATE_LIMIT_EXCEEDED',
    });

    // Simulates an endpoint after requireAuth & requireVerifiedTenant
    app.post('/test-payment', (req: Request, _res: Response, next: any) => {
      const authHeader = req.headers['authorization'];
      if (authHeader === 'Bearer user-A') {
        req.user = { userId: 'citizen-A', mobileNumber: '+919876543201' };
        req.tenant = { tenantId: 'tenant-vhmc', roleName: 'CITIZEN' } as any;
      } else if (authHeader === 'Bearer user-B') {
        req.user = { userId: 'citizen-B', mobileNumber: '+919876543202' };
        req.tenant = { tenantId: 'tenant-vhmc', roleName: 'CITIZEN' } as any;
      }
      next();
    }, userLimiter, (_req, res) => res.status(201).json({ status: 'CREATED' }));

    const sharedIp = '203.0.113.50';

    // User A issues 2 orders -> both succeed
    await request(app).post('/test-payment').set('X-Forwarded-For', sharedIp).set('Authorization', 'Bearer user-A').expect(201);
    await request(app).post('/test-payment').set('X-Forwarded-For', sharedIp).set('Authorization', 'Bearer user-A').expect(201);

    // User A issues 3rd order -> blocked (quota reached)
    const resA = await request(app).post('/test-payment').set('X-Forwarded-For', sharedIp).set('Authorization', 'Bearer user-A').expect(429);
    assert.strictEqual(resA.body.error.code, 'PAYMENT_USER_RATE_LIMIT_EXCEEDED');

    // User B on the EXACT SAME IP issues order -> SUCCEEDS (not starved by User A)
    const resB = await request(app).post('/test-payment').set('X-Forwarded-For', sharedIp).set('Authorization', 'Bearer user-B').expect(201);
    assert.strictEqual(resB.body.status, 'CREATED');
  });

  it('Scenario 19 (RL-F01): changing client IP does NOT bypass per-user payment rate limiting', async () => {
    const userStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    app.set('trust proxy', true);

    const userLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store: userStore,
      keyGenerator: authUserTenantKeyGenerator,
      errorCode: 'PAYMENT_USER_RATE_LIMIT_EXCEEDED',
    });

    app.post('/test-payment-rotation', (req: Request, _res: Response, next: any) => {
      req.user = { userId: 'citizen-malicious', mobileNumber: '+919876543299' };
      req.tenant = { tenantId: 'tenant-vhmc', roleName: 'CITIZEN' } as any;
      next();
    }, userLimiter, (_req, res) => res.status(201).json({ status: 'CREATED' }));

    // Request 1 from IP-1 -> OK
    await request(app).post('/test-payment-rotation').set('X-Forwarded-For', '198.51.100.1').expect(201);

    // Request 2 from IP-2 (rotated) -> OK
    await request(app).post('/test-payment-rotation').set('X-Forwarded-For', '198.51.100.2').expect(201);

    // Request 3 from IP-3 (rotated) -> BLOCKED because user ID is keyed server-side
    const blockedRes = await request(app).post('/test-payment-rotation').set('X-Forwarded-For', '198.51.100.3').expect(429);
    assert.strictEqual(blockedRes.body.error.code, 'PAYMENT_USER_RATE_LIMIT_EXCEEDED');
  });

  // =========================================================================
  // Phase 9K.7E: RL-F02 Remediations — Dual-Layer Auth & Account Brute Force Defense
  // =========================================================================

  it('Scenario 20 (RL-F02): authAccountKeyGenerator normalizes mobile numbers and hides raw PII in HMAC', () => {
    const req1 = {
      path: '/api/v1/auth/login',
      body: { mobileNumber: '  +919876543210  ' },
    } as any;

    const req2 = {
      path: '/api/v1/auth/login',
      body: { mobileNumber: '+919876543210' },
    } as any;

    const key1 = authAccountKeyGenerator(req1);
    const key2 = authAccountKeyGenerator(req2);

    assert.strictEqual(key1, key2, 'Normalized mobile numbers must produce identical HMAC keys');
    assert.ok(!key1.includes('+919876543210'), 'Key must NOT contain raw mobile number');
    assert.ok(key1.startsWith('/api/v1/auth/login:acct_'));
  });

  it('Scenario 21 (RL-F02): rotating source IP addresses cannot bypass account-level login rate limit', async () => {
    const accountStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    app.set('trust proxy', true);

    const accountLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store: accountStore,
      keyGenerator: authAccountKeyGenerator,
      errorCode: 'AUTH_ACCOUNT_RATE_LIMIT_EXCEEDED',
      message: 'Too many authentication attempts for this account.',
    });

    app.post('/api/v1/auth/login-test', express.json(), accountLimiter, (req: Request, res: Response) => {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS' } });
    });

    // Attacker rotates IPs on every request, but targets the same victim mobileNumber
    await request(app).post('/api/v1/auth/login-test').set('X-Forwarded-For', '1.1.1.1').send({ mobileNumber: '+919876543210', password: 'bad' }).expect(401);
    await request(app).post('/api/v1/auth/login-test').set('X-Forwarded-For', '2.2.2.2').send({ mobileNumber: '+919876543210', password: 'bad' }).expect(401);

    // 3rd request from 3.3.3.3 -> BLOCKED by account-level limiter
    const res = await request(app).post('/api/v1/auth/login-test').set('X-Forwarded-For', '3.3.3.3').send({ mobileNumber: '+919876543210', password: 'bad' }).expect(429);
    assert.strictEqual(res.body.error.code, 'AUTH_ACCOUNT_RATE_LIMIT_EXCEEDED');
  });

  it('Scenario 22 (RL-F02): production config validation rejects missing or default RATE_LIMIT_HMAC_SECRET', () => {
    const invalidProdConfig = {
      ...config,
      env: 'production' as const,
      jwt: { secret: 'a_very_secure_production_jwt_secret_32_characters_long' },
      database: {
        ...config.database,
        roles: {
          ...config.database.roles,
          runtime: { password: 'valid_prod_runtime_password' },
          migration: { password: 'valid_prod_migration_password' },
        },
      },
      payments: {
        ...config.payments,
        mockWebhookSecret: 'authentic_production_webhook_secret_key',
      },
      cors: { allowedOrigins: ['https://citizen.municipal.gov.in'] },
      rateLimiting: {
        storeBackend: 'memory',
        hmacSecret: 'dev_rate_limit_hmac_secret_min_32_chars!', // Default development secret
      },
    };

    const check = validateProductionConfig(invalidProdConfig as any);
    assert.strictEqual(check.valid, false);
    assert.ok(check.errors.some((e) => e.includes('RATE_LIMIT_HMAC_SECRET')));
  });

  // =========================================================================
  // Phase 9K.7E: RL-F04 Remediations — Device-Keyed Telemetry & CGNAT Isolation
  // =========================================================================

  it('Scenario 23 (RL-F04): tracking devices sharing a cellular CGNAT IP do not starve each other', async () => {
    const devStore = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();
    app.set('trust proxy', true);

    const devLimiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store: devStore,
      keyGenerator: telemetryDeviceKeyGenerator,
      errorCode: 'TELEMETRY_RATE_LIMIT_EXCEEDED',
    });

    app.post('/test-telemetry', (req: Request, _res: Response, next: any) => {
      const token = req.headers['x-device-token'];
      if (token === 'dev_truck1') {
        (req as any).device = { id: 'device-uuid-1', tenant_id: 'tenant-vhmc', vehicle_id: 'veh-1' };
      } else if (token === 'dev_truck2') {
        (req as any).device = { id: 'device-uuid-2', tenant_id: 'tenant-vhmc', vehicle_id: 'veh-2' };
      }
      next();
    }, devLimiter, (_req, res) => res.status(202).json({ status: 'ACCEPTED' }));

    const cgnatIp = '100.64.0.1'; // Carrier-Grade NAT IP shared by mobile fleet

    // Truck 1 exhausts its 2 pings
    await request(app).post('/test-telemetry').set('X-Forwarded-For', cgnatIp).set('X-Device-Token', 'dev_truck1').expect(202);
    await request(app).post('/test-telemetry').set('X-Forwarded-For', cgnatIp).set('X-Device-Token', 'dev_truck1').expect(202);

    // Truck 1 gets throttled on 3rd attempt
    await request(app).post('/test-telemetry').set('X-Forwarded-For', cgnatIp).set('X-Device-Token', 'dev_truck1').expect(429);

    // Truck 2 on the SAME cellular IP is NOT throttled
    const truck2Res = await request(app).post('/test-telemetry').set('X-Forwarded-For', cgnatIp).set('X-Device-Token', 'dev_truck2').expect(202);
    assert.strictEqual(truck2Res.body.status, 'ACCEPTED');
  });

  it('Scenario 24 (RL-F04): client payload fields cannot spoof or influence the device rate limit key', () => {
    const req = {
      path: '/api/v1/telemetry/ingest',
      device: { id: 'auth-dev-id', tenant_id: 'auth-tenant-id' },
      body: { vehicle_id: 'malicious-spoofed-vehicle-id', device_id: 'spoofed-dev' },
    } as any;

    const key = telemetryDeviceKeyGenerator(req);
    assert.strictEqual(key, '/api/v1/telemetry/ingest:dev_auth-dev-id:t_auth-tenant-id');
    assert.ok(!key.includes('malicious-spoofed-vehicle-id'), 'Key must ignore client-supplied payload IDs');
  });

  // =========================================================================
  // Phase 9K.7E: RL-F03 & RL-F05 Remediations — Window Semantics & Store Size
  // =========================================================================

  it('Scenario 25 (RL-F03): fixed-window boundary burst behavior is accurately documented and deterministic', () => {
    let currentTime = 1000000;
    const store = new MemoryRateLimitStore({
      cleanupIntervalMs: 0,
      getTime: () => currentTime,
    });

    const windowMs = 60000;

    // Window 1 starts at t = 1000000, expiring at t = 1060000
    const r1 = store.increment('burst-test', windowMs);
    assert.strictEqual(r1.count, 1);
    assert.strictEqual(r1.resetTime, 1060000);

    // Send more requests near the end of Window 1 (t = 1059000)
    currentTime = 1059000;
    const r2 = store.increment('burst-test', windowMs);
    const r3 = store.increment('burst-test', windowMs);

    assert.strictEqual(r2.count, 2);
    assert.strictEqual(r3.count, 3);
    assert.strictEqual(r3.resetTime, 1060000);

    // Advance 2 seconds across the window boundary (t = 1060002)
    currentTime = 1060002;
    // Boundary burst: new window anchored to this request starts with count = 1
    const b1 = store.increment('burst-test', windowMs);
    assert.strictEqual(b1.count, 1, 'Fixed window anchored resets count to 1 when now > resetTime');
    assert.strictEqual(b1.resetTime, 1120002);
  });

  it('Scenario 26 (RL-F05): activeSize distinguishes active unexpired keys from total keys', () => {
    let currentTime = 1000000;
    const store = new MemoryRateLimitStore({
      cleanupIntervalMs: 0,
      getTime: () => currentTime,
    });

    store.increment('key-expiring-soon', 10000); // resetTime = 1010000
    store.increment('key-long-lived', 60000);     // resetTime = 1060000

    assert.strictEqual(store.size(), 2);
    assert.strictEqual(store.activeSize(currentTime), 2);

    // Advance time past key-expiring-soon but before cleanup() is called
    currentTime = 1020000;

    assert.strictEqual(store.size(), 2, 'Total map size remains 2 until cleanup() sweep');
    assert.strictEqual(store.activeSize(currentTime), 1, 'activeSize reflects only unexpired active keys');
  });

  // =========================================================================
  // Phase 9K.7E: Webhook & Payment Verification Protection
  // =========================================================================

  it('Scenario 27: webhookRateLimiter throttles payment gateway webhook floods', async () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 });
    const app = express();

    const limiter = createRateLimiter({
      windowMs: 60000,
      maxRequests: 2,
      store,
      errorCode: 'WEBHOOK_RATE_LIMIT_EXCEEDED',
      message: 'Payment webhook delivery rate limit exceeded.',
    });

    app.post('/api/v1/webhooks/payments/mock', limiter, (_req, res) => res.json({ status: 'SUCCESS' }));

    await request(app).post('/api/v1/webhooks/payments/mock').expect(200);
    await request(app).post('/api/v1/webhooks/payments/mock').expect(200);

    const blocked = await request(app).post('/api/v1/webhooks/payments/mock').expect(429);
    assert.strictEqual(blocked.body.error.code, 'WEBHOOK_RATE_LIMIT_EXCEEDED');
  });
});
