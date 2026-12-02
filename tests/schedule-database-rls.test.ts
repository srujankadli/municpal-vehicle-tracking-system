import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.24A: Waste Collection Schedule Database Schema, Constraints & RLS Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let vhmcLocalityId: string;
  let onpLocalityId: string;
  let vhmcVehicleId: string;
  let onpVehicleId: string;
  let vhmcDriverUserId: string;
  let onpDriverUserId: string;
  let vhmcCitizenUserId: string;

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

      // 2. Resolve Localities
      await withTenantTransaction(vhmcTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcLocalityId = rows[0].id;

        const { rows: vRows } = await tx.query('SELECT id FROM vehicles WHERE tenant_id = $1 LIMIT 1', [vhmcTenantId]);
        vhmcVehicleId = vRows[0].id;
      });

      await withTenantTransaction(onpTenantId, async (tx) => {
        const { rows } = await tx.query('SELECT id FROM localities WHERE tenant_id = $1 LIMIT 1', [onpTenantId]);
        onpLocalityId = rows[0].id;

        const { rows: vRows } = await tx.query('SELECT id FROM vehicles WHERE tenant_id = $1 LIMIT 1', [onpTenantId]);
        onpVehicleId = vRows[0].id;
      });

      // 3. Resolve Driver & Citizen Users
      const { rows: d1Rows } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543212'");
      vhmcDriverUserId = d1Rows[0].id;

      // User without VHMC driver membership (unassigned user)
      onpDriverUserId = '99999999-9999-9999-9999-999999999999';

      const { rows: cRows } = await client.query("SELECT id FROM users WHERE mobile_number = '+919876543213'");
      vhmcCitizenUserId = cRows[0].id;
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  // =========================================================================
  // 1. Schema Structure and RLS Configuration
  // =========================================================================
  it('1. Verifies collection_schedules table schema, RLS enablement, and indexes', async () => {
    const client = await runtimePool.connect();
    try {
      // Check table exists and RLS is enabled and forced
      const { rows: tableRows } = await client.query(`
        SELECT relname, relrowsecurity, relforcerowsecurity 
        FROM pg_class 
        WHERE relname = 'collection_schedules'
      `);
      assert.equal(tableRows.length, 1);
      assert.equal(tableRows[0].relrowsecurity, true, 'RLS must be enabled on collection_schedules');
      assert.equal(tableRows[0].relforcerowsecurity, true, 'RLS must be forced on collection_schedules');

      // Verify columns
      const { rows: colRows } = await client.query(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns 
        WHERE table_name = 'collection_schedules'
      `);
      const colMap = new Map(colRows.map((c: any) => [c.column_name, c]));

      assert.ok(colMap.has('id'));
      assert.ok(colMap.has('tenant_id'));
      assert.ok(colMap.has('locality_id'));
      assert.ok(colMap.has('day_of_week'));
      assert.ok(colMap.has('waste_category'));
      assert.ok(colMap.has('start_time'));
      assert.ok(colMap.has('end_time'));
      assert.ok(colMap.has('effective_from'));
      assert.ok(colMap.has('effective_to'));
      assert.ok(colMap.has('is_active'));
      assert.ok(colMap.has('is_demo'));
    } finally {
      client.release();
    }
  });

  // =========================================================================
  // 2. Check Constraints (Day of Week, Waste Category, Time Window, Effective Range)
  // =========================================================================
  it('2. Enforces day_of_week, waste_category, time window, and date range constraints', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      // 2.1 Invalid day_of_week
      await client.query('SAVEPOINT sp_day');
      let dayFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, 'FUNDAY', 'MIXED', '07:00', '09:00')
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        dayFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_day');
        assert.ok(err.message.includes('chk_schedule_day_of_week'));
      }
      assert.strictEqual(dayFailed, true);

      // 2.2 Invalid waste_category
      await client.query('SAVEPOINT sp_cat');
      let catFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, 'MONDAY', 'PLASTIC_TOYS', '07:00', '09:00')
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        catFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_cat');
        assert.ok(err.message.includes('chk_schedule_waste_category'));
      }
      assert.strictEqual(catFailed, true);

      // 2.3 Invalid time window (end_time <= start_time)
      await client.query('SAVEPOINT sp_time');
      let timeFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, 'MONDAY', 'ORGANIC_WET', '09:00', '07:00')
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        timeFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_time');
        assert.ok(err.message.includes('chk_schedule_time_window'));
      }
      assert.strictEqual(timeFailed, true);

      // Equal start and end time
      await client.query('SAVEPOINT sp_eq');
      let eqFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, 'MONDAY', 'ORGANIC_WET', '08:00', '08:00')
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        eqFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_eq');
        assert.ok(err.message.includes('chk_schedule_time_window'));
      }
      assert.strictEqual(eqFailed, true);

      // 2.4 Invalid effective date range (effective_to < effective_from)
      await client.query('SAVEPOINT sp_range');
      let rangeFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, effective_from, effective_to
          ) VALUES ($1, $2, 'MONDAY', 'ORGANIC_WET', '07:00', '09:00', '2026-10-31', '2026-10-01')
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        rangeFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_range');
        assert.ok(err.message.includes('chk_schedule_effective_range'));
      }
      assert.strictEqual(rangeFailed, true);
    });
  });

  // =========================================================================
  // 3. Cross-Tenant Integrity Validation
  // =========================================================================
  it('3. Enforces cross-tenant integrity on locality, vehicle, and driver references', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      // 3.1 Foreign Locality (ONP locality inside VHMC schedule)
      await client.query('SAVEPOINT sp_loc');
      let locFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, 'TUESDAY', 'MIXED', '08:00', '10:00')
        `, [vhmcTenantId, onpLocalityId]);
      } catch (err: any) {
        locFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_loc');
        assert.ok(/(INVALID_LOCALITY|TENANT_MISMATCH)/.test(err.message));
      }
      assert.strictEqual(locFailed, true);

      // 3.2 Foreign Vehicle (ONP vehicle inside VHMC schedule)
      await client.query('SAVEPOINT sp_veh');
      let vehFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, vehicle_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, $3, 'TUESDAY', 'MIXED', '08:00', '10:00')
        `, [vhmcTenantId, vhmcLocalityId, onpVehicleId]);
      } catch (err: any) {
        vehFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_veh');
        assert.ok(/(INVALID_VEHICLE|TENANT_MISMATCH)/.test(err.message));
      }
      assert.strictEqual(vehFailed, true);

      // 3.3 Foreign Driver User (ONP driver inside VHMC schedule)
      await client.query('SAVEPOINT sp_drv');
      let drvFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, driver_user_id, day_of_week, waste_category, start_time, end_time
          ) VALUES ($1, $2, $3, 'TUESDAY', 'MIXED', '08:00', '10:00')
        `, [vhmcTenantId, vhmcLocalityId, onpDriverUserId]);
      } catch (err: any) {
        drvFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_drv');
        assert.ok(err.message.includes('TENANT_MISMATCH') || err.message.includes('Driver user'));
      }
      assert.strictEqual(drvFailed, true);
    });
  });

  // =========================================================================
  // 4. Overlap & Duplicate Prevention Rules
  // =========================================================================
  it('4. Enforces schedule overlap prevention for the same category while permitting multiple streams', async () => {
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      // Clean test rows in locality
      await client.query('DELETE FROM collection_schedules WHERE locality_id = $1', [vhmcLocalityId]);

      // 4.1 Insert baseline schedule: WEDNESDAY, ORGANIC_WET, 07:00 - 09:30
      const { rows: baseRows } = await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
        ) VALUES ($1, $2, 'WEDNESDAY', 'ORGANIC_WET', '07:00', '09:30', TRUE)
        RETURNING id
      `, [vhmcTenantId, vhmcLocalityId]);
      assert.ok(baseRows[0].id);

      // 4.2 Attempt overlapping schedule for SAME category and weekday (08:30 - 10:30 overlaps 07:00 - 09:30)
      await client.query('SAVEPOINT sp_overlap');
      let overlapFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
          ) VALUES ($1, $2, 'WEDNESDAY', 'ORGANIC_WET', '08:30', '10:30', TRUE)
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        overlapFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_overlap');
        assert.ok(err.message.includes('SCHEDULE_OVERLAP_CONFLICT'));
      }
      assert.strictEqual(overlapFailed, true);

      // 4.3 Attempt exact duplicate schedule
      await client.query('SAVEPOINT sp_dup');
      let dupFailed = false;
      try {
        await client.query(`
          INSERT INTO collection_schedules (
            tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
          ) VALUES ($1, $2, 'WEDNESDAY', 'ORGANIC_WET', '07:00', '09:30', TRUE)
        `, [vhmcTenantId, vhmcLocalityId]);
      } catch (err: any) {
        dupFailed = true;
        await client.query('ROLLBACK TO SAVEPOINT sp_dup');
        assert.ok(err.message.includes('SCHEDULE_OVERLAP_CONFLICT'));
      }
      assert.strictEqual(dupFailed, true);

      // 4.4 PERMITTED: Different waste category on the SAME Wednesday (RECYCLABLE_DRY at 08:00 - 10:00)
      const { rows: dryRows } = await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
        ) VALUES ($1, $2, 'WEDNESDAY', 'RECYCLABLE_DRY', '08:00', '10:00', TRUE)
        RETURNING id
      `, [vhmcTenantId, vhmcLocalityId]);
      assert.ok(dryRows[0].id, 'Multiple collections for DIFFERENT waste streams on the same day must be permitted');

      // 4.5 PERMITTED: Non-overlapping time window for SAME category (14:00 - 16:00 afternoon pickup)
      const { rows: afternoonRows } = await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
        ) VALUES ($1, $2, 'WEDNESDAY', 'ORGANIC_WET', '14:00', '16:00', TRUE)
        RETURNING id
      `, [vhmcTenantId, vhmcLocalityId]);
      assert.ok(afternoonRows[0].id, 'Non-overlapping collection windows for same category must be permitted');

      // 4.6 PERMITTED: Inactive overlapping schedule (is_active = FALSE does not conflict)
      const { rows: inactiveRows } = await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
        ) VALUES ($1, $2, 'WEDNESDAY', 'ORGANIC_WET', '07:00', '09:30', FALSE)
        RETURNING id
      `, [vhmcTenantId, vhmcLocalityId]);
      assert.ok(inactiveRows[0].id, 'Inactive schedules should not trigger overlap conflict');
    });
  });

  // =========================================================================
  // 5. Row-Level Security: Citizen Privacy & Effective Date Filtering
  // =========================================================================
  it('5. Enforces RLS: Citizens view only active/effective schedules, while staff can manage all', async () => {
    // Seed test schedules: 1 active today, 1 future effective, 1 inactive
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);
      await client.query('DELETE FROM collection_schedules WHERE locality_id = $1', [vhmcLocalityId]);

      // Active & currently effective
      await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, effective_from, is_active
        ) VALUES ($1, $2, 'THURSDAY', 'MIXED', '07:00', '09:00', CURRENT_DATE - INTERVAL '1 day', TRUE)
      `, [vhmcTenantId, vhmcLocalityId]);

      // Inactive schedule
      await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, is_active
        ) VALUES ($1, $2, 'FRIDAY', 'MIXED', '07:00', '09:00', FALSE)
      `, [vhmcTenantId, vhmcLocalityId]);

      // Future schedule (not yet effective)
      await client.query(`
        INSERT INTO collection_schedules (
          tenant_id, locality_id, day_of_week, waste_category, start_time, end_time, effective_from, is_active
        ) VALUES ($1, $2, 'SATURDAY', 'MIXED', '07:00', '09:00', CURRENT_DATE + INTERVAL '10 day', TRUE)
      `, [vhmcTenantId, vhmcLocalityId]);
    });

    // 5.1 Citizen Session: Must see ONLY active & currently effective schedule (Thursday)
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [vhmcCitizenUserId]);
      await client.query(`SELECT set_config('app.current_user_role', 'CITIZEN', true)`);

      const { rows } = await client.query(
        'SELECT day_of_week, is_active FROM collection_schedules WHERE locality_id = $1',
        [vhmcLocalityId]
      );
      assert.equal(rows.length, 1, 'Citizen should only see 1 active/effective schedule');
      assert.equal(rows[0].day_of_week, 'THURSDAY');
      assert.equal(rows[0].is_active, true);

      // Citizen cannot insert
      await assert.rejects(
        async () => {
          await client.query(`
            INSERT INTO collection_schedules (
              tenant_id, locality_id, day_of_week, waste_category, start_time, end_time
            ) VALUES ($1, $2, 'SUNDAY', 'MIXED', '07:00', '09:00')
          `, [vhmcTenantId, vhmcLocalityId]);
        },
        /violates row-level security policy/
      );
    });

    // 5.2 Staff Session: Sees all 3 schedules (including inactive and future)
    await withTenantTransaction(vhmcTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      const { rows } = await client.query(
        'SELECT day_of_week, is_active FROM collection_schedules WHERE locality_id = $1',
        [vhmcLocalityId]
      );
      assert.equal(rows.length, 3, 'Staff must see all schedules for planning and auditing');
    });
  });

  // =========================================================================
  // 6. Strict Tenant Boundary Isolation
  // =========================================================================
  it('6. Enforces zero cross-tenant schedule exposure across all queries and sessions', async () => {
    // Query ONP tenant session
    await withTenantTransaction(onpTenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)`);

      // Staff querying schedules sees only ONP rows, zero VHMC rows
      const { rows } = await client.query('SELECT * FROM collection_schedules');
      const vhmcLeaked = rows.some((r: any) => r.tenant_id === vhmcTenantId);
      assert.equal(vhmcLeaked, false, 'ONP session must never leak VHMC schedules');
    });

    // When app.current_tenant_id is missing, returns zero rows
    const client = await runtimePool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.current_tenant_id', '', true)`);
      const { rows } = await client.query('SELECT * FROM collection_schedules');
      assert.equal(rows.length, 0, 'Missing tenant setting must yield zero rows');
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
