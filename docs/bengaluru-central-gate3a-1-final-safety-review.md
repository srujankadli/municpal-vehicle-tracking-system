# Gate 3A.1 — Final Migration Safety Review

**Date:** 2026-10-30  
**Review Type:** Static Code Review & Read-Only Safety Inspection  
**Target Municipality:** Bengaluru Central City Corporation (63 statutory wards)  
**Execution Mode:** STRICTLY NON-MUTATING (Zero Database Writes, No Migration Execution)  
**Status:** COMPLETE — AWAITING EXPLICIT AUTHORIZATION FOR GATE 3B  

---

## 1. Executive Summary

Under **Gate 3A.1**, an independent static safety review and read-only architectural verification of the finalized reference schema ([`src/db/migrations/014_municipal_reference_boundaries.sql`](file:///d:/project/src/db/migrations/014_municipal_reference_boundaries.sql)), the emergency rollback script ([`scripts/rollback-bengaluru-central.sql`](file:///d:/project/scripts/rollback-bengaluru-central.sql)), and the ingestion pipeline was performed.

All safety requirements have been evaluated:
1. Migration 014 and the rollback script are transactionally atomic and serialized against concurrent migration runners.
2. The rollback script targets exclusively objects created by Migration 014 and safely aborts if downstream dependencies exist.
3. Data-quality status and flag semantics are strictly coherent; quarantined features cannot be persisted as validated wards.
4. Database connectivity was probed safely in read-only mode; as PostgreSQL is currently offline, this report explicitly notes that live connection verification could not be completed and does not claim an unverified baseline.
5. All 59 automated tests in the validator and importer suite pass cleanly, and the TypeScript compiler exited with code 0.

---

## 2. Migration and Rollback Atomicity Analysis

### 2.1 Compatibility with the Migration Runner (`src/db/migrate.ts`)

The migration runner in [`src/db/migrate.ts`](file:///d:/project/src/db/migrate.ts) tracks applied migrations via the `schema_migrations` table:
```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) UNIQUE NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```
- During forward migration execution, `migrate.ts` executes:
  `INSERT INTO schema_migrations (name) VALUES ('014_municipal_reference_boundaries.sql');`
- In [`scripts/rollback-bengaluru-central.sql`](file:///d:/project/scripts/rollback-bengaluru-central.sql), Step 3 executes:
  `DELETE FROM schema_migrations WHERE name = '014_municipal_reference_boundaries.sql';`

**Compatibility Assessment:** The table name (`schema_migrations`), column name (`name`), and exact value (`014_municipal_reference_boundaries.sql`) match precisely. The rollback script is completely compatible with the migration runner.

### 2.2 Transactional Rollback & Concurrency Lock

PostgreSQL natively supports transactional Data Definition Language (DDL). The rollback script is enclosed in an explicit transaction block:
```sql
BEGIN;

-- 0. Concurrency lock: Acquire transaction-level advisory lock matching MIGRATION_ADVISORY_LOCK_ID (987654321)
SELECT pg_advisory_xact_lock(987654321);

-- 1. Dependency Pre-check (Aborts if foreign keys exist)
...
-- 2. Drop reference tables in reverse dependency order using RESTRICT
DROP TABLE IF EXISTS ref_ward_boundaries RESTRICT;
DROP TABLE IF EXISTS ref_municipal_corporations RESTRICT;
DROP TABLE IF EXISTS ref_import_batches RESTRICT;

-- 3. Narrow migration history deletion
DELETE FROM schema_migrations WHERE name = '014_municipal_reference_boundaries.sql';

COMMIT;
```

**Atomicity Guarantees:**
1. **Advisory Xact Lock:** Acquiring `pg_advisory_xact_lock(987654321)` ensures that no concurrent migration runner (`runMigrations()`) can execute simultaneously. The lock is released automatically on `COMMIT` or `ROLLBACK`.
2. **Partial Failure Prevention:** If any step fails (e.g. an external foreign key dependency is detected, or a dependent object blocks a `RESTRICT` drop), PostgreSQL rolls back the entire transaction. The tables are not dropped, and the migration record in `schema_migrations` is preserved intact. A partial rollback failure cannot leave inconsistent migration history.

### 2.3 Strict Scope of Dropped Objects

The rollback script targets only the three tables defined in Migration 014:
- `ref_ward_boundaries`: Dropping this table automatically drops its child indexes (`idx_ref_wards_corp_number`, `idx_ref_wards_geometry`, `idx_ref_wards_bbox`, `idx_ref_wards_quality_status`, `idx_ref_wards_quality_flags`) and its table-level grants to `waste_app_user`.
- `ref_municipal_corporations`: Dropping this table drops its child indexes (`idx_ref_corp_code`, `idx_ref_corp_geometry`, `idx_ref_corp_bbox`) and grants.
- `ref_import_batches`: Dropping this table drops its child indexes (`idx_ref_batches_version`, `idx_ref_batches_sha256`) and grants.
- `schema_migrations`: Only the single row for `014_municipal_reference_boundaries.sql` is deleted.
- **Zero Impact on Operational Tables:** No operational tables (tenants, wards, localities, properties, bills, journals, vehicles, schedules, complaints) or migrations 001–013 are touched.

---

## 3. Data-Quality Semantics & Quarantine Boundaries

### 3.1 Traceability of Data Quality Statuses

The reference model defines three constrained data-quality statuses:

```
[Raw GeoJSON WFS Feature]
           │
           ▼
[validateWardFeatureBatch]
   ├─ If fatal error (e.g. TOT_P <= 0, invalid coords, unclosed ring) ──► QuarantinedFeatureReport (quarantinedReports)
   │                                                                     (NEVER added to validatedWards)
   ├─ If TOT_M + TOT_F > TOT_P (Demographic sum discrepancy) ───────────► ValidatedWardFeature:
   │                                                                     dataQualityStatus = 'WARNING_ARITHMETIC_MISMATCH'
   │                                                                     dataQualityFlags  = ['WARN_DEMOGRAPHIC_SUM_MISMATCH']
   │                                                                     demographicWarnings (logged to validation_summary)
   │
   └─ If demographic numbers balance or are null ───────────────────────► ValidatedWardFeature:
                                                                         dataQualityStatus = 'VERIFIED'
                                                                         dataQualityFlags  = []
```

### 3.2 Quarantine Isolation Invariant

- In [`src/services/municipal-reference-validator.ts`](file:///d:/project/src/services/municipal-reference-validator.ts), any feature failing schema integrity, Kannada naming, bounding-box, ring closure, topological containment, or population validity throws an error inside the loop. The error is caught and stored in `quarantinedReports`. The feature is **never added** to `validatedWards`.
- In [`src/services/municipal-reference.service.ts`](file:///d:/project/src/services/municipal-reference.service.ts) (Lines 250–260):
  ```typescript
  if (!dryRun && quarantinedReports.length > 0) {
    throw new Error(
      `ERR_BATCH_VALIDATION_FAILED: ${quarantinedReports.length} feature(s) failed validation. First error: ${quarantinedReports[0].errorMessage}`
    );
  }
  if (!dryRun && validatedWards.length !== 63) {
    throw new Error(
      `ERR_INVALID_WARD_COUNT: Expected exactly 63 statutory validated wards for Central Corporation, received ${validatedWards.length}.`
    );
  }
  ```
  **Guarantee:** If even one feature fails validation, the entire live import transaction is aborted before any database write occurs. Quarantined features can never be inserted as validated records.

### 3.3 Semantic Rules & Database Check Constraints

| Status | Required Flag Condition | Database Constraint Enforcing Rule |
| :--- | :--- | :--- |
| `'VERIFIED'` | `data_quality_flags = '{}'` (Empty array) | `chk_ref_ward_quality_flags_coherence` & `validateQualityStatusAndFlagsCoherence` |
| `'WARNING_ARITHMETIC_MISMATCH'` | `cardinality(data_quality_flags) > 0` (e.g. `['WARN_DEMOGRAPHIC_SUM_MISMATCH']`) | `chk_ref_ward_quality_flags_coherence` & `validateQualityStatusAndFlagsCoherence` |
| `'CORRUPT_DEMOGRAPHICS'` | `cardinality(data_quality_flags) > 0` (Requires explicit error tokens) | `chk_ref_ward_quality_flags_coherence` & `validateQualityStatusAndFlagsCoherence` |

**Consistent Meaning of `CORRUPT_DEMOGRAPHICS`:**
- `CORRUPT_DEMOGRAPHICS` represents records where demographic attributes contain corrupt, unparseable, or nonsensical non-numeric data that do not trigger fatal geometric quarantine but cannot be certified as valid numbers.
- In the current validator implementation, fatal numerical corruptions (such as negative populations `TOT_P < 0`, `TOT_M < 0`, `TOT_F < 0`) trigger fatal `ERR_POPULATION_NEGATIVE` errors and are immediately quarantined.
- If a future pipeline categorizes a record under `CORRUPT_DEMOGRAPHICS`, it **cannot bypass quarantine** unless its geometry and all mandatory fields are valid, and it **cannot have empty flags** due to the database coherence constraint `chk_ref_ward_quality_flags_coherence`.

---

## 4. Read-Only Database Verification

In accordance with safety restrictions, read-only TCP connectivity was probed:
- **Host / Port:** `127.0.0.1:5432`
- **Probe Command:** `Test-NetConnection -ComputerName 127.0.0.1 -Port 5432`
- **Result:** `TcpTestSucceeded: False` (Connection Refused).
- **Process Status:** PostgreSQL is not currently running as an active background service on the host.

> [!WARNING]
> **Database Offline Notice:**  
> The PostgreSQL server is currently offline. Per the Gate 3A.1 safety protocol, PostgreSQL was **not** started, restarted, or reconfigured. Consequently, live baseline inspection could not be performed against a running cluster, and the baseline state is **not claimed as confirmed** in this offline environment. Verification must be re-executed when the staging/production cluster is booted.

---

## 5. Automated Verification & Test Results

The full importer and validator test suite was executed:
- **Test Command:** `npx tsx --test tests/bengaluru-central-importer.test.ts`
- **Test Suites:** 13
- **Total Tests:** 59
- **Passing Tests:** 59
- **Failing Tests:** 0
- **Duration:** ~315 ms

### Test Coverage Highlights
1. **WFS Ingestion & Truncation:** 5 passing tests (Stage 1).
2. **Schema & Mandatory Fields:** 5 passing tests (Stage 2).
3. **Bounding-Box Bounds:** 2 passing tests (Stage 3).
4. **Ring Closure & MultiPolygon Normalization:** 5 passing tests (Stages 4 & 5).
5. **Ray-Casting & Topological Containment:** 16 passing tests (Stage 6).
6. **Batch Completeness (63 Wards):** 4 passing tests (Stage 7).
7. **Demographic Mismatch Preservation:** 5 passing tests (Stage 8).
8. **Insert-Only & Collision Pre-Checks:** 5 passing tests (Stage 9).
9. **Data Quality Status/Flag Coherence:** 8 passing tests (Gate 3A).
10. **Quarantine & Corruption Boundaries:** 2 passing tests (Gate 3A.1).
11. **Static Migration 014 & Rollback SQL Integrity:** 2 passing tests (Gate 3A).

- **TypeScript Compilation:** `npm run build` (`tsc`) executed cleanly with exit code 0.

---

## 6. Remaining Risks & Unresolved Questions

1. **Live Database Baseline Confirmation Pending:** Because local PostgreSQL was offline during this review, formal verification of table count (28 tables) and applied migrations (13 applied) must be executed once the database service is booted for staging.
2. **PostGIS Non-Availability:** As noted throughout Phase 2 and Gate 3, PostGIS is absent in the PostgreSQL 18 cluster. Spatial containment relies entirely on application-level Ray-Casting in TypeScript before insertion. Database GIN indexes provide JSON structure querying, not native 2D R-Tree spatial indexing.
3. **Official Source Demographic Re-Verification:** While the 10 demographic clerical mismatches are safely accommodated and flagged, formal notification to the GBA / BBMP GIS authority remains pending for official reconciliation.

---

## 7. Gate 3A.1 Conclusion & Hold

The Gate 3A.1 safety review is complete. All static SQL, atomicity guarantees, quarantine boundaries, and data-quality semantics are verified and hardened.

> [!IMPORTANT]
> **GATE 3B HOLD:**  
> Execution is stopped. Migration 014 has **not** been applied, and the importer has **not** been executed with `--execute`. No further action will be taken without explicit stakeholder approval for Gate 3B.

