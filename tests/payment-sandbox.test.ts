import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../src/app';
import { config } from '../src/config';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { PaymentService } from '../src/services/payment.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.25: Mock Payment Sandbox Simulator & End-to-End Integration Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcCitizenToken: string;
  let vhmcCitizenUserId: string;
  let vhmcCitizen2Token: string;
  let vhmcCitizen2UserId: string;
  let onpCitizenToken: string;
  let onpCitizenUserId: string;
  let adminToken: string;
  let adminUserId: string;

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

      // 2. Resolve Users & Auth Tokens
      // Sunita Patel (Citizen 1 - Verdant Hills)
      const { rows: cit1Rows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenUserId = cit1Rows[0].id;
      vhmcCitizenToken = AuthService.generateToken({ userId: cit1Rows[0].id, mobileNumber: cit1Rows[0].mobile_number });

      // Enroll Secondary Citizen in VHMC (member of VHMC, but different user from Sunita Patel)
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

      // Oceanfront Citizen
      const { rows: cit3Rows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543214'");
      onpCitizenUserId = cit3Rows[0].id;
      onpCitizenToken = AuthService.generateToken({ userId: cit3Rows[0].id, mobileNumber: cit3Rows[0].mobile_number });

      // Admin (Verdant Hills)
      const { rows: aRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      adminUserId = aRows[0].id;
      adminToken = AuthService.generateToken({ userId: aRows[0].id, mobileNumber: aRows[0].mobile_number });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  describe('1. Sandbox Simulation - Successful Payment Outcome', () => {
    let testBillId: string;
    let paymentTxId: string;
    let idempotencyKey: string;

    before(async () => {
      // Create a fresh unpaid bill for Sunita Patel in Verdant Hills
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: pRows } = await txClient.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND citizen_user_id = $2 LIMIT 1",
          [vhmcTenantId, vhmcCitizenUserId]
        );
        const propertyId = pRows[0].id;

        const billNum = `BILL-TEST-${Date.now().toString().slice(-6)}`;
        const { rows: bRows } = await txClient.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units,
            amount_paid_minor_units, status, due_date, is_demo
          ) VALUES ($1, $2, $3, $4, '2026-10', '2026-10-01', '2026-10-31', 25000, 0, 'UNPAID', '2026-11-15', TRUE)
          RETURNING id`,
          [vhmcTenantId, propertyId, vhmcCitizenUserId, billNum]
        );
        testBillId = bRows[0].id;
      });

      // Citizen initiates a payment order via API
      idempotencyKey = `idem_test_${Date.now()}`;
      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: testBillId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 25000,
          idempotencyKey,
        });

      assert.equal(orderRes.status, 201);
      assert.equal(orderRes.body.data.payment.status, 'PENDING');
      paymentTxId = orderRes.body.data.payment.id;
    });

    it('simulates SUCCESS outcome via sandbox simulator with server-side HMAC verification', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: paymentTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.simulationOutcome, 'SUCCESS');
      assert.equal(res.body.data.isSimulated, true);
      assert.equal(res.body.data.paymentTransaction.status, 'SUCCESSFUL');
      assert.ok(res.body.data.paymentTransaction.gateway_payment_id.startsWith('mock_pay_'));

      // Verify database state: Payment transaction is SUCCESSFUL
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: txRows } = await txClient.query(
          "SELECT * FROM payment_transactions WHERE id = $1 AND tenant_id = $2",
          [paymentTxId, vhmcTenantId]
        );
        assert.equal(txRows.length, 1);
        assert.equal(txRows[0].status, 'SUCCESSFUL');
        assert.ok(txRows[0].receipt_number.startsWith('REC-'));

        // Verify database state: Bill is marked PAID and amount_paid updated
        const { rows: bRows } = await txClient.query(
          "SELECT * FROM bills WHERE id = $1 AND tenant_id = $2",
          [testBillId, vhmcTenantId]
        );
        assert.equal(bRows.length, 1);
        assert.equal(bRows[0].status, 'PAID');
        assert.equal(bRows[0].amount_paid_minor_units, '25000');

        // Verify database state: Balanced Double-Entry Journal Entry was posted
        const { rows: jeRows } = await txClient.query(
          "SELECT * FROM journal_entries WHERE tenant_id = $1 AND business_event_id = $2",
          [vhmcTenantId, paymentTxId]
        );
        assert.equal(jeRows.length, 1, 'Exactly one balanced journal entry must be posted');
        assert.equal(jeRows[0].status, 'POSTED');
        assert.equal(jeRows[0].business_event_type, 'PAYMENT_GATEWAY_SETTLEMENT');

        // Verify ledger lines: Debit 1020 (Clearing), Credit 1040 (AR)
        const { rows: lines } = await txClient.query(
          "SELECT * FROM journal_entry_lines WHERE journal_entry_id = $1 ORDER BY line_number ASC",
          [jeRows[0].id]
        );
        assert.equal(lines.length, 2);
        assert.equal(lines[0].entry_type, 'DEBIT');
        assert.equal(lines[0].amount_minor_units, '25000');
        assert.equal(lines[1].entry_type, 'CREDIT');
        assert.equal(lines[1].amount_minor_units, '25000');
      });
    });

    it('handles idempotent replay of SUCCESS simulation gracefully without duplicate ledger entries', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: paymentTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.status, 'ALREADY_COMPLETED');
      assert.equal(res.body.data.simulationOutcome, 'SUCCESS');

      // Verify no duplicate journal entries were created
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: jeRows } = await txClient.query(
          "SELECT * FROM journal_entries WHERE tenant_id = $1 AND business_event_id = $2",
          [vhmcTenantId, paymentTxId]
        );
        assert.equal(jeRows.length, 1, 'No duplicate journal entries may be created on repeated simulation');
      });
    });

    it('rejects FAILURE outcome on an already settled payment with 409 conflict', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: paymentTxId,
          outcome: 'FAILURE',
        });

      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'PAYMENT_STATUS_CONFLICT');
    });
  });

  describe('2. Sandbox Simulation - Failed Payment Outcome', () => {
    let testBillId: string;
    let failedTxId: string;

    before(async () => {
      // Create another fresh unpaid bill
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: pRows } = await txClient.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND citizen_user_id = $2 LIMIT 1",
          [vhmcTenantId, vhmcCitizenUserId]
        );
        const propertyId = pRows[0].id;

        const billNum = `BILL-FAIL-${Date.now().toString().slice(-6)}`;
        const { rows: bRows } = await txClient.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units,
            amount_paid_minor_units, status, due_date, is_demo
          ) VALUES ($1, $2, $3, $4, '2026-11', '2026-11-01', '2026-11-30', 18000, 0, 'UNPAID', '2026-12-15', TRUE)
          RETURNING id`,
          [vhmcTenantId, propertyId, vhmcCitizenUserId, billNum]
        );
        testBillId = bRows[0].id;
      });

      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: testBillId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 18000,
        });

      assert.equal(orderRes.status, 201);
      failedTxId = orderRes.body.data.payment.id;
    });

    it('simulates FAILURE outcome: marks transaction FAILED, leaves bill UNPAID, and records failure reason', async () => {
      const declineReason = 'SIMULATED_DECLINE: Sandbox card insufficient funds.';
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: failedTxId,
          outcome: 'FAILURE',
          failureReason: declineReason,
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.simulationOutcome, 'FAILURE');
      assert.equal(res.body.data.paymentTransaction.status, 'FAILED');
      assert.equal(res.body.data.paymentTransaction.failure_reason, declineReason);

      // Verify database: Bill remains UNPAID, no journal entries created
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: bRows } = await txClient.query(
          "SELECT status, amount_paid_minor_units FROM bills WHERE id = $1",
          [testBillId]
        );
        assert.equal(bRows[0].status, 'UNPAID');
        assert.equal(bRows[0].amount_paid_minor_units, '0');

        const { rows: jeRows } = await txClient.query(
          "SELECT * FROM journal_entries WHERE tenant_id = $1 AND business_event_id = $2",
          [vhmcTenantId, failedTxId]
        );
        assert.equal(jeRows.length, 0, 'No journal entries should be created for failed payments');
      });
    });

    it('rejects SUCCESS simulation on an already failed transaction with 409 conflict', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: failedTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'PAYMENT_STATUS_CONFLICT');
    });
  });

  describe('3. Sandbox Simulation - Pending Hold Outcome', () => {
    let pendingTxId: string;

    before(async () => {
      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 12000,
        });

      assert.equal(orderRes.status, 201);
      pendingTxId = orderRes.body.data.payment.id;
    });

    it('simulates PENDING outcome: confirms order is pending settlement without state change', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: pendingTxId,
          outcome: 'PENDING',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.simulationOutcome, 'PENDING');
      assert.equal(res.body.data.status, 'PENDING');
      assert.equal(res.body.data.paymentTransaction.status, 'PENDING');
    });
  });

  describe('4. Security, Tenant Isolation & Authorization Controls', () => {
    let targetTxId: string;

    before(async () => {
      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 10000,
        });
      targetTxId = orderRes.body.data.payment.id;
    });

    it('rejects cross-tenant simulation attempt with 404 PAYMENT_NOT_FOUND', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${onpCitizenToken}`)
        .set('X-Tenant-Id', onpTenantId)
        .send({
          paymentTransactionId: targetTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'PAYMENT_NOT_FOUND');
    });

    it('rejects unauthorized citizen within same tenant with 403 AUTH_FORBIDDEN_SIMULATION', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizen2Token}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: targetTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'AUTH_FORBIDDEN_SIMULATION');
    });

    it('allows municipal admin in same tenant to simulate payment outcome for testing', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: targetTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.simulationOutcome, 'SUCCESS');
      assert.equal(res.body.data.paymentTransaction.status, 'SUCCESSFUL');
    });

    it('rejects unauthenticated requests with 401 UNAUTHENTICATED', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: targetTxId,
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 401);
    });

    it('rejects missing paymentTransactionId with 400', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          outcome: 'SUCCESS',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'MISSING_PAYMENT_TRANSACTION_ID');
    });

    it('rejects invalid simulation outcome with 400', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          paymentTransactionId: targetTxId,
          outcome: 'UNKNOWN_OUTCOME',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_SIMULATION_OUTCOME');
    });
  });
});
