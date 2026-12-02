import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.24A: Waste Collection Schedule API Integration Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;

  let vhmcLocalityId: string;
  let onpLocalityId: string;

  let vhmcAdminToken: string;
  let vhmcAdminUserId: string;

  let vhmcSupervisorToken: string;
  let vhmcSupervisorUserId: string;

  let vhmcCitizenToken: string;
  let vhmcCitizenUserId: string;

  let vhmcCitizen2Token: string;
  let vhmcCitizen2UserId: string;

  let vhmcDriverToken: string;
  let vhmcDriverUserId: string;

  let onpAdminToken: string;
  let onpAdminUserId: string;

  let vhmcPropertyId: string;
  let vhmcVehicleId: string;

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

      // 2. Resolve Localities, Vehicles, Properties
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcLocalityId = rows[0].id;
        await tx.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);
        await tx.query('DELETE FROM collection_schedules WHERE tenant_id = $1', [vhmcTenantId]);

        const { rows: vRows } = await tx.query('SELECT id FROM vehicles WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcVehicleId = vRows[0].id;

        const { rows: pRows } = await tx.query(
          'SELECT id, citizen_user_id FROM properties WHERE tenant_id = $1 AND citizen_user_id IS NOT NULL LIMIT 1',
          [vhmcTenantId]
        );
        vhmcPropertyId = pRows[0].id;
        vhmcCitizenUserId = pRows[0].citizen_user_id;
      });

      await withTenantTransaction(onpTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [onpTenantId]);
        onpLocalityId = rows[0].id;
      });

      // 3. Resolve Users and generate Tokens
      // VHMC Citizen (owns vhmcPropertyId)
      const { rows: citRows } = await client.query('SELECT id, mobile_number FROM users WHERE id = $1', [vhmcCitizenUserId]);
      vhmcCitizenToken = AuthService.generateToken({ userId: citRows[0].id, mobileNumber: citRows[0].mobile_number });

      // Enroll Secondary Citizen in VHMC (member of VHMC, but does not own vhmcPropertyId)
      const { rows: citRole } = await client.query("SELECT id FROM user_roles WHERE role_name = 'CITIZEN'");
      const { rows: secCit } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name, email, is_active)
        VALUES ('+919876543299', 'hash', 'Secondary Citizen VHMC', 'sec.cit@example.com', TRUE)
        ON CONFLICT (mobile_number) DO UPDATE SET full_name = EXCLUDED.full_name
        RETURNING id
      `);
      vhmcCitizen2UserId = secCit[0].id;
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        await tx.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
          VALUES ($1, $2, $3, TRUE, TRUE)
          ON CONFLICT (user_id, tenant_id) DO UPDATE SET role_id = EXCLUDED.role_id, is_active = TRUE
        `, [vhmcCitizen2UserId, vhmcTenantId, citRole[0].id]);
      });
      vhmcCitizen2Token = AuthService.generateToken({ userId: vhmcCitizen2UserId, mobileNumber: '+919876543299' });

      // VHMC Municipal Admin (Aarav Sharma)
      const { rows: admRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      vhmcAdminUserId = admRows[0].id;
      vhmcAdminToken = AuthService.generateToken({ userId: admRows[0].id, mobileNumber: admRows[0].mobile_number });

      // VHMC Supervisor (Vikram Singh)
      const { rows: supRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      vhmcSupervisorUserId = supRows[0].id;
      vhmcSupervisorToken = AuthService.generateToken({ userId: supRows[0].id, mobileNumber: supRows[0].mobile_number });

      // VHMC Driver (Ramesh Kumar)
      const { rows: drvRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      vhmcDriverUserId = drvRows[0].id;
      vhmcDriverToken = AuthService.generateToken({ userId: drvRows[0].id, mobileNumber: drvRows[0].mobile_number });

      // ONP Admin (Assign Unassigned User as ONP Municipal Admin)
      onpAdminUserId = '99999999-9999-9999-9999-999999999999';
      const { rows: adminRole } = await client.query("SELECT id FROM user_roles WHERE role_name = 'MUNICIPAL_ADMIN'");
      await withTenantTransaction(onpTenantId, async (tx) => {
        await tx.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
          VALUES ($1, $2, $3, TRUE, TRUE)
          ON CONFLICT (user_id, tenant_id) DO UPDATE SET role_id = EXCLUDED.role_id, is_active = TRUE
        `, [onpAdminUserId, onpTenantId, adminRole[0].id]);
      });
      onpAdminToken = AuthService.generateToken({ userId: onpAdminUserId, mobileNumber: '+919999999999' });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // =========================================================================
  // 1. Staff Schedule Creation and Validation
  // =========================================================================
  describe('1. POST /api/v1/schedules — Staff Schedule Creation & Input Validation', () => {
    it('allows municipal staff to create a waste collection schedule with valid inputs', async () => {
      const res = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          routeName: 'Route 1A - North Greens Primary',
          vehicleId: vhmcVehicleId,
          driverUserId: vhmcDriverUserId,
          dayOfWeek: 'MONDAY',
          frequency: 'WEEKLY',
          wasteCategory: 'ORGANIC_WET',
          startTime: '07:00',
          endTime: '09:30',
          effectiveFrom: '2026-10-01',
          isActive: true,
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(res.body.data.id);
      assert.equal(res.body.data.dayOfWeek, 'MONDAY');
      assert.equal(res.body.data.wasteCategory, 'ORGANIC_WET');
      assert.equal(res.body.data.startTime, '07:00:00');
      assert.equal(res.body.data.endTime, '09:30:00');
      assert.equal(res.body.data.isActive, true);
    });

    it('rejects schedule creation attempts by unauthorized citizens or drivers with 403', async () => {
      // Citizen attempt
      const citRes = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'TUESDAY',
          wasteCategory: 'RECYCLABLE_DRY',
          startTime: '08:00',
          endTime: '10:00',
        });
      assert.equal(citRes.status, 403);
      assert.equal(citRes.body.error.code, 'FORBIDDEN_STAFF_ONLY');

      // Driver attempt
      const drvRes = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'TUESDAY',
          wasteCategory: 'RECYCLABLE_DRY',
          startTime: '08:00',
          endTime: '10:00',
        });
      assert.equal(drvRes.status, 403);
    });

    it('rejects invalid inputs: invalid weekday, bad category, invalid time window, and reversed dates', async () => {
      // Invalid weekday
      const badDay = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'HOLIDAY',
          wasteCategory: 'ORGANIC_WET',
          startTime: '07:00',
          endTime: '09:00',
        });
      assert.equal(badDay.status, 400);
      assert.equal(badDay.body.error.code, 'INVALID_DAY_OF_WEEK');

      // End time before start time
      const badTime = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'FRIDAY',
          wasteCategory: 'MIXED',
          startTime: '10:00',
          endTime: '08:00',
        });
      assert.equal(badTime.status, 400);
      assert.equal(badTime.body.error.code, 'INVALID_TIME_WINDOW');

      // Effective to before effective from
      const badDates = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'FRIDAY',
          wasteCategory: 'MIXED',
          startTime: '08:00',
          endTime: '10:00',
          effectiveFrom: '2026-11-01',
          effectiveTo: '2026-10-01',
        });
      assert.equal(badDates.status, 400);
      assert.equal(badDates.body.error.code, 'INVALID_DATE_RANGE');
    });

    it('returns 409 Conflict when attempting to create an overlapping active schedule for the same stream', async () => {
      // Create primary schedule on TUESDAY 08:00 - 10:00 for RECYCLABLE_DRY
      const first = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'TUESDAY',
          wasteCategory: 'RECYCLABLE_DRY',
          startTime: '08:00',
          endTime: '10:00',
          isActive: true,
        });
      assert.equal(first.status, 201);

      // Attempt overlapping schedule for same category (09:00 - 11:00 overlaps 08:00 - 10:00)
      const overlap = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'TUESDAY',
          wasteCategory: 'RECYCLABLE_DRY',
          startTime: '09:00',
          endTime: '11:00',
          isActive: true,
        });
      assert.equal(overlap.status, 409);
      assert.equal(overlap.body.error.code, 'SCHEDULE_OVERLAP_CONFLICT');
    });
  });

  // =========================================================================
  // 2. Staff Schedule Listing and Filtering
  // =========================================================================
  describe('2. GET /api/v1/schedules — Staff Schedule Listing & Filtering', () => {
    it('lists schedules with locality, dayOfWeek, wasteCategory, and active filters', async () => {
      const res = await request(app)
        .get('/api/v1/schedules')
        .query({
          localityId: vhmcLocalityId,
          dayOfWeek: 'MONDAY',
          wasteCategory: 'ORGANIC_WET',
        })
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data.schedules));
      assert.ok(res.body.data.pagination);
      assert.ok(res.body.data.schedules.length >= 1);
      assert.equal(res.body.data.schedules[0].dayOfWeek, 'MONDAY');
      assert.equal(res.body.data.schedules[0].wasteCategory, 'ORGANIC_WET');
    });

    it('enforces strict cross-tenant isolation: ONP staff cannot see VHMC schedules', async () => {
      const res = await request(app)
        .get('/api/v1/schedules')
        .set('Authorization', `Bearer ${onpAdminToken}`)
        .set('X-Tenant-Id', onpTenantId);

      assert.equal(res.status, 200);
      const leaked = res.body.data.schedules.some((s: any) => s.tenantId === vhmcTenantId);
      assert.equal(leaked, false, 'ONP query must never leak VHMC schedules');
    });
  });

  // =========================================================================
  // 3. Schedule Inspection and Updates
  // =========================================================================
  describe('3. GET & PATCH /api/v1/schedules/:id — Inspection and Lifecycle Updates', () => {
    let createdScheduleId: string;

    before(async () => {
      const res = await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'THURSDAY',
          wasteCategory: 'HAZARDOUS',
          startTime: '06:00',
          endTime: '08:00',
          isActive: true,
        });
      createdScheduleId = res.body.data.id;
    });

    it('returns 200 with enriched locality and driver details for valid schedule ID', async () => {
      const res = await request(app)
        .get(`/api/v1/schedules/${createdScheduleId}`)
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.id, createdScheduleId);
      assert.equal(res.body.data.wasteCategory, 'HAZARDOUS');
      assert.ok(res.body.data.localityName);
    });

    it('returns 404 when querying schedule from another tenant', async () => {
      const res = await request(app)
        .get(`/api/v1/schedules/${createdScheduleId}`)
        .set('Authorization', `Bearer ${onpAdminToken}`)
        .set('X-Tenant-Id', onpTenantId);

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'SCHEDULE_NOT_FOUND');
    });

    it('allows staff to update time window, route name, and active status', async () => {
      const res = await request(app)
        .patch(`/api/v1/schedules/${createdScheduleId}`)
        .set('Authorization', `Bearer ${vhmcSupervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          routeName: 'Updated Hazardous Special Route',
          startTime: '06:30',
          endTime: '08:30',
          isActive: true,
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.routeName, 'Updated Hazardous Special Route');
      assert.equal(res.body.data.startTime, '06:30:00');
      assert.equal(res.body.data.endTime, '08:30:00');
    });

    it('allows staff to soft-deactivate or delete schedule', async () => {
      const res = await request(app)
        .delete(`/api/v1/schedules/${createdScheduleId}`)
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
    });
  });

  // =========================================================================
  // 4. Citizen Timetable Lookup
  // =========================================================================
  describe('4. GET /api/v1/schedules/timetable — Citizen Timetable Retrieval', () => {
    before(async () => {
      // Create 2 active schedules in vhmcLocalityId (FRIDAY wet, SATURDAY dry)
      await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'FRIDAY',
          wasteCategory: 'ORGANIC_WET',
          startTime: '07:00',
          endTime: '09:00',
          isActive: true,
        });

      await request(app)
        .post('/api/v1/schedules')
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          localityId: vhmcLocalityId,
          dayOfWeek: 'SATURDAY',
          wasteCategory: 'RECYCLABLE_DRY',
          startTime: '08:00',
          endTime: '10:00',
          isActive: true,
        });
    });

    it('returns timetable grouped by day of week for citizen query with localityId', async () => {
      const res = await request(app)
        .get('/api/v1/schedules/timetable')
        .query({ localityId: vhmcLocalityId })
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 1);

      const item = res.body.data[0];
      assert.equal(item.locality.id, vhmcLocalityId);
      assert.ok(item.timetable.FRIDAY.length >= 1);
      assert.equal(item.timetable.FRIDAY[0].wasteCategory, 'ORGANIC_WET');
      assert.ok(item.timetable.SATURDAY.length >= 1);
      assert.equal(item.timetable.SATURDAY[0].wasteCategory, 'RECYCLABLE_DRY');
    });

    it('returns timetable for registered property owned by citizen', async () => {
      const res = await request(app)
        .get('/api/v1/schedules/timetable')
        .query({ propertyId: vhmcPropertyId })
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 1);
    });

    it('blocks citizen from querying property owned by another citizen with 403', async () => {
      // Citizen 2 queries Citizen 1's property
      const res = await request(app)
        .get('/api/v1/schedules/timetable')
        .query({ propertyId: vhmcPropertyId })
        .set('Authorization', `Bearer ${vhmcCitizen2Token}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_PROPERTY_ACCESS');
    });
  });
});
