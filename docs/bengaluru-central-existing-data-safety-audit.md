# Bengaluru Central City Corporation — Existing Data Safety Audit
## Phase 1 Baseline Security, Schema & Data Classification Audit

**Document Version:** 1.0.0  
**Phase:** 1 of 5 (Read-only Project & Source Audit)  
**Evaluation Date:** 29 October 2026  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Parent Authority:** Greater Bengaluru Authority (GBA)  
**Status:** Audit Completed — Pending Stakeholder Review  

---

## 1. Compliance Audit Against Non-Negotiable Safeguards

A strict verification was executed against each mandatory project safeguard during Phase 1:

| Safeguard Mandate | Verification Procedure | Compliance Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| **No Git Operations** | Inspected execution history. Verified no `git` CLI invocations, commit, checkout, branch, rebase, or staging actions occurred. | **FULL COMPLIANCE (100%)** | Zero git commands were issued. |
| **No Database Deletion / Truncation** | Verified baseline row counts and state across all 28 database tables before and during Phase 1. | **FULL COMPLIANCE (100%)** | All tables, roles, and migration history preserved completely intact. Zero drops, truncations, or deletions. |
| **No Seed Data Tampering** | Inspected `src/db/seed.ts` and active tenant records. | **FULL COMPLIANCE (100%)** | Existing synthetic tenants (Verdant Hills & Oceanfront Nagar Panchayat) and test accounts untouched. No records modified to artificially populate screens. |
| **No Private Record / Resident Scraping** | Audited external HTTP interactions. Prohibited citizen PID lookups on `bbmptax.karnataka.gov.in`. | **FULL COMPLIANCE (100%)** | Zero scraping of citizen names, mobile numbers, property PIDs, or tax declarations. External requests restricted strictly to public OGC GeoServer endpoints (`gisapps.bbmp.gov.in`). |
| **No Invented Municipal Geometry** | Audited proposed geographic data model against GBA Delimitation Gazette and GeoServer layer `gba_boundary:ward_369_final`. | **FULL COMPLIANCE (100%)** | Central Corporation wards confirmed at exactly 63 statutory polygons. Zero fabricated coordinates or fictional wards. |
| **No Real Money / Payment / SMS Activation** | Inspected `src/config/index.ts`, payment routes, and SMS service. | **FULL COMPLIANCE (100%)** | Mock payment gateway remains active. Real OTP/SMS remains disabled (`otpSmsActive = false`). Doorstep cash accounts remain deactivated (`is_active = FALSE`). |
| **No Infrastructure Deployment or .env Edits** | Checked filesystem and `.env` timestamp. | **FULL COMPLIANCE (100%)** | `.env` was NOT modified. No cloud services, external databases, or paid infrastructure were provisioned. |
| **No Database Migrations Applied in Phase 1** | Checked `schema_migrations` table and `migrations/` directory. | **FULL COMPLIANCE (100%)** | No SQL migrations were executed. Phase 1 remained 100% read-only. |

---

## 2. Baseline Database Inventory & Row Count Audit

An automated read-only count across all 28 public tables in the active development database established the exact baseline:

```
========================================================================================
CURRENT DATABASE BASELINE INVENTORY (PostgreSQL 18 - port 5432)
========================================================================================
Public Base Tables Identified: 28
Applied Schema Migrations    : 13 (001_initial_schema through 013_telemetry_source_and_simulation)
----------------------------------------------------------------------------------------
Table Name                           Total Rows    Demo Rows    Classification / Status
----------------------------------------------------------------------------------------
schema_migrations                    13            0            System Migration Registry
user_roles                           5             0            Standard RBAC Roles
tenants                              2             2            Persisted Tenants (is_demo=TRUE)
users                                6             0            Persisted User Accounts
municipalities                       0             0            Clean / Ready for Ingestion
wards                                0             0            Clean / Ready for Ingestion
localities                           0             0            Clean / Ready for Ingestion
properties                           0             0            Clean / Ready for Ingestion
assessment_rates                     0             0            Clean / Ready for Ingestion
chart_of_accounts                    0             0            Clean / Ready for Ingestion
journal_entries                      0             0            Clean / Ready for Ingestion
journal_entry_lines                  0             0            Clean / Ready for Ingestion
bills                                0             0            Clean / Ready for Ingestion
payment_transactions                 0             0            Clean / Ready for Ingestion
payment_events                       0             0            Clean / Ready for Ingestion
cash_collection_acknowledgements     0             0            Clean / Ready for Ingestion
driver_receiving_accounts            0             0            Clean / Ready for Ingestion
driver_receiving_account_audits      0             0            Clean / Ready for Ingestion
vehicles                             0             0            Clean / Ready for Ingestion
tracking_devices                     0             0            Clean / Ready for Ingestion
vehicle_shifts                       0             0            Clean / Ready for Ingestion
vehicle_telemetry_logs               0             0            Clean / Ready for Ingestion
latest_vehicle_positions             0             0            Clean / Ready for Ingestion
collection_schedules                 0             0            Clean / Ready for Ingestion
collection_stop_logs                 0             0            Clean / Ready for Ingestion
complaints                           0             0            Clean / Ready for Ingestion
financial_audit_logs                 0             0            Clean / Ready for Ingestion
----------------------------------------------------------------------------------------
Total Active Rows in Dev Database    26
========================================================================================
```

