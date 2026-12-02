# Bengaluru Central City Corporation — Phase 2.1 Safety Review
## Final Architectural & Safety Audit Prior to Municipal Reference Data Import

**Document Version:** 1.0.0 (Safety Review Report)  
**Phase:** 2.1 (Final Safety Review & Design Governance)  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Parent Authority:** Greater Bengaluru Authority (GBA)  
**Date:** 29 October 2026  
**Status:** COMPLETE — DESIGN REVIEW ONLY (Zero Database Writes, Migrations, or Application Changes Executed)  

---

## Executive Summary

Phase 2.1 conducts an exhaustive pre-import safety review of the municipal boundary ingestion architecture for **Bengaluru Central City Corporation** (63 wards). Prior to any database schema modification or reference data ingestion in Phase 3, this document formalizes the defensive controls, failure recovery mechanisms, spatial validation semantics, provenance records, and explicit human-in-the-loop approval gates.

All design recommendations in `docs/bengaluru-central-phase2-data-contract.md`, `docs/bengaluru-central-phase2-import-plan.md`, and `docs/bengaluru-central-phase2-validation-plan.md` have been reviewed and updated in accordance with the seven core safety criteria detailed below.

---

## 1. Rollback Safety & Dependency Analysis

### 1.1 Replacement of Broad Rollback Proposals with Narrowly Scoped SQL
In previous draft architectures, down-migrations could inadvertently risk broader history disruption if written with overly general statements. In Phase 2.1, any broad deletion or reset of `schema_migrations` is strictly prohibited. The down-migration is isolated with surgical precision:

```sql
-- Narrowly scoped down-migration (scripts/rollback-bengaluru-central.sql)
BEGIN;

-- Pre-check: Ensure no foreign keys from external tables reference reference boundaries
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
        RAISE EXCEPTION 'Rollback blocked: % external foreign key constraints depend on municipal reference tables.', dependent_count;
    END IF;
END $$;

-- Drop reference tables in strict reverse-dependency order with RESTRICT
DROP TABLE IF EXISTS ref_ward_boundaries RESTRICT;
DROP TABLE IF EXISTS ref_municipal_corporations RESTRICT;
DROP TABLE IF EXISTS ref_import_batches RESTRICT;

-- Delete solely and strictly the migration 014 record; never touch 001..013
DELETE FROM schema_migrations WHERE name = '014_municipal_reference_boundaries.sql';

COMMIT;
```

### 1.2 Behavior with Dependent Objects
- **`RESTRICT` Enforcement:** The rollback executes `DROP TABLE ... RESTRICT` rather than `CASCADE`. If downstream application modules (e.g. future routes, ward assignment tables, or analytical views) have established foreign keys pointing to `ref_ward_boundaries(id)` or `ref_municipal_corporations(id)`, PostgreSQL immediately raises an exception and aborts the transaction.
- **Protection Against Hidden Cascades:** Prohibiting `CASCADE` eliminates the risk of PostgreSQL silently dropping dependent views, child tables, or foreign key constraints in operational schemas.
- **Resolution Path:** If dependent objects exist, an operator must first review and decouple the downstream operational references before reference boundaries can be reverted.

### 1.3 Behavior with Imported Records
- If records have already been written to `ref_ward_boundaries` and `ref_municipal_corporations`, executing the rollback completely discards those reference records.
- Because core operational tables (`users`, `tenants`, `bills`, `properties`, `journal_entries`, `vehicles`, etc.) have zero foreign key relationships pointing to `ref_*` tables at this stage, dropping reference tables has **zero effect on core operational data**. Core table row counts remain completely identical to the pre-import baseline.

---

## 2. Source Completeness & Anomaly Detection

Relying merely on a static check of `count === 63` is unsafe because a truncated payload could coincidentally contain 63 features from other corporations, or skip a ward while duplicating another. The importer implements five distinct anomaly detection layers:

### 2.1 Pagination & Response Truncation Detection
- **GeoServer Metadata Attributes:** The OGC WFS GeoJSON response includes top-level metadata: `numberMatched` (total features matching the query on the server) and `numberReturned` (total features serialized in this response).
  - The importer asserts:
    $$\text{numberReturned} == \text{numberMatched}$$
  - If $\text{numberReturned} < \text{numberMatched}$, server pagination or truncation occurred; the importer aborts with `ERR_RESPONSE_TRUNCATED`.
