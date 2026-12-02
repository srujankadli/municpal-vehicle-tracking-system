# Gate 3B.5 — Bengaluru Central Application Integration Assessment

**Assessment Date:** October 30, 2026  
**Assessment Scope:** Read-Only Application & Architecture Inspection  
**Current Operational Database:** `waste_management_dev` (WIN1252, 2 demo tenants, 6 users)  
**Provisioned Reference Database:** `waste_management_utf8` (UTF8, 1 corporation, 63 wards)  
**Status:** Completed — Recommendations formulated, awaiting user approval  

---

## 1. Executive Summary

Following the successful atomic ingestion of official Greater Bengaluru Authority (GBA) / BBMP GIS municipal reference boundaries for **Bengaluru Central City Corporation** (Batch `2bd32e76-a834-40e9-9de8-09edfa1eba8e`) into `waste_management_utf8`, this assessment establishes the technical pathway for integrating and displaying this official reference data in the existing web application.

### Key Assessment Findings
1. **Database Separation Invariant:** The existing application operates on `waste_management_dev`. Switching `DB_NAME` entirely to `waste_management_utf8` is **strictly incompatible** at this stage because `waste_management_utf8` contains zero user accounts and zero tenant memberships. Any direct switch would immediately disable user authentication and break all operational features (billing, properties, complaints, driver portal).
2. **Global Reference Independence:** The municipal reference tables (`ref_import_batches`, `ref_municipal_corporations`, `ref_ward_boundaries`) possess **no foreign key relationships to tenants or users** and are **not subject to Row-Level Security (RLS)**. They represent shared statutory administrative boundaries.
3. **Dual-Database Architecture Recommendation:** The safest, lowest-risk approach is a **Dual-Database Architecture**:
   - `Primary Operational Pool` (`waste_management_dev`): Handles authentication, tenant derivation, properties, billing, accounting, complaints, schedules, and GPS telemetry simulation.
   - `Reference Pool` (`waste_management_utf8`): Dedicated, unprivileged read-only pool serving official Bengaluru Central corporation and 63 ward boundaries.
4. **Geography Disconnect & Simulator Protection:** The current application's tracking simulator is pinned to Pune coordinates (Pine Grove route: Lat 18.5200..18.5275, Lon 73.8540..73.8658). Bengaluru Central coordinates lie at Lat 12.9163..13.0123, Lon 77.5438..77.6804. Under no circumstances should simulated Pune vehicle telemetry be rendered on Bengaluru Central boundary maps. The simulation route and official municipal boundaries must remain clearly differentiated in the UI.

---

## 2. Current Architecture & State Inspection

### 2.1 Backend Runtime Architecture
- **Framework:** Express 4.x running in Node.js with TypeScript (`src/app.ts`).
- **Tripartite Security Model:**
  - `waste_dba_admin`: Schema diagnostics and cluster bootstrap (`NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`).
  - `waste_migration_user`: Schema owner and DDL runner (`NOSUPERUSER`, `NOBYPASSRLS`).
  - `waste_app_user`: Unprivileged runtime application user (`NOSUPERUSER`, `NOBYPASSRLS`).
