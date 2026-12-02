# Phase 9K.9F — Disposable PostgreSQL Recovery Drill Preflight Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9F
**Document Type:** Preflight Inspection & Isolated Drill Topology Specification
**Status:** Preflight Checks Completed — Verdict: **READY FOR OPERATOR APPROVAL**

---

## 1. Executive Summary & Safety Invariants

In strict adherence to project constraints and preflight instructions:
- **Zero database instances were started, initialized, or contacted during this phase.**
- **Zero databases were created, dropped, modified, or restored.**
- **Zero changes were made to system or user PATH, environment variables, or registry.**
- **Zero modifications were made to application source, tests, migrations, or dependencies.**
- **Preserved Safety Invariants:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- **GAP-05 Status:** Remains **OPEN / NOT VERIFIED** (until the drill is approved and successfully executed).

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ PREFLIGHT VERDICT                                                               │
├─────────────────────────────────────────────────────────────────────────────────┤
│ Tooling Compatibility:   VERIFIED (PostgreSQL 18.6 client -> 18.4 server)       │
│ Client Binaries:         VERIFIED (pg_dump, pg_restore, psql all exit 0)        │
│ Server Binaries:         VERIFIED (postgres, initdb, pg_ctl present)            │
│ Recovery Scripts:        VERIFIED (strict mode, atomic locks, SHA-256 checks)   │
│ Topology Isolation:      DESIGNED (Dedicated port 5433, disposable cluster)     │
│ Final Preflight Verdict: READY FOR OPERATOR APPROVAL                            │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Tooling and Server Version Verification

Explicit version checks were executed without relying on system PATH lookup:

### 2.1 Verified Client Utilities (`C:\tools\pgsql-18\pgsql\bin\`)
| Executable Path | Version Check Command | Exit Code | Stdout Output |
| :--- | :--- | :---: | :--- |
| `C:\tools\pgsql-18\pgsql\bin\pg_dump.exe` | `pg_dump.exe --version` | `0` | `pg_dump (PostgreSQL) 18.6` |
| `C:\tools\pgsql-18\pgsql\bin\pg_restore.exe` | `pg_restore.exe --version` | `0` | `pg_restore (PostgreSQL) 18.6` |
| `C:\tools\pgsql-18\pgsql\bin\psql.exe` | `psql.exe --version` | `0` | `psql (PostgreSQL) 18.6` |

*Compatibility Note:* PostgreSQL client utilities (v18.6) connecting to an older or equal minor server engine (v18.4) is officially supported by PostgreSQL. (This permanently resolves the version mismatch failure identified in Phase 9K.9A where `pg_dump` 16.x failed against server 18.4).

### 2.2 Embedded Server Engine (`node_modules/@embedded-postgres/`)
| Component | Binary Path | Exit Code | Version Output |
| :--- | :--- | :---: | :--- |
| **Server Engine** | `D:\project\node_modules\@embedded-postgres\windows-x64\native\bin\postgres.exe` | `0` | `postgres (PostgreSQL) 18.4` |
| **Cluster Init** | `D:\project\node_modules\@embedded-postgres\windows-x64\native\bin\initdb.exe` | — | Present (246,784 bytes) |
| **Server Control**| `D:\project\node_modules\@embedded-postgres\windows-x64\native\bin\pg_ctl.exe` | — | Present (133,120 bytes) |

