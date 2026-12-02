# Bengaluru Central City Corporation — Validation Plan
## Phase 2 Specification: Ingestion Invariants, Coordinate Transformation & Integrity Checks

**Document Version:** 1.1.0 (Phase 2.1 Safety Review Corrected — Design Only)  
**Phase:** 2 of 5 (Data Contract & Import Design — Pre-Import Safety Review)  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Status:** DESIGN ONLY — Zero Database Writes Permitted  

---

## 1. Validation Philosophy & Zero-Substitution Invariant

A fundamental principle of the Smart Municipal Waste Management Platform is that **data truthfulness supersedes convenience**:
- **Never Guess or Substitute:** Missing attributes (such as population counts, returning officer divisions, or Kannada transliterations) must **never** be silently populated with zeros or synthetic strings. If a mandatory field is missing, the record is rejected or quarantined.
- **Fail Closed:** If any coordinate violates EPSG:4326 WGS84 geographic boundaries, fails geometric topology rules, or falls outside the statutory limits of Bengaluru Central City Corporation, the importer must reject that feature.
- **Topological Containment vs Planar Bounding-Box:** Planar bounding-box envelopes are used only as fast rejection filters. Exact administrative validity requires topological containment verification against the official Central Corporation boundary polygon.
- **Application-Layer Spatial Enforcement:** Because PostgreSQL 18 lacks PostGIS, all geometric validation, ring closure, and topological containment checks are executed deterministically in application code (Node.js/TypeScript) prior to database persistence.

---

## 2. Nine-Stage Ingestion Validation Pipeline (Stages 1 through 9)

```mermaid
flowchart TD
    A[Raw OGC WFS Response Stream] --> S1{Stage 1: Response Completeness & Truncation}
    S1 -- numberReturned < numberMatched / Truncated Stream / GeoServer Exception --> Q1[Abort Batch: ERR_RESPONSE_TRUNCATED]
    S1 -- Complete Response --> S2{Stage 2: Schema Integrity & Mandatory Fields}
    S2 -- Missing Ward ID / Name / Non-Central Corp --> Q2[Quarantine: ERR_SCHEMA_OR_CORP_MISMATCH]
    S2 -- Schema Valid --> S3{Stage 3: Planar Bounding-Box Filter}
    S3 -- Coordinates Outside [12.90..13.06, 77.50..77.72] --> Q3[Quarantine: ERR_OUT_OF_BBOX_ENVELOPE]
    S3 -- Within Envelope --> S4{Stage 4: Coordinate Reference System Verification}
    S4 -- Non-WGS84 / Inverted Lat-Lon / Out of Range --> Q4[Quarantine: ERR_INVALID_CRS_COORDINATES]
    S4 -- Valid WGS84 --> S5{Stage 5: MultiPolygon Geometry Topology}
    S5 -- Unclosed Rings / < 4 Vertices / Non-Finite NaN-Inf --> Q5[Quarantine: ERR_MALFORMED_GEOMETRY]
    S5 -- Topology Valid --> S6{Stage 6: Topological Containment & Edge-Crossing Validation}
    S6 -- Crosses Boundary / Falls in Hole / Protrudes --> Q6[Quarantine: ERR_TOPOLOGICAL_CONTAINMENT_FAILED]
    S6 -- Topologically Contained --> S7{Stage 7: Batch Completeness & Uniqueness}
    S7 -- Duplicate Ward ID / Missing Wards in 1..63 --> Q7[Abort Batch: ERR_INCOMPLETE_OR_DUPLICATE_SET]
    S7 -- Complete 63 Wards --> S8{Stage 8: Demographic Consistency & Quality Audit}
    S8 -- Negative Values TOT_P/M/F < 0 --> Q8[Quarantine: ERR_POPULATION_NEGATIVE]
    S8 -- Male + Female > Total --> W8[Attach Warning: WARN_DEMOGRAPHIC_SUM_MISMATCH]
    S8 -- Demographics Consistent --> S9[Stage 9: Compute Bounding Box & Interior Representative Point]
    W8 --> S9
    S9 --> I[Validated Ingestion Payload Ready for Atomic Commit]
```

---

## 3. Detailed Validation Rules & Invariants

### 3.1 Stage 1: WFS Response Completeness & Truncation Checks
Before parsing individual features, the importer inspects the WFS response wrapper:
1. **Truncation Detection (`numberMatched` vs `numberReturned`):**
   - GeoServer GeoJSON outputs `numberMatched` and `numberReturned` (or `totalFeatures`).
   - If `numberReturned < numberMatched`, the response was paged or truncated. The importer aborts with `ERR_RESPONSE_TRUNCATED`.
