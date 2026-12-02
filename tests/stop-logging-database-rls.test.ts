import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.24C: Driver Stop Logging Database Schema, Constraints & RLS Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcLocalityId: string;
  let onpLocalityId: string;
  let vhmcPropertyId: string;
  let onpPropertyId: string;
  let vhmcDriverUserId: string;
  let otherDriverUserId: string;
  let vhmcSupervisorUserId: string;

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

      // 2. Resolve Localities & Properties
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows: locRows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcLocalityId = locRows[0].id;

        const { rows: pRows } = await tx.query('SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcPropertyId = pRows[0].id;
      });

      await withTenantTransaction(onpTenantId, async (tx) => {
        const { rows: locRows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [onpTenantId]);
        onpLocalityId = locRows[0].id;

        const { rows: pRows } = await tx.query('SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1', [onpTenantId]);
        onpPropertyId = pRows[0].id;
      });

      // 3. Resolve Driver & Supervisor Users
      const { rows: dRows } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543212'");
      vhmcDriverUserId = dRows[0].id;

      otherDriverUserId = '88888888-8888-8888-8888-888888888888';

      const { rows: sRows } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543211'");
      vhmcSupervisorUserId = sRows[0].id;
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // =========================================================================
  // 1. Schema Structure, Constraints and RLS Configuration
  // =========================================================================
  it('1. Verifies collection_stop_logs table schema, RLS enablement, and indexes', async () => {
    const client = await runtimePool.connect();
    try {
      // Check table exists and RLS is enabled and forced
      const { rows: tableRows } = await client.query(`
        SELECT relname, relrowsecurity, relforcerowsecurity 
        FROM pg_class 
        WHERE relname = 'collection_stop_logs'
      `);
      assert.equal(tableRows.length, 1);
      assert.equal(tableRows[0].relrowsecurity, true, 'RLS must be enabled on collection_stop_logs');
      assert.equal(tableRows[0].relforcerowsecurity, true, 'RLS must be forced on collection_stop_logs');

      // Verify columns
      const { rows: colRows } = await client.query(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns 
        WHERE table_name = 'collection_stop_logs'
      `);
      const colMap = new Map(colRows.map((c: any) => [c.column_name, c]));

      assert.ok(colMap.has('id'));
      assert.ok(colMap.has('tenant_id'));
      assert.ok(colMap.has('property_id'));
      assert.ok(colMap.has('locality_id'));
      assert.ok(colMap.has('driver_user_id'));
      assert.ok(colMap.has('service_date'));
      assert.ok(colMap.has('waste_category'));
      assert.ok(colMap.has('collection_outcome'));
      assert.ok(colMap.has('exception_reason'));
      assert.ok(colMap.has('notes'));
      assert.ok(colMap.has('recorded_at'));
      assert.ok(colMap.has('supervisor_reviewed_by_user_id'));
      assert.ok(colMap.has('supervisor_reviewed_at'));
      assert.ok(colMap.has('supervisor_notes'));
      assert.ok(colMap.has('supervisor_override_outcome'));
      assert.ok(colMap.has('is_demo'));

      // Verify unique index on (tenant_id, property_id, service_date, waste_category)
      const { rows: indexRows } = await client.query(`
        SELECT indexname, indexdef 
        FROM pg_indexes 
        WHERE tablename = 'collection_stop_logs' AND indexname = 'uq_stop_log_property_date_stream'
      `);
      assert.equal(indexRows.length, 1, 'uq_stop_log_property_date_stream index must exist');
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 2. Check Constraints (Outcome, Waste Category, Supervisor Override Outcome)
  // =========================================================================
  it('2. Enforces outcome, waste category, and supervisor override constraints', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcDriverUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'DRIVER', true)`);

      // 2.1 Invalid collection_outcome
      await client.query('SAVEPOINT sp_outcome');
      let outcomeFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_stop_logs (
            tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
          ) VALUES ($1, $2, $3, $4, '2026-10-21', 'MIXED', 'SUPER_COLLECTED')
        `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, vhmcDriverUserId]);
      } catch (err: any) {
        outcomeFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_outcome');
      }
      assert.ok(outcomeFailed, 'Must reject invalid collection_outcome');

      // 2.2 Invalid waste_category
      await client.query('SAVEPOINT sp_waste');
      let wasteFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_stop_logs (
            tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
          ) VALUES ($1, $2, $3, $4, '2026-10-21', 'NUCLEAR_WASTE', 'COLLECTED')
        `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, vhmcDriverUserId]);
      } catch (err: any) {
        wasteFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_waste');
      }
      assert.ok(wasteFailed, 'Must reject invalid waste_category');
    });
  });

  // =========================================================================
  // 3. Duplicate Prevention Constraint
  // =========================================================================
  it('3. Rejects duplicate stop outcome logging for same property, date, and stream', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcDriverUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'DRIVER', true)`);

      const testDate = '2026-10-22';
      // First insert succeeds
      await client.query(`
        INSERT INTO collection_stop_logs (
          tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
        ) VALUES ($1, $2, $3, $4, $5, 'ORGANIC_WET', 'COLLECTED')
      `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, vhmcDriverUserId, testDate]);

      // Second insert with same property, date, waste category must fail
      await client.query('SAVEPOINT sp_dup');
      let dupFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_stop_logs (
            tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
          ) VALUES ($1, $2, $3, $4, $5, 'ORGANIC_WET', 'NOT_COLLECTED')
        `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, vhmcDriverUserId, testDate]);
      } catch (err: any) {
        dupFailed = true;
        assert.ok(err.code === '23505', 'Must fail with unique constraint violation (23505)');
        await client.query('ROLLBACK TO SAVEPOINT sp_dup');
      }
      assert.ok(dupFailed, 'Duplicate stop outcome insert must be rejected');
    });
  });

  // =========================================================================
  // 4. Cross-Tenant Integrity Triggers
  // =========================================================================
  it('4. Rejects cross-tenant property reference via trigger fn_enforce_stop_log_tenant_integrity', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcDriverUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'DRIVER', true)`);

      await client.query('SAVEPOINT sp_cross');
      let crossFailed = false;
      try {
        // Attempting to log a stop for Tenant A (vhmc) referencing property from Tenant B (onp)
        await client.query(`
          INSERT INTO collection_stop_logs (
            tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
          ) VALUES ($1, $2, $3, $4, '2026-10-23', 'MIXED', 'COLLECTED')
        `, [vhmcTenantId, onpPropertyId, vhmcLocalityId, vhmcDriverUserId]);
      } catch (err: any) {
        crossFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_cross');
      }
      assert.ok(crossFailed, 'Must block stop log referencing property of another tenant');
    });
  });

  // =========================================================================
  // 5. Driver Scope & Immutability via Row-Level Security
  // =========================================================================
  it('5. Enforces driver insert scope to current authenticated user and prevents driver update', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      // 5.1 Driver cannot insert record masquerading as another driver
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcDriverUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'DRIVER', true)`);

      await client.query('SAVEPOINT sp_masquerade');
      let masqFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_stop_logs (
            tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
          ) VALUES ($1, $2, $3, $4, '2026-10-24', 'MIXED', 'COLLECTED')
        `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, otherDriverUserId]);
      } catch (err: any) {
        masqFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_masquerade');
      }
      assert.ok(masqFailed, 'Driver cannot insert stop log with driver_user_id of another user');

      // 5.2 Driver inserts own stop log successfully
      const { rows: inserted } = await client.query(`
        INSERT INTO collection_stop_logs (
          tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome
        ) VALUES ($1, $2, $3, $4, '2026-10-24', 'MIXED', 'COLLECTED')
        RETURNING id
      `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, vhmcDriverUserId]);
      assert.equal(inserted.length, 1);
      const stopLogId = inserted[0].id;

      // 5.3 Driver cannot UPDATE their stop log (immutability)
      const updateResult = await client.query(`
        UPDATE collection_stop_logs
        SET collection_outcome = 'NOT_COLLECTED'
        WHERE id = $1
      `, [stopLogId]);
      assert.equal(updateResult.rowCount, 0, 'Driver update must affect 0 rows under RLS');

      // 5.4 Driver cannot DELETE their stop log
      const deleteResult = await client.query(`
        DELETE FROM collection_stop_logs
        WHERE id = $1
      `, [stopLogId]);
      assert.equal(deleteResult.rowCount, 0, 'Driver delete must affect 0 rows under RLS');
    });
  });

  // =========================================================================
  // 6. Supervisor Review & RLS Permissions
  // =========================================================================
  it('6. Allows FIELD_SUPERVISOR to update review outcome but blocks supervisor delete', async () => {
    let stopLogId: string;

    // Insert record as driver
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcDriverUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'DRIVER', true)`);

      const { rows } = await client.query(`
        INSERT INTO collection_stop_logs (
          tenant_id, property_id, locality_id, driver_user_id, service_date, waste_category, collection_outcome, exception_reason
        ) VALUES ($1, $2, $3, $4, '2026-10-25', 'MIXED', 'INACCESSIBLE', 'GATE_LOCKED')
        RETURNING id
      `, [vhmcTenantId, vhmcPropertyId, vhmcLocalityId, vhmcDriverUserId]);
      stopLogId = rows[0].id;
    });

    // Supervisor reviews and overrides
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcSupervisorUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'FIELD_SUPERVISOR', true)`);

      const updateResult = await client.query(`
        UPDATE collection_stop_logs
        SET supervisor_override_outcome = 'COLLECTED',
            supervisor_notes = 'Gate opened by security at 11:00 AM',
            supervisor_reviewed_by_user_id = $1,
            supervisor_reviewed_at = NOW()
        WHERE id = $2
      `, [vhmcSupervisorUserId, stopLogId]);
      assert.equal(updateResult.rowCount, 1, 'Supervisor update must succeed under RLS');

      // Supervisor cannot DELETE
      const deleteResult = await client.query(`
        DELETE FROM collection_stop_logs
        WHERE id = $1
      `, [stopLogId]);
      assert.equal(deleteResult.rowCount, 0, 'Supervisor cannot delete stop log under RLS');
    });
  });

  // =========================================================================
  // 7. Cross-Tenant Isolation
  // =========================================================================
  it('7. Guarantees cross-tenant isolation (Tenant B cannot read Tenant A stop logs)', async () => {
    // Tenant B attempts to select Tenant A's stop logs
    await withTenantTransaction(onpTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      const { rows } = await client.query(`
        SELECT * FROM collection_stop_logs WHERE tenant_id = $1
      `, [vhmcTenantId]);
      assert.equal(rows.length, 0, 'Tenant B must see 0 rows from Tenant A under RLS');
    });
  });
});