- **Stream Termination Assertion:** The importer checks that the received byte stream closes with valid JSON tokens (`]}`). If an HTTP socket drops or an intermediate proxy truncates the response, JSON parsing fails closed before any processing occurs.
- **OGC Error Payload Scanning:** The importer checks whether the response body contains `<ServiceExceptionReport>` or error JSON keys (`exceptions`, `error`) returned on server timeout or memory limits.

### 2.2 Missing Features & Sequence Verification
- The 63 gazetted wards of Bengaluru Central Corporation span statutory ward numbers `1` through `63`.
- Rather than counting rows, the importer computes the exact set difference:
  $$\Delta = \{1, 2, 3, \dots, 63\} \setminus \{w.\text{ward\_id} \mid w \in \text{features}\}$$
- If $|\Delta| > 0$, specific missing ward numbers are logged, and the batch is aborted with `ERR_MISSING_STATUTORY_WARD`.

### 2.3 Unexpected Corporation Value Detection
- Every single feature in the FeatureCollection is checked:
  - `properties.Corporation === 'Central'` (case-insensitive)
  - `properties.corporation_id === 1`
- If any feature belongs to 'North', 'South', 'East', 'West', or has null corporation metadata, it is flagged and rejected with `ERR_UNEXPECTED_CORPORATION`.

### 2.4 Duplicate Feature ID Detection
- The importer maintains in-memory collision sets for:
  - `source_feature_id` (e.g. `'ward_369_final.42'`)
  - `properties.ward_id` (e.g. `42`)
  - `properties.ward_name` (e.g. `'Vasanth Nagar'`)
- If any identifier appears more than once within the incoming payload, the batch fails validation with `ERR_DUPLICATE_FEATURE_IN_SOURCE`.

### 2.5 Source Layer Schema Drift Detection
- Before field extraction, the importer validates that mandatory GeoServer property keys are present with their expected primitive types (`ward_id`: number, `ward_name`: string, `zone`: string, `ac`: string, `TOT_P`: number, etc.).
- If GeoServer renames attributes (e.g. `ward_id` to `wid`) or alters data types, the importer fails with `ERR_SOURCE_SCHEMA_DRIFT` instead of populating null values.

---

## 3. Geometry Validation: Topological Containment vs Bounding Box

### 3.1 Distinction Between Approximate Envelope and Topological Containment
- **Approximate Planar Bounding-Box:**
  - Coordinates: $\text{Lat} \in [12.90, 13.06]$, $\text{Lon} \in [77.50, 77.72]$.
  - **Purpose:** Fast computational filter (Stage 2) to reject gross projection errors, inverted coordinate pairs ($[lat, lon]$ vs $[lon, lat]$), or unprojected UTM coordinates.
  - **Limitation:** A bounding box is a rectangular envelope. It cannot determine whether a ward sits inside the jagged administrative boundary of Bengaluru Central City Corporation or protrudes into neighbouring East or South Corporations.
- **Topological Containment Validation:**
  - Evaluates whether candidate ward polygons actually lie inside the official corporate boundary polygon of Bengaluru Central Corporation (`gba_boundary:gba_corporation_boundary`, `corporation_id=1`).
  - **Algorithm:** Executed in application memory (Node.js/TypeScript) using the **Ray-Casting Algorithm (Jordan Curve Theorem)**:
    - Every vertex $(x_w, y_w)$ of each candidate ward polygon is tested against the exterior ring(s) and interior hole(s) of the corporate MultiPolygon.
    - An infinite horizontal ray is cast from each vertex; the count of intersections with polygon edges determines interior vs exterior status.
    - Ward vertices must fall strictly within the exterior ring and outside any exclusion holes.
  - If any candidate ward centroid or $>0.1\%$ of its vertices fall outside the corporate boundary, the feature is quarantined with `ERR_TOPOLOGICAL_CONTAINMENT_FAILED`.

### 3.2 Formal Geometry Integrity Checks
1. **Valid GeoJSON Structure:** Feature geometry must be an RFC 7946 GeoJSON `MultiPolygon` (or single `Polygon` normalized to `MultiPolygon` by wrapping coordinates).
2. **Linear Ring Closure:** Every linear ring must have identical first and last coordinates:
   $$(x_0, y_0) = (x_n, y_n)$$
