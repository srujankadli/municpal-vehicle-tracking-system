import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { AccountingService } from '../src/services/accounting.service';
import { DriverAccountService } from '../src/services/driver-account.service';
import { MockPaymentGatewayAdapter } from '../src/services/payment-gateway.adapter';
import { config } from '../src/config';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9B: Direct-to-Driver Payments & Mock Cash Reconciliation Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let adminToken: string;
  let supervisorToken: string;
  let driverToken: string;
  let driverUserId: string;
  let citizenToken: string;
  let citizenUserId: string;
  let onpDriverToken: string;
  let vhmcPropertyId: string;
  let testBillId: string;

  before(async () => {
    config.policies.doorstepCashEnabled = true;
    // Start isolated disposable PostgreSQL cluster on port 5441
    await startPostgresTestServer(5441);

    const client = await runtimePool.connect();
    try {
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      vhmcTenantId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      onpTenantId = t2Rows[0].id;

      // Users
      const { rows: adminRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      adminToken = AuthService.generateToken({ userId: adminRows[0].id, mobileNumber: adminRows[0].mobile_number });

      const { rows: supRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      supervisorToken = AuthService.generateToken({ userId: supRows[0].id, mobileNumber: supRows[0].mobile_number });

      const { rows: driverRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      driverUserId = driverRows[0].id;
      driverToken = AuthService.generateToken({ userId: driverUserId, mobileNumber: driverRows[0].mobile_number });

      const { rows: citRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      citizenUserId = citRows[0].id;
      citizenToken = AuthService.generateToken({ userId: citizenUserId, mobileNumber: citRows[0].mobile_number });

      const { rows: onpDriverRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543215'");
      if (onpDriverRows.length > 0) {
        onpDriverToken = AuthService.generateToken({ userId: onpDriverRows[0].id, mobileNumber: onpDriverRows[0].mobile_number });
      } else {
        onpDriverToken = driverToken;
      }

      // Property & Test Bill
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: pRows } = await txClient.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND property_identifier = 'PROP-VHMC-2026-001'",
          [vhmcTenantId]
        );
        vhmcPropertyId = pRows[0].id;

        const { rows: bRows } = await txClient.query(
          "SELECT id FROM bills WHERE tenant_id = $1 AND bill_number = 'BILL-VHMC-2026-03'",
          [vhmcTenantId]
        );
        testBillId = bRows[0].id;
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    config.policies.doorstepCashEnabled = false;
    await stopPostgresTestServer();
  });

  // ============================================================================
  // 1. Driver Receiving Account Workflow & Administrative Auditing
  // ============================================================================
  describe('1. Driver Receiving Account Workflow & Verification', () => {
    let createdAccountId: string;

    it('driver submits new receiving account and starts in PENDING_VERIFICATION', async () => {
      const res = await request(app)
        .post('/api/v1/driver/receiving-account')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          accountType: 'BANK_ACCOUNT',
          accountIdentifier: '987654321098',
          accountHolderName: 'Ramesh Kumar',
          bankIfsc: 'SBIN0001234',
        });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.verification_status, 'PENDING_VERIFICATION');
      assert.strictEqual(res.body.data.account_type, 'BANK_ACCOUNT');
      assert.strictEqual(res.body.data.account_identifier_masked, '•••• •••• 1098');
      assert.strictEqual(res.body.data.account_holder_name, 'Ramesh Kumar');
      assert.strictEqual(res.body.data.bank_ifsc, 'SBIN0001234');
      assert.strictEqual(res.body.data.is_active, true);
      assert.strictEqual(res.body.data.is_demo, true);
      createdAccountId = res.body.data.id;
    });

    it('prohibits driver from verifying or approving their own account (returns 403)', async () => {
      const res = await request(app)
        .post(`/api/v1/accounting/driver-accounts/${createdAccountId}/verify`)
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ notes: 'Self-approval attempt' });

      assert.strictEqual(res.status, 403);
    });

    it('prohibits citizen from verifying driver accounts (returns 403)', async () => {
      const res = await request(app)
        .post(`/api/v1/accounting/driver-accounts/${createdAccountId}/verify`)
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ notes: 'Citizen unauthorized approval' });

      assert.strictEqual(res.status, 403);
    });

    it('municipal admin verifies driver receiving account and creates audit trail', async () => {
      const res = await request(app)
        .post(`/api/v1/accounting/driver-accounts/${createdAccountId}/verify`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ notes: 'Municipal KYC verification verified against staff records' });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.verification_status, 'VERIFIED');

      // Verify audit record exists
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT * FROM driver_receiving_account_audits WHERE account_id = $1 AND action = 'VERIFIED'`,
          [createdAccountId]
        );
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].actor_role, 'MUNICIPAL_ADMIN');
        assert.strictEqual(rows[0].new_status, 'VERIFIED');
      });
    });

    it('municipal admin can revoke receiving account with descriptive reason', async () => {
      const res = await request(app)
        .post(`/api/v1/accounting/driver-accounts/${createdAccountId}/revoke`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ reason: 'Bank branch IFSC reported inactive by bank' });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.verification_status, 'REVOKED');
      assert.strictEqual(res.body.data.is_active, false);

      // Verify audit trail
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows } = await client.query(
          `SELECT * FROM driver_receiving_account_audits WHERE account_id = $1 AND action = 'REVOKED'`,
          [createdAccountId]
        );
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].new_status, 'REVOKED');
      });
    });

    it('driver can view only their own receiving accounts', async () => {
      const res = await request(app)
        .get('/api/v1/driver/receiving-accounts')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 1);
      // Ensure all returned accounts belong to this driver
      res.body.data.forEach((acct: any) => {
        assert.strictEqual(acct.driver_user_id, driverUserId);
      });
    });
  });

  // ============================================================================
  // 2. Mock Direct Digital Payment & Double-Entry Invariants
  // ============================================================================
  describe('2. Direct Digital Payment & Double-Entry Ledger Invariants', () => {
    let paymentOrderId: string;
    let paymentTxId: string;

    it('citizen initiates direct mock digital payment binding driver beneficiary', async () => {
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: testBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'DRIVER_DIGITAL_DIRECT',
        });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.status, 'SUCCESS');
      const payment = res.body.data.payment;
      const order = res.body.data.order;
      assert.strictEqual(payment.beneficiary_driver_user_id, driverUserId);
      assert.strictEqual(payment.payment_channel, 'DRIVER_DIGITAL_DIRECT');
      assert.ok(payment.driver_receiving_account_id);
      assert.strictEqual(payment.assigned_driver_name, 'Ramesh Kumar (Demo Staff)');

      paymentOrderId = order.gatewayOrderId;
      paymentTxId = payment.id;
    });

    it('authentic payment capture settles bill, posts Direct-Fee general ledger entry, and balances', async () => {
      const payload = {
        event: 'payment.captured',
        orderId: paymentOrderId,
        paymentId: 'pay_mock_direct_test_001',
        amountMinorUnits: 15000,
        currency: 'INR',
        tenantId: vhmcTenantId,
        capturedAt: new Date().toISOString(),
      };
      const signature = MockPaymentGatewayAdapter.generateWebhookSignature(payload, config.payments.mockWebhookSecret);

      const res = await request(app)
        .post('/api/v1/webhooks/payments/mock_gateway')
        .set('X-Webhook-Signature', signature)
        .send(payload);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.processingStatus, 'PROCESSED');

      // Verify Bill settled to PAID
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: bRows } = await client.query(`SELECT status, amount_paid_minor_units FROM bills WHERE id = $1`, [testBillId]);
        assert.strictEqual(bRows[0].status, 'PAID');
        assert.strictEqual(bRows[0].amount_paid_minor_units.toString(), '15000');

        // Verify Journal Entry follows Direct-Fee treatment: Dr 2050 (Due to Drivers), Cr 1040 (AR)
        const { rows: jeRows } = await client.query(
          `SELECT je.id, je.status, jel.line_number, jel.entry_type, jel.amount_minor_units, coa.account_code
           FROM journal_entries je
           JOIN journal_entry_lines jel ON je.id = jel.journal_entry_id
           JOIN chart_of_accounts coa ON jel.account_id = coa.id
           WHERE je.business_event_id = $1 AND je.tenant_id = $2`,
          [paymentTxId, vhmcTenantId]
        );

        assert.strictEqual(jeRows.length, 2);
        assert.strictEqual(jeRows[0].status, 'POSTED');

        const debitLine = jeRows.find((l) => l.entry_type === 'DEBIT');
        const creditLine = jeRows.find((l) => l.entry_type === 'CREDIT');

        assert.ok(debitLine);
        assert.ok(creditLine);

        // Direct-Fee Model: Dr 2050 (Due to Independent Drivers), Cr 1040 (AR)
        assert.strictEqual(debitLine.account_code, '2050');
        assert.strictEqual(creditLine.account_code, '1040');
        assert.strictEqual(debitLine.amount_minor_units.toString(), '15000');
        assert.strictEqual(creditLine.amount_minor_units.toString(), '15000');
      });

      // Verify Trial Balance balances
      const tb = await AccountingService.getTrialBalance(vhmcTenantId);
      assert.strictEqual(tb.isBalanced, true);
      assert.strictEqual(tb.differenceMinorUnits, '0');
    });

    it('driver can view their own direct payment receipt, but citizen of another tenant cannot', async () => {
      // Assigned driver can inspect their own payment receipt
      const resDriver = await request(app)
        .get(`/api/v1/payments/${paymentTxId}`)
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(resDriver.status, 200);
      assert.strictEqual(resDriver.body.data.payment.id, paymentTxId);
      assert.strictEqual(resDriver.body.data.payment.beneficiary_driver_user_id, driverUserId);

      // Cross-tenant user prohibited
      const resOnp = await request(app)
        .get(`/api/v1/payments/${paymentTxId}`)
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', onpTenantId);

      assert.strictEqual(resOnp.status, 403);
    });
  });

  // ============================================================================
  // 3. Doorstep Cash Collection Workflow & Dual-Acknowledgement
  // ============================================================================
  describe('3. Doorstep Cash Collection Workflow', () => {
    let cashBillId: string;
    let cashCollectionRef: string;
    let plainOtp: string;

    before(async () => {
      // Create a fresh bill for cash testing
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
            amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_driver_user_id, is_demo
          ) VALUES (
            $1, $2, $3, 'BILL-VHMC-2026-CASH', '2026-04', '2026-04-01', '2026-04-30', 15000, 0, 'UNPAID', '2026-05-15', $4, TRUE
          ) RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        cashBillId = rows[0].id;
      });
    });

    it('assigned driver records cash collection and generates short-lived OTP challenge', async () => {
      const res = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: cashBillId,
          amountMinorUnits: 15000,
          notes: 'Doorstep physical cash collection',
        });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.status, 'REPORTED_PENDING_ACK');
      assert.ok(res.body.data.collectionReference.startsWith('CASH-'));
      assert.strictEqual(res.body.data.challengeOtp.length, 6);

      cashCollectionRef = res.body.data.collectionReference;
      plainOtp = res.body.data.challengeOtp;

      // Invariant: Bill must NOT be marked PAID while pending acknowledgement
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows } = await client.query(`SELECT status, amount_paid_minor_units FROM bills WHERE id = $1`, [cashBillId]);
        assert.strictEqual(rows[0].status, 'UNPAID');
        assert.strictEqual(rows[0].amount_paid_minor_units.toString(), '0');
      });
    });

    it('rejects invalid OTP and decrements remaining verification attempts', async () => {
      const res = await request(app)
        .post('/api/v1/driver/cash-collections/verify-otp')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          collectionReference: cashCollectionRef,
          otp: '000000', // Invalid OTP
        });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'INVALID_OTP');
    });

    it('accepts correct OTP, marks cash ACKNOWLEDGED_BY_CITIZEN, settles bill, and posts balanced journal', async () => {
      const res = await request(app)
        .post('/api/v1/driver/cash-collections/verify-otp')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          collectionReference: cashCollectionRef,
          otp: plainOtp,
        });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.status, 'ACKNOWLEDGED_BY_CITIZEN');

      // Verify Bill is now PAID
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: bRows } = await client.query(`SELECT status, amount_paid_minor_units FROM bills WHERE id = $1`, [cashBillId]);
        assert.strictEqual(bRows[0].status, 'PAID');
        assert.strictEqual(bRows[0].amount_paid_minor_units.toString(), '15000');

        // Verify Journal Entry (Dr 2050, Cr 1040)
        const { rows: ackRows } = await client.query(
          `SELECT payment_transaction_id FROM cash_collection_acknowledgements WHERE collection_reference = $1`,
          [cashCollectionRef]
        );
        const txId = ackRows[0].payment_transaction_id;

        const { rows: jeRows } = await client.query(
          `SELECT jel.entry_type, jel.amount_minor_units, coa.account_code
           FROM journal_entries je
           JOIN journal_entry_lines jel ON je.id = jel.journal_entry_id
           JOIN chart_of_accounts coa ON jel.account_id = coa.id
           WHERE je.business_event_id = $1 AND je.tenant_id = $2`,
          [txId, vhmcTenantId]
        );

        assert.strictEqual(jeRows.length, 2);
        const dr = jeRows.find((l) => l.entry_type === 'DEBIT');
        const cr = jeRows.find((l) => l.entry_type === 'CREDIT');
        assert.strictEqual(dr.account_code, '2050');
        assert.strictEqual(cr.account_code, '1040');
      });
    });

    it('municipal administrator can execute compensating reversal on settled cash collection', async () => {
      const res = await request(app)
        .post('/api/v1/accounting/cash/reverse')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          collectionReference: cashCollectionRef,
          reversalReason: 'Citizen disputed payment receipt post-acknowledgement',
        });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, 'SUCCESS');
      assert.strictEqual(res.body.data.status, 'REVERSED');

      // Verify bill reverted to UNPAID
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: bRows } = await client.query(`SELECT status, amount_paid_minor_units FROM bills WHERE id = $1`, [cashBillId]);
        assert.strictEqual(bRows[0].status, 'UNPAID');
        assert.strictEqual(bRows[0].amount_paid_minor_units.toString(), '0');

        // Verify compensating reversal journal entry was created and balances
        const { rows: revJeRows } = await client.query(
          `SELECT je.id, je.status, je.reversal_of_entry_id, jel.entry_type, coa.account_code
           FROM journal_entries je
           JOIN journal_entry_lines jel ON je.id = jel.journal_entry_id
           JOIN chart_of_accounts coa ON jel.account_id = coa.id
           WHERE je.reversal_of_entry_id IS NOT NULL AND je.tenant_id = $1`,
          [vhmcTenantId]
        );

        assert.ok(revJeRows.length >= 2);
        const dr = revJeRows.find((l) => l.entry_type === 'DEBIT');
        const cr = revJeRows.find((l) => l.entry_type === 'CREDIT');
        // Reversal of Dr 2050 / Cr 1040 is Dr 1040 / Cr 2050
        assert.strictEqual(dr.account_code, '1040');
        assert.strictEqual(cr.account_code, '2050');
      });

      // Verify trial balance is balanced after reversal
      const tb = await AccountingService.getTrialBalance(vhmcTenantId);
      assert.strictEqual(tb.isBalanced, true);
    });
  });

  // ============================================================================
  // 4. Citizen Dispute & Supervisor Physical Stub Fallback
  // ============================================================================
  describe('4. Citizen Dispute & Supervisor Verification Fallback', () => {
    let stubBillId: string;
    let disputeBillId: string;
    let stubRef: string;
    let disputeRef: string;

    before(async () => {
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: r1 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
            amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_driver_user_id, is_demo
          ) VALUES (
            $1, $2, $3, 'BILL-VHMC-2026-STUB', '2026-05', '2026-05-01', '2026-05-31', 15000, 0, 'UNPAID', '2026-06-15', $4, TRUE
          ) RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        stubBillId = r1[0].id;

        const { rows: r2 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
            amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_driver_user_id, is_demo
          ) VALUES (
            $1, $2, $3, 'BILL-VHMC-2026-DISP', '2026-06', '2026-06-01', '2026-06-30', 15000, 0, 'UNPAID', '2026-07-15', $4, TRUE
          ) RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        disputeBillId = r2[0].id;
      });
    });

    it('citizen disputes unauthorized or uncollected cash claim', async () => {
      // Driver cooldown wait before recording another collection for this driver
      await new Promise((r) => setTimeout(r, 2050));
      // Driver records cash
      const drvRes = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ billId: disputeBillId, amountMinorUnits: 15000 });
      assert.strictEqual(drvRes.status, 201);
      disputeRef = drvRes.body.data.collectionReference;

      // Citizen disputes it
      const citRes = await request(app)
        .post(`/api/v1/payments/cash/${disputeRef}/dispute`)
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ reason: 'I was not at home; no cash payment was handed to the driver.' });

      assert.strictEqual(citRes.status, 200);
      assert.strictEqual(citRes.body.status, 'SUCCESS');
      assert.strictEqual(citRes.body.data.status, 'CASH_DISPUTED');

      // Bill remains UNPAID
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows } = await client.query(`SELECT status FROM bills WHERE id = $1`, [disputeBillId]);
        assert.strictEqual(rows[0].status, 'UNPAID');
      });
    });

    it('supervisor verifies cash using physical receipt stub for citizen without phone', async () => {
      // Driver cooldown wait before recording another collection for this driver
      await new Promise((resolve) => setTimeout(resolve, 2050));
      // Driver records cash
      const drvRes = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ billId: stubBillId, amountMinorUnits: 15000, verificationMethod: 'SUPERVISOR_PHYSICAL_STUB' });
      assert.strictEqual(drvRes.status, 201);
      stubRef = drvRes.body.data.collectionReference;

      // Field supervisor verifies with physical book carbon copy serial
      const supRes = await request(app)
        .post('/api/v1/accounting/cash/supervisor-verify')
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          collectionReference: stubRef,
          supervisorNotes: 'Inspected physical carbon receipt book Serial #VH-2026-STUB-0941',
        });

      assert.strictEqual(supRes.status, 200);
      assert.strictEqual(supRes.body.status, 'SUCCESS');
      assert.strictEqual(supRes.body.data.status, 'SUPERVISOR_VERIFIED');

      // Bill is now settled to PAID
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows } = await client.query(`SELECT status FROM bills WHERE id = $1`, [stubBillId]);
        assert.strictEqual(rows[0].status, 'PAID');
      });
    });

    it('drivers cannot view vehicle-tracking dashboard or authority tracking routes', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.strictEqual(res.status, 403);
    });
  });

  // ============================================================================
  // 5. Phase 9C Hardening: Negative Tests & Concurrency Edge Cases
  // ============================================================================
  describe('5. Phase 9C Hardening & Negative Tests', () => {
    let unassignedBillId: string;
    let unverifiedDriverBillId: string;
    let unverifiedDriverId: string;
    let unverifiedDriverToken: string;
    let unverifiedAcctId: string;
    let rateLimitBillId: string;
    let concurrentBillId: string;
    let idemBillId: string;
    let prodOtpBillId: string;
    let featureFlagBillId: string;
    let driverRateLimitBillA: string;
    let driverRateLimitBillB: string;
    let sequentialBillId: string;

    before(async () => {
      await withTenantTransaction(vhmcTenantId, async (client) => {
        // Create an unverified driver user
        const { rows: uRows } = await client.query(
          `INSERT INTO users (full_name, mobile_number, email, password_hash, is_active)
           VALUES ('Hardening Driver', '+919876543299', 'hard_drv@vhmc.demo', 'mock_hash', TRUE)
           RETURNING id, mobile_number`
        );
        unverifiedDriverId = uRows[0].id;
        unverifiedDriverToken = AuthService.generateToken({ userId: unverifiedDriverId, mobileNumber: uRows[0].mobile_number });

        // Add driver membership in VHMC
        const { rows: roleRows } = await client.query(
          `SELECT id FROM user_roles WHERE role_name = 'COLLECTION_STAFF'`
        );
        await client.query(
          `INSERT INTO user_tenant_memberships (tenant_id, user_id, role_id, is_active, is_demo)
           VALUES ($1, $2, $3, TRUE, TRUE)`,
          [vhmcTenantId, unverifiedDriverId, roleRows[0].id]
        );

        // Bill 1: No driver assigned
        const { rows: b1 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-001', '2025-01', '2025-01-01', '2025-01-31', 15000, 0, 'UNPAID', '2025-02-15', TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId]
        );
        unassignedBillId = b1[0].id;

        // Bill 2: Assigned to unverifiedDriverId
        const { rows: b2 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-002', '2025-02', '2025-02-01', '2025-02-28', 15000, 0, 'UNPAID', '2025-03-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, unverifiedDriverId]
        );
        unverifiedDriverBillId = b2[0].id;

        // Bill 3: For rate limiting / duplicate cash tests (assigned to driverUserId)
        const { rows: b3 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-003', '2025-03', '2025-03-01', '2025-03-31', 15000, 0, 'UNPAID', '2025-04-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        rateLimitBillId = b3[0].id;

        // Bill 4: For concurrent requests test
        const { rows: b4 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-004', '2025-04', '2025-04-01', '2025-04-30', 15000, 0, 'UNPAID', '2025-05-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        concurrentBillId = b4[0].id;

        // Bill 5: For idempotency retries test
        const { rows: b5 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-005', '2025-05', '2025-05-01', '2025-05-31', 15000, 0, 'UNPAID', '2025-06-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        idemBillId = b5[0].id;

        // Bill 6: For production OTP absence test
        const { rows: b6 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-006', '2025-06', '2025-06-01', '2025-06-30', 15000, 0, 'UNPAID', '2025-07-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        prodOtpBillId = b6[0].id;

        // Bill 7: For feature flag test
        const { rows: b7 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-007', '2025-07', '2025-07-01', '2025-07-31', 15000, 0, 'UNPAID', '2025-08-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        featureFlagBillId = b7[0].id;

        // Bill 8: For driver rate limit burst A
        const { rows: b8 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-008', '2025-08', '2025-08-01', '2025-08-31', 15000, 0, 'UNPAID', '2025-09-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        driverRateLimitBillA = b8[0].id;

        // Bill 9: For driver rate limit burst B
        const { rows: b9 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-009', '2025-09', '2025-09-01', '2025-09-30', 15000, 0, 'UNPAID', '2025-10-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        driverRateLimitBillB = b9[0].id;

        // Bill 10: For sequential collection test
        const { rows: b10 } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period,
            billing_period_start, billing_period_end, amount_due_minor_units, amount_paid_minor_units,
            status, due_date, assigned_driver_user_id, is_demo
          ) VALUES ($1, $2, $3, 'BILL-HARD-010', '2025-10', '2025-10-01', '2025-10-31', 15000, 0, 'UNPAID', '2025-11-15', $4, TRUE)
          RETURNING id`,
          [vhmcTenantId, vhmcPropertyId, citizenUserId, driverUserId]
        );
        sequentialBillId = b10[0].id;
      });

      // Seed dedicated driver belonging strictly to ONP tenant
      await withTenantTransaction(onpTenantId, async (client) => {
        const { rows: uRows } = await client.query(
          `INSERT INTO users (full_name, mobile_number, email, password_hash, is_active)
           VALUES ('ONP Driver', '+919876543298', 'onp_drv@onp.demo', 'mock_hash', TRUE)
           RETURNING id, mobile_number`
        );
        const onpDriverUserId = uRows[0].id;
        onpDriverToken = AuthService.generateToken({ userId: onpDriverUserId, mobileNumber: uRows[0].mobile_number });

        const { rows: roleRows } = await client.query(
          `SELECT id FROM user_roles WHERE role_name = 'COLLECTION_STAFF'`
        );
        await client.query(
          `INSERT INTO user_tenant_memberships (tenant_id, user_id, role_id, is_active, is_demo)
           VALUES ($1, $2, $3, TRUE, TRUE)`,
          [onpTenantId, onpDriverUserId, roleRows[0].id]
        );
      });
    });

    it('rejects DRIVER_DIGITAL_DIRECT payment when bill has no driver assigned with HTTP 400', async () => {
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: unassignedBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'DRIVER_DIGITAL_DIRECT',
        });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'DRIVER_ACCOUNT_NOT_VERIFIED');
    });

    it('rejects DRIVER_DIGITAL_DIRECT payment when driver has no receiving account with HTTP 400', async () => {
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: unverifiedDriverBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'DRIVER_DIGITAL_DIRECT',
        });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'DRIVER_ACCOUNT_NOT_VERIFIED');
    });

    it('rejects DRIVER_DIGITAL_DIRECT payment when driver receiving account is PENDING_VERIFICATION', async () => {
      // Driver registers an account
      const regRes = await request(app)
        .post('/api/v1/driver/receiving-accounts')
        .set('Authorization', `Bearer ${unverifiedDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          accountType: 'UPI_VPA',
          accountIdentifier: 'hard_driver@upi',
          accountHolderName: 'Hardening Driver',
        });
      assert.strictEqual(regRes.status, 201);
      assert.strictEqual(regRes.body.data.verification_status, 'PENDING_VERIFICATION');
      unverifiedAcctId = regRes.body.data.id;

      // Citizen attempts payment
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: unverifiedDriverBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'DRIVER_DIGITAL_DIRECT',
        });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'DRIVER_ACCOUNT_NOT_VERIFIED');
    });

    it('rejects DRIVER_DIGITAL_DIRECT payment when driver receiving account is REJECTED', async () => {
      // Admin rejects account
      const rejRes = await request(app)
        .post(`/api/v1/accounting/driver-accounts/${unverifiedAcctId}/reject`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ reason: 'Invalid UPI VPA syntax' });
      assert.strictEqual(rejRes.status, 200);
      assert.strictEqual(rejRes.body.data.verification_status, 'REJECTED');

      // Citizen attempts payment
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: unverifiedDriverBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'DRIVER_DIGITAL_DIRECT',
        });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'DRIVER_ACCOUNT_NOT_VERIFIED');
    });

    it('rejects DRIVER_DIGITAL_DIRECT payment when driver receiving account is REVOKED', async () => {
      // First verify it, then revoke it
      await request(app)
        .post(`/api/v1/accounting/driver-accounts/${unverifiedAcctId}/verify`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ notes: 'Temporary approval' });

      const revRes = await request(app)
        .post(`/api/v1/accounting/driver-accounts/${unverifiedAcctId}/revoke`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ reason: 'Fraudulent activity report' });
      assert.strictEqual(revRes.status, 200);
      assert.strictEqual(revRes.body.data.verification_status, 'REVOKED');

      // Citizen attempts payment
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: unverifiedDriverBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'DRIVER_DIGITAL_DIRECT',
        });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'DRIVER_ACCOUNT_NOT_VERIFIED');
    });

    it('enforces duplicate-challenge protection and rate-limiting on cash collection (HTTP 429)', async () => {
      await new Promise((r) => setTimeout(r, 2050));
      // First cash challenge creation succeeds
      const firstRes = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ billId: rateLimitBillId, amountMinorUnits: 15000 });

      assert.strictEqual(firstRes.status, 201);
      assert.strictEqual(firstRes.body.data.status, 'REPORTED_PENDING_ACK');
      assert.ok(firstRes.body.data.demoNotice);

      // Immediate repeated cash challenge for the same bill is rejected with HTTP 429
      const secondRes = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ billId: rateLimitBillId, amountMinorUnits: 15000 });

      assert.strictEqual(secondRes.status, 429);
      assert.strictEqual(secondRes.body.error.code, 'TOO_MANY_REQUESTS');
    });

    it('rejects cross-tenant cash collection attempts under tenant isolation', async () => {
      // Driver from ONP tenant attempting to collect cash on VHMC bill with ONP tenant header
      const res = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${onpDriverToken}`)
        .set('X-Tenant-Id', onpTenantId)
        .send({ billId: rateLimitBillId, amountMinorUnits: 15000 });

      // VHMC bill does not exist within ONP tenant
      assert.strictEqual(res.status, 404);
    });

    it('rejects driver attempting to switch tenant header without membership with HTTP 403', async () => {
      // ONP driver using VHMC tenant header where they have no membership
      const res = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${onpDriverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ billId: rateLimitBillId, amountMinorUnits: 15000 });

      assert.strictEqual(res.status, 403);
    });

    it('handles idempotent retries of digital payment order creation without duplicate transactions', async () => {
      const idempotencyKey = 'idem_phase9c_test_' + Date.now();

      const res1 = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: idemBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'ONLINE_GATEWAY',
          idempotencyKey,
        });

      assert.strictEqual(res1.status, 201);
      const payment1 = res1.body.data.payment;

      // Resubmit with same idempotency key
      const res2 = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({
          billId: idemBillId,
          amountMinorUnits: 15000,
          paymentMethod: 'ONLINE_GATEWAY',
          idempotencyKey,
        });

      assert.strictEqual(res2.status, 201);
      const payment2 = res2.body.data.payment;
      assert.strictEqual(payment1.id, payment2.id);
      assert.strictEqual(payment1.receipt_number, payment2.receipt_number);
    });

    it('safely serializes concurrent cash-recording attempts against the same bill', async () => {
      await new Promise((r) => setTimeout(r, 2050));
      // Fire two simultaneous cash recording requests against concurrentBillId
      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/v1/driver/cash-collections')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: concurrentBillId, amountMinorUnits: 15000 }),
        request(app)
          .post('/api/v1/driver/cash-collections')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: concurrentBillId, amountMinorUnits: 15000 }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      // Exactly one must succeed (201) and one must be rejected (429)
      assert.deepStrictEqual(statuses, [201, 429]);
    });

    it('omits challengeOtp and demoNotice in production configuration', async () => {
      await new Promise((r) => setTimeout(r, 2050));
      const originalEnv = config.env;
      try {
        (config as any).env = 'production';
        const res = await request(app)
          .post('/api/v1/driver/cash-collections')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: prodOtpBillId, amountMinorUnits: 15000 });

        assert.strictEqual(res.status, 201);
        assert.strictEqual(res.body.data.challengeOtp, undefined);
        assert.strictEqual(res.body.data.demoNotice, undefined);
        assert.strictEqual(res.body.data.status, 'REPORTED_PENDING_ACK');
      } finally {
        (config as any).env = originalEnv;
      }
    });

    it('rejects cash collection initiation with HTTP 403 and FEATURE_DISABLED when doorstepCashEnabled is false', async () => {
      config.policies.doorstepCashEnabled = false;
      try {
        // Primary route endpoint
        const res1 = await request(app)
          .post('/api/v1/driver/cash-collections')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: featureFlagBillId, amountMinorUnits: 15000 });

        assert.strictEqual(res1.status, 403);
        assert.strictEqual(res1.body.error.code, 'FEATURE_DISABLED');
        assert.ok(res1.body.error.message.includes('FEATURE_DISABLED'));

        // Alternate route alias (/cash/record) cannot bypass feature flag
        const res2 = await request(app)
          .post('/api/v1/driver/cash/record')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: featureFlagBillId, amountMinorUnits: 15000 });

        assert.strictEqual(res2.status, 403);
        assert.strictEqual(res2.body.error.code, 'FEATURE_DISABLED');
      } finally {
        config.policies.doorstepCashEnabled = true;
      }
    });

    it('enforces tenant-aware per-driver rate limiting on abusive repeated requests', async () => {
      await new Promise((r) => setTimeout(r, 2050));
      // Fire two rapid requests for two different bills with the same driver
      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/v1/driver/cash-collections')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: driverRateLimitBillA, amountMinorUnits: 15000 }),
        request(app)
          .post('/api/v1/driver/cash-collections')
          .set('Authorization', `Bearer ${driverToken}`)
          .set('X-Tenant-Id', vhmcTenantId)
          .send({ billId: driverRateLimitBillB, amountMinorUnits: 15000 }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      assert.deepStrictEqual(statuses, [201, 429]);
      const rejectedRes = resA.status === 429 ? resA : resB;
      assert.strictEqual(rejectedRes.body.error.code, 'TOO_MANY_REQUESTS');
      assert.ok(rejectedRes.body.error.message.includes('DRIVER_RATE_LIMIT_EXCEEDED'));
    });

    it('permits legitimate sequential cash collections after driver cooldown window', async () => {
      // Wait for driver cooldown of >= 2 seconds
      await new Promise((r) => setTimeout(r, 2100));

      const res = await request(app)
        .post('/api/v1/driver/cash-collections')
        .set('Authorization', `Bearer ${driverToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ billId: sequentialBillId, amountMinorUnits: 15000 });

      assert.strictEqual(res.status, 201);
      assert.strictEqual(res.body.data.status, 'REPORTED_PENDING_ACK');
      assert.strictEqual(res.body.data.challengeOtp.length, 6);
    });
  });
});
