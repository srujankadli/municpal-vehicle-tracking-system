# Gate 3D.3 Backend Workflow Report: Household Waste Segregation Compliance

**Target Milestone:** Gate 3D.3 (Household Waste Compliance Backend Workflow)  
**Execution Environment:** Smart Municipal Waste Management Platform (`D:\project`)  
**Execution Date:** 2026-10-30  
**Status:** FULL IMPLEMENTATION COMPLETED & VERIFIED  
**Automated Compliance Test Coverage:** 83/83 Tests Passing (100% Suite Success)  
**Backend TypeScript Compilation:** Clean (0 Errors)  
**Frontend Vite Build:** Clean (0 Errors)  

---

## 1. Executive Summary

This report documents the completed backend implementation of Gate 3D.3 for the Smart Municipal Waste Management Platform. Gate 3D.3 establishes the business logic, state transitions, API endpoints, and role-based authorization rules for household waste segregation inspections, Option A ("Collect and Report") workflows, safety exceptions, supervisor reviews, citizen visibility, and municipal administrative oversight.

This implementation lays the shared architectural foundation for three upcoming user portals:
1. **Driver Collection Portal:** Recording field inspections, executing Option A collection for ordinary mixed waste, refusing unsafe hazardous waste, and attaching cryptographically verified photographic evidence.
2. **Citizen Compliance Portal:** Providing transparent visibility for residents to inspect their own household segregation history, warnings, and non-sensitive evidence metadata while enforcing strict household ownership boundaries.
3. **Municipal Administration & Supervisor Portal:** Equipping field supervisors to review pending violation reports, prioritize repeat offenders, issue formal warnings, recommend statutory penalties, and inspect tenant-wide compliance metrics.

All work was completed using the existing database schema established in Migration 015 (`015_household_compliance.sql`) within the dedicated UTF-8 database (`waste_operational_utf8`). **Zero schema migrations, zero changes to `.env`, and zero synthetic records in operational or municipal reference databases were introduced.**

---

## 2. Architecture & Data Flow

```
                                  [ Client HTTP Requests ]
                                             │
                                             ▼
                               ┌───────────────────────────┐
                               │  Express API Routing      │
                               │  - requireAuth            │
                               │  - requireVerifiedTenant  │
                               └─────────────┬─────────────┘
                                             │
                   ┌─────────────────────────┴─────────────────────────┐
                   │                                                   │
                   ▼                                                   ▼
     /api/v1/compliance/evidence/*                       /api/v1/compliance/*
┌───────────────────────────────────────┐   ┌──────────────────────────────────────────────┐
│ ComplianceEvidenceService             │   │ ComplianceWorkflowService                    │
│ - LocalFilesystemStorageAdapter       │   │ - Option A: Collect & Report                 │
│ - ImageValidatorService (Sanitization)│   │ - Safety Exceptions: Refuse & Report Hazard  │
│ - Strict Immutability (0o444, SHA256) │   │ - Repeat Offender Detection (30-day window)  │
│ - Role Gate (?original=true: ADMIN)   │   │ - Supervisor Review & Status Transition      │
└──────────────────┬────────────────────┘   └──────────────────────┬───────────────────────┘
                   │                                               │
                   └───────────────────────┬───────────────────────┘
                                           │
                                           ▼
                       ┌───────────────────────────────────────┐
                       │ withComplianceTransaction             │
                       │ - set_config('app.current_tenant_id') │
                       │ - set_config('app.current_user_id')   │
                       │ - set_config('app.current_user_role') │
                       └───────────────────┬───────────────────┘
                                           │
                                           ▼
                       ┌───────────────────────────────────────┐
                       │ PostgreSQL: waste_operational_utf8    │
                       │ - households                          │
                       │ - household_occupants                 │
                       │ - compliance_inspections              │
                       │ - violation_reports                   │
                       │ - violation_evidence                  │
                       │ (Strict RLS & Unicode Support)        │
                       └───────────────────────────────────────┘
```