3. **Minimum Vertex Complexity:** Every linear ring must contain at least 4 coordinate pairs (3 distinct vertices forming a closed triangle).
4. **Finite Coordinates:** All coordinate values must be finite IEEE 754 floats. Any occurrence of `NaN`, `null`, `undefined`, or `Infinity` causes immediate rejection (`ERR_NON_FINITE_COORDINATE`).
5. **WGS84 Range Limits:**
   $$-180.0 \le \text{longitude} \le 180.0, \quad -90.0 \le \text{latitude} \le 90.0$$
6. **Axis Inversion Detection:** If latitude exceeds 90.0 (e.g. $77.5^\circ$), the importer flags coordinate axis inversion and rejects with `ERR_INVERTED_COORDINATE_AXES`.

---

## 4. Provenance & Version Designation

### 4.1 Absence of Official Source Versioning
- **Audit Finding:** Detailed inspection of the GeoServer WFS capabilities and feature payloads for layer `gba_boundary:ward_369_final` confirms that **the source service does NOT publish an official version identifier, release tag, or publication date**.
- **Governance Mandate:** The platform must not falsely represent internal version tags as official government designations.
- **Internal Platform Convention:**
  - The version identifier `GBA-DELIM-2025-INTERNAL-V1` is explicitly documented and labeled as an **internal platform convention**, derived from the statutory ward delimitation published under the *Greater Bengaluru Governance Act, 2024*.
  - All database columns, audit logs, and UI badges will clearly designate this identifier as `Internal Version: GBA-DELIM-2025-INTERNAL-V1`.

### 4.2 Raw Payload Snapshot & SHA-256 Digest Retention
To ensure non-repudiation and forensic reproducibility:
1. **Cryptographic Hashing:** The exact raw JSON byte string received from GeoServer is hashed via SHA-256 before parsing.
2. **Database Payload Archival:** The raw response payload is persisted verbatim in `ref_import_batches.raw_source_payload` (`JSONB`) alongside its 64-character hex digest in `ref_import_batches.payload_sha256_hash`.
3. **Local File Snapshot:** A reproducible static snapshot is preserved on disk at:
   `artifacts/snapshots/bengaluru-central-wfs-snapshot-<sha256>.json`
4. **Metadata Linage:** Each imported ward record in `ref_ward_boundaries` links to `import_batch_id`, retaining an immutable reference to the raw source snapshot and retrieval timestamp.

---

## 5. First-Import Policy, Collision Handling & Future Version Staging

### 5.1 First-Import Invariant: Strictly INSERT ONLY
- The initial import must **never** update, overwrite, or delete existing database records.
- If any records already exist in `ref_municipal_corporations` or `ref_ward_boundaries` under `boundary_version = 'GBA-DELIM-2025-INTERNAL-V1'`, the importer **aborts immediately** with `ERR_INITIAL_IMPORT_COLLISION`.
- Automatic upserts (`ON CONFLICT DO UPDATE`) are **strictly prohibited** on initial municipal reference tables.

### 5.2 Collision Handling Protocol
- In dry-run mode, collisions are detected and reported as `UNMODIFIED_DUPLICATE` (if geometry hash matches) or `COLLISION_CONFLICT` (if geometry differs) without mutating the database.
- In live execution mode, any collision triggers an immediate transaction `ROLLBACK`.

### 5.3 Future Boundary Revision Staging & Review Workflow
When the Greater Bengaluru Authority notifies future delimitation adjustments:
1. **Distinct Internal Version Tag:** The new dataset is assigned a new tag (e.g. `GBA-DELIM-2027-INTERNAL-V2`).
2. **Staged Inactive Ingestion:** New boundary versions are imported with `is_current = FALSE`.
3. **Human Review Gate:** Administrators inspect visual and statistical diffs between the active and staged boundaries (area deltas, centroid drift, population reallocations).
4. **Atomic Activation:** Upon formal operator approval, an atomic transaction updates previous records to `is_current = FALSE, effective_to = CURRENT_DATE` and activates the new version with `is_current = TRUE`.
5. **Historical Integrity:** Existing collection logs, complaint records, and billing events linked by foreign key to `ref_ward_boundaries.id` remain permanently bound to the exact historical boundary active at the time of the event.

---

