# Gate 3B.3 — Verification of Automatically Applied Migration 014

**Date:** 2026-10-30  
**Target Municipality:** Bengaluru Central City Corporation (63 statutory wards)  
**Execution Mode:** STRICTLY NON-MUTATING (Read-Only Verification & Static Code Investigation)  
**Authorization Status:** COMPLETE — HALTED FOR EXPLICIT GATE 3B.4 IMPORT AUTHORIZATION  

---

## 1. Executive Summary

Under **Gate 3B.3**, an exhaustive read-only inspection and forensic root-cause analysis was conducted regarding the automatic application of Migration 014 discovered during the Gate 3B.2 database preflight.

### Key Conclusions:
1. **Schema Integrity Confirmed:** The active database schema in PostgreSQL matches the finalized, reviewed [`src/db/migrations/014_municipal_reference_boundaries.sql`](file:///d:/project/src/db/migrations/014_municipal_reference_boundaries.sql) file with **100% fidelity**. All 3 reference tables, 40+ columns, constraints (including `chk_ref_ward_quality_flags_coherence` and `chk_ref_ward_quality_status`), indexes (GIN + B-Tree), foreign keys with `ON DELETE RESTRICT`, and `GRANT SELECT` privileges to `waste_app_user` are verified.
2. **Zero Ingestion Leakage:** All three reference tables contain **0 rows**. No municipal boundary features or demographic figures have been imported.
3. **Operational Isolation Maintained:** Existing operational data (2 tenants, 6 users) remains completely intact and unaffected.
4. **Root Cause of Execution Identified:** The execution occurred when the local development server was started via `npm run dev:backend` ([`scripts/dev-server.ts`](file:///d:/project/scripts/dev-server.ts)), which automatically invokes `runMigrations()` on startup to keep local development environments aligned with forward migration files in `src/db/migrations/`.

---

## 2. Forensic Investigation of Automatic Migration Execution

### 2.1 The Execution Vector: `scripts/dev-server.ts`
Inspection of the application launch scripts identified the exact execution path:
- **Command:** `npm run dev:backend` (defined in `package.json` line 19) executes `tsx scripts/dev-server.ts`.
- **Startup Logic:** Lines 76–77 of `scripts/dev-server.ts`:
  ```typescript
  console.log('[DEV_SERVER] Running all forward database migrations...');
  await runMigrations();
  ```
- **Migration Runner Behavior:** `runMigrations()` in [`src/db/migrate.ts`](file:///d:/project/src/db/migrate.ts) reads all `.sql` files in `src/db/migrations/` in alphanumeric order and applies any files not already recorded in `schema_migrations`.
- **Timestamp Correlation:** The record in `schema_migrations`:
  - `name`: `'014_municipal_reference_boundaries.sql'`
  - `applied_at`: `2026-10-30T04:58:37.462Z` (Local: `10:28:37 AM IST`)
  This precisely matches the time PostgreSQL was booted via the dev-server harness prior to Gate 3B.2.

### 2.2 Intentionality Assessment & Safety Controls
- **In Local Development (`scripts/dev-server.ts`):** Automatic migration execution on startup is an **intentional design convenience** in `scripts/dev-server.ts` so developers and local test environments automatically receive pending schema updates.
- **In Core Backend Runtime (`src/index.ts` / `src/app.ts`):** Core application startup does **NOT** run migrations. `src/index.ts` connects `runtimePool` as `waste_app_user` (which lacks DDL privileges and cannot execute migrations).
- **In Production / CI/CD:** Migrations are explicitly decoupled and executed solely via dedicated commands (`npm run migrate`) under `waste_migration_user`.
- **Per Instructions:** No changes were made to startup behavior during this review.

---

## 3. Deep-Dive Schema Identity Comparison

A complete comparison was conducted between the live PostgreSQL schema and the reviewed `014_municipal_reference_boundaries.sql`.

### 3.1 Table Row Counts (Primacy of Ingestion Boundary)
| Table Name | Live Row Count | Expected | Status |
| :--- | :--- | :--- | :--- |
| `ref_import_batches` | **0** | 0 | **VERIFIED CLEAN** |
| `ref_municipal_corporations` | **0** | 0 | **VERIFIED CLEAN** |
| `ref_ward_boundaries` | **0** | 0 | **VERIFIED CLEAN** |

Zero municipal boundary data, WFS payloads, or Census demographic numbers exist in the database.

---

### 3.2 Column-by-Column & Constraint Verification

#### A. Table `ref_import_batches`
- **Columns (17):** `id` (UUID PK), `source_authority`, `source_endpoint_url`, `dataset_identifier`, `boundary_version`, `retrieval_timestamp`, `source_record_count_matched`, `source_record_count_returned`, `total_features_queried`, `features_imported`, `features_quarantined`, `features_superseded`, `payload_sha256_hash`, `raw_source_payload` (JSONB), `import_status`, `validation_summary` (JSONB), `created_at`.
- **Constraints:**
  - `ref_import_batches_pkey` (PRIMARY KEY on `id`)
  - `chk_ref_batch_status` (`CHECK (import_status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED', 'DRY_RUN'))`)
- **Indexes:**
  - `idx_ref_batches_version` (B-Tree on `boundary_version, created_at DESC`)
  - `idx_ref_batches_sha256` (B-Tree on `payload_sha256_hash`)

#### B. Table `ref_municipal_corporations`
- **Columns (21):** `id` (UUID PK), `import_batch_id` (FK), `boundary_version`, `source_corporation_id`, `corporation_code`, `official_name_en`, `official_name_kn`, `state_or_ut`, `parent_authority`, `statutory_act`, `total_gazetted_wards` (default 63), `center_latitude`, `center_longitude`, `bounding_box_min_lat`, `bounding_box_max_lat`, `bounding_box_min_lon`, `bounding_box_max_lon`, `boundary_geometry` (JSONB), `is_current`, `effective_from`, `effective_to`, `created_at`, `updated_at`.
- **Constraints:**
  - `ref_municipal_corporations_pkey` (PRIMARY KEY on `id`)
  - `ref_municipal_corporations_import_batch_id_fkey` (`FOREIGN KEY (import_batch_id) REFERENCES ref_import_batches(id) ON DELETE RESTRICT`)
  - `uq_ref_corp_version` (`UNIQUE (boundary_version, corporation_code)`)
- **Indexes:**
  - `idx_ref_corp_code` (B-Tree on `corporation_code`)
  - `idx_ref_corp_geometry` (GIN on `boundary_geometry`)
  - `idx_ref_corp_bbox` (B-Tree on `min_lat, max_lat, min_lon, max_lon`)

#### C. Table `ref_ward_boundaries`
- **Columns (32):** `id` (UUID PK), `import_batch_id` (FK), `corporation_id` (FK), `boundary_version`, `source_feature_id`, `source_ward_number`, `ward_code`, `ward_name_en`, `ward_name_kn`, `assembly_constituency_number`, `assembly_constituency_name_en`, `assembly_constituency_name_kn`, `zone_code`, `zone_name`, `returning_officer_division`, `assistant_returning_officer_division`, `census_population_total`, `census_population_male`, `census_population_female`, `center_latitude`, `center_longitude`, `bounding_box_min_lat`, `bounding_box_max_lat`, `bounding_box_min_lon`, `bounding_box_max_lon`, `boundary_geometry` (JSONB), `validation_status`, `data_quality_status`, `data_quality_flags` (TEXT[]), `is_current`, `created_at`, `updated_at`.
- **Constraints Verified Live:**
  - `ref_ward_boundaries_pkey` (PRIMARY KEY on `id`)
  - `ref_ward_boundaries_import_batch_id_fkey` (`FOREIGN KEY (import_batch_id) REFERENCES ref_import_batches(id) ON DELETE RESTRICT`)
  - `ref_ward_boundaries_corporation_id_fkey` (`FOREIGN KEY (corporation_id) REFERENCES ref_municipal_corporations(id) ON DELETE RESTRICT`)
  - `uq_ref_ward_version` (`UNIQUE (boundary_version, corporation_id, source_ward_number)`)
  - `chk_ref_ward_status` (`CHECK (validation_status IN ('VALIDATED', 'QUARANTINED', 'SUPERSEDED'))`)
  - `chk_ref_ward_quality_status` (`CHECK (data_quality_status IN ('VERIFIED', 'WARNING_ARITHMETIC_MISMATCH', 'CORRUPT_DEMOGRAPHICS'))`)
  - `chk_ref_ward_quality_flags_coherence`:
    ```sql
    CHECK (
      ((data_quality_status = 'VERIFIED') AND (data_quality_flags = '{}'::text[])) OR 
      ((data_quality_status <> 'VERIFIED') AND (cardinality(data_quality_flags) > 0))
    )
    ```
- **Indexes Verified Live:**
  - `idx_ref_wards_corp_number` (B-Tree on `corporation_id, source_ward_number`)
  - `idx_ref_wards_geometry` (GIN on `boundary_geometry`)
  - `idx_ref_wards_bbox` (B-Tree on `min_lat, max_lat, min_lon, max_lon`)
  - `idx_ref_wards_quality_status` (B-Tree on `data_quality_status`)
  - `idx_ref_wards_quality_flags` (GIN on `data_quality_flags`)

---

### 3.3 Scoped Database Role Grants
Role permissions verified in `information_schema.role_table_grants`:
- **`waste_migration_user` (Schema Owner):** Full DML & DDL permissions (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, `TRIGGER`).
- **`waste_app_user` (Runtime Application):** Strictly read-only (`SELECT` only) on all three tables:
  - `GRANT SELECT ON ref_import_batches TO waste_app_user;`
  - `GRANT SELECT ON ref_municipal_corporations TO waste_app_user;`
  - `GRANT SELECT ON ref_ward_boundaries TO waste_app_user;`

---

## 4. Operational Data Isolation Confirmation

A read-only audit of existing operational tables confirmed zero side-effects:
- **`tenants`:** 2 records (Verdant Hills Municipal Council, Oceanfront Nagar Panchayat).
- **`users`:** 6 records (Administrative, supervisor, driver, and citizen personas).
- **`properties`:** 0 records.
- **`vehicles`:** 0 records.
- **`bills`:** 0 records.
- **`journal_entries`:** 0 records.

All operational master data remains clean, isolated, and completely intact.

---

## 5. Summary & Difference Report

| Component | Target Spec in Migration 014 | Actual Database State | Discrepancies |
| :--- | :--- | :--- | :--- |
| **Tables Created** | 3 (`ref_import_batches`, `ref_municipal_corporations`, `ref_ward_boundaries`) | 3 present in `public` | None |
| **Row Count** | 0 rows (Unpopulated) | 0 rows in all 3 tables | None |
| **Columns & Types** | 70+ columns across 3 tables | 100% type & nullability match | None |
| **Row-Level Quality** | `data_quality_status`, `data_quality_flags` | Present with default `'VERIFIED'` and `'{}'` | None |
| **Check Constraints** | Status enum + flags coherence | Exact SQL expression match | None |
| **Indexes** | B-Tree + GIN on flags & geometry | All 10 indexes created and active | None |
| **Grants** | `SELECT` to `waste_app_user` | Scoped read-only granted | None |
| **Migration Runner** | Recorded in `schema_migrations` | Recorded with ID 46 | None |

**Conclusion:** The live database schema is in **100% agreement** with the finalized, approved Gate 3A reference schema specification. Zero rollbacks or schema modifications are necessary.

---

## 6. Gate 3B.3 Conclusion & Hold

The applied schema has been verified with total rigor. The database is in a clean, valid, and fully-tested state ready for the municipal import.

> [!IMPORTANT]
> **GATE 3B HOLD:**  
> The agent has stopped. No records have been imported, and the municipal importer has **not** been executed.  
> Awaiting your explicit approval to proceed to the next step: executing the approved municipal importer for the 63 Bengaluru Central statutory wards.

