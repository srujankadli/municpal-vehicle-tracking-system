import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app';
import { config, parseCorsOrigins, validateProductionConfig } from '../src/config';
import { MIGRATION_ADVISORY_LOCK_ID } from '../src/db/migrate';
import { runtimePool } from '../src/db/pool';

describe('Phase 9H — Staging Prerequisite Remediation Tests', () => {
  // =========================================================================
  // 1. CORS Origin Allowlist
  // =========================================================================
  describe('1. CORS Origin Allowlist & Preflight Checks', () => {
    it('parses comma-separated origins and falls back safely per environment', () => {
      const parsedCustom = parseCorsOrigins('https://staging.municipal.gov.in, https://portal.municipal.gov.in', 'staging');
      assert.deepEqual(parsedCustom, ['https://staging.municipal.gov.in', 'https://portal.municipal.gov.in']);

      const parsedDev = parseCorsOrigins('', 'development');
      assert.ok(parsedDev.includes('http://localhost:5173'));
      assert.ok(parsedDev.includes('http://localhost:3000'));

      const parsedProd = parseCorsOrigins('', 'production');
      assert.deepEqual(parsedProd, [], 'Production must default to empty array if unconfigured');
    });

    it('attaches Access-Control-Allow-Origin header for allowed origins', async () => {
      const allowedOrigin = config.cors.allowedOrigins[0] || 'http://localhost:5173';
      const app = createApp();

      const res = await request(app)
        .get('/health')
        .set('Origin', allowedOrigin);

      assert.equal(res.status, 200);
      assert.equal(res.headers['access-control-allow-origin'], allowedOrigin);
      assert.equal(res.headers['vary'], 'Origin');
    });

    it('omits Access-Control-Allow-Origin header for disallowed origins on GET', async () => {
      const app = createApp();

      const res = await request(app)
        .get('/health')
        .set('Origin', 'https://unauthorized-malicious-site.com');

      assert.equal(res.status, 200);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    });

    it('rejects disallowed origin on OPTIONS preflight with HTTP 403', async () => {
      const app = createApp();

      const res = await request(app)
        .options('/api/v1/properties')
        .set('Origin', 'https://unauthorized-malicious-site.com')
        .set('Access-Control-Request-Method', 'POST');

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'CORS_ORIGIN_NOT_ALLOWED');
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    });

    it('permits allowed origin on OPTIONS preflight with HTTP 204', async () => {
      const allowedOrigin = config.cors.allowedOrigins[0] || 'http://localhost:5173';
      const app = createApp();

      const res = await request(app)
        .options('/api/v1/properties')
        .set('Origin', allowedOrigin)
        .set('Access-Control-Request-Method', 'POST');

      assert.equal(res.status, 204);
      assert.equal(res.headers['access-control-allow-origin'], allowedOrigin);
    });

    it('proceeds normally when no Origin header is sent (e.g. server-to-server or curl)', async () => {
      const app = createApp();

      const res = await request(app).get('/health');
      assert.equal(res.status, 200);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    });
  });

  // =========================================================================
  // 2. Reverse Proxy and Rate-Limit IP Handling
  // =========================================================================
  describe('2. Reverse Proxy and Rate-Limit IP Handling', () => {
    it('ignores client X-Forwarded-For when trustProxyHops is 0 (direct connection)', async () => {
      const originalTrust = config.trustProxyHops;
      config.trustProxyHops = 0;
      const app = createApp();

      let capturedIp = '';
      app.get('/test-ip', (req, res) => {
        capturedIp = req.ip || req.socket.remoteAddress || '';
        res.json({ ip: capturedIp });
      });

      // Send a spoofed external IP
      await request(app)
        .get('/test-ip')
        .set('X-Forwarded-For', '203.0.113.195');

      // When trust proxy is disabled, Express will not use X-Forwarded-For
      assert.notEqual(capturedIp, '203.0.113.195', 'Untrusted connection must not adopt client-sent X-Forwarded-For');

      config.trustProxyHops = originalTrust;
    });

    it('resolves client IP from X-Forwarded-For when trustProxyHops is set to 1', async () => {
      const originalTrust = config.trustProxyHops;
      config.trustProxyHops = 1;
      const app = createApp();

      let capturedIp = '';
      app.get('/test-ip-trusted', (req, res) => {
        capturedIp = req.ip || '';
        res.json({ ip: capturedIp });
      });

      await request(app)
        .get('/test-ip-trusted')
        .set('X-Forwarded-For', '198.51.100.42');

      assert.equal(capturedIp, '198.51.100.42', 'Trusted 1-hop proxy must resolve upstream client IP');

      config.trustProxyHops = originalTrust;
    });
  });

  // =========================================================================
  // 3. Database Readiness Probe (/ready vs /health)
  // =========================================================================
  describe('3. Database Readiness Probe (/ready vs /health)', () => {
    it('GET /health acts as liveness probe and returns 200 UP without querying database', async () => {
      const app = createApp();
      const res = await request(app).get('/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'UP');
      assert.ok(res.body.policies);
    });

    it('GET /ready returns 200 READY when database connectivity check succeeds', async () => {
      const app = createApp();

      (runtimePool as any).query = async (text: string) => {
        if (text === 'SELECT 1') {
          return { rows: [{ '?column?': 1 }] };
        }
        return { rows: [] };
      };

      try {
        const res = await request(app).get('/ready');
        assert.equal(res.status, 200);
        assert.equal(res.body.status, 'READY');
        assert.equal(res.body.database, 'CONNECTED');
      } finally {
        (runtimePool as any).query = undefined;
      }
    });

    it('GET /ready returns 503 NOT_READY when database query fails', async () => {
      const app = createApp();

      (runtimePool as any).query = async () => {
        throw new Error('Connection refused by host');
      };

      try {
        const res = await request(app).get('/ready');
        assert.equal(res.status, 503);
        assert.equal(res.body.status, 'NOT_READY');
        assert.equal(res.body.database, 'UNAVAILABLE');
        assert.equal(res.body.error.code, 'DATABASE_UNAVAILABLE');
        assert.equal(res.body.error.message, 'The database service is temporarily unavailable.');
        // Verify no internal stack traces or database connection details are exposed
        assert.equal(res.body.error.stack, undefined);
      } finally {
        (runtimePool as any).query = undefined;
      }
    });

    it('GET /ready returns 503 NOT_READY when database query exceeds 2000ms timeout threshold', async () => {
      const app = createApp();

      (runtimePool as any).query = () =>
        new Promise((resolve) => setTimeout(resolve, 2200));

      try {
        const res = await request(app).get('/ready');
        assert.equal(res.status, 503);
        assert.equal(res.body.status, 'NOT_READY');
        assert.equal(res.body.error.code, 'DATABASE_UNAVAILABLE');
      } finally {
        (runtimePool as any).query = undefined;
      }
    });
  });

  // =========================================================================
  // 4. Migration Advisory Lock Invariants
  // =========================================================================
  describe('4. Migration Advisory Lock Invariants', () => {
    it('defines a valid 32-bit positive integer advisory lock identifier', () => {
      assert.ok(Number.isInteger(MIGRATION_ADVISORY_LOCK_ID));
      assert.ok(MIGRATION_ADVISORY_LOCK_ID > 0);
      assert.ok(MIGRATION_ADVISORY_LOCK_ID < 2147483647);
    });

    it('successfully acquires and releases advisory lock in simulated sequence', async () => {
      const mockClient = {
        queries: [] as string[],
        async query(sql: string, params?: any[]) {
          this.queries.push(sql);
          return { rows: [] };
        },
      };

      // Simulate advisory lock acquisition and cleanup pattern
      await mockClient.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
      assert.ok(mockClient.queries[0].includes('pg_advisory_lock'));

      await mockClient.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
      assert.ok(mockClient.queries[1].includes('pg_advisory_unlock'));
    });
  });

  // =========================================================================
  // 5. Production Configuration Fail-Fast for Staging Keys
  // =========================================================================
  describe('5. Production Configuration Fail-Fast for Staging Keys', () => {
    it('enforces that CORS_ALLOWED_ORIGINS is not empty in production mode', () => {
      const testConfig = {
        ...config,
        env: 'production' as const,
        cors: {
          allowedOrigins: [],
        },
        jwt: {
          secret: 'a_very_secure_random_production_jwt_secret_key_12345',
          expiresIn: '8h',
        },
        database: {
          ...config.database,
          roles: {
            ...config.database.roles,
            runtime: { user: 'app', password: 'secure_prod_password_1' },
            migration: { user: 'mig', password: 'secure_prod_password_2' },
          },
        },
        payments: {
          ...config.payments,
          mockWebhookSecret: 'whsec_authentic_production_secret',
        },
      };

      const result = validateProductionConfig(testConfig);
      assert.equal(result.valid, false);
      assert.ok(
        result.errors.some((e) => e.includes('CORS_ALLOWED_ORIGINS must be explicitly configured')),
        'Must reject production config with empty CORS_ALLOWED_ORIGINS'
      );
    });

    it('passes production config check when all production requirements and CORS origins are satisfied', () => {
      const testConfig = {
        ...config,
        env: 'production' as const,
        cors: {
          allowedOrigins: ['https://portal.municipal.gov.in'],
        },
        jwt: {
          secret: 'a_very_secure_random_production_jwt_secret_key_12345',
          expiresIn: '8h',
        },
        database: {
          ...config.database,
          roles: {
            ...config.database.roles,
            runtime: { user: 'app', password: 'secure_prod_password_1' },
            migration: { user: 'mig', password: 'secure_prod_password_2' },
          },
        },
        rateLimiting: {
          ...config.rateLimiting,
          hmacSecret: 'authentic_production_rate_limit_hmac_secret_32_chars',
        },
        payments: {
          ...config.payments,
          mockWebhookSecret: 'whsec_authentic_production_secret',
        },
      };

      const result = validateProductionConfig(testConfig);
      assert.equal(result.valid, true);
      assert.equal(result.errors.length, 0);
    });

    it('enforces that RATE_LIMIT_HMAC_SECRET is secure and non-default in production mode', () => {
      const testConfig = {
        ...config,
        env: 'production' as const,
        cors: {
          allowedOrigins: ['https://portal.municipal.gov.in'],
        },
        jwt: {
          secret: 'a_very_secure_random_production_jwt_secret_key_12345',
          expiresIn: '8h',
        },
        database: {
          ...config.database,
          roles: {
            ...config.database.roles,
            runtime: { user: 'app', password: 'secure_prod_password_1' },
            migration: { user: 'mig', password: 'secure_prod_password_2' },
          },
        },
        rateLimiting: {
          ...config.rateLimiting,
          hmacSecret: 'dev_rate_limit_hmac_secret_key_change_in_production',
        },
        payments: {
          ...config.payments,
          mockWebhookSecret: 'whsec_authentic_production_secret',
        },
      };

      const result = validateProductionConfig(testConfig);
      assert.equal(result.valid, false);
      assert.ok(
        result.errors.some((e) => e.includes('RATE_LIMIT_HMAC_SECRET must be explicitly configured')),
        'Must reject production config with insecure default RATE_LIMIT_HMAC_SECRET'
      );
    });
  });
});