2. **Stream Completion Check:**
   - Validates that the payload ends with valid closing JSON tokens (`]}`). Detects truncated socket streams or dropped HTTP connections.
3. **GeoServer Error Report Detection:**
   - Scans payload for OGC `<ServiceExceptionReport>` or error JSON structures emitted when GeoServer hits query timeouts or memory limits.

### 3.2 Stage 2: Mandatory Field & Schema Integrity Checks
| Target Property | Source Property | Required Type | Invariant Condition | Failure Error Code |
| :--- | :--- | :--- | :--- | :--- |
| `source_ward_number` | `properties.ward_id` | Integer | Must be an integer between `1` and `63` | `ERR_INVALID_WARD_NUMBER` |
| `ward_name_en` | `properties.ward_name` | String | Must be non-empty; length $\ge 3$ characters | `ERR_MISSING_WARD_NAME_EN` |
| `ward_name_kn` | `properties.ward_name_kn` | String | Must contain valid Kannada Unicode block (`\u0C80-\u0CFF`) | `ERR_INVALID_KANNADA_NAME` |
| `corporation_code` | `properties.Corporation` | String | Must equal `'Central'` (case-insensitive) | `ERR_WRONG_CORPORATION_SCOPE` |
| `source_corp_id` | `properties.corporation_id`| Integer | Must equal `1` | `ERR_WRONG_CORPORATION_ID` |
| `assembly_constituency` | `properties.ac_no` | Integer | Must be valid Karnataka Assembly Constituency (e.g. 159 to 168) | `ERR_INVALID_ASSEMBLY_NO` |
| `zone_code` | `properties.zone` | String | Must be `'Zone1'` or `'Zone2'` | `ERR_INVALID_ZONE_CODE` |

### 3.3 Stage 3: Approximate Planar Bounding-Box Filter
Planar bounding-box envelopes act as a fast, computationally inexpensive preliminary screen to reject gross coordinate errors before expensive geometric checks:
- **Statutory Central Bounding Box Envelope (WGS84):**
  $$\text{Latitude} \in [12.9000000^\circ\text{N}, 13.0600000^\circ\text{N}]$$
  $$\text{Longitude} \in [77.5000000^\circ\text{E}, 77.7200000^\circ\text{E}]$$
- **Validation Assertion:**
  $$\forall (x, y) \in \text{geometry.coordinates}, \quad 12.90 \le y \le 13.06 \land 77.50 \le x \le 77.72$$
- **Rejection Trigger:** If any single vertex falls outside this envelope, the feature is quarantined with `ERR_OUT_OF_BBOX_ENVELOPE`.

### 3.4 Stage 4: Coordinate Reference System (CRS) & Formatting Invariants
- **Standard Format:** GeoJSON RFC 7946 mandates `[longitude, latitude]` ordering in decimal degrees.
- **Coordinate Value Limits:**
  $$-180.0 \le \text{longitude} \le 180.0, \quad -90.0 \le \text{latitude} \le 90.0$$
- **Axis Inversion Detection:**
  Latitude values must never exceed 90.0. If a latitude value is around $77.5^\circ$, the importer immediately detects that longitude and latitude were inverted in the source data and rejects with `ERR_INVERTED_COORDINATE_AXES`.
- **Finite Numeric Values:** Every coordinate must be a valid, finite IEEE 754 float. Rejects `NaN`, `null`, `undefined`, or `Infinity`.

### 3.5 Stage 5: Geometric Topology & Linear Ring Closure
Every polygon or MultiPolygon ring must satisfy strict OGC topological rules:
1. **Linear Ring Closure:** The first vertex must be identical to the last vertex:
   $$(x_0, y_0) = (x_n, y_n)$$
2. **Minimum Complexity:** An exterior linear ring must contain at least 4 coordinate pairs (a triangle plus closure vertex).
3. **MultiPolygon Normalization:** If a source feature is tagged as `Polygon`, the importer automatically wraps it into a single-element `MultiPolygon` without altering vertex order, ensuring homogeneous schema storage.
4. **Self-Intersection & Degenerate Ring Checks:** Checks that consecutive vertices are not identical ($p_i \ne p_{i+1}$) except for the mandatory start/end closure vertex.

### 3.6 Stage 6: Topological Containment & Edge Crossing Validation (Ward within Corporate Boundary)
A planar bounding box or simple vertex check is mathematically insufficient to prove administrative containment. If a corporation boundary has concavities, notches, or interior exclusion holes, a ward polygon can have all of its vertices and its centroid inside while its edges cross outside or cut across corporate exclusion holes.

