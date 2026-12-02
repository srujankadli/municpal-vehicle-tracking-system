import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.23A: Complaint Redressal Database Schema, Constraints & RLS Security Tests', () => {
  before(async () => {
    await startPostgresTestServer(5433);
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  it('1. Verifies complaints table schema, RLS enablement, and sequence grants', async () => {
    const client = await runtimePool.connect();
    try {
      // 1.1 Verify table exists and RLS is enabled and forced
      const { rows: rlsRows } = await client.query(`
        SELECT relname, relrowsecurity, relforcerowsecurity
        FROM pg_class
        WHERE relname = 'complaints'
      `);
      assert.strictEqual(rlsRows.length, 1, 'Complaints table must exist in pg_class');
      assert.strictEqual(rlsRows[0].relrowsecurity, true, 'Complaints table must have relrowsecurity = TRUE');
      assert.strictEqual(rlsRows[0].relforcerowsecurity, true, 'Complaints table must have relforcerowsecurity = TRUE');

      // 1.2 Verify RLS policies exist
      const { rows: policies } = await client.query(`
        SELECT polname, polpermissive
        FROM pg_policy
        WHERE polrelid = 'complaints'::regclass
        ORDER BY polname ASC
      `);
      const policyNames = policies.map((p) => p.polname);
      assert.ok(policyNames.includes('tenant_isolation_complaints'), 'Must have tenant_isolation_complaints policy');
      assert.ok(policyNames.includes('complaint_read_policy'), 'Must have complaint_read_policy');
      assert.ok(policyNames.includes('complaint_insert_policy'), 'Must have complaint_insert_policy');
      assert.ok(policyNames.includes('complaint_update_policy'), 'Must have complaint_update_policy');

      // Verify tenant_isolation_complaints is RESTRICTIVE (polpermissive = false)
      const restrictivePolicy = policies.find((p) => p.polname === 'tenant_isolation_complaints');
      assert.strictEqual(restrictivePolicy.polpermissive, false, 'Tenant isolation policy must be RESTRICTIVE (polpermissive = false)');

      // 1.3 Verify sequence permissions
      const { rows: seqRows } = await client.query(`
        SELECT has_sequence_privilege('waste_app_user', 'complaint_ticket_seq', 'USAGE') AS has_usage,
               has_sequence_privilege('waste_app_user', 'complaint_ticket_seq', 'SELECT') AS has_select
      `);
      assert.strictEqual(seqRows[0].has_usage, true, 'waste_app_user must have USAGE on complaint_ticket_seq');
      assert.strictEqual(seqRows[0].has_select, true, 'waste_app_user must have SELECT on complaint_ticket_seq');
    } finally {
      client.release();
    }
  });

  it('2. Enforces valid categories, priorities, and status enum constraints', async () => {
    const client = await runtimePool.connect();
    try {
      const { rows: tenants } = await client.query(
        "SELECT id FROM tenants WHERE is_demo = TRUE ORDER BY slug ASC LIMIT 1"
      );
      const tenantId = tenants[0].id;

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

      const { rows: localities } = await client.query(
        'SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1',
        [tenantId]
      );
      assert.ok(localities.length > 0, 'Must find a locality for Tenant 1');
      const localityId = localities[0].id;

      const { rows: citizens } = await client.query(`
        SELECT u.id FROM users u
        JOIN user_tenant_memberships m ON u.id = m.user_id
        JOIN user_roles r ON m.role_id = r.id
        WHERE m.tenant_id = $1 AND r.role_name = 'CITIZEN'
        LIMIT 1
      `, [tenantId]);
      assert.ok(citizens.length > 0, 'Must find a citizen in Tenant 1');
      const citizenId = citizens[0].id;

      // 2.1 Invalid category must be rejected
      await client.query('SAVEPOINT sp_cat');
      let catFailed = false;
      try {
        await client.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, priority, status, description, sla_deadline_timestamp
          ) VALUES ($1, $2, $3, 'INVALID_CATEGORY', 'MEDIUM', 'SUBMITTED', 'Test', NOW() + INTERVAL '24h')
        `, [tenantId, citizenId, localityId]);
      } catch (err: any) {
        catFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_cat');
        assert.ok(err.message.includes('chk_complaint_category'), 'Must fail on chk_complaint_category');
      }
      assert.strictEqual(catFailed, true, 'Invalid category must be rejected');

      // 2.2 Invalid priority must be rejected
      await client.query('SAVEPOINT sp_prio');
      let prioFailed = false;
      try {
        await client.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, priority, status, description, sla_deadline_timestamp
          ) VALUES ($1, $2, $3, 'MISSED_PICKUP', 'SUPER_URGENT', 'SUBMITTED', 'Test', NOW() + INTERVAL '24h')
        `, [tenantId, citizenId, localityId]);
      } catch (err: any) {
        prioFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_prio');
        assert.ok(err.message.includes('chk_complaint_priority'), 'Must fail on chk_complaint_priority');
      }
      assert.strictEqual(prioFailed, true, 'Invalid priority must be rejected');

      // 2.3 Invalid status must be rejected
      await client.query('SAVEPOINT sp_stat');
      let statFailed = false;
      try {
        await client.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, priority, status, description, sla_deadline_timestamp
          ) VALUES ($1, $2, $3, 'MISSED_PICKUP', 'HIGH', 'INVALID_STATUS', 'Test', NOW() + INTERVAL '24h')
        `, [tenantId, citizenId, localityId]);
      } catch (err: any) {
        statFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_stat');
        assert.ok(err.message.includes('chk_complaint_status'), 'Must fail on chk_complaint_status');
      }
      assert.strictEqual(statFailed, true, 'Invalid status must be rejected');

      // 2.4 All valid categories must succeed
      const validCategories = ['MISSED_PICKUP', 'OVERFLOWING_BIN', 'ILLEGAL_DUMPING', 'DAMAGED_BIN', 'SPILLAGE'];
      for (const cat of validCategories) {
        const { rows: inserted } = await client.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, priority, status, description
          ) VALUES ($1, $2, $3, $4, 'LOW', 'SUBMITTED', 'Valid category test')
          RETURNING id, category
        `, [tenantId, citizenId, localityId, cat]);
        assert.strictEqual(inserted[0].category, cat);
      }

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('3. Generates unique, concurrency-safe ticket numbers with CMP-YYYY-XXXXX presentation format', async () => {
    // Obtain tenant, locality, and citizen under Tenant 1 context
    let tenantId = '';
    let localityId = '';
    let citizenId = '';

    await withTenantTransaction(
      (await runtimePool.query("SELECT id FROM tenants WHERE is_demo = TRUE ORDER BY slug ASC LIMIT 1")).rows[0].id,
      async (client) => {
        const tRows = await client.query("SELECT current_setting('app.current_tenant_id') AS tid");
        tenantId = tRows.rows[0].tid;

        const locRows = await client.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [tenantId]);
        localityId = locRows.rows[0].id;

        const citRows = await client.query(`
          SELECT u.id FROM users u
          JOIN user_tenant_memberships m ON u.id = m.user_id
          WHERE m.tenant_id = $1 LIMIT 1
        `, [tenantId]);
        citizenId = citRows.rows[0].id;
      }
    );

    // Execute 10 concurrent inserts using distinct pooled connections in parallel transactions
    const currentYear = new Date().getFullYear().toString();
    const insertPromises = Array.from({ length: 10 }, (_, i) =>
      withTenantTransaction(tenantId, async (txClient) => {
        const { rows } = await txClient.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, priority, description
          ) VALUES ($1, $2, $3, 'MISSED_PICKUP', 'MEDIUM', $4)
          RETURNING id, ticket_number
        `, [tenantId, citizenId, localityId, `Concurrent complaint #${i + 1}`]);
        return rows[0];
      })
    );

    const results = await Promise.all(insertPromises);
    const ticketNumbers = results.map((r) => r.ticket_number);

    // Verify presentation format: CMP-YYYY-XXXXX (e.g. CMP-2026-00001)
    const ticketFormatRegex = new RegExp(`^CMP-${currentYear}-\\d{5}$`);
    for (const t of ticketNumbers) {
      assert.ok(ticketFormatRegex.test(t), `Ticket number ${t} must match CMP-YYYY-XXXXX format`);
    }

    // Verify complete uniqueness across all generated tickets
    const uniqueTickets = new Set(ticketNumbers);
    assert.strictEqual(uniqueTickets.size, 10, 'All 10 generated ticket numbers must be completely unique');
  });

  it('4. Calculates provisional SLA deadlines and records resolution timestamps automatically', async () => {
    const client = await runtimePool.connect();
    try {
      const { rows: tenants } = await client.query("SELECT id FROM tenants WHERE is_demo = TRUE ORDER BY slug ASC LIMIT 1");
      const tenantId = tenants[0].id;

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

      const { rows: localities } = await client.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [tenantId]);
      const localityId = localities[0].id;

      const { rows: citizens } = await client.query(`
        SELECT u.id FROM users u
        JOIN user_tenant_memberships m ON u.id = m.user_id
        WHERE m.tenant_id = $1 LIMIT 1
      `, [tenantId]);
      const citizenId = citizens[0].id;

      // 4.1 HIGH priority -> 24h deadline
      const { rows: highRows } = await client.query(`
        INSERT INTO complaints (
          tenant_id, citizen_user_id, locality_id, category, priority, description
        ) VALUES ($1, $2, $3, 'OVERFLOWING_BIN', 'HIGH', 'High urgency test')
        RETURNING id, created_at, sla_deadline_timestamp
      `, [tenantId, citizenId, localityId]);

      const highCreated = new Date(highRows[0].created_at).getTime();
      const highDeadline = new Date(highRows[0].sla_deadline_timestamp).getTime();
      const highDiffHours = (highDeadline - highCreated) / (1000 * 60 * 60);
      assert.strictEqual(Math.round(highDiffHours), 24, 'HIGH priority must receive a 24-hour SLA deadline');

      // 4.2 URGENT priority -> 24h deadline
      const { rows: urgentRows } = await client.query(`
        INSERT INTO complaints (
          tenant_id, citizen_user_id, locality_id, category, priority, description
        ) VALUES ($1, $2, $3, 'ILLEGAL_DUMPING', 'URGENT', 'Urgent test')
        RETURNING created_at, sla_deadline_timestamp
      `, [tenantId, citizenId, localityId]);

      const urgentCreated = new Date(urgentRows[0].created_at).getTime();
      const urgentDeadline = new Date(urgentRows[0].sla_deadline_timestamp).getTime();
      const urgentDiffHours = (urgentDeadline - urgentCreated) / (1000 * 60 * 60);
      assert.strictEqual(Math.round(urgentDiffHours), 24, 'URGENT priority must receive a 24-hour SLA deadline');

      // 4.3 MEDIUM priority -> 48h deadline
      const { rows: medRows } = await client.query(`
        INSERT INTO complaints (
          tenant_id, citizen_user_id, locality_id, category, priority, description
        ) VALUES ($1, $2, $3, 'MISSED_PICKUP', 'MEDIUM', 'Medium test')
        RETURNING created_at, sla_deadline_timestamp
      `, [tenantId, citizenId, localityId]);

      const medCreated = new Date(medRows[0].created_at).getTime();
      const medDeadline = new Date(medRows[0].sla_deadline_timestamp).getTime();
      const medDiffHours = (medDeadline - medCreated) / (1000 * 60 * 60);
      assert.strictEqual(Math.round(medDiffHours), 48, 'MEDIUM priority must receive a 48-hour SLA deadline');

      // 4.4 LOW priority -> 48h deadline
      const { rows: lowRows } = await client.query(`
        INSERT INTO complaints (
          tenant_id, citizen_user_id, locality_id, category, priority, description
        ) VALUES ($1, $2, $3, 'DAMAGED_BIN', 'LOW', 'Low test')
        RETURNING created_at, sla_deadline_timestamp
      `, [tenantId, citizenId, localityId]);

      const lowCreated = new Date(lowRows[0].created_at).getTime();
      const lowDeadline = new Date(lowRows[0].sla_deadline_timestamp).getTime();
      const lowDiffHours = (lowDeadline - lowCreated) / (1000 * 60 * 60);
      assert.strictEqual(Math.round(lowDiffHours), 48, 'LOW priority must receive a 48-hour SLA deadline');

      // 4.5 Transition to RESOLVED automatically stamps resolution_timestamp
      const complaintId = highRows[0].id;
      const { rows: resolvedRows } = await client.query(`
        UPDATE complaints 
        SET status = 'RESOLVED', resolution_notes = 'Cleared communal bin area'
        WHERE id = $1
        RETURNING status, resolution_timestamp, resolution_notes
      `, [complaintId]);

      assert.strictEqual(resolvedRows[0].status, 'RESOLVED');
      assert.ok(resolvedRows[0].resolution_timestamp !== null, 'resolution_timestamp must be automatically set');
      assert.strictEqual(resolvedRows[0].resolution_notes, 'Cleared communal bin area');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('5. Enforces cross-tenant reference integrity on locality and property', async () => {
    const client = await runtimePool.connect();
    try {
      const { rows: tenants } = await client.query(
        "SELECT id FROM tenants WHERE is_demo = TRUE ORDER BY slug ASC LIMIT 2"
      );
      assert.ok(tenants.length >= 2, 'Need 2 tenants to test cross-tenant foreign key integrity');
      const tenant1 = tenants[0].id;
      const tenant2 = tenants[1].id;

      // Obtain Locality 2 under Tenant 2 context
      let locality2Id = '';
      await withTenantTransaction(tenant2, async (t2Client) => {
        const { rows: t2Localities } = await t2Client.query(
          'SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1',
          [tenant2]
        );
        locality2Id = t2Localities[0].id;
      });

      // Obtain Citizen 1 under Tenant 1 context
      let citizen1Id = '';
      await withTenantTransaction(tenant1, async (t1Client) => {
        const { rows: citizens } = await t1Client.query(`
          SELECT u.id FROM users u
          JOIN user_tenant_memberships m ON u.id = m.user_id
          WHERE m.tenant_id = $1 LIMIT 1
        `, [tenant1]);
        citizen1Id = citizens[0].id;
      });

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenant1]);

      // Attempt inserting under Tenant 1 using Locality 2 (belongs to Tenant 2) -> Must fail
      await client.query('SAVEPOINT sp_loc_mismatch');
      let localityMismatchCaught = false;
      try {
        await client.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, description
          ) VALUES ($1, $2, $3, 'MISSED_PICKUP', 'Cross locality attempt')
        `, [tenant1, citizen1Id, locality2Id]);
      } catch (err: any) {
        localityMismatchCaught = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_loc_mismatch');
        assert.ok(
          err.message.includes('TENANT_MISMATCH') || err.message.includes('INVALID_LOCALITY'),
          'Trigger must detect tenant mismatch between locality and complaint'
        );
      }
      assert.strictEqual(localityMismatchCaught, true, 'Cross-tenant locality reference must be rejected');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('6. Enforces citizen ownership and privacy boundaries under RLS', async () => {
    const client = await runtimePool.connect();
    try {
      const { rows: tenants } = await client.query("SELECT id FROM tenants WHERE is_demo = TRUE ORDER BY slug ASC LIMIT 1");
      const tenantId = tenants[0].id;

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

      const { rows: localities } = await client.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [tenantId]);
      const localityId = localities[0].id;

      // Seed/retrieve Citizen 1
      const { rows: c1Rows } = await client.query(`
        SELECT u.id FROM users u
        JOIN user_tenant_memberships m ON u.id = m.user_id
        JOIN user_roles r ON m.role_id = r.id
        WHERE m.tenant_id = $1 AND r.role_name = 'CITIZEN'
        LIMIT 1
      `, [tenantId]);
      const citizen1Id = c1Rows[0].id;

      // Create a temporary Citizen 2 in the same tenant for privacy boundary validation
      const citizen2Id = '22222222-2222-2222-2222-222222222222';
      await client.query(`
        INSERT INTO users (id, mobile_number, password_hash, full_name, is_active)
        VALUES ($1, '+919800000002', 'hash_test', 'Test Citizen Two', TRUE)
        ON CONFLICT (id) DO NOTHING
      `, [citizen2Id]);
      const { rows: citizenRole } = await client.query("SELECT id FROM user_roles WHERE role_name = 'CITIZEN'");
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, TRUE)
        ON CONFLICT (user_id, tenant_id) DO NOTHING
      `, [citizen2Id, tenantId, citizenRole[0].id]);

      // 6.1 Create complaint for Citizen 1
      const { rows: c1Complaint } = await client.query(`
        INSERT INTO complaints (
          tenant_id, citizen_user_id, locality_id, category, priority, description
        ) VALUES ($1, $2, $3, 'MISSED_PICKUP', 'MEDIUM', 'Citizen 1 personal complaint')
        RETURNING id
      `, [tenantId, citizen1Id, localityId]);
      const c1Id = c1Complaint[0].id;

      // 6.2 Create complaint for Citizen 2
      const { rows: c2Complaint } = await client.query(`
        INSERT INTO complaints (
          tenant_id, citizen_user_id, locality_id, category, priority, description
        ) VALUES ($1, $2, $3, 'OVERFLOWING_BIN', 'HIGH', 'Citizen 2 personal complaint')
        RETURNING id
      `, [tenantId, citizen2Id, localityId]);
      const c2Id = c2Complaint[0].id;

      // 6.3 Set context as Citizen 1
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [citizen1Id]);
      await client.query(`SELECT set_config('app.current_user_role', 'CITIZEN', true)`);

      // Citizen 1 can see their own complaint
      const { rows: c1Visible } = await client.query('SELECT id, description FROM complaints WHERE id = $1', [c1Id]);
      assert.strictEqual(c1Visible.length, 1, 'Citizen 1 must be able to read own complaint');

      // Citizen 1 CANNOT see Citizen 2's complaint (RLS returns 0 rows)
      const { rows: c2Hidden } = await client.query('SELECT id FROM complaints WHERE id = $1', [c2Id]);
      assert.strictEqual(c2Hidden.length, 0, 'RLS must block Citizen 1 from reading Citizen 2 complaint');

      // 6.4 Citizen 1 cannot submit complaint under Citizen 2 ID
      await client.query('SAVEPOINT sp_citizen_impersonate');
      let insertBlocked = false;
      try {
        await client.query(`
          INSERT INTO complaints (
            tenant_id, citizen_user_id, locality_id, category, description
          ) VALUES ($1, $2, $3, 'DAMAGED_BIN', 'Fraudulent submission')
        `, [tenantId, citizen2Id, localityId]);
      } catch (err: any) {
        insertBlocked = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_citizen_impersonate');
        assert.ok(
          err.message.includes('violates row-level security policy') || err.code === '42501',
          'Citizen submitting for another citizen must violate RLS insert policy'
        );
      }
      assert.strictEqual(insertBlocked, true, 'Citizen must not insert complaint for another user');

      // 6.5 Citizen 1 cannot update complaint status
      await client.query('SAVEPOINT sp_citizen_update');
      const updateResult = await client.query(
        "UPDATE complaints SET status = 'RESOLVED' WHERE id = $1",
        [c1Id]
      );
      assert.strictEqual(updateResult.rowCount, 0, 'Citizen must not be permitted to update complaint status');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('7. Enforces staff cross-tenant isolation and allows staff triage within tenant', async () => {
    const client = await runtimePool.connect();
    try {
      const { rows: tenants } = await client.query(
        "SELECT id FROM tenants WHERE is_demo = TRUE ORDER BY slug ASC LIMIT 2"
      );
      const tenant1 = tenants[0].id;
      const tenant2 = tenants[1].id;

      // Obtain localities and citizens for both tenants
      let t1LocId = '';
      let c1UserId = '';
      await withTenantTransaction(tenant1, async (t1Client) => {
        const loc = await t1Client.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [tenant1]);
        t1LocId = loc.rows[0].id;
        const cit = await t1Client.query(`
          SELECT u.id FROM users u JOIN user_tenant_memberships m ON u.id = m.user_id WHERE m.tenant_id = $1 LIMIT 1
        `, [tenant1]);
        c1UserId = cit.rows[0].id;
      });

      let t2LocId = '';
      let c2UserId = '';
      await withTenantTransaction(tenant2, async (t2Client) => {
        const loc = await t2Client.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [tenant2]);
        t2LocId = loc.rows[0].id;
        const cit = await t2Client.query(`
          SELECT u.id FROM users u JOIN user_tenant_memberships m ON u.id = m.user_id WHERE m.tenant_id = $1 LIMIT 1
        `, [tenant2]);
        c2UserId = cit.rows[0].id;
      });

      // Insert 1 complaint in Tenant 1 and 1 in Tenant 2
      let t1ComplaintId = '';
      await withTenantTransaction(tenant1, async (t1Client) => {
        const { rows } = await t1Client.query(`
          INSERT INTO complaints (tenant_id, citizen_user_id, locality_id, category, description)
          VALUES ($1, $2, $3, 'MISSED_PICKUP', 'T1 Complaint') RETURNING id
        `, [tenant1, c1UserId, t1LocId]);
        t1ComplaintId = rows[0].id;
      });

      let t2ComplaintId = '';
      await withTenantTransaction(tenant2, async (t2Client) => {
        const { rows } = await t2Client.query(`
          INSERT INTO complaints (tenant_id, citizen_user_id, locality_id, category, description)
          VALUES ($1, $2, $3, 'OVERFLOWING_BIN', 'T2 Complaint') RETURNING id
        `, [tenant2, c2UserId, t2LocId]);
        t2ComplaintId = rows[0].id;
      });

      // 7.1 Under Tenant 1 context as MUNICIPAL_ADMIN
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenant1]);
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      // Admin 1 can see Tenant 1 complaint
      const { rows: t1StaffVisible } = await client.query('SELECT id FROM complaints WHERE id = $1', [t1ComplaintId]);
      assert.strictEqual(t1StaffVisible.length, 1, 'Staff must see complaints in their tenant');

      // Admin 1 CANNOT see Tenant 2 complaint
      const { rows: t2StaffHidden } = await client.query('SELECT id FROM complaints WHERE id = $1', [t2ComplaintId]);
      assert.strictEqual(t2StaffHidden.length, 0, 'RLS must prevent staff from seeing other tenant complaints');

      // Admin 1 can update status and assign supervisor in Tenant 1
      const updateRes = await client.query(`
        UPDATE complaints 
        SET status = 'IN_PROGRESS', resolution_notes = 'Dispatched truck'
        WHERE id = $1
      `, [t1ComplaintId]);
      assert.strictEqual(updateRes.rowCount, 1, 'Staff must be able to update complaint status in own tenant');

      // Admin 1 CANNOT update complaint in Tenant 2
      const updateCrossRes = await client.query(`
        UPDATE complaints 
        SET status = 'RESOLVED'
        WHERE id = $1
      `, [t2ComplaintId]);
      assert.strictEqual(updateCrossRes.rowCount, 0, 'RLS must prevent cross-tenant complaint updates');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('8. Returns zero rows when app.current_tenant_id is missing or empty', async () => {
    const client = await runtimePool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', '', true)`);
      const { rows: emptyTenantRows } = await client.query('SELECT id FROM complaints');
      assert.strictEqual(emptyTenantRows.length, 0, 'Empty tenant context must yield 0 rows under RLS');
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
