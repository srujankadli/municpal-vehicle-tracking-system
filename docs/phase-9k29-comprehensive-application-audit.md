# Phase 9K.29: Comprehensive Application Audit and Production-Readiness Gap Assessment

**Audit Execution Date:** 2026-10-22  
**Target Environment:** Local Embedded Development & Staging Preparation (`D:\project`)  
**Audit Scope:** Codebase, Database Schema, API Contracts, UI Action Traceability, Security & Financial Integrity  
**Final Verdict:** **AUDIT COMPLETE — REMEDIATION PLAN READY**

---

## 1. Executive Summary

This audit assesses the Smart Municipal Solid Waste Management Platform in `D:\project` for production readiness prior to real database, payment gateway, and municipal authority integration. The evaluation was conducted entirely against the active codebase and local runtime environment without Git operations, paid cloud provisioning, data deletion, or synthetic data fabrication.

### Key Audit Conclusions:
1. **Core Architecture & Invariants are Robust:**
   - Multi-tenant isolation is strictly enforced at both the API routing layer (via `requireVerifiedTenant` middleware) and PostgreSQL database layer (Row-Level Security on unprivileged role `waste_app_user`).
   - The double-entry general ledger enforces strict mathematical equality (`Debits == Credits`), single-tenant account integrity, immutability of posted entries, and compensating reversal workflows.
   - Statutory safety flags (`accountingPolicyConfirmed = false`, `taxPolicyConfirmed = false`, `doorstepCashEnabled = false`, `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`) correctly prevent accidental live monetary exposure or unapproved tax liability calculation.
2. **Key Production-Readiness Gaps Identified:**
   - **Frontend API Client Decoupling:** Certain screens (`DriverPortal.tsx` and `AdminOverview.tsx`) invoke raw browser `fetch()` rather than centralized `apiClient`, bypassing `API_BASE_URL` routing and centralized error/auth handling.
   - **Unconfirmed Statutory Policies:** Six municipal governance policies (GST taxability, CFO accrual timing, data retention periods, property identifier resolution, complaint photo redaction, and ERP export) remain unconfirmed by municipal councils.
   - **External Adapters Simulated:** Real payment gateway credentials (Razorpay/PayU), SMS/OTP delivery services (CDAC/Gupshup), and AIS-140 GPS hardware ingestion listeners are currently backed by verified local mock adapters.
   - **Single-Process Rate Limiter Default:** The platform runs with an in-memory sliding window rate limiter by default; multi-instance cloud deployments require activating the verified Redis backend (`RATE_LIMIT_STORE=redis`).

---

## 2. Inspected Code and Documentation Inventory

### 2.1 Documentation Artifacts Inspected
- `docs/local-launch-runbook.md`: Local launch procedures, ports, and default credentials.
- `docs/phase-9k26-local-launch-readiness-report.md`: Local launch verification report.
- `docs/phase-9k27-driver-workforce-fix-report.md`: Root cause analysis and resolution of driver directory 404.
- `docs/phase-9k24a-collection-schedule-foundation-report.md`: Schedule foundation schema and RLS report.
- `docs/phase-9k24b-collection-schedule-frontend-report.md`: Schedule UI and timetable implementation report.
- `docs/phase-9k24c-driver-stop-logging-report.md`: Driver stop outcome logging and supervisor review report.
- `docs/phase-9k23a-complaint-database-security-report.md`: Grievance schema, constraints, and RLS report.
- `docs/phase-9k23b-complaint-api-report.md`: Grievance triage API report.
- `docs/phase-9k23c-complaint-frontend-report.md`: Grievance portal UI report.
- `docs/phase-9k25-payment-sandbox-integration-report.md`: Payment sandbox simulator report.
- `docs/phase-9k28-billing-period-property-management-report.md`: Current billing period and property deactivation report.
- `docs/phase-3-data-dictionary.md`: Database tables, columns, and constraints.
- `docs/phase-2-api-contracts.md`: Baseline API specifications.

