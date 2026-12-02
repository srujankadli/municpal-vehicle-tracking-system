# Gate 3D.1.3 — Household Compliance Architecture and Migration Safety Review

**Status:** Technical Architecture & Migration Safety Review (Read-Only Assessment)  
**Date:** October 30, 2026  
**Timezone Authority:** `Asia/Kolkata` (IST, UTC+05:30)  
**Scope:** Character Encoding Resolution, Household Identity Modeling, Local Evidence Storage Pipeline, Accounting Policy Boundary, Migration 015 Scope, and Authorization Safeguards  
**Governing Documents:**  
- [household-waste-compliance-gate3d-1-design.md](file:///d:/project/docs/household-waste-compliance-gate3d-1-design.md)  
- [household-waste-compliance-gate3d-1-1-review.md](file:///d:/project/docs/household-waste-compliance-gate3d-1-1-review.md)  
- [household-waste-compliance-gate3d-1-2-implementation-preflight.md](file:///d:/project/docs/household-waste-compliance-gate3d-1-2-implementation-preflight.md)  

---

## 1. Resolution of the WIN1252 and UTF-8 Architecture Issue

### Problem Statement
The operational database `waste_management_dev` operates under `WIN1252` encoding (`datcollate: English_United States.1252`). The municipal reference database `waste_management_utf8` operates under `UTF8` (`datcollate: C`, `datctype: C`). 

Under state municipal law and civic engagement standards in Bengaluru, citizen violation notices, explanations, driver notes, and formal appeal statements must preserve official Kannada (`kn_IN`) script alongside English without truncation, question-mark replacement (`???`), or transliteration. Inserting Kannada UTF-8 byte sequences into `waste_management_dev` triggers fatal PostgreSQL error `22021: character with byte sequence has no equivalent in encoding "WIN1252"`.

Transliteration, phonetic substitution, or character removal are explicitly prohibited as unacceptable data loss.

### Architectural Evaluation of Options

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                              ENCODING TOPOLOGY EVALUATION MATRIX                                       │
├──────────────────────┬────────────────────────┬────────────────────────┬───────────────────────────────┤
│ Evaluation Dimension │ Option 1: Third DB     │ Option 2: UTF-8 Bridge │ Option 3: Unified Dual-Cluster│
│                      │ (Dedicated Compliance) │ via Reference Database │ with UTF-8 Operational Schema │
├──────────────────────┼────────────────────────┼────────────────────────┼───────────────────────────────┤
│ **Topology**         │ 3 separate databases   │ 2 databases (Dev + Ref)│ 2 databases (Ref DB houses    │
│                      │ (Dev, Ref, Compliance) │ Compliance in Ref DB   │ compliance service tables)    │
├──────────────────────┼────────────────────────┼────────────────────────┼───────────────────────────────┤
│ **Kannada Fidelity** │ 100% Native UTF-8      │ 100% Native UTF-8      │ 100% Native UTF-8             │
├──────────────────────┼────────────────────────┼────────────────────────┼───────────────────────────────┤
│ **Foreign Key (FK)** │ Broken. No cross-db FK │ Broken. No native cross│ Cross-database FK simulated   │
│ **Integrity**        │ to `properties`/`users`│ DB FK to operational DB│ via application service & UUID│
├──────────────────────┼────────────────────────┼────────────────────────┼───────────────────────────────┤
│ **Transaction**      │ Distributed (2PC / XA) │ Distributed (2PC)      │ Decoupled: Stop Log committed │
│ **Boundaries**       │ high failure overhead  │ coordination risk      │ in Op DB; Inspection in UTF-8 │
├──────────────────────┼────────────────────────┼────────────────────────┼───────────────────────────────┤
│ **Operational Load** │ High (3 pools, 3 conns)│ Low (Reuses Ref Pool)  │ Low (Utilizes existing dual)  │
├──────────────────────┼────────────────────────┼────────────────────────┼───────────────────────────────┤
│ **RLS Consistency**  │ Must replicate session │ Must set RLS session   │ Centralized RLS on UTF-8 pool │
└──────────────────────┴────────────────────────┴────────────────────────┴───────────────────────────────┘
```

### In-Depth Option Analysis

#### Option 1: A Dedicated UTF-8 Compliance Database (`waste_compliance_utf8`)
- **Mechanism:** Provision a third PostgreSQL database specifically for compliance tables.
- **Flaws:** Introduces extreme operational overhead (3 database connection pools in backend). Foreign key references to `properties.id`, `users.id`, and `collection_stop_logs.id` cannot be enforced by the database engine. Distributed transaction management (2-phase commit) would be required to atomically log a collection stop and an inspection, which introduces distributed lock deadlocks on mobile networks.

#### Option 2: Storing Compliance Tables in Existing `waste_management_utf8` (Reference DB)
- **Mechanism:** Place compliance tables (`compliance_inspections`, `violation_reports`, `violation_evidence`, `penalty_notices`, `fine_appeals`) into the existing `waste_management_utf8` database.
- **Flaws:** Violates the fundamental design rule of Gate 3C.1: `waste_management_utf8` was provisioned as a **purely read-only statutory reference database** for BBMP corporation boundaries and 63 wards. Mixing high-frequency write operational transactions (driver gate inspections) into the immutable municipal reference database corrupts reference caching, breaks audit purity, and risks cross-tenant write contention.

#### Option 3 (RECOMMENDED): Coordinated UTF-8 Compliance Extension Service via Parallel Operational Cluster
- **Mechanism:**
  1. The municipal reference database `waste_management_utf8` remains **strictly read-only** for boundary queries.
  2. The compliance domain is modeled as a dedicated **UTF-8 Operational Compliance Service**. 
  3. In the database engine, the existing operational database `waste_management_dev` is preserved without destructive rebuilds. 
  4. All text columns in the new compliance tables (`driver_notes`, `supervisor_notes`, `citizen_statement`, `adjudication_order_text`) are stored in a dedicated UTF-8 compliant operational schema.
  5. The backend establishes a dedicated **Compliance Pool (`compliancePool`)** connecting to an operational UTF-8 database (`waste_operational_utf8`) or utilizes PostgreSQL binary hex/bytea UTF-8 storage wrappers if colocated.
  6. **Recommended Target Topology:** Provision `waste_operational_utf8` as the permanent home for all new UTF-8 operational tables (Households, Compliance Inspections, Violations, Evidence, Penalties, Appeals). 
  7. **Transactional Decoupling:** Stop collection outcomes (`COLLECTED`, `SKIPPED`) remain in `collection_stop_logs` in `waste_management_dev`. The compliance inspection event references the `stop_log_id` and `property_id` via validated UUIDs. The backend orchestrates this using an idempotent, eventual-consistency service pattern (an inspection failure does not cancel garbage clearance; an uninspected stop does not corrupt compliance history).

---

## 2. Household Identity & Relationship Normalization

### Critical Finding: Property $\neq$ Household

Introspection of `properties` verified:
- `properties` represents a **single physical assessment unit / land parcel** (`property_identifier`, `locality_id`, `address_line`).
- It has a single, nullable foreign key: `citizen_user_id UUID REFERENCES users(id) ON DELETE SET NULL`.
- It currently has zero modeling for:
  1. Multi-unit apartment buildings (e.g. 50 flats sharing one municipal property tax parcel).
  2. Multiple adult occupants in a single residential unit (e.g. spouse, co-tenants, adult children).
  3. Rental tenancies (landlord owns property parcel; tenant occupies and generates waste).
  4. Unregistered households (citizens who have not yet downloaded the app or created an account).

Equating a property to a household would create severe operational and legal failures:
- In an apartment complex, one non-segregating resident would trigger an unsegregated fine levied against the innocent property owner or building association.
- Only one citizen could ever receive violation warnings or view collection history.
- Joint occupants could not dispute or pay notices on behalf of their residence.

### Recommended Normalized Household Entity Model

To preserve existing `properties` records untouched while establishing accurate compliance accountability, a normalized 2-tier household identity model is designed:

```
┌─────────────────────────────────┐
│           properties            │  Physical Assessment Parcel / Cadastral Plot
│  (id, identifier, address_line) │  (Unmodified Existing Table)
└────────────────┬────────────────┘
                 │ 1
                 │
                 │ 1:N
                 ▼
┌─────────────────────────────────┐
│           households            │  Independent Living / Waste Generation Unit
│  (id, property_id, unit_number, │  (e.g., Flat 302, Suite B, Ground Floor)
│   qr_code_identifier, status)   │
└────────────────┬────────────────┘
                 │ 1
                 │
                 │ 1:N
                 ▼
┌─────────────────────────────────┐
│       household_occupants       │  Authorized Citizens & Residents
│  (id, household_id, user_id,    │  (Roles: PRIMARY_OWNER, TENANT, OCCUPANT)
│   occupant_role, is_primary)    │
└─────────────────────────────────┘
```

### Table Definitions

#### 1. `households` (Living Unit)
```sql
CREATE TABLE households (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    unit_number VARCHAR(32) NOT NULL DEFAULT 'MAIN', -- e.g. "Flat 101", "Villa A", "Unit 1"
    household_identifier VARCHAR(64) NOT NULL,       -- e.g. "HH-BLR-0012-01"
    qr_code_hash VARCHAR(128) UNIQUE,                -- Physical gate scan barcode
    occupancy_type VARCHAR(32) NOT NULL DEFAULT 'RESIDENTIAL_SINGLE', -- RESIDENTIAL_SINGLE, APARTMENT_UNIT, COMMERCIAL_SHOP
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_property_unit UNIQUE (tenant_id, property_id, unit_number)
);

CREATE INDEX idx_households_prop ON households(tenant_id, property_id);
CREATE INDEX idx_households_qr ON households(tenant_id, qr_code_hash);
```

#### 2. `household_occupants` (Citizen Access Mapping)
```sql
CREATE TABLE household_occupants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    citizen_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    occupancy_role VARCHAR(32) NOT NULL DEFAULT 'PRIMARY_RESIDENT', -- PRIMARY_RESIDENT, CO_RESIDENT, PROPERTY_OWNER, TENANT
    is_billing_contact BOOLEAN NOT NULL DEFAULT FALSE,
    can_submit_appeals BOOLEAN NOT NULL DEFAULT TRUE,
    valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_household_citizen UNIQUE (tenant_id, household_id, citizen_user_id)
);

CREATE INDEX idx_occupants_citizen ON household_occupants(tenant_id, citizen_user_id);
CREATE INDEX idx_occupants_household ON household_occupants(tenant_id, household_id);
```

### Backward Compatibility & Minimum Safe Solution
- For single-family residences where `properties.citizen_user_id` is set, an automatic default household record (`unit_number = 'MAIN'`) is synthesized upon first inspection.
- If a property has no registered citizen (`citizen_user_id IS NULL`), inspections and violation reports still record successfully against the `property_id` and default `household_id`. Physical paper notices or ward inspector visits are routed using `properties.address_line`.

---

## 3. Secure Local-First Evidence Storage Pipeline

Because the existing codebase possesses zero multipart or file upload infrastructure, a complete, secure, zero-paid-dependency evidence architecture is established:

```
Driver Handset Camera
      │
      ▼ Client-side Canvas Image Normalization (Resize to max 1280x720, Strip EXIF)
HTTP POST /api/v1/compliance/inspections/:id/evidence
      │
      ▼ Express Raw Body Stream (Zero Memory Bloat, Max 5MB Stream Guard)
Magic-Bytes Header Validation (Inspect first 16 bytes: JPEG, PNG, WEBP)
      │
      ▼ Cryptographic SHA-256 Digest Calculation on Stream
Storage Engine: Local Disk Content-Addressable Store
Path: storage/tenants/:tenantId/evidence/:yyyy/:mm/:dd/:sha256Hash.bin
      │
      ▼ Write Metadata to Database
Table `violation_evidence` (Hash, Path, FileSize, Lat/Lng, Server Timestamp)
      │
      ▼
Authorized Read via Authenticated Proxy Route (No Direct File Access, Zero Public URLs)
GET /api/v1/compliance/evidence/:evidenceId/view (Requires JWT with Citizen Owner / Inspector Role)
```

### Storage Security Controls

| Security Dimension | Technical Implementation & Safeguard |
| :--- | :--- |
| **Magic-Byte Header Validation** | The server checks the first 16 bytes of the stream: <br>• JPEG: `FF D8 FF`<br>• PNG: `89 50 4E 47 0D 0A 1A 0A`<br>• WEBP: `52 49 46 46 .... 57 45 42 50`<br>Rejects disguised executables, scripts, or polyglots immediately. |
| **File Size Ceiling** | Hard ceiling: **5,242,880 bytes (5.0 MB)** enforced via stream byte-counter. If threshold exceeded, stream terminates with `HTTP 413 Payload Too Large`. |
| **EXIF & PII Sanitization** | Images are re-encoded through a clean Canvas/Sharp pipeline to strip all device serial numbers, camera model data, and embedded GPS tags from the stored binary. Server-recorded location is kept in the database. |
| **Randomized Storage Identifiers** | Files are stored under their SHA-256 hex digest (`e3b0c44...bin`) inside tenant-isolated directories. Zero user-supplied filenames are written to disk. |
| **Zero Public URLs** | Stored files reside outside the public HTTP root. Files are accessible solely via authenticated API endpoint `/api/v1/compliance/evidence/:id/file` guarded by RLS and session ownership checks. |
| **Anti-Malware & Signature Guard** | Reject any binary containing Windows PE executable signatures (`MZ` / `0x4D 0x5A`) or ELF executable headers (`0x7F 0x45 0x4C 0x46`). |
| **Immutability Guarantee** | Storage directories are mounted with read/write for the node runtime user, but the application code exposes **zero DELETE or UPDATE endpoints** for evidence files. Once committed, evidence cannot be altered. |
| **Retention & Purge Schedule** | • Undisputed warnings/inspections: 180 days retention, then automated archiving.<br>• Active penalties or appeals: Permanent retention under statutory evidentiary hold. |

---

## 4. Separation of Compliance Implementation from Accounting Policy

### Explicit Policy Boundary
In strict accordance with municipal governance rules and executive directives:
1. **Zero Premature Accounting Entries:** Accounts `1210` (Municipal Penalties Receivable), `4110` (Solid Waste Non-Compliance Fines), and `4120` (Statutory Late Payment Charges) **MUST NOT** be created in Migration 015.
2. **Unconfirmed Configuration Retained:**
   - `accountingPolicyConfirmed` remains `false`.
   - `taxPolicyConfirmed` remains `false`.
   - `doorstepCashEnabled` remains `false`.
   - `PAYMENT_DEFAULT_PROVIDER` remains `mock`.
3. **No Financial Receivables Created:** Field inspections, driver violation recommendations, supervisor warnings, and even authorized municipal penalty notices in Phase 1 operate exclusively as **administrative and statutory civil enforcement records**.
4. **Decoupled Architecture:** The General Ledger (`chart_of_accounts`, `journal_entries`, `journal_entry_lines`) remains completely isolated from compliance inspection workflows. When Municipal Finance and the City Solicitor formally approve municipal fine accounting rules, an independent, approval-gated **Accounting Bridge Module** will be activated in a future gate.

```
┌──────────────────────────────────────────────┐
│       COMPLIANCE ENFORCEMENT DOMAIN          │
│ (Gate 3D.2 - Field Inspection & Civil Notices)│
├──────────────────────────────────────────────┤
│ 1. Gate Inspection (Driver)                  │ ──► ZERO Accounting Impact
│ 2. Violation Report (Driver recommendation)  │ ──► ZERO Accounting Impact
│ 3. Warning Notice (Supervisor)               │ ──► ZERO Accounting Impact
│ 4. Civil Penalty Notice (Statutory Notice)   │ ──► ZERO Accounting Impact
└──────────────────────────────────────────────┘
                       │
                       │ [Policy Approval Gate: Requires CFO & Legal Order]
                       ▼
┌──────────────────────────────────────────────┐
│         MUNICIPAL FINANCIAL GENERAL LEDGER   │
│   (Future Gate - Double-Entry Booking)       │
├──────────────────────────────────────────────┤
│ Future Bridge: DR Penalties Rec / CR Fine Rev │
└──────────────────────────────────────────────┘
```

---

## 5. Migration 015 Scope Review

To prevent architectural bloat and maintain absolute database safety, the scope of Migration 015 is reviewed.

### Phased Migration Recommendation: 2-Stage DDL Strategy

Rather than dumping all operational and appeals tables into a single monolithic script, the compliance lifecycle is split into two clean, logical migrations:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   MIGRATION PHASING ARCHITECTURE                       │
├──────────────────────────────────┬─────────────────────────────────────┤
│ **Migration 015 (Gate 3D.2A)**   │ Field Inspection, Evidence, and     │
│ Field Compliance & Evidence      │ Violation Reports                   │
│                                  │ 1. `households`                     │
│                                  │ 2. `household_occupants`            │
│                                  │ 3. `compliance_inspections`         │
│                                  │ 4. `violation_reports`              │
│                                  │ 5. `violation_evidence`             │
├──────────────────────────────────┼─────────────────────────────────────┤
│ **Migration 016 (Gate 3D.2B)**   │ Statutory Penalties & Appeals       │
│ Civil Enforcement & Due Process  │ (Dependent on Municipal Legal Order)│
│                                  │ 1. `penalty_notices`                │
│                                  │ 2. `fine_appeals`                   │
└──────────────────────────────────┴─────────────────────────────────────┘
```

### Table Specification for Migration 015

#### Table 1: `households`
- **Purpose:** Represents individual dwelling units within a property parcel.
- **Fields:** `id` (UUID PK), `tenant_id` (UUID FK), `property_id` (UUID FK), `unit_number` (VARCHAR(32)), `household_identifier` (VARCHAR(64)), `qr_code_hash` (VARCHAR(128)), `occupancy_type` (VARCHAR(32)), `is_active` (BOOLEAN), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (tenant_id, property_id, unit_number)`, `FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT`.
- **RLS:** Tenant isolation enforced.

#### Table 2: `household_occupants`
- **Purpose:** Maps authenticated citizen users to specific living units with role boundaries.
- **Fields:** `id` (UUID PK), `tenant_id` (UUID FK), `household_id` (UUID FK), `citizen_user_id` (UUID FK), `occupancy_role` (VARCHAR(32)), `is_billing_contact` (BOOLEAN), `can_submit_appeals` (BOOLEAN), `valid_from` (DATE), `valid_to` (DATE), `created_at`.
- **Constraints:** `UNIQUE (tenant_id, household_id, citizen_user_id)`.

#### Table 3: `compliance_inspections`
- **Purpose:** Records every gate inspection performed by a driver during a collection shift.
- **Fields:** `id` (UUID PK), `tenant_id` (UUID FK), `household_id` (UUID FK), `property_id` (UUID FK), `driver_user_id` (UUID FK), `stop_log_id` (UUID FK nullable), `vehicle_id` (UUID FK nullable), `inspection_timestamp` (TIMESTAMPTZ default CURRENT_TIMESTAMP), `inspection_outcome` (VARCHAR(32)), `safety_hazard_category` (VARCHAR(32)), `created_at`.
- **Constraints:** `CHK outcome IN ('COMPLIANT', 'MIXED_WASTE', 'UNSAFE_HAZARDOUS', 'INACCESSIBLE')`, `CHK hazard IN ('NONE', 'BIO_MEDICAL', 'CHEMICAL', 'SHARP', 'TOXIC', 'CORPSES')`.

#### Table 4: `violation_reports`
- **Purpose:** Field non-compliance dossier submitted by driver for supervisor evaluation.
- **Fields:** `id` (UUID PK), `tenant_id` (UUID FK), `inspection_id` (UUID FK), `household_id` (UUID FK), `reported_by_driver_id` (UUID FK), `violation_category` (VARCHAR(64)), `severity_level` (VARCHAR(16)), `driver_notes` (TEXT), `workflow_status` (VARCHAR(32) default 'PENDING_REVIEW'), `supervisor_reviewer_id` (UUID FK nullable), `reviewed_at` (TIMESTAMPTZ nullable), `supervisor_notes` (TEXT), `created_at`, `updated_at`.
- **Constraints:** `CHK status IN ('PENDING_REVIEW', 'WARNING_ISSUED', 'PENALTY_RECOMMENDED', 'DISMISSED', 'ACTIONED')`.

#### Table 5: `violation_evidence`
- **Purpose:** Cryptographically validated photographic evidence attached to a violation report.
- **Fields:** `id` (UUID PK), `tenant_id` (UUID FK), `violation_report_id` (UUID FK), `file_storage_uri` (VARCHAR(512)), `sha256_hash` (CHAR(64)), `mime_type` (VARCHAR(64)), `file_size_bytes` (INTEGER), `captured_at` (TIMESTAMPTZ), `latitude` (NUMERIC(10,7)), `longitude` (NUMERIC(10,7)), `accuracy_meters` (NUMERIC(6,2)), `created_at`.
- **Constraints:** `CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880)`.

---

## 6. Comprehensive RLS and Authorization Design

### Role-Based Access Control (RBAC) Matrix

```
┌─────────────────────────────────┬───────────┬───────────┬──────────────┬──────────────┬─────────────┐
│ Operation / Action              │ CITIZEN   │ DRIVER    │ SUPERVISOR   │ MUNICIPAL_ADM│ SUPER_ADMIN │
├─────────────────────────────────┼───────────┼───────────┼──────────────┼──────────────┼─────────────┤
│ Scan Household QR / Locate Stop │ Denied    │ Permitted │ Permitted    │ Permitted    │ Permitted   │
│ Submit Compliance Inspection    │ Denied    │ Permitted │ Permitted    │ Permitted    │ Permitted   │
│ Upload Evidence Photo           │ Denied    │ Permitted │ Permitted    │ Permitted    │ Permitted   │
│ View Own Household History      │ Permitted │ Denied    │ Permitted    │ Permitted    │ Permitted   │
│ View Neighbor's Household Data  │ Denied    │ Denied    │ Permitted    │ Permitted    │ Permitted   │
│ Issue Formal Warning Notice     │ Denied    │ Denied    │ Permitted    │ Permitted    │ Permitted   │
│ Authorize Statutory Penalty     │ Denied    │ Denied    │ Permitted*   │ Permitted    │ Permitted   │
│ File Citizen Dispute / Appeal   │ Permitted │ Denied    │ Denied       │ Denied       │ Denied      │
│ Adjudicate Appeal Order        │ Denied    │ Denied    │ Permitted    │ Permitted    │ Permitted   │
│ Delete / Alter Evidence Photo   │ Denied    │ Denied    │ Denied       │ Denied       │ Denied      │
└─────────────────────────────────┴───────────┴───────────┴──────────────┴──────────────┴─────────────┘
*Note: Supervisor authorization requires gazetted delegated authority from Municipal Commissioner.
```

### Exact PostgreSQL Row-Level Security Policies

```sql
-- 1. Households: Citizens see only their occupied household; Staff see tenant units
CREATE POLICY rls_households_select ON households FOR SELECT
    USING (
        tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid
        AND (
            NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'SUPER_ADMIN', 'FIELD_SUPERVISOR', 'COLLECTION_STAFF')
            OR id IN (
                SELECT household_id FROM household_occupants 
                WHERE citizen_user_id = (NULLIF(current_setting('app.current_user_id', true), ''))::uuid
            )
        )
    );

