import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../src/app';
import { config } from '../src/config';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { AccountingService } from '../src/services/accounting.service';
import { BillingService } from '../src/services/billing.service';
import { ReconciliationService } from '../src/services/reconciliation.service';
import { PaymentService } from '../src/services/payment.service';
import { MockPaymentGatewayAdapter } from '../src/services/payment-gateway.adapter';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9A: Ledger Hardening, Monthly Citizen Billing & Reconciliation Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let adminToken: string;
  let supervisorToken: string;
  let driverToken: string;
  let citizenToken: string;
  let onpCitizenToken: string;
  let vhmcPropertyId: string;
  let vhmcCitizenUserId: string;

  before(async () => {
    // Start isolated disposable PostgreSQL cluster on port 5439
    await startPostgresTestServer(5439);

    const client = await runtimePool.connect();
    try {
      // 1. Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      vhmcTenantId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      onpTenantId = t2Rows[0].id;

      // 2. Resolve Users & Generate Tokens
      const { rows: adminRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      adminToken = AuthService.generateToken({ userId: adminRows[0].id, mobileNumber: adminRows[0].mobile_number });

      const { rows: supRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      supervisorToken = AuthService.generateToken({ userId: supRows[0].id, mobileNumber: supRows[0].mobile_number });

      const { rows: driverRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      driverToken = AuthService.generateToken({ userId: driverRows[0].id, mobileNumber: driverRows[0].mobile_number });

      const { rows: citRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenUserId = citRows[0].id;
      citizenToken = AuthService.generateToken({ userId: citRows[0].id, mobileNumber: citRows[0].mobile_number });

      const { rows: onpCitRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543214'");
      onpCitizenToken = AuthService.generateToken({ userId: onpCitRows[0].id, mobileNumber: onpCitRows[0].mobile_number });

      // 3. Resolve Property
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: pRows } = await txClient.query(
          "SELECT id FROM properties WHERE tenant_id = $1 AND property_identifier = 'PROP-VHMC-2026-001'",
          [vhmcTenantId]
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

  // ============================================================================
  // 1. Double-Entry Posting Invariants & Database Triggers
  // ============================================================================
  describe('1. Double-Entry Posting Invariants & Immutability', () => {
    it('accepts balanced journal entry and verifies Trial Balance', async () => {
      const coa = await AccountingService.getChartOfAccounts(vhmcTenantId);
      const arAcct = coa.find((a) => a.account_code === '1040');
      const revAcct = coa.find((a) => a.account_code === '4010');
      assert.ok(arAcct && revAcct);

      const draft = await AccountingService.createJournalDraft(vhmcTenantId, {
        postingDate: '2026-10-01',
        businessEventType: 'MANUAL_TEST_ENTRY',
        businessEventId: `test_ev_${Date.now()}`,
        currency: 'INR',
        description: 'Test balanced journal entry',
        lines: [
          { lineNumber: 1, accountId: arAcct.id, entryType: 'DEBIT', amountMinorUnits: '25000' },
          { lineNumber: 2, accountId: revAcct.id, entryType: 'CREDIT', amountMinorUnits: '25000' },
        ],
      });

      const posted = await AccountingService.postJournalEntry(vhmcTenantId, draft.id);
      assert.equal(posted.status, 'POSTED');
      assert.equal(posted.totalMinorUnits, '25000');

      // Verify trial balance remains balanced
      const tb = await AccountingService.getTrialBalance(vhmcTenantId);
      assert.equal(tb.isBalanced, true);
      assert.equal(tb.differenceMinorUnits, '0');
    });

    it('rejects posting an unbalanced journal entry', async () => {
      const coa = await AccountingService.getChartOfAccounts(vhmcTenantId);
      const arAcct = coa.find((a) => a.account_code === '1040');
      const revAcct = coa.find((a) => a.account_code === '4010');

      const draft = await AccountingService.createJournalDraft(vhmcTenantId, {
        postingDate: '2026-10-01',
        businessEventType: 'MANUAL_UNBALANCED',
        businessEventId: `unbal_${Date.now()}`,
        currency: 'INR',
        description: 'Test unbalanced draft',
        lines: [
          { lineNumber: 1, accountId: arAcct!.id, entryType: 'DEBIT', amountMinorUnits: '25000' },
          { lineNumber: 2, accountId: revAcct!.id, entryType: 'CREDIT', amountMinorUnits: '10000' },
        ],
      });

      await assert.rejects(
        () => AccountingService.postJournalEntry(vhmcTenantId, draft.id),
        /UNBALANCED_JOURNAL/
      );
    });

    it('rejects posting to an inactive account (doorstep cash)', async () => {
      const coa = await AccountingService.getChartOfAccounts(vhmcTenantId);
      const cashAcct = coa.find((a) => a.account_code === '1010'); // Inactive doorstep cash
      const revAcct = coa.find((a) => a.account_code === '4010');
      assert.ok(cashAcct && cashAcct.is_active === false);

      const draft = await AccountingService.createJournalDraft(vhmcTenantId, {
        postingDate: '2026-10-01',
        businessEventType: 'MANUAL_INACTIVE',
        businessEventId: `inactive_${Date.now()}`,
        currency: 'INR',
        description: 'Test inactive account draft',
        lines: [
          { lineNumber: 1, accountId: cashAcct.id, entryType: 'DEBIT', amountMinorUnits: '20000' },
          { lineNumber: 2, accountId: revAcct!.id, entryType: 'CREDIT', amountMinorUnits: '20000' },
        ],
      });

      await assert.rejects(
        () => AccountingService.postJournalEntry(vhmcTenantId, draft.id),
        /INACTIVE_ACCOUNT/
      );
    });

    it('database trigger permanently blocks UPDATE and DELETE on POSTED journal entries', async () => {
      const coa = await AccountingService.getChartOfAccounts(vhmcTenantId);
      const arAcct = coa.find((a) => a.account_code === '1040');
      const revAcct = coa.find((a) => a.account_code === '4010');

      const draft = await AccountingService.createJournalDraft(vhmcTenantId, {
        postingDate: '2026-10-01',
        businessEventType: 'IMMUTABILITY_TEST',
        businessEventId: `immut_${Date.now()}`,
        currency: 'INR',
        description: 'Test immutable posted entry',
        lines: [
          { lineNumber: 1, accountId: arAcct!.id, entryType: 'DEBIT', amountMinorUnits: '10000' },
          { lineNumber: 2, accountId: revAcct!.id, entryType: 'CREDIT', amountMinorUnits: '10000' },
        ],
      });

      const posted = await AccountingService.postJournalEntry(vhmcTenantId, draft.id);

      // Attempt direct SQL DELETE
      await withTenantTransaction(vhmcTenantId, async (client) => {
        await assert.rejects(
          () => client.query('DELETE FROM journal_entries WHERE id = $1', [posted.id]),
          /IMMUTABLE_RECORD/
        );
      });

      // Attempt direct SQL UPDATE on description
      await withTenantTransaction(vhmcTenantId, async (client) => {
        await assert.rejects(
          () => client.query("UPDATE journal_entries SET description = 'Tampered' WHERE id = $1", [posted.id]),
          /IMMUTABLE_RECORD/
        );
      });

      // Attempt direct SQL UPDATE to revert status to DRAFT
      await withTenantTransaction(vhmcTenantId, async (client) => {
        await assert.rejects(
          () => client.query("UPDATE journal_entries SET status = 'DRAFT' WHERE id = $1", [posted.id]),
          /IMMUTABLE_RECORD/
        );
      });
    });

    it('creates compensating reversal leaving original entry strictly POSTED', async () => {
      const coa = await AccountingService.getChartOfAccounts(vhmcTenantId);
      const arAcct = coa.find((a) => a.account_code === '1040');
      const revAcct = coa.find((a) => a.account_code === '4010');

      const draft = await AccountingService.createJournalDraft(vhmcTenantId, {
        postingDate: '2026-10-01',
        businessEventType: 'REVERSAL_TARGET_TEST',
        businessEventId: `rev_target_${Date.now()}`,
        currency: 'INR',
        description: 'Original entry to be reversed',
        lines: [
          { lineNumber: 1, accountId: arAcct!.id, entryType: 'DEBIT', amountMinorUnits: '12000' },
          { lineNumber: 2, accountId: revAcct!.id, entryType: 'CREDIT', amountMinorUnits: '12000' },
        ],
      });

      const posted = await AccountingService.postJournalEntry(vhmcTenantId, draft.id);

      const reversalResult = await AccountingService.createCompensatingReversal(
        vhmcTenantId,
        posted.id,
        undefined,
        'Testing reversal integrity'
      );

      // Original entry strictly remains POSTED
      assert.equal(reversalResult.originalEntry.status, 'POSTED');
      // Reversal entry is posted and linked
      assert.equal(reversalResult.reversalEntry.status, 'POSTED');
      assert.equal(reversalResult.reversalEntry.reversal_of_entry_id, posted.id);

      // Inverted lines verification
      const revLines = reversalResult.reversalEntry.lines;
      assert.equal(revLines.length, 2);
      assert.equal(revLines[0].entry_type, 'CREDIT');
      assert.equal(revLines[1].entry_type, 'DEBIT');

      // Second reversal attempt is blocked
      await assert.rejects(
        () => AccountingService.createCompensatingReversal(vhmcTenantId, posted.id),
        /ALREADY_REVERSED/
      );
    });
  });

  // ============================================================================
  // 2. Monthly Citizen Billing & Duplicate Bill Prevention
  // ============================================================================
  describe('2. Monthly Citizen Billing & Duplicate Bill Prevention', () => {
    it('generates monthly bill and posts balanced general ledger entry', async () => {
      const bill = await BillingService.generateMonthlyBill(
        vhmcTenantId,
        {
          propertyId: vhmcPropertyId,
          billingPeriod: '2026-10',
          customAmountMinorUnits: '15000',
        },
        undefined,
        'MUNICIPAL_ADMIN'
      );

      assert.ok(bill.billNumber.startsWith('BILL-'));
      assert.equal(bill.billingPeriod, '2026-10');
      assert.equal(bill.amountDueMinorUnits, '15000');
      assert.equal(bill.amountPaidMinorUnits, '0');
      assert.equal(bill.status, 'UNPAID');

      // Verify that duplicate bill generation for the same property and period is strictly rejected
      await assert.rejects(
        () =>
          BillingService.generateMonthlyBill(
            vhmcTenantId,
            {
              propertyId: vhmcPropertyId,
              billingPeriod: '2026-10',
            },
            undefined,
            'MUNICIPAL_ADMIN'
          ),
        /DUPLICATE_BILL_PREVENTED/
      );
    });

    it('enforces role restrictions: drivers and citizens cannot generate bills', async () => {
      await assert.rejects(
        () =>
          BillingService.generateMonthlyBill(
            vhmcTenantId,
            { propertyId: vhmcPropertyId, billingPeriod: '2026-11' },
            undefined,
            'COLLECTION_STAFF'
          ),
        /AUTH_FINANCIAL_ACCESS_FORBIDDEN/
      );

      await assert.rejects(
        () =>
          BillingService.generateMonthlyBill(
            vhmcTenantId,
            { propertyId: vhmcPropertyId, billingPeriod: '2026-11' },
            undefined,
            'CITIZEN'
          ),
        /AUTH_FINANCIAL_ACCESS_FORBIDDEN/
      );
    });

    it('driver access to billing API endpoints returns HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/billing/bills')
        .set('Authorization', `Bearer ${driverToken}`);

      assert.equal(res.status, 403);
      assert.equal(res.body.error?.code, 'AUTH_FINANCIAL_ACCESS_FORBIDDEN');
    });

    it('driver access to monthly summary returns HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/billing/monthly-summary?billingPeriod=2026-10')
        .set('Authorization', `Bearer ${driverToken}`);

      assert.equal(res.status, 403);
    });

    it('citizen can only view their own authorized property bills', async () => {
      const res = await request(app)
        .get('/api/v1/billing/bills')
        .set('Authorization', `Bearer ${citizenToken}`);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      // All returned bills must belong to Sunita Patel
      for (const b of res.body.data) {
        assert.equal(b.citizenUserId, vhmcCitizenUserId);
      }
    });

    it('cross-tenant citizen cannot see bills from another municipality', async () => {
      // 1) Querying own tenant: Oceanfront citizen only sees Oceanfront bills, never Verdant Hills
      const res = await request(app)
        .get('/api/v1/billing/bills')
        .set('Authorization', `Bearer ${onpCitizenToken}`);

      assert.equal(res.status, 200);
      assert.ok(res.body.count > 0);
      for (const b of res.body.data) {
        assert.equal(b.tenantId, onpTenantId);
        assert.notEqual(b.tenantId, vhmcTenantId);
      }

      // 2) Cross-tenant spoofing attempt: ONP citizen requesting Verdant Hills tenant explicitly must be rejected
      const spoofRes = await request(app)
        .get('/api/v1/billing/bills')
        .set('Authorization', `Bearer ${onpCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(spoofRes.status, 403);
    });
  });

  // ============================================================================
  // 3. Payment-to-Ledger Consistency & Webhook Hardening
  // ============================================================================
  describe('3. Payment Settlement, Webhook Idempotency & Reconciliation', () => {
    let billId: string;
    let paymentOrderId: string;
    let receiptNumber: string;
    let gatewayOrderId: string;

    before(async () => {
      // Find the generated bill
      const bills = await BillingService.listMonthlyBills(vhmcTenantId, '', 'MUNICIPAL_ADMIN', {
        billingPeriod: '2026-10',
      });
      assert.ok(bills.length > 0);
      billId = bills[0].id;

      // Create a payment order as citizen
      const orderRes = await PaymentService.createPaymentOrder(vhmcCitizenUserId, vhmcTenantId, {
        billId,
        paymentMethod: 'ONLINE_GATEWAY',
        amountMinorUnits: '15000',
        currency: 'INR',
      });

      paymentOrderId = orderRes.paymentTransaction.id;
      receiptNumber = orderRes.paymentTransaction.receipt_number;
      gatewayOrderId = orderRes.gatewayOrder.gatewayOrderId;
    });

    it('pending payment order does NOT settle revenue or update bill to PAID', async () => {
      const res = await request(app)
        .get(`/api/v1/payments/${paymentOrderId}`)
        .set('Authorization', `Bearer ${citizenToken}`);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.payment.status, 'PENDING');

      // Receipt is marked unconfirmed before capture
      const receipt = await BillingService.getReceipt(vhmcTenantId, receiptNumber, vhmcCitizenUserId, 'CITIZEN');
      assert.equal(receipt.isIssued, false);
      assert.ok(receipt.statusNotice.includes('PAYMENT UNCONFIRMED'));
    });

    it('webhook with invalid signature is rejected with HTTP 401', async () => {
      const payload = JSON.stringify({
        event: 'payment.captured',
        id: `evt_bad_sig_${Date.now()}`,
        payload: {
          payment: { entity: { id: `pay_${Date.now()}`, order_id: gatewayOrderId, amount: 15000 } },
        },
      });

      const res = await request(app)
        .post('/api/v1/webhooks/payments/mock_gateway')
        .set('x-signature', 'invalidsignature')
        .send(payload);

      assert.equal(res.status, 401);
      assert.equal(res.body.error?.code, 'INVALID_WEBHOOK_SIGNATURE');
    });

    it('webhook with currency mismatch is quarantined as ANOMALY_PENDING_REVIEW', async () => {
      const payload = JSON.stringify({
        event: 'payment.captured',
        id: `evt_curr_mismatch_${Date.now()}`,
        payload: {
          payment: {
            entity: {
              id: `pay_curr_${Date.now()}`,
              order_id: gatewayOrderId,
              amount: 15000,
              currency: 'USD', // Mismatch against INR
            },
          },
        },
      });

      const signature = crypto
        .createHmac('sha256', config.payments.mockWebhookSecret)
        .update(payload, 'utf8')
        .digest('hex');

      const res = await request(app)
        .post('/api/v1/webhooks/payments/mock_gateway')
        .set('x-signature', signature)
        .set('Content-Type', 'application/json')
        .send(payload);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.processingStatus, 'ANOMALY_PENDING_REVIEW');
    });

    it('authentic payment capture settles bill, posts to general ledger, and issues receipt', async () => {
      const payload = JSON.stringify({
        event: 'payment.captured',
        id: `evt_valid_capture_${Date.now()}`,
        payload: {
          payment: {
            entity: {
              id: `pay_captured_${Date.now()}`,
              order_id: gatewayOrderId,
              amount: 15000,
              currency: 'INR',
            },
          },
        },
      });

      const signature = crypto
        .createHmac('sha256', config.payments.mockWebhookSecret)
        .update(payload, 'utf8')
        .digest('hex');

      const res = await request(app)
        .post('/api/v1/webhooks/payments/mock_gateway')
        .set('x-signature', signature)
        .set('Content-Type', 'application/json')
        .send(payload);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.processingStatus, 'PROCESSED');
      assert.equal(res.body.data.paymentStatus, 'SUCCESSFUL');

      // Verify bill updated to PAID
      const bills = await BillingService.listMonthlyBills(vhmcTenantId, '', 'MUNICIPAL_ADMIN', {
        billingPeriod: '2026-10',
      });
      const updatedBill = bills.find((b) => b.id === billId);
      assert.equal(updatedBill?.status, 'PAID');
      assert.equal(updatedBill?.amountPaidMinorUnits, '15000');

      // Verify receipt is officially issued
      const receipt = await BillingService.getReceipt(vhmcTenantId, receiptNumber, vhmcCitizenUserId, 'CITIZEN');
      assert.equal(receipt.isIssued, true);
      assert.equal(receipt.status, 'CONFIRMED');

      // Verify duplicate webhook delivery is safely ignored
      const dupRes = await request(app)
        .post('/api/v1/webhooks/payments/mock_gateway')
        .set('x-signature', signature)
        .set('Content-Type', 'application/json')
        .send(payload);

      assert.equal(dupRes.status, 200);
      assert.equal(dupRes.body.data.processingStatus, 'DUPLICATE_IGNORED');
    });

    it('multi-way reconciliation reports matched state and audits anomalies', async () => {
      const summary = await ReconciliationService.reconcileTenant(vhmcTenantId, undefined, 'MUNICIPAL_ADMIN');

      assert.equal(summary.ledgerBalanced, true);
      assert.equal(summary.trialBalanceImbalanceMinorUnits, '0');
      assert.ok(summary.totalBillsAudited >= 1);
      assert.ok(summary.matchedBillsCount >= 1);
      assert.ok(summary.totalPaymentsAudited >= 1);
      // Quarantined currency anomaly should be reported for human review
      assert.ok(summary.quarantinedAnomaliesCount >= 1);
      assert.ok(summary.quarantinedAnomalies.some((a) => a.errorDetails?.includes('Currency mismatch')));
    });

    it('reconciliation endpoint restricted to authorities: citizen and driver receives HTTP 403', async () => {
      const citRes = await request(app)
        .get('/api/v1/accounting/reconciliation')
        .set('Authorization', `Bearer ${citizenToken}`);
      assert.equal(citRes.status, 403);

      const driverRes = await request(app)
        .get('/api/v1/accounting/reconciliation')
        .set('Authorization', `Bearer ${driverToken}`);
      assert.equal(driverRes.status, 403);

      const adminRes = await request(app)
        .get('/api/v1/accounting/reconciliation')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(adminRes.status, 200);
      assert.equal(adminRes.body.status, 'SUCCESS');
    });

    it('financial audit logs record complete append-only trail', async () => {
      const logs = await AccountingService.getFinancialAuditLogs(vhmcTenantId, 20);
      assert.ok(logs.length > 0);
      // Verify expected actions exist in the audit log
      const actions = logs.map((l) => l.action);
      assert.ok(actions.includes('BILL_GENERATED'));
      assert.ok(actions.includes('PAYMENT_SETTLED'));
      assert.ok(actions.includes('RECONCILIATION_RUN'));
    });
  });
});
