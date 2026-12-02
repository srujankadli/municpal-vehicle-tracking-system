import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app';
import { config } from '../src/config';
import { AuthService } from '../src/services/auth.service';
import { query, migrationPool } from '../src/db/pool';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.7B: Account Deactivation and JWT Revocation Enforcement', () => {
  let adminUserId: string;
  let driverUserId: string;
  let citizenUserId: string;
  let vhmcTenantId: string;

  let adminToken: string;
  let driverToken: string;
  let citizenToken: string;

  before(async () => {
    // Start disposable PostgreSQL server
    await startPostgresTestServer(5442);

    // Fetch seeded tenant (Verdant Hills)
    const { rows: tenantRows } = await query(
      "SELECT id FROM tenants WHERE slug = 'verdant-hills'"
    );
    assert.ok(tenantRows.length > 0, 'Verdant Hills tenant must exist');
    vhmcTenantId = tenantRows[0].id;

    // Fetch seeded users
    const { rows: adminRows } = await query(
      "SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'"
    );
    const { rows: driverRows } = await query(
      "SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'"
    );
    const { rows: citizenRows } = await query(
      "SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'"
    );

    assert.ok(adminRows.length > 0, 'Admin user must exist');
    assert.ok(driverRows.length > 0, 'Driver user must exist');
    assert.ok(citizenRows.length > 0, 'Citizen user must exist');

    adminUserId = adminRows[0].id;
    driverUserId = driverRows[0].id;
    citizenUserId = citizenRows[0].id;

    // Generate valid unexpired JWTs for each active role
    adminToken = AuthService.generateToken({
      userId: adminUserId,
      mobileNumber: adminRows[0].mobile_number,
    });

    driverToken = AuthService.generateToken({
      userId: driverUserId,
      mobileNumber: driverRows[0].mobile_number,
    });

    citizenToken = AuthService.generateToken({
      userId: citizenUserId,
      mobileNumber: citizenRows[0].mobile_number,
    });
  });

  after(async () => {
    // Ensure all users are restored to active status
    const client = await migrationPool.connect();
    try {
      await client.query('UPDATE users SET is_active = TRUE');
    } finally {
      client.release();
    }
    await stopPostgresTestServer();
  });

  describe('1. Active User Authentication and Authorized Access', () => {
    it('active user with valid unexpired JWT can access protected endpoint (/me)', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${citizenToken}`);

      assert.equal(res.status, 200);
      assert.equal(res.body.user.id, citizenUserId);
      assert.equal(res.body.user.is_active, true);
    });

    it('active administrator can access authorized administrative endpoints', async () => {
      const res = await request(app)
        .get('/api/v1/accounting/accounts')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
    });
  });

  describe('2. Immediate Revocation upon User Deactivation', () => {
    it('denies protected requests immediately after user is deactivated in database', async () => {
      // 1. Verify user is initially active and can access /me
      const preRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${citizenToken}`);
      assert.equal(preRes.status, 200);

      // 2. Deactivate citizen account in the database (simulating admin action)
      const client = await migrationPool.connect();
      try {
        await client.query('UPDATE users SET is_active = FALSE WHERE id = $1', [citizenUserId]);
      } finally {
        client.release();
      }

      // 3. Immediately retry using the previously issued, cryptographically valid, unexpired JWT
      const postRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${citizenToken}`);

      assert.equal(postRes.status, 403);
      assert.equal(postRes.body.error.code, 'USER_DEACTIVATED');
      assert.match(postRes.body.error.message, /deactivated/i);

      // Restore active status for subsequent tests
      const restoreClient = await migrationPool.connect();
      try {
        await restoreClient.query('UPDATE users SET is_active = TRUE WHERE id = $1', [citizenUserId]);
      } finally {
        restoreClient.release();
      }
    });
  });

  describe('3. Nonexistent User Referenced by Valid Token', () => {
    it('denies requests if user ID in token does not exist in users table (HTTP 401)', async () => {
      const nonexistentUserId = '00000000-0000-0000-0000-000000000000';
      const rogueToken = AuthService.generateToken({
        userId: nonexistentUserId,
        mobileNumber: '+910000000000',
      });

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${rogueToken}`);

      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'USER_NOT_FOUND');
    });
  });

  describe('4. Expired and Invalid Token Invariants', () => {
    it('rejects expired JWT tokens (HTTP 401)', async () => {
      const expiredToken = jwt.sign(
        { userId: citizenUserId, mobileNumber: '+919876543213' },
        config.jwt.secret,
        { expiresIn: '-1s' }
      );

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);

      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'INVALID_TOKEN');
    });

    it('rejects invalidly signed or malformed tokens (HTTP 401)', async () => {
      const forgedToken = jwt.sign(
        { userId: citizenUserId, mobileNumber: '+919876543213' },
        'wrong_secret_key_that_does_not_match_config_at_all!'
      );

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${forgedToken}`);

      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'INVALID_TOKEN');
    });

    it('rejects requests missing Bearer prefix or Authorization header (HTTP 401)', async () => {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Basic dXNlcjpwYXNz');

      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'UNAUTHENTICATED');
    });
  });

  describe('5. Role-Specific Deactivation Enforcement', () => {
    it('deactivated administrator cannot access administrative endpoints (HTTP 403)', async () => {
      // Deactivate admin
      const client = await migrationPool.connect();
      try {
        await client.query('UPDATE users SET is_active = FALSE WHERE id = $1', [adminUserId]);
      } finally {
        client.release();
      }

      const res = await request(app)
        .get('/api/v1/accounting/accounts')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'USER_DEACTIVATED');

      // Restore admin
      const restoreClient = await migrationPool.connect();
      try {
        await restoreClient.query('UPDATE users SET is_active = TRUE WHERE id = $1', [adminUserId]);
      } finally {
        restoreClient.release();
      }
    });

    it('deactivated driver cannot access driver portal endpoints (HTTP 403)', async () => {
      // Deactivate driver
      const client = await migrationPool.connect();
      try {
        await client.query('UPDATE users SET is_active = FALSE WHERE id = $1', [driverUserId]);
      } finally {
        client.release();
      }

      const res = await request(app)
        .get('/api/v1/driver/portal/me')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'USER_DEACTIVATED');

      // Restore driver
      const restoreClient = await migrationPool.connect();
      try {
        await restoreClient.query('UPDATE users SET is_active = TRUE WHERE id = $1', [driverUserId]);
      } finally {
        restoreClient.release();
      }
    });

    it('deactivated citizen cannot access citizen tracking endpoints (HTTP 403)', async () => {
      // Deactivate citizen
      const client = await migrationPool.connect();
      try {
        await client.query('UPDATE users SET is_active = FALSE WHERE id = $1', [citizenUserId]);
      } finally {
        client.release();
      }

      const res = await request(app)
        .get('/api/v1/citizen/tracking')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'USER_DEACTIVATED');

      // Restore citizen
      const restoreClient = await migrationPool.connect();
      try {
        await restoreClient.query('UPDATE users SET is_active = TRUE WHERE id = $1', [citizenUserId]);
      } finally {
        restoreClient.release();
      }
    });
  });

  describe('6. Fail-Closed Behavior on Database Failure', () => {
    it('fails closed with HTTP 503 if database lookup encounters connection error', async () => {
      // Temporarily mock getUserAccountStatus to simulate database connection loss
      const originalMethod = AuthService.getUserAccountStatus;
      (AuthService as any).getUserAccountStatus = async () => {
        throw new Error('DATABASE_CONNECTION_LOST: Connection terminated unexpectedly');
      };

      try {
        const res = await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${citizenToken}`);

        assert.equal(res.status, 503);
        assert.equal(res.body.error.code, 'DATABASE_UNAVAILABLE');
      } finally {
        (AuthService as any).getUserAccountStatus = originalMethod;
      }
    });
  });

  describe('7. Tenant Isolation and Role-Based Authorization', () => {
    it('tenant isolation remains intact: active user cannot access foreign tenant data', async () => {
      // Citizen of VHMC attempting to access another tenant
      const foreignTenantId = '22222222-2222-2222-2222-222222222222';

      const res = await request(app)
        .get('/api/v1/tenants/current')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', foreignTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_TENANT_ACCESS');
    });

    it('role-based authorization remains enforced for active users (Citizen cannot post journals)', async () => {
      const res = await request(app)
        .post('/api/v1/accounting/journals')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          entryNumber: 'JE-ROGUE-AUTH-01',
          postingDate: '2026-03-01',
          businessEventType: 'MANUAL_TEST',
          businessEventId: 'EVT-ROGUE-01',
          description: 'Citizen posting attempt',
          lines: [],
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_MUNICIPAL_ADMIN_ONLY');
    });

    it('deactivated user cannot log in or generate new tokens (/api/v1/auth/login, HTTP 403)', async () => {
      // Deactivate citizen
      const client = await migrationPool.connect();
      try {
        await client.query('UPDATE users SET is_active = FALSE WHERE id = $1', [citizenUserId]);
      } finally {
        client.release();
      }

      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({
          mobileNumber: '+919876543213',
          password: 'DemoPass@2026!',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'USER_DEACTIVATED');

      // Restore citizen
      const restoreClient = await migrationPool.connect();
      try {
        await restoreClient.query('UPDATE users SET is_active = TRUE WHERE id = $1', [citizenUserId]);
      } finally {
        restoreClient.release();
      }
    });
  });
});