### 2.2 Frontend Screens & Route Inventory
| Screen File | Route / Navigation Tab | Target Roles | Primary Backend Endpoints |
|---|---|---|---|
| `DiscoveryScreen.tsx` | `discovery` | Public (Unauthenticated) | `GET /api/v1/municipalities` |
| `LoginScreen.tsx` | `login` | Public (Unauthenticated) | `POST /api/v1/auth/login` |
| `CitizenDashboard.tsx` | `citizen-dashboard` | `CITIZEN` | `GET /api/v1/properties`, `GET /api/v1/payments/bills`, `GET /api/v1/citizen/tracking` |
| `CitizenProperties.tsx` | `citizen-properties` | `CITIZEN` | `GET /api/v1/properties`, `POST /api/v1/properties`, `PATCH /api/v1/properties/:id/status`, `GET /api/v1/properties/:id` |
| `CitizenBills.tsx` | `citizen-bills` | `CITIZEN` | `GET /api/v1/payments/bills`, `POST /api/v1/payments/create-order`, `POST /api/v1/payments/sandbox/simulate-outcome` |
| `PaymentHistory.tsx` | `citizen-history` | `CITIZEN` | `GET /api/v1/payments/history`, `GET /api/v1/payments/:id` |
| `CitizenTracking.tsx` | `citizen-tracking` | `CITIZEN` | `GET /api/v1/citizen/tracking` |
| `CitizenTimetable.tsx` | `citizen-timetable` | `CITIZEN` | `GET /api/v1/schedules/timetable`, `GET /api/v1/properties` |
| `CitizenComplaints.tsx` | `citizen-complaints` | `CITIZEN` | `GET /api/v1/complaints/my`, `POST /api/v1/complaints`, `GET /api/v1/tenants/localities` |
| `DriverPortal.tsx` | `driver-portal` | `COLLECTION_STAFF`, `DRIVER` | `GET /api/v1/driver/me/profile`, `GET /api/v1/driver-stops`, `POST /api/v1/driver-stops`, `GET /api/v1/driver/assignments`, `GET /api/v1/driver/receiving-accounts` |
| `AdminOverview.tsx` | `admin-overview` | `MUNICIPAL_ADMIN`, `SUPER_ADMIN` | `GET /api/v1/properties`, `GET /api/v1/tenants/wards`, `GET /api/v1/tenants/localities`, `GET /api/v1/accounting/accounts`, `GET /health` |
| `AdminProperties.tsx` | `admin-properties` | `MUNICIPAL_ADMIN`, `SUPER_ADMIN` | `GET /api/v1/properties`, `GET /api/v1/properties/rates` |
| `AdminAccounting.tsx` | `admin-accounting` | `MUNICIPAL_ADMIN`, `ACCOUNTANT`, `SUPER_ADMIN` | `GET /api/v1/accounting/accounts`, `GET /api/v1/accounting/trial-balance`, `GET /api/v1/accounting/reconciliation`, `GET /api/v1/billing/monthly-summary`, `POST /api/v1/accounting/journals` |
| `AdminMasterData.tsx` | `admin-master` | `MUNICIPAL_ADMIN`, `SUPER_ADMIN` | `GET /api/v1/tenants/wards`, `GET /api/v1/tenants/localities` |
| `AdminTracking.tsx` | `admin-tracking` | `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPER_ADMIN` | `GET /api/v1/authority/tracking`, `GET /api/v1/tenants/wards` |
| `AdminComplaints.tsx` | `admin-complaints` | `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPER_ADMIN` | `GET /api/v1/complaints`, `PATCH /api/v1/complaints/:id/assign`, `PATCH /api/v1/complaints/:id/status` |
| `AdminSchedules.tsx` | `admin-schedules` | `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPER_ADMIN` | `GET /api/v1/schedules`, `POST /api/v1/schedules`, `PATCH /api/v1/schedules/:id`, `DELETE /api/v1/schedules/:id` |
| `AdminStopReviews.tsx` | `admin-stop-reviews` | `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPER_ADMIN` | `GET /api/v1/driver-stops/supervisor/review`, `PATCH /api/v1/driver-stops/supervisor/review/:id` |
| `AdminDrivers.tsx` | `admin-drivers` | `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPER_ADMIN` | `GET /api/v1/drivers`, `GET /api/v1/drivers/:id`, `POST /api/v1/drivers/:id/shifts` |
| `AdminDriverDetail.tsx` | (Sub-view in `admin-drivers`) | `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPER_ADMIN` | `GET /api/v1/drivers/:id`, `POST /api/v1/drivers/:id/shifts` |

