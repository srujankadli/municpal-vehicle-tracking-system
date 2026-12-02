# Bengaluru Central City Corporation — Real-Data Contract
## Phase 2 Architecture Specification: Municipal Reference-Data Model & Schemas

**Document Version:** 1.1.0 (Phase 2.1 Safety Review Corrected — Design Only)  
**Phase:** 2 of 5 (Data Contract & Import Design — Pre-Import Safety Review)  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Parent Authority:** Greater Bengaluru Authority (GBA)  
**Status:** DESIGN ONLY — Zero Database Writes Permitted  

---

## 1. Context & Architectural Separation

Following the Phase 1 audit ([docs/bengaluru-central-data-source-inventory.md](file:///d:/project/docs/bengaluru-central-data-source-inventory.md)) and Phase 2.1 safety review, this data contract specifies an isolated, provenance-aware reference-data model for the newly verified municipal geography of **Bengaluru Central City Corporation** (63 wards).

### Strict Boundary Isolation Principles
1. **Zero Core Pollution:** Public municipal reference data is isolated in dedicated reference tables (`ref_municipal_corporations`, `ref_ward_boundaries`, and `ref_import_batches`). Under no circumstances is raw GIS reference data merged into citizen billing accounts, resident property rolls, double-entry general ledger journals, driver assignments, or vehicle telemetry tables.
2. **PostgreSQL Compatibility without PostGIS Binary Dependencies:** As verified during Phase 1 audit, the platform environment runs standard PostgreSQL 18 with `plpgsql`, `uuid-ossp`, and `pgcrypto`. PostGIS is not installed. All spatial geometries are modeled as standard WGS84 (EPSG:4326) GeoJSON objects stored in PostgreSQL `JSONB` alongside explicit numeric bounding boxes (`min_lat`, `max_lat`, `min_lon`, `max_lon`) and centroid coordinates (`center_latitude`, `center_longitude`).
   - **PostGIS Absence Limitation:** PostgreSQL `JSONB` stores raw structured JSON. It provides **no database-native spatial validation, no topological polygon containment (`ST_Contains`), and no 2D spatial indexing (R-Tree/GiST)**. GIN indexing on `JSONB` indexes JSON path/key-value lookups (`@>`), not geometric relationships. Therefore, all geometric validity, ring closure, and topological containment checks are executed strictly in application memory (Node.js/TypeScript) prior to persistence. B-Tree indexes on the numeric bounding-box columns provide coarse spatial filtering.
3. **Immutable Provenance & Versioning:** Every reference entity retains an immutable link to its source authority, source endpoint URL, WFS layer name, retrieval timestamp, import batch UUID, raw payload cryptographic SHA-256 digest, and delimitation boundary version tag.
4. **Internal Version Designation:** The authoritative GBA WFS endpoint supplies layer attributes but **does not publish an official boundary version string or publication date**. To maintain strict auditability, the version identifier `GBA-DELIM-2025-INTERNAL-V1` is designated as an **internal platform convention** derived from the *Greater Bengaluru Governance Act, 2024* statutory delimitation, rather than an official government gazette designation.

---

## 2. Source WFS Specification & Contract Invariants

The data contract ingests from the authoritative OGC Web Feature Service (WFS 1.1.0) maintained by the Greater Bengaluru Authority / BBMP Enterprise GIS infrastructure:

```
+-----------------------------------------------------------------------------------------------------------------------+
| SOURCE WFS SERVICE CONTRACT                                                                                          |
+-----------------------------------------------------------------------------------------------------------------------+
| Base Service URL      : https://gisapps.bbmp.gov.in/geoserver/wfs                                                     |
| Protocol              : OGC WFS 1.1.0 (GetFeature)                                                                    |
| Output Format         : application/json (GeoJSON FeatureCollection)                                                  |
| Source Authority      : Greater Bengaluru Authority (GBA) / BBMP GIS Cell                                            |
| Statutory Framework   : Greater Bengaluru Governance Act, 2024 (Ward Delimitation Notification)                      |
| Official Version Date : NONE SUPPLIED BY SOURCE (Confirmed in Phase 2.1 audit)                                        |
| Internal Version Tag  : GBA-DELIM-2025-INTERNAL-V1 (Internal Platform Convention)                                     |
| Snapshot Retention    : Raw GeoJSON response payload & SHA-256 digest archived in ref_import_batches                 |
+-----------------------------------------------------------------------------------------------------------------------+
```

### 2.1 Corporate Boundary Layer Contract (`gba_boundary:gba_corporation_boundary`)
- **Query Filter:** `CQL_FILTER=corporation_id=1` (or `Corporation='Central'`)
- **Expected Feature Count:** Exactly 1 Feature
- **Coordinate Reference System:** EPSG:4326 (WGS84) via `srsName=EPSG:4326` or UTM Zone 43N (EPSG:32643) reprojected to WGS84.
- **Source Attribute Mapping:**
  - `corporation_id` (Integer) $\to$ `source_corporation_id`
  - `corporation` (String: `'Central'`) $\to$ `corporation_name_en`
  - `corporation_kn` (String: `'ಕೇಂದ್ರ'`) $\to$ `corporation_name_kn`
  - `geometry` (MultiPolygon) $\to$ `boundary_geometry` (`JSONB`)

### 2.2 Ward Delimitation Layer Contract (`gba_boundary:ward_369_final`)
- **Query Filter:** `CQL_FILTER=Corporation='Central'`
- **Expected Feature Count:** Exactly **63 statutory features** (confirmed in Phase 1 audit via `resultType=hits`)
- **Coordinate Reference System:** EPSG:4326 (WGS84)
- **Source Attribute Mapping:**
  - `ward_id` (Integer: `1` to `63`) $\to$ `ward_number` (`VARCHAR(32)`, e.g. `'WARD-042'`)
  - `ward_name` (String) $\to$ `ward_name_en`
  - `ward_name_kn` (String) $\to$ `ward_name_kn`
  - `ac_no` (Integer) $\to$ `assembly_constituency_number`
  - `ac` (String) $\to$ `assembly_constituency_name_en`
  - `ac_kn` (String) $\to$ `assembly_constituency_name_kn`
  - `zone` (String: `'Zone1'`, `'Zone2'`) $\to$ `zone_code`
  - `zone_name` (String: `'C.V. Raman Nagar'`, `'Gandhinagara'`) $\to$ `zone_name`
  - `RO_Division` (String) $\to$ `returning_officer_division`
  - `ARO_Sub_Division` (String) $\to$ `assistant_returning_officer_division`
  - `TOT_P` (Integer) $\to$ `census_population_total`
  - `TOT_M` (Integer) $\to$ `census_population_male`
  - `TOT_F` (Integer) $\to$ `census_population_female`
  - `geometry` (MultiPolygon) $\to$ `boundary_geometry` (`JSONB`)

---

## 3. Reference Data Schema Definition (Proposed DDL)

The reference schema introduces three additive tables within PostgreSQL. No existing tables are modified or dropped.

```sql
-- ==============================================================================
-- ADDITIVE REFERENCE DATA MODEL: GBA MUNICIPAL BOUNDARIES & WARDS
-- PHASE 2 DESIGN PROPOSAL (NO WRITE OPERATIONS IN PHASE 2)
-- ==============================================================================

-- 1. Reference Import Batches (Audit Trail, Ingestion Lineage & Payload Archive)
CREATE TABLE IF NOT EXISTS ref_import_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_authority VARCHAR(255) NOT NULL,
    source_endpoint_url TEXT NOT NULL,
    dataset_identifier VARCHAR(100) NOT NULL,
    boundary_version VARCHAR(64) NOT NULL, -- e.g. 'GBA-DELIM-2025-INTERNAL-V1' (Internal Platform Convention)
    retrieval_timestamp TIMESTAMPTZ NOT NULL,
    source_record_count_matched INT NOT NULL DEFAULT 0,  -- GeoServer WFS numberMatched
    source_record_count_returned INT NOT NULL DEFAULT 0, -- GeoServer WFS numberReturned
    total_features_queried INT NOT NULL DEFAULT 0,
    features_imported INT NOT NULL DEFAULT 0,
    features_quarantined INT NOT NULL DEFAULT 0,
    features_superseded INT NOT NULL DEFAULT 0,
    payload_sha256_hash VARCHAR(64) NOT NULL, -- SHA-256 hex digest of raw WFS response body
    raw_source_payload JSONB NOT NULL,        -- Complete archived GeoJSON FeatureCollection payload
    import_status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED', -- 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'DRY_RUN'
    validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_ref_batch_status CHECK (import_status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED', 'DRY_RUN'))
);

CREATE INDEX IF NOT EXISTS idx_ref_batches_version ON ref_import_batches(boundary_version, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ref_batches_sha256 ON ref_import_batches(payload_sha256_hash);

-- 2. Reference Municipal Corporations (Corporate Outer Boundaries & Headquarters)
CREATE TABLE IF NOT EXISTS ref_municipal_corporations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES ref_import_batches(id) ON DELETE RESTRICT,
    boundary_version VARCHAR(64) NOT NULL,
    source_corporation_id INT NOT NULL,
    corporation_code VARCHAR(32) NOT NULL, -- e.g. 'BCCC' (Bengaluru Central City Corporation)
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
    boundary_geometry JSONB NOT NULL, -- Validated WGS84 GeoJSON MultiPolygon (No native GIS type)
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    effective_from DATE NOT NULL,
    effective_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_corp_version UNIQUE (boundary_version, corporation_code)
);

CREATE INDEX IF NOT EXISTS idx_ref_corp_code ON ref_municipal_corporations(corporation_code);
-- Note on GIN index: GIN on JSONB accelerates containment queries (@>), NOT 2D geographic topology.
CREATE INDEX IF NOT EXISTS idx_ref_corp_geometry ON ref_municipal_corporations USING GIN (boundary_geometry);
CREATE INDEX IF NOT EXISTS idx_ref_corp_bbox ON ref_municipal_corporations(bounding_box_min_lat, bounding_box_max_lat, bounding_box_min_lon, bounding_box_max_lon);

-- 3. Reference Ward Boundaries (Gazetted 63 Ward Polygons & Demographic Metadata)
CREATE TABLE IF NOT EXISTS ref_ward_boundaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES ref_import_batches(id) ON DELETE RESTRICT,
    corporation_id UUID NOT NULL REFERENCES ref_municipal_corporations(id) ON DELETE RESTRICT,
    boundary_version VARCHAR(64) NOT NULL,
    source_feature_id VARCHAR(64) NOT NULL, -- e.g. 'ward_369_final.42'
    source_ward_number INT NOT NULL,         -- e.g. 42
    ward_code VARCHAR(32) NOT NULL,          -- Formatted 'WARD-042'
    ward_name_en VARCHAR(255) NOT NULL,
    ward_name_kn VARCHAR(255) NOT NULL,
    assembly_constituency_number INT NOT NULL,
    assembly_constituency_name_en VARCHAR(255) NOT NULL,
    assembly_constituency_name_kn VARCHAR(255) NOT NULL,
    zone_code VARCHAR(32) NOT NULL,          -- 'Zone1', 'Zone2'
    zone_name VARCHAR(100) NOT NULL,         -- 'C.V. Raman Nagar', 'Gandhinagara'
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
    boundary_geometry JSONB NOT NULL, -- Validated WGS84 GeoJSON MultiPolygon (No native GIS type)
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
-- Note on GIN index: GIN on JSONB accelerates key/document queries, NOT spatial 2D containment.
CREATE INDEX IF NOT EXISTS idx_ref_wards_geometry ON ref_ward_boundaries USING GIN (boundary_geometry);
-- B-Tree on numeric bounds enables fast planar range scans without PostGIS
CREATE INDEX IF NOT EXISTS idx_ref_wards_bbox ON ref_ward_boundaries(bounding_box_min_lat, bounding_box_max_lat, bounding_box_min_lon, bounding_box_max_lon);
CREATE INDEX IF NOT EXISTS idx_ref_wards_quality_status ON ref_ward_boundaries(data_quality_status);
CREATE INDEX IF NOT EXISTS idx_ref_wards_quality_flags ON ref_ward_boundaries USING GIN (data_quality_flags);
```

### 3.1 Demographic Data Policy & Finalized Schema Design (Gate 3A Review)

#### A. Source Demographic Data Policy & Zero-Substitution Invariant
1. **Preserve Raw Values Exactly:** The platform preserves the original `TOT_P`, `TOT_M`, and `TOT_F` source values verbatim from the official GeoServer payload.
2. **Zero Substitution / Estimation:** Under no circumstances does the system adjust, round, substitute, or synthesize missing or inconsistent population values.
3. **Separation of Concerns:** Source demographic clerical arithmetic discrepancies are strictly decoupled from geometric boundary validity. A source clerical mismatch where $\text{TOT\_M} + \text{TOT\_F} > \text{TOT\_P}$ does **not** invalidate the boundary geometry.
4. **Validation Warning vs Quarantine:**
   - Where $\text{TOT\_M} + \text{TOT\_F} > \text{TOT\_P}$, the record receives a non-fatal warning (`WARN_DEMOGRAPHIC_SUM_MISMATCH`) and data-quality status `WARNING_ARITHMETIC_MISMATCH`. The geometry and ward feature pass validation.
   - Negative population values ($\text{TOT\_P} < 0, \text{TOT\_M} < 0, \text{TOT\_F} < 0$) or non-positive total population ($\text{TOT\_P} \le 0$) indicate payload corruption and are quarantined with `ERR_POPULATION_NEGATIVE`.

#### B. Finalized Row-Level and Batch-Level Schema Representation
In Gate 3A, the unapplied Migration 014 schema was finalized to directly store row-level quality status and quality flags, while retaining full batch-level audit summaries:
- **`ref_ward_boundaries.data_quality_status`**: Constrained `VARCHAR(32)` (`'VERIFIED'`, `'WARNING_ARITHMETIC_MISMATCH'`, `'CORRUPT_DEMOGRAPHICS'`).
- **`ref_ward_boundaries.data_quality_flags`**: PostgreSQL native array `TEXT[]` indexed via GIN (`idx_ref_wards_quality_flags`) allowing high-performance queries using array operators (`@>`, `&&`).
- **Database Coherence Constraint (`chk_ref_ward_quality_flags_coherence`)**: Guarantees that records marked `'VERIFIED'` strictly have empty flag arrays (`'{}'`), while records with any warning or discrepancy status must have at least one flag (`cardinality(data_quality_flags) > 0`).
- **`ref_import_batches.validation_summary`**: Retains full batch-level audit metrics (`totalFeatures`, `validFeatures`, `quarantinedFeatures`, `featuresWithWarningsCount`, `demographicWarnings`, and `quarantinedReports`).
- **Safety Invariant:** Migration 014 remains strictly **unapplied**. It will only be applied upon explicit future gate authorization.

---

## 4. Provenance & Lineage Tracking Contract

To ensure complete traceability from government gazette to database row, every imported record preserves:

| Lineage Field | Type | Description | Example Real-World Value |
| :--- | :--- | :--- | :--- |
| `source_authority` | `VARCHAR(255)` | Official statutory publishing entity | `Greater Bengaluru Authority (GBA) / BBMP GIS Cell` |
| `source_endpoint_url` | `TEXT` | Exact WFS query URL used | `https://gisapps.bbmp.gov.in/geoserver/wfs` |
| `dataset_identifier` | `VARCHAR(100)` | Official layer name in GeoServer catalog | `gba_boundary:ward_369_final` |
| `boundary_version` | `VARCHAR(64)` | Internal Platform Convention (Source supplies no version string) | `GBA-DELIM-2025-INTERNAL-V1` |
| `payload_sha256_hash`| `VARCHAR(64)` | Cryptographic SHA-256 digest of raw WFS response body | `72bee4c7...` (64-character hex digest) |
| `raw_source_payload` | `JSONB` | Exact, unadulterated WFS GeoJSON FeatureCollection response | Full GeoJSON archive in `ref_import_batches` |
| `retrieval_timestamp`| `TIMESTAMPTZ` | Timestamp when WFS responded | `2026-10-29T14:44:19.338Z` |
| `source_feature_id`  | `VARCHAR(64)` | Internal GeoServer GML/FID | `ward_369_final.42` |
| `source_ward_number` | `INT` | Statutory gazetted ward index | `42` |
| `validation_status`  | `VARCHAR(32)` | Post-ingestion structural integrity flag | `VALIDATED` |
| `validation_summary` | `JSONB` | Ingestion metrics, quarantined features, and demographic warnings | `{"demographicWarnings": [...]}` |

### 4.1 Geometry Validation vs Representative Marker Point Derivation (Gate 2.1)
- **Geometry Validation:** Wards must be fully topologically contained within the Bengaluru Central corporate MultiPolygon. Validation strictly tests:
  1. All component exterior and hole rings.
  2. All boundary vertices.
  3. All edge midpoints (detecting boundary concavity bulging).
  4. Non-crossing of boundary edges (`doSegmentsCross`).
  5. Guaranteed interior point containment.
- **Representative Marker Point (ST_PointOnSurface):** Marker points (`center_latitude`, `center_longitude`) are derived strictly via `computePolygonInteriorPoint` on the largest component polygon. For concave/crescent boundaries (e.g. Ward 2 Jayamahal, Ward 18 G.M. Palya) and polygons with interior exclusion holes, the interior point is guaranteed to lie inside the polygon interior, preventing markers or centroids from landing in adjacent wards or external territory.

---

## 5. Sample GeoJSON Input Shape vs Persisted Database Record

### 5.1 Raw Source Feature from GeoServer (`ward_369_final.42`)
```json
{
  "type": "Feature",
  "id": "ward_369_final.42",
  "geometry": {
    "type": "MultiPolygon",
    "coordinates": [[[[77.58542, 12.98611], [77.58985, 12.98745], [77.59120, 12.98102], [77.58542, 12.98611]]]]
  },
  "geometry_name": "the_geom",
  "properties": {
    "Corporation": "Central",
    "corporation_kn": "ಕೇಂದ್ರ",
    "corporation_id": 1,
    "ac": "Shivajinagar",
    "ac_kn": "ಶಿವಾಜಿನಗರ",
    "ac_no": 162,
    "Assembly": "162 - Shivajinagar",
    "ward_id": 42,
    "ward_name": "Vasanth Nagar",
    "ward_name_kn": "ವಸಂತ ನಗರ",
    "Ward_Name": "42 - Vasanth Nagar",
    "TOT_P": 21450,
    "TOT_M": 10980,
    "TOT_F": 10470,
    "RO_Division": "RO- Shivajinagar",
    "ARO_Sub_Division": "ARO- Vasanth Nagar",
    "zone": "Zone2",
    "zone_name": "Gandhinagara"
  }
}
```

### 5.2 Transformed & Persisted Database Shape (`ref_ward_boundaries`)
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440042",
  "import_batch_id": "c1a2b3c4-d5e6-7890-abcd-ef1234567890",
  "boundary_version": "GBA-DELIM-2025-INTERNAL-V1",
  "source_feature_id": "ward_369_final.42",
  "source_ward_number": 42,
  "ward_code": "WARD-042",
  "ward_name_en": "Vasanth Nagar",
  "ward_name_kn": "ವಸಂತ ನಗರ",
  "assembly_constituency_number": 162,
  "assembly_constituency_name_en": "Shivajinagar",
  "assembly_constituency_name_kn": "ಶಿವಾಜಿನಗರ",
  "zone_code": "Zone2",
  "zone_name": "Gandhinagara",
  "returning_officer_division": "RO- Shivajinagar",
  "assistant_returning_officer_division": "ARO- Vasanth Nagar",
  "census_population_total": 21450,
  "census_population_male": 10980,
  "census_population_female": 10470,
  "center_latitude": 12.9848600,
  "center_longitude": 77.5888200,
  "bounding_box_min_lat": 12.9810200,
  "bounding_box_max_lat": 12.9874500,
  "bounding_box_min_lon": 77.5854200,
  "bounding_box_max_lon": 77.5912000,
  "boundary_geometry": {
    "type": "MultiPolygon",
    "coordinates": [[[[77.58542, 12.98611], [77.58985, 12.98745], [77.5912, 12.98102], [77.58542, 12.98611]]]]
  },
  "validation_status": "VALIDATED",
  "is_current": true
}
```

---

## 6. First-Import Policy, Collision Handling & Future Version Staging

### 6.1 First-Import Strict Invariant: INSERT ONLY
The initial reference import is strictly **INSERT ONLY**:
- Under no circumstances does the first live import update, overwrite, truncate, or delete any record in the database.
- If any records already exist in `ref_municipal_corporations` or `ref_ward_boundaries` for `boundary_version = 'GBA-DELIM-2025-INTERNAL-V1'`, the importer **aborts immediately** with a collision error (`ERR_INITIAL_IMPORT_COLLISION`).
- Idempotency is maintained in dry-run mode by checking existing records without locking or mutating data.

### 6.2 Collision Handling Protocol
- If a collision occurs during an attempted live import (e.g. partial previous run or duplicate feature in batch), the entire import transaction executes an immediate `ROLLBACK`.
- An operator audit report is generated detailing conflicting feature IDs and database primary keys.
- Automatic `ON CONFLICT DO UPDATE` is **strictly prohibited** on initial reference tables to prevent unintended data loss or silent mutation.

### 6.3 Future Boundary Revision Staging & Review Workflow
When the Greater Bengaluru Authority publishes boundary adjustments, ward merges, or delimitation amendments:
1. **New Unique Internal Version Tag:** Any new import receives a distinct version tag (e.g. `GBA-DELIM-2027-INTERNAL-V2`).
2. **Staged Ingestion (`is_current = FALSE`):** New versions are imported initially in a staged, inactive state (`is_current = FALSE`).
3. **Mandatory Human Review Gate:** Operators review the newly staged boundaries, comparing bounding boxes, area centroids, and population deltas against the active version.
4. **Non-Destructive Activation:** Upon explicit administrative approval, an atomic transaction transitions the old records to `is_current = FALSE` (with `effective_to = CURRENT_DATE`) and activates the new records with `is_current = TRUE`.
5. **Historical Integrity Preserved:** Historical operational records (collection stops, complaints, billing logs) linked by UUID to `ref_ward_boundaries.id` remain permanently tied to the exact statutory boundaries active at the time of the event.
