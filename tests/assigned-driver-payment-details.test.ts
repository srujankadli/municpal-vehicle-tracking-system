import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import crypto from 'crypto';
import { app } from '../src/app';
import { config } from '../src/config';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { PaymentService } from '../src/services/payment.service';
import { BillingService } from '../src/services/billing.service';
import { MockPaymentGatewayAdapter } from '../src/services/payment-gateway.adapter';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Assigned Driver in Monthly Payment Details & Citizen Privacy Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcCitizenToken: string;
  let vhmcCitizenUserId: string;
  let onpCitizenToken: string;
  let onpCitizenUserId: string;
  let driverToken: string;
  let adminToken: string;
  let vhmcBillId: string;
  let vhmcPaymentTxId: string;
  let vhmcReceiptNumber: string;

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
      const { rows: cit1Rows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenUserId = cit1Rows[0].id;
      vhmcCitizenToken = AuthService.generateToken({ userId: cit1Rows[0].id, mobileNumber: cit1Rows[0].mobile_number });

      const { rows: cit2Rows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543214'");
      onpCitizenUserId = cit2Rows[0].id;
      onpCitizenToken = AuthService.generateToken({ userId: cit2Rows[0].id, mobileNumber: cit2Rows[0].mobile_number });

      const { rows: dRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      driverToken = AuthService.generateToken({ userId: dRows[0].id, mobileNumber: dRows[0].mobile_number });

      const { rows: aRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      adminToken = AuthService.generateToken({ userId: aRows[0].id, mobileNumber: aRows[0].mobile_number });

      // 3. Resolve seeded bill and payment transaction for Sunita Patel in Verdant Hills
      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: bRows } = await txClient.query(
          "SELECT id, bill_number FROM bills WHERE tenant_id = $1 AND citizen_user_id = $2 LIMIT 1",
          [vhmcTenantId, vhmcCitizenUserId]
        );
        assert.ok(bRows.length > 0, 'Seeded bill for Verdant Hills citizen must exist');
        vhmcBillId = bRows[0].id;

        const { rows: pRows } = await txClient.query(
          "SELECT id, receipt_number FROM payment_transactions WHERE tenant_id = $1 AND citizen_user_id = $2 LIMIT 1",
          [vhmcTenantId, vhmcCitizenUserId]
        );
        assert.ok(pRows.length > 0, 'Seeded payment transaction for Verdant Hills citizen must exist');
        vhmcPaymentTxId = pRows[0].id;
        vhmcReceiptNumber = pRows[0].receipt_number;
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // ============================================================================
  // 1. Citizen Bills & Assigned Driver Details
  // ============================================================================
  describe('1. Citizen Bill Details & Assigned Driver Verification', () => {
    it('returns assigned driver display name, route, vehicle, and collection period on citizen bills', async () => {
      const res = await request(app)
        .get('/api/v1/payments/bills')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data.bills));
      assert.ok(res.body.data.bills.length > 0);

      const bill = res.body.data.bills.find((b: any) => b.id === vhmcBillId);
      assert.ok(bill, 'Target bill must be returned in citizen bills');

      // 1. Assigned Driver Display Name (from users.full_name)
      assert.ok(bill.assigned_driver_name?.includes('Ramesh Kumar'));
      assert.ok(bill.assignedDriverName?.includes('Ramesh Kumar'));

      // 2. Collection Route (from localities.locality_name)
      assert.ok(bill.assigned_route_name?.includes('Kasturi Nagar') || bill.assigned_route_name === 'Pine Grove (Fictional)');

      // 3. Assigned Vehicle Identifier (from vehicles.vehicle_label / registration_number)
      assert.ok(
        bill.assigned_vehicle_identifier?.includes('Tipper Truck #01') ||
        bill.assigned_vehicle_identifier?.includes('MH-12-VH-2026-01')
      );

      // 4. Relevant collection date / billing period
      assert.ok(bill.collection_date || bill.billing_period);

      // 5. Privacy: Driver private contact details must NEVER be exposed
      assert.equal(bill.driver_phone, undefined);
      assert.equal(bill.driver_mobile_number, undefined);
      assert.equal(bill.password_hash, undefined);
      assert.equal(bill.token_hash, undefined);
    });

    it('returns fallback null when no driver assignment exists (Oceanfront Nagar Panchayat)', async () => {
      const res = await request(app)
        .get('/api/v1/payments/bills')
        .set('Authorization', `Bearer ${onpCitizenToken}`);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data.bills));
      assert.ok(res.body.data.bills.length > 0);

      const onpBill = res.body.data.bills[0];
      // In Oceanfront demo dataset, shift driver_user_id is explicitly NULL
      assert.equal(onpBill.assigned_driver_name, null);
      assert.equal(onpBill.assignedDriverName, null);

      // Route name is still available from property locality
      assert.ok(
        onpBill.assigned_route_name === 'Seaside Promenade (Fictional)' ||
        onpBill.assigned_route_name?.includes('Ramamurthy Nagar')
      );
    });
  });

  // ============================================================================
  // 2. Citizen Payment Transaction History & Receipts
  // ============================================================================
  describe('2. Payment Transaction History & Receipt Collection Details', () => {
    it('returns assigned driver and collection logistics in citizen payment transaction history', async () => {
      const res = await request(app)
        .get('/api/v1/payments/history')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data.payments));
      assert.ok(res.body.data.payments.length > 0);

      const payment = res.body.data.payments.find((p: any) => p.id === vhmcPaymentTxId);
      assert.ok(payment, 'Target payment transaction must exist in history');

      assert.ok(payment.assigned_driver_name?.includes('Ramesh Kumar'));
      assert.ok(payment.assignedDriverName?.includes('Ramesh Kumar'));
      assert.ok(payment.assigned_route_name?.includes('Kasturi Nagar') || payment.assigned_route_name === 'Pine Grove (Fictional)');
      assert.ok(
        payment.assigned_vehicle_identifier?.includes('Tipper Truck #01') ||
        payment.assigned_vehicle_identifier?.includes('MH-12-VH-2026-01')
      );
    });

    it('returns assigned driver and collection logistics on specific payment transaction lookup', async () => {
      const res = await request(app)
        .get(`/api/v1/payments/${vhmcPaymentTxId}`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`);

      assert.equal(res.status, 200);
      const payment = res.body.data.payment;
      assert.equal(payment.id, vhmcPaymentTxId);
      assert.ok(payment.assigned_driver_name?.includes('Ramesh Kumar'));
      assert.ok(payment.assignedDriverName?.includes('Ramesh Kumar'));
      assert.ok(payment.assigned_route_name?.includes('Kasturi Nagar') || payment.assigned_route_name === 'Pine Grove (Fictional)');
      assert.ok(payment.assigned_vehicle_identifier);
    });

    it('returns enriched payment transaction with driver details on createPaymentOrder', async () => {
      const res = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${vhmcCitizenToken}`)
        .send({
          billId: vhmcBillId,
          paymentMethod: 'ONLINE_GATEWAY',
          amountMinorUnits: 5000,
          idempotencyKey: `test_create_order_${Date.now()}`,
        });

      assert.equal(res.status, 201);
      const payment = res.body.data.payment;
      assert.ok(payment);
      assert.ok(payment.assigned_driver_name?.includes('Ramesh Kumar'));
      assert.ok(payment.assignedDriverName?.includes('Ramesh Kumar'));
      assert.ok(payment.assigned_route_name?.includes('Kasturi Nagar') || payment.assigned_route_name === 'Pine Grove (Fictional)');
      assert.ok(payment.assigned_vehicle_identifier);
    });

    it('includes assigned driver and route in official municipal receipt once payment settles', async () => {
      // Settle the payment via webhook
      const adapter = new MockPaymentGatewayAdapter();
      const secret = config.payments.mockWebhookSecret;
      const capturePayload = JSON.stringify({
        event: 'payment.captured',
        id: `evt_test_driver_rec_${Date.now()}`,
        timestamp: new Date().toISOString(),
        payload: {
          payment: {
            entity: {
              id: 'pay_mock_driver_test_001',
              order_id: 'order_mock_seed_vhmc_001',
              amount: 15000,
              currency: 'INR',
              status: 'captured',
              method: 'upi_mock',
            },
          },
        },
      });
      const sig = adapter.generateWebhookSignature(capturePayload, secret);

      const hookRes = await request(app)
        .post('/api/v1/webhooks/payments/mock_gateway')
        .set('x-mock-signature', sig)
        .set('Content-Type', 'application/json')
        .send(capturePayload);

      assert.equal(hookRes.status, 200);

      // Now query the verified receipt
      const recRes = await request(app)
        .get(`/api/v1/billing/receipts/${vhmcReceiptNumber}`)
        .set('Authorization', `Bearer ${vhmcCitizenToken}`);

      assert.equal(recRes.status, 200);
      assert.equal(recRes.body.status, 'SUCCESS');
      const receipt = recRes.body.data;
      assert.equal(receipt.receiptNumber, vhmcReceiptNumber);
      assert.equal(receipt.isIssued, true);
      assert.ok(receipt.assignedDriverName?.includes('Ramesh Kumar'));
      assert.ok(receipt.assignedRouteName?.includes('Kasturi Nagar') || receipt.assignedRouteName === 'Pine Grove (Fictional)');
      assert.ok(receipt.assignedVehicleIdentifier);
    });
  });

  // ============================================================================
  // 3. Object-Level Authorization & Privacy Controls
  // ============================================================================
  describe('3. Object-Level Authorization & Privacy Controls', () => {
    it('prohibits a citizen from viewing another citizen payment transaction', async () => {
      // Oceanfront citizen attempting to access Verdant Hills citizen payment
      const res = await request(app)
        .get(`/api/v1/payments/${vhmcPaymentTxId}`)
        .set('Authorization', `Bearer ${onpCitizenToken}`);

      // Rejected because citizen does not own the payment transaction (or payment not found in citizen tenant)
      assert.ok(res.status === 403 || res.status === 404);
    });

    it('prohibits cross-tenant tenant context spoofing', async () => {
      // Oceanfront citizen requesting Verdant Hills bills by sending x-tenant-id
      const res = await request(app)
        .get('/api/v1/payments/bills')
        .set('Authorization', `Bearer ${onpCitizenToken}`)
        .set('x-tenant-id', vhmcTenantId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_TENANT_ACCESS');
    });

    it('prohibits drivers from accessing citizen bills or financial endpoints', async () => {
      // Driver role attempting to list citizen bills via payments API
      const payRes = await request(app)
        .get('/api/v1/payments/bills')
        .set('Authorization', `Bearer ${driverToken}`);

      assert.equal(payRes.status, 403);
      assert.equal(payRes.body.error.code, 'AUTH_CITIZEN_ONLY_ENDPOINT');

      // Driver role attempting to list billing records via billing API
      const billRes = await request(app)
        .get('/api/v1/billing/bills')
        .set('Authorization', `Bearer ${driverToken}`);

      assert.equal(billRes.status, 403);
      assert.equal(billRes.body.error.code, 'AUTH_FINANCIAL_ACCESS_FORBIDDEN');

      // Driver role attempting to access receipt
      const recRes = await request(app)
        .get(`/api/v1/billing/receipts/${vhmcReceiptNumber}`)
        .set('Authorization', `Bearer ${driverToken}`);

      assert.equal(recRes.status, 403);
      assert.equal(recRes.body.error.code, 'AUTH_FINANCIAL_ACCESS_FORBIDDEN');
    });

    it('allows municipal authorities to view bills with driver assignments', async () => {
      const res = await request(app)
        .get('/api/v1/billing/bills')
        .set('Authorization', `Bearer ${adminToken}`);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      const bill = res.body.data.find((b: any) => b.id === vhmcBillId);
      assert.ok(bill);
      assert.ok(bill.assignedDriverName?.includes('Ramesh Kumar'));
      assert.ok(bill.assignedRouteName?.includes('Kasturi Nagar') || bill.assignedRouteName === 'Pine Grove (Fictional)');
    });
  });
});