### 2.1 Multi-Database Separation
- **`waste_management_dev` (WIN1252):** Primary operational ERP database hosting properties, billing, accounting, stops, shifts, and driver workforce records. Untouched.
- **`waste_management_utf8` (UTF-8):** Read-only municipal reference database holding 63 statutory Bengaluru Central ward boundaries. Untouched.
- **`waste_operational_utf8` (UTF-8):** Dedicated operational compliance database storing household identity, occupants, inspections, violation reports, and evidence records with native Kannada script support.

### 2.2 Transactional & Role Boundaries
All compliance database interactions utilize [`withComplianceTransaction`](file:///D:/project/src/db/pool.ts#L235), which wraps operations in an atomic PostgreSQL transaction and applies `app.current_tenant_id`, `app.current_user_id`, and `app.current_user_role` as transaction-local configuration parameters (`true`). This ensures that connection pool reuse never leaks tenant or user state and that Row-Level Security (RLS) policies are deterministically enforced.

---

## 3. Inspection Workflow & State Transitions

### 3.1 Option A — Collect and Report
Under the approved municipal policy for ordinary households:
1. Drivers inspect waste segregation during scheduled collection.
2. If waste is improperly segregated (`MIXED_WASTE`), **the driver still collects the ordinary waste** (`wasteCollected: true`).
3. The driver records the observed violation category and mandatory explanation in `driverNotes`.
4. The system automatically creates a linked `violation_reports` record with `workflow_status: 'PENDING_REVIEW'`.
5. The driver attaches photo proof via the existing multipart evidence endpoint.
6. The event is immediately visible to the verified household occupant in the Citizen Portal and queued for supervisor review.

### 3.2 Safety Exceptions — Refuse Unsafe Waste
For hazardous, toxic, or dangerous materials:
1. Drivers are strictly **not required to handle or collect unsafe waste** (`wasteCollected: false`).
2. The driver records `inspectionOutcome: 'UNSAFE_HAZARDOUS'`.
3. The driver must specify a controlled `safetyHazardCategory` (`BIO_MEDICAL`, `CHEMICAL`, `SHARP`, `TOXIC`, `CORPSES`) and detailed safety notes.
4. The system assigns `severityLevel: 'CRITICAL'` and generates an urgent supervisor review record.
5. Material is left in place pending arrival of a specialized hazardous waste disposal team according to municipal SOPs.

### 3.3 State Machine for Violation Reports

```
[ Driver Field Inspection ]
             │
             ├── COMPLIANT ─────────────► (Inspection finalized; No violation created)
             │
             ├── INACCESSIBLE ──────────► (Stop logged as inaccessible; Non-punitive)
             │
             └── MIXED_WASTE / UNSAFE ──► [ PENDING_REVIEW ]
                                                 │
                                                 ▼
                                     [ Supervisor Review Action ]
                                                 │
                     ┌───────────────────────────┼───────────────────────────┐
                     │                           │                           │
                     ▼                           ▼                           ▼
            [ WARNING_ISSUED ]         [ PENALTY_RECOMMENDED ]          [ DISMISSED ]
            (First-time / minor;       (Repeat / severe;                (Erroneous report;
             Citizen notified)          Referred for fine notice)        No action taken)
```

### 3.4 Server-Side Timestamps & Asia/Kolkata Timezone
All inspections record server-side timestamps using [`getAsiaKolkataTimestamp`](file:///D:/project/src/services/compliance-workflow.service.ts#L30). Timestamps are stored in PostgreSQL as UTC `TIMESTAMPTZ` and formatted into local Indian Standard Time strings (`YYYY-MM-DDTHH:mm:ss+05:30`) across all API responses.

### 3.5 Automated Repeat Violation Detection
When recording a violation, the system queries prior violations for that household within the past 30 days:
```sql
SELECT count(*) AS prior_count
FROM violation_reports
WHERE tenant_id = $1
  AND household_id = $2
  AND created_at >= (CURRENT_TIMESTAMP - INTERVAL '30 days');
```
If `prior_count > 0`:
- `isRepeatViolation` is set to `true`.
- `priorViolationsLast30Days` reflects the count of prior offenses.
- Severity is automatically escalated (e.g. from `MEDIUM` to `HIGH`).
- The violation is highlighted in the Supervisor review queue.

---

## 4. Controlled Provisional Violation Categories

In compliance with prompt instructions not to invent legally enforceable categories or statutory penalty amounts, categories are maintained as a controlled operational catalog labeled as provisional pending formal municipal confirmation.

| Category Code | Display Name (English) | Display Name (Kannada) | Default Severity | Status |
| :--- | :--- | :--- | :---: | :--- |
| `MIXED_DRY_WET` | Mixed Dry & Wet Waste | ಮಿಶ್ರ ಒಣ ಮತ್ತು ಹಸಿ ತ್ಯಾಜ್ಯ | `MEDIUM` | `PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION` |
| `SANITARY_WASTE_UNWRAPPED` | Unwrapped Sanitary Waste | ಪ್ರತ್ಯೇಕವಾಗಿ ಸುತ್ತಿಡದ ನೈರ್ಮಲ್ಯ ತ್ಯಾಜ್ಯ | `HIGH` | `PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION` |
| `CONSTRUCTION_DEMOLITION` | Construction & Demolition Debris | ಕಟ್ಟಡ ಭಗ್ನಾವಶೇಷಗಳು | `HIGH` | `PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION` |
| `UNSORTED_ORGANIC_PLASTIC` | Plastic Bagged Organic Waste | ಪ್ಲಾಸ್ಟಿಕ್ ಚೀಲಗಳಲ್ಲಿ ತುಂಬಿದ ಹಸಿ ಕಸ | `MEDIUM` | `PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION` |
| `HAZARDOUS_DOMESTIC_MIXED` | Mixed Domestic Hazardous Waste | ಅಪಾಯಕಾರಿ ಗೃಹ ತ್ಯಾಜ್ಯ | `CRITICAL` | `PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION` |
| `OTHER_SEGREGATION_FAILURE` | Other Segregation Failure | ಇತರೆ ತ್ಯಾಜ್ಯ ವಿಂಗಡಣಾ ವೈಫಲ್ಯ | `LOW` | `PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION` |

All categories return `statutoryPenaltyApproved: false`.

---

## 5. API Endpoints & Role Authorization Matrix

All endpoints are mounted under `/api/v1/compliance` and require valid JWT authentication (`requireAuth`) and verified tenant membership (`requireVerifiedTenant`).

| Endpoint | Method | Allowed Roles | Description | Privacy & Security Controls |
| :--- | :---: | :--- | :--- | :--- |
| `/categories` | `GET` | All authenticated roles | Returns controlled provisional violation categories. | Read-only operational metadata. |
| `/driver/inspections` | `POST` | `COLLECTION_STAFF`, `FIELD_SUPERVISOR`, `MUNICIPAL_ADMIN` | Records household inspection (Option A or Safety Exception). | Validates household exists and is active; enforces driver notes on violations. |
| `/driver/inspections` | `GET` | `COLLECTION_STAFF`, `FIELD_SUPERVISOR`, `MUNICIPAL_ADMIN` | Lists inspections recorded by the calling driver. | Driver can only view their own recorded inspections. |
| `/citizen/households` | `GET` | `CITIZEN` | Lists verified households where the citizen is registered as an occupant. | Scoped strictly via `household_occupants.citizen_user_id`. |
| `/citizen/inspections` | `GET` | `CITIZEN` | Lists compliance inspections for the citizen's households. | Filters strictly by households verified to the citizen. |
| `/citizen/violations` | `GET` | `CITIZEN` | Lists violation reports for citizen's households. | Excludes driver GPS, accuracy, and storage URIs. |
| `/citizen/violations/:id` | `GET` | `CITIZEN` | Retrieves details and sanitized evidence for a specific violation. | Returns HTTP 404 if violation does not belong to citizen's household. |
| `/supervisor/violations` | `GET` | `FIELD_SUPERVISOR`, `MUNICIPAL_ADMIN`, `SUPER_ADMIN` | Lists violation reports in tenant scope with repeat indicators. | Filters by `workflowStatus`, `householdId`, `isRepeatOnly`. |
| `/supervisor/violations/:id/review` | `POST` | `FIELD_SUPERVISOR`, `MUNICIPAL_ADMIN`, `SUPER_ADMIN` | Records supervisor review decision and updates workflow status. | Mandates supervisor notes; validates decision enum; logs audit event. |
| `/admin/overview` | `GET` | `MUNICIPAL_ADMIN`, `SUPER_ADMIN` | Aggregated tenant compliance KPIs and metrics. | Computes rates, category breakdowns, and repeat offenders. |
| `/inspections/:id` | `GET` | All authorized roles (scoped) | Retrieves full inspection and household details. | Citizens restricted to their households; drivers to their records. |

### Privacy Protection for Citizens and Drivers
- When citizens or drivers inspect violation records, evidence is summarized as `{ id, mimeType, fileSizeBytes, capturedAt }`.
- Camera GPS latitude, longitude, positioning accuracy, and internal filesystem URIs (`local://...`) are **strictly withheld**.
- Downloading image binaries via `/api/v1/compliance/evidence/:id` serves the sanitized image derivative with all EXIF/GPS chunks removed.

---

## 6. Fine & Payment Restrictions (Negative Scope Adherence)

As instructed by Gate 3D.3 authorization terms:
- **No Fine Issuance:** Drivers cannot assess, calculate, or demand penalty payments.
- **No Doorstep Cash Collection:** Drivers cannot accept cash on-site for segregation violations.
- **No Penalty Notices or Invoices:** No automated billing lines, ledger postings, or tax invoices were created.
- **No 1% Escalation Logic:** The proposed simple 1% daily overdue fine rule remains documented as a business proposal pending formal municipal, legal, and financial council approval.

---

## 7. Database Use & Schema Validation

Migration `015_household_compliance.sql` in `waste_operational_utf8` was evaluated and found to **fully satisfy all workflow requirements** without requiring schema alterations:
1. `households` & `household_occupants`: Provides verified multi-resident mappings with occupancy roles.
2. `compliance_inspections`: Provides server-timestamped records with `inspection_outcome` and `safety_hazard_category`.
3. `violation_reports`: Provides `violation_category`, `severity_level`, `driver_notes`, `workflow_status`, `supervisor_decision`, and reviewer metadata.
4. `violation_evidence`: Provides cryptographically hashed, immutable evidence attachment links.
5. **Database Immutability:** `waste_app_user` has only `SELECT` and `INSERT` grants on `compliance_inspections`. Finalized inspections cannot be modified via SQL `UPDATE` (PostgreSQL permission check rejects any attempt with error `42501`).

---

## 8. Automated Test Matrix & Build Results

### 8.1 Automated Test Execution Summary

| Test Suite | Tests | Result | Focus Area |
| :--- | :---: | :---: | :--- |
| [`tests/compliance-workflow.test.ts`](file:///D:/project/tests/compliance-workflow.test.ts) | 23 | **23 Passed (100%)** | Gate 3D.3 Inspection creation, Option A, Safety exceptions, Citizen ownership, Supervisor review, Immutability, Kannada text |
| [`tests/compliance-evidence-final-acceptance.test.ts`](file:///D:/project/tests/compliance-evidence-final-acceptance.test.ts) | 19 | **19 Passed (100%)** | Gate 3D.2B.2 Immutability, hostile inputs, decompression bombs, streaming limits |
| [`tests/compliance-evidence-hardening.test.ts`](file:///D:/project/tests/compliance-evidence-hardening.test.ts) | 16 | **16 Passed (100%)** | Gate 3D.2B.1 Security hardening, polyglot rejection, part headers |
| [`tests/compliance-evidence-storage.test.ts`](file:///D:/project/tests/compliance-evidence-storage.test.ts) | 25 | **25 Passed (100%)** | Gate 3D.2B Foundational evidence storage, quarantine, and hash verification |
| **Total Automated Compliance Coverage** | **83** | **83 Passed (100%)** | **Zero Regressions Across All Compliance Suites** |

### 8.2 Application Build Verification

- **Backend TypeScript Compilation (`npm run build`):**
  ```powershell
  > project@1.0.0 build
  > tsc
  # Exit Code: 0 (Clean, 0 errors)
  ```
- **Frontend Vite Client Build (`npm --prefix frontend run build`):**
  ```powershell
  > frontend@0.0.0 build
  > tsc -b && vite build
  # Exit Code: 0 (Clean, 47 modules transformed, dist/ built successfully)
  ```

---

## 9. Unresolved Municipal Policy Decisions

The following items are technical prerequisites for subsequent gates and require municipal council determination:
1. **Statutory Fine Schedules:** Legal validation of violation penalties under the BBMP Solid Waste Management Bye-Laws (2020) and formal approval of the simple 1% daily overdue fine calculation formula.
2. **Appellate Authority Structure:** Designating the municipal appellate officer role, appeal submission timeframes (e.g. 15 or 30 days from notice), and evidentiary standard for dismissing violations.
3. **Hazardous Waste SOP:** Formalizing the standard operating procedure for bio-medical and toxic waste disposal, including specialized contractor dispatch and custody transfer documentation.
4. **Doorstep Warning Slips:** Determining whether drivers should leave physical printed warning slips or if digital portal notifications and SMS OTP alerts fulfill legal notice requirements.

---

## 10. Exact Files Created or Modified

### Created Files
- [`src/types/compliance.types.ts`](file:///D:/project/src/types/compliance.types.ts): Data models, provisional categories catalog, and DTO interfaces.
- [`src/services/compliance-workflow.service.ts`](file:///D:/project/src/services/compliance-workflow.service.ts): Core compliance workflow logic, Option A enforcement, safety exception handling, repeat violation calculation, and supervisor review.
- [`src/api/v1/compliance-workflow.routes.ts`](file:///D:/project/src/api/v1/compliance-workflow.routes.ts): Role-guarded Express route handlers for drivers, citizens, supervisors, and municipal administrators.
- [`tests/compliance-workflow.test.ts`](file:///D:/project/tests/compliance-workflow.test.ts): 23 automated end-to-end integration tests.
- [`docs/household-waste-compliance-gate3d-3-backend-workflow-report.md`](file:///D:/project/docs/household-waste-compliance-gate3d-3-backend-workflow-report.md): This comprehensive report.

### Modified Files
- [`src/app.ts`](file:///D:/project/src/app.ts): Mounted `complianceWorkflowRoutes` under `/api/v1/compliance`.
- [`tests/helpers/postgres-test-server.ts`](file:///D:/project/tests/helpers/postgres-test-server.ts): Enhanced disposable test cluster sequence to provision parallel UTF-8 database (`waste_operational_utf8`) using `template0` to faithfully mirror production multi-database architecture and support Kannada characters during automated testing.

---

## 11. Conclusion & Stop Condition

Gate 3D.3 is **COMPLETE**. All backend workflows, Option A mechanics, safety exception handlers, citizen ownership boundaries, supervisor review queues, and admin metrics are fully functional and covered by 83 automated tests.

No portal UI has been implemented. Work has stopped pending review and explicit authorization.

