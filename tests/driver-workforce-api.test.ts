import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.27: Driver Workforce Management & Operational Visibility API Integration Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcAdminToken: string;
  let vhmcAdminUserId: string;
  let vhmcSupervisorToken: string;
  let vhmcDriverToken: string;
  let vhmcDriverUserId: string;
  let vhmcCitizenToken: string;
  let onpSupervisorToken: string;
  let secondDriverUserId: string;
  let secondDriverToken: string;
  let vhmcVehicleId: string;
  let vhmcLocalityId: string;

  before(async () => {
    // Start isolated PostgreSQL test cluster on port 5436
    await startPostgresTestServer(5436);

    const client = await runtimePool.connect();
    try {
      // 1. Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      vhmcTenantId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      onpTenantId = t2Rows[0].id;

      // 2. Resolve Users & Generate JWT Tokens
      // Admin (Aarav Sharma in VHMC)
      const { rows: adm1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      vhmcAdminUserId = adm1[0].id;
      vhmcAdminToken = AuthService.generateToken({ userId: adm1[0].id, mobileNumber: adm1[0].mobile_number });

      // Supervisor (Vikram Singh in VHMC)
      const { rows: sup1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      vhmcSupervisorToken = AuthService.generateToken({ userId: sup1[0].id, mobileNumber: sup1[0].mobile_number });

      // Driver 1 (Ramesh Kumar in VHMC)
      const { rows: drv1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      vhmcDriverUserId = drv1[0].id;
      vhmcDriverToken = AuthService.generateToken({ userId: drv1[0].id, mobileNumber: drv1[0].mobile_number });

      // Citizen (Sunita Patel in VHMC)
      const { rows: cit1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenToken = AuthService.generateToken({ userId: cit1[0].id, mobileNumber: cit1[0].mobile_number });

      // Create Driver 2 in VHMC (Suresh Yadav) to test multiple driver directory and other-driver access restrictions
      const { rows: driverRoleRows } = await client.query("SELECT id FROM user_roles WHERE role_name = 'COLLECTION_STAFF'");
      const driverRoleId = driverRoleRows[0].id;

      const { rows: drv2 } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name, email, is_active)
        VALUES ('+919876543299', 'dummyhash', 'Suresh Yadav (Driver 2)', 'suresh.demo@example.com', TRUE)
        ON CONFLICT (mobile_number) DO UPDATE SET full_name = EXCLUDED.full_name
        RETURNING id, mobile_number
      `);
      secondDriverUserId = drv2[0].id;
      secondDriverToken = AuthService.generateToken({ userId: secondDriverUserId, mobileNumber: drv2[0].mobile_number });

      await withTenantTransaction(vhmcTenantId, async (tx) => {
        await tx.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
          VALUES ($1, $2, $3, TRUE, TRUE)
          ON CONFLICT (user_id, tenant_id) DO NOTHING
        `, [secondDriverUserId, vhmcTenantId, driverRoleId]);
      });

      // ONP Supervisor
      const onpSupervisorUserId = '99999999-9999-9999-9999-999999999999';
      const { rows: supRole } = await client.query("SELECT id FROM user_roles WHERE role_name = 'FIELD_SUPERVISOR'");
      await withTenantTransaction(onpTenantId, async (tx) => {
        await tx.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
          VALUES ($1, $2, $3, TRUE, TRUE)
          ON CONFLICT (user_id, tenant_id) DO UPDATE SET role_id = EXCLUDED.role_id, is_active = TRUE
        `, [onpSupervisorUserId, onpTenantId, supRole[0].id]);
      });
      onpSupervisorToken = AuthService.generateToken({ userId: onpSupervisorUserId, mobileNumber: '+919999999999' });

      // Resolve Vehicle & Locality in VHMC under tenant RLS context
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: vehRows } = await tx.query(
          "SELECT id FROM vehicles WHERE tenant_id = $1 AND operational_status = 'ACTIVE' LIMIT 1",
          [vhmcTenantId]
        );
        vhmcVehicleId = vehRows[0].id;

        const { rows: locRows } = await tx.query(
          "SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1",
          [vhmcTenantId]
        );
        vhmcLocalityId = locRows[0].id;
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  describe('Step 2 & 8: Driver Directory Authorization & Sensitivity Protections', () => {
    it('allows Municipal Admin to query driver directory with masked contact details', async () => {
      const res = await request(app)
        .get('/api/v1/drivers')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data.drivers));
      assert.ok(res.body.data.drivers.length >= 2, 'Should return at least Ramesh and Suresh');

      // Verify masking: Raw phone number should NOT be in directory items
      const ramesh = res.body.data.drivers.find((d: any) => d.driverUserId === vhmcDriverUserId);
      assert.ok(ramesh, 'Ramesh Kumar should be present in directory');
      assert.strictEqual(ramesh.fullName, 'Ramesh Kumar (Demo Staff)');
      assert.strictEqual(ramesh.mobileMasked, '+9198*** **212');
      assert.notStrictEqual(ramesh.mobileMasked, '+919876543212');
      assert.ok(ramesh.emailMasked.includes('***'));

      // Check summary statistics
      assert.ok(typeof res.body.data.summary.totalDrivers === 'number');
      assert.ok(typeof res.body.data.summary.activeDrivers === 'number');
      assert.ok(typeof res.body.data.summary.driversOnShift === 'number');
    });

    it('allows Field Supervisor to query driver directory with filters', async () => {
      const res = await request(app)
        .get(`/api/v1/drivers?search=Ramesh&localityId=${vhmcLocalityId}`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      const ramesh = res.body.data.drivers.find((d: any) => d.driverUserId === vhmcDriverUserId);
      assert.ok(ramesh);
    });

    it('rejects Citizen access to driver directory with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/drivers')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_STAFF_DIRECTORY');
    });

    it('rejects Driver access to general driver directory with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/drivers')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_STAFF_DIRECTORY');
    });

    it('rejects unauthenticated requests to driver directory with HTTP 401', async () => {
      const res = await request(app)
        .get('/api/v1/drivers')
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 401);
    });
  });

  describe('Cross-Tenant Isolation', () => {
    it('strictly isolates driver directory between tenants', async () => {
      // ONP Supervisor queries ONP driver directory
      const res = await request(app)
        .get('/api/v1/drivers')
        .set('Authorization', `Bearer ${onpSupervisorToken}`)
        .set('X-Tenant-Id', onpTenantId);

      assert.strictEqual(res.status, 200);
      // VHMC driver (Ramesh Kumar) must NEVER appear in ONP results
      const ramesh = res.body.data.drivers.find((d: any) => d.driverUserId === vhmcDriverUserId);
      assert.strictEqual(ramesh, undefined, 'Tenant 1 driver must not leak into Tenant 2');
    });

    it('returns 404 when querying another tenant driver detail', async () => {
      const res = await request(app)
        .get(`/api/v1/drivers/${vhmcDriverUserId}`)
        .set('Authorization', `Bearer ${onpSupervisorToken}`)
        .set('X-Tenant-Id', onpTenantId);

      assert.strictEqual(res.status, 404);
      assert.strictEqual(res.body.error.code, 'DRIVER_NOT_FOUND');
    });
  });

  describe('Driver Self-Access vs Other-Driver Access', () => {
    it('allows driver to access own profile via /api/v1/driver/me/profile', async () => {
      const res = await request(app)
        .get('/api/v1/driver/me/profile')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.profile.driverUserId, vhmcDriverUserId);
      assert.ok(res.body.data.dataGapsNotice);
      assert.ok(Array.isArray(res.body.data.dataGapsNotice.missingFields));
    });

    it('allows driver to access own detail via /api/v1/drivers/:id', async () => {
      const res = await request(app)
        .get(`/api/v1/drivers/${vhmcDriverUserId}`)
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.data.profile.driverUserId, vhmcDriverUserId);
    });

    it('rejects driver attempting to view another driver detail with HTTP 403', async () => {
      // Driver Ramesh attempts to access Driver Suresh's profile
      const res = await request(app)
        .get(`/api/v1/drivers/${secondDriverUserId}`)
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_PROFILE_ACCESS');
    });
  });

  describe('Assignment & Shift Consistency Workflow', () => {
    it('allows supervisor to assign / reassign driver shift', async () => {
      const shiftDate = '2026-10-25';
      const res = await request(app)
        .post(`/api/v1/drivers/${vhmcDriverUserId}/shifts`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          vehicleId: vhmcVehicleId,
          localityId: vhmcLocalityId,
          shiftDate,
          shiftStatus: 'PLANNED',
        });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.shiftDate, shiftDate);
      assert.strictEqual(res.body.data.shiftStatus, 'PLANNED');
      assert.strictEqual(res.body.data.vehicleId, vhmcVehicleId);
      assert.strictEqual(res.body.data.localityId, vhmcLocalityId);
    });

    it('rejects driver attempting to reassign own shift with HTTP 403', async () => {
      const res = await request(app)
        .post(`/api/v1/drivers/${vhmcDriverUserId}/shifts`)
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          vehicleId: vhmcVehicleId,
          localityId: vhmcLocalityId,
          shiftDate: '2026-10-26',
          shiftStatus: 'ACTIVE',
        });

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_SHIFT_ASSIGNMENT');
    });

    it('rejects assignment with invalid vehicle or non-existent locality', async () => {
      const fakeUuid = '00000000-0000-0000-0000-000000000000';
      const res = await request(app)
        .post(`/api/v1/drivers/${vhmcDriverUserId}/shifts`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          vehicleId: fakeUuid,
          localityId: vhmcLocalityId,
          shiftDate: '2026-10-25',
        });

      assert.strictEqual(res.status, 404);
      assert.strictEqual(res.body.error.code, 'VEHICLE_NOT_FOUND');
    });
  });

  describe('Zero-Denominator Handling & Factual Stop Calculations', () => {
    it('returns null or 0.0 completion rate when driver has 0 recorded stops', async () => {
      // Driver Suresh has 0 stop records logged
      const res = await request(app)
        .get(`/api/v1/drivers/${secondDriverUserId}`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.data.collectionSummary.recordedStopsCount, 0);
      assert.strictEqual(
        res.body.data.collectionSummary.completionRatePercentage,
        null,
        'Must not fabricate 100% completion rate when 0 stops were logged'
      );
    });
  });

  describe('Input Validation & Error Handling', () => {
    it('returns 400 for invalid UUID in driver detail endpoint', async () => {
      const res = await request(app)
        .get('/api/v1/drivers/not-a-valid-uuid')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'INVALID_DRIVER_ID');
    });

    it('returns empty array when search query matches no drivers', async () => {
      const res = await request(app)
        .get('/api/v1/drivers?search=NonExistentDriverNameXYZ')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.data.drivers.length, 0);
      assert.strictEqual(res.body.data.pagination.totalCount, 0);
      // Summary cards still truthfully reflect tenant workforce totals
      assert.ok(res.body.data.summary.totalDrivers >= 2);
    });

    it('returns 404 when querying a non-existent driver UUID within the same tenant', async () => {
      const randomUuid = 'a0000000-0000-0000-0000-000000000001';
      const res = await request(app)
        .get(`/api/v1/drivers/${randomUuid}`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 404);
      assert.strictEqual(res.body.error.code, 'DRIVER_NOT_FOUND');
    });

    it('truthfully reports zero metrics for a tenant with no drivers (empty state)', async () => {
      const res = await request(app)
        .get('/api/v1/drivers')
        .set('Authorization', `Bearer ${onpSupervisorToken}`)
        .set('X-Tenant-Id', onpTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.data.drivers.length, 0);
      assert.strictEqual(res.body.data.summary.totalDrivers, 0);
      assert.strictEqual(res.body.data.summary.activeDrivers, 0);
      assert.strictEqual(res.body.data.summary.driversOnShift, 0);
      assert.strictEqual(res.body.data.pagination.totalCount, 0);
    });

    it('verifies telemetry freshness fields in active driver shift', async () => {
      const res = await request(app)
        .get(`/api/v1/drivers/${vhmcDriverUserId}`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      const shift = res.body.data.currentShift;
      assert.ok(shift, 'Ramesh should have an active shift today');
      assert.ok('telemetryFreshness' in shift);
      assert.ok('telemetryTimestamp' in shift);
    });
  });
});
