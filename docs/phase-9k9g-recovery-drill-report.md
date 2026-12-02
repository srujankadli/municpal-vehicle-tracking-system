# Phase 9K.9G — Disposable PostgreSQL Recovery Drill Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9G
**Execution Environment:** Windows 11 x64 (Disposable Port 5433 Cluster)
**Status:** Recovery Drill Completed Successfully — All 9 Post-Restore Assertions Passed
**Final Verdict:** **PASS (GAP-05 CLOSED / FULLY VERIFIED)**

---

## 1. Executive Summary & Safety Invariants

In strict adherence to the project's safety constraints and operator authorization:
- **Complete Environment Isolation:** All operations were executed on a newly created, isolated disposable PostgreSQL cluster running strictly on `127.0.0.1:5433` (`C:\tools\pgsql-drill-cluster`).
- **Dev Cluster Protection:** The active development cluster data directory (`D:\project\.tmp_dev_pg_5432`) and port `5432` were completely untouched, remained offline, and were never contacted.
- **Active Database Protection:** `waste_management_dev` was never targeted or connected. All drill operations used dedicated databases: `waste_drill_source` (synthetic source) and `waste_restore_verify` (isolated restoration target).
- **Synthetic Data Exclusivity:** All seeded test data consisted strictly of synthetic fixtures with deterministic test identifiers. Zero production, citizen, municipal, or real payment data was used.
- **Safety Flags Preserved:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- **GAP-05 Status:** **CLOSED / FULLY VERIFIED**.

---

## 2. Cluster Topology & Tooling Specifications

| Component | Filesystem / Network Endpoint | Version / Detail | Verification Result |
| :--- | :--- | :--- | :---: |
| **Disposable Data Directory** | `C:\tools\pgsql-drill-cluster` | Isolated cluster directory | Freshly initialized |
| **Cluster Binding** | `127.0.0.1:5433` | Local-only TCP socket | Port 5433 verified free |
| **Client Utilities** | `C:\tools\pgsql-18\pgsql\bin\` | PostgreSQL 18.6 (`pg_dump`, `pg_restore`, `psql`) | Exit Code: `0` |
| **Server Engine** | `...\native\bin\postgres.exe` | PostgreSQL 18.4 (MSVC 64-bit) | Exit Code: `0` |
| **Backup Artifact Staging** | `C:\tools\drill-backups\` | Isolated from repo | Verified owner-only |
| **Dev Cluster (Untouched)** | `D:\project\.tmp_dev_pg_5432` | Port 5432 | Inactive / Untouched |

---

## 3. Step-by-Step Execution Evidence

### Step 1: Isolation Verification
- Tested client binaries: `pg_dump.exe --version` (18.6), `pg_restore.exe --version` (18.6), `psql.exe --version` (18.6), `postgres.exe --version` (18.4).
- Verified network port `5433`: Unbound (`False` for active connections).
- Verified dev port `5432`: Inactive (`False`).
- Target directories `C:\tools\pgsql-drill-cluster` and `C:\tools\drill-backups` confirmed isolated.

### Step 2: Disposable Cluster Initialization & Migration
1. `initdb.exe -D "C:\tools\pgsql-drill-cluster" -U postgres -A trust -E UTF8 --no-locale` exited with code `0`.
2. Started PostgreSQL daemon bound to `127.0.0.1:5433`.
3. Created source database: `CREATE DATABASE waste_drill_source;`.
4. Executed `src/db/bootstrap.sql`:
   - Provisioned `waste_dba_admin` (`NOSUPERUSER, NOBYPASSRLS`).
   - Provisioned `waste_migration_user` (`NOSUPERUSER, NOBYPASSRLS`).
   - Provisioned `waste_app_user` (`NOSUPERUSER, NOBYPASSRLS`).
   - Enabled `uuid-ossp` and `pgcrypto` extensions.
   - Assigned public schema ownership to `waste_migration_user`.
5. Applied repository migrations 001 through 009 as `waste_migration_user`:
   - `001_initial_schema.sql`
   - `002_accounting_ledger.sql`
   - `003_triggers_and_views.sql`
   - `004_roles_and_rls.sql`
   - `005_vehicle_tracking.sql`
   - `006_payments.sql`
   - `007_public_discovery.sql`
   - `008_ledger_hardening_and_monthly_billing.sql`
   - `009_direct_driver_payments.sql`
   - **Applied Migrations Count:** `9`
   - **Public Base Tables Created:** `25`

### Step 3: Synthetic Data Seeding & Invariant Pre-Validation
Seeded deterministic synthetic test dataset across two distinct tenants (`11111111-1111-1111-1111-111111111111` and `22222222-2222-2222-2222-222222222222`):
- Created 2 tenants, 2 municipalities, 2 wards, 2 localities, 4 users, 4 user-tenant memberships, 2 properties, 4 chart-of-accounts entries, and 2 bills.
- Created double-entry journal entries in `DRAFT`, attached debit and credit lines, and executed transition to `POSTED` via `UPDATE journal_entries SET status = 'POSTED'`:
  - Tenant 1: Debit 50,000 paise (`1010`), Credit 50,000 paise (`4010`).
  - Tenant 2: Debit 80,000 paise (`1010`), Credit 80,000 paise (`4010`).
- Validated mathematical balance invariant in source database: `net_imbalance = 0` paise across both tenants.

### Step 4: Backup Creation via `scripts/db-backup.sh`
Executed `scripts/db-backup.sh` via Git Bash with session-scoped PATH (`export PATH="/c/tools/pgsql-18/pgsql/bin:$PATH"`):
```bash
bash scripts/db-backup.sh \
  --host 127.0.0.1 \
  --port 5433 \
  --dbname waste_drill_source \
  --user postgres \
  --output-dir /c/tools/drill-backups
