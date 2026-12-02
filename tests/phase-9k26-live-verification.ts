import assert from 'assert';

const BACKEND_BASE = 'http://localhost:3000';
const FRONTEND_BASE = 'http://localhost:5173';

async function runPhase9K26LiveVerification() {
  console.log('========================================================================');
  console.log('STARTING PHASE 9K.26 COMPREHENSIVE LIVE END-TO-END VERIFICATION');
  console.log(`Backend Target:  ${BACKEND_BASE}`);
  console.log(`Frontend Target: ${FRONTEND_BASE}`);
  console.log('========================================================================\n');

  let passed = 0;
  let total = 0;

  async function test(name: string, fn: () => Promise<void>) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`  ✔ [PASS] ${name}`);
    } catch (err: any) {
      console.error(`  ✖ [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  // 1. Health & Database Readiness
  await test('1.1 Health endpoint exposes UP status and non-negotiable policy flags', async () => {
    const res = await fetch(`${BACKEND_BASE}/health`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'UP');
    assert.strictEqual(body.policies.taxPolicyConfirmed, false, 'Tax policy must be unconfirmed');
    assert.strictEqual(body.policies.accountingPolicyConfirmed, false, 'Accounting policy must be unconfirmed');
    assert.strictEqual(body.policies.doorstepCashEnabled, false, 'Doorstep cash must be disabled');
  });

  await test('1.2 Database readiness endpoint /ready returns READY and CONNECTED', async () => {
    const res = await fetch(`${BACKEND_BASE}/ready`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'READY');
    assert.strictEqual(body.database, 'CONNECTED');
  });

  // 2. Frontend Delivery
  await test('2.1 Frontend delivers single-page React app with title and root mount', async () => {
    const res = await fetch(FRONTEND_BASE);
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('id="root"'), 'Must contain root container');
    assert.ok(html.includes('Smart Municipal Waste Management'), 'Must contain application title');
  });

  // 3. Municipality Discovery & Tenant Resolution
  let vhmcTenantId = '';
  let onpTenantId = '';
  await test('3.1 Municipal discovery returns operational tenants', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/municipalities`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.count, 2);
    const vhmc = body.data.find((m: any) => m.slug === 'verdant-hills');
    const onp = body.data.find((m: any) => m.slug.startsWith('oceanfront'));
    assert.ok(vhmc, 'Verdant Hills municipality must exist');
    assert.ok(onp, 'Oceanfront municipality must exist');
    vhmcTenantId = vhmc.tenantId;
    onpTenantId = onp.tenantId;
  });

  // 4. Multi-Role Authentication
  let citizenToken = '';
  let citizenUserId = '';
  await test('4.1 Citizen login authenticates Sunita Patel', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mobileNumber: '+919876543213',
        password: 'DemoPass@2026!',
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    citizenToken = body.token;
    citizenUserId = body.user.id;
    assert.strictEqual(body.memberships[0].roleName, 'CITIZEN');
  });

  let driverToken = '';
  let driverUserId = '';
  await test('4.2 Driver login authenticates Ramesh Kumar', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mobileNumber: '+919876543212',
        password: 'DemoPass@2026!',
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    driverToken = body.token;
    driverUserId = body.user.id;
    assert.strictEqual(body.memberships[0].roleName, 'COLLECTION_STAFF');
  });

  let supervisorToken = '';
  let supervisorUserId = '';
  await test('4.3 Field Supervisor login authenticates Vikram Singh', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mobileNumber: '+919876543211',
        password: 'DemoPass@2026!',
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    supervisorToken = body.token;
    supervisorUserId = body.user.id;
    assert.strictEqual(body.memberships[0].roleName, 'FIELD_SUPERVISOR');
  });

  let adminToken = '';
  await test('4.4 Municipal Admin login authenticates Aarav Sharma', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mobileNumber: '+919876543210',
        password: 'DemoPass@2026!',
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    adminToken = body.token;
    assert.strictEqual(body.memberships[0].roleName, 'MUNICIPAL_ADMIN');
  });

  // 5. Citizen Properties & Bills
  let citizenPropertyId = '';
  let citizenLocalityId = '';
  let citizenBillId = '';
  let billAmountPaise = 0;
  await test('5.1 Citizen views registered properties', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/properties`, {
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.ok(body.data.length >= 1);
    citizenPropertyId = body.data[0].id;
    citizenLocalityId = body.data[0].locality_id;
  });

  await test('5.2 Citizen views outstanding bills', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/payments/bills`, {
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.ok(body.data.bills.length >= 1);
    let unpaid = body.data.bills.find((b: any) => b.status === 'UNPAID');
    if (!unpaid) {
      const futureMonth = String((Date.now() % 12) + 1).padStart(2, '0');
      const genRes = await fetch(`${BACKEND_BASE}/api/v1/billing/generate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'X-Tenant-Id': vhmcTenantId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          propertyId: citizenPropertyId,
          billingPeriod: `2027-${futureMonth}`,
          dueDate: `2027-${futureMonth}-28`,
          customAmountMinorUnits: 25000,
        }),
      });
      const genBody = await genRes.json();
      unpaid = genBody.data;
    }
    citizenBillId = unpaid.id;
    billAmountPaise = parseInt(unpaid.amount_due_minor_units, 10);
  });

  // 6. Citizen Complaint Lifecycle
  let complaintId = '';
  await test('6.1 Citizen submits a service complaint', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/complaints`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localityId: citizenLocalityId,
        propertyId: citizenPropertyId,
        category: 'MISSED_PICKUP',
        description: 'Morning waste collection was missed for Pine Grove residence.',
      }),
    });
    const body = await res.json();
    assert.strictEqual(res.status, 201);
    assert.strictEqual(body.status, 'SUCCESS');
    assert.strictEqual(body.data.status, 'SUBMITTED');
    complaintId = body.data.id;
  });

  await test('6.2 Citizen views complaint in my-complaints history', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/complaints/my`, {
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    const found = body.data.complaints.find((c: any) => c.id === complaintId);
    assert.ok(found, 'Submitted complaint must be in citizen list');
  });

  await test('6.3 Admin triages and assigns complaint to supervisor', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/complaints/${complaintId}/assign`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supervisorId: supervisorUserId,
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.strictEqual(body.data.assignedSupervisorId, supervisorUserId);
  });

  // 7. Waste Collection Schedules & Citizen Timetable
  await test('7.1 Citizen queries waste collection timetable for their locality', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/schedules/timetable?localityId=${citizenLocalityId}`, {
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.ok(Array.isArray(body.data), 'Timetable must be an array');
  });

  await test('7.2 Municipal Admin manages and lists all collection schedules', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/schedules`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.ok(Array.isArray(body.data.schedules), 'Schedules must be an array');
  });

  // 8. Driver Collection Stop Logging & Supervisor Review
  let recordedStopId = '';
  await test('8.1 Driver lists assigned collection stops', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch(`${BACKEND_BASE}/api/v1/driver-stops?serviceDate=${today}`, {
      headers: {
        Authorization: `Bearer ${driverToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.ok(Array.isArray(body.data), 'Stops must be an array');
  });

  await test('8.2 Driver records a collection stop outcome (COLLECTED)', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch(`${BACKEND_BASE}/api/v1/driver-stops`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${driverToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        propertyId: citizenPropertyId,
        serviceDate: today,
        collectionOutcome: 'COLLECTED',
        notes: 'Segregated wet and dry waste collected successfully.',
      }),
    });
    const body = await res.json();
    if (res.status === 201) {
      assert.strictEqual(body.status, 'SUCCESS');
      assert.strictEqual(body.data.collectionOutcome, 'COLLECTED');
      recordedStopId = body.data.id;
    } else if (res.status === 409) {
      assert.strictEqual(body.error.code, 'STOP_ALREADY_RECORDED');
      const reviewRes = await fetch(`${BACKEND_BASE}/api/v1/driver-stops/supervisor/review?serviceDate=${today}`, {
        headers: {
          Authorization: `Bearer ${supervisorToken}`,
          'X-Tenant-Id': vhmcTenantId,
        },
      });
      const reviewBody = await reviewRes.json();
      const existing = reviewBody.data.stops.find((s: any) => s.propertyId === citizenPropertyId);
      assert.ok(existing, 'Existing stop record must be found in supervisor review');
      recordedStopId = existing.id;
    } else {
      assert.fail(`Unexpected status ${res.status}: ${JSON.stringify(body)}`);
    }
  });

  await test('8.3 Supervisor reviews recorded stop log and records audit review', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/driver-stops/supervisor/review/${recordedStopId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${supervisorToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supervisorNotes: 'Verified stop completion via field inspection.',
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.strictEqual(body.data.supervisorNotes, 'Verified stop completion via field inspection.');
  });

  // 9. Mock Payment Sandbox Simulator
  let sandboxOrderId = '';
  let sandboxPaymentId = '';
  let sandboxReceiptNumber = '';
  await test('9.1 Citizen creates payment order for mock sandbox testing', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/payments/create-order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        billId: citizenBillId,
        propertyId: citizenPropertyId,
        paymentMethod: 'ONLINE_GATEWAY',
        amountMinorUnits: billAmountPaise,
        currency: 'INR',
        idempotencyKey: `live_sandbox_${Date.now()}`,
      }),
    });
    const body = await res.json();
    if (res.status !== 201) console.error('9.1 error:', body);
    assert.strictEqual(res.status, 201);
    assert.strictEqual(body.status, 'SUCCESS');
    sandboxOrderId = body.data.order.gatewayOrderId;
    sandboxPaymentId = body.data.payment.id;
    sandboxReceiptNumber = body.data.payment.receipt_number;
    assert.ok(sandboxOrderId, 'Must provide gatewayOrderId');
  });

  await test('9.2 Mock Sandbox simulates successful payment transition (SUCCESS)', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/payments/sandbox/simulate-outcome`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        paymentTransactionId: sandboxPaymentId,
        outcome: 'SUCCESS',
      }),
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.strictEqual(body.data.simulationOutcome, 'SUCCESS');
    assert.strictEqual(body.data.paymentTransaction.status, 'SUCCESSFUL');
    assert.strictEqual(body.data.isSimulated, true);
  });

  await test('9.3 Citizen views payment receipt for settled transaction via getPayment', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/payments/${sandboxPaymentId}`, {
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, 'SUCCESS');
    assert.strictEqual(body.data.payment.receipt_number, sandboxReceiptNumber);
    assert.strictEqual(body.data.payment.status, 'SUCCESSFUL');
  });

  // 10. Role Boundary Isolation & Cross-Tenant Rejection
  await test('10.1 Driver is blocked from staff schedule registers (HTTP 403)', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/schedules`, {
      headers: {
        Authorization: `Bearer ${driverToken}`,
        'X-Tenant-Id': vhmcTenantId,
      },
    });
    assert.strictEqual(res.status, 403);
    const body = await res.json();
    assert.strictEqual(body.error.code, 'FORBIDDEN_STAFF_ONLY');
  });

  await test('10.2 Citizen is blocked from driver stops submission endpoint (HTTP 403)', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/driver-stops`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': vhmcTenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        propertyId: citizenPropertyId,
        serviceDate: '2026-10-21',
        collectionOutcome: 'COLLECTED',
      }),
    });
    assert.strictEqual(res.status, 403);
  });

  await test('10.3 Cross-tenant header forgery is rejected with HTTP 403', async () => {
    const res = await fetch(`${BACKEND_BASE}/api/v1/complaints/my`, {
      headers: {
        Authorization: `Bearer ${citizenToken}`,
        'X-Tenant-Id': onpTenantId, // Sunita has no membership in Oceanfront
      },
    });
    assert.strictEqual(res.status, 403);
  });

  console.log('\n========================================================================');
  console.log(`PHASE 9K.26 ALL LIVE VERIFICATION CHECKS PASSED (${passed}/${total})`);
  console.log('========================================================================\n');
}

runPhase9K26LiveVerification().catch((err) => {
  console.error('\nFATAL LIVE VERIFICATION FAILURE:', err);
  process.exit(1);
});