### 2.3 Backend API Router & Service Inventory
- `src/api/v1/auth.routes.ts` -> `AuthService`: Authentication, JWT issuance, `/me` profile.
- `src/api/v1/discovery.routes.ts`: Public tenant discovery (`/api/v1/municipalities`).
- `src/api/v1/tenant.routes.ts` -> `TenantService`: Ward and locality listings.
- `src/api/v1/property.routes.ts` -> `PropertyService`: Property registration, status toggle, tariff rates.
- `src/api/v1/accounting.routes.ts` -> `AccountingService`, `ReconciliationService`: Double-entry journals, trial balance, reconciliation.
- `src/api/v1/telemetry.routes.ts` -> `TrackingService`: Ingests GPS device telemetry (`POST /api/v1/telemetry/ingest`).
- `src/api/v1/citizen-tracking.routes.ts` -> `TrackingService`: Filtered neighborhood tracking for citizens.
- `src/api/v1/authority-tracking.routes.ts` -> `TrackingService`: Fleet-wide monitoring for municipal supervisors.
- `src/api/v1/payment.routes.ts` -> `PaymentService`: Order creation, sandbox simulation, transaction history.
- `src/api/v1/webhook.routes.ts` -> `PaymentService`: HMAC webhook receiver for gateway capture.
- `src/api/v1/billing.routes.ts` -> `BillingService`: Monthly bill generation, cycle aggregation, receipts.
- `src/api/v1/driver-portal.routes.ts` -> `DriverWorkforceService`, `CashPaymentService`: Driver profile and collections.
- `src/api/v1/complaint.routes.ts` -> `ComplaintService`: Citizen grievance submission, staff triage, lifecycle state machine.
- `src/api/v1/schedule.routes.ts` -> `ScheduleService`: Weekly collection timetables and staff schedule management.
- `src/api/v1/stop-logging.routes.ts` -> `StopLoggingService`: Driver collection stop recording and supervisor review queue.
- `src/api/v1/driver-workforce.routes.ts` -> `DriverWorkforceService`: Municipal driver directory, profiles, and shift assignment.

### 2.4 Database Entity Schema & Migrations
- `001_initial_schema.sql`: Core tables (`tenants`, `wards`, `localities`, `users`, `tenant_users`, `properties`, `assessment_rates`).
- `002_accounting_ledger.sql`: Chart of accounts (`chart_of_accounts`, `journal_entries`, `journal_entry_lines`).
- `003_triggers_and_views.sql`: Immutability triggers, balances, audit logging.
- `004_roles_and_rls.sql`: Roles (`waste_app_user`, `waste_migration_user`, `waste_dba_admin`) and RLS policies.
- `005_vehicle_tracking.sql`: Fleet tracking (`vehicles`, `tracking_devices`, `vehicle_telemetry_logs`, `vehicle_shifts`).
- `006_payments.sql`: Billing and transactions (`bills`, `payment_transactions`, `financial_audit_logs`).
- `007_public_discovery.sql`: Public discovery views.
- `008_ledger_hardening_and_monthly_billing.sql`: Monthly billing periods, clearing account `1030`, payment receipts.
- `009_direct_driver_payments.sql`: Driver accounts (`driver_receiving_accounts`) and cash logs (`doorstep_cash_collections`).
- `010_complaint_redressal.sql`: Citizen grievances (`complaints`, `complaint_audit_logs`, ticket number generator).
- `011_waste_collection_schedules.sql`: Weekly collection timetables (`collection_schedules`, overlap validation triggers).
- `012_driver_stop_logging.sql`: Driver stop logs (`collection_stop_logs`, exception codes, supervisor reviews).

---

## 3. Module-by-Module Verification Matrix