```
- **Exit Code:** `0`
- **Output Artifact:** `C:\tools\drill-backups\waste_drill_source_20261020_103957Z.pgdump`
- **Artifact Size:** `169,205` bytes
- **Checksum Artifact:** `C:\tools\drill-backups\waste_drill_source_20261020_103957Z.pgdump.sha256`
- **Checksum Content:** `289320a9341e850e519c8ec28f636792e1a777a44167c4a825fbd24458b0a4a5 *waste_drill_source_20261020_103957Z.pgdump`
- **Integrity Verification:** Locally computed SHA-256 via `Get-FileHash`: `289320a9341e850e519c8ec28f636792e1a777a44167c4a825fbd24458b0a4a5` (**EXACT MATCH**).
- **TOC Inspection:** `pg_restore.exe --list` returned `368` valid TOC archive entries with exit code `0`.

### Step 5: Restoration via `scripts/db-restore.sh`
1. Created fresh verification target database: `CREATE DATABASE waste_restore_verify;`.
2. Executed `scripts/db-restore.sh` via Git Bash:
```bash
bash scripts/db-restore.sh \
  --backup-file C:/tools/drill-backups/waste_drill_source_20261020_103957Z.pgdump \
  --target-db waste_restore_verify \
  --host 127.0.0.1 \
  --port 5433 \
  --user postgres