### 2.3 Filesystem Data Directory State
- **Active Dev Data Directory:** `D:\project\.tmp_dev_pg_5432\` was detected. Inspection revealed a stale `postmaster.pid` referencing a non-existent PID (PID 29144 was verified as an unrelated Chrome process; port 5432 is completely inactive).
- **Isolation Constraint:** To guarantee zero impact on existing local data, the proposed drill **will NOT touch or reuse `.tmp_dev_pg_5432\`**. Instead, a dedicated disposable data directory will be created strictly for the drill.

---

## 3. Recovery Scripts Safety Inspection

Review of `scripts/db-backup.sh` and `scripts/db-restore.sh` confirmed the following actual behaviors and safeguards:

### 3.1 Backup Script (`scripts/db-backup.sh`)
- **CLI Options:** `--host`, `--port`, `--dbname`, `--user`, `--output-dir`, `--prune-days`, `-h/--help`.
- **Credential Handling:** Passwords accepted *only* via `DB_ADMIN_PASSWORD`, `DB_MIGRATION_PASSWORD`, or `PGPASSWORD` (never CLI arguments, protecting against process-list sniffing).
- **Concurrency & Locking:** Creates an atomic directory lock (`${OUTPUT_DIR}/.backup_${DB_NAME}.lock`) with PID tracking to prevent concurrent conflicting dumps.
- **Atomic File Promotion:** Dumps into a temporary file `${FINAL_BASENAME}.tmp.$$` and promotes via `mv` only upon a successful exit code from `pg_dump`.
- **Integrity Digest:** Automatically calculates SHA-256 and writes `${FINAL_FILE}.sha256` in standard format.
- **Destructive Capabilities:** **Zero.** `db-backup.sh` is strictly read-only with respect to the source database.

### 3.2 Restore Script (`scripts/db-restore.sh`)
- **CLI Options:** `--backup-file <path>` (mandatory), `--target-db <name>` (mandatory), `--host`, `--port`, `--user`, `--force-destructive-overwrite`, `--verify-only`.
- **Active Database Defense:** Hard-coded guard explicitly halts if `--target-db` matches `waste_management_dev` unless `--force-destructive-overwrite` is supplied:
  ```bash
  [SAFETY_HALT] Target database 'waste_management_dev' matches the active application database.
  [SAFETY_HALT] Overwriting the active database is prohibited by default to protect live records.
  ```
- **Pre-Execution Checksum Enforcement:** Checks that `<backup_file>.sha256` exists and matches the archive's SHA-256 digest *before* opening any connection to PostgreSQL. If the digest mismatches, the script exits immediately with code 1.
- **Role Prerequisites:** Explicitly documents that `pg_dump` does not export cluster-wide roles. Application roles (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) must be provisioned prior to restoration.
- **Restoration Options:** Uses `pg_restore --exit-on-error --no-owner`. Only adds `--clean --if-exists` when `--force-destructive-overwrite` is explicitly specified.

---

## 4. Proposed Isolated Drill Topology

To ensure complete isolation from active development configurations:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ DISPOSABLE DRILL TOPOLOGY (PORT 5433)                                           │
├─────────────────────────────────────────────────────────────────────────────────┤
│                                                                                 │
│   [ C:\tools\pgsql-drill-cluster ]  <-- Ephemeral cluster (Port 5433)            │
│               │                                                                 │
│               ├─ Step 1: Bootstrap roles (waste_dba_admin, etc.)                │
│               ├─ Step 2: Seed synthetic data in [ waste_drill_source ]          │
│               ├─ Step 3: Backup via db-backup.sh -> waste_drill_source_*.pgdump │
│               └─ Step 4: Restore via db-restore.sh -> [ waste_restore_verify ]  │
│                                                                                 │
│   [ D:\project\.tmp_dev_pg_5432 ]   <-- Dev cluster (Port 5432) UNTOUCHED       │
│   [ D:\project\ ]                   <-- Application codebase UNTOUCHED          │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### 4.1 Topology Specifications
1. **Cluster Port:** `5433` (checked via `Get-NetTCPConnection`; verified free and unbound).
2. **Cluster Data Directory:** `C:\tools\pgsql-drill-cluster` (isolated on `C:\tools`, outside `D:\project`).
3. **Database Separation:**
   - **Source DB (Synthetic):** `waste_drill_source`
   - **Target Restore DB:** `waste_restore_verify_20261020`
   - **Active App DB:** `waste_management_dev` (never used or contacted).
4. **Role Provisioning:** Executed via `src/db/bootstrap.sql` against the port 5433 instance to provision `waste_dba_admin`, `waste_migration_user`, and `waste_app_user`.
5. **Session-Only PATH Containment:** Inside a dedicated Git Bash terminal session:
   ```bash
   export PATH="/c/tools/pgsql-18/pgsql/bin:$PATH"
   ```
   No system or registry PATH modifications.
6. **Safe Teardown Protocol:**
   - `pg_ctl.exe stop -D "C:\tools\pgsql-drill-cluster" -m immediate`
   - Remove `C:\tools\pgsql-drill-cluster`
   - Remove temporary backup artifacts from `D:\project\backups\waste_drill_source_*`

---

## 5. Schema-Aware Read-Only Recovery Verification Checks

To validate that the restored database is fully functional, complete, and uncorrupted, the drill will execute the following concrete schema checks against the restored database (`waste_restore_verify_20261020`):

### 5.1 Migration Completeness Check
Verify that all 9 migrations from `src/db/migrations/` were restored and recorded:
```sql
SELECT count(*) AS total_migrations,
       array_agg(name ORDER BY id ASC) AS applied_migrations
FROM schema_migrations;
```
*Pass Criteria:* `total_migrations = 9`, including `008_ledger_hardening_and_monthly_billing.sql` and `009_direct_driver_payments.sql`.

### 5.2 Schema and Table Presence Check
Verify that all essential core and financial tables exist as public base tables:
```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;
```
*Pass Criteria:* Table list includes `tenants`, `municipalities`, `wards`, `localities`, `user_tenant_memberships`, `users`, `properties`, `assessment_rates`, `chart_of_accounts`, `journal_entries`, `journal_entry_lines`, `vehicles`, `vehicle_telemetry`, `waste_collections`, `bills`, `payment_transactions`, `financial_audit_logs`, `driver_cash_collections`.

### 5.3 Row-Level Security (RLS) Policy Verification
Verify that RLS is active and forced on tenant tables per `004_roles_and_rls.sql` and `008_ledger_hardening_and_monthly_billing.sql`:
```sql
SELECT tablename, rowsecurity, (
    SELECT count(*) FROM pg_policies p WHERE p.tablename = t.tablename
) AS policy_count
FROM pg_tables t
WHERE schemaname = 'public'
  AND tablename IN ('municipalities', 'wards', 'localities', 'properties', 'chart_of_accounts', 'journal_entries', 'journal_entry_lines', 'bills')