| Module | Inspection Status | Evidence / Verification Test | Known Limitations & Gaps |
|---|---|---|---|
| **Authentication & Sessions** | **Verified Working** | `tests/auth.test.ts` (5/5 passed), `tests/security-audit.test.ts` | Passwords hashed with bcrypt; JWT expiry enforced; role claims verified against database memberships. |
| **Admin Overview & Master Data** | **Partially Verified** | `tests/phase-9k26-live-verification.ts` | Summary counts accurately count DB records. **Gap:** `AdminOverview.tsx` line 30 uses un-prefixed `fetch('/health')`. |
| **Driver Directory & Detail** | **Verified Working** | `tests/driver-workforce-api.test.ts` (19/19), `tests/driver-workforce-ui.test.ts` (13/13) | 404 defect resolved; real driver Ramesh Kumar loads; empty state verified on `oceanfront-np`; contact masking active; zero-denominator completion rate handled safely. |
| **Driver Portal & Shifts** | **Partially Verified** | `tests/live-e2e-verification.ts`, `tests/phase-9k26-live-verification.ts` | Drivers access their own stops, profile, and receiving accounts. **Gap:** `DriverPortal.tsx` uses raw browser `fetch()` for assignments and receiving accounts. |
| **Fleet Tracking & Telemetry** | **Verified Working** | `tests/vehicle-tracking.test.ts` (34/34 passed) | Ingestion rejects replayed timestamps (409) and oversized payloads (>2KB, 413); citizens restricted to registered localities; authorities view full fleet. |
| **Collection Schedules** | **Verified Working** | `tests/schedule-api.test.ts` (17/17), `tests/schedule-database-rls.test.ts` (6/6), `tests/schedule-ui.test.ts` (15/15) | Overlap prevention trigger rejects conflicting time windows for same waste stream; citizen timetable respects effective dates. |
| **Stop Logging & Review** | **Verified Working** | `tests/stop-logging-api.test.ts` (16/16), `tests/stop-logging-database-rls.test.ts` (7/7), `tests/stop-logging-ui.test.ts` (21/21) | Unique constraint enforces 1 log per property/stream/date; supervisor overrides audit-logged; RLS strictly prohibits driver mutation of recorded stops. |
| **Grievance Redressal** | **Verified Working** | `tests/complaint-api.test.ts` (16/16), `tests/complaint-database-rls.test.ts` (8/8), `tests/complaint-ui.test.ts` (16/16) | Finite state machine enforces valid transitions; SLA deadline calculated; ticket numbers formatted (`CMP-YYYY-XXXXX`); citizens isolated. |
| **Property Management** | **Verified Working** | `tests/billing-period-property-management.test.ts` (22/22 passed) | Citizen can register premises, view billing history, and deactivate/reactivate with mandatory audit reason; cross-tenant access blocked. |
| **Billing & Payments** | **Verified Working** | `tests/billing-period-property-management.test.ts`, `tests/payment-sandbox.test.ts` (12/12 passed) | Period filtering supports specific month or `ALL`; order creation enforces idempotency; double-entry ledger entries created atomically on payment capture. |
| **Accounting & General Ledger** | **Verified Working** | `tests/accounting-service.test.ts` (7/7), `tests/database-rls.test.ts` (2/2) | Double-entry invariant enforced; clearing account `1030` reconciled; posted journals immutable (database triggers reject UPDATE/DELETE). |
| **Database Migrations & Roles** | **Verified Working** | `tests/bootstrap-remediation.test.ts`, `tests/database-rls.test.ts` | 12 sequential migrations apply cleanly; tripartite role separation (`waste_app_user`, `waste_migration_user`, `waste_dba_admin`) verified. |
| **Rate Limiting & Protection** | **Verified Working** | `tests/rate-limiter.test.ts` (27/27 passed) | Account HMAC prevents brute-force; sliding window prevents boundary bursts; storage fail-closed defaults enforced. |
| **Doorstep Cash Collection** | **Verified Working (Deactivated)** | `tests/frontend-ui.test.ts`, `tests/security-audit.test.ts` | Invariant `doorstepCashEnabled = false` returns HTTP 403 `FEATURE_DISABLED` by default, protecting municipal field staff. |
| **External Integrations** | **Blocked / Simulated** | Environment inspection | Real payment gateway (Razorpay/PayU), SMS/OTP delivery, and live hardware GPS streaming remain simulated pending vendor onboarding. |

---

## 4. UI Actions vs. Backend Integration Findings

Tracing every visible action across the frontend screens revealed the following specifics:

1. **Raw `fetch()` Calls Bypassing `apiClient`:**
   - **Location:** `frontend/src/screens/driver/DriverPortal.tsx` (lines 91, 115, 139, 216, 261, 303) and `frontend/src/screens/admin/AdminOverview.tsx` (line 30).
   - **Issue:** Uses relative URL `fetch('/api/v1/driver/...')` directly instead of `apiClient.request(...)`.
   - **Consequence:** If `VITE_API_BASE_URL` is set to an external domain (e.g. `https://api.municipal.gov.in`), these requests will target the frontend origin instead of the API gateway. Additionally, centralized 401 unauthorized handling and error normalization are bypassed.
