# Gate 3A — Finalize and Review Migration 014 (No Execution)

**Date:** 2026-10-29  
**Status:** COMPLETE — AWAITING EXPLICIT GATE 3B AUTHORIZATION  
**Execution Mode:** STRICTLY NON-MUTATING (Review & Code Preparation Only)  
**Database State:** 28 Public Tables, 13 Migrations Applied, Zero Objects Introduced by Migration 014  

---

## 1. Executive Summary & Purpose

Under **Gate 3A**, the platform prepared, refined, and verified the proposed reference schema in `src/db/migrations/014_municipal_reference_boundaries.sql` and the associated persistence pipeline in `src/services/municipal-reference.service.ts`.

### Background from Gate 2.1 and Gate 2.2
1. **Live Read-Only WFS Dry-Run:** All 63 Bengaluru Central City Corporation wards passed topological geometry containment, bounding-box, coordinate format, and Kannada naming validations.
2. **Demographic Mismatch Preservation:** 10 of the 63 wards exhibit clerical arithmetic discrepancies in the official source data where $\text{TOT\_M} + \text{TOT\_F} > \text{TOT\_P}$. The zero-substitution policy mandates that original source values must be preserved verbatim.
3. **Identified Schema Gap:** Previously, demographic warnings were persisted exclusively in the batch-level `ref_import_batches.validation_summary` JSONB column. Individual ward records in `ref_ward_boundaries` lacked directly queryable, indexed row-level data-quality columns.
4. **Gate 3A Objective:** Enhance the *unapplied* migration 014 to add constrained, queryable row-level quality fields (`data_quality_status`, `data_quality_flags`) with database-enforced coherence, verify SQL and rollback safety, update importer persistence logic, expand automated tests, and confirm zero database side-effects.

---

## 2. Finalized Proposed Schema Design

