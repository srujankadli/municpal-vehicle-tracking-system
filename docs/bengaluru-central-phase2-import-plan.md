# Bengaluru Central City Corporation — Import & Migration Plan
## Phase 2 Specification: Dry-Run Importer, Rollback Protocol & Integration Architecture

**Document Version:** 1.1.0 (Phase 2.1 Safety Review Corrected — Design Only)  
**Phase:** 2 of 5 (Data Contract & Import Design — Pre-Import Safety Review)  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Status:** DESIGN ONLY — Zero Database Writes Permitted  

---

## 1. Migration Overview & Non-Destructive Principles

This import and migration plan outlines the exact technical sequence for ingesting the verified **Bengaluru Central City Corporation** outer boundary and **63 statutory ward MultiPolygons** into the Smart Municipal Waste Management Platform.

### Core Non-Destructive Invariants
1. **Design Only in Phase 2:** No database migrations will be run, no tables created, and no records written during this phase.
2. **Strict Additive Separation:** Reference data resides in dedicated `ref_*` tables. No existing table (`tenants`, `users`, `properties`, `bills`, `journal_entries`, `vehicles`, etc.) is altered or dropped.
3. **Repeatable Dry-Run Importer:** The importer tool defaults to dry-run mode (`--dry-run`), evaluating all 63 features, checking coordinate invariants, and producing an auditable report without writing to PostgreSQL.
4. **Initial Import Strictly INSERT ONLY:** The initial import will never update or delete existing database records. If any records already exist for the corporation or wards under the active version, the importer aborts with a collision error.
5. **Zero Impact on Baseline Data:** Pre- and post-import verification queries assert that baseline row counts across all 28 existing tables remain unchanged.

---

## 2. Proposed Database Migration (`014_municipal_reference_boundaries.sql`)

When approved in Phase 3, the database schema will be updated via a standard, versioned migration file:
- **Migration Path:** `src/db/migrations/014_municipal_reference_boundaries.sql`
- **Execution Role:** `waste_migration_user` (Schema Owner)
- **Runtime Access Role:** `waste_app_user` (Granted `SELECT` privilege on reference tables; no direct write access).

### Proposed Migration Content (DDL)
```sql
-- Migration: 014_municipal_reference_boundaries.sql
-- Description: Additive reference schema for Greater Bengaluru Authority corporation and ward boundaries
-- Phase: 3 (Approved Reference Data Transition)

CREATE TABLE IF NOT EXISTS ref_import_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_authority VARCHAR(255) NOT NULL,
    source_endpoint_url TEXT NOT NULL,
    dataset_identifier VARCHAR(100) NOT NULL,
    boundary_version VARCHAR(64) NOT NULL, -- e.g. 'GBA-DELIM-2025-INTERNAL-V1' (Internal Platform Convention)
    retrieval_timestamp TIMESTAMPTZ NOT NULL,
    source_record_count_matched INT NOT NULL DEFAULT 0,
    source_record_count_returned INT NOT NULL DEFAULT 0,
    total_features_queried INT NOT NULL DEFAULT 0,
    features_imported INT NOT NULL DEFAULT 0,
    features_quarantined INT NOT NULL DEFAULT 0,
    features_superseded INT NOT NULL DEFAULT 0,
    payload_sha256_hash VARCHAR(64) NOT NULL,
    raw_source_payload JSONB NOT NULL,
    import_status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED',
    validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_ref_batch_status CHECK (import_status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED', 'DRY_RUN'))
);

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
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_corp_version UNIQUE (boundary_version, corporation_code)
);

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
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_ward_version UNIQUE (boundary_version, corporation_id, source_ward_number),
    CONSTRAINT chk_ref_ward_status CHECK (validation_status IN ('VALIDATED', 'QUARANTINED', 'SUPERSEDED'))
);

-- Grant scoped read-only access to runtime application role
GRANT SELECT ON ref_import_batches TO waste_app_user;
GRANT SELECT ON ref_municipal_corporations TO waste_app_user;
GRANT SELECT ON ref_ward_boundaries TO waste_app_user;
```

---

## 3. Repeatable Dry-Run Importer CLI Architecture

The proposed import worker will be built at `scripts/import-bengaluru-central.ts`.