2. **Summary Figures Truthfulness:**
   - All summary cards on `AdminDrivers.tsx`, `AdminTracking.tsx`, `AdminOverview.tsx`, `CitizenDashboard.tsx`, and `AdminAccounting.tsx` calculate counts from actual returned arrays or dedicated database summary endpoints.
   - Initial loading state displays `—` rather than `0` to prevent misleading zero-state perception during latency or error.
3. **Form Input Retention on Recoverable Errors:**
   - Property registration (`CitizenProperties.tsx`), grievance filing (`CitizenComplaints.tsx`), schedule creation (`AdminSchedules.tsx`), and journal drafting (`AdminAccounting.tsx`) preserve input state if the server returns a 400 or 409 conflict, allowing users to correct inputs without retyping.
4. **Tenant Context Switching Synchronization:**
   - Tenant changes in the application navigation header trigger an active subscription event across all screens, resetting active filters and clearing current selection state to prevent cross-tenant visual bleeding.

---

## 5. Database and Real-API Readiness Assessment

### 5.1 Migrations and Schema Cleanliness
- All 12 forward migrations (`001_initial_schema.sql` through `012_driver_stop_logging.sql`) are idempotent and apply sequentially without warnings.
- Migrations use an advisory lock (`MIGRATION_ADVISORY_LOCK_ID = 987654321`) to prevent concurrent migration runner collisions in multi-pod deployments.
- Upward schema migration does not truncate or drop active tenant data.

### 5.2 Row-Level Security (RLS) & Role Separation
- The application executes queries under `waste_app_user` with `app.current_tenant_id` session parameter.
- Tables (`properties`, `bills`, `payment_transactions`, `journal_entries`, `complaints`, `collection_schedules`, `collection_stop_logs`, `vehicle_telemetry_logs`) have RLS enabled with `FORCE ROW LEVEL SECURITY`.
- Cross-tenant queries return zero rows or throw trigger errors.

### 5.3 Database Portability
- Connections use standard `pg` Pool configurations parameterized by `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_APP_USER`, and `DB_APP_PASSWORD`.
- No machine-specific absolute file paths are hardcoded in the application database layer.
- Development embedded PostgreSQL 18 operates in `.tmp_dev_pg_5432` without interfering with external database instances.

---

## 6. Security, Privacy, and Financial-Integrity Audit

### 6.1 Vulnerability & Risk Classification

| Issue ID | Category | Severity | Description & Evidence | Status |
|---|---|---|---|---|
| **SEC-01** | Privacy / PII | **Low** (Remediated) | Driver phone numbers and emails on the admin workforce directory are masked (`maskMobile`, `maskEmail`) to prevent PII harvesting. | Verified Protected |
| **SEC-02** | Financial Integrity | **High** (Guarded) | Cash collection disabled by default (`doorstepCashEnabled = false`). Verified double-entry ledger rejects one-sided journal postings. | Verified Invariant |
| **SEC-03** | Injection Defense | **Critical** (Guarded) | All SQL queries in services use parameterized `$1, $2` placeholders; no string concatenation is used in query text. | Verified Immune |
| **SEC-04** | Distributed Rate Limiting | **Medium** (Config) | Local launch defaults to `RATE_LIMIT_STORE='memory'`. For horizontal scaling across multiple instances, `RATE_LIMIT_STORE='redis'` must be configured. | Documented Requirement |
| **SEC-05** | Production Secrets | **High** (Guarded) | `validateProductionConfig()` halts startup in `production` mode if default dev secrets (`dev_insecure_jwt_secret...`) are detected. | Verified Fail-Closed |

### 6.2 Financial Integrity Safeguards
- **Double-Entry Balance:** Immutability trigger `fn_prevent_posted_journal_mutation` guarantees that once a journal entry is `POSTED`, its lines and header cannot be altered or deleted.
- **Compensating Reversals:** Adjustments require creating a linked compensating reversal entry (`POST /api/v1/accounting/journals/:id/reverse`).
- **Clearing Account Reconciliations:** Digital collections clear through Chart of Accounts code `1030` (`Payment Gateway Clearing Account`) and reconcile against simulated gateway events.