ORDER BY tablename;
```
*Pass Criteria:* `rowsecurity = true` and `policy_count >= 1` for all listed tables.

### 5.4 Database Role Privileges Verification
Verify that the tripartite roles exist and maintain strict least-privilege constraints per `src/db/bootstrap.sql`:
```sql
SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls
FROM pg_roles
WHERE rolname IN ('waste_dba_admin', 'waste_migration_user', 'waste_app_user')
ORDER BY rolname;
```
*Pass Criteria:* `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false` across all three application roles.

### 5.5 Tenant Isolation Verification
Verify that unprivileged queries are strictly filtered by `app.current_tenant_id`:
```sql
BEGIN;
SET LOCAL ROLE waste_app_user;
SET LOCAL app.current_tenant_id = '00000000-0000-0000-0000-000000000001';
SELECT count(*) AS tenant_1_records FROM municipalities;
SET LOCAL app.current_tenant_id = '00000000-0000-0000-0000-000000000002';
SELECT count(*) AS tenant_2_records FROM municipalities;
ROLLBACK;
```
*Pass Criteria:* Queries execute without permission error and isolate tenant rows cleanly.

### 5.6 General Ledger Mathematical Balance Invariant
Verify that the fundamental accounting equation ($\sum \text{Debits} = \sum \text{Credits}$) holds across all restored journal entries per `002_accounting_ledger.sql`:
```sql
SELECT
    tenant_id,
    COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_minor_units ELSE 0 END), 0) AS total_debits,
    COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount_minor_units ELSE 0 END), 0) AS total_credits,
    COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_minor_units ELSE -amount_minor_units END), 0) AS net_imbalance
FROM journal_entry_lines
GROUP BY tenant_id;
```
*Pass Criteria:* `net_imbalance = 0` for all tenants.

### 5.7 Source-to-Target Data Parity Verification
Compare record counts between `waste_drill_source` and `waste_restore_verify_20261020` across core domain tables:
```sql
SELECT 'tenants' AS entity, count(*) AS row_count FROM tenants
UNION ALL SELECT 'municipalities', count(*) FROM municipalities
UNION ALL SELECT 'users', count(*) FROM users
UNION ALL SELECT 'properties', count(*) FROM properties
UNION ALL SELECT 'bills', count(*) FROM bills
UNION ALL SELECT 'journal_entries', count(*) FROM journal_entries
UNION ALL SELECT 'journal_entry_lines', count(*) FROM journal_entry_lines;
```
*Pass Criteria:* Exact parity between source database before backup and restored database after restore.

---

## 6. Blockers, Prerequisites & Risk Analysis

| Risk / Prerequisite | Severity | Mitigation Strategy | Status |
| :--- | :---: | :--- | :---: |
| **Client / Server Version Mismatch** | Low | `pg_dump` 18.6 natively supports backing up PostgreSQL 18.4 server. | **RESOLVED** |
| **Missing Runtime DLLs** | Low | All 29 required DLLs exist in `C:\tools\pgsql-18\pgsql\bin\`; version checks ran with exit code 0. | **RESOLVED** |
| **Port 5432 Collision** | Medium | Disposable cluster will run on port **5433**, leaving port 5432 completely untouched. | **RESOLVED** |
| **Database Overwrite Risk** | High | `db-restore.sh` enforces explicit target database name and forbids `waste_management_dev`. Target is set to `waste_restore_verify_20261020`. | **RESOLVED** |
| **Global Environment Mutation** | Medium | Client tools are accessed either via explicit full path or via session-scoped `export PATH` in Git Bash. | **RESOLVED** |
| **Stale PID file in `.tmp_dev_pg_5432`** | Low | The drill uses an entirely fresh cluster directory (`C:\tools\pgsql-drill-cluster`), completely bypassing the old directory. | **RESOLVED** |

---

## 7. Operational Recommendation & Verdict

### Verdict: READY FOR OPERATOR APPROVAL

All technical, tooling, cryptographic, and procedural prerequisites have been thoroughly verified. No blockers exist.

### Proposed Execution Phase: Phase 9K.9G (Operational Recovery Drill)
Upon receiving explicit operator approval, the following sequence will be executed:
1. Initialize disposable PostgreSQL 18.4 cluster in `C:\tools\pgsql-drill-cluster` on port `5433`.
2. Start the disposable server.
3. Run `src/db/bootstrap.sql` to provision roles and create `waste_drill_source`.
4. Apply migrations 001–009 and seed synthetic test data into `waste_drill_source`.
5. Execute `scripts/db-backup.sh` against `waste_drill_source` (verifying `.pgdump` and `.sha256`).
6. Execute `scripts/db-restore.sh` into `waste_restore_verify_20261020` (verifying checksum preflight, restore execution, and security guards).
7. Execute all 7 read-only schema and ledger integrity queries against the restored database.
8. Stop the disposable cluster and clean up temporary cluster files.
9. Deliver full evidence report and close **GAP-05**.