**Topological Containment Algorithm (Application Layer):**
1. **Reference MultiPolygon:** The importer retrieves and caches the official outer boundary MultiPolygon of Bengaluru Central Corporation (`gba_boundary:gba_corporation_boundary`, `corporation_id=1`).
2. **Rigorous Multi-Criteria Topological Invariants:**
   - **Vertex Containment:** Every vertex $(x_w, y_w)$ of the candidate ward polygon must be strictly inside or on the boundary of the corporate exterior ring, and must **never** fall inside any corporate interior exclusion hole.
   - **Edge Crossing Verification (`doSegmentsCross`):** Every boundary edge of the candidate ward is tested for geometric intersection against every edge of the corporate exterior ring and every edge of all corporate interior exclusion rings. Strict segment-segment crossing ($p_1 p_2$ crossing $q_1 q_2$ in their interiors) is prohibited.
   - **Edge Midpoint Containment:** The midpoint of every candidate ward edge is tested for point-in-polygon containment to ensure edges do not bow across concave corporate indentations or exclusion rings.
   - **Polygon Interior Exclusion Holes:** Candidate wards falling into, overlapping, or crossing corporate exclusion holes are detected and rejected.
   - **MultiPolygon Handling:** MultiPolygons with multiple disjoint outer components (e.g. administrative exclaves or islands) are evaluated component-by-component; each component polygon of a ward MultiPolygon must be fully contained within at least one component polygon of the corporate MultiPolygon.
   - **Boundary-Touching Tolerance:** Candidate wards sharing boundary vertices or collinear boundary edges with the corporate perimeter without crossing outside are validly accepted.
   - **Guaranteed Interior Point Verification (Gate 2.1 Remediation):** An unweighted arithmetic mean of boundary vertices ($\frac{1}{N}\sum v_i$) is mathematically invalid for concave or crescent polygons hugging outer borders (such as Ward 2 Jayamahal and Ward 18 G.M. Palya), as it can fall outside the polygon perimeter. Topological containment strictly uses a robust interior point method (`computePolygonInteriorPoint`, ST_PointOnSurface equivalent) calculating true area-weighted centroids (`computeRingAreaAndCentroid` via Green's Theorem) and falling back to horizontal chord midpoints for concave notches or holes.
   - **Zero-Claim Guarantee:** Containment is **never** claimed based merely on vertices and centroids. All edges, midpoints, and interior points must be contained within corporate boundaries without crossing or entering holes.

### 3.7 Stage 7: Batch Completeness, Sequence Integrity & Collision Prevention
- **Sequence Completeness:** The importer checks that all statutory ward numbers from `1` through `63` are present in the incoming payload:
  $$\{w \in \text{payload} \mid w.\text{ward\_id}\} = \{1, 2, 3, \dots, 63\}$$
  If any ward number is missing (e.g. payload contains 63 features but skips Ward 14 and duplicates Ward 22), the batch is rejected with `ERR_INCOMPLETE_STATUTORY_SEQUENCE`.
- **Batch Uniqueness:** Within a single payload, no duplicate `properties.ward_id`, `id`, or `properties.ward_name` is permitted.
- **Initial Import Collision Policy:** The first import is strictly `INSERT ONLY`. If any record with `(boundary_version, corporation_id, source_ward_number)` already exists in `ref_ward_boundaries`, the import aborts immediately with `ERR_INITIAL_IMPORT_COLLISION`.

### 3.8 Stage 8: Demographic Consistency & Data-Quality Audits (Gate 2.1 Policy & Gate 3A Schema Finalization)
Official government GeoServer source Census 2011 projected ward data contains source clerical arithmetic discrepancies. Under Gate 2.1 policy and Gate 3A schema finalization, the engine distinguishes source-field integrity from geometric validity:
- **Zero-Substitution Invariant:** Original `TOT_P`, `TOT_M`, and `TOT_F` values are preserved **verbatim**. The system never estimates, recalculates, rounds, or substitutes demographic values.
- **Arithmetic Sum Warning (`WARN_DEMOGRAPHIC_SUM_MISMATCH`):**
  Where $\text{TOT\_M} + \text{TOT\_F} > \text{TOT\_P}$, this clerical discrepancy does **not** invalidate the ward geometry or quarantine the feature. Instead, the importer flags `dataQualityStatus = 'WARNING_ARITHMETIC_MISMATCH'`, attaches `WARN_DEMOGRAPHIC_SUM_MISMATCH`, and logs an auditable demographic warning report with exact mismatch counts.
- **Row-Level and Batch Persistence (Gate 3A):**
  These flags are mapped directly to `ref_ward_boundaries.data_quality_status` and `ref_ward_boundaries.data_quality_flags` (with GIN index for fast array matching and a database-level coherence constraint), and summarized in `ref_import_batches.validation_summary`.
- **Fatal Corruption Invariant:**
  Negative values ($\text{TOT\_P} < 0, \text{TOT\_M} < 0, \text{TOT\_F} < 0$) or non-positive total population ($\text{TOT\_P} \le 0$) indicate payload corruption and trigger quarantine with `ERR_POPULATION_NEGATIVE`.

### 3.9 Stage 9: Bounding Box & Interior Representative Marker Point Derivation
The importer deterministically derives the planar bounding box envelope and a guaranteed interior marker point:
- **Bounding Box Envelope:**
  $$\text{min\_lat} = \min_{i} y_i, \quad \text{max\_lat} = \max_{i} y_i$$
  $$\text{min\_lon} = \min_{i} x_i, \quad \text{max\_lon} = \max_{i} x_i$$
- **Representative Interior Point (ST_PointOnSurface):**
  Separated from boundary containment validation. Uses `computePolygonInteriorPoint` on the largest component polygon to guarantee that ward map markers and labels render strictly inside the ward polygon rather than falling into adjacent wards or external territory.

---

## 4. Limitations of PostgreSQL JSONB Spatial Storage

Because PostGIS is unavailable in the platform's PostgreSQL 18 environment, operators and developers must understand the technical boundaries of storing geometries in `JSONB`:

| Spatial Capability | PostGIS Native Support (`GEOMETRY`) | Standard PostgreSQL `JSONB` Support | Platform Implementation Strategy |
| :--- | :--- | :--- | :--- |
| **Topological Validation** | Native (`ST_IsValid`, `ST_IsSimple`) | **None** (JSONB only validates JSON syntax) | Validated in Node.js/TypeScript memory prior to insert. |
| **Point-in-Polygon Containment** | Native (`ST_Contains`, `ST_Within`) | **None** (JSONB `@>` checks JSON key-value sets) | Executed in application memory via Ray-Casting algorithm. |
| **2D Spatial Indexing** | Native R-Tree / GiST index on 2D space | **None** (GIN indexes JSON keys, not coordinates) | B-Tree index on numeric columns (`min_lat`, `max_lat`, `min_lon`, `max_lon`) for coarse window queries. |
| **Area & Perimeter Calculations** | Native (`ST_Area`, `ST_Perimeter` on geodetic spheroids) | **None** | Computed in TypeScript using Haversine / spherical trigonometry. |
| **Coordinate Transformation** | Native (`ST_Transform` via PROJ) | **None** | Source WFS is instructed to reproject to EPSG:4326 server-side via `srsName=EPSG:4326`. |

---

## 5. Quarantined Record Handling & Logging

Any feature failing validation is never discarded silently. It is captured in a structured dry-run report or quarantine log:

```typescript
export interface QuarantinedFeature {
  featureId: string;
  sourceWardNumber: number | null;
  wardName: string | null;
  errorCode: string;
  errorMessage: string;
  failedValue: any;
  quarantinedAt: string;
}
```

Example Quarantine Report Entry:
```json
{
  "featureId": "ward_369_final.999",
  "sourceWardNumber": 999,
  "wardName": "Out of Bounds Ward",
  "errorCode": "ERR_TOPOLOGICAL_CONTAINMENT_FAILED",
  "errorMessage": "Candidate ward vertices extend beyond the outer corporate polygon of Bengaluru Central Corporation.",
  "failedValue": { "centroid": [77.735, 13.085] },
  "quarantinedAt": "2026-10-29T14:35:00.000Z"
}
```

---

## 6. Explicit Exclusion of Stale Facility Data (DWCC / Processing Units)

> [!CAUTION]
> **GOVERNANCE MANDATE — DWCC IMPORT PROHIBITION:**  
> Phase 1 identified that publicly available Dry Waste Collection Centre (DWCC) and waste processing unit datasets (e.g. from OpenCity/civic repositories) date back to 2017–2021 and reference the abolished 198-ward BBMP numbering.  
> 
> - **The Phase 2 validation engine explicitly rejects and blocks any automated ingestion of legacy DWCC or waste processing facility records.**  
> - Facility records remain categorized as **Category F (Unavailable Data Requiring an Authorized Source)** until a certified, 2026-reconciled facility roster is provided in writing by the Central Corporation Sanitation Superintendent.
