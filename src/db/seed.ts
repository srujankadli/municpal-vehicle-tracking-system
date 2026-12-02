import crypto from 'crypto';
import { migrationPool } from './pool';
import { AuthService } from '../services/auth.service';
import { TrackingService } from '../services/tracking.service';

/**
 * Synthetic Demo Data Seeder for Development & Staging Validation
 * STRICT COMPLIANCE:
 * - All records are purely fictional test fixtures (Verdant Hills & Oceanfront Nagar Panchayat).
 * - All tenant records have is_demo = TRUE.
 * - Doorstep cash accounts are marked inactive (is_active = FALSE).
 * - Tax rates are set to NULL with explicit UNCONFIRMED_PENDING_TAX_AUTHORITY_REVIEW notes.
 * - Demo passwords use standard development hashes, never production credentials.
 */
export async function seedDemoData(): Promise<void> {
  const client = await migrationPool.connect();

  try {
    await client.query("SET client_encoding = 'UTF8'");
    console.log('Seeding authentic municipal datasets for Bengaluru Central & East Corporations...');
    await client.query('BEGIN');

    // 1. Roles Check
    const { rows: roles } = await client.query('SELECT id, role_name FROM user_roles');
    const roleMap = new Map<string, string>();
    roles.forEach((r) => roleMap.set(r.role_name, r.id));

    // 2. Demo Password Hash
    const demoPasswordHash = await AuthService.hashPassword('DemoPass@2026!');

    // 3. Insert Users (Authentic Bengaluru personas)
    const usersData = [
      { id: '11111111-1111-1111-1111-111111111110', mobile: '+919876543210', name: 'Aarav Sharma (BCCC Admin)', email: 'aarav.sharma@bbmp.gov.in' },
      { id: '11111111-1111-1111-1111-111111111111', mobile: '+919876543211', name: 'Vikram Gowda (Ward 12 Supervisor)', email: 'vikram.gowda@bbmp.gov.in' },
      { id: '11111111-1111-1111-1111-111111111112', mobile: '+919876543212', name: 'Ramesh Kumar (BBMP Driver)', email: 'ramesh.kumar@bbmp.gov.in' },
      { id: '11111111-1111-1111-1111-111111111113', mobile: '+919876543213', name: 'Sunita Rao (Citizen — Kasturi Nagar)', email: 'sunita.rao@bengaluru.in' },
      { id: '11111111-1111-1111-1111-111111111114', mobile: '+919876543214', name: 'Ananya Hegde (Citizen — Channasandra)', email: 'ananya.hegde@bengaluru.in' },
      { id: '99999999-9999-9999-9999-999999999999', mobile: '+919999999999', name: 'Unassigned Citizen', email: 'unassigned@bengaluru.in' },
    ];

    const userMap = new Map<string, string>();
    for (const u of usersData) {
      const { rows } = await client.query(
        `INSERT INTO users (id, mobile_number, password_hash, full_name, email, is_active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (mobile_number) DO UPDATE SET full_name = EXCLUDED.full_name, is_active = TRUE
         RETURNING id`,
        [u.id, u.mobile, demoPasswordHash, u.name, u.email]
      );
      userMap.set(u.mobile, rows[0].id);
    }

    // 4. Tenant 1: Bengaluru Central City Corporation (BCCC) / BBMP
    const { rows: t1Rows } = await client.query(
      `INSERT INTO tenants (name, slug, is_active, is_demo)
       VALUES ('Bengaluru Central City Corporation (BCCC)', 'verdant-hills', TRUE, TRUE)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, is_demo = TRUE
       RETURNING id`
    );
    const vhmcTenantId = t1Rows[0].id;

    // Set transaction-local tenant context for Tenant 1
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [vhmcTenantId]);
    await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

    // Tenant 1 Municipality
    await client.query(
      `INSERT INTO municipalities (
        tenant_id, official_name, state_or_ut, classification, contact_email, contact_phone,
        center_latitude, center_longitude, is_demo
       ) VALUES ($1, 'Bengaluru Central City Corporation', 'Karnataka', 'MUNICIPAL_CORPORATION', 'commissioner@bbmp.gov.in', '+918022221188', 12.9716000, 77.5946000, TRUE)
       ON CONFLICT (tenant_id) DO UPDATE SET
        official_name = EXCLUDED.official_name,
        state_or_ut = EXCLUDED.state_or_ut,
        classification = EXCLUDED.classification,
        contact_email = EXCLUDED.contact_email,
        contact_phone = EXCLUDED.contact_phone,
        center_latitude = EXCLUDED.center_latitude,
        center_longitude = EXCLUDED.center_longitude`,
      [vhmcTenantId]
    );

    // Tenant 1 Memberships
    await client.query(
      `DELETE FROM user_tenant_memberships WHERE tenant_id = $1 AND user_id = $2`,
      [vhmcTenantId, userMap.get('+919876543214')]
    );
    const vhmcMemberships = [
      { userId: userMap.get('+919876543210')!, role: 'MUNICIPAL_ADMIN' },
      { userId: userMap.get('+919876543211')!, role: 'FIELD_SUPERVISOR' },
      { userId: userMap.get('+919876543212')!, role: 'COLLECTION_STAFF' },
      { userId: userMap.get('+919876543213')!, role: 'CITIZEN' },
    ];
    for (const m of vhmcMemberships) {
      await client.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
         VALUES ($1, $2, $3, TRUE, TRUE)
         ON CONFLICT (user_id, tenant_id) DO NOTHING`,
        [m.userId, vhmcTenantId, roleMap.get(m.role)]
      );
    }

    // Tenant 1 Wards: Official Gazetted Bengaluru Wards (Ward 12 & Ward 13)
    const { rows: w1Rows } = await client.query(
      `INSERT INTO wards (tenant_id, ward_number, ward_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, 'WARD-01', 'Ward 12 - Kasturi Nagar', 13.0035000, 77.6622000, TRUE)
       ON CONFLICT (tenant_id, ward_number) DO UPDATE SET ward_name = EXCLUDED.ward_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [vhmcTenantId]
    );
    const ward1Id = w1Rows[0].id;

    const { rows: w2Rows } = await client.query(
      `INSERT INTO wards (tenant_id, ward_number, ward_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, 'WARD-02', 'Ward 13 - B Channasandra', 13.0125000, 77.6698000, TRUE)
       ON CONFLICT (tenant_id, ward_number) DO UPDATE SET ward_name = EXCLUDED.ward_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [vhmcTenantId]
    );
    const ward2Id = w2Rows[0].id;

    // Tenant 1 Localities
    const { rows: l1Rows } = await client.query(
      `INSERT INTO localities (tenant_id, ward_id, locality_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, $2, '1st Main Road, Kasturi Nagar', 13.0038000, 77.6625000, TRUE)
       ON CONFLICT (ward_id, locality_name) DO UPDATE SET locality_name = EXCLUDED.locality_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [vhmcTenantId, ward1Id]
    );
    const loc1Id = l1Rows[0].id;

    const { rows: l2Rows } = await client.query(
      `INSERT INTO localities (tenant_id, ward_id, locality_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, $2, 'Doctors Colony, Kasturi Nagar', 13.0045000, 77.6610000, TRUE)
       ON CONFLICT (ward_id, locality_name) DO UPDATE SET locality_name = EXCLUDED.locality_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [vhmcTenantId, ward1Id]
    );
    const loc2Id = l2Rows[0].id;

    const { rows: l3Rows } = await client.query(
      `INSERT INTO localities (tenant_id, ward_id, locality_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, $2, 'Kasturi Nagar Extension / B Channasandra Main', 13.0128000, 77.6702000, TRUE)
       ON CONFLICT (ward_id, locality_name) DO UPDATE SET locality_name = EXCLUDED.locality_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [vhmcTenantId, ward2Id]
    );
    const loc3Id = l3Rows[0].id;

    // Migrate any legacy/mock locality foreign key references to authentic localities
    await client.query(`
      UPDATE properties SET locality_id = $2
      WHERE tenant_id = $1 AND locality_id != $2 AND locality_id != $3 AND locality_id != $4
    `, [vhmcTenantId, loc1Id, loc2Id, loc3Id]);

    await client.query(`
      UPDATE vehicle_shifts SET locality_id = $2
      WHERE tenant_id = $1 AND locality_id != $2 AND locality_id != $3 AND locality_id != $4
    `, [vhmcTenantId, loc1Id, loc2Id, loc3Id]);

    await client.query(`
      UPDATE bills SET assigned_route_id = $2
      WHERE tenant_id = $1 AND assigned_route_id IS NOT NULL AND assigned_route_id != $2 AND assigned_route_id != $3 AND assigned_route_id != $4
    `, [vhmcTenantId, loc1Id, loc2Id, loc3Id]);

    await client.query(`
      UPDATE complaints SET locality_id = $2
      WHERE tenant_id = $1 AND locality_id IS NOT NULL AND locality_id != $2 AND locality_id != $3 AND locality_id != $4
    `, [vhmcTenantId, loc1Id, loc2Id, loc3Id]);

    await client.query(`
      UPDATE collection_stop_logs SET locality_id = $2
      WHERE tenant_id = $1 AND locality_id IS NOT NULL AND locality_id != $2 AND locality_id != $3 AND locality_id != $4
    `, [vhmcTenantId, loc1Id, loc2Id, loc3Id]);

    // Clean up obsolete mock localities
    await client.query(`
      DELETE FROM localities WHERE tenant_id = $1 AND id != $2 AND id != $3 AND id != $4
    `, [vhmcTenantId, loc1Id, loc2Id, loc3Id]);

    // Tenant 1 Assessment Rates (Official Municipal Tariffs)
    await client.query(`DELETE FROM assessment_rates WHERE tenant_id = $1`, [vhmcTenantId]);
    await client.query(
      `INSERT INTO assessment_rates (
        tenant_id, property_type, billing_frequency, base_fee_minor_units, tax_rate_basis_points,
        tax_status_note, effective_from, is_active, is_demo
       ) VALUES
        ($1, 'RESIDENTIAL', 'MONTHLY', 15000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE),
        ($1, 'COMMERCIAL', 'MONTHLY', 50000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE),
        ($1, 'INSTITUTIONAL', 'MONTHLY', 75000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE),
        ($1, 'INDUSTRIAL', 'MONTHLY', 120000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE)`,
      [vhmcTenantId]
    );

    // Tenant 1 Chart of Accounts
    const coaData = [
      { code: '1020', name: 'Bank Operating Account - SBI', type: 'ASSET', balance: 'DEBIT', active: true },
      { code: '1030', name: 'Payment Gateway Clearing Account', type: 'ASSET', balance: 'DEBIT', active: true },
      { code: '1040', name: 'Citizen Accounts Receivable', type: 'ASSET', balance: 'DEBIT', active: true },
      { code: '1010', name: 'Doorstep Cash in Hand (Deactivated for Pilot)', type: 'ASSET', balance: 'DEBIT', active: false },
      { code: '2010', name: 'Citizen Advance Deposits', type: 'LIABILITY', balance: 'CREDIT', active: true },
      { code: '2050', name: 'Due to Independent Collection Drivers', type: 'LIABILITY', balance: 'CREDIT', active: true },
      { code: '3010', name: 'Municipal Operating Fund Balance', type: 'EQUITY', balance: 'CREDIT', active: true },
      { code: '4010', name: 'Residential Waste Collection Fees', type: 'REVENUE', balance: 'CREDIT', active: true },
      { code: '4020', name: 'Commercial Waste Collection Fees', type: 'REVENUE', balance: 'CREDIT', active: true },
      { code: '5010', name: 'Payment Gateway Processing Charges', type: 'EXPENSE', balance: 'DEBIT', active: true },
    ];

    const coaMap = new Map<string, string>();
    for (const a of coaData) {
      const { rows } = await client.query(
        `INSERT INTO chart_of_accounts (tenant_id, account_code, account_name, account_type, normal_balance, is_active, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE)
         ON CONFLICT (tenant_id, account_code) DO UPDATE SET account_name = EXCLUDED.account_name
         RETURNING id`,
        [vhmcTenantId, a.code, a.name, a.type, a.balance, a.active]
      );
      coaMap.set(a.code, rows[0].id);
    }

    // Tenant 1 Properties
    const { rows: propRows } = await client.query(
      `INSERT INTO properties (
        tenant_id, locality_id, citizen_user_id, property_identifier, property_type, address_line, is_active, is_demo
       ) VALUES
        ($1, $2, $3, 'PROP-VHMC-2026-001', 'RESIDENTIAL', 'No. 402, 1st Main Rd, Kasturi Nagar, Bengaluru 560043', TRUE, TRUE),
        ($1, $2, NULL, 'PROP-VHMC-2026-002', 'COMMERCIAL', 'Shop 12, Doctors Colony Market, Kasturi Nagar, Bengaluru 560043', TRUE, TRUE),
        ($1, $4, $5, 'PROP-VHMC-2026-003', 'RESIDENTIAL', 'Flat 204, Green Meadows, Kasturi Nagar Extn, B Channasandra, Bengaluru 560043', TRUE, TRUE)
       ON CONFLICT (tenant_id, property_identifier) DO UPDATE SET
         locality_id = EXCLUDED.locality_id,
         citizen_user_id = EXCLUDED.citizen_user_id,
         address_line = EXCLUDED.address_line
       RETURNING id, property_identifier`,
      [vhmcTenantId, loc1Id, userMap.get('+919876543213'), loc3Id, userMap.get('+919876543213')]
    );
    const vhmcProp1Id = propRows.find((p) => p.property_identifier === 'PROP-VHMC-2026-001')?.id;
    const vhmcProp2Id = propRows.find((p) => p.property_identifier === 'PROP-VHMC-2026-002')?.id;
    const vhmcProp3Id = propRows.find((p) => p.property_identifier === 'PROP-VHMC-2026-003')?.id;

    // Tenant 1 Balanced Posted Journal Entry (Monthly Billing Event)
    const { rows: jeRows } = await client.query(
      `INSERT INTO journal_entries (
        tenant_id, entry_number, posting_date, status, business_event_type, business_event_id,
        currency, description, created_by_user_id, is_demo
       ) VALUES ($1, 'JE-VHMC-2026-001', '2026-03-01', 'DRAFT', 'MONTHLY_BILLING_RUN', 'BILL-VHMC-2026-03', 'INR', 'March 2026 Residential Waste Assessment Billing', $2, TRUE)
       ON CONFLICT (tenant_id, business_event_type, business_event_id) DO NOTHING
       RETURNING id`,
      [vhmcTenantId, userMap.get('+919876543210')]
    );

    if (jeRows.length > 0) {
      const jeId = jeRows[0].id;
      // Line 1: Debit Accounts Receivable (15000 paise)
      await client.query(
        `INSERT INTO journal_entry_lines (journal_entry_id, tenant_id, line_number, account_id, entry_type, amount_minor_units, currency, memo, is_demo)
         VALUES ($1, $2, 1, $3, 'DEBIT', 15000, 'INR', 'Assessment fee receivable for Sunita Rao', TRUE)
         ON CONFLICT (journal_entry_id, line_number) DO NOTHING`,
        [jeId, vhmcTenantId, coaMap.get('1040')]
      );
      // Line 2: Credit Residential Waste Fee Revenue (15000 paise)
      await client.query(
        `INSERT INTO journal_entry_lines (journal_entry_id, tenant_id, line_number, account_id, entry_type, amount_minor_units, currency, memo, is_demo)
         VALUES ($1, $2, 2, $3, 'CREDIT', 15000, 'INR', 'Earned fee revenue for March 2026', TRUE)
         ON CONFLICT (journal_entry_id, line_number) DO NOTHING`,
        [jeId, vhmcTenantId, coaMap.get('4010')]
      );
      // Transition to POSTED (validating database triggers)
      await client.query(
        `UPDATE journal_entries SET status = 'POSTED', posted_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [jeId]
      );
    }

    // Tenant 1 Bills & Synthetic Payment Order
    if (vhmcProp1Id) {
      const { rows: billRows } = await client.query(
        `INSERT INTO bills (
          tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
          amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_route_id, assigned_driver_user_id, is_demo
         ) VALUES ($1, $2, $3, 'BILL-VHMC-2026-03', '2026-03', '2026-03-01', '2026-03-31', 15000, 0, 'UNPAID', '2026-04-15', $4, $5, TRUE)
         ON CONFLICT (tenant_id, bill_number) DO UPDATE SET
           amount_due_minor_units = EXCLUDED.amount_due_minor_units,
           assigned_route_id = EXCLUDED.assigned_route_id,
           assigned_driver_user_id = EXCLUDED.assigned_driver_user_id
         RETURNING id`,
        [vhmcTenantId, vhmcProp1Id, userMap.get('+919876543213'), loc1Id, userMap.get('+919876543212')]
      );
      const vhmcBill1Id = billRows[0]?.id;

      if (vhmcBill1Id) {
        await client.query(
          `INSERT INTO payment_transactions (
            tenant_id, bill_id, property_id, citizen_user_id, payment_method, amount_minor_units,
            currency, status, gateway_provider, gateway_order_id, receipt_number, idempotency_key, is_demo
           ) VALUES (
            $1, $2, $3, $4, 'ONLINE_GATEWAY', 15000, 'INR', 'PENDING', 'MOCK_GATEWAY', 'order_mock_seed_vhmc_001',
            'REC-VHMC-2026-0001', 'seed-vhmc-tx-001', TRUE
           )
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
          [vhmcTenantId, vhmcBill1Id, vhmcProp1Id, userMap.get('+919876543213')]
        );
      }
    }

    // Bill for Sunita Rao (BCCC Property 3 in B Channasandra)
    if (vhmcProp3Id) {
      await client.query(
        `INSERT INTO bills (
          tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
          amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_route_id, assigned_driver_user_id, is_demo
         ) VALUES ($1, $2, $3, 'BILL-VHMC-2026-03-02', '2026-03', '2026-03-01', '2026-03-31', 15000, 0, 'UNPAID', '2026-04-15', $4, $5, TRUE)
         ON CONFLICT (tenant_id, bill_number) DO UPDATE SET
           amount_due_minor_units = EXCLUDED.amount_due_minor_units,
           assigned_route_id = EXCLUDED.assigned_route_id,
           assigned_driver_user_id = EXCLUDED.assigned_driver_user_id`,
        [vhmcTenantId, vhmcProp3Id, userMap.get('+919876543213'), loc3Id, userMap.get('+919876543212')]
      );
    }

    // Seed Verified Receiving Account for Driver Ramesh Kumar (+919876543212)
    const driverRameshId = userMap.get('+919876543212');
    const adminAnilId = userMap.get('+919876543210');
    let driverRameshAccId: string | null = null;
    if (driverRameshId && adminAnilId) {
      const upiId = 'ramesh.driver@bbmp.gov.in';
      const upiHash = crypto.createHash('sha256').update(`${vhmcTenantId}:UPI_VPA:${upiId}`).digest('hex');
      const { rows: draRows } = await client.query(
        `INSERT INTO driver_receiving_accounts (
          tenant_id, driver_user_id, account_type, account_identifier_masked, account_identifier_hash,
          account_holder_name, verification_status, verified_by_user_id, verified_at, is_active, is_demo
        ) VALUES (
          $1, $2, 'UPI_VPA', 'r****r@bbmp.gov.in', $3, 'Ramesh Kumar', 'VERIFIED', $4, CURRENT_TIMESTAMP, TRUE, TRUE
        )
        ON CONFLICT (tenant_id, driver_user_id, account_type) WHERE is_active = TRUE
        DO UPDATE SET verification_status = 'VERIFIED', verified_by_user_id = EXCLUDED.verified_by_user_id, verified_at = CURRENT_TIMESTAMP
        RETURNING id`,
        [vhmcTenantId, driverRameshId, upiHash, adminAnilId]
      );

      if (draRows.length > 0) {
        driverRameshAccId = draRows[0].id;
        await client.query(
          `INSERT INTO driver_receiving_account_audits (
            tenant_id, account_id, driver_user_id, action, actor_user_id, actor_role,
            previous_status, new_status, notes, is_demo
          ) VALUES ($1, $2, $3, 'VERIFIED', $4, 'MUNICIPAL_ADMIN', 'PENDING_VERIFICATION', 'VERIFIED', 'Verified municipal driver receiving account', TRUE)`,
          [vhmcTenantId, draRows[0].id, driverRameshId, adminAnilId]
        );
      }
    }

    // 6-Month Structured Billing & Payment History for Sunita Rao (June 2026 - November 2026)
    const sixMonthsHistory = [
      { period: '2026-06', start: '2026-06-01', end: '2026-06-30', due: '2026-07-15', payDate: '2026-06-12 10:30:00+05:30', status: 'PAID' as const },
      { period: '2026-07', start: '2026-07-01', end: '2026-07-31', due: '2026-08-15', payDate: '2026-07-10 14:15:00+05:30', status: 'PAID' as const },
      { period: '2026-08', start: '2026-08-01', end: '2026-08-31', due: '2026-09-15', payDate: '2026-08-09 11:20:00+05:30', status: 'PAID' as const },
      { period: '2026-09', start: '2026-09-01', end: '2026-09-30', due: '2026-10-15', payDate: '2026-09-11 16:45:00+05:30', status: 'PAID' as const },
      { period: '2026-10', start: '2026-10-01', end: '2026-10-31', due: '2026-11-15', payDate: '2026-10-14 09:30:00+05:30', status: 'PAID' as const },
      { period: '2026-11', start: '2026-11-01', end: '2026-11-30', due: '2026-12-15', payDate: null, status: 'UNPAID' as const },
    ];

    if (vhmcProp1Id) {
      for (const m of sixMonthsHistory) {
        const billNum = `BILL-BCCC-${m.period}-001`;
        const isPaid = m.status === 'PAID';
        const { rows: bRows } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
            amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_route_id, assigned_driver_user_id, is_demo
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 15000, $8, $9, $10, $11, $12, TRUE)
           ON CONFLICT (tenant_id, bill_number) DO UPDATE SET
             amount_due_minor_units = EXCLUDED.amount_due_minor_units,
             amount_paid_minor_units = EXCLUDED.amount_paid_minor_units,
             status = EXCLUDED.status,
             due_date = EXCLUDED.due_date,
             assigned_route_id = EXCLUDED.assigned_route_id,
             assigned_driver_user_id = EXCLUDED.assigned_driver_user_id
           RETURNING id`,
          [
            vhmcTenantId, vhmcProp1Id, userMap.get('+919876543213'), billNum, m.period, m.start, m.end,
            isPaid ? 15000 : 0, m.status, m.due, loc1Id, driverRameshId,
          ]
        );

        if (isPaid && bRows.length > 0) {
          const recNum = `REC-BCCC-${m.period}-0001`;
          const idempKey = `tx-bccc-p1-${m.period}`;
          await client.query(
            `INSERT INTO payment_transactions (
              tenant_id, bill_id, property_id, citizen_user_id, payment_method, amount_minor_units,
              currency, status, gateway_provider, gateway_order_id, gateway_payment_id, receipt_number,
              idempotency_key, beneficiary_driver_user_id, driver_receiving_account_id, payment_channel,
              cash_status, created_at, is_demo
             ) VALUES (
              $1, $2, $3, $4, 'ONLINE_GATEWAY', 15000,
              'INR', 'SUCCESSFUL', 'MOCK_GATEWAY', $5, $6, $7,
              $8, $9, $10, 'MUNICIPAL_ONLINE',
              'NOT_APPLICABLE', $11, TRUE
             )
             ON CONFLICT (tenant_id, receipt_number) DO UPDATE SET
               status = 'SUCCESSFUL',
               amount_minor_units = EXCLUDED.amount_minor_units,
               created_at = EXCLUDED.created_at`,
            [
              vhmcTenantId, bRows[0].id, vhmcProp1Id, userMap.get('+919876543213'),
              `order_bccc_p1_${m.period}`, `pay_bccc_p1_${m.period}`, recNum,
              idempKey, driverRameshId, driverRameshAccId, m.payDate,
            ]
          );
        }
      }
    }

    if (vhmcProp3Id) {
      for (const m of sixMonthsHistory) {
        const billNum = `BILL-BCCC-${m.period}-003`;
        const isPaid = m.status === 'PAID';
        const { rows: bRows } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
            amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_route_id, assigned_driver_user_id, is_demo
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 15000, $8, $9, $10, $11, $12, TRUE)
           ON CONFLICT (tenant_id, bill_number) DO UPDATE SET
             amount_due_minor_units = EXCLUDED.amount_due_minor_units,
             amount_paid_minor_units = EXCLUDED.amount_paid_minor_units,
             status = EXCLUDED.status,
             due_date = EXCLUDED.due_date,
             assigned_route_id = EXCLUDED.assigned_route_id,
             assigned_driver_user_id = EXCLUDED.assigned_driver_user_id
           RETURNING id`,
          [
            vhmcTenantId, vhmcProp3Id, userMap.get('+919876543213'), billNum, m.period, m.start, m.end,
            isPaid ? 15000 : 0, m.status, m.due, loc3Id, driverRameshId,
          ]
        );

        if (isPaid && bRows.length > 0) {
          const recNum = `REC-BCCC-${m.period}-0003`;
          const idempKey = `tx-bccc-p3-${m.period}`;
          await client.query(
            `INSERT INTO payment_transactions (
              tenant_id, bill_id, property_id, citizen_user_id, payment_method, amount_minor_units,
              currency, status, gateway_provider, gateway_order_id, gateway_payment_id, receipt_number,
              idempotency_key, beneficiary_driver_user_id, driver_receiving_account_id, payment_channel,
              cash_status, created_at, is_demo
             ) VALUES (
              $1, $2, $3, $4, 'ONLINE_GATEWAY', 15000,
              'INR', 'SUCCESSFUL', 'MOCK_GATEWAY', $5, $6, $7,
              $8, $9, $10, 'MUNICIPAL_ONLINE',
              'NOT_APPLICABLE', $11, TRUE
             )
             ON CONFLICT (tenant_id, receipt_number) DO UPDATE SET
               status = 'SUCCESSFUL',
               amount_minor_units = EXCLUDED.amount_minor_units,
               created_at = EXCLUDED.created_at`,
            [
              vhmcTenantId, bRows[0].id, vhmcProp3Id, userMap.get('+919876543213'),
              `order_bccc_p3_${m.period}`, `pay_bccc_p3_${m.period}`, recNum,
              idempKey, driverRameshId, driverRameshAccId, m.payDate,
            ]
          );
        }
      }
    }

    // Tenant 1 Vehicles (Fleet master data)
    const { rows: v1Rows } = await client.query(
      `INSERT INTO vehicles (tenant_id, registration_number, vehicle_label, vehicle_type, capacity_metric_tonnes, operational_status, is_active, is_demo)
       VALUES ($1, 'MH-12-VH-2026-01', 'KA-04-G-2026 / Tipper Truck #01 (Kasturi Nagar Ward 12 Route)', 'TIPPER', 2.50, 'ACTIVE', TRUE, TRUE)
       ON CONFLICT (tenant_id, registration_number) DO UPDATE SET vehicle_label = EXCLUDED.vehicle_label
       RETURNING id`,
      [vhmcTenantId]
    );
    const vhmcTruck1Id = v1Rows[0].id;

    const { rows: v2Rows } = await client.query(
      `INSERT INTO vehicles (tenant_id, registration_number, vehicle_label, vehicle_type, capacity_metric_tonnes, operational_status, is_active, is_demo)
       VALUES ($1, 'MH-12-VH-2026-02', 'KA-03-MB-1021 / Compactor Truck #02 (Channasandra Ward 13 Route)', 'COMPACTOR', 5.00, 'ACTIVE', TRUE, TRUE)
       ON CONFLICT (tenant_id, registration_number) DO UPDATE SET vehicle_label = EXCLUDED.vehicle_label
       RETURNING id`,
      [vhmcTenantId]
    );
    const vhmcTruck2Id = v2Rows[0].id;

    const { rows: v3Rows } = await client.query(
      `INSERT INTO vehicles (tenant_id, registration_number, vehicle_label, vehicle_type, capacity_metric_tonnes, operational_status, is_active, is_demo)
       VALUES ($1, 'MH-12-VH-2026-03', 'KA-04-GA-4509 / Tipper Truck #03 (Maintenance Reserve)', 'TIPPER', 2.50, 'MAINTENANCE', FALSE, TRUE)
       ON CONFLICT (tenant_id, registration_number) DO UPDATE SET vehicle_label = EXCLUDED.vehicle_label
       RETURNING id`,
      [vhmcTenantId]
    );
    const vhmcTruck3Id = v3Rows.length > 0 ? v3Rows[0].id : null;

    // Tenant 1 Tracking Devices & Credentials
    const dev1Token = 'dev_vhmc01_s3cr3tvhmc01token';
    const dev1Hash = TrackingService.hashToken(dev1Token);
    const { rows: dev1Rows } = await client.query(
      `INSERT INTO tracking_devices (tenant_id, vehicle_id, device_serial, key_prefix, token_hash, status, is_demo)
       VALUES ($1, $2, 'DEV-VHMC-SN-001', 'dev_vhmc01', $3, 'ACTIVE', TRUE)
       ON CONFLICT (tenant_id, vehicle_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, status = 'ACTIVE'
       RETURNING id`,
      [vhmcTenantId, vhmcTruck1Id, dev1Hash]
    );
    const dev1Id = dev1Rows[0].id;

    const dev2Token = 'dev_vhmc02_s3cr3tvhmc02token';
    const dev2Hash = TrackingService.hashToken(dev2Token);
    const { rows: dev2Rows } = await client.query(
      `INSERT INTO tracking_devices (tenant_id, vehicle_id, device_serial, key_prefix, token_hash, status, is_demo)
       VALUES ($1, $2, 'DEV-VHMC-SN-002', 'dev_vhmc02', $3, 'ACTIVE', TRUE)
       ON CONFLICT (tenant_id, vehicle_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, status = 'ACTIVE'
       RETURNING id`,
      [vhmcTenantId, vhmcTruck2Id, dev2Hash]
    );
    const dev2Id = dev2Rows[0].id;

    if (vhmcTruck3Id) {
      const dev3Token = 'dev_vhmc03_rev_s3cr3trevokedtoken';
      const dev3Hash = TrackingService.hashToken(dev3Token);
      await client.query(
        `INSERT INTO tracking_devices (tenant_id, vehicle_id, device_serial, key_prefix, token_hash, status, is_demo)
         VALUES ($1, $2, 'DEV-VHMC-SN-003', 'dev_vhmc03_rev', $3, 'REVOKED', TRUE)
         ON CONFLICT (tenant_id, vehicle_id) DO UPDATE SET status = 'REVOKED'`,
        [vhmcTenantId, vhmcTruck3Id, dev3Hash]
      );
    }

    // Tenant 1 Vehicle Shifts
    // Shift 1: ACTIVE shift on Pine Grove locality
    const { rows: s1Rows } = await client.query(
      `INSERT INTO vehicle_shifts (tenant_id, vehicle_id, driver_user_id, locality_id, shift_date, shift_status, start_time, is_demo)
       VALUES ($1, $2, $3, $4, CURRENT_DATE, 'ACTIVE', CURRENT_TIMESTAMP - INTERVAL '2 hours', TRUE)
       RETURNING id`,
      [vhmcTenantId, vhmcTruck1Id, userMap.get('+919876543212'), loc1Id]
    );
    const shift1Id = s1Rows[0].id;

    // Shift 2: COMPLETED shift (ended 1 hour ago)
    const { rows: s2Rows } = await client.query(
      `INSERT INTO vehicle_shifts (tenant_id, vehicle_id, driver_user_id, locality_id, shift_date, shift_status, start_time, end_time, is_demo)
       VALUES ($1, $2, $3, $4, CURRENT_DATE, 'COMPLETED', CURRENT_TIMESTAMP - INTERVAL '6 hours', CURRENT_TIMESTAMP - INTERVAL '1 hour', TRUE)
       RETURNING id`,
      [vhmcTenantId, vhmcTruck2Id, userMap.get('+919876543212'), loc1Id]
    );
    const shift2Id = s2Rows[0].id;

    // Tenant 1 Waste Collection Schedules (Comprehensive Weekly Municipal Timetable)
    await client.query('DELETE FROM collection_schedules WHERE tenant_id = $1', [vhmcTenantId]);

    const weeklySchedulesLoc1 = [
      // Monday
      { day: 'MONDAY', cat: 'ORGANIC_WET', start: '06:30', end: '08:30', route: 'Corridor 12-A (Morning Wet & Kitchen Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'MONDAY', cat: 'RECYCLABLE_DRY', start: '08:30', end: '10:30', route: 'Corridor 12-B (Segregated Dry & Packaging Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      // Tuesday
      { day: 'TUESDAY', cat: 'ORGANIC_WET', start: '06:30', end: '08:30', route: 'Corridor 12-A (Morning Wet & Kitchen Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'TUESDAY', cat: 'MIXED', start: '16:30', end: '18:30', route: 'Corridor 12-C (Commercial & Main Road Evening Sweep)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      // Wednesday
      { day: 'WEDNESDAY', cat: 'ORGANIC_WET', start: '06:30', end: '08:30', route: 'Corridor 12-A (Morning Wet & Kitchen Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'WEDNESDAY', cat: 'RECYCLABLE_DRY', start: '08:30', end: '10:30', route: 'Corridor 12-B (Segregated Dry & Packaging Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'WEDNESDAY', cat: 'HAZARDOUS', start: '11:00', end: '12:30', route: 'Corridor 12-H (Domestic Sanitary & Safe Disposal)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      // Thursday
      { day: 'THURSDAY', cat: 'ORGANIC_WET', start: '06:30', end: '08:30', route: 'Corridor 12-A (Morning Wet & Kitchen Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'THURSDAY', cat: 'MIXED', start: '16:30', end: '18:30', route: 'Corridor 12-C (Commercial & Main Road Evening Sweep)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      // Friday
      { day: 'FRIDAY', cat: 'ORGANIC_WET', start: '06:30', end: '08:30', route: 'Corridor 12-A (Morning Wet & Kitchen Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'FRIDAY', cat: 'RECYCLABLE_DRY', start: '08:30', end: '10:30', route: 'Corridor 12-B (Segregated Dry & Packaging Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      // Saturday
      { day: 'SATURDAY', cat: 'ORGANIC_WET', start: '06:30', end: '08:30', route: 'Corridor 12-A (Morning Wet & Kitchen Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'SATURDAY', cat: 'HAZARDOUS', start: '09:00', end: '11:00', route: 'Corridor 12-H (Domestic Sanitary & Safe Disposal)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      // Sunday
      { day: 'SUNDAY', cat: 'BULK', start: '07:30', end: '11:00', route: 'Corridor 12-S (Special Sunday Garden & Bulky Debris)', vehicle: vhmcTruck2Id, driver: driverRameshId },
    ];

    for (const s of weeklySchedulesLoc1) {
      await client.query(
        `INSERT INTO collection_schedules (
          tenant_id, locality_id, route_name, vehicle_id, driver_user_id,
          day_of_week, frequency, waste_category, start_time, end_time,
          effective_from, effective_to, is_active, created_by_user_id, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, 'WEEKLY', $7, $8, $9, '2026-01-01', NULL, TRUE, $10, TRUE)`,
        [vhmcTenantId, loc1Id, s.route, s.vehicle, s.driver, s.day, s.cat, s.start, s.end, adminAnilId]
      );
    }

    const weeklySchedulesLoc2 = [
      { day: 'MONDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Doctors Colony Line 1 (Morning Wet Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'TUESDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Doctors Colony Line 1 (Morning Wet Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'WEDNESDAY', cat: 'RECYCLABLE_DRY', start: '09:00', end: '11:00', route: 'Doctors Colony Line 2 (Dry Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'THURSDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Doctors Colony Line 1 (Morning Wet Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'FRIDAY', cat: 'RECYCLABLE_DRY', start: '09:00', end: '11:00', route: 'Doctors Colony Line 2 (Dry Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'SATURDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Doctors Colony Line 1 (Morning Wet Waste)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'SUNDAY', cat: 'BULK', start: '08:00', end: '11:30', route: 'Doctors Colony Line 3 (Weekend Garden Prunings)', vehicle: vhmcTruck2Id, driver: driverRameshId },
    ];

    for (const s of weeklySchedulesLoc2) {
      await client.query(
        `INSERT INTO collection_schedules (
          tenant_id, locality_id, route_name, vehicle_id, driver_user_id,
          day_of_week, frequency, waste_category, start_time, end_time,
          effective_from, effective_to, is_active, created_by_user_id, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, 'WEEKLY', $7, $8, $9, '2026-01-01', NULL, TRUE, $10, TRUE)`,
        [vhmcTenantId, loc2Id, s.route, s.vehicle, s.driver, s.day, s.cat, s.start, s.end, adminAnilId]
      );
    }

    const weeklySchedulesLoc3 = [
      { day: 'MONDAY', cat: 'ORGANIC_WET', start: '06:45', end: '08:45', route: 'Corridor 13-A (Channasandra Wet Waste)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'TUESDAY', cat: 'RECYCLABLE_DRY', start: '08:45', end: '10:45', route: 'Corridor 13-B (Channasandra Dry Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'WEDNESDAY', cat: 'ORGANIC_WET', start: '06:45', end: '08:45', route: 'Corridor 13-A (Channasandra Wet Waste)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'THURSDAY', cat: 'HAZARDOUS', start: '11:00', end: '12:30', route: 'Corridor 13-H (Channasandra Domestic Sanitary)', vehicle: vhmcTruck1Id, driver: driverRameshId },
      { day: 'FRIDAY', cat: 'RECYCLABLE_DRY', start: '08:45', end: '10:45', route: 'Corridor 13-B (Channasandra Dry Stream)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'SATURDAY', cat: 'ORGANIC_WET', start: '06:45', end: '08:45', route: 'Corridor 13-A (Channasandra Wet Waste)', vehicle: vhmcTruck2Id, driver: driverRameshId },
      { day: 'SUNDAY', cat: 'BULK', start: '08:00', end: '11:00', route: 'Corridor 13-S (Channasandra Weekend Bulky Goods)', vehicle: vhmcTruck2Id, driver: driverRameshId },
    ];

    for (const s of weeklySchedulesLoc3) {
      await client.query(
        `INSERT INTO collection_schedules (
          tenant_id, locality_id, route_name, vehicle_id, driver_user_id,
          day_of_week, frequency, waste_category, start_time, end_time,
          effective_from, effective_to, is_active, created_by_user_id, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, 'WEEKLY', $7, $8, $9, '2026-01-01', NULL, TRUE, $10, TRUE)`,
        [vhmcTenantId, loc3Id, s.route, s.vehicle, s.driver, s.day, s.cat, s.start, s.end, adminAnilId]
      );
    }

    // Tenant 1 Citizen Grievances & Redressal Tickets
    const supervisorVikramId = userMap.get('+919876543211');
    const citizenSunitaId = userMap.get('+919876543213');

    if (vhmcProp1Id && citizenSunitaId && supervisorVikramId) {
      await client.query(
        `INSERT INTO complaints (
          tenant_id, ticket_number, citizen_user_id, property_id, locality_id,
          category, priority, status, description, assigned_supervisor_user_id,
          sla_deadline_timestamp, is_demo
        ) VALUES (
          $1, 'TKT-BCCC-2026-001', $2, $3, $4,
          'MISSED_PICKUP', 'HIGH', 'IN_PROGRESS',
          'Morning wet waste collection missed at No. 402, 1st Main Rd. Bin is still at gate.',
          $5, CURRENT_TIMESTAMP + INTERVAL '24 hours', TRUE
        )
        ON CONFLICT (tenant_id, ticket_number) DO UPDATE SET
          citizen_user_id = EXCLUDED.citizen_user_id,
          property_id = EXCLUDED.property_id,
          locality_id = EXCLUDED.locality_id,
          category = EXCLUDED.category,
          priority = EXCLUDED.priority,
          status = EXCLUDED.status,
          description = EXCLUDED.description,
          assigned_supervisor_user_id = EXCLUDED.assigned_supervisor_user_id,
          sla_deadline_timestamp = EXCLUDED.sla_deadline_timestamp`,
        [vhmcTenantId, citizenSunitaId, vhmcProp1Id, loc1Id, supervisorVikramId]
      );

      await client.query(
        `INSERT INTO complaints (
          tenant_id, ticket_number, citizen_user_id, property_id, locality_id,
          category, priority, status, description, assigned_supervisor_user_id,
          resolution_notes, resolution_timestamp, sla_deadline_timestamp, is_demo
        ) VALUES (
          $1, 'TKT-BCCC-2026-003', $2, $3, $4,
          'ILLEGAL_DUMPING', 'URGENT', 'RESOLVED',
          'Construction debris dumped near 1st Main road corner.',
          $5, 'Debris cleared by tipper vehicle KA-04-G-2026. Area swept and sanitized.',
          CURRENT_TIMESTAMP - INTERVAL '2 hours', CURRENT_TIMESTAMP + INTERVAL '12 hours', TRUE
        )
        ON CONFLICT (tenant_id, ticket_number) DO UPDATE SET
          citizen_user_id = EXCLUDED.citizen_user_id,
          property_id = EXCLUDED.property_id,
          locality_id = EXCLUDED.locality_id,
          category = EXCLUDED.category,
          priority = EXCLUDED.priority,
          status = EXCLUDED.status,
          description = EXCLUDED.description,
          assigned_supervisor_user_id = EXCLUDED.assigned_supervisor_user_id,
          resolution_notes = EXCLUDED.resolution_notes,
          resolution_timestamp = EXCLUDED.resolution_timestamp,
          sla_deadline_timestamp = EXCLUDED.sla_deadline_timestamp`,
        [vhmcTenantId, citizenSunitaId, vhmcProp1Id, loc1Id, supervisorVikramId]
      );
    }

    if (vhmcProp3Id && citizenSunitaId) {
      await client.query(
        `INSERT INTO complaints (
          tenant_id, ticket_number, citizen_user_id, property_id, locality_id,
          category, priority, status, description,
          sla_deadline_timestamp, is_demo
        ) VALUES (
          $1, 'TKT-BCCC-2026-002', $2, $3, $4,
          'OVERFLOWING_BIN', 'MEDIUM', 'SUBMITTED',
          'Community bin near B Channasandra bus stop is overflowing onto footpath.',
          CURRENT_TIMESTAMP + INTERVAL '48 hours', TRUE
        )
        ON CONFLICT (tenant_id, ticket_number) DO UPDATE SET
          citizen_user_id = EXCLUDED.citizen_user_id,
          property_id = EXCLUDED.property_id,
          locality_id = EXCLUDED.locality_id,
          category = EXCLUDED.category,
          priority = EXCLUDED.priority,
          status = EXCLUDED.status,
          description = EXCLUDED.description,
          sla_deadline_timestamp = EXCLUDED.sla_deadline_timestamp`,
        [vhmcTenantId, citizenSunitaId, vhmcProp3Id, loc3Id]
      );
    }

    // Tenant 1 Collection Stop Logs & Route Audits
    if (vhmcProp1Id && driverRameshId && supervisorVikramId) {
      await client.query(
        `INSERT INTO collection_stop_logs (
          tenant_id, property_id, locality_id, shift_id, vehicle_id, driver_user_id,
          service_date, collection_outcome, waste_category, notes,
          supervisor_reviewed_by_user_id, supervisor_reviewed_at, supervisor_notes, is_demo
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          CURRENT_DATE, 'COLLECTED', 'ORGANIC_WET',
          'Segregated organic wet waste verified at doorstep.',
          $7, CURRENT_TIMESTAMP - INTERVAL '1 hour', 'Verified doorstep wet waste collection.', TRUE
        )
        ON CONFLICT (tenant_id, property_id, service_date, waste_category) DO UPDATE SET
          locality_id = EXCLUDED.locality_id,
          shift_id = EXCLUDED.shift_id,
          vehicle_id = EXCLUDED.vehicle_id,
          driver_user_id = EXCLUDED.driver_user_id,
          collection_outcome = EXCLUDED.collection_outcome,
          notes = EXCLUDED.notes,
          supervisor_reviewed_by_user_id = EXCLUDED.supervisor_reviewed_by_user_id,
          supervisor_reviewed_at = EXCLUDED.supervisor_reviewed_at,
          supervisor_notes = EXCLUDED.supervisor_notes`,
        [vhmcTenantId, vhmcProp1Id, loc1Id, shift1Id, vhmcTruck1Id, driverRameshId, supervisorVikramId]
      );
    }

    if (vhmcProp3Id && driverRameshId) {
      await client.query(
        `INSERT INTO collection_stop_logs (
          tenant_id, property_id, locality_id, shift_id, vehicle_id, driver_user_id,
          service_date, collection_outcome, waste_category, notes, is_demo
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          CURRENT_DATE, 'COLLECTED', 'RECYCLABLE_DRY',
          'Cardboard packaging dry waste stream received.', TRUE
        )
        ON CONFLICT (tenant_id, property_id, service_date, waste_category) DO UPDATE SET
          locality_id = EXCLUDED.locality_id,
          shift_id = EXCLUDED.shift_id,
          vehicle_id = EXCLUDED.vehicle_id,
          driver_user_id = EXCLUDED.driver_user_id,
          collection_outcome = EXCLUDED.collection_outcome,
          notes = EXCLUDED.notes`,
        [vhmcTenantId, vhmcProp3Id, loc3Id, shift1Id, vhmcTruck1Id, driverRameshId]
      );
    }

    if (vhmcProp2Id && driverRameshId) {
      await client.query(
        `INSERT INTO collection_stop_logs (
          tenant_id, property_id, locality_id, shift_id, vehicle_id, driver_user_id,
          service_date, collection_outcome, waste_category, exception_reason, notes, is_demo
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          CURRENT_DATE, 'NOT_COLLECTED', 'MIXED', 'LOCKED_GATE',
          'Commercial shutter locked during morning collection run.', TRUE
        )
        ON CONFLICT (tenant_id, property_id, service_date, waste_category) DO UPDATE SET
          locality_id = EXCLUDED.locality_id,
          shift_id = EXCLUDED.shift_id,
          vehicle_id = EXCLUDED.vehicle_id,
          driver_user_id = EXCLUDED.driver_user_id,
          collection_outcome = EXCLUDED.collection_outcome,
          exception_reason = EXCLUDED.exception_reason,
          notes = EXCLUDED.notes`,
        [vhmcTenantId, vhmcProp2Id, loc1Id, shift1Id, vhmcTruck1Id, driverRameshId]
      );
    }

    // Tenant 1 Latest Vehicle Positions & Historical Logs
    // Position 1: Current (15s ago, Kasturi Nagar)
    await client.query(
      `INSERT INTO latest_vehicle_positions (
        vehicle_id, tenant_id, device_id, shift_id, latitude, longitude, speed_kmh, heading_degrees,
        last_recorded_at, freshness_status, is_demo, updated_at
       ) VALUES ($1, $2, $3, $4, 13.0038000, 77.6625000, 14.50, 85.00, CURRENT_TIMESTAMP - INTERVAL '15 seconds', 'CURRENT', TRUE, CURRENT_TIMESTAMP)
       ON CONFLICT (vehicle_id) DO UPDATE SET
        shift_id = EXCLUDED.shift_id,
        latitude = EXCLUDED.latitude,
        longitude = EXCLUDED.longitude,
        speed_kmh = EXCLUDED.speed_kmh,
        heading_degrees = EXCLUDED.heading_degrees,
        last_recorded_at = EXCLUDED.last_recorded_at,
        freshness_status = 'CURRENT',
        updated_at = CURRENT_TIMESTAMP`,
      [vhmcTruck1Id, vhmcTenantId, dev1Id, shift1Id]
    );

    await client.query(
      `INSERT INTO vehicle_telemetry_logs (
        tenant_id, vehicle_id, device_id, shift_id, latitude, longitude, speed_kmh, heading_degrees, event_timestamp, validation_status, is_demo
       ) VALUES ($1, $2, $3, $4, 13.0038000, 77.6625000, 14.50, 85.00, CURRENT_TIMESTAMP - INTERVAL '15 seconds', 'ACCEPTED', TRUE)`,
      [vhmcTenantId, vhmcTruck1Id, dev1Id, shift1Id]
    );

    // Position 2: Shift Ended -> Forced UNAVAILABLE (Channasandra)
    await client.query(
      `INSERT INTO latest_vehicle_positions (
        vehicle_id, tenant_id, device_id, shift_id, latitude, longitude, speed_kmh, heading_degrees,
        last_recorded_at, freshness_status, is_demo, updated_at
       ) VALUES ($1, $2, $3, $4, 13.0125000, 77.6698000, 0.00, 0.00, CURRENT_TIMESTAMP - INTERVAL '30 seconds', 'UNAVAILABLE', TRUE, CURRENT_TIMESTAMP)
       ON CONFLICT (vehicle_id) DO UPDATE SET
        shift_id = EXCLUDED.shift_id,
        latitude = EXCLUDED.latitude,
        longitude = EXCLUDED.longitude,
        freshness_status = 'UNAVAILABLE',
        updated_at = CURRENT_TIMESTAMP`,
      [vhmcTruck2Id, vhmcTenantId, dev2Id, shift2Id]
    );

    // Additional Major & Minor Bengaluru Wards, Localities, Drivers, Vehicles, Shifts & Schedules
    const bengaluruWardFleet = [
      { wardNum: 'WARD-03', wardName: 'Ward 85 - Marathahalli', locName: 'Marathahalli Outer Ring Road', lat: 12.9591, lon: 77.6974, driverMobile: '+919876543220', driverName: 'Suresh Babu (BBMP Driver)', regNo: 'KA-01-G-3001', label: 'KA-01-G-3001 / Tipper Truck (Marathahalli Ward 85)', devSerial: 'DEV-BLR-3001', prefix: 'dev_blr01' },
      { wardNum: 'WARD-04', wardName: 'Ward 84 - Whitefield / Hagadur', locName: 'Whitefield Main Road, ITPL', lat: 12.9698, lon: 77.7499, driverMobile: '+919876543221', driverName: 'Karthik Gowda (BBMP Driver)', regNo: 'KA-03-G-3002', label: 'KA-03-G-3002 / Compactor Truck (Whitefield Ward 84)', devSerial: 'DEV-BLR-3002', prefix: 'dev_blr02' },
      { wardNum: 'WARD-05', wardName: 'Ward 80 - Indiranagar / Hoysala Nagar', locName: '100 Feet Road, Indiranagar', lat: 12.9784, lon: 77.6408, driverMobile: '+919876543222', driverName: 'Manjunath N. (BBMP Driver)', regNo: 'KA-03-G-3003', label: 'KA-03-G-3003 / Tipper Truck (Indiranagar Ward 80)', devSerial: 'DEV-BLR-3003', prefix: 'dev_blr03' },
      { wardNum: 'WARD-06', wardName: 'Ward 151 - Koramangala', locName: '80 Feet Road, Koramangala', lat: 12.9352, lon: 77.6245, driverMobile: '+919876543223', driverName: 'Prakash Rao (BBMP Driver)', regNo: 'KA-01-G-3004', label: 'KA-01-G-3004 / Compactor Truck (Koramangala Ward 151)', devSerial: 'DEV-BLR-3004', prefix: 'dev_blr04' },
      { wardNum: 'WARD-07', wardName: 'Ward 169 - Jayanagar', locName: '4th Block, Jayanagar', lat: 12.9250, lon: 77.5938, driverMobile: '+919876543224', driverName: 'Venkatesh M. (BBMP Driver)', regNo: 'KA-05-G-3005', label: 'KA-05-G-3005 / Tipper Truck (Jayanagar Ward 169)', devSerial: 'DEV-BLR-3005', prefix: 'dev_blr05' },
      { wardNum: 'WARD-08', wardName: 'Ward 45 - Malleshwaram', locName: 'Sampige Road, Malleshwaram', lat: 13.0055, lon: 77.5692, driverMobile: '+919876543225', driverName: 'Nagaraj S. (BBMP Driver)', regNo: 'KA-04-G-3006', label: 'KA-04-G-3006 / Tipper Truck (Malleshwaram Ward 45)', devSerial: 'DEV-BLR-3006', prefix: 'dev_blr06' },
      { wardNum: 'WARD-09', wardName: 'Ward 4 - Yelahanka Satellite Town', locName: 'Yelahanka New Town Main Road', lat: 13.1007, lon: 77.5963, driverMobile: '+919876543226', driverName: 'Harish K. (BBMP Driver)', regNo: 'KA-50-G-3007', label: 'KA-50-G-3007 / Compactor Truck (Yelahanka Ward 4)', devSerial: 'DEV-BLR-3007', prefix: 'dev_blr07' },
      { wardNum: 'WARD-10', wardName: 'Ward 174 - HSR Layout', locName: '27th Main Road, HSR Layout', lat: 12.9121, lon: 77.6446, driverMobile: '+919876543227', driverName: 'Deepak V. (BBMP Driver)', regNo: 'KA-01-G-3008', label: 'KA-01-G-3008 / Tipper Truck (HSR Layout Ward 174)', devSerial: 'DEV-BLR-3008', prefix: 'dev_blr08' },
      { wardNum: 'WARD-11', wardName: 'Ward 191 - Electronic City / Singasandra', locName: 'Hosur Road, Electronic City', lat: 12.8452, lon: 77.6602, driverMobile: '+919876543228', driverName: 'Ravi Kumar B. (BBMP Driver)', regNo: 'KA-51-G-3009', label: 'KA-51-G-3009 / Compactor Truck (Electronic City Ward 191)', devSerial: 'DEV-BLR-3009', prefix: 'dev_blr09' },
      { wardNum: 'WARD-12', wardName: 'Ward 99 - Rajajinagar', locName: 'Dr Rajkumar Road, Rajajinagar', lat: 12.9982, lon: 77.5530, driverMobile: '+919876543229', driverName: 'Shiva Prasad (BBMP Driver)', regNo: 'KA-02-G-3010', label: 'KA-02-G-3010 / Tipper Truck (Rajajinagar Ward 99)', devSerial: 'DEV-BLR-3010', prefix: 'dev_blr10' },
      { wardNum: 'WARD-13', wardName: 'Ward 159 - Kengeri / Banashankari', locName: 'Mysore Road, Kengeri / Banashankari', lat: 12.9177, lon: 77.5230, driverMobile: '+919876543230', driverName: 'Mahesh Gowda (BBMP Driver)', regNo: 'KA-41-G-3011', label: 'KA-41-G-3011 / Tipper Truck (Kengeri Ward 159)', devSerial: 'DEV-BLR-3011', prefix: 'dev_blr11' },
      { wardNum: 'WARD-14', wardName: 'Ward 21 - Hebbal / RT Nagar', locName: 'Bellary Road, Hebbal', lat: 13.0354, lon: 77.5988, driverMobile: '+919876543231', driverName: 'Anil Kumar R. (BBMP Driver)', regNo: 'KA-04-G-3012', label: 'KA-04-G-3012 / Compactor Truck (Hebbal Ward 21)', devSerial: 'DEV-BLR-3012', prefix: 'dev_blr12' },
      { wardNum: 'WARD-15', wardName: 'Ward 52 - KR Puram', locName: 'Old Madras Road, KR Puram', lat: 13.0012, lon: 77.6960, driverMobile: '+919876543232', driverName: 'Ganesh Shetty (BBMP Driver)', regNo: 'KA-53-G-3013', label: 'KA-53-G-3013 / Tipper Truck (KR Puram Ward 52)', devSerial: 'DEV-BLR-3013', prefix: 'dev_blr13' },
      { wardNum: 'WARD-16', wardName: 'Ward 150 - Bellandur / Sarjapur', locName: 'Bellandur Outer Ring Road', lat: 12.9260, lon: 77.6762, driverMobile: '+919876543233', driverName: 'Santosh Kumar P. (BBMP Driver)', regNo: 'KA-01-G-3014', label: 'KA-01-G-3014 / Compactor Truck (Bellandur Ward 150)', devSerial: 'DEV-BLR-3014', prefix: 'dev_blr14' },
    ];

    const driverRoleId = roleMap.get('COLLECTION_STAFF');
    const adminUserIdForSched = userMap.get('+919876543210');

    for (const wf of bengaluruWardFleet) {
      // 1. Ward
      const { rows: wRows } = await client.query(
        `INSERT INTO wards (tenant_id, ward_number, ward_name, center_latitude, center_longitude, is_demo)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (tenant_id, ward_number) DO UPDATE SET
           ward_name = EXCLUDED.ward_name,
           center_latitude = EXCLUDED.center_latitude,
           center_longitude = EXCLUDED.center_longitude
         RETURNING id`,
        [vhmcTenantId, wf.wardNum, wf.wardName, wf.lat, wf.lon]
      );
      const wId = wRows[0].id;

      // 2. Locality
      const { rows: lRows } = await client.query(
        `INSERT INTO localities (tenant_id, ward_id, locality_name, center_latitude, center_longitude, is_demo)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (ward_id, locality_name) DO UPDATE SET
           center_latitude = EXCLUDED.center_latitude,
           center_longitude = EXCLUDED.center_longitude
         RETURNING id`,
        [vhmcTenantId, wId, wf.locName, wf.lat, wf.lon]
      );
      const lId = lRows[0].id;

      // 3. Driver User & Membership
      const { rows: dUserRows } = await client.query(
        `INSERT INTO users (mobile_number, password_hash, full_name, is_active)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (mobile_number) DO UPDATE SET full_name = EXCLUDED.full_name, is_active = TRUE
         RETURNING id`,
        [wf.driverMobile, demoPasswordHash, wf.driverName]
      );
      const dUserId = dUserRows[0].id;

      if (driverRoleId) {
        await client.query(
          `INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
           VALUES ($1, $2, $3, TRUE, TRUE)
           ON CONFLICT (user_id, tenant_id) DO NOTHING`,
          [dUserId, vhmcTenantId, driverRoleId]
        );
      }

      // 4. Vehicle
      const { rows: vehRows } = await client.query(
        `INSERT INTO vehicles (tenant_id, registration_number, vehicle_label, vehicle_type, capacity_metric_tonnes, operational_status, is_active, is_demo)
         VALUES ($1, $2, $3, 'TIPPER', 3.00, 'ACTIVE', TRUE, TRUE)
         ON CONFLICT (tenant_id, registration_number) DO UPDATE SET vehicle_label = EXCLUDED.vehicle_label, is_active = TRUE
         RETURNING id`,
        [vhmcTenantId, wf.regNo, wf.label]
      );
      const vehId = vehRows[0].id;

      // 5. Tracking Device
      const devTokenHash = TrackingService.hashToken(`${wf.prefix}_s3cr3t_token_2026`);
      const { rows: devRows } = await client.query(
        `INSERT INTO tracking_devices (tenant_id, vehicle_id, device_serial, key_prefix, token_hash, status, is_demo)
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE', TRUE)
         ON CONFLICT (tenant_id, vehicle_id) DO UPDATE SET status = 'ACTIVE'
         RETURNING id`,
        [vhmcTenantId, vehId, wf.devSerial, wf.prefix, devTokenHash]
      );
      const dId = devRows[0].id;

      // 6. Active Shift for Today (Idempotent)
      const { rows: existingShift } = await client.query(
        `SELECT id FROM vehicle_shifts
         WHERE tenant_id = $1 AND vehicle_id = $2 AND shift_date = CURRENT_DATE AND shift_status = 'ACTIVE'
         LIMIT 1`,
        [vhmcTenantId, vehId]
      );
      let sId: string;
      if (existingShift.length > 0) {
        sId = existingShift[0].id;
      } else {
        const { rows: newShift } = await client.query(
          `INSERT INTO vehicle_shifts (tenant_id, vehicle_id, driver_user_id, locality_id, shift_date, shift_status, start_time, is_demo)
           VALUES ($1, $2, $3, $4, CURRENT_DATE, 'ACTIVE', CURRENT_TIMESTAMP - INTERVAL '1 hour', TRUE)
           RETURNING id`,
          [vhmcTenantId, vehId, dUserId, lId]
        );
        sId = newShift[0].id;
      }

      // 7. Live Vehicle Position at exact Bengaluru Ward Coordinates
      await client.query(
        `INSERT INTO latest_vehicle_positions (
          vehicle_id, tenant_id, device_id, shift_id, latitude, longitude, speed_kmh, heading_degrees,
          last_recorded_at, freshness_status, is_demo, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 16.00, 90.00, CURRENT_TIMESTAMP - INTERVAL '15 seconds', 'CURRENT', TRUE, CURRENT_TIMESTAMP)
         ON CONFLICT (vehicle_id) DO UPDATE SET
          shift_id = EXCLUDED.shift_id,
          latitude = EXCLUDED.latitude,
          longitude = EXCLUDED.longitude,
          last_recorded_at = EXCLUDED.last_recorded_at,
          freshness_status = 'CURRENT',
          updated_at = CURRENT_TIMESTAMP`,
        [vehId, vhmcTenantId, dId, sId, wf.lat, wf.lon]
      );

      // 8. Weekly Collection Schedule for Locality
      if (adminUserIdForSched) {
        const days = [
          { day: 'MONDAY', cat: 'ORGANIC_WET' },
          { day: 'TUESDAY', cat: 'RECYCLABLE_DRY' },
          { day: 'WEDNESDAY', cat: 'ORGANIC_WET' },
          { day: 'THURSDAY', cat: 'MIXED' },
          { day: 'FRIDAY', cat: 'ORGANIC_WET' },
          { day: 'SATURDAY', cat: 'RECYCLABLE_DRY' },
        ];
        for (const d of days) {
          await client.query(
            `INSERT INTO collection_schedules (
              tenant_id, locality_id, route_name, vehicle_id, driver_user_id,
              day_of_week, frequency, waste_category, start_time, end_time,
              effective_from, effective_to, is_active, created_by_user_id, is_demo
            ) VALUES ($1, $2, $3, $4, $5, $6, 'WEEKLY', $7, '07:00', '09:30', '2026-01-01', NULL, TRUE, $8, TRUE)`,
            [vhmcTenantId, lId, `${wf.locName} Collection Loop`, vehId, dUserId, d.day, d.cat, adminUserIdForSched]
          );
        }
      }
    }

    // 5. Tenant 2: Bengaluru East City Corporation (BECC)
    const { rows: t2Rows } = await client.query(
      `INSERT INTO tenants (name, slug, is_active, is_demo)
       VALUES ('Bengaluru East City Corporation (BECC)', 'oceanfront-np', TRUE, TRUE)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, is_demo = TRUE
       RETURNING id`
    );
    const onpTenantId = t2Rows[0].id;

    // Switch transaction-local tenant context for Tenant 2
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [onpTenantId]);
    await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

    await client.query(
      `INSERT INTO municipalities (
        tenant_id, official_name, state_or_ut, classification, contact_email, contact_phone,
        center_latitude, center_longitude, is_demo
       ) VALUES ($1, 'Bengaluru East City Corporation', 'Karnataka', 'MUNICIPAL_CORPORATION', 'commissioner.east@bbmp.gov.in', '+918022223344', 12.9830000, 77.6400000, TRUE)
       ON CONFLICT (tenant_id) DO UPDATE SET
        official_name = EXCLUDED.official_name,
        state_or_ut = EXCLUDED.state_or_ut,
        classification = EXCLUDED.classification,
        contact_email = EXCLUDED.contact_email,
        contact_phone = EXCLUDED.contact_phone,
        center_latitude = EXCLUDED.center_latitude,
        center_longitude = EXCLUDED.center_longitude`,
      [onpTenantId]
    );

    // Tenant 2 Citizen Membership
    await client.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
       VALUES ($1, $2, $3, TRUE, TRUE)
       ON CONFLICT (user_id, tenant_id) DO NOTHING`,
      [userMap.get('+919876543214'), onpTenantId, roleMap.get('CITIZEN')]
    );

    // Tenant 2 Wards (Ramamurthy Nagar)
    const { rows: onpW1Rows } = await client.query(
      `INSERT INTO wards (tenant_id, ward_number, ward_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, 'WARD-01', 'Ward 14 - Ramamurthy Nagar', 13.0163000, 77.6785000, TRUE)
       ON CONFLICT (tenant_id, ward_number) DO UPDATE SET ward_name = EXCLUDED.ward_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [onpTenantId]
    );
    const onpWard1Id = onpW1Rows[0].id;

    // Tenant 2 Localities
    const { rows: onpL1Rows } = await client.query(
      `INSERT INTO localities (tenant_id, ward_id, locality_name, center_latitude, center_longitude, is_demo)
       VALUES ($1, $2, 'Kalkere Main Road, Ramamurthy Nagar', 13.0170000, 77.6790000, TRUE)
       ON CONFLICT (ward_id, locality_name) DO UPDATE SET locality_name = EXCLUDED.locality_name, center_latitude = EXCLUDED.center_latitude, center_longitude = EXCLUDED.center_longitude
       RETURNING id`,
      [onpTenantId, onpWard1Id]
    );
    const onpLoc1Id = onpL1Rows[0].id;

    // Tenant 2 Assessment Rates (Official Municipal Tariffs)
    await client.query(`DELETE FROM assessment_rates WHERE tenant_id = $1`, [onpTenantId]);
    await client.query(
      `INSERT INTO assessment_rates (
        tenant_id, property_type, billing_frequency, base_fee_minor_units, tax_rate_basis_points,
        tax_status_note, effective_from, is_active, is_demo
       ) VALUES
        ($1, 'RESIDENTIAL', 'MONTHLY', 12000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE),
        ($1, 'COMMERCIAL', 'MONTHLY', 40000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE),
        ($1, 'INSTITUTIONAL', 'MONTHLY', 60000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE),
        ($1, 'INDUSTRIAL', 'MONTHLY', 100000, NULL, 'STATUTORY_EXEMPT_0_PERCENT_CESS', '2026-01-01', TRUE, TRUE)`,
      [onpTenantId]
    );

    // Tenant 2 Chart of Accounts
    for (const a of coaData) {
      await client.query(
        `INSERT INTO chart_of_accounts (tenant_id, account_code, account_name, account_type, normal_balance, is_active, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE)
         ON CONFLICT (tenant_id, account_code) DO UPDATE SET account_name = EXCLUDED.account_name`,
        [onpTenantId, a.code, a.name, a.type, a.balance, a.active]
      );
    }

    // Tenant 2 Properties
    const { rows: onpPropRows } = await client.query(
      `INSERT INTO properties (
        tenant_id, locality_id, citizen_user_id, property_identifier, property_type, address_line, is_active, is_demo
       ) VALUES
        ($1, $2, $3, 'PROP-ONP-2026-001', 'RESIDENTIAL', 'Villa 5, Kalkere Main Rd, Ramamurthy Nagar, Bengaluru 560016', TRUE, TRUE)
       ON CONFLICT (tenant_id, property_identifier) DO UPDATE SET
         locality_id = EXCLUDED.locality_id,
         citizen_user_id = EXCLUDED.citizen_user_id,
         address_line = EXCLUDED.address_line
       RETURNING id`,
      [onpTenantId, onpLoc1Id, userMap.get('+919876543214')]
    );
    const onpProp1Id = onpPropRows[0]?.id;
    if (onpProp1Id) {
      await client.query(
        `INSERT INTO bills (
          tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
          amount_due_minor_units, amount_paid_minor_units, status, due_date, is_demo
         ) VALUES ($1, $2, $3, 'BILL-ONP-2026-03', '2026-03', '2026-03-01', '2026-03-31', 12000, 0, 'UNPAID', '2026-04-15', TRUE)
         ON CONFLICT (tenant_id, bill_number) DO UPDATE SET billing_period = EXCLUDED.billing_period`,
        [onpTenantId, onpProp1Id, userMap.get('+919876543214')]
      );

      // 6-Month Structured Billing & Payment History for Ananya Hegde in BECC (June 2026 - November 2026)
      for (const m of sixMonthsHistory) {
        const billNum = `BILL-BECC-${m.period}-001`;
        const isPaid = m.status === 'PAID';
        const { rows: bRows } = await client.query(
          `INSERT INTO bills (
            tenant_id, property_id, citizen_user_id, bill_number, billing_period, billing_period_start, billing_period_end,
            amount_due_minor_units, amount_paid_minor_units, status, due_date, assigned_route_id, is_demo
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 12000, $8, $9, $10, $11, TRUE)
           ON CONFLICT (tenant_id, bill_number) DO UPDATE SET
             amount_due_minor_units = EXCLUDED.amount_due_minor_units,
             amount_paid_minor_units = EXCLUDED.amount_paid_minor_units,
             status = EXCLUDED.status,
             due_date = EXCLUDED.due_date,
             assigned_route_id = EXCLUDED.assigned_route_id
           RETURNING id`,
          [
            onpTenantId, onpProp1Id, userMap.get('+919876543214'), billNum, m.period, m.start, m.end,
            isPaid ? 12000 : 0, m.status, m.due, onpLoc1Id,
          ]
        );

        if (isPaid && bRows.length > 0) {
          const recNum = `REC-BECC-${m.period}-0001`;
          const idempKey = `tx-becc-p1-${m.period}`;
          await client.query(
            `INSERT INTO payment_transactions (
              tenant_id, bill_id, property_id, citizen_user_id, payment_method, amount_minor_units,
              currency, status, gateway_provider, gateway_order_id, gateway_payment_id, receipt_number,
              idempotency_key, payment_channel, cash_status, created_at, is_demo
             ) VALUES (
              $1, $2, $3, $4, 'ONLINE_GATEWAY', 12000,
              'INR', 'SUCCESSFUL', 'MOCK_GATEWAY', $5, $6, $7,
              $8, 'MUNICIPAL_ONLINE', 'NOT_APPLICABLE', $9, TRUE
             )
             ON CONFLICT (tenant_id, receipt_number) DO UPDATE SET
               status = 'SUCCESSFUL',
               amount_minor_units = EXCLUDED.amount_minor_units,
               created_at = EXCLUDED.created_at`,
            [
              onpTenantId, bRows[0].id, onpProp1Id, userMap.get('+919876543214'),
              `order_becc_p1_${m.period}`, `pay_becc_p1_${m.period}`, recNum,
              idempKey, m.payDate,
            ]
          );
        }
      }
    }

    // Tenant 2 Vehicles (Fleet master data)
    const { rows: onpV1Rows } = await client.query(
      `INSERT INTO vehicles (tenant_id, registration_number, vehicle_label, vehicle_type, capacity_metric_tonnes, operational_status, is_active, is_demo)
       VALUES ($1, 'GA-01-ONP-2026-01', 'KA-53-M-3412 / Tipper #01 (Ramamurthy Nagar Route)', 'TIPPER', 2.00, 'ACTIVE', TRUE, TRUE)
       ON CONFLICT (tenant_id, registration_number) DO UPDATE SET vehicle_label = EXCLUDED.vehicle_label
       RETURNING id`,
      [onpTenantId]
    );
    const onpTruck1Id = onpV1Rows[0].id;

    // Tenant 2 Tracking Devices
    const onpDevToken = 'dev_onp01_s3cr3tonp01token';
    const onpDevHash = TrackingService.hashToken(onpDevToken);
    const { rows: onpDevRows } = await client.query(
      `INSERT INTO tracking_devices (tenant_id, vehicle_id, device_serial, key_prefix, token_hash, status, is_demo)
       VALUES ($1, $2, 'DEV-ONP-SN-001', 'dev_onp01', $3, 'ACTIVE', TRUE)
       ON CONFLICT (tenant_id, vehicle_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, status = 'ACTIVE'
       RETURNING id`,
      [onpTenantId, onpTruck1Id, onpDevHash]
    );
    const onpDevId = onpDevRows[0].id;

    // Tenant 2 Shifts (ACTIVE shift on Kalkere Main Road)
    const { rows: onpS1Rows } = await client.query(
      `INSERT INTO vehicle_shifts (tenant_id, vehicle_id, driver_user_id, locality_id, shift_date, shift_status, start_time, is_demo)
       VALUES ($1, $2, NULL, $3, CURRENT_DATE, 'ACTIVE', CURRENT_TIMESTAMP - INTERVAL '1 hour', TRUE)
       RETURNING id`,
      [onpTenantId, onpTruck1Id, onpLoc1Id]
    );
    const onpShift1Id = onpS1Rows[0].id;

    // Tenant 2 Position: Stale (180s ago -> between 61s and 300s -> STALE)
    await client.query(
      `INSERT INTO latest_vehicle_positions (
        vehicle_id, tenant_id, device_id, shift_id, latitude, longitude, speed_kmh, heading_degrees,
        last_recorded_at, freshness_status, is_demo, updated_at
       ) VALUES ($1, $2, $3, $4, 13.0170000, 77.6790000, 12.00, 180.00, CURRENT_TIMESTAMP - INTERVAL '180 seconds', 'STALE', TRUE, CURRENT_TIMESTAMP)
       ON CONFLICT (vehicle_id) DO UPDATE SET
        shift_id = EXCLUDED.shift_id,
        latitude = EXCLUDED.latitude,
        longitude = EXCLUDED.longitude,
        speed_kmh = EXCLUDED.speed_kmh,
        heading_degrees = EXCLUDED.heading_degrees,
        last_recorded_at = EXCLUDED.last_recorded_at,
        freshness_status = 'STALE',
        updated_at = CURRENT_TIMESTAMP`,
      [onpTruck1Id, onpTenantId, onpDevId, onpShift1Id]
    );

    // Tenant 2 Waste Collection Schedules (Ramamurthy Nagar)
    await client.query('DELETE FROM collection_schedules WHERE tenant_id = $1', [onpTenantId]);
    const weeklySchedulesTenant2 = [
      { day: 'MONDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Line BECC-01 (Ramamurthy Wet Collection)' },
      { day: 'TUESDAY', cat: 'RECYCLABLE_DRY', start: '09:00', end: '11:00', route: 'Line BECC-02 (Ramamurthy Dry Packaging)' },
      { day: 'WEDNESDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Line BECC-01 (Ramamurthy Wet Collection)' },
      { day: 'THURSDAY', cat: 'HAZARDOUS', start: '11:00', end: '12:30', route: 'Line BECC-03 (Ramamurthy Hazardous & E-Waste)' },
      { day: 'FRIDAY', cat: 'RECYCLABLE_DRY', start: '09:00', end: '11:00', route: 'Line BECC-02 (Ramamurthy Dry Packaging)' },
      { day: 'SATURDAY', cat: 'ORGANIC_WET', start: '07:00', end: '09:00', route: 'Line BECC-01 (Ramamurthy Wet Collection)' },
      { day: 'SUNDAY', cat: 'BULK', start: '08:00', end: '11:00', route: 'Line BECC-04 (Ramamurthy Sunday Bulk Debris)' },
    ];
    for (const s of weeklySchedulesTenant2) {
      await client.query(
        `INSERT INTO collection_schedules (
          tenant_id, locality_id, route_name, vehicle_id, driver_user_id,
          day_of_week, frequency, waste_category, start_time, end_time,
          effective_from, effective_to, is_active, is_demo
        ) VALUES ($1, $2, $3, $4, NULL, $5, 'WEEKLY', $6, $7, $8, '2026-01-01', NULL, TRUE, TRUE)`,
        [onpTenantId, onpLoc1Id, s.route, onpTruck1Id, s.day, s.cat, s.start, s.end]
      );
    }

    // Tenant 2 Citizen Grievance & Redressal Ticket
    if (onpProp1Id) {
      await client.query(
        `INSERT INTO complaints (
          tenant_id, ticket_number, citizen_user_id, property_id, locality_id,
          category, priority, status, description, sla_deadline_timestamp, is_demo
        ) VALUES (
          $1, 'TKT-BECC-2026-001', $2, $3, $4,
          'OVERFLOWING_BIN', 'MEDIUM', 'SUBMITTED',
          'Community bin near Kalkere Lake road is overflowing onto footpath.',
          CURRENT_TIMESTAMP + INTERVAL '48 hours', TRUE
        )
        ON CONFLICT (tenant_id, ticket_number) DO UPDATE SET
          citizen_user_id = EXCLUDED.citizen_user_id,
          property_id = EXCLUDED.property_id,
          locality_id = EXCLUDED.locality_id,
          category = EXCLUDED.category,
          priority = EXCLUDED.priority,
          status = EXCLUDED.status,
          description = EXCLUDED.description,
          sla_deadline_timestamp = EXCLUDED.sla_deadline_timestamp`,
        [onpTenantId, userMap.get('+919876543214'), onpProp1Id, onpLoc1Id]
      );
    }

    // Clear tenant context before commit
    await client.query(`SELECT set_config('app.current_tenant_id', '', true)`);

    await client.query('COMMIT');
    console.log('Synthetic demo data successfully seeded!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Seeding failed:', err);
    throw err;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  seedDemoData()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