### CLI Interface & Arguments
```bash
# Default mode: DRY RUN (Zero database writes, reports validation reconciliation)
npx tsx scripts/import-bengaluru-central.ts --dry-run

# Live execution mode (Requires explicit command line argument)
npx tsx scripts/import-bengaluru-central.ts --execute
```

### 3.1 Source Completeness & Anomaly Detection Invariants
The importer does **not** rely solely on expecting 63 features. It implements robust, multi-layer completeness verification:
1. **Pagination & Truncation Detection:**
   - Evaluates GeoServer metadata fields `numberMatched` and `numberReturned`.
   - If `numberReturned < numberMatched`, pagination or truncation occurred; the importer aborts immediately with `ERR_RESPONSE_TRUNCATED`.
   - Inspects the HTTP response payload to confirm valid JSON termination (rejects severed socket streams).
   - Scans for OGC `<ServiceExceptionReport>` or error JSON returned on server timeout or memory exhaustion.
2. **Missing Features & Sequence Verification:**
   - Compares the set of returned `properties.ward_id` values against the complete expected statutory set $\{1, 2, \dots, 63\}$.
   - Detects any missing ward indices or gaps; if any expected ward number is missing, aborts with `ERR_MISSING_STATUTORY_WARD`.
3. **Unexpected Corporation Value Detection:**
   - Every feature must have `properties.Corporation === 'Central'` and `properties.corporation_id === 1`.
   - If a feature belongs to another corporation (e.g. 'North', 'South', 'East', 'West') or has a null corporation property, it is flagged and rejected with `ERR_UNEXPECTED_CORPORATION`.
4. **Duplicate Feature ID Detection:**
   - In-memory `Set` structures track `source_feature_id` (e.g. `'ward_369_final.42'`), `properties.ward_id`, and `properties.ward_name`.
   - Any collision within the response payload immediately fails the batch with `ERR_DUPLICATE_FEATURE_IN_SOURCE`.
5. **Source Layer Schema Drift Detection:**
   - Validates that mandatory GeoServer attribute keys (`ward_id`, `ward_name`, `Corporation`, `zone`, `ac`, `TOT_P`, `TOT_M`, `TOT_F`) are present with their expected primitive types.
   - If GeoServer alters attribute naming or drops fields, the importer refuses to process the batch and emits `ERR_SOURCE_SCHEMA_DRIFT`.

### 3.2 Provenance & Snapshot Archival
1. **Raw Payload Archival:** The raw response string from GeoServer is hashed via SHA-256 and stored verbatim in `ref_import_batches.raw_source_payload`.
2. **Local Reproducible Snapshot (Live Execute Mode Only):** In live execution mode (`--execute`), the importer automatically persists a copy to `artifacts/snapshots/bengaluru-central-wfs-snapshot-<sha256>.json` for offline reproducibility and forensic verification. In `--dry-run` mode, file writing and directory creation are strictly omitted to guarantee a completely non-mutating, zero-filesystem-write execution path.
3. **Internal Version Attribution:** Because the WFS service does not provide an official version or publication date, the version field is explicitly recorded as `GBA-DELIM-2025-INTERNAL-V1` (internal platform convention).

---

## 4. Rollback & Emergency Recovery Protocol

In the event that an approved migration or import must be reverted:

### 4.1 Narrowly Scoped Rollback Procedure
Under no circumstances may `schema_migrations` be truncated or broadly cleaned. The rollback procedure is strictly isolated to the exact migration record `014_municipal_reference_boundaries.sql`.

```sql
-- ROLLBACK SCRIPT FOR MIGRATION 014 (scripts/rollback-bengaluru-central.sql)
BEGIN;

-- 1. Pre-check: Ensure no foreign keys from external tables reference reference boundaries
DO $$
DECLARE
    dependent_count INT;
BEGIN
    SELECT COUNT(*) INTO dependent_count
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
    WHERE ccu.table_name IN ('ref_ward_boundaries', 'ref_municipal_corporations', 'ref_import_batches')
      AND tc.table_name NOT IN ('ref_ward_boundaries', 'ref_municipal_corporations', 'ref_import_batches')
      AND tc.constraint_type = 'FOREIGN KEY';

    IF dependent_count > 0 THEN
        RAISE EXCEPTION 'Rollback blocked: % dependent foreign key constraints found on reference tables.', dependent_count;
    END IF;
END $$;

-- 2. Drop reference tables in reverse dependency order (RESTRICT prevents accidental drops)
DROP TABLE IF EXISTS ref_ward_boundaries RESTRICT;
DROP TABLE IF EXISTS ref_municipal_corporations RESTRICT;
DROP TABLE IF EXISTS ref_import_batches RESTRICT;

-- 3. Narrowly delete ONLY migration 014 from migration history
DELETE FROM schema_migrations WHERE name = '014_municipal_reference_boundaries.sql';

COMMIT;
```