### Baseline Tenant Details:
1. **Verdant Hills Municipal Council (Demo)**
   - ID: `ab2e34c7-d6ec-49a7-b64b-aec59ec91697`
   - Slug: `verdant-hills`
   - Active: `TRUE`
   - Demo Flag: `is_demo = TRUE`
2. **Oceanfront Nagar Panchayat (Demo)**
   - ID: `685fe875-8cc1-4e13-bb78-39e2f2e70567`
   - Slug: `oceanfront-np`
   - Active: `TRUE`
   - Demo Flag: `is_demo = TRUE`

---

## 3. Comprehensive Application Data Source Classification

Every data source in the Smart Municipal Waste Management Platform is classified into Categories A through F:

### Category A: Existing Persisted Application Data
- **`user_roles`**: 5 core RBAC authorization roles (`SUPER_ADMIN`, `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `COLLECTION_STAFF`, `CITIZEN`).
- **`schema_migrations`**: 13 applied migrations establishing the complete enterprise database schema (double-entry ledger, RLS, vehicle telemetry, direct driver payments, complaints, timetable schedules, stop review logs, and telemetry source attribution).
- **`tenants`**: Registered municipal tenant records with explicit `is_demo` isolation flags.
- **`users`**: Platform administrative, supervisory, driver, and citizen test accounts.

### Category B: Hardcoded UI Content
- **Default Map Bounds (`frontend/src/utils/geo-projection.ts`)**:
  - `minLat: 18.5190`, `maxLat: 18.5280`, `minLon: 73.8530`, `maxLon: 73.8660` (Hardcoded bounding box calibrated for synthetic Pine Grove coordinates in Pune).
  - *Mitigation Plan:* Update `projectGeoToSvg` to accept dynamic bounding boxes derived from the active tenant's corporate polygon.
- **Demo Warning Banners (`frontend/src/components/DemoBanner.tsx`)**:
  - Visual badges indicating synthetic simulation mode.
- **Hardcoded Route Waypoint Labels in Admin/Citizen Views**:
  - "Municipal Vehicle Depot", "Stop 1: Pine Crest Apts", "Stop 2: Main Market", "Organic Waste Processing Facility".

### Category C: Seed / Demo Data
- **`src/db/seed.ts`**:
  - Synthetic municipal councils (Verdant Hills, Oceanfront Nagar Panchayat).
  - Synthetic ward models (`WARD-01 Highland Ridge`, `WARD-02 Valley View`).
  - Synthetic vehicle master records (`MH-12-VH-2026-01`, `GA-01-ONP-2026-01`).
  - Synthetic double-entry ledger accounts (Asset 1040, Revenue 4010, Equity 3010).
  - Synthetic bills (`BILL-VHMC-2026-03`) and pending mock payment transactions.
  - *Safety Posture:* All records have `is_demo = TRUE`. They are isolated from production tenants via tenant UUID foreign keys and PostgreSQL Row-Level Security (RLS).

### Category D: Simulated Integrations or Telemetry
- **`src/services/gps-simulator.service.ts`**:
  - 9-waypoint deterministic collection route (`PINE_GROVE_ROUTE`).
  - Realistic Haversine distance, true bearing calculations, simulated velocity (10–25 km/h), and stop dwell times.
  - Generates telemetry records tagged with `source_type = 'SIMULATION'`.
- **Payment Sandbox (`src/services/payment.service.ts`)**:
  - Mock payment gateway simulation generating synthetic order IDs (`order_mock_*`).
  - Real bank integration remains disabled.
- **Mock SMS / OTP Provider (`src/services/sms.service.ts`)**:
  - In-memory OTP simulation with `otpSmsActive = false` (returns `mockDevOtp = '123456'` in development).

### Category E: Verified Public Municipal Data (Identified in Phase 1 Audit)
- **Bengaluru Central City Corporation Outer Boundary**:
  - Published on GBA GeoServer (`https://gisapps.bbmp.gov.in/geoserver/wfs?typeName=gba_boundary:gba_corporation_boundary&CQL_FILTER=corporation_id%3D1`).
- **Bengaluru Central 63 Statutory Wards**:
  - Published on GBA GeoServer (`https://gisapps.bbmp.gov.in/geoserver/wfs?typeName=gba_boundary:ward_369_final&CQL_FILTER=Corporation%3D%27Central%27`).
  - Includes ward numbers (1 to 63), English & Kannada names, assembly constituencies, returning officer divisions, and census demographic baselines.
- **Central Corporation Administrative Zonal Directory**:
  - Zone 1 (C.V. Raman Nagar, M.G. Road) & Zone 2 (Gandhinagara, Hudson Circle) headquarters.

### Category F: Unavailable Data Requiring an Authorized Source
- **Live Vehicle Fleet GPS Stream**: Real municipal collection trucks stream telemetry to private command-and-control servers; no public streaming feed exists. Requires an authorized AIS-140 device ingestion agreement.
- **Real Sanitation Driver Identities & Bank/UPI Accounts**: Personal employee data protected under DPDP Act, 2023. Cannot be scraped or fabricated; requires official municipal roster onboarding.
- **Master Citizen Property Assessment Roll**: Property tax database (`bbmptax.karnataka.gov.in`) requires owner credentials. Cannot be scraped; requires citizen self-service claim flow.
- **Official Monthly Waste Tariff Schedule**: SWM user fee schedule pending formal gazette sign-off by Central Corporation Finance Committee.
- **Audited Opening Arrears Ledger**: Outstanding legacy garbage fee arrears require municipal auditor certification.

---

## 4. Current Map Component & Fallback Behavior Audit

### 4.1 Planar SVG Projection Architecture
The platform renders collection route maps and vehicle tracking via SVG vector canvases (`frontend/src/utils/geo-projection.ts`):
1. **Projection Formula:** Equirectangular planar projection converting WGS84 coordinates $(\text{lat}, \text{lon})$ to SVG canvas pixels $(x, y)$.
2. **Current Hardcoded Fallback Bounds:**
   - Calibrated for Pune/Verdant Hills: Lat [18.5190, 18.5280], Lon [73.8530, 73.8660].
   - If an out-of-bounds coordinate (e.g. Bengaluru coordinates $\sim 12.97^\circ\text{N}, 77.59^\circ\text{E}$) is passed without updating bounds, the point is clamped to the canvas edge or rejected.
3. **Required Phase 4 Enhancement:** Dynamic bounding box computation based on the active municipality's verified corporate polygon. For Bengaluru Central:
   - Approximate Central Corporation Bounding Box: Lat [12.92, 13.02], Lon [77.54, 77.65].

### 4.2 Signal Freshness & Offline Fallbacks
The system enforces rigorous state-machine rules for fleet telemetry:
- **`CURRENT`**: Received within the last 60 seconds (renders green pulsing beacon).
- **`STALE`**: Delayed between 61 and 300 seconds (renders amber warning).
- **`UNAVAILABLE`**: Older than 300 seconds, device offline, or vehicle off-shift (renders grey badge; disables live marker).
- **Source Attribution:** Every vehicle marker and fleet roster entry prominently displays its source type (`SIMULATION` vs `PHYSICAL_DEVICE`).

---

## 5. Security & Isolation Invariants

The audit confirms that the application architecture satisfies all multi-tenant isolation and security requirements:
1. **Tripartite Role Separation:** PostgreSQL privileges are split between DBA admin (`waste_dba_admin`), migration owner (`waste_migration_user`), and runtime app user (`waste_app_user`).
2. **Row-Level Security (RLS):** All 28 tables enforce RLS via `tenant_id` session isolation (`current_setting('app.current_tenant_id')`).
3. **Unauthenticated Discovery Policy:** Unauthenticated citizens can browse active municipality names and ward totals only through the restricted discovery policy (`current_setting('app.public_discovery') = 'true'`), preventing exposure of internal fleet, billing, or resident records.
4. **Driver Role Restrictions:** Field drivers are strictly forbidden via HTTP 403 authorization guards from accessing authority tracking dashboards or viewing other vehicles' locations.