The unapplied migration file [`014_municipal_reference_boundaries.sql`](file:///d:/project/src/db/migrations/014_municipal_reference_boundaries.sql) establishes three append-only reference tables.

### 2.1 Data Quality Field Specification

To balance query performance, database integrity, and compatibility with PostgreSQL conventions without introducing external extensions, two row-level columns and constraints were added to `ref_ward_boundaries`:

| Column | Type | Nullable | Default | Description | Allowed Values / Examples |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `data_quality_status` | `VARCHAR(32)` | `NOT NULL` | `'VERIFIED'` | Constrained enumeration of row-level data health. | `'VERIFIED'`, `'WARNING_ARITHMETIC_MISMATCH'`, `'CORRUPT_DEMOGRAPHICS'` |
| `data_quality_flags` | `TEXT[]` | `NOT NULL` | `'{}'` | Native PostgreSQL array of structured machine-readable error/warning tokens. | `ARRAY[]::TEXT[]`, `ARRAY['WARN_DEMOGRAPHIC_SUM_MISMATCH']` |

#### Constraints & Database-Enforced Coherence
1. **Status Constraint (`chk_ref_ward_quality_status`):**
   ```sql
   CONSTRAINT chk_ref_ward_quality_status 
       CHECK (data_quality_status IN ('VERIFIED', 'WARNING_ARITHMETIC_MISMATCH', 'CORRUPT_DEMOGRAPHICS'))
   ```
2. **Status/Flag Coherence Constraint (`chk_ref_ward_quality_flags_coherence`):**
   ```sql
   CONSTRAINT chk_ref_ward_quality_flags_coherence CHECK (
       (data_quality_status = 'VERIFIED' AND data_quality_flags = '{}') OR
       (data_quality_status != 'VERIFIED' AND cardinality(data_quality_flags) > 0)
   )
   ```
   *Rationale:* This prevents contradictory states. A ward cannot be labeled `'VERIFIED'` if it carries warning flags, nor can it carry warning status without documenting the specific flag tokens.

#### Indexing Strategy
- **B-Tree Index (`idx_ref_wards_quality_status`):** Enables instantaneous partitioning and filtering:
  ```sql
  SELECT * FROM ref_ward_boundaries WHERE data_quality_status = 'WARNING_ARITHMETIC_MISMATCH';
  ```
- **GIN Index (`idx_ref_wards_quality_flags`):** Enables high-performance native PostgreSQL array overlap (`&&`) and containment (`@>`) searches:
  ```sql
  SELECT * FROM ref_ward_boundaries WHERE data_quality_flags @> ARRAY['WARN_DEMOGRAPHIC_SUM_MISMATCH'];
  ```

---

### 2.2 Complete Migration 014 DDL Specification

```sql
-- Migration 014: Municipal Reference Boundaries (Additive & Isolated)
-- Creates reference tables for gazetted municipal corporations, wards, and import audit batches.
-- Does NOT modify existing operational tables (tenants, users, vehicles, bills, etc.).

-- 1. Reference Import Batches (Audit Log for Ingestion Events)
CREATE TABLE IF NOT EXISTS ref_import_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_name VARCHAR(100) NOT NULL,
    source_layer VARCHAR(100) NOT NULL,
    source_url TEXT NOT NULL,
    source_sha256 VARCHAR(64) NOT NULL,
    feature_count INT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED',
    validation_summary JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_ref_import_status CHECK (status IN ('PENDING', 'VALIDATED', 'COMPLETED', 'FAILED'))
);

CREATE INDEX IF NOT EXISTS idx_ref_import_source ON ref_import_batches(source_name, source_layer);

-- 2. Reference Municipal Corporations
CREATE TABLE IF NOT EXISTS ref_municipal_corporations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES ref_import_batches(id) ON DELETE RESTRICT,
    boundary_version VARCHAR(64) NOT NULL,
    source_corporation_id INT NOT NULL,
    corporation_code VARCHAR(32) NOT NULL,
    official_name_en VARCHAR(255) NOT NULL,
    official_name_kn VARCHAR(255) NOT NULL,
    state_or_ut VARCHAR(100) NOT NULL DEFAULT 'Karnataka',
    parent_authority VARCHAR(255) NOT NULL DEFAULT 'Greater Bengaluru Authority',
    statutory_act VARCHAR(255) NOT NULL DEFAULT 'Greater Bengaluru Governance Act, 2024',
    total_gazetted_wards INT NOT NULL DEFAULT 63,
    center_latitude NUMERIC(10, 7) NOT NULL,
    center_longitude NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lon NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lon NUMERIC(10, 7) NOT NULL,
    boundary_geometry JSONB NOT NULL,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    effective_from DATE NOT NULL,
    effective_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_corp_version UNIQUE (boundary_version, corporation_code)
);

CREATE INDEX IF NOT EXISTS idx_ref_corp_code ON ref_municipal_corporations(corporation_code);
CREATE INDEX IF NOT EXISTS idx_ref_corp_geometry ON ref_municipal_corporations USING GIN (boundary_geometry);
CREATE INDEX IF NOT EXISTS idx_ref_corp_bbox ON ref_municipal_corporations(bounding_box_min_lat, bounding_box_max_lat, bounding_box_min_lon, bounding_box_max_lon);

-- 3. Reference Ward Boundaries (Gazetted 63 Ward Polygons & Demographic Metadata)
CREATE TABLE IF NOT EXISTS ref_ward_boundaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES ref_import_batches(id) ON DELETE RESTRICT,
    corporation_id UUID NOT NULL REFERENCES ref_municipal_corporations(id) ON DELETE RESTRICT,
    boundary_version VARCHAR(64) NOT NULL,
    source_feature_id VARCHAR(64) NOT NULL,
    source_ward_number INT NOT NULL,
    ward_code VARCHAR(32) NOT NULL,
    ward_name_en VARCHAR(255) NOT NULL,
    ward_name_kn VARCHAR(255) NOT NULL,
    assembly_constituency_number INT NOT NULL,
    assembly_constituency_name_en VARCHAR(255) NOT NULL,
    assembly_constituency_name_kn VARCHAR(255) NOT NULL,
    zone_code VARCHAR(32) NOT NULL,
    zone_name VARCHAR(100) NOT NULL,
    returning_officer_division VARCHAR(255),
    assistant_returning_officer_division VARCHAR(255),
    census_population_total INT,
    census_population_male INT,
    census_population_female INT,
    center_latitude NUMERIC(10, 7) NOT NULL,
    center_longitude NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lon NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lon NUMERIC(10, 7) NOT NULL,
    boundary_geometry JSONB NOT NULL,
    validation_status VARCHAR(32) NOT NULL DEFAULT 'VALIDATED',
    data_quality_status VARCHAR(32) NOT NULL DEFAULT 'VERIFIED',
    data_quality_flags TEXT[] NOT NULL DEFAULT '{}',
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_ward_version UNIQUE (boundary_version, corporation_id, source_ward_number),
    CONSTRAINT chk_ref_ward_status CHECK (validation_status IN ('VALIDATED', 'QUARANTINED', 'SUPERSEDED')),
    CONSTRAINT chk_ref_ward_quality_status CHECK (data_quality_status IN ('VERIFIED', 'WARNING_ARITHMETIC_MISMATCH', 'CORRUPT_DEMOGRAPHICS')),
    CONSTRAINT chk_ref_ward_quality_flags_coherence CHECK (
        (data_quality_status = 'VERIFIED' AND data_quality_flags = '{}') OR
        (data_quality_status != 'VERIFIED' AND cardinality(data_quality_flags) > 0)
    )
);

CREATE INDEX IF NOT EXISTS idx_ref_wards_corp_number ON ref_ward_boundaries(corporation_id, source_ward_number);
CREATE INDEX IF NOT EXISTS idx_ref_wards_geometry ON ref_ward_boundaries USING GIN (boundary_geometry);
CREATE INDEX IF NOT EXISTS idx_ref_wards_bbox ON ref_ward_boundaries(bounding_box_min_lat, bounding_box_max_lat, bounding_box_min_lon, bounding_box_max_lon);
CREATE INDEX IF NOT EXISTS idx_ref_wards_quality_status ON ref_ward_boundaries(data_quality_status);
CREATE INDEX IF NOT EXISTS idx_ref_wards_quality_flags ON ref_ward_boundaries USING GIN (data_quality_flags);
```

---

## 3. Importer Persistence & Mapping Verification

In [`src/services/municipal-reference.service.ts`](file:///d:/project/src/services/municipal-reference.service.ts), the SQL `INSERT` statement for `ref_ward_boundaries` was inspected and verified:
- **Columns:** 28 distinct columns are populated.
- **Parameters:**
  - `$27`: `w.dataQualityStatus || 'VERIFIED'`
  - `$28`: `w.dataQualityFlags || []`
- **Batch-Level Summary Preservation:**
  `ref_import_batches.validation_summary` persists:
  - `totalFeatures`: 63
  - `validFeatures`: 63
  - `quarantinedFeatures`: 0
  - `featuresWithWarningsCount`: 10
  - `demographicWarnings`: Array of 10 discrepancy items including `sourceWardNumber`, `wardName`, `census_population_total`, `census_population_male`, `census_population_female`, and `difference`.
  - `quarantinedReports`: `[]`

---

## 4. Rollback Script Safety Review

The rollback script [`scripts/rollback-bengaluru-central.sql`](file:///d:/project/scripts/rollback-bengaluru-central.sql) was inspected against strict safety requirements:

1. **Foreign Key Dependency Pre-Check:**
   Before dropping any tables, the script executes an informational query against `information_schema.table_constraints` to detect any downstream tables that have added foreign keys referencing `ref_ward_boundaries`, `ref_municipal_corporations`, or `ref_import_batches`. If dependencies exist, it raises an exception and aborts.
2. **Reverse Dependency Drop Order:**
   Drops are performed strictly child-to-parent using `RESTRICT` (never `CASCADE`):
   ```sql
   DROP TABLE IF EXISTS ref_ward_boundaries RESTRICT;
   DROP TABLE IF EXISTS ref_municipal_corporations RESTRICT;
   DROP TABLE IF EXISTS ref_import_batches RESTRICT;
   ```
3. **Narrow Migration History Cleanup:**
   The script removes *only* the specific migration record:
   ```sql
   DELETE FROM schema_migrations WHERE name = '014_municipal_reference_boundaries.sql';
   ```
   It never executes `TRUNCATE schema_migrations` or affects migrations 001–013.

---

## 5. Automated Test Suite & Static SQL Verification

The automated test suite in [`tests/bengaluru-central-importer.test.ts`](file:///d:/project/tests/bengaluru-central-importer.test.ts) was executed via `npx tsx --test`.

### 5.1 Test Results Summary
- **Total Test Suites:** 12
- **Total Tests:** 57
- **Passing Tests:** 57
- **Failing Tests:** 0
- **Cancelled / Skipped:** 0
- **Execution Time:** ~280 ms

### 5.2 Key Verified Test Scenarios
1. **Clean Wards:** Verified wards receive `dataQualityStatus = 'VERIFIED'` and `dataQualityFlags = []`.
2. **Warning-Bearing Wards:** Wards with $\text{TOT\_M} + \text{TOT\_F} > \text{TOT\_P}$ receive `dataQualityStatus = 'WARNING_ARITHMETIC_MISMATCH'` and `dataQualityFlags = ['WARN_DEMOGRAPHIC_SUM_MISMATCH']`.
3. **Invalid Status/Flag Combinations & Coherence:** Verified that:
   - `'VERIFIED'` with non-empty flags fails coherence check with `ERR_INCOHERENT_QUALITY_FLAGS`.
   - `'WARNING_ARITHMETIC_MISMATCH'` with empty flags fails coherence check with `ERR_INCOHERENT_QUALITY_FLAGS`.
   - `'CORRUPT_DEMOGRAPHICS'` with empty flags fails coherence check with `ERR_INCOHERENT_QUALITY_FLAGS`.
   - Unrecognized status values (e.g. `'INVALID_STATUS'`) fail check with `ERR_INVALID_QUALITY_STATUS`.
   - Application importer validates status/flag coherence before attempting database writes.
4. **Persistence Mapping:** Verified that mock live execution correctly binds `$27` and `$28` and stores `demographicWarnings` in batch summary.
5. **Static Migration 014 SQL:** Verified that all required columns, check constraints, coherence rules, and indexes exist in the unapplied SQL.
6. **Static Rollback SQL:** Verified that foreign-key dependency guard, reverse-dependency drop order, and narrow migration cleanup exist in the rollback script.
7. **TypeScript Build (`npm run build`):** Clean compilation (`tsc` exited with code 0).

---

## 6. Live Database State Confirmation (Zero Side-Effects)

A live read-only inspection of the PostgreSQL database was performed using database client queries:

```
Public Tables Count: 28
Applied Migrations: 13 (001_initial_schema through 013_cash_collection_acknowledgements)
Migration 014 Applied: FALSE
Objects Created by 014: NONE
Operational/Demo Rows Modified: 0
```

The database remains in its clean, pre-migration baseline state.

---

## 7. Files Modified During Gate 3A Preparation

| File Path | Description of Changes |
| :--- | :--- |
| [`src/db/migrations/014_municipal_reference_boundaries.sql`](file:///d:/project/src/db/migrations/014_municipal_reference_boundaries.sql) | Added `data_quality_status`, `data_quality_flags`, `chk_ref_ward_quality_status`, `chk_ref_ward_quality_flags_coherence`, `idx_ref_wards_quality_status`, and GIN index `idx_ref_wards_quality_flags`. |
| [`src/services/municipal-reference-validator.ts`](file:///d:/project/src/services/municipal-reference-validator.ts) | Added `VALID_DATA_QUALITY_STATUSES`, `DataQualityStatus`, and `validateQualityStatusAndFlagsCoherence` helper enforcing exact DB check constraints in application memory; updated `ValidatedWardFeature`. |
| [`src/services/municipal-reference.service.ts`](file:///d:/project/src/services/municipal-reference.service.ts) | Enforced `validateQualityStatusAndFlagsCoherence` prior to insert queries; bound `dataQualityStatus` and `dataQualityFlags` to insert parameters `$27` and `$28`; recorded `demographicWarnings` in `ref_import_batches.validation_summary`. |
| [`tests/bengaluru-central-importer.test.ts`](file:///d:/project/tests/bengaluru-central-importer.test.ts) | Added 8 dedicated unit test cases for valid vs invalid quality status/flag combinations and coherence enforcement, static SQL inspection tests for Migration 014 and rollback script; verified mock execution persistence mapping (57 total tests passing). |
| [`docs/bengaluru-central-phase2-data-contract.md`](file:///d:/project/docs/bengaluru-central-phase2-data-contract.md) | Updated Section 3 DDL and Section 3.1 with finalized row-level schema, coherence constraint, and GIN indexing contract. |
| [`docs/bengaluru-central-phase2-validation-plan.md`](file:///d:/project/docs/bengaluru-central-phase2-validation-plan.md) | Updated Stage 8 to document row-level and batch-level persistence under Gate 3A. |
| [`docs/bengaluru-central-gate3a-schema-review.md`](file:///d:/project/docs/bengaluru-central-gate3a-schema-review.md) | Created and finalized this review report. |

---

## 8. Assumptions, Operational Limitations & Known Boundary Conditions

1. **PostGIS Omission:** PostGIS is not enabled in this PostgreSQL 18 instance. All topological containment, linear ring closure, and interior marker point calculations remain evaluated in the TypeScript application layer before insertion. Database GIN indexes on `boundary_geometry` accelerate JSON document queries, not 2D spatial queries. B-Tree indexes on numeric bounding box coordinates provide fast window pre-filtering.
2. **Official Source Demographic Discrepancies:** The 10 wards with $\text{TOT\_M} + \text{TOT\_F} > \text{TOT\_P}$ reflect clerical anomalies in official GBA/BBMP published Census 2011 projected tables. They are tracked with `data_quality_status = 'WARNING_ARITHMETIC_MISMATCH'` and `data_quality_flags = ARRAY['WARN_DEMOGRAPHIC_SUM_MISMATCH']`. No values have been altered or estimated.
3. **DWCC / Processing Facilities Exclusion:** Legacy Dry Waste Collection Centre (DWCC) and processing plant data remains strictly excluded (Category F) until an authorized 2026-reconciled roster is provided.
4. **Non-Execution Invariant:** Migration 014 has **not** been applied. No municipal records have been imported.

---

## 9. Gate 3A Sign-Off & Hold

Gate 3A preparation is complete. All code, schemas, documentation, and tests are verified and synchronized.

> [!IMPORTANT]
> **GATE 3B HOLD:**  
> The agent has stopped and is awaiting explicit authorization before executing migration 014 or importing real municipal boundary records.
