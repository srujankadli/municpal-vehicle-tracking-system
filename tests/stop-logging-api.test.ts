import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.24C: Driver Stop Logging & Route Adherence API Integration Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcDriverToken: string;
  let vhmcDriverUserId: string;
  let vhmcSupervisorToken: string;
  let vhmcCitizenToken: string;
  let onpSupervisorToken: string;
  let assignedPropertyId: string;
  let unassignedPropertyId: string;

  before(async () => {
    // Start isolated PostgreSQL test cluster on port 5435
    await startPostgresTestServer(5435);

    const client = await runtimePool.connect();
    try {
      // 1. Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      vhmcTenantId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      onpTenantId = t2Rows[0].id;

      // 2. Resolve Users & Generate JWT Tokens
      // Driver (Ramesh Kumar in VHMC)
      const { rows: drv1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      vhmcDriverUserId = drv1[0].id;
      vhmcDriverToken = AuthService.generateToken({ userId: drv1[0].id, mobileNumber: drv1[0].mobile_number });

      // Supervisor (Vikram Singh in VHMC)
      const { rows: sup1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      vhmcSupervisorToken = AuthService.generateToken({ userId: sup1[0].id, mobileNumber: sup1[0].mobile_number });

      // Citizen (Sunita Patel in VHMC)
      const { rows: cit1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenToken = AuthService.generateToken({ userId: cit1[0].id, mobileNumber: cit1[0].mobile_number });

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

      // 3. Resolve Assigned Property for Driver
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        // In seed data, Ramesh Kumar has bills assigned in Green Park
        const { rows: pRows } = await tx.query(`
          SELECT p.id 
          FROM properties p
          JOIN bills b ON b.property_id = p.id
          WHERE b.assigned_driver_user_id = $1
          LIMIT 1
        `, [vhmcDriverUserId]);
        if (pRows.length > 0) {
          assignedPropertyId = pRows[0].id;
        } else {
          const { rows: anyProps } = await tx.query('SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
          assignedPropertyId = anyProps[0].id;
        }

        // 4. Resolve or create unassigned property in VHMC (in a locality with no shift/bill for Ramesh)
        const { rows: unassignedProps } = await tx.query(`
          SELECT p.id 
          FROM properties p
          WHERE p.tenant_id = $1 
            AND p.locality_id NOT IN (
              SELECT DISTINCT vs.locality_id FROM vehicle_shifts vs WHERE vs.tenant_id = $1 AND vs.driver_user_id = $2 AND vs.locality_id IS NOT NULL
              UNION
              SELECT DISTINCT cs.locality_id FROM collection_schedules cs WHERE cs.tenant_id = $1 AND cs.driver_user_id = $2
              UNION
              SELECT DISTINCT prop.locality_id FROM bills b JOIN properties prop ON b.property_id = prop.id WHERE b.tenant_id = $1 AND b.assigned_driver_user_id = $2
            )
          LIMIT 1
        `, [vhmcTenantId, vhmcDriverUserId]);

        if (unassignedProps.length > 0) {
          unassignedPropertyId = unassignedProps[0].id;
        } else {
          const { rows: locs } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 OFFSET 1 LIMIT 1', [vhmcTenantId]);
          const targetLocalityId = locs.length > 0 ? locs[0].id : (await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId])).rows[0].id;
          const { rows: newP } = await tx.query(`
            INSERT INTO properties (tenant_id, locality_id, property_identifier, address_line, property_type, is_active, is_demo)
            VALUES ($1, $2, 'PROP-TEST-UNASSIGNED', '99 Unassigned Lane', 'RESIDENTIAL', TRUE, TRUE)
            RETURNING id
          `, [vhmcTenantId, targetLocalityId]);
          unassignedPropertyId = newP[0].id;
        }
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // =========================================================================
  // 1. Authentication & Role Enforcement on Driver Stop Endpoints
  // =========================================================================
  describe('1. Authentication & Role Authorization Guards', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops')
        .set('X-Tenant-Id', vhmcTenantId);
      assert.strictEqual(res.status, 401);
    });

    it('rejects cross-tenant access with 403', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', onpTenantId);
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error?.code, 'FORBIDDEN_TENANT_ACCESS');
    });

    it('rejects CITIZEN role from accessing driver stops with 403', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error?.code, 'FORBIDDEN_ROLE');
    });

    it('allows authenticated DRIVER to list assigned stops with 200', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(Array.isArray(res.body.data), true);
    });
  });

  // =========================================================================
  // 2. Recording Collection Stop Outcomes
  // =========================================================================
  describe('2. Stop Outcome Submission Workflow & Validations', () => {
    it('rejects missing or malformed propertyId with 400', async () => {
      const res = await request(app)
        .post('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          propertyId: 'invalid-uuid',
          collectionOutcome: 'COLLECTED',
        });
      assert.strictEqual(res.status, 400);
      assert.match(res.body.error?.message || '', /valid UUID/);
    });

    it('rejects unsupported collectionOutcome with 400', async () => {
      const res = await request(app)
        .post('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          propertyId: assignedPropertyId,
          collectionOutcome: 'PARTIALLY_FINISHED',
        });
      assert.strictEqual(res.status, 400);
      assert.match(res.body.error?.message || '', /INVALID_OUTCOME/i);
    });

    it('rejects operational notes exceeding 500 characters with 400', async () => {
      const res = await request(app)
        .post('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          propertyId: assignedPropertyId,
          collectionOutcome: 'SKIPPED',
          notes: 'x'.repeat(501),
        });
      assert.strictEqual(res.status, 400);
      assert.match(res.body.error?.message || '', /cannot exceed 500 characters/i);
    });

    it('rejects driver attempting to record stop for unassigned property with 403', async () => {
      const res = await request(app)
        .post('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          propertyId: unassignedPropertyId,
          collectionOutcome: 'COLLECTED',
        });
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error?.code, 'FORBIDDEN_STOP_ASSIGNMENT');
    });

    it('successfully records a valid stop outcome for assigned property with 201', async () => {
      const res = await request(app)
        .post('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          propertyId: assignedPropertyId,
          collectionOutcome: 'INACCESSIBLE',
          wasteCategory: 'ORGANIC_WET',
          exceptionReason: 'GATE_LOCKED',
          notes: 'Main compound gate locked with padlock.',
          serviceDate: '2026-10-21',
        });
      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.collectionOutcome, 'INACCESSIBLE');
      assert.strictEqual(res.body.data.exceptionReason, 'GATE_LOCKED');
      assert.strictEqual(res.body.data.notes, 'Main compound gate locked with padlock.');
    });

    it('rejects duplicate stop outcome recording for same property, date, and stream with 409', async () => {
      const res = await request(app)
        .post('/api/v1/driver-stops')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          propertyId: assignedPropertyId,
          collectionOutcome: 'COLLECTED',
          wasteCategory: 'ORGANIC_WET',
          serviceDate: '2026-10-21',
        });
      assert.strictEqual(res.status, 409);
      assert.strictEqual(res.body.error?.code, 'STOP_ALREADY_RECORDED');
    });
  });

  // =========================================================================
  // 3. Supervisor Stop Review & Audit Workflow
  // =========================================================================
  describe('3. Supervisor Review Queue & Audit Actions', () => {
    it('denies driver from accessing supervisor review queue with 403', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops/supervisor/review')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      assert.strictEqual(res.status, 403);
    });

    it('allows FIELD_SUPERVISOR to list stop records and metrics with 200', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops/supervisor/review?serviceDate=2026-10-21')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.ok(res.body.data.metrics);
      assert.ok(typeof res.body.data.metrics.completionRatePercentage === 'number');
      assert.ok(Array.isArray(res.body.data.stops));
      assert.ok(res.body.data.stops.length >= 1);
    });

    it('filters review records by exceptionsOnly=true', async () => {
      const res = await request(app)
        .get('/api/v1/driver-stops/supervisor/review?serviceDate=2026-10-21&exceptionsOnly=true')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      assert.strictEqual(res.status, 200);
      for (const rec of res.body.data.stops) {
        assert.notStrictEqual(rec.collectionOutcome, 'COLLECTED');
      }
    });

    it('denies driver from submitting supervisor review patch with 403', async () => {
      // Find the recorded stop log id
      const listRes = await request(app)
        .get('/api/v1/driver-stops/supervisor/review?serviceDate=2026-10-21')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      const stopId = listRes.body.data.stops[0].id;

      const res = await request(app)
        .patch(`/api/v1/driver-stops/supervisor/review/${stopId}`)
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          reviewNotes: 'Driver trying to review own stop',
        });
      assert.strictEqual(res.status, 403);
    });

    it('allows supervisor to record audit review note and override outcome with 200', async () => {
      const listRes = await request(app)
        .get('/api/v1/driver-stops/supervisor/review?serviceDate=2026-10-21')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      const stopId = listRes.body.data.stops[0].id;

      const res = await request(app)
        .patch(`/api/v1/driver-stops/supervisor/review/${stopId}`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          supervisorOverrideOutcome: 'COLLECTED',
          reviewNotes: 'Resident called back, auxiliary bin collected at 14:00.',
        });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.data.supervisorOverrideOutcome, 'COLLECTED');
      assert.strictEqual(res.body.data.supervisorNotes, 'Resident called back, auxiliary bin collected at 14:00.');
    });

    it('denies supervisor from another tenant reviewing VHMC stop record (404 Tenant Isolation)', async () => {
      const listRes = await request(app)
        .get('/api/v1/driver-stops/supervisor/review?serviceDate=2026-10-21')
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId);
      const stopId = listRes.body.data.stops[0].id;

      const res = await request(app)
        .patch(`/api/v1/driver-stops/supervisor/review/${stopId}`)
        .set('Authorization', `Bearer ${onpSupervisorToken}`)
        .set('X-Tenant-Id', onpTenantId)
        .send({
          reviewNotes: 'Cross-tenant supervisor tampering',
        });
      assert.strictEqual(res.status, 404);
      assert.match(res.body.error?.message || '', /STOP_RECORD_NOT_FOUND/);
    });
  });
});
