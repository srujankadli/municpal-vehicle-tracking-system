# Gate 3D.1.2 — Household Compliance Implementation Preflight Report

**Status:** Technical Preflight Inspection (Read-Only Assessment)  
**Date:** October 30, 2026  
**Timezone Authority:** `Asia/Kolkata` (IST, UTC+05:30)  
**Scope:** Live Database Introspection, Schema Compatibility, Storage Architecture, Accounting Invariants, and Implementation Preflight  
**Governing Documents:**  
- [household-waste-compliance-gate3d-1-design.md](file:///d:/project/docs/household-waste-compliance-gate3d-1-design.md)  
- [household-waste-compliance-gate3d-1-1-review.md](file:///d:/project/docs/household-waste-compliance-gate3d-1-1-review.md)  

---

## 1. Executive Summary

This preflight evaluation provides an empirical, read-only technical audit of the running Smart Municipal Waste Management platform to determine whether existing schemas, database connections, role-based access controls (RLS), general ledger structures, and API gateways can safely accommodate the proposed Household Waste Compliance and Fine Lifecycle architecture.

### Key Preflight Determinations

1. **Dual-Database Topology Verified:**
   - **Operational Database:** `waste_management_dev` running on PostgreSQL 18 with encoding `WIN1252` (`datcollate: English_United States.1252`). Contains 34 public tables and 14 applied migrations (`001` through `014`).
   - **Reference Database:** `waste_management_utf8` running with encoding `UTF8` (`datcollate: C`, `datctype: C`). Contains verified statutory boundaries: 1 municipal corporation (`ref_municipal_corporations`) and 63 wards (`ref_ward_boundaries`, verified live table name).
2. **Missing Evidence / File Upload Subsystem:**
   - **Zero file upload or multipart handling exists.** Neither `multer`, AWS SDK, S3 adapters, nor multipart request parsers exist in `package.json` or `src/`.
   - The operational database currently has **no attachment or evidence storage tables** (earlier design assumptions regarding `complaint_attachments` were unapplied; only `complaints` exists).
   - An evidence storage abstraction (content-addressable hash storage + metadata table) must be introduced before driver photographic evidence can be accepted.
3. **Property Identity & Household Concept:**
   - The canonical entity `properties` represents a single physical assessment unit (tax parcel / address).
   - Linkage to citizens is currently a single nullable foreign key `citizen_user_id UUID REFERENCES users(id) ON DELETE SET NULL`. There is no multi-citizen household relationship table or sub-unit apartment table.
4. **General Ledger & Chart of Accounts Readiness:**
   - Double-entry accounting is active and enforced.
   - However, `chart_of_accounts` currently contains only recurring utility fee accounts (`4010`, `4020`) and general receivables (`1040`). **No penalty revenue accounts (`4110`) or dedicated statutory penalties receivable accounts (`1210`) exist yet.**
5. **Driver Workflow Reusability:**
   - The existing `collection_stop_logs` table already implements stop recording, supervisor overrides, and unique constraint `uq_stop_log_property_date_stream` preventing duplicate submissions per property/date/stream.
   - The Driver Portal (`frontend/src/screens/driver/DriverPortal.tsx`) and Admin Stop Review (`AdminStopReviews.tsx`) provide strong existing UI foundations for route stops and supervisor reviews.
6. **Go / No-Go Recommendation:**
   - **CONDITIONAL GO for Gate 3D.2A** (Database Schema & Ledger Accounts Provisioning), provided that the database migration addresses the encoding limitations of `waste_management_dev` for non-ASCII citizen appeals and provisions the evidence metadata table cleanly.

---

## 2. Operational Database Findings

An empirical introspection of `waste_management_dev` was conducted via direct database catalog inspection:

### Database Settings & Connection Identity
- **Database Name:** `waste_management_dev`
- **Server Character Encoding:** `WIN1252`
- **Collation / Ctype:** `English_United States.1252` / `English_United States.1252`
- **Connection Roles:**
  - Admin Role: `waste_dba_admin` / `postgres` (Superuser / Schema DDL)
  - Migration Role: `waste_migration_user` (Table Owner of all operational tables)
  - Runtime App Role: `waste_app_user` (Granted `SELECT, INSERT, UPDATE, DELETE` on public operational tables; zero DDL privileges)
- **Table Ownership:** All 34 public tables are owned by `waste_migration_user`.
- **Active Table Count:** 34 relational tables and views.
- **Migration History (`schema_migrations`):** 14 forward migrations applied:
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

> [!WARNING]
> **Operational Database Encoding Constraint:** Because `waste_management_dev` is encoded in `WIN1252`, attempting to insert Kannada text or non-ASCII characters directly into `TEXT` or `VARCHAR` columns will trigger PostgreSQL error `22021: character with byte sequence has no equivalent in encoding "WIN1252"`. Citizen appeal statements, driver notes, or official notices containing Kannada characters must either use the UTF-8 database cluster or store localized strings in UTF-8 compliant reference tables.

---

## 3. Municipal Reference Database Findings

Introspection of the parallel reference database `waste_management_utf8` confirmed:

- **Database Name:** `waste_management_utf8`
- **Server Character Encoding:** `UTF8`
- **Collation / Ctype:** `C` / `C`
- **Access Configuration:** Read-only access configured via `src/config/reference-db.ts` and `src/db/pool.ts` (`getReferencePool()`).
- **Live Reference Tables & Record Counts:**
  - `ref_municipal_corporations`: **1 record** (Bruhat Bengaluru Mahanagara Palike / Bengaluru Central City Corporation, bilingual English/Kannada names).
  - `ref_ward_boundaries`: **63 records** (All 63 statutory Bengaluru Central wards, validated GeoJSON polygons, 53 verified, 10 arithmetic warning records, 0 quarantined).
  - `ref_import_batches`: **1 record** (Batch UUID `2bd32e76-a834-40e9-9de8-09edfa1eba8e`, atomic commit metadata).
- **Naming Note:** The live ward boundary table in PostgreSQL is `ref_ward_boundaries` (not `ref_wards`). API services correctly query `ref_ward_boundaries`.

---

## 4. Actual Schema and Relationship Analysis

Introspection of the core operational tables revealed exact columns, data types, and live constraints:

### A. `properties` Table Structure
```sql
Table "public.properties"
       Column        |           Type           | Nullable |           Default           
---------------------+--------------------------+----------+-----------------------------
 id                  | uuid                     | not null | gen_random_uuid()
 tenant_id           | uuid                     | not null | 
 locality_id         | uuid                     | not null | 
 citizen_user_id     | uuid                     |          | 
 property_identifier | character varying        | not null | 
 property_type       | character varying        | not null | 
 address_line        | text                     | not null | 
 is_active           | boolean                  | not null | true
 is_demo             | boolean                  | not null | false
 created_at          | timestamp with time zone | not null | CURRENT_TIMESTAMP
 updated_at          | timestamp with time zone | not null | CURRENT_TIMESTAMP
```
- **Primary Key:** `properties_pkey PRIMARY KEY (id)`
- **Unique Constraint:** `uq_tenant_property_identifier UNIQUE (tenant_id, property_identifier)`
- **Foreign Keys:**
  - `properties_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT`
  - `properties_locality_id_fkey FOREIGN KEY (locality_id) REFERENCES localities(id) ON DELETE RESTRICT`
  - `properties_citizen_user_id_fkey FOREIGN KEY (citizen_user_id) REFERENCES users(id) ON DELETE SET NULL`
- **Live Row Count:** 3 sample properties exist in `waste_management_dev`.

### B. `users`, `user_roles`, and `user_tenant_memberships`
- **Roles in `user_roles`:**
  - `SUPER_ADMIN`
  - `MUNICIPAL_ADMIN`
  - `FIELD_SUPERVISOR`
  - `COLLECTION_STAFF`
  - `CITIZEN` *(Note: Exact DB string is `'CITIZEN'`, not `'CITIZEN_USER'`)*
- **Memberships Table (`user_tenant_memberships`):** Links `user_id` + `tenant_id` + `role_id` + `is_active`.
- **Driver Role:** Drivers hold role `COLLECTION_STAFF` within a given tenant.

### C. `collection_stop_logs` Table Structure
```sql
Table "public.collection_stop_logs"
             Column              |           Type           | Nullable |       Default       
---------------------------------+--------------------------+----------+---------------------
 id                              | uuid                     | not null | gen_random_uuid()
 tenant_id                       | uuid                     | not null | 
 property_id                     | uuid                     | not null | 
 locality_id                     | uuid                     | not null | 
 shift_id                        | uuid                     |          | 
 schedule_id                     | uuid                     |          | 
 vehicle_id                      | uuid                     |          | 
 driver_user_id                  | uuid                     | not null | 
 service_date                    | date                     | not null | CURRENT_DATE
 collection_outcome              | character varying        | not null | 
 waste_category                  | character varying        | not null | 'MIXED'::character varying
 exception_reason                | character varying        |          | 
 notes                           | character varying        |          | 
 recorded_at                     | timestamp with time zone | not null | CURRENT_TIMESTAMP
 supervisor_reviewed_by_user_id  | uuid                     |          | 
 supervisor_reviewed_at          | timestamp with time zone |          | 
 supervisor_notes                | character varying        |          | 
 supervisor_override_outcome     | character varying        |          | 
 is_demo                         | boolean                  | not null | true
 created_at                      | timestamp with time zone | not null | CURRENT_TIMESTAMP
 updated_at                      | timestamp with time zone | not null | CURRENT_TIMESTAMP
```
- **Constraints Verified:**
  - `chk_stop_outcome CHECK (collection_outcome IN ('COLLECTED', 'PARTIALLY_COLLECTED', 'INACCESSIBLE', 'NOT_COLLECTED', 'SKIPPED'))`
  - `chk_stop_waste_category CHECK (waste_category IN ('ORGANIC_WET', 'RECYCLABLE_DRY', 'HAZARDOUS', 'BULK', 'MIXED'))`
  - `uq_stop_log_property_date_stream UNIQUE (tenant_id, property_id, service_date, waste_category)`

---

## 5. Household Identity and Relationship Findings

| Dimension | Live Database Capability | Proposed Compliance Handling | Classification |
| :--- | :--- | :--- | :--- |
| **Household Definition** | `properties` represents a single physical land parcel / building address with `property_identifier`. | Used as the canonical household target for collections and violations. | `Existing verified functionality` |
| **Citizen Ownership** | `properties.citizen_user_id` (1:1 nullable foreign key). | Direct lookup for fine notices and citizen portal compliance views. | `Existing verified functionality` |
| **Multi-Citizen Occupancy** | **Not supported in live DB.** No table exists for multiple residents per property. | For Gate 3D.2, penalty notices link directly to `property_id` and the primary `citizen_user_id`. Multi-occupant mapping deferred. | `Requires further technical investigation` |
| **Multi-Unit / Apartments** | **Not modeled.** Single property per building entry. | Property identifiers represent the collection stop gate (e.g. `PROP-2026-0001`). Sub-apartments share the property bin. | `Requires municipal policy approval` |
| **Ward Association** | Indirect: `properties.locality_id` $\to$ `localities.ward_id` $\to$ `wards.id`. | System traverses locality to determine Ward jurisdiction and municipal supervisor assignment. | `Existing verified functionality` |

---

## 6. Driver and Collection Workflow Findings

1. **Driver Assignment:**
   - Drivers are assigned to vehicles via `vehicle_shifts` (`driver_user_id`, `vehicle_id`, `shift_date`, `shift_status`).
   - Routes are assigned via `collection_schedules` (`locality_id`, `day_of_week`, `waste_category`, `start_time`, `end_time`).
2. **Stop Association:**
   - When a driver arrives at a property, the backend matches the property's `locality_id` with the active driver's shift and schedule.
3. **Duplicate Prevention:**
   - The unique constraint `uq_stop_log_property_date_stream (tenant_id, property_id, service_date, waste_category)` strictly prevents a driver or client from submitting duplicate collection outcomes for the same property and waste stream on the same date.
4. **Offline Resilience:**
   - The current frontend does **not** have IndexedDB offline queueing. If cellular data drops, submissions fail with network error.
   - *Requirement for Gate 3D.4:* Implement client-side IndexedDB caching in the Driver PWA to queue inspections and retry upon reconnection.
5. **Collection States vs Compliance Outcomes:**
   - `collection_stop_logs.collection_outcome` records physical collection (`COLLECTED`, `PARTIALLY_COLLECTED`, etc.).
   - Segregation compliance (`COMPLIANT`, `MIXED_WASTE`, `UNSAFE_HAZARDOUS`) must be stored in the proposed `compliance_inspections` table, which links 1:1 or 1:N to `collection_stop_logs`.

---

## 7. RLS and Authorization Findings

### Current Security Architecture
- Row-Level Security (RLS) is active on 24 tables using PostgreSQL policy expressions:
  `USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)`
- Connection middleware sets session variables:
  `SET LOCAL app.current_tenant_id = $1;`
  `SET LOCAL app.current_user_id = $2;`
  `SET LOCAL app.current_user_role = $3;`

### Missing Policies & Required Safeguards for Compliance Entities

| Security Safeguard | Risk Addressed | Proposed Policy Implementation | Classification |
| :--- | :--- | :--- | :--- |
| **Cross-Tenant Isolation** | Tenant B viewing Tenant A's violation photos or notices. | `tenant_id` on all 5 new tables with standard RLS policy. | `Proposed design` |
| **Citizen Ownership Enforcement** | Citizen A viewing Citizen B's violation photos. | RLS policy on `penalty_notices` and `fine_appeals`: `citizen_user_id = app.current_user_id` OR role IN (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`). | `Proposed design` |
| **Driver Modification Prevention** | Driver editing or deleting a submitted violation photo. | No `UPDATE` or `DELETE` grants given to `COLLECTION_STAFF` on `violation_evidence` or `violation_reports`. Table is append-only. | `Proposed design` |
| **Unauthorized Fine Issuance** | Driver or unauthorized staff authorizing a fine. | API endpoint `/api/v1/compliance/notices/authorize` strictly guards role: `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`. `COLLECTION_STAFF` receives HTTP 403 Forbidden. | `Proposed design` |
| **Tamper-Evident Evidence** | Client tampering with uploaded image bytes after report. | SHA-256 hash calculated at upload and verified server-side; hash stored in `violation_evidence.sha256_hash`. | `Proposed design` |

---

## 8. Evidence Storage and Privacy Findings

### Current State Analysis
- **File Upload Middleware:** **NONE.** Express has only `express.json()` and `express.urlencoded()`. `multer` is not installed.
- **Object Storage Adapter:** **NONE.** No S3, GCS, or Azure Blob SDKs are present.
- **Attachment Tables in DB:** `complaint_attachments` does not exist in the live database.

### Recommended Evidence Architecture for Gate 3D.2B / 3D.4
1. **Local Content-Addressable Storage (Development / Pilot):**
   - Store evidence files in an isolated directory: `storage/tenants/:tenantId/evidence/:year/:month/:day/:hash.jpg`.
   - Filenames derived strictly from SHA-256 hash of file content.
2. **Metadata Table (`violation_evidence`):**
   - Stores `file_storage_uri`, `sha256_hash`, `mime_type`, `file_size_bytes`, `captured_at`, `latitude`, `longitude`, `accuracy_meters`.
3. **Upload Constraints:**
   - Max file size: 5 MB (client-side compressed to ~250 KB JPEG prior to transmission).
   - Accepted MIME types: `image/jpeg`, `image/png`, `image/webp`.
4. **GPS Timestamp Reliability:**
   - Mobile device GPS and EXIF timestamps are treated as **unverified client claims**.
   - The authoritative financial and inspection timestamp is strictly recorded by the database server: `inspection_timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP`.

---

## 9. Accounting and Payment Findings

### Chart of Accounts Inspection
Introspection of `chart_of_accounts` revealed 10 standard accounts (replicated per tenant):
- `1010`: Doorstep Cash in Hand (`is_active: false` - cash deactivated for pilot)
- `1020`: Bank Operating Account - SBI (`ASSET`)
- `1030`: Payment Gateway Clearing Account (`ASSET`)
- `1040`: Citizen Accounts Receivable (`ASSET` - used for monthly utility bills)
- `2010`: Citizen Advance Deposits (`LIABILITY`)
- `2050`: Due to Independent Collection Drivers (`LIABILITY`)
- `3010`: Municipal Operating Fund Balance (`EQUITY`)
- `4010`: Residential Waste Collection Fees (`REVENUE`)
- `4020`: Commercial Waste Collection Fees (`REVENUE`)
- `5010`: Payment Gateway Processing Charges (`EXPENSE`)

### Accounting Invariant Requirements for Compliance

```
┌─────────────────────────────────┬─────────────────────────────────┬─────────────────────────────────┐
│ Event                           │ Debit Account (DR)              │ Credit Account (CR)             │
├─────────────────────────────────┼─────────────────────────────────┼─────────────────────────────────┤
│ Driver Violation Recommendation │ ZERO LEDGER IMPACT              │ ZERO LEDGER IMPACT              │
├─────────────────────────────────┼─────────────────────────────────┼─────────────────────────────────┤
│ Formal Penalty Notice Issued    │ 1210: Penalties Receivable      │ 4110: Solid Waste Fine Revenue  │
├─────────────────────────────────┼─────────────────────────────────┼─────────────────────────────────┤
│ Fine Settlement (Grace Period)  │ 1030: Payment Gateway Clearing  │ 1210: Penalties Receivable      │
├─────────────────────────────────┼─────────────────────────────────┼─────────────────────────────────┤
│ Fine Settlement (Overdue Day 8+)│ 1030: Payment Gateway Clearing  │ 1210: Penalties Receivable      │
│                                 │                                 │ 4120: Late Interest Revenue     │
├─────────────────────────────────┼─────────────────────────────────┼─────────────────────────────────┤
│ Appeal Upheld (Fine Dismissed)  │ 4110: Solid Waste Fine Revenue  │ 1210: Penalties Receivable      │
└─────────────────────────────────┴─────────────────────────────────┴─────────────────────────────────┘
```

> [!IMPORTANT]
> **Required Chart of Accounts Additions (Migration 015):**  
> 1. `1210`: Municipal Penalties Receivable (`ASSET`)  
> 2. `4110`: Solid Waste Non-Compliance Fines (`REVENUE`)  
> 3. `4120`: Statutory Late Payment Charges (`REVENUE`)  

---

## 10. Proposed Database Entity Review

Evaluation of the five proposed compliance tables against live database constraints:

| Proposed Table | Necessity | Key Relationships | Required Constraints & Indexes | Dependencies |
| :--- | :---: | :--- | :--- | :--- |
| **`compliance_inspections`** | **Essential** | Links `property_id` + `driver_user_id` + `stop_log_id` (nullable). | `CHK` outcome (`COMPLIANT`, `MIXED_WASTE`, `UNSAFE_HAZARDOUS`). Index on `(tenant_id, property_id)`. | `properties`, `users`, `collection_stop_logs` |
| **`violation_reports`** | **Essential** | Links `inspection_id` + `reported_by_driver_id`. | `CHK` status (`PENDING_REVIEW`, `WARNING_ISSUED`, `PENALTY_RECOMMENDED`, `DISMISSED`, `ACTIONED`). | `compliance_inspections`, `users` |
| **`violation_evidence`** | **Essential** | Links `violation_report_id`. | `sha256_hash CHAR(64)`, `file_storage_uri`, server timestamp. | `violation_reports` |
| **`penalty_notices`** | **Essential** | Links `violation_report_id` + `property_id` + `authorized_by_officer_id`. | Unique `notice_number`. Base fine in integer paise (`base_fine_paise > 0`). Status check. | `violation_reports`, `properties`, `users` |
| **`fine_appeals`** | **Essential** | Links `penalty_notice_id` + `appellant_citizen_id`. | `CHK` status (`SUBMITTED`, `ACKNOWLEDGED`, `ACCEPTED_FOR_REVIEW`, `UNDER_REVIEW`, `RESOLVED`). | `penalty_notices`, `users` |

---

## 11. API and Frontend Integration Assessment

### Existing Reusable Frontend Components
1. **Driver Experience:**
   - `frontend/src/screens/driver/DriverPortal.tsx` already has tabs for `stops`, `history`, `profile`.
   - The `stops` tab already renders property address cards, outcome buttons, and exception reasons.
   - *Integration:* Extend the stop completion modal in `DriverPortal.tsx` with a high-contrast segregation inspection step: **Compliant (Green)**, **Mixed Waste (Yellow)**, **Unsafe Hazard (Red)**, plus camera photo preview.
2. **Citizen Experience:**
   - `frontend/src/screens/citizen/CitizenDashboard.tsx` and `CitizenBills.tsx`.
   - *Integration:* Add a **Compliance & Violations Card** to `CitizenDashboard.tsx` linking to a dedicated sub-view showing inspection history, photo modal, and statutory penalty notices with grace period countdowns.
3. **Municipal Administration Experience:**
   - `frontend/src/screens/admin/AdminStopReviews.tsx` already implements supervisor stop filtering and overrides.
   - *Integration:* Add an **Enforcement & Fines Deck** tab to `AdminStopReviews.tsx` allowing supervisors to review driver photographs side-by-side with property history and click **Authorize Fine ₹500** or **Issue Warning**.

---

## 12. Migration Dependency Order

To maintain absolute database integrity and zero downtime, the future schema migration must follow this exact order:

```
Step 1: Advisory Lock
        SELECT pg_advisory_lock(987654321);

Step 2: Provision Chart of Accounts (COA) Extensions
        INSERT INTO chart_of_accounts (account_code, account_name, account_type)
        Values: 1210 (Penalties Receivable), 4110 (Fine Revenue), 4120 (Late Fee Revenue);

Step 3: Create Master Compliance Tables (Sequential FK Dependencies)
        1. compliance_inspections (references properties, users, collection_stop_logs)
        2. violation_reports (references compliance_inspections, properties, users)
        3. violation_evidence (references violation_reports)
        4. penalty_notices (references violation_reports, properties, users)
        5. fine_appeals (references penalty_notices, users)

Step 4: Create Indexes & Multi-Tenant RLS Policies
        ENABLE ROW LEVEL SECURITY on all 5 tables;
        CREATE POLICY tenant_isolation_* for each table;

Step 5: Grant App User Permissions
        GRANT SELECT, INSERT, UPDATE ON all 5 tables TO waste_app_user;

Step 6: Register Migration in `schema_migrations`
        INSERT INTO schema_migrations (name) VALUES ('015_household_compliance.sql');

Step 7: Release Advisory Lock
        SELECT pg_advisory_unlock(987654321);
```

---

## 13. Security, Legal, and Operational Risks

| Risk ID | Risk Description | Severity | Mitigation Strategy | Governance Label |
| :---: | :--- | :---: | :--- | :--- |
| **RSK-01** | **`WIN1252` Encoding on Operational DB:** Storing Kannada text in `violation_reports.driver_notes` or `fine_appeals.citizen_statement` fails with encoding error `22021`. | **Critical** | Store Kannada translations in reference DB or enforce ASCII/UTF-8 transliteration sanitization in backend gateway before DB write. | `Requires further technical investigation` |
| **RSK-02** | **Absence of Multipart Upload Parser:** Backend cannot process photographic multipart/form-data payloads. | **High** | Introduce a lightweight, zero-dependency multipart upload utility or install vetted `multer` middleware with strict size/MIME verification. | `Requires further technical investigation` |
| **RSK-03** | **Unbounded Fine Escalation Liability:** Without a statutory cap, $A = P + [P \times 0.01 \times d]$ grows indefinitely, potentially exceeding legal ULB authority. | **High** | Maintain configurable parameter in `appConfig` for statutory ceiling, pending formal Municipal Council by-law gazettal. | `Requires municipal policy approval` |
| **RSK-04** | **Tampering with Evidence Timestamps:** Driver handset clocks altered to backdate or forward-date inspections. | **Critical** | Server clock (`TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP`) is the sole trusted authority for all financial, grace period, and inspection timestamps. | `Proposed design` |
| **RSK-05** | **Driver Retaliation & Personal Harassment:** Disgruntled citizens confronting drivers over fine notices. | **Critical** | Redact driver identity from citizen notices; display only vehicle registration and ward identifier. | `Requires legal or privacy review` |

---

## 14. Recommended Implementation Sequence

```
┌────────────────────────────────────────────────────────────────────────┐
│                   PHASED IMPLEMENTATION SEQUENCE                       │
├──────────────┬─────────────────────────────────────────────────────────┤
│ Phase        │ Scope of Work                                           │
├──────────────┼─────────────────────────────────────────────────────────┤
│ **Gate 3D.2A**│ Schema Migration & Ledger Provisioning                 │
│              │ - Write Migration `015_household_compliance.sql`        │
│              │ - Add Accounts 1210, 4110, 4120 to `chart_of_accounts`  │
│              │ - Create 5 compliance tables with foreign keys and RLS   │
├──────────────┼─────────────────────────────────────────────────────────┤
│ **Gate 3D.2B**│ Evidence Storage & Ingestion Foundation                 │
│              │ - Implement secure multipart file upload handler        │
│              │ - SHA-256 integrity validation and local storage engine │
├──────────────┼─────────────────────────────────────────────────────────┤
│ **Gate 3D.3** │ Backend Domain Services & Escalation Cron               │
│              │ - `ComplianceInspectionService` & `PenaltyNoticeService`│
│              │ - Mathematical $A = P + (P \times 0.01 \times d)$ engine │
│              │ - General Ledger journal entry booking service          │
│              │ - REST API endpoints for Driver, Citizen, and Admin     │
├──────────────┼─────────────────────────────────────────────────────────┤
│ **Gate 3D.4** │ Driver Mobile-First Experience                          │
│              │ - Integrate inspection outcome selector in DriverPortal │
│              │ - Camera capture and offline IndexedDB sync queue       │
│              │ - Unsafe waste emergency abort action                   │
├──────────────┼─────────────────────────────────────────────────────────┤
│ **Gate 3D.5** │ Citizen Hub & Dispute Redressal                         │
│              │ - Compliance dashboard, photo inspection modal          │
│              │ - 5-Stage Appeal submission workflow with stay control  │
├──────────────┼─────────────────────────────────────────────────────────┤
│ **Gate 3D.6** │ Municipal Administration Review Deck & E2E Testing      │
│              │ - Supervisor evidence review queue and fine approval UI │
│              │ - 32 automated acceptance tests covering all scenarios  │
└──────────────┴─────────────────────────────────────────────────────────┘
```

---

## 15. Explicit Go / No-Go Recommendation for Gate 3D.2A

### Formal Recommendation: **CONDITIONAL GO**

#### Conditions Required Before Code Execution:
1. **Migration 015 Scope:** Confined strictly to DDL provisioning for the 5 compliance tables, RLS policies, table grants, and the 3 new `chart_of_accounts` records.
2. **Encoding Safety:** All textual fields in Migration 015 (`driver_notes`, `supervisor_notes`, `citizen_statement`) must be standard `TEXT` columns with application-layer ASCII/UTF-8 validation to avoid `WIN1252` encoding exceptions on the operational database cluster.
3. **No Breaking Changes:** Zero alterations to existing tables (`properties`, `users`, `collection_stop_logs`, `bills`, `journal_entries`).

---

## 16. Stop Condition & Governance Verification

This document completes the technical preflight inspection for Gate 3D.1.2. In compliance with strict preflight constraints:
- **No** application source code was modified.
- **No** database tables or schemas were created.
- **No** migrations were executed.
- **No** database records were inserted, updated, or deleted.
- **No** `.env` modifications or git operations occurred.
- Operational database `waste_management_dev` and Reference database `waste_management_utf8` remain in their verified, unmodified states.

**Status:** Awaiting explicit user approval before beginning **Gate 3D.2A**.