## 6. PostgreSQL JSONB Geometry Storage & PostGIS Absence

### 6.1 Clear Architecture Statement Regarding PostGIS
As verified during the Phase 1 environment inspection, standard PostgreSQL 18 is running without the PostGIS extension (`pg_available_extensions` shows `postgis` is not installed).

### 6.2 Technical Limitations of JSONB for Spatial Data
Operators, developers, and auditors must recognize that PostgreSQL `JSONB`:
- **Provides Zero Spatial Validation:** PostgreSQL only verifies that the data is valid JSON. It cannot detect unclosed rings, self-intersecting polygons, inverted coordinate axes, or non-planar polygons.
- **Provides Zero Native Containment Operators:** PostgreSQL JSONB containment (`@>`) only evaluates JSON object key-value subset matching; it cannot evaluate 2D geometric containment (`ST_Contains`).
- **Lacks 2D Spatial Indexing:** GIN indexes on JSONB index document keys and values. They do not index spatial bounding boxes or R-Trees.

### 6.3 Application-Level Enforcement Architecture
Because database-native spatial operations are unavailable:
1. **Pre-Insert Validation Engine:** All geometric integrity rules (ring closure, minimum vertices, finite coordinates, and topological ray-casting containment) are enforced in **Node.js/TypeScript memory** before any database write occurs.
2. **Derived Numeric Bounding Boxes:** The importer extracts `min_lat`, `max_lat`, `min_lon`, and `max_lon` as dedicated `NUMERIC(10, 7)` columns indexed via standard B-Tree indexes.
3. **Two-Stage Query Pattern:**
   - *Stage 1 (Database Filter):* Fast rectangular window query using indexed B-Tree bounding-box columns.
   - *Stage 2 (Application Refinement):* Exact polygon point-in-polygon containment calculated in application code using the pre-validated GeoJSON MultiPolygon stored in `boundary_geometry`.

---

## 7. Approval Boundary: Four Distinct Rollout Gates

To eliminate the risk of accidental execution or premature database modifications, the transition is strictly partitioned into four independent, sequential approval gates:

```
+===================================================================================================================+
| THE FOUR-GATE APPROVAL BOUNDARY                                                                                   |
+===================================================================================================================+
| GATE 1: CODE REVIEW GATE (Preparation Only)                                                                       |
| ----------------------------------------------------------------------------------------------------------------- |
| Scope        : Prepare migration SQL and importer TypeScript scripts in the local workspace.                      |
| Constraints  : ZERO database connection or execution. No files executed against PostgreSQL.                      |
| Deliverables : src/db/migrations/014_municipal_reference_boundaries.sql, scripts/import-bengaluru-central.ts      |
| Gate Action  : Stop and present code to operator for architectural review.                                        |
+-------------------------------------------------------------------------------------------------------------------+
| GATE 2: READ-ONLY DRY-RUN GATE (Verification Only)                                                                |
| ----------------------------------------------------------------------------------------------------------------- |
| Scope        : Execute importer in --dry-run mode against live OGC WFS endpoint.                                  |
| Constraints  : ZERO database writes. Read-only queries to verify schema compatibility.                            |
| Deliverables : Structured dry-run validation report, payload SHA-256 hash, and local JSON snapshot.               |
| Gate Action  : Stop and present dry-run validation report to operator for sign-off.                               |
+-------------------------------------------------------------------------------------------------------------------+
| GATE 3: SCHEMA MIGRATION GATE (Additive DDL Only)                                                                 |
| ----------------------------------------------------------------------------------------------------------------- |
| Scope        : Execute migration 014_municipal_reference_boundaries.sql using waste_migration_user.               |
| Constraints  : Creates 3 empty reference tables. Touches ZERO core application tables. Migrations count = 14.     |
| Deliverables : Migration execution log and post-migration schema verification query results.                       |
| Gate Action  : Stop and present post-migration table count assertion to operator for sign-off.                    |
+-------------------------------------------------------------------------------------------------------------------+
| GATE 4: LIVE REFERENCE IMPORT GATE (Live Data Ingestion)                                                          |
| ----------------------------------------------------------------------------------------------------------------- |
| Scope        : Execute importer in --execute mode to ingest 1 corporate boundary and 63 ward polygons.           |
| Constraints  : Atomic transaction. INSERT ONLY. Aborts on collision. Post-import assertions verified.             |
| Deliverables : Import batch audit record, post-import verification query results, and baseline stability proof.   |
| Gate Action  : Operator reviews live verification metrics. Transition to Phase 4 (Frontend Vector Maps).          |
+===================================================================================================================+
```

