# Gate 3B.4D — Parallel UTF-8 Database Provisioning Report

**Execution Date:** October 30, 2026  
**Status:** Completed & Validated  
**Target Environment:** Local PostgreSQL 18.4 (x86_64-windows)  
**Target Database:** `waste_management_utf8` (Parallel Database)  
**Untouched Existing Database:** `waste_management_dev`  

---

## 1. Executive Summary

During Gate 3B.4B, the live municipal reference import into `waste_management_dev` aborted safely due to character encoding incompatibility (`WIN1252` encoding cannot store official Kannada characters such as `ಕ`).

In accordance with Gate 3B.4D instructions, a separate, parallel PostgreSQL database named `waste_management_utf8` was successfully provisioned with `ENCODING = 'UTF8'` and `LC_COLLATE = 'C'` using `TEMPLATE = template0`. The existing `waste_management_dev` database was left completely untouched.

Role bootstrap and all 14 schema migrations (001 through 014) were executed against `waste_management_utf8`. Kannada character storage was rigorously verified, role permissions for `waste_app_user` were asserted, seed data requirements were evaluated, and an end-to-end dry-run of the Bengaluru Central Municipal Reference Importer was executed with 100% geometric validation success across all 63 statutory wards.

---

## 2. Preflight Inspection

### 2.1 Cluster Identity & Database Catalog
- **Cluster Version:** `PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`
- **Port:** `5432`
- **Initial Database Catalog:**
  - `postgres` (Encoding: `WIN1252`, Collation: `English_United States.1252`)
  - `template0` (Encoding: `WIN1252`, Collation: `English_United States.1252`)
  - `template1` (Encoding: `WIN1252`, Collation: `English_United States.1252`)
  - `waste_management_dev` (Encoding: `WIN1252`, Collation: `English_United States.1252`)
- **Initial Target Existence:** Confirmed `waste_management_utf8` did **not** exist prior to provisioning.

