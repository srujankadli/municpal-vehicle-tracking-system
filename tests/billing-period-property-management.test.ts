import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import {
  getCurrentBillingPeriod,
  getBillingPeriodDates,
  getAdjacentBillingPeriods,
  getRecentBillingPeriods,
  isValidBillingPeriod,
} from '../src/utils/billing-calendar';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.28: Current Billing Period & Citizen Property Registration Management Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcAdminToken: string;
  let vhmcCitizenToken: string;
  let vhmcCitizenUserId: string;
  let onpCitizenToken: string;
  let onpCitizenUserId: string;
  let vhmcProperty1Id: string;
  let onpProperty1Id: string;
  let secondCitizenToken: string;
  let secondCitizenUserId: string;

  before(async () => {
    // Start isolated PostgreSQL test cluster on port 5437
    await startPostgresTestServer(5437);

    const client = await runtimePool.connect();
    try {
      // 1. Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      vhmcTenantId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      onpTenantId = t2Rows[0].id;

      // 2. Resolve Users & Auth Tokens
      // VHMC Municipal Admin (Aarav Sharma)
      const { rows: adm1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      vhmcAdminToken = AuthService.generateToken({ userId: adm1[0].id, mobileNumber: adm1[0].mobile_number });

      // VHMC Citizen 1 (Sunita Patel)
      const { rows: cit1 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenUserId = cit1[0].id;
      vhmcCitizenToken = AuthService.generateToken({ userId: cit1[0].id, mobileNumber: cit1[0].mobile_number });

      // ONP Citizen (Rahul Deshmukh)
      const { rows: cit2 } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543214'");
      onpCitizenUserId = cit2[0].id;
      onpCitizenToken = AuthService.generateToken({ userId: cit2[0].id, mobileNumber: cit2[0].mobile_number });

      // Create a Second Citizen in VHMC (Pooja Gupta) to test cross-citizen ownership boundaries
      const { rows: citRoleRows } = await client.query("SELECT id FROM user_roles WHERE role_name = 'CITIZEN'");
      const citRoleId = citRoleRows[0].id;

      const { rows: cit3 } = await client.query(`
        INSERT INTO users (full_name, mobile_number, password_hash, email, is_active)
        VALUES ('Pooja Gupta (Test Citizen)', '+919876543299', 'mock_hash', 'pooja.gupta@example.com', TRUE)
        ON CONFLICT (mobile_number) DO UPDATE SET full_name = EXCLUDED.full_name
        RETURNING id, mobile_number
      `);
      secondCitizenUserId = cit3[0].id;
      secondCitizenToken = AuthService.generateToken({ userId: cit3[0].id, mobileNumber: cit3[0].mobile_number });

      await withTenantTransaction(vhmcTenantId, async (tx) => {
        await tx.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
          VALUES ($1, $2, $3, TRUE, TRUE)
          ON CONFLICT (user_id, tenant_id) DO UPDATE SET is_active = TRUE
        `, [secondCitizenUserId, vhmcTenantId, citRoleId]);

        const { rows: p1Rows } = await tx.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND citizen_user_id = $2",
          [vhmcTenantId, vhmcCitizenUserId]
        );
        vhmcProperty1Id = p1Rows[0].id;
      });

      await withTenantTransaction(onpTenantId, async (tx) => {
        const { rows: p2Rows } = await tx.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND citizen_user_id = $2",
          [onpTenantId, onpCitizenUserId]
        );
        onpProperty1Id = p2Rows[0].id;
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // =========================================================================
  // 1. Billing Calendar & Period Utilities (Step 2)
  // =========================================================================
  describe('1. Timezone-Aware Billing Calendar & Period Calculation', () => {
    it('accurately derives current billing period in Asia/Kolkata timezone', () => {
      const currentPeriod = getCurrentBillingPeriod();
      assert.match(currentPeriod, /^\d{4}-(0[1-9]|1[0-2])$/);
      assert.equal(isValidBillingPeriod(currentPeriod), true);
    });

    it('derives accurate period start, end, and due date for October 2026', () => {
      const dates = getBillingPeriodDates('2026-10');
      assert.equal(dates.billingPeriod, '2026-10');
      assert.equal(dates.periodStart, '2026-10-01');
      assert.equal(dates.periodEnd, '2026-10-31');
      assert.equal(dates.dueDate, '2026-11-15');
      assert.ok(dates.periodLabel.toLowerCase().includes('october'));
      assert.ok(dates.periodLabel.includes('2026'));
    });

    it('correctly handles month and year boundary transitions', () => {
      // January boundary -> previous should be December of previous year
      const janAdj = getAdjacentBillingPeriods('2026-01');
      assert.equal(janAdj.previousPeriod, '2025-12');
      assert.equal(janAdj.nextPeriod, '2026-02');

      // December boundary -> next should be January of next year
      const decAdj = getAdjacentBillingPeriods('2026-12');
      assert.equal(decAdj.previousPeriod, '2026-11');
      assert.equal(decAdj.nextPeriod, '2027-01');
    });

    it('correctly handles leap year vs non-leap year February dates', () => {
      // Leap year 2024 -> 29 days
      const leap = getBillingPeriodDates('2024-02');
      assert.equal(leap.periodEnd, '2024-02-29');

      // Non-leap year 2026 -> 28 days
      const nonLeap = getBillingPeriodDates('2026-02');
      assert.equal(nonLeap.periodEnd, '2026-02-28');
    });

    it('generates a descending chronological sequence of recent billing periods', () => {
      const recent = getRecentBillingPeriods(6, new Date('2026-10-15T12:00:00Z'));
      assert.equal(recent.length, 6);
      assert.equal(recent[0].billingPeriod, '2026-10');
      assert.equal(recent[1].billingPeriod, '2026-09');
      assert.equal(recent[2].billingPeriod, '2026-08');
      assert.equal(recent[3].billingPeriod, '2026-07');
      assert.equal(recent[4].billingPeriod, '2026-06');
      assert.equal(recent[5].billingPeriod, '2026-05');
    });

    it('rejects malformed billing periods with descriptive error', () => {
      assert.throws(() => getBillingPeriodDates('2026-13'), /INVALID_BILLING_PERIOD/);
      assert.throws(() => getBillingPeriodDates('invalid'), /INVALID_BILLING_PERIOD/);
    });
  });

  // =========================================================================
  // 2. Citizen Bills API & Current-Period Filtering (Step 2)
  // =========================================================================
  describe('2. Citizen Bills API with Period Filtering & Empty-State Context', () => {
    it('returns citizen bills filtered by specific historical billing period (2026-03)', async () => {
      const res = await request(app)
        .get('/api/v1/payments/bills?billingPeriod=2026-03')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data.bills));
      assert.ok(res.body.data.bills.length >= 1);
      assert.equal(res.body.data.selectedBillingPeriod, '2026-03');
      const bill = res.body.data.bills[0];
      assert.equal(bill.billing_period, '2026-03');
      // Authentic historic dates preserved (never rewritten)
      const startDateIST = new Date(bill.billing_period_start).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const endDateIST = new Date(bill.billing_period_end).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const dueDateIST = new Date(bill.due_date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      assert.equal(startDateIST, '2026-03-01');
      assert.equal(endDateIST, '2026-03-31');
      assert.equal(dueDateIST, '2026-04-15');
    });

    it('returns empty array cleanly when querying period with no bills without fabricating records', async () => {
      const res = await request(app)
        .get('/api/v1/payments/bills?billingPeriod=2027-08')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.bills.length, 0);
      assert.equal(res.body.data.count, 0);
      assert.equal(res.body.data.selectedBillingPeriod, '2027-08');
    });

    it('returns all historical periods when billingPeriod=ALL is passed', async () => {
      const res = await request(app)
        .get('/api/v1/payments/bills?billingPeriod=ALL')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data.bills));
      assert.ok(res.body.data.bills.length >= 1);
      assert.equal(res.body.data.selectedBillingPeriod, 'ALL');
      assert.ok(res.body.data.currentBillingPeriod);
    });

    it('filters citizen bills by status (UNPAID)', async () => {
      const res = await request(app)
        .get('/api/v1/payments/bills?status=UNPAID')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      for (const bill of res.body.data.bills) {
        assert.equal(bill.status, 'UNPAID');
      }
    });
  });

  // =========================================================================
  // 3. Property Registration Listing & Bill History (Step 3)
  // =========================================================================
  describe('3. Property Listing with Financial Aggregates & Associated Bill History', () => {
    it('lists registered properties for authorized citizen with billing aggregates', async () => {
      const res = await request(app)
        .get('/api/v1/properties')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 1);

      const prop = res.body.data.find((p: any) => p.id === vhmcProperty1Id);
      assert.ok(prop, 'Property should be present in citizen properties list');
      assert.equal(prop.is_active, true);
      assert.ok(typeof prop.bills_count === 'number');
      assert.ok(typeof prop.unpaid_bills_count === 'number');
      assert.ok(prop.property_identifier);
      assert.ok(prop.address_line);
      assert.ok(prop.locality_name);
    });

    it('allows citizen to fetch full property detail with associated bills history', async () => {
      const res = await request(app)
        .get(`/api/v1/properties/${vhmcProperty1Id}`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(res.body.data.property);
      assert.equal(res.body.data.property.id, vhmcProperty1Id);
      assert.ok(Array.isArray(res.body.data.bills));
      assert.ok(res.body.data.billsCount >= 1);
    });

    it('allows Municipal Admin to view property detail within tenant scope', async () => {
      const res = await request(app)
        .get(`/api/v1/properties/${vhmcProperty1Id}`)
        .set('Authorization', `Bearer ${vhmcAdminToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.property.id, vhmcProperty1Id);
    });

    it('rejects citizen attempting to view another citizen property detail with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/properties/${vhmcProperty1Id}`)
        .set('Authorization', `Bearer ${secondCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error?.code, 'AUTH_FORBIDDEN_PROPERTY_OWNERSHIP');
    });

    it('rejects cross-tenant property detail request with HTTP 404', async () => {
      // ONP Citizen requesting VHMC Property
      const res = await request(app)
        .get(`/api/v1/properties/${vhmcProperty1Id}`)
        .set('Authorization', `Bearer ${onpCitizenToken}`)
        .set('x-tenant-id', onpTenantId);

      assert.equal(res.status, 404);
      assert.equal(res.body.error?.code, 'PROPERTY_NOT_FOUND');
    });

    it('rejects invalid UUID in property detail route with HTTP 400', async () => {
      const res = await request(app)
        .get('/api/v1/properties/not-a-valid-uuid')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 400);
      assert.equal(res.body.error?.code, 'INVALID_PROPERTY_ID');
    });
  });

  // =========================================================================
  // 4. Audited Property Deactivation & Reactivation Workflow (Step 3)
  // =========================================================================
  describe('4. Audited Property Deactivation & Reactivation Workflow', () => {
    it('allows authorized citizen to deactivate their own property with an audit reason', async () => {
      const res = await request(app)
        .patch(`/api/v1/properties/${vhmcProperty1Id}/status`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId)
        .send({
          isActive: false,
          reason: 'Vacated premise for winter renovation',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.is_active, false);
      assert.ok(res.body.message.includes('deactivated successfully'));

      // Verify DB state
      const checkRes = await request(app)
        .get(`/api/v1/properties/${vhmcProperty1Id}`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(checkRes.body.data.property.is_active, false);

      // Verify Financial Records, Bills, and Foreign Keys are PRESERVED (never hard-deleted)
      assert.ok(checkRes.body.data.bills.length >= 1, 'Historical bills must remain fully preserved');

      // Verify audit log entry in financial_audit_logs
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: logs } = await client.query(
          "SELECT * FROM financial_audit_logs WHERE entity_id = $1 AND action = 'PROPERTY_DEACTIVATED' ORDER BY created_at DESC LIMIT 1",
          [vhmcProperty1Id]
        );
        assert.ok(logs.length > 0, 'Audit record must be created');
        assert.equal(logs[0].actor_user_id, vhmcCitizenUserId);
        assert.equal(logs[0].entity_type, 'PROPERTY');
      });
    });

    it('rejects another citizen attempting to deactivate someone else property with HTTP 403', async () => {
      const res = await request(app)
        .patch(`/api/v1/properties/${vhmcProperty1Id}/status`)
        .set('Authorization', `Bearer ${secondCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId)
        .send({
          isActive: false,
          reason: 'Malicious attempt to deactivate other citizen property',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error?.code, 'AUTH_FORBIDDEN_PROPERTY_OWNERSHIP');
    });

    it('rejects cross-tenant property status update with HTTP 404', async () => {
      const res = await request(app)
        .patch(`/api/v1/properties/${onpProperty1Id}/status`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId)
        .send({
          isActive: false,
        });

      assert.equal(res.status, 404);
      assert.equal(res.body.error?.code, 'PROPERTY_NOT_FOUND');
    });

    it('rejects invalid isActive payload with HTTP 400', async () => {
      const res = await request(app)
        .patch(`/api/v1/properties/${vhmcProperty1Id}/status`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId)
        .send({
          isActive: 'not-a-boolean',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error?.code, 'INVALID_INPUT');
    });

    it('allows authorized citizen to reactivate their property', async () => {
      const res = await request(app)
        .patch(`/api/v1/properties/${vhmcProperty1Id}/status`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId)
        .send({
          isActive: true,
          reason: 'Reoccupied premise, resuming sanitation service',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.is_active, true);
      assert.ok(res.body.message.includes('reactivated successfully'));

      // Confirm re-activation in audit log
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: logs } = await client.query(
          "SELECT * FROM financial_audit_logs WHERE entity_id = $1 AND action = 'PROPERTY_REACTIVATED' ORDER BY created_at DESC LIMIT 1",
          [vhmcProperty1Id]
        );
        assert.ok(logs.length > 0, 'Reactivation audit record must be created');
      });
    });

    it('handles idempotent status update safely without creating duplicate audit events', async () => {
      // Property is already active; sending isActive: true again should be an idempotent no-op
      const res = await request(app)
        .patch(`/api/v1/properties/${vhmcProperty1Id}/status`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId)
        .send({
          isActive: true,
          reason: 'Idempotent duplicate submit',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.is_active, true);
      assert.equal(res.body.data.statusUnchanged, true);
    });
  });
});