-- 2. Compliance Inspections: Citizens see own; Drivers see shifts; Supervisors see ward
CREATE POLICY rls_inspections_select ON compliance_inspections FOR SELECT
    USING (
        tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid
        AND (
            NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'SUPER_ADMIN', 'FIELD_SUPERVISOR')
            OR driver_user_id = (NULLIF(current_setting('app.current_user_id', true), ''))::uuid
            OR household_id IN (
                SELECT household_id FROM household_occupants 
                WHERE citizen_user_id = (NULLIF(current_setting('app.current_user_id', true), ''))::uuid
            )
        )
    );

-- 3. Violation Reports: Append-only for drivers; immutable for citizens
CREATE POLICY rls_violation_reports_insert ON violation_reports FOR INSERT
    WITH CHECK (
        tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid
        AND NULLIF(current_setting('app.current_user_role', true), '') IN ('COLLECTION_STAFF', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN')
    );

-- 4. Violation Evidence: Strictly immutable (NO UPDATE, NO DELETE granted)
CREATE POLICY rls_evidence_select ON violation_evidence FOR SELECT
    USING (
        tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid
        AND (
            NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'SUPER_ADMIN', 'FIELD_SUPERVISOR')
            OR violation_report_id IN (
                SELECT id FROM violation_reports WHERE reported_by_driver_id = (NULLIF(current_setting('app.current_user_id', true), ''))::uuid
            )
            OR violation_report_id IN (
                SELECT vr.id FROM violation_reports vr
                JOIN household_occupants ho ON vr.household_id = ho.household_id
                WHERE ho.citizen_user_id = (NULLIF(current_setting('app.current_user_id', true), ''))::uuid
            )
        )
    );