### 2.2 Application Database Selection Configuration
In [src/config/index.ts](file:///d:/project/src/config/index.ts#L152-L154), the application resolves the target database dynamically via `process.env.DB_NAME`:
```typescript
get name() {
  return process.env.DB_NAME || 'waste_management_dev';
}
```
Setting `DB_NAME=waste_management_utf8` allows all pools and scripts to route to the parallel UTF-8 database without persistent modifications to `.env`.

---

## 3. Parallel Database Provisioning

### 3.1 Provisioning Command
The database was provisioned via the cluster administrative connection using `TEMPLATE = template0`:
```sql
CREATE DATABASE waste_management_utf8
  WITH ENCODING = 'UTF8'
       LC_COLLATE = 'C'
       LC_CTYPE = 'C'
       TEMPLATE = template0;
```

### 3.2 Database Attribute Verification
Querying `pg_database` confirmed exact adherence to the specified parameters:
- **Database Name:** `waste_management_utf8`
- **Encoding:** `UTF8`
- **Collation (`datcollate`):** `C`
- **Character Classification (`datctype`):** `C`

---

## 4. Kannada Character Storage Verification

To guarantee that the newly created database supports statutory Kannada names (such as `ಕೇಂದ್ರ` and `ಕಸ್ತೂರಿ ನಗರ`), a transactional verification test was executed:

```sql
BEGIN;
CREATE TEMP TABLE test_kannada (val text);
INSERT INTO test_kannada VALUES ('ಕ');
SELECT val FROM test_kannada;
ROLLBACK;
```

**Result:**
- Stored Character: `ಕ`
- Selected Character: `ಕ`
- Status: **PASSED (Byte sequence `0xe0 0xb2 0x95` successfully stored and retrieved)**

---

## 5. Schema Bootstrap and Migration Execution

### 5.1 Role & Extension Bootstrap
The project's approved out-of-band bootstrap script ([src/db/bootstrap.ts](file:///d:/project/src/db/bootstrap.ts)) was executed targeting `waste_management_utf8`:
- Role privileges verified: `waste_dba_admin`, `waste_migration_user`, `waste_app_user` confirmed non-superuser and non-bypassrls.
- Required extensions provisioned: `uuid-ossp`, `pgcrypto`.
- Schema ownership: `public` schema ownership granted to `waste_migration_user`.
- Connect permissions granted: `GRANT CONNECT ON DATABASE waste_management_utf8 TO waste_dba_admin, waste_migration_user, waste_app_user`.

### 5.2 Migration Execution
Migrations 001 through 014 were applied sequentially via [src/db/migrate.ts](file:///d:/project/src/db/migrate.ts):
1. `001_initial_schema.sql`
2. `002_accounting_ledger.sql`
3. `003_triggers_and_views.sql`
4. `004_roles_and_rls.sql`
5. `005_vehicle_tracking.sql`
6. `006_payments.sql`
7. `007_public_discovery.sql`
8. `008_ledger_hardening_and_monthly_billing.sql`
9. `009_direct_driver_payments.sql`
10. `010_complaint_redressal.sql`
11. `011_waste_collection_schedules.sql`
12. `012_driver_stop_logging.sql`
13. `013_telemetry_source_and_simulation.sql`
14. `014_municipal_reference_boundaries.sql`

**Verification Results:**
- Migrations Recorded in `schema_migrations`: **14**
- Total Public Base Tables: **31** (30 application tables + `schema_migrations`)
- Reference Table Row Counts:
  - `ref_import_batches`: **0**
  - `ref_municipal_corporations`: **0**
  - `ref_ward_boundaries`: **0**

---

## 6. Seed Inspection & Handling Analysis

The synthetic demo data seeder ([src/db/seed.ts](file:///d:/project/src/db/seed.ts)) was analyzed:
- **Seed Operations:** Creates 6 synthetic demo users, 2 demo tenants (*Verdant Hills Municipal Council* and *Oceanfront Nagar Panchayat*), demo properties, collection schedules, and accounting ledger fixtures.
- **Reference Table Independence:** The three municipal reference boundary tables (`ref_import_batches`, `ref_municipal_corporations`, `ref_ward_boundaries`) are standalone public reference tables designed to serve as a shared spatial reference across multiple tenants. They contain zero foreign key dependencies on `tenants`, `users`, or `municipalities`.
- **Decision:** In strict compliance with Gate 3B.4D instructions (*"If not required, leave the database clean"*), demo operational records were **not** seeded. `waste_management_utf8` remains a clean, unpolluted baseline with 0 tenants, 0 users, and all 31 base tables ready for municipal ingestion.

---

## 7. Role Permissions Verification

Permissions were verified by connecting directly as the runtime application role `waste_app_user`:
- `SELECT count(*) FROM ref_import_batches;` → **Allowed** (Row count: 0)
- `SELECT count(*) FROM ref_municipal_corporations;` → **Allowed** (Row count: 0)
- `SELECT count(*) FROM ref_ward_boundaries;` → **Allowed** (Row count: 0)
- `INSERT INTO ref_import_batches DEFAULT VALUES;` → **Rejected** (`ERROR: permission denied for table ref_import_batches`)

Least-privilege separation is strictly maintained.

---

## 8. Verification of Untouched `waste_management_dev` Database

A read-only query was executed against the original `waste_management_dev` database to confirm that zero modifications occurred:

| Metric | Pre-Gate 3B.4D State | Post-Gate 3B.4D State | Variance |
| :--- | :--- | :--- | :--- |
| **Database Name** | `waste_management_dev` | `waste_management_dev` | Unchanged |
| **Encoding** | `WIN1252` | `WIN1252` | Unchanged |
| **Public Base Tables** | 31 | 31 | 0 |
| **Applied Migrations** | 14 | 14 | 0 |
| **Tenants** | 2 | 2 | 0 |
| **Users** | 6 | 6 | 0 |
| **Properties** | 3 | 3 | 0 |
| **Complaints** | 1 | 1 | 0 |
| **Bills** | 2 | 2 | 0 |
| **Journal Entries** | 4 | 4 | 0 |
| **Payment Transactions** | 3 | 3 | 0 |
| **`ref_import_batches` Rows** | 0 | 0 | 0 |
| **`ref_municipal_corporations` Rows** | 0 | 0 | 0 |
| **`ref_ward_boundaries` Rows** | 0 | 0 | 0 |

The existing development database remains completely pristine and untouched.

---

## 9. Bengaluru Central Municipal Reference Import Dry-Run

The municipal reference importer was executed against `waste_management_utf8` strictly in dry-run mode:
```powershell
$env:NODE_OPTIONS="--use-system-ca"
$env:DB_NAME="waste_management_utf8"
npx tsx scripts/import-bengaluru-central.ts --dry-run
```

### Dry-Run Output Summary:
- **Execution Mode:** `DRY_RUN (Zero DB Writes)`
- **Corporation Boundary:**
  - Layer: `gba_boundary:gba_corporation_boundary`
  - English Name: *Bengaluru Central City Corporation*
  - Kannada Name: *ಕೇಂದ್ರ*
  - Topology & Rings: **PASSED**
- **Ward Features Geometry:**
  - Total Features: 63
  - Features Validated: **63 / 63**
  - Features Quarantined: **0**
  - Sequence Range: Ward 1 through Ward 63 (Zero gaps)
  - Topological Containment: **PASSED** (All 63 wards inside corporation polygon)
- **Demographic Quality Audit:**
  - 10 wards logged with `DEMOGRAPHIC_ARITHMETIC_MISMATCH` (Male + Female > Total).
  - All original raw demographic figures preserved without alteration.
- **Database Mutation Audit:**
  - Proposed Inserts: 63
  - Proposed Updates: 0
  - Database Writes Performed: **0**
  - Post-dry-run row counts in `waste_management_utf8`: All reference tables confirmed at **0 rows**.

---

## 10. Safety Check and Next Steps

- **Zero Writes Committed:** Neither `waste_management_dev` nor `waste_management_utf8` has had any municipal reference data inserted.
- **Environment Preserved:** `.env` file remains untouched.
- **No Git Commands Executed.**
- **Readiness:** `waste_management_utf8` is fully configured, encoding-compliant, schema-migrated, and ready to receive the authorized live municipal reference import.

**Current Status:** STOPPED. Awaiting explicit user authorization before executing live import (`--execute`) or switching active database settings.