---

## 7. Exact Verification Commands and Outcomes

The following automated and runtime checks were executed during this audit:

| Check / Test Command | Exit Code | Duration | Outcome | Observations |
|---|---|---|---|---|
| `npx tsx tests/phase-9k26-live-verification.ts` | 0 | 2.1s | **24/24 Passed** | Verified live running server endpoints (port 3000) and frontend delivery (port 5173). |
| `npx tsx --test tests/driver-workforce-api.test.ts` | 0 | 12.7s | **19/19 Passed** | Verified driver workforce directory, shift assignments, and tenant isolation. |
| `npx tsx --test tests/driver-workforce-ui.test.ts` | 0 | 0.25s | **13/13 Passed** | Verified contact masking, parameter serialization, and zero-denominator metrics. |
| `npx tsx --test tests/vehicle-tracking.test.ts` | 0 | 14.0s | **34/34 Passed** | Verified GPS telemetry ingestion, replay protection, and authority tracking. |
| `npx tsx --test tests/billing-period-property-management.test.ts` | 0 | 13.9s | **22/22 Passed** | Verified property lifecycle, billing periods, and audit trail. |
| `npx tsx --test tests/frontend-ui.test.ts` | 0 | 0.23s | **19/19 Passed** | Verified UI formatters, role-restricted guards, and payment invariants. |
| `npx tsx --test tests/complaint-api.test.ts tests/complaint-database-rls.test.ts tests/complaint-ui.test.ts` | 0 | 11.2s | **40/40 Passed** | Verified grievance schema, SLA computation, and staff triage lifecycle. |
| `npx tsx --test tests/schedule-api.test.ts` | 0 | 12.1s | **17/17 Passed** | Verified collection schedules API and citizen timetables. |
| `npx tsx --test tests/schedule-database-rls.test.ts` | 0 | 13.1s | **6/6 Passed** | Verified schedule overlap prevention trigger and RLS policies. |
| `npx tsx --test tests/schedule-ui.test.ts` | 0 | 0.03s | **15/15 Passed** | Verified schedule form validations and day filtering. |
| `npx tsx --test tests/stop-logging-ui.test.ts` | 0 | 0.14s | **21/21 Passed** | Verified driver stop form validation and exception reason handling. |
| `npx tsx --test tests/stop-logging-api.test.ts` | 0 | 13.5s | **16/16 Passed** | Verified driver stop outcome recording and supervisor review queue. |
| `npx tsx --test tests/stop-logging-database-rls.test.ts` | 0 | 12.4s | **7/7 Passed** | Verified stop log unique constraint and RLS enforcement. |
| `npx tsx --test tests/payment-sandbox.test.ts` | 0 | 13.1s | **12/12 Passed** | Verified payment sandbox simulator and webhook HMAC verification. |
| `npx tsx --test tests/accounting-service.test.ts` | 0 | 0.16s | **7/7 Passed** | Verified balanced journal invariants and Chart of Accounts integrity. |
| `npx tsx --test tests/auth.test.ts tests/config.test.ts tests/rate-limiter.test.ts` | 0 | 0.52s | **40/40 Passed** | Verified authentication, configuration checks, and rate limiting algorithms. |
| `npx tsx --test tests/security-audit.test.ts` | 0 | 13.5s | **26/26 Passed** | Verified security hardening, least-privilege roles, and audit logging. |
| `npx tsx --test tests/database-rls.test.ts` | 0 | 12.1s | **2/2 Passed** | Verified direct SQL RLS isolation under `waste_app_user`. |
| `npm run build` (`tsc`) | 0 | 4.1s | **Build Succeeded** | Clean backend TypeScript compilation (0 diagnostics). |
| `npm run frontend:build` (`tsc -b && vite build`) | 0 | 6.8s | **Build Succeeded** | Clean frontend production build (44 modules, dist generated). |

---

## 8. Prioritized Gap Register

