import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../src/app';
import { config } from '../src/config';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { MockPaymentGatewayAdapter } from '../src/services/payment-gateway.adapter';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.36A: Realistic Local Payment Lifecycle Integration Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcCitizenToken: string;
  let vhmcCitizenUserId: string;
  let vhmcCitizen2Token: string;
  let vhmcCitizen2UserId: string;
  let onpCitizenToken: string;
  let onpCitizenUserId: string;
  let vhmcPropertyId: string;

  before(async () => {
    // Start isolated PostgreSQL test cluster on port 5448
    await startPostgresTestServer(5448);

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

      // Enroll Secondary Citizen in VHMC (belongs to VHMC, but owns different properties)
      const { rows: citRole } = await client.query("SELECT id FROM user_roles WHERE role_name = 'CITIZEN'");
      const { rows: secCit } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name, email, is_active)
        VALUES ('+919876543288', 'hash', 'Secondary Citizen VHMC', 'sec2.cit@example.com', TRUE)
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
      vhmcCitizen2Token = AuthService.generateToken({ userId: vhmcCitizen2UserId, mobileNumber: '+919876543288' });

      // Oceanfront Citizen (Different Tenant)
      const { rows: cit3Rows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543214'");
      onpCitizenUserId = cit3Rows[0].id;
      onpCitizenToken = AuthService.generateToken({ userId: cit3Rows[0].id, mobileNumber: cit3Rows[0].mobile_number });

      // Resolve a property for Sunita Patel
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: pRows } = await tx.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND citizen_user_id = $2 LIMIT 1",
          [vhmcTenantId, vhmcCitizenUserId]
        );
        vhmcPropertyId = pRows[0].id;
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // Helper to create fresh test bills with unique billing periods to satisfy (tenant_id, property_id, billing_period_start, billing_period_end) unique constraint
  let billCounter = 1;
  async function createTestBill(amountMinorUnits = 30000, citizenId = vhmcCitizenUserId, propertyId = vhmcPropertyId): Promise<string> {
    const idx = billCounter++;
    return await withTenantTransaction(vhmcTenantId, async (txClient) => {
      const billNum = `BILL-LC-${Date.now()}-${idx}`;
      const year = 2030 + Math.floor(idx / 12);
      const month = ((idx % 12) + 1).toString().padStart(2, '0');
      const billingPeriod = `${year}-${month}`;
      const periodStart = `${year}-${month}-01`;
      const periodEnd = `${year}-${month}-28`;
      const { rows } = await txClient.query(
        `INSERT INTO bills (
          tenant_id, property_id, citizen_user_id, bill_number, billing_period,
          billing_period_start, billing_period_end, amount_due_minor_units,
          amount_paid_minor_units, status, due_date, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 'UNPAID', '2035-11-15', TRUE)
        RETURNING id`,
        [vhmcTenantId, propertyId, citizenId, billNum, billingPeriod, periodStart, periodEnd, amountMinorUnits]
      );
      return rows[0].id;
    });
  }

  // ============================================================================
  // 1. Adapter & Configuration Verifications
  // ============================================================================
  describe('1. Local Simulation Mode & Adapter Verification', () => {
    it('should confirm adapter operates in explicitly named LOCAL_SIMULATION_MOCK mode', () => {
      const adapter = new MockPaymentGatewayAdapter();
      assert.strictEqual(adapter.isSimulationMode(), true);
      assert.strictEqual(adapter.getSimulationModeName(), 'LOCAL_SIMULATION_MOCK');
      assert.strictEqual(adapter.providerName, 'MOCK_GATEWAY');
    });

    it('should maintain strict safety invariants: doorstep cash disabled and mock provider default', () => {
      assert.strictEqual(config.payments.defaultGatewayProvider, 'MOCK_GATEWAY');
      assert.strictEqual(config.policies.doorstepCashEnabled, false);
      assert.strictEqual(config.policies.accountingPolicyConfirmed, false);
      assert.strictEqual(config.policies.taxPolicyConfirmed, false);
    });
  });

  // ============================================================================
  // 2. Successful Payment Lifecycle & Receipt Persistence
  // ============================================================================
  describe('2. Successful Payment Lifecycle & Persisted Receipt', () => {
    let billId: string;
    let paymentTxId: string;
    let orderId: string;

    before(async () => {
      billId = await createTestBill(25000);
    });

    it('creates an order, returns mock gateway order id and persists PENDING payment transaction', async () => {
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 25000,
          idempotencyKey: `idem_success_${billId}`,
        })
        .expect(201);

      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.ok(res.body.data.order.gatewayOrderId.startsWith('order_mock_'));
      assert.strictEqual(res.body.data.order.amountMinorUnits, '25000');
      assert.strictEqual(res.body.data.order.currency, 'INR');
      assert.strictEqual(res.body.data.payment.status, 'PENDING');

      paymentTxId = res.body.data.payment.id;
      orderId = res.body.data.order.gatewayOrderId;
    });

    it('simulates SUCCESS outcome: updates status to SUCCESSFUL, marks bill PAID, and generates receipt', async () => {
      const res = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: paymentTxId,
          outcome: 'SUCCESS',
        })
        .expect(200);

      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.status, 'PROCESSED');
      assert.strictEqual(res.body.data.paymentTransaction.status, 'SUCCESSFUL');
      assert.ok(res.body.data.paymentTransaction.receipt_number.startsWith('REC-'));

      // Verify database state directly
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        // Bill must be marked PAID
        const { rows: bRows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(bRows[0].status, 'PAID');
        assert.strictEqual(Number(bRows[0].amount_paid_minor_units), 25000);

        // Transaction must be SUCCESSFUL
        const { rows: tRows } = await tx.query('SELECT status, receipt_number, gateway_payment_id FROM payment_transactions WHERE id = $1', [paymentTxId]);
        assert.strictEqual(tRows[0].status, 'SUCCESSFUL');
        assert.ok(tRows[0].receipt_number);
        assert.ok(tRows[0].gateway_payment_id);

        // Double-entry accounting entry must be posted and balanced
        const { rows: jRows } = await tx.query(
          `SELECT
            SUM(CASE WHEN jel.entry_type = 'DEBIT' THEN jel.amount_minor_units ELSE 0 END) AS total_debit,
            SUM(CASE WHEN jel.entry_type = 'CREDIT' THEN jel.amount_minor_units ELSE 0 END) AS total_credit
           FROM journal_entry_lines jel
           JOIN journal_entries je ON jel.journal_entry_id = je.id
           WHERE je.business_event_id = $1`,
          [paymentTxId]
        );
        assert.strictEqual(jRows.length, 1);
        assert.strictEqual(Number(jRows[0].total_debit), 25000);
        assert.strictEqual(Number(jRows[0].total_credit), 25000);
      });
    });

    it('allows citizen to fetch verified payment details and receipt by transaction ID', async () => {
      const res = await request(app)
        .get(`/api/v1/payments/${paymentTxId}`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .expect(200);

      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.payment.status, 'SUCCESSFUL');
      assert.strictEqual(Number(res.body.data.payment.amount_minor_units), 25000);
      assert.strictEqual(res.body.data.payment.currency, 'INR');
      assert.ok(res.body.data.payment.receipt_number.startsWith('REC-'));
    });
  });

  // ============================================================================
  // 3. Declined, Cancelled, and Timed-Out Attempts & Failure Reason Persistence
  // ============================================================================
  describe('3. Declined, Cancelled, and Timed-Out Attempts', () => {
    it('simulating FAILURE marks transaction FAILED with decline reason, leaving bill UNPAID', async () => {
      const billId = await createTestBill(18000);

      // Create order
      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 18000,
          idempotencyKey: `idem_fail_${billId}`,
        })
        .expect(201);

      const txId = orderRes.body.data.payment.id;

      // Simulate failure
      const simRes = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: txId,
          outcome: 'FAILURE',
          failureReason: 'BANK_DECLINED: Insufficient funds in simulated citizen account.',
        })
        .expect(200);

      assert.strictEqual(simRes.body.data.status, 'PROCESSED');
      assert.strictEqual(simRes.body.data.paymentTransaction.status, 'FAILED');

      // Verify bill remains UNPAID and transaction failure reason is recorded
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: bRows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(bRows[0].status, 'UNPAID');
        assert.strictEqual(Number(bRows[0].amount_paid_minor_units), 0);

        const { rows: tRows } = await tx.query('SELECT status, failure_reason FROM payment_transactions WHERE id = $1', [txId]);
        assert.strictEqual(tRows[0].status, 'FAILED');
        assert.ok(tRows[0].failure_reason.includes('BANK_DECLINED'));

        // No journal entries must be posted for failed payments
        const { rows: jRows } = await tx.query('SELECT id FROM journal_entries WHERE business_event_id = $1', [txId]);
        assert.strictEqual(jRows.length, 0);
      });
    });

    it('simulating CANCELLED marks transaction FAILED with citizen cancellation reason, leaving bill UNPAID', async () => {
      const billId = await createTestBill(22000);

      // Create order
      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 22000,
          idempotencyKey: `idem_cancel_${billId}`,
        })
        .expect(201);

      const txId = orderRes.body.data.payment.id;

      // Simulate user cancellation
      const simRes = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: txId,
          outcome: 'CANCELLED',
        })
        .expect(200);

      assert.strictEqual(simRes.body.data.status, 'CANCELLED');

      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: bRows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(bRows[0].status, 'UNPAID');

        const { rows: tRows } = await tx.query('SELECT status, failure_reason FROM payment_transactions WHERE id = $1', [txId]);
        assert.strictEqual(tRows[0].status, 'FAILED');
        assert.ok(tRows[0].failure_reason.includes('USER_CANCELLED'));
      });
    });

    it('simulating TIMEOUT marks transaction FAILED with gateway timeout reason, leaving bill UNPAID', async () => {
      const billId = await createTestBill(14000);

      // Create order
      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 14000,
          idempotencyKey: `idem_timeout_${billId}`,
        })
        .expect(201);

      const txId = orderRes.body.data.payment.id;

      // Simulate timeout
      const simRes = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: txId,
          outcome: 'TIMEOUT',
        })
        .expect(200);

      assert.strictEqual(simRes.body.data.status, 'TIMEOUT');

      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: bRows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(bRows[0].status, 'UNPAID');

        const { rows: tRows } = await tx.query('SELECT status, failure_reason FROM payment_transactions WHERE id = $1', [txId]);
        assert.strictEqual(tRows[0].status, 'FAILED');
        assert.ok(tRows[0].failure_reason.includes('GATEWAY_TIMEOUT'));
      });
    });
  });

  // ============================================================================
  // 4. Safe Retry Workflow
  // ============================================================================
  describe('4. Safe Retry Workflow after Failure/Cancellation', () => {
    it('allows citizen to retry by creating a new order and settling the unpaid bill', async () => {
      const billId = await createTestBill(35000);

      // 1. First attempt: declined
      const attempt1Order = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 35000,
          idempotencyKey: `idem_retry1_${billId}`,
        })
        .expect(201);

      await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: attempt1Order.body.data.payment.id,
          outcome: 'FAILURE',
        })
        .expect(200);

      // 2. Retry attempt: new order with fresh idempotency key
      const attempt2Order = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 35000,
          idempotencyKey: `idem_retry2_${billId}`,
        })
        .expect(201);

      assert.notStrictEqual(attempt2Order.body.data.payment.id, attempt1Order.body.data.payment.id);

      // Settle retry attempt
      const settleRes = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: attempt2Order.body.data.payment.id,
          outcome: 'SUCCESS',
        })
        .expect(200);

      assert.strictEqual(settleRes.body.data.status, 'PROCESSED');
      assert.strictEqual(settleRes.body.data.paymentTransaction.status, 'SUCCESSFUL');

      // Verify bill is settled exactly once
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(rows[0].status, 'PAID');
        assert.strictEqual(Number(rows[0].amount_paid_minor_units), 35000);
      });
    });
  });

  // ============================================================================
  // 5. Duplicate Callbacks & Idempotency Protections (No Double Payment)
  // ============================================================================
  describe('5. Duplicate Callbacks, Repeated Submissions & Deduplication', () => {
    let billId: string;
    let paymentTxId: string;
    let orderId: string;
    let paymentId: string;

    before(async () => {
      billId = await createTestBill(50000);

      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 50000,
          idempotencyKey: `idem_dup_${billId}`,
        })
        .expect(201);

      paymentTxId = orderRes.body.data.payment.id;
      orderId = orderRes.body.data.order.gatewayOrderId;
      paymentId = `pay_mock_${Date.now()}`;
    });

    it('processes first webhook capture successfully and marks bill PAID', async () => {
      const eventId = `evt_dedup_test_${Date.now()}`;
      const payload = {
        event: 'payment.captured',
        payload: {
          payment: {
            id: paymentId,
            order_id: orderId,
            amount: 50000,
            currency: 'INR',
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = crypto
        .createHmac('sha256', config.payments.mockWebhookSecret)
        .update(rawBody)
        .digest('hex');

      const res = await request(app)
        .post('/api/v1/webhooks/payments/mock')
        .set('x-signature', signature)
        .set('x-gateway-event-id', eventId)
        .set('Content-Type', 'application/json')
        .send(payload)
        .expect(200);

      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.processingStatus, 'PROCESSED');

      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(rows[0].status, 'PAID');
        assert.strictEqual(Number(rows[0].amount_paid_minor_units), 50000);
      });
    });

    it('duplicate webhook with same event ID returns DUPLICATE_IGNORED and does NOT double-credit bill', async () => {
      const eventId = `evt_dedup_test_dup_${Date.now()}`;
      const payload = {
        event: 'payment.captured',
        payload: {
          payment: {
            id: paymentId,
            order_id: orderId,
            amount: 50000,
            currency: 'INR',
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = crypto
        .createHmac('sha256', config.payments.mockWebhookSecret)
        .update(rawBody)
        .digest('hex');

      // First delivery of this specific event
      await request(app)
        .post('/api/v1/webhooks/payments/mock')
        .set('x-signature', signature)
        .set('x-gateway-event-id', eventId)
        .set('Content-Type', 'application/json')
        .send(payload)
        .expect(200);

      // Duplicate delivery of the exact same event
      const dupRes = await request(app)
        .post('/api/v1/webhooks/payments/mock')
        .set('x-signature', signature)
        .set('x-gateway-event-id', eventId)
        .set('Content-Type', 'application/json')
        .send(payload)
        .expect(200);

      assert.strictEqual(dupRes.body.status, 'SUCCESS');
      assert.strictEqual(dupRes.body.data.processingStatus, 'DUPLICATE_IGNORED');

      // Verify bill balance was NOT double credited (must remain 50000, not 100000)
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(rows[0].status, 'PAID');
        assert.strictEqual(Number(rows[0].amount_paid_minor_units), 50000);

        // Verify only 1 journal entry exists
        const { rows: jRows } = await tx.query(
          'SELECT id FROM journal_entries WHERE business_event_id = $1',
          [paymentTxId]
        );
        assert.strictEqual(jRows.length, 1);
      });
    });

    it('simulating DUPLICATE_NOTIFICATION via sandbox endpoint safely reports duplicate ignored', async () => {
      const dupSimRes = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          paymentTransactionId: paymentTxId,
          outcome: 'DUPLICATE_NOTIFICATION',
        })
        .expect(200);

      assert.strictEqual(dupSimRes.body.status, 'SUCCESS');
      assert.strictEqual(dupSimRes.body.data.status, 'SUCCESSFUL');
      assert.ok(dupSimRes.body.data.message.includes('Duplicate webhook callback ignored'));
    });
  });

  // ============================================================================
  // 6. Security, Amount Tampering & Tenant Isolation
  // ============================================================================
  describe('6. Amount Tampering, Cross-Tenant Isolation & Unauthorised Access', () => {
    it('rejects payment order with amount greater than outstanding bill balance (overpayment tampering)', async () => {
      const billId = await createTestBill(10000);

      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 9999999, // Tampered excessive amount
          idempotencyKey: `idem_over_${billId}`,
        })
        .expect(400);

      assert.ok(
        res.body.error.message.includes('exceeds outstanding balance') ||
        res.body.error.message.includes('OVERPAYMENT_NOT_PERMITTED')
      );
    });

    it('rejects payment order with zero or negative amount', async () => {
      const billId = await createTestBill(10000);

      await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: -500,
          idempotencyKey: `idem_neg_${billId}`,
        })
        .expect(400);
    });

    it('rejects cross-tenant payment order: Oceanfront citizen cannot access or pay Verdant Hills bill', async () => {
      const billId = await createTestBill(12000);

      // Attempt by Oceanfront citizen to pay Verdant Hills bill
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${onpCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 12000,
          idempotencyKey: `idem_crosstenant_${billId}`,
        })
        .expect(404);

      assert.ok(
        res.body.error.message.includes('BILL_NOT_FOUND') ||
        res.body.error.message.includes('not exist within this municipality')
      );
    });

    it('rejects unauthorized citizen trying to pay another citizen bill without ownership', async () => {
      const billId = await createTestBill(12000);

      // Attempt by vhmcCitizen2 (belongs to VHMC, but does not own this property/bill)
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizen2Token}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 12000,
          idempotencyKey: `idem_unauth_${billId}`,
        })
        .expect(403);

      assert.ok(
        res.body.error.message.includes('AUTH_FORBIDDEN_BILL_ACCESS') ||
        res.body.error.message.includes('authorized to pay')
      );
    });

    it('rejects unauthenticated requests to create orders or simulate outcomes', async () => {
      await request(app)
        .post('/api/v1/payments/create-order')
        .send({
          billId: 'fake-bill-id',
          amountMinorUnits: 1000,
        })
        .expect(401);

      await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .send({
          paymentTransactionId: 'fake-tx-id',
          outcome: 'SUCCESS',
        })
        .expect(401);
    });
  });

  // ============================================================================
  // 7. Concurrent Payment Attempts & Row-Level Locking
  // ============================================================================
  describe('7. Concurrent Attempts to Pay the Same Bill', () => {
    it('prevents double settlement when concurrent settlements are attempted', async () => {
      const billId = await createTestBill(40000);

      // Order 1
      const order1Res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 40000,
          idempotencyKey: `idem_conc1_${billId}`,
        })
        .expect(201);

      const tx1Id = order1Res.body.data.payment.id;

      // Order 2 (e.g. opened in second tab before order 1 was paid)
      const order2Res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 40000,
          idempotencyKey: `idem_conc2_${billId}`,
        })
        .expect(201);

      const tx2Id = order2Res.body.data.payment.id;

      // Execute settlements concurrently
      await Promise.all([
        request(app)
          .post('/api/v1/payments/sandbox/simulate-outcome')
          .set('Authorization', `Bearer ${vhmcCitizenToken}`)
          .send({ paymentTransactionId: tx1Id, outcome: 'SUCCESS' }),
        request(app)
          .post('/api/v1/payments/sandbox/simulate-outcome')
          .set('Authorization', `Bearer ${vhmcCitizenToken}`)
          .send({ paymentTransactionId: tx2Id, outcome: 'SUCCESS' }),
      ]);

      // Verify bill balance was NOT double credited (must remain 40000, not 80000)
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT status, amount_paid_minor_units FROM bills WHERE id = $1', [billId]);
        assert.strictEqual(rows[0].status, 'PAID');
        assert.strictEqual(Number(rows[0].amount_paid_minor_units), 40000);
      });
    });
  });

  // ============================================================================
  // 8. Persistence Verification Across Connections
  // ============================================================================
  describe('8. Persistence Across Database Queries', () => {
    it('verifies transactions, receipts, and ledger journals remain intact across database client connections', async () => {
      const billId = await createTestBill(15000);

      const orderRes = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId,
          propertyId: vhmcPropertyId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 15000,
          idempotencyKey: `idem_persist_${billId}`,
        })
        .expect(201);

      const txId = orderRes.body.data.payment.id;

      const simRes = await request(app)
        .post('/api/v1/payments/sandbox/simulate-outcome')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({ paymentTransactionId: txId, outcome: 'SUCCESS' })
        .expect(200);

      const receiptNumber = simRes.body.data.paymentTransaction.receipt_number;

      // Query database via fresh client connection in withTenantTransaction
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: tRows } = await tx.query(
          'SELECT status, receipt_number, amount_minor_units FROM payment_transactions WHERE id = $1',
          [txId]
        );
        assert.strictEqual(tRows.length, 1);
        assert.strictEqual(tRows[0].status, 'SUCCESSFUL');
        assert.strictEqual(tRows[0].receipt_number, receiptNumber);
        assert.strictEqual(Number(tRows[0].amount_minor_units), 15000);

        const { rows: bRows } = await tx.query(
          'SELECT status, amount_paid_minor_units FROM bills WHERE id = $1',
          [billId]
        );
        assert.strictEqual(bRows[0].status, 'PAID');
        assert.strictEqual(Number(bRows[0].amount_paid_minor_units), 15000);
      });
    });
  });
});