### 4.2 Behavior with Dependent Objects and Imported Records
1. **Behavior with Dependent Objects:**
   - The rollback script uses `DROP TABLE ... RESTRICT` rather than `CASCADE`.
   - If downstream application tables, views, or foreign keys have been added that reference `ref_ward_boundaries` or `ref_municipal_corporations`, PostgreSQL **refuses the drop**, raising a dependency error.
   - This prevents accidental cascading deletion of application-level records or breaking downstream foreign keys.
2. **Behavior with Imported Records:**
   - If records exist in `ref_ward_boundaries` and `ref_municipal_corporations`, dropping the tables purges the reference geometries and metadata.
   - Because core operational tables (`users`, `tenants`, `bills`, `properties`, `journal_entries`, etc.) have zero foreign keys referencing `ref_*` tables at this stage, dropping reference tables has **zero effect on core operational data**.

### 4.3 Database Integrity Post-Rollback Assertions
A post-rollback check asserts that:
1. All three `ref_*` tables are removed cleanly.
2. The `schema_migrations` table count reverts to exactly 13. Unrelated migration records (`001` through `013`) remain completely intact.
3. Baseline row counts across all 28 core application tables match the Phase 1 audit baseline.

---

## 5. Post-Import Verification Assertions

Upon an approved Phase 3 execution, the verification suite will run these queries:

```sql
-- Assertion 1: Exact Corporation Count
SELECT COUNT(*) = 1 AS corp_ok FROM ref_municipal_corporations WHERE corporation_code = 'BCCC';

-- Assertion 2: Exact Statutory Ward Count
SELECT COUNT(*) = 63 AS wards_ok FROM ref_ward_boundaries rwb
JOIN ref_municipal_corporations rmc ON rwb.corporation_id = rmc.id
WHERE rmc.corporation_code = 'BCCC' AND rwb.is_current = TRUE;

-- Assertion 3: Zero Out-of-Bounds Coordinates
SELECT COUNT(*) = 0 AS bounds_ok FROM ref_ward_boundaries
WHERE center_latitude < 12.90 OR center_latitude > 13.06
   OR center_longitude < 77.50 OR center_longitude > 77.72;

-- Assertion 4: Baseline Core Table Stability (Zero Unintended Modifications)
SELECT
  (SELECT COUNT(*) FROM tenants WHERE is_demo = TRUE) = 2 AS tenants_intact,
  (SELECT COUNT(*) FROM users) = 6 AS users_intact,
  (SELECT COUNT(*) FROM user_roles) = 5 AS roles_intact,
  (SELECT COUNT(*) FROM bills) = 0 AS bills_intact,
  (SELECT COUNT(*) FROM payment_transactions) = 0 AS payments_intact;
```

---

## 6. Frontend Reference Consumption Design (Design Only — Zero Code Changes in Phase 2)

### 6.1 Proposed Read-Only Reference API Endpoints
To allow frontend dashboards to consume verified municipal reference data without exposing database tables:
- **`GET /api/v1/reference/bengaluru-central/corporation`**:
  - Returns corporation metadata, official Kannada/English names, parent authority, and outer bounding polygon.
- **`GET /api/v1/reference/bengaluru-central/wards`**:
  - Returns the list of 63 wards with ward numbers, names, assembly constituencies, zones, and MultiPolygon geometry.
- **`GET /api/v1/reference/bengaluru-central/wards/:wardNumber`**:
  - Returns detailed boundary geometry and demographic metrics for a specific ward.