| Gap ID | Module / Area | Description & Evidence | Severity | Root Cause | Required Remediation | Priority |
|---|---|---|---|---|---|---|
| **GAP-01** | Frontend / API Client | `DriverPortal.tsx` and `AdminOverview.tsx` bypass `apiClient` using raw `fetch('/api/...')`. | **Medium** | Early prototype code was not refactored to use centralized `apiClient`. | Replace all raw `fetch` calls with `apiClient` methods. | **P1** |
| **GAP-02** | Configuration / Governance | Statutory policy flags (`TAX_POLICY_CONFIRMED`, `ACCOUNTING_POLICY_CONFIRMED`, etc.) are unconfirmed. | **High** | Awaiting formal municipal council sign-off and qualified tax counsel review. | Secure formal municipal approval and configure confirmed rates in `.env`. | **P2** |
| **GAP-03** | Operations / Tooling | `scripts/db-backup.sh` and `db-restore.sh` require a Bash shell; Windows environments lack native `.bat`/PowerShell equivalents. | **Low** | Shell script was authored for POSIX target environments. | Provide PowerShell equivalents (`db-backup.ps1`, `db-restore.ps1`). | **P3** |
| **GAP-04** | Infrastructure / Scalability | Rate limiting uses in-memory backend by default (`RATE_LIMIT_STORE='memory'`). | **Medium** | Standalone local launch design did not require external Redis server. | Provision Redis cluster and set `RATE_LIMIT_STORE=redis` for multi-instance staging. | **P2** |
| **GAP-05** | Integrations | Payment Gateway and SMS/OTP delivery are simulated locally via mock adapters. | **High** | Paid production credentials cannot be provisioned during local testing. | Implement production gateway adapter (e.g. Razorpay/PayU) behind `IPaymentGatewayAdapter`. | **P2** |
| **GAP-06** | Telemetry / IoT | Fleet vehicle tracking receives simulated coordinates; physical AIS-140 GPS trackers not connected. | **Medium** | Physical IoT hardware not present in development environment. | Deploy TCP/UDP protocol listener service to decode raw GPS tracker packets into `/telemetry/ingest`. | **P3** |
| **GAP-07** | Frontend / Performance | Frontend build produces a single large JS chunk (564 kB > 500 kB limit). | **Low** | All screens are eagerly loaded in `App.tsx`. | Introduce `React.lazy` and dynamic `import()` code splitting for admin and driver screens. | **P4** |

---

## 9. Dependencies and Unresolved Policy Decisions

The following six statutory policy areas must be resolved by municipal leadership prior to production rollout:

1. **GST Tax Status (`TAX_POLICY_CONFIRMED`):**
   - Determination whether municipal solid waste user charges are exempt under pure service notifications or subject to 18% GST. Currently provisionally set to 0% (`null`).
2. **Revenue Recognition Timing (`ACCOUNTING_POLICY_CONFIRMED`):**
   - Decision between Accrual at Billing (`ACCRUAL_AT_BILLING`) vs. Cash at Capture (`CASH_AT_CAPTURE`), and whether gateway fees are an operating expense or citizen surcharge.
3. **Statutory Data Retention (`DATA_RETENTION_CONFIRMED`):**
   - Approval of provisional schedules: 7 years financial retention, 3 years citizen PII, 180 days complaints, 30 days raw GPS telemetry.
4. **Property Identifier Resolution (`PROPERTY_ID_STRATEGY`):**
   - Alignment on whether to use platform-generated UUIDs, official municipal Property Identification Numbers (PIN), or bidirectional mapping.
5. **Complaint Media Redaction (`COMPLAINT_PHOTOS_ALLOWED`):**
   - Policy on citizen grievance photo uploads and mandatory privacy blurring for human faces and vehicle license plates.
6. **ERP / Accounting Settlement Interface (`ERP_SETTLEMENT_ENABLED`):**
   - Format (CSV/JSON/API) for periodic general ledger export into municipal ERP systems.

---

## 10. Statement of What Was Not Verified

In strict adherence to the non-negotiable audit rules, the following capabilities were deliberately **NOT** executed:
- **Live Cloud Payments:** No actual credit card, UPI, or net-banking transactions were executed against real banking networks.
- **Live SMS Transmission:** No cellular SMS OTPs were dispatched over telecommunication networks.
- **Physical GPS Telemetry:** No hardware GPS tracking devices were driven or monitored on public roads.
- **External Redis Cluster:** Live TCP clustering tests were skipped in favor of unit/integration checks since no external Redis instance is provisioned locally.
- **Multi-Node Load Testing:** Distributed concurrency across multiple separate server hosts was not performed.