- **Connection Pools ([src/db/pool.ts](file:///d:/project/src/db/pool.ts)):**
  - `runtimePool`: Default connection pool for all operational queries (max 20 connections).
  - `migrationPool`: Dedicated pool for DDL migrations (max 5 connections).
  - `adminPool`: Dedicated pool for administrative actions (max 2 connections).
  - All three pools currently instantiate connections dynamically targeting `config.database.name` (`process.env.DB_NAME || 'waste_management_dev'`).
- **Tenant Isolation:** Enforced via transaction-local PostgreSQL RLS (`withTenantTransaction` executing `SELECT set_config('app.current_tenant_id', $1, true)`).

### 2.2 Frontend Architecture
- **Framework:** React 19 + TypeScript bundled via Vite (`frontend/`).
- **State & Context:** `AuthContext.tsx` manages JWT tokens, user profiles, and active tenant context.
- **API Client:** `ApiClient` (`frontend/src/api/client.ts`) handles request serialization, token injection, and `X-Tenant-Id` header routing.
- **Map Projection:** `frontend/src/utils/geo-projection.ts` converts WGS84 coordinates into 2D SVG canvas points using planar equirectangular projection.

---

## 3. Existing Hardcoded / Sample Geography Inventory

The application currently relies on sample and synthetic geographic data in the following components:

| Component / File | Geographic Asset | Coordinates / Bounds | Current Purpose |
| :--- | :--- | :--- | :--- |
| [src/services/gps-simulator.service.ts](file:///d:/project/src/services/gps-simulator.service.ts#L48-L70) | `PINE_GROVE_ROUTE` | Lat [18.5190..18.5280], Lon [73.8530..73.8660] (Pune) | Deterministic 9-waypoint collection loop for testing vehicle telemetry |
| [frontend/src/utils/geo-projection.ts](file:///d:/project/frontend/src/utils/geo-projection.ts#L8-L13) | `DEFAULT_BOUNDS` | Lat [18.5190..18.5280], Lon [73.8530..73.8660] (Pune) | Fallback bounding box for 2D SVG map canvas in tracking screens |
| [src/db/seed.ts](file:///d:/project/src/db/seed.ts#L67-L70) | Verdant Hills Municipal Council | Lat 18.5204000, Lon 73.8567000 (Pune) | Synthetic municipal council center and property coordinates |
| [src/db/seed.ts](file:///d:/project/src/db/seed.ts#L180-L185) | Oceanfront Nagar Panchayat | Lat 18.9220000, Lon 72.8346000 (Mumbai) | Synthetic nagar panchayat center coordinates |
| [frontend/src/screens/DiscoveryScreen.tsx](file:///d:/project/frontend/src/screens/DiscoveryScreen.tsx#L88-L120) | Municipal Directory | N/A (Displays tenant summaries) | Shows Verdant Hills and Oceanfront Nagar Panchayat cards |
| [frontend/src/screens/admin/AdminMasterData.tsx](file:///d:/project/frontend/src/screens/admin/AdminMasterData.tsx#L60-L100) | Master Data Boundary Screen | Displays tenant-scoped wards | Shows Verdant Hills' 2 demo wards (Green Valley, Hillside) |
| [frontend/src/screens/citizen/CitizenTracking.tsx](file:///d:/project/frontend/src/screens/citizen/CitizenTracking.tsx#L320-L380) | Citizen Map Canvas | Pine Grove SVG Polyline | Renders simulated collection truck moving across Pune waypoints |
| [frontend/src/screens/admin/AdminTracking.tsx](file:///d:/project/frontend/src/screens/admin/AdminTracking.tsx#L350-L420) | Authority Fleet Map | Pine Grove SVG Polyline | Renders fleet monitoring for simulated vehicles |

---

## 4. Backend Endpoint Inventory

### 4.1 Existing Reference Endpoints ([src/api/v1/reference.routes.ts](file:///d:/project/src/api/v1/reference.routes.ts))
These routes already exist in the codebase and are mounted at `/api/v1/reference`:

| HTTP Method | Route | Description | Auth / RLS | Current Response Status on `waste_management_dev` |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/reference/bengaluru-central/corporation` | Corporation outer boundary & metadata | Public / None | Returns 404 (`REFERENCE_DATA_NOT_INITIALIZED`) |
| `GET` | `/api/v1/reference/bengaluru-central/wards` | All 63 gazetted ward boundaries | Public / None | Returns 404 (`REFERENCE_DATA_NOT_INITIALIZED`) |
| `GET` | `/api/v1/reference/bengaluru-central/wards/:wardNumber` | Single ward by statutory number (1..63) | Public / None | Returns 404 (`WARD_NOT_FOUND`) |

### 4.2 Defect Identified in Existing Reference Service
During inspection of [src/services/municipal-reference.service.ts](file:///d:/project/src/services/municipal-reference.service.ts#L580-L650), a minor projection defect was identified:
- In `getWards()` and `getWardByNumber()`, the SQL query selects columns from `ref_ward_boundaries` but **omits `data_quality_status` and `data_quality_flags`** from the `SELECT` list.
- As a consequence, clients calling `/api/v1/reference/bengaluru-central/wards` currently would not receive the row-level data quality status (`VERIFIED` vs `WARNING_ARITHMETIC_MISMATCH`) or flags (`WARN_DEMOGRAPHIC_SUM_MISMATCH`).
- **Remediation Requirement:** Add `rwb.data_quality_status` and `rwb.data_quality_flags` to the `SELECT` projection in `getWards` and `getWardByNumber`.

### 4.3 Existing Operational Endpoints (Tenant-Scoped)
- `GET /api/v1/municipalities` (`discovery.routes.ts`): Queries operational `municipalities` and `tenants` tables. Returns active Urban Local Bodies.
- `GET /api/v1/tenants/wards` (`tenant.routes.ts`): Queries operational `wards` table constrained by `tenant_id = req.tenant.tenantId`.
- `GET /api/v1/tenants/localities` (`tenant.routes.ts`): Queries operational `localities` table constrained by `tenant_id = req.tenant.tenantId`.
- `GET /api/v1/telemetry/route` (`telemetry.routes.ts`): Returns the Pune Pine Grove route definition.
- `GET /api/v1/authority/tracking` (`authority-tracking.routes.ts`): Returns live vehicle coordinates filtered by tenant.
- `GET /api/v1/citizen/tracking` (`citizen-tracking.routes.ts`): Returns citizen vehicle tracking snapshots.

---

## 5. New Database Compatibility Assessment

An independent read-only inspection of `waste_management_utf8` confirmed the following metrics:

| Attribute / Table | `waste_management_dev` (Current) | `waste_management_utf8` (New) | Direct Switch Compatible? |
| :--- | :--- | :--- | :--- |
| **PostgreSQL Encoding** | `WIN1252` | `UTF8` | Yes (UTF-8 supports all Kannada & English strings) |
| **Applied Migrations** | 14 (001 through 014) | 14 (001 through 014) | Yes (100% schema parity) |
| **Public Base Tables** | 31 | 31 | Yes |
| **`ref_import_batches`** | 0 rows | **1 row** | Ready for reference reads |
| **`ref_municipal_corporations`** | 0 rows | **1 row** (`BCCC`) | Ready for reference reads |
| **`ref_ward_boundaries`** | 0 rows | **63 rows** (Wards 1–63) | Ready for reference reads |
| **`tenants`** | 2 demo tenants | **0 rows** | **FATAL INCOMPATIBILITY** |
| **`users`** | 6 demo users | **0 rows** | **FATAL INCOMPATIBILITY** |
| **`user_tenant_memberships`**| 8 memberships | **0 rows** | **FATAL INCOMPATIBILITY** |
| **`properties`** | 3 demo properties | **0 rows** | Breaks property lookup |
| **`bills`** | 2 demo bills | **0 rows** | Breaks billing lookup |
| **`journal_entries`** | 4 demo entries | **0 rows** | Breaks accounting ledger |

### Assessment Conclusion on Direct Database Switch
Switching the entire application via `DB_NAME=waste_management_utf8` would cause total application failure:
- No user can log in (0 users in database).
- `requireVerifiedTenant` middleware throws `USER_NOT_AUTHORIZED_FOR_TENANT` on every request.
- All dashboard screens, property lists, billing screens, and driver portals crash with 403 / empty state.

Therefore, `waste_management_utf8` **must not** replace `waste_management_dev` as the primary operational database without a dedicated tenant migration phase.

---

## 6. Authentication and Tenant Isolation Assessment

### 6.1 Authentication Mechanism
- User login (`POST /api/v1/auth/login`) executes against `users`:
  ```sql
  SELECT id, password_hash, is_active FROM users WHERE mobile_number = $1
  ```
- Password hash is verified using bcrypt. A signed JWT token is issued containing `{ userId, mobileNumber }`.
- On every protected request, `requireAuth` verifies the JWT signature and checks user active status in `users`.
- `requireVerifiedTenant` queries `user_tenant_memberships` joined with `tenants`:
  ```sql
  SELECT m.id, m.tenant_id, t.name, r.role_name
  FROM user_tenant_memberships m
  JOIN tenants t ON t.id = m.tenant_id ...
  ```
- If no membership exists, an HTTP 403 `FORBIDDEN_TENANT_ACCESS` is returned.

### 6.2 Reference Data Isolation
- Reference tables (`ref_*`) are defined in Migration 014 as public reference tables.
- They have **no `tenant_id` column** and are **not subject to RLS policies**.
- They are accessible to `waste_app_user` through explicit `GRANT SELECT` statements.
- Querying reference tables from a separate database connection introduces **zero cross-tenant boundary risk**.

---

## 7. Dual-Database Architecture Recommendation

### 7.1 Architecture Design
To safely display official Bengaluru Central reference data without disrupting existing tenants or user authentication, the application should adopt a targeted **Dual-Database Architecture**:

```
                       ┌────────────────────────────────────────────────────────┐
                       │                   Express API Server                   │
                       └───────────────────┬────────────────┬───────────────────┘
                                           │                │
                    Operational / Auth     │                │ Reference Boundary
                    Queries (RLS Enforced) │                │ Queries (Public)
                                           ▼                ▼
                     ┌───────────────────────────┐    ┌───────────────────────────┐
                     │       runtimePool         │    │       referencePool       │
                     │  (waste_management_dev)   │    │  (waste_management_utf8)  │
                     │  Role: waste_app_user     │    │  Role: waste_app_user     │
                     └─────────────┬─────────────┘    └─────────────┬─────────────┘
                                   │                                │
                                   ▼                                ▼
                     ┌───────────────────────────┐    ┌───────────────────────────┐
                     │ - users & credentials     │    │ - ref_import_batches      │
                     │ - tenants & memberships   │    │ - ref_municipal_corps     │
                     │ - properties & billing    │    │ - ref_ward_boundaries     │
                     │ - telemetry & simulator   │    │   (63 statutory wards     │
                     │   (Pine Grove Route)      │    │    in validated UTF-8)    │
                     └───────────────────────────┘    └───────────────────────────┘
```

### 7.2 Configuration & Connection Pool Specifications
- **Operational Pool (`runtimePool`):**
  - Database: `config.database.name` (defaults to `waste_management_dev`).
  - Responsibilities: All existing application routes (`/auth`, `/tenants`, `/properties`, `/billing`, `/accounting`, `/tracking`, `/schedules`, `/complaints`).
- **Reference Pool (`referencePool`):**
  - Database: `config.database.referenceName` (configurable via `DB_REFERENCE_NAME`, defaulting to `waste_management_utf8`).
  - Responsibilities: Solely used by `MunicipalReferenceService` for `getCorporation()`, `getWards()`, and `getWardByNumber()`.
  - Max Connections: 5 (lightweight, read-only).
  - Idle Timeout: 30,000 ms.
  - Role: `waste_app_user` (strictly `SELECT` permissions).

### 7.3 Resilience & Failure Isolation
- **Independence:** If `referencePool` is unreachable or misconfigured, reference endpoints return structured HTTP 503 errors (`REFERENCE_DATA_UNAVAILABLE`). Primary operational features (user login, payments, complaints, driver portal) remain **100% operational**.
- **No Cross-Talk:** Operational transactions never touch `referencePool`. Reference queries never set tenant session variables or execute RLS queries.

---

## 8. Frontend Integration Inventory & Presentation Rules

### 8.1 Integration Points in Frontend

| Screen / Component | Recommended Integration | Visual Presentation & Rules |
| :--- | :--- | :--- |
| **`DiscoveryScreen.tsx`** | Add "Bengaluru Central City Corporation (Official Reference Delimitation)" section | Displays corporation card with official Kannada title (*ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ*), 63 gazetted wards count, and link to Ward Reference Directory. |
| **New Screen:** `MunicipalReferenceScreen.tsx` | Comprehensive Statutory Ward Directory & Map | Allows citizens and staff to search all 63 wards by number, name (EN/KN), or assembly constituency; view demographic cards; inspect boundary shapes. |
| **`AdminMasterData.tsx`** | Add tabbed selector: "Operational Collection Beats (Tenant)" vs "Statutory Reference Boundaries (GBA/BBMP)" | Clearly distinguishes operational beats from official statutory boundaries. |
| **`CitizenTracking.tsx` / `AdminTracking.tsx`** | Retain existing Pine Grove simulation map; DO NOT overlay on Bengaluru Central | Add clear banner: *"Tracking display reflects local Pine Grove pilot simulation. Official Bengaluru Central boundary polygons available in Municipal Reference View."* |

### 8.2 Data Presentation Rules
1. **Bilingual Typography:** Corporation and ward names must display both official English and Kannada names prominently (e.g. `Ward 12: Kasturi Nagar / ಕಸ್ತೂರಿ ನಗರ`).
2. **Preserve Demographic Values:** Must display raw `TOT_P`, `TOT_M`, and `TOT_F` as retrieved from GBA WFS without adjustment.
3. **Transparent Quality Badges:** For the 10 wards with `WARNING_ARITHMETIC_MISMATCH`, the UI must display a non-dismissible warning badge:
   - Badge Label: `⚠️ Demographic Arithmetic Discrepancy (Official Source)`
   - Tooltip / Explanation: *"Official BBMP GIS records indicate Male + Female exceeds Total Population. Source values preserved verbatim pursuant to Zero-Substitution Policy."*
   - Never suppress, round, or artificially balance figures to equal 100%.
4. **Provenance Card:** Display retrieval timestamp (`2026-10-30T08:04:58.527Z`), boundary delimitation tag (`GBA-DELIM-2025-INTERNAL-V1`), source authority (*Greater Bengaluru Authority / BBMP GIS Enterprise*), and SHA-256 digest.

---

## 9. Performance & Security Considerations

### 9.1 GeoJSON Payload Sizing
Measurements of actual database contents in `waste_management_utf8`:
- **Corporation MultiPolygon Geometry:** ~56.6 KB on disk / 153,687 characters in GeoJSON.
- **All 63 Wards MultiPolygon Geometries:** ~180.5 KB on disk / 433,000 characters in GeoJSON.
- **Total Combined `/api/v1/reference/bengaluru-central/wards` Response:** **~421.5 KB (raw JSON)**.

### 9.2 Optimization Strategy
1. **HTTP Compression & Caching:**
   - 421 KB of GeoJSON compresses via gzip to **~85 KB**, easily transferred in <50ms over broadband.
   - Set HTTP Response Headers:
     ```http
     Cache-Control: public, max-age=86400, stale-while-revalidate=604800
     ETag: W/"feb1fff35a82bcac"
     ```
   - Gazetted boundaries are static administrative delimitations; browser and CDN caching ensures near-zero recurring database load.
2. **Lightweight Directory Query Parameter (`?summary=true`):**
   - Provide an optional `?summary=true` parameter on `GET /api/v1/reference/bengaluru-central/wards` that projects ward number, names, zone, population, and quality status **without the coordinate array**.
   - Summary payload size: **~12 KB** (ideal for fast mobile directory tables).
3. **Single Ward Drill-Down (`/api/v1/reference/bengaluru-central/wards/:wardNumber`):**
   - Individual ward GeoJSON averages **~2.8 KB**, enabling instant polygon rendering on selection.

### 9.3 Security Posture
- Read-only database role (`waste_app_user`) has zero write grants on reference tables.
- Reference endpoints require no authentication headers, preventing token exposure or credential dependency.
- Rate limiting: Protected by existing standard rate limiting middleware (`rate-limit.middleware.ts`).

---

## 10. Implementation Plan: Exact Files Requiring Modification

When authorized for implementation, the changes are narrowly scoped to the following files:

### Backend Files
1. [src/config/index.ts](file:///d:/project/src/config/index.ts):
   - Add `config.database.referenceName` property reading `process.env.DB_REFERENCE_NAME || 'waste_management_utf8'`.
2. [src/db/pool.ts](file:///d:/project/src/db/pool.ts):
   - Add `getReferencePool(): Pool` and export `referencePool` proxy targeting `config.database.referenceName`.
   - Add `referencePool` teardown to `resetPools()`.
3. [src/services/municipal-reference.service.ts](file:///d:/project/src/services/municipal-reference.service.ts):
   - Update `getCorporation()`, `getWards()`, and `getWardByNumber()` to query `referencePool` instead of `runtimePool`.
   - Update `SELECT` projection in `getWards()` and `getWardByNumber()` to include `rwb.data_quality_status` and `rwb.data_quality_flags`.
   - Support `summary?: boolean` option to omit `boundary_geometry` when coordinate arrays are not needed.
4. [src/api/v1/reference.routes.ts](file:///d:/project/src/api/v1/reference.routes.ts):
   - Add `ETag` and `Cache-Control` headers.
   - Accept `?summary=true` query parameter and pass to service.

### Frontend Files
5. [frontend/src/types/api.types.ts](file:///d:/project/frontend/src/types/api.types.ts):
   - Define TypeScript interfaces: `MunicipalCorporationReference`, `WardBoundaryReference`, `DemographicQualityStatus`.
6. [frontend/src/api/client.ts](file:///d:/project/frontend/src/api/client.ts):
   - Add `getBengaluruCorporation()`, `getBengaluruWards(summary?: boolean)`, and `getBengaluruWard(wardNumber: number)`.
7. [frontend/src/utils/geo-projection.ts](file:///d:/project/frontend/src/utils/geo-projection.ts):
   - Add `BENGALURU_CENTRAL_BOUNDS = { minLat: 12.9163445, maxLat: 13.0123891, minLon: 77.5438649, maxLon: 77.6804387 }`.
   - Support dynamic bounds projection for GeoJSON polygon rings onto SVG canvas.
8. [frontend/src/screens/DiscoveryScreen.tsx](file:///d:/project/frontend/src/screens/DiscoveryScreen.tsx) or a new dedicated view:
   - Render the official Bengaluru Central corporation overview and statutory ward explorer.

---

## 11. Phased Implementation Roadmap with Verification Gates

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 3C.1: Dual-Pool Backend Infrastructure                                │
│ - Add referencePool to src/db/pool.ts pointing to waste_management_utf8     │
│ - Update MunicipalReferenceService to use referencePool                     │
│ - Project data_quality_status and data_quality_flags in SQL queries         │
│ - VERIFICATION: Backend integration tests verify reference endpoints return  │
│   BCCC (1) and all 63 wards with quality status while operational DB stays  │
│   waste_management_dev.                                                     │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 3C.2: API Caching & Summary Endpoint Verification                     │
│ - Implement ?summary=true query parameter on reference/bengaluru-central/wards│
│ - Add Cache-Control and ETag headers                                        │
│ - VERIFICATION: Test confirms 12 KB payload for summary and 421 KB for full  │
│   geometry; 304 Not Modified honored on matching ETag.                      │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 3C.3: Frontend API Client & Type Definitions                          │
│ - Add API client methods and TypeScript contracts                           │
│ - Implement Bengaluru Central planar projection in geo-projection.ts        │
│ - VERIFICATION: Frontend unit tests verify serialization and projection.    │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 3C.4: UI Reference Directory & Map Presentation                       │
│ - Render bilingual ward cards with Kannada and English names                │
│ - Render non-dismissible warning badges for the 10 demographic wards        │
│ - Render 2D SVG polygon boundary visualizer                                 │
│ - VERIFICATION: Visual audit confirms zero overlap with Pine Grove tracking │
│   simulator; demo tracking notices remain prominently displayed.            │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 12. Risks, Blockers & Unresolved Assumptions

| Item | Classification | Description & Mitigation |
| :--- | :--- | :--- |
| **Risk 1: Terminology Confusion** | Low (User UX) | Users or staff might confuse tenant-scoped operational wards (`wards` table, e.g. Green Valley) with statutory delimitation boundaries (`ref_ward_boundaries`, e.g. Ward 12 Kasturi Nagar).<br>*Mitigation:* Clearly label screens as *"Operational Collection Beats"* vs *"Gazetted Municipal Reference Boundaries"* in UI navigation. |
| **Risk 2: Geographic Coordinate Mismatch** | Medium (User UX) | A user might expect vehicle tracking for Bengaluru Central trucks, but tracking data is simulated in Pune.<br>*Mitigation:* Explicitly maintain the prominent amber notice on tracking screens: *"Simulation Telemetry: Local Pine Grove Pilot Loop"*. Do not attempt to synthesize fake Bengaluru GPS telemetry. |
| **Risk 3: Demographic Warning Misinterpretation** | Low (Perception) | Stakeholders might assume the 10 demographic warnings represent a software calculation error.<br>*Mitigation:* Display official source explanation: *"Official BBMP GIS records indicate Male + Female exceeds Total Population. Values preserved verbatim under SWM Zero-Substitution Policy."* |
| **Blocker: Single-Database Switch** | High (Architecture) | Switching `DB_NAME` directly to `waste_management_utf8` without migrating users/tenants is a hard blocker.<br>*Mitigation:* The dual-database architecture completely avoids this blocker. |
| **Unresolved Assumption** | Policy | Whether Bengaluru Central City Corporation will eventually be provisioned as a full operational tenant with property registers and collection staff, or remain purely a reference boundary layer for administrative delimitation.<br>*Status:* Handled cleanly; reference data remains independent of tenant lifecycle. |

---

## 13. Conclusion & Stop Protocol

- This assessment was completed strictly using non-mutating inspections.
- No application code, database records, environment variables, or Git configurations were modified.
- **Execution is STOPPED.** Awaiting user review and authorization before initiating Phase 3C implementation.