### 6.2 SVG Projection Map Integration (`geo-projection.ts`)
Currently, `geo-projection.ts` uses hardcoded fallback bounds for Pune ($[18.5190..18.5280, 73.8530..73.8660]$).
In Phase 4, the frontend will be updated additively:
1. When a user selects Bengaluru Central City Corporation, the map container queries `/api/v1/reference/bengaluru-central/corporation`.
2. The dynamic bounding box $[12.90..13.06, 77.50..77.72]$ is passed into `projectGeoToSvg`.
3. The SVG canvas renders the real delimitation polygon outlines of the 63 wards directly in vector graphics.
4. **No Google Maps API or paid map service is required.** The existing vector SVG projection provides zero-cost, high-performance rendering.

### 6.3 UI Provenance & Freshness Badges
The UI will display an explicit provenance footer:
- **Source Authority:** Greater Bengaluru Authority / BBMP Enterprise GIS
- **Boundary Version:** Internal Convention: Gazetted Delimitation 2024/2025 (`GBA-DELIM-2025-INTERNAL-V1`)
- **Last Verified Date:** 29 October 2026
- **Operational Simulation Notice:** Prominently explains that reference boundaries represent legal administrative limits, not live truck positions.

---

## 7. Approval Boundary: Four Distinct Approval Gates

To eliminate the risk of accidental execution or premature data writes, the rollout is partitioned into four independent, sequential approval gates:

```
+-------------------------------------------------------------------------------------------------------------------+
| FOUR-GATE APPROVAL BOUNDARY                                                                                       |
+-------------------------------------------------------------------------------------------------------------------+
| Gate 1: Code Review Gate                                                                                          |
| Action: Prepare migration SQL and importer TypeScript scripts in local workspace.                                 |
| Restriction: ZERO database access. Requires explicit operator review of DDL and logic before proceeding.          |
+-------------------------------------------------------------------------------------------------------------------+
| Gate 2: Read-Only Dry-Run Gate                                                                                    |
| Action: Execute importer in --dry-run mode against live OGC WFS endpoint.                                         |
| Restriction: ZERO database writes. Emits reconciliation report verifying all 63 features pass validation.         |
| Requires explicit operator sign-off on dry-run report.                                                            |
+-------------------------------------------------------------------------------------------------------------------+
| Gate 3: Schema Migration Gate                                                                                     |
| Action: Apply migration 014_municipal_reference_boundaries.sql to PostgreSQL.                                     |
| Restriction: Creates 3 empty reference tables. Modifies zero core application tables. Assert 14 migrations total. |
| Requires explicit operator approval to execute migration.                                                         |
+-------------------------------------------------------------------------------------------------------------------+
| Gate 4: Live Reference Import Gate                                                                                |
| Action: Execute importer in --execute mode to insert 1 corporate boundary and 63 ward polygons.                   |
| Restriction: Atomic transaction. INSERT ONLY. Aborts on collision. Post-import verification assertions verified.  |
| Requires final operator approval to execute live ingestion.                                                       |
+-------------------------------------------------------------------------------------------------------------------+
```

---

## 8. Assumptions & Unresolved Gaps Summary

| Item | Status in Phase 2 | Treatment in Reference Importer |
| :--- | :--- | :--- |
| **63 Ward Delimitation MultiPolygons** | **Proven & Verified (Phase 1 & 2)** | Ingested into `ref_ward_boundaries` with full provenance. |
| **Corporation Outer Bounding Polygon** | **Proven & Verified (Phase 1 & 2)** | Ingested into `ref_municipal_corporations`. |
| **Sub-Ward Micro-Sanitation Beats** | **UNRESOLVED** | Not published as open GIS layers. Localities will be mapped to ward centroids pending official beat data. |
| **Dry Waste Collection Centres (DWCC)** | **UNRESOLVED / EXCLUDED** | Legacy DWCC data is stale (2017-2021). **Explicitly excluded** from automated import. |
| **Live Vehicle Telemetry (GPS)** | **UNRESOLVED / SIMULATED** | No public streaming API exists. Telemetry remains explicitly tagged as `source_type = 'SIMULATION'`. |
| **Citizen Property Tax Assessment Roll** | **RESTRICTED / EXCLUDED** | Private citizen records. Bulk scraping strictly prohibited. Property claiming handled via self-service OTP. |
| **Gazetted Monthly SWM User Fees** | **UNRESOLVED** | Exact monthly waste fee schedule pending formal gazette sign-off by Municipal Finance Committee. |