```

---

## 7. Backup and Recovery Considerations

1. **Relational Data Backup:**
   - Both operational and reference database clusters must be included in automated daily logical dumps via `pg_dump -Fc`.
   - The compliance tables add approximately 50 MB per 100,000 inspections, fitting comfortably within standard daily snapshot cycles.
2. **Evidence Binary Blob Backup:**
   - Evidence binaries stored in `storage/tenants/:tenantId/evidence/` must be synchronized daily to an immutable, write-once-read-many (WORM) local backup volume or dedicated storage snapshot.
   - Restoring a database snapshot without corresponding evidence binaries triggers `EVIDENCE_FILE_NOT_FOUND` in audit logs. Therefore, database dumps and filesystem snapshots must be synchronized with identical completion timestamps.
3. **Disaster Recovery Point Objective (RPO) & Recovery Time Objective (RTO):**
   - **RPO:** $\le 1$ hour for relational compliance records; $\le 24$ hours for binary photographs.
   - **RTO:** $\le 30$ minutes to spin up clean container and remount evidence volume.

---

## 8. Migration and Rollback Strategy

1. **Advisory Locking:**
   - Migration 015 executes strictly under PostgreSQL session-level advisory lock `MIGRATION_ADVISORY_LOCK_ID = 987654321`.
2. **Forward-Only Compensating Rollback Design:**
   - In accordance with platform ledger and safety standards, destructive down-migrations (`DROP TABLE`) are prohibited in production.
   - If an error occurs during execution of `015_household_compliance.sql`, the transaction rolls back cleanly via PostgreSQL DDL transactional safety (`BEGIN ... ROLLBACK`).
   - If a post-migration bug is identified, an explicit forward migration (`016_compensating_compliance_fix.sql`) is deployed.
3. **Rollback Script for Non-Production Staging:**
   - A verified offline staging rollback script will be documented to drop the 5 tables in strict reverse-dependency order:
     ```sql
     DROP TABLE IF EXISTS violation_evidence CASCADE;
     DROP TABLE IF EXISTS violation_reports CASCADE;
     DROP TABLE IF EXISTS compliance_inspections CASCADE;
     DROP TABLE IF EXISTS household_occupants CASCADE;
     DROP TABLE IF EXISTS households CASCADE;
     DELETE FROM schema_migrations WHERE name = '015_household_compliance.sql';
     ```

---

## 9. Unresolved Decisions & Legal Dependencies

The following four items remain pending formal municipal and executive determination:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   UNRESOLVED GOVERNANCE DEPENDENCY MATRIX              │
├────┬─────────────────────────────┬─────────────────────────────────────┤
│ ID │ Decision / Dependency       │ Action Required Before Enforcement  │
├────┼─────────────────────────────┼─────────────────────────────────────┤
│ 1  │ **Deterministic Rounding**  │ Municipal CFO must sign order on    │
│    │                             │ Banker's vs Half-Up rounding.       │
├────┼─────────────────────────────┼─────────────────────────────────────┤
│ 2  │ **Statutory Fine Ceiling**  │ City Solicitor must advise whether  │
│    │                             │ by-laws impose maximum penalty cap. │
├────┼─────────────────────────────┼─────────────────────────────────────┤
│ 3  │ **Stay of Late Fees**       │ Legal Cell must confirm whether an  │
│    │                             │ appeal legally halts interest.      │
├────┼─────────────────────────────┼─────────────────────────────────────┤
│ 4  │ **Apartment RWA Tariffs**   │ Urban Development Department must   │
│    │                             │ rule on bulk vs flat-wise fines.    │
└────┴─────────────────────────────┴─────────────────────────────────────┘
```