---

## 8. Summary of Document Updates & Current State

### 8.1 Files Modified in Phase 2.1
1. **[docs/bengaluru-central-phase2-data-contract.md](file:///d:/project/docs/bengaluru-central-phase2-data-contract.md)**
   - Updated version to `1.1.0`.
   - Designated `boundary_version` as an **internal platform convention** (`GBA-DELIM-2025-INTERNAL-V1`) reflecting source absence of official versioning.
   - Updated DDL for `ref_import_batches` to include `raw_source_payload`, `payload_sha256_hash`, `source_record_count_matched`, and `source_record_count_returned`.
   - Clarified PostgreSQL JSONB storage limitations and GIN index scope.
   - Established initial import `INSERT ONLY` policy and collision handling.
2. **[docs/bengaluru-central-phase2-import-plan.md](file:///d:/project/docs/bengaluru-central-phase2-import-plan.md)**
   - Updated version to `1.1.0`.
   - Defined narrowly scoped rollback SQL targeting solely `014_municipal_reference_boundaries.sql`.
   - Added pre-rollback foreign key dependency inspection and explained `RESTRICT` behavior.
   - Defined source completeness detection: pagination/truncation (`numberMatched == numberReturned`), missing sequence detection, unexpected corporation validation, duplicate feature detection, and schema drift.
   - Formalized the Four-Gate Approval Boundary.
3. **[docs/bengaluru-central-phase2-validation-plan.md](file:///d:/project/docs/bengaluru-central-phase2-validation-plan.md)**
   - Updated version to `1.2.0`.
   - Formalized the Nine-Stage Ingestion Validation Pipeline (Stages 1 through 9).
   - Added rigorous topological containment validation (edge crossings, interior exclusion holes, MultiPolygons, boundary touching) rather than relying merely on vertices and centroids.
   - Clarified that dry-run is strictly non-mutating (zero file writes, zero directory creations, zero database changes).
   - Documented explicit comparison of PostGIS vs standard JSONB capabilities.
4. **[docs/bengaluru-central-phase2-1-safety-review.md](file:///d:/project/docs/bengaluru-central-phase2-1-safety-review.md)**
   - Created this definitive safety review report synthesizing all 7 governance areas.

### 8.2 Database Baseline Integrity Proof
A read-only table count check executed via `scratch/count_tables.ts` verifies that the PostgreSQL database remains completely untouched:
- **Total Tables:** Exactly 28 tables.
- **Migration Count:** Exactly 13 migrations in `schema_migrations`.
- **Tenants:** Exactly 2 demo tenants.
- **Users:** Exactly 6 demo users across 5 roles.
- **Operational Tables:** Exactly 0 rows across all 24 operational tables (bills, payments, properties, journal entries, telemetry, etc.).
- **Database Writes Executed:** **Zero**.

---

## 9. Remaining Limitations & Pending Items

The following limitations are explicitly documented and remain open for future phases:
1. **Sub-Ward Micro-Sanitation Beats:** Not published in public GIS portals. Locality mapping will use ward centroids until official beat layers are published.
2. **Facility Data (DWCCs / Processing Plants):** Public datasets are obsolete (2017–2021) and reference legacy BBMP 198 wards. Stale facility data is **strictly excluded** from automated ingestion.
3. **Vehicle Telemetry:** No public streaming GPS API exists for municipal sanitation trucks. Telemetry will remain clearly tagged as `source_type = 'SIMULATION'`.
4. **Citizen Property Records:** Private and restricted. Bulk scraping is prohibited. Property linking will rely on self-service owner claiming.
5. **PostGIS Absence:** Geometry storage is standard `JSONB`. All topological validation must remain in application code.

---

> [!IMPORTANT]
> **GOVERNANCE STOPPING POINT:**  
> Phase 2.1 is complete. Zero migrations, zero table additions, and zero database writes have been performed.  
> Execution is halted at the **Gate 1 Approval Boundary**. Awaiting explicit operator review and sign-off before preparing any code or proceeding to Gate 2.
