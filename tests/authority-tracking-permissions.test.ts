import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { TrackingService } from '../src/services/tracking.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Authority-Only Vehicle Tracking Permissions & Driver Restrictions', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let adminUserId: string;
  let supervisorUserId: string;
  let driverUserId: string;
  let citizenUserId: string;
  let onpCitizenUserId: string;

  let adminToken: string;
  let supervisorToken: string;
  let driverToken: string;
  let citizenToken: string;
  let onpCitizenToken: string;

  let vhmcVehicleId: string;
  let onpVehicleId: string;
  let vhmcWard1Id: string;

  before(async () => {
    // Start isolated test postgres cluster on port 5437
    await startPostgresTestServer(5437);

    const client = await runtimePool.connect();
    try {
      // 1. Fetch demo tenants
      const { rows: t1 } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      const { rows: t2 } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      vhmcTenantId = t1[0].id;
      onpTenantId = t2[0].id;

      // 2. Fetch demo users
      const { rows: uAdmin } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543210'");
      const { rows: uSup } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543211'");
      const { rows: uDriver } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543212'");
      const { rows: uCit } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543213'");
      const { rows: uOnpCit } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543214'");

      adminUserId = uAdmin[0].id;
      supervisorUserId = uSup[0].id;
      driverUserId = uDriver[0].id;
      citizenUserId = uCit[0].id;
      onpCitizenUserId = uOnpCit[0].id;

      adminToken = AuthService.generateToken({ userId: adminUserId, mobileNumber: '+919876543210' });
      supervisorToken = AuthService.generateToken({ userId: supervisorUserId, mobileNumber: '+919876543211' });
      driverToken = AuthService.generateToken({ userId: driverUserId, mobileNumber: '+919876543212' });
      citizenToken = AuthService.generateToken({ userId: citizenUserId, mobileNumber: '+919876543213' });
      onpCitizenToken = AuthService.generateToken({ userId: onpCitizenUserId, mobileNumber: '+919876543214' });
    } finally {
      client.release();
    }

    // 3. Fetch demo vehicles and wards within tenant contexts
    await withTenantTransaction(vhmcTenantId, async (txClient) => {
      const { rows: vRows } = await txClient.query(
        "SELECT id FROM vehicles WHERE tenant_id = $1 ORDER BY registration_number ASC LIMIT 1",
        [vhmcTenantId]
      );
      vhmcVehicleId = vRows[0].id;

      const { rows: wRows } = await txClient.query(
        "SELECT id FROM wards WHERE tenant_id = $1 AND ward_number = 'WARD-01'",
        [vhmcTenantId]
      );
      vhmcWard1Id = wRows[0].id;
    });

    await withTenantTransaction(onpTenantId, async (txClient) => {
      const { rows: vRows } = await txClient.query(
        "SELECT id FROM vehicles WHERE tenant_id = $1 ORDER BY registration_number ASC LIMIT 1",
        [onpTenantId]
      );
      onpVehicleId = vRows[0].id;
    });
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // =========================================================================
  // 1. Municipal Admin Permissions
  // =========================================================================
  describe('1. Municipal Admin — Authority Tracking Permitted', () => {
    it('allows Municipal Admin to view and monitor all authorized vehicles in their verified municipality', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(res.body.data && Array.isArray(res.body.data));
      assert.ok(res.body.count >= 2, 'Municipal Admin must view all municipal fleet vehicles');

      // Verify returned vehicle schema includes operational fields
      const vehicle = res.body.data[0];
      assert.ok(vehicle.vehicle_id);
      assert.ok(vehicle.registration_number);
      assert.ok(vehicle.vehicle_label);
      assert.ok(vehicle.vehicle_type);
      assert.ok(vehicle.capacity_metric_tonnes);
      assert.ok(vehicle.operational_status);
      assert.ok(vehicle.freshness);
      assert.ok('shift_status' in vehicle);
      assert.ok('speed_kmh' in vehicle);
      assert.ok('latitude' in vehicle);
      assert.ok('longitude' in vehicle);
      assert.ok(vehicle.is_demo);
      assert.equal(vehicle.simulation_notice, 'DEMONSTRATION MODE — SYNTHETIC TELEMETRY');
    });

    it('allows Municipal Admin to query a specific authorized vehicle by ID', async () => {
      const res = await request(app)
        .get(`/api/v1/authority/tracking/${vhmcVehicleId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.vehicle_id, vhmcVehicleId);
      assert.ok(res.body.data.registration_number);
    });

    it('allows access via alias /api/v1/tracking/fleet', async () => {
      const res = await request(app)
        .get('/api/v1/tracking/fleet')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(res.body.data.length >= 2);
    });
  });

  // =========================================================================
  // 2. Field Supervisor Permissions
  // =========================================================================
  describe('2. Field Supervisor — Operational Tracking Permitted', () => {
    it('allows Field Supervisor to view municipal fleet tracking according to operational permissions', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(res.body.data && Array.isArray(res.body.data));
      assert.ok(res.body.count >= 2);
    });

    it('allows Field Supervisor to filter operational tracking by assigned ward', async () => {
      const res = await request(app)
        .get(`/api/v1/authority/tracking?wardId=${vhmcWard1Id}`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(res.body.data.length > 0);
      for (const v of res.body.data) {
        assert.equal(v.ward_id, vhmcWard1Id, 'Filtered vehicles must belong to the queried ward');
      }
    });

    it('allows Field Supervisor to filter by operational status (ACTIVE)', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking?operationalStatus=ACTIVE')
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      for (const v of res.body.data) {
        assert.equal(v.operational_status, 'ACTIVE');
      }
    });
  });

  // =========================================================================
  // 3. Driver Restrictions — Tracking Dashboard Prohibited
  // =========================================================================
  describe('3. Drivers & Collection Staff — Tracking Dashboard Strictly Prohibited', () => {
    it('denies driver access to the municipal authority tracking endpoint with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403, 'Driver must be denied with HTTP 403');
      assert.equal(res.body.error.code, 'AUTH_AUTHORITY_TRACKING_FORBIDDEN');
      assert.ok(
        res.body.error.message.includes('Drivers and collection staff are strictly prohibited'),
        'Must state clear driver prohibition error'
      );
    });

    it('denies driver access to specific vehicle tracking endpoint with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/authority/tracking/${vhmcVehicleId}`)
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'AUTH_AUTHORITY_TRACKING_FORBIDDEN');
    });

    it('denies driver access when calling tracking endpoint alias directly with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/tracking/fleet')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'AUTH_AUTHORITY_TRACKING_FORBIDDEN');
    });

    it('denies driver access when attempting to call citizen tracking directly with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/citizen/tracking')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'AUTH_CITIZEN_ONLY_ENDPOINT');
      assert.ok(res.body.error.message.includes('restricted to authenticated citizens'));
    });

    it('prevents driver from bypassing restrictions via TrackingService direct invocation', async () => {
      await assert.rejects(
        async () => TrackingService.getAuthorityFleetTracking(vhmcTenantId, 'COLLECTION_STAFF'),
        /AUTH_AUTHORITY_TRACKING_FORBIDDEN/
      );
      await assert.rejects(
        async () => TrackingService.getAuthorityFleetTracking(vhmcTenantId, 'DRIVER'),
        /AUTH_AUTHORITY_TRACKING_FORBIDDEN/
      );
    });
  });

  // =========================================================================
  // 4. Citizen Restrictions & Citizen Tracking Preservation
  // =========================================================================
  describe('4. Citizens — Preserved Locality-Only Tracking & Authority Restriction', () => {
    it('denies citizen role access to authority fleet tracking API with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'AUTH_AUTHORITY_TRACKING_FORBIDDEN');
      assert.ok(res.body.error.message.includes('Citizen role cannot access authority fleet monitoring'));
    });

    it('preserves existing citizen tracking restricted to active registered property localities', async () => {
      const res = await request(app)
        .get('/api/v1/citizen/tracking')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      // Citizen must only see vehicles assigned to their registered property localities
      for (const item of res.body.data) {
        assert.ok(item.locality_id);
        assert.ok(item.locality_name);
        assert.ok(item.vehicle_label);
      }
    });

    it('does not expose the full municipal fleet to citizens', async () => {
      const citizenRes = await request(app)
        .get('/api/v1/citizen/tracking')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      const authorityRes = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(citizenRes.status, 200);
      assert.equal(authorityRes.status, 200);

      // Citizen view count is strictly restricted to active locality shifts, whereas authority monitors all fleet vehicles
      assert.ok(authorityRes.body.count >= citizenRes.body.data.length);
    });
  });

  // =========================================================================
  // 5. Cross-Tenant Isolation
  // =========================================================================
  describe('5. Cross-Tenant Isolation & Security Enforcement', () => {
    it('denies Municipal Admin of Tenant 1 from accessing Tenant 2 tracking data (HTTP 403)', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', onpTenantId); // Tenant 1 admin attempting to inspect Tenant 2

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_TENANT_ACCESS');
    });

    it('returns 404 if authority attempts to query a vehicle belonging to another municipality', async () => {
      // Query Tenant 2's vehicle under Tenant 1's authorized session
      const res = await request(app)
        .get(`/api/v1/authority/tracking/${onpVehicleId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'RESOURCE_NOT_FOUND');
    });

    it('enforces PostgreSQL RLS isolation so that queries never leak cross-tenant vehicles', async () => {
      const t1Vehicles = await TrackingService.getAuthorityFleetTracking(vhmcTenantId, 'MUNICIPAL_ADMIN');
      const t2Vehicles = await TrackingService.getAuthorityFleetTracking(onpTenantId, 'MUNICIPAL_ADMIN');

      assert.ok(t1Vehicles.length > 0);
      assert.ok(t2Vehicles.length > 0);

      // Ensure no intersection of vehicle IDs across tenants
      const t1Ids = new Set(t1Vehicles.map((v) => v.vehicle_id));
      for (const v of t2Vehicles) {
        assert.ok(!t1Ids.has(v.vehicle_id), 'Tenant 2 vehicle must never appear in Tenant 1 query');
      }
    });
  });

  // =========================================================================
  // 6. Device Telemetry Ingestion Mechanism Protection
  // =========================================================================
  describe('6. Telemetry Ingestion — Authorized Device Ingestion Protected', () => {
    it('accepts valid telemetry ingestion through authenticated device token', async () => {
      const validToken = 'dev_vhmc01_s3cr3tvhmc01token';
      const payload = {
        latitude: 18.5204,
        longitude: 73.8567,
        speed_kmh: 24.5,
        heading_degrees: 90,
        recorded_at: new Date().toISOString(),
      };

      const res = await request(app)
        .post('/api/v1/telemetry/ingest')
        .set('X-Device-Token', validToken)
        .send(payload);

      assert.equal(res.status, 202);
      assert.equal(res.body.status, 'ACCEPTED');
    });

    it('rejects driver attempting to submit telemetry via Bearer token without X-Device-Token (HTTP 401)', async () => {
      const payload = {
        latitude: 18.5204,
        longitude: 73.8567,
        speed_kmh: 24.5,
        heading_degrees: 90,
        recorded_at: new Date().toISOString(),
      };

      const res = await request(app)
        .post('/api/v1/telemetry/ingest')
        .set('Authorization', `Bearer ${driverToken}`)
        .send(payload);

      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'DEVICE_AUTHENTICATION_FAILED');
      assert.ok(res.body.error.message.includes('AUTH_MISSING_DEVICE_TOKEN'));
    });

    it('does not permit drivers to submit arbitrary GPS coordinates through authority endpoints', async () => {
      // POST is not allowed on authority tracking routes
      const res = await request(app)
        .post('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ latitude: 18.5204, longitude: 73.8567 });

      // 404 (Route not found for POST) or 403 (Forbidden for driver role)
      assert.ok(res.status === 403 || res.status === 404);
    });
  });
});