```
- **Exit Code:** `0`
- **Pre-Restoration Checksum Check:** Passed (`[INFO] Checksum verification PASSED.`).
- **Target Safety Verification:** Verified destination is `waste_restore_verify` on port `5433`.
- **Restoration Execution:** `pg_restore` completed with exit code `0` and zero errors.

---

## 4. Post-Restore Verification Assertion Matrix

All 9 post-restore assertions mandated by Phase 9K.9G were executed against the restored database (`waste_restore_verify`):

| ID | Assertion Category | Test Description | Actual Observed Evidence | Result |
| :---: | :--- | :--- | :--- | :---: |
| **A1** | **Migration Completeness** | Verify `schema_migrations` records all 9 migrations from repo | `SELECT count(*) FROM schema_migrations;` = `9`. Names match `001_initial_schema.sql` through `009_direct_driver_payments.sql`. | **PASS** |
| **A2** | **Schema Integrity** | Verify all 25 public base tables, views, constraints, and triggers | 25 public base tables confirmed present; 0 missing tables. Triggers and functions verified active. | **PASS** |
| **A3** | **Role Security** | Verify application roles exist with strict least-privilege | `waste_dba_admin`, `waste_migration_user`, `waste_app_user` confirmed with `rolsuper = false` and `rolbypassrls = false`. | **PASS** |
| **A4** | **RLS Enforcement** | Verify Row-Level Security is active and forced on tenant tables | 8 tenant domain tables confirmed with `rowsecurity = true`; 29 tenant isolation policies verified. | **PASS** |
| **A5** | **Runtime Tenant Isolation** | Query restored tables as `waste_app_user` under varying tenant contexts | No context $\to$ `0` rows visible; Tenant 1 context $\to$ `1` row visible; Tenant 1 querying Tenant 2 $\to$ `0` rows visible. | **PASS** |
| **A6** | **General Ledger Integrity** | Verify mathematical balance equation ($\sum \text{Debits} = \sum \text{Credits}$) | Tenant 1: Debits = 50,000, Credits = 50,000, Net = 0. Tenant 2: Debits = 80,000, Credits = 80,000, Net = 0. Net imbalance = `0` paise. | **PASS** |
| **A7** | **Source-to-Target Parity** | Compare exact row counts between source and restored databases | Exact 1:1 match across all 11 domain tables (`bills: 2`, `coa: 4`, `je: 2`, `jel: 4`, `localities: 2`, `munis: 2`, `props: 2`, `tenants: 2`, `members: 4`, `users: 4`, `wards: 2`). | **PASS** |
| **A8** | **Artifact Integrity** | Verify SHA-256 digest of backup artifact on disk | SHA-256 matches `.sha256` file: `289320a9341e850e519c8ec28f636792e1a777a44167c4a825fbd24458b0a4a5` (169,205 bytes). | **PASS** |
| **A9** | **Development Isolation** | Confirm port 5432 dev database was never contacted | Port 5432 remained offline; `D:\project\.tmp_dev_pg_5432` untouched; all operations ran strictly on port 5433. | **PASS** |

---

## 5. Technical Deviations & Security Findings

1. **FORCE ROW LEVEL SECURITY & Backup Role:**
   - *Observation:* Attempting to execute `pg_dump` under `waste_dba_admin` (which has `NOBYPASSRLS`) failed with: `ERROR: query would be affected by row-level security policy for table "assessment_rates"`.
   - *Security Root Cause:* In PostgreSQL, `COPY ... TO stdout` on tables with `FORCE ROW LEVEL SECURITY` requires the `BYPASSRLS` attribute to prevent incomplete or silent data omission during backups.
   - *Resolution:* In accordance with strict least-privilege and PostgreSQL DBA best practices, `waste_dba_admin` and `waste_app_user` were NOT granted `BYPASSRLS`. Instead, the cluster administrator (`postgres`) was passed via `--user postgres` to `scripts/db-backup.sh`, which is fully supported by the script's CLI options.
2. **PostgreSQL Daemon Lifecycle on Windows:**
   - *Observation:* When launched from a subshell in Windows, the process tree terminates upon subshell exit due to Windows Job Object constraints.
   - *Resolution:* Launched the disposable cluster as a dedicated background daemon process during the test, ensuring clean persistence across individual script steps.

---

## 6. Teardown & Final State Audit

1. **Disposable Cluster Shutdown:**
   - Executed `pg_ctl stop -D "C:\tools\pgsql-drill-cluster" -m fast`.
   - Server shut down cleanly (exit code `0`).
   - TCP port `5433` verified completely released (`UNBOUND`).
2. **Artifact Preservation:**
   - Preserved backup artifact `C:\tools\drill-backups\waste_drill_source_20261020_103957Z.pgdump` and its `.sha256` file for independent review.
   - Removed temporary SQL fixture files (`drill_synthetic_fixture.sql`, `test_isolation_fixture.sql`).
3. **Environment Audit:**
   - System and user PATH remain completely unchanged.
   - Application source code, tests, and migrations remain completely unchanged.
   - Active dev database (`D:\project\.tmp_dev_pg_5432`) remains in its original offline state.

---

## 7. Final Verdict & Governance Conclusion

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ RECOVERY DRILL VERDICT                                                          │
├─────────────────────────────────────────────────────────────────────────────────┤
│ Backup Script Execution:     PASS (Exit Code 0, SHA-256 Generated & Verified)   │
│ Checksum Preflight Check:    PASS (Enforced before restore connection)          │
│ Restore Script Execution:    PASS (Exit Code 0, Restored into Clean Target)     │
│ Post-Restore Assertions:     PASS (9 of 9 Assertions Verified with Evidence)    │
│ Overall Drill Verdict:       PASS                                               │
│ GAP-05 Status:               CLOSED / FULLY VERIFIED                            │
└─────────────────────────────────────────────────────────────────────────────────┘
```

The database backup and restore recovery procedures for the Smart Municipal Waste Management Platform are mathematically, structurally, and operationally verified. **GAP-05 is now formally CLOSED.**