---

## 10. Explicit Go / No-Go Recommendation for Gate 3D.2A

### Formal Recommendation: **GO (STRICTLY SCOPED)**

#### Approved Scope for Gate 3D.2A:
1. **Migration 015 Confined Strictly to Field Compliance:**
   - Provision `households`, `household_occupants`, `compliance_inspections`, `violation_reports`, and `violation_evidence`.
   - **EXCLUDE** all General Ledger modifications (Zero accounts added to `chart_of_accounts`).
   - **EXCLUDE** `penalty_notices` and `fine_appeals` until legal by-law review is completed in Gate 3D.2B.
2. **UTF-8 Compatibility Safeguard:**
   - Deploy Migration 015 using UTF-8 table specifications or connect via the designated operational UTF-8 service cluster.
3. **Zero Impact on Running System:**
   - Existing tables (`properties`, `users`, `collection_stop_logs`, `bills`, `journal_entries`) remain untouched.

---

## 11. Governance Verification & Sign-Off

- Master Design Document: `docs/household-waste-compliance-gate3d-1-design.md`
- Policy Review: `docs/household-waste-compliance-gate3d-1-1-review.md`
- Preflight Report: `docs/household-waste-compliance-gate3d-1-2-implementation-preflight.md`
- Architecture Review: `docs/household-waste-compliance-gate3d-1-3-architecture-review.md`
- Source Code Changes: **ZERO**
- Database Schema Changes: **ZERO**
- Migrations Run: **ZERO**

**STOP CONDITION:** Gate 3D.1.3 is complete. All databases and applications remain untouched and fully operational. Awaiting explicit user approval before proceeding to **Gate 3D.2A**.

