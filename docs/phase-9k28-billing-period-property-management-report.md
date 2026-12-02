# Phase 9K.28 — Current Billing Period & Citizen Property Registration Management Report

## Executive Summary
This report documents the architectural audit, remediation, and verification completed for **Phase 9K.28** of the Smart Municipal Waste Management Platform in `D:\project`. 

The phase addressed two primary areas:
1. **Outdated Billing-Period Visibility**: Resolved the issue where the citizen portal and accounting interfaces displayed April–June billing periods when the system date is October 2026. Timezone-aware (`Asia/Kolkata`, UTC+05:30) billing calendar utilities and period filtering were implemented across backend endpoints and frontend views without fabricating bills, backdating records, or mutating historical invoices.
2. **Citizen Property Registration Management**: Audited property ownership and relationship schemas and implemented a safe, audited property registration management system for authorized citizens and municipal staff. Citizens can inspect registered premises, review associated billing histories, examine financial aggregates (unpaid bills count and outstanding amounts), and perform audited property deactivation/reactivation. As mandated, unauthorized ownership transfers or title deed reassignment rules were NOT fabricated.

---

## 1. Root Cause Analysis of Outdated Billing-Period Display

### 1.1 Verified Billing Frequency Cadence
An audit of municipal database migrations (`008_ledger_hardening_and_monthly_billing.sql`) and configuration tables (`assessment_rates`) confirmed that both test municipalities (**Verdant Hills Municipal Council** and **Oceanfront Nagar Panchayat**) operate on a **MONTHLY** billing cycle (`billing_frequency = 'MONTHLY'`), with period identifiers formatted as `YYYY-MM`.

### 1.2 Root Causes Identified
The appearance of "April–June" in the UI when the current calendar date is October 2026 stemmed from three specific factors:
1. **Unfiltered Citizen Bills Query**: The backend endpoint `GET /api/v1/payments/bills` accepted no `billingPeriod` parameter and defaulted to returning all historical bills ordered by `created_at DESC` or `due_date ASC`. When historical test fixtures created bills for March, April, May, and June 2026, those records were dumped at the top of the citizen portal.
2. **Missing Period Navigation in UI**: The citizen frontend (`CitizenBills.tsx`) had no period selector, no month jump controls, and no default period filter. Citizens could only view a flat list of all unpaid historic bills.
3. **UTC Slicing in Accounting Views**: In administrative accounting views (`AdminAccounting.tsx`), the default period was derived using `new Date().toISOString().slice(0, 7)`. For users in IST (UTC+05:30), late-night or early-morning local transitions could slice the incorrect UTC month.
4. **Static Baseline Demo Fixtures**: Baseline demo seed fixtures (`src/db/seed.ts`) originally seeded March 2026 (`BILL-VHMC-2026-03`, due April 15, 2026). In the absence of monthly billing runs for July–October, the latest unpaid bills remained those from earlier in the year.

---

## 2. Billing Calendar & Timezone Architecture

### 2.1 Timezone Assumptions
All municipal operations across India operate under Indian Standard Time (**IST**, `Asia/Kolkata`, UTC+05:30). Using naive UTC timestamps leads to edge-case bugs around month boundaries (e.g. 02:00 AM IST on October 1 is 08:30 PM UTC on September 30).

### 2.2 Timezone-Aware Calendar Utilities
Created shared utilities in both backend (`src/utils/billing-calendar.ts`) and frontend (`frontend/src/utils/billing-calendar.ts`):
- `getCurrentBillingPeriod(referenceDate?: Date): string`: Extracts the current period (`YYYY-MM`) strictly in `Asia/Kolkata` using `Intl.DateTimeFormat`.
- `getBillingPeriodDates(period: string)`: Computes exact period start (`YYYY-MM-01`), end (last day of month), and statutory due date (15th of following month).
- `getAdjacentBillingPeriods(period: string)`: Computes predecessor and successor periods handling year rollovers (e.g., `2026-01` ◀ `2025-12`).
- `getRecentBillingPeriods(count: number, referenceDate?: Date)`: Produces a descending list of the last $N$ monthly cycles for dropdown selectors.

### 2.3 Strict Billing Integrity Guarantees
- **No Fabricated Records**: If a municipality has not generated a bill for the current period (`2026-10`), the system displays an explicit empty state: *"No bills found for the current billing period (October 2026)."*
- **No Rewritten Historic Dates**: March 2026 bills retain their authentic issue dates, due dates (`2026-04-15`), and period start/end.
- **Historic Period Navigation**: Citizens can navigate seamlessly between current period, historical months, or view `ALL` past periods with status filtering (`ALL`, `UNPAID`, `PAID`).

---

## 3. Property Registration Management Architecture

### 3.1 Schema & Relationship Audit
Inspection of `001_initial_schema.sql` revealed:
- `properties`: Primary entity with `tenant_id`, `locality_id`, `citizen_user_id`, `property_identifier`, `property_type`, `address_line`, `is_active`, and `is_demo`.
- Foreign key dependencies:
  - `bills.property_id` ➔ `properties.id` (RESTRICT)
  - `complaints.property_id` ➔ `properties.id` (RESTRICT)
  - `waste_collection_schedules.locality_id` ➔ `localities.id`
  - `financial_audit_logs.property_id` ➔ `properties.id`
- Hard deletion of a property with financial or operational history is strictly prohibited by database foreign keys and accounting compliance.

### 3.2 Property Operation Implemented: Audited Safe Deactivation
The implemented operation is **Audited Property Deactivation & Reactivation**:
- **Why Deactivation is Safe**: Setting `is_active = FALSE` flags the premise as inactive for future municipal billing and waste collection, while 100% preserving historical bills, payment logs, complaint records, and ledger entries.
- **Why Ownership Transfer Was Excluded**: Municipal title deed verification, property sale deed registration, No-Objection Certificate (NOC) issuance, and encumbrance clearing are external statutory workflows requiring physical municipal officer verification. Implementing ad-hoc reassignments without statutory municipal backing would create security and legal risks. This policy decision is documented and referred for future governance approval.

### 3.3 Backend API Contracts
Added to `src/api/v1/property.routes.ts`:
1. `GET /api/v1/properties`:
   - Enhanced with lateral subqueries returning `bills_count`, `unpaid_bills_count`, and `outstanding_minor_units` per property.
   - For citizens: Returns only properties where `citizen_user_id = req.user.id`.
   - For staff: Returns all properties within `req.tenantId`.
2. `GET /api/v1/properties/:id`:
   - Returns property detail, locality details, and an array of all associated bills.
   - Ownership guard: Rejects citizen requests for properties owned by another citizen with HTTP 403.
   - Tenant isolation: Rejects cross-tenant requests with HTTP 404.
3. `PATCH /api/v1/properties/:id/status`:
   - Body: `{ isActive: boolean, reason?: string }`
   - Authorization: Authorized citizen owner or Municipal Admin.
   - Audit logging: Inserts an immutable record into `financial_audit_logs` with action `PROPERTY_DEACTIVATED` or `PROPERTY_REACTIVATED`, recording `user_id`, `tenant_id`, `property_id`, and reason.
   - Idempotency: Redundant status updates succeed safely without logging duplicate audit entries.

### 3.4 Citizen Frontend Experience
Updated `frontend/src/screens/citizen/CitizenProperties.tsx`:
- **Active / Deactivated Badges**: Visual indicator of premise municipal status.
- **Financial Summary Cards**: Displays total bills count, unpaid bills count, and total outstanding balance.
- **Bill History Inspection Modal**: View all past invoices linked to the property.
- **Explicit Confirmation Modal**: Explains that deactivation pauses municipal waste billing for the property while retaining all past invoices and payment receipts. Requires deliberate confirmation before submission.
- **Duplicate-Submission Prevention**: Disables action buttons and shows a loading state during server roundtrip.

---

## 4. Test Verification & Suite Results

### 4.1 Focused Test Suite
Created `tests/billing-period-property-management.test.ts` containing **22 comprehensive automated tests** across 5 suites:
1. **Timezone-Aware Billing Calendar Utilities**:
   - `getCurrentBillingPeriod` returns `YYYY-MM` in `Asia/Kolkata`.
   - `getBillingPeriodDates` computes valid start, end, and statutory 15th-of-following-month due dates.
   - Handles year rollover transitions seamlessly (`2026-01` ➔ `2025-12`).
   - Generates sequential recent periods list.
2. **Citizen Bills API with Period Filtering & Empty-State Context**:
   - Returns current period bills and metadata (`currentBillingPeriod`, `selectedBillingPeriod`).
   - Preserves authentic historic dates (`2026-03-01` start, `2026-03-31` end, `2026-04-15` due date).
   - Returns empty array cleanly when querying periods with no bills without fabricating records.
   - Supports `billingPeriod=ALL` for complete historical ledger views.
   - Filters bills by status (`UNPAID` / `PAID`).
3. **Property Listing with Financial Aggregates & Associated Bill History**:
   - Lists properties with financial aggregates (`bills_count`, `unpaid_bills_count`, `outstanding_minor_units`).
   - Allows citizen to fetch full property detail with associated bills history.
   - Allows Municipal Admin to view property detail within tenant scope.
   - Strictly rejects citizen attempting to view another citizen's property detail with HTTP 403.
   - Strictly rejects cross-tenant property access with HTTP 404.
   - Rejects invalid UUIDs with HTTP 400.
4. **Audited Property Deactivation & Reactivation Workflow**:
   - Allows authorized citizen to deactivate their own property with an audit reason.
   - Rejects another citizen attempting to deactivate someone else's property with HTTP 403.
   - Rejects cross-tenant property status updates with HTTP 404.
   - Rejects invalid payloads with HTTP 400.
   - Allows authorized citizen to reactivate their property.
   - Handles idempotent status updates safely without duplicate audit records.

**Execution Command**:
```bash
npx tsx --test tests/billing-period-property-management.test.ts
```
**Outcome**:
```text
✔ Phase 9K.28: Current Billing Period & Citizen Property Registration Management Tests
ℹ tests 22
ℹ suites 5
ℹ pass 22
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 12922.0184
```

### 4.2 Regression Suite Verification
Ran existing integration suites in sequence:
- `tests/payments.test.ts`: **21 / 21 passed** (HMAC webhook validation, MOCK_GATEWAY order creation, idempotency, doorstep cash rejection, cross-tenant isolation).
- `tests/ledger-hardening.test.ts`: **18 / 18 passed** (Double-entry posting invariants, duplicate monthly bill prevention, reconciliation, immutable audit logs).
- `tests/driver-workforce-api.test.ts`: **16 / 16 passed** (Driver directory masking, role authorization, shift assignments, cross-tenant isolation).

### 4.3 Static Type & Build Checks
- **Backend Build**: `npm run build` (`tsc`) ➔ **0 errors, exit code 0**.
- **Frontend Build**: `npm run frontend:build` (`tsc -b && vite build`) ➔ **0 errors, exit code 0**.

---

## 5. Inventory of Modified & Created Files

| File | Purpose |
|---|---|
| `src/utils/billing-calendar.ts` | **NEW**: Backend timezone-aware (`Asia/Kolkata`) billing calendar calculation utilities. |
| `frontend/src/utils/billing-calendar.ts` | **NEW**: Frontend timezone-aware billing calendar utilities for selectors and badges. |
| `src/services/payment.service.ts` | **UPDATED**: Enhanced `listCitizenBills` with `billingPeriod`, `status`, and `propertyId` filters. |
| `src/api/v1/payment.routes.ts` | **UPDATED**: Validated query parameters on `GET /bills` and returned period metadata. |
| `src/services/property.service.ts` | **UPDATED**: Added lateral billing aggregates, `getPropertyDetail`, and `updatePropertyStatus` with audit logging. |
| `src/api/v1/property.routes.ts` | **UPDATED**: Added `GET /:id` and `PATCH /:id/status` endpoints with RBAC and tenant isolation. |
| `frontend/src/types/api.types.ts` | **UPDATED**: Extended `Property` interface with `bills_count`, `unpaid_bills_count`, and `outstanding_minor_units`. |
| `frontend/src/api/client.ts` | **UPDATED**: Added `getPropertyDetail`, `updatePropertyStatus`, and parameterized `listCitizenBills`. |
| `frontend/src/screens/citizen/CitizenBills.tsx` | **UPDATED**: Period navigator (`◀ Prev`, Jump to current, Dropdown, `Next ▶`), cycle summary card, explicit empty state. |
| `frontend/src/screens/citizen/CitizenDashboard.tsx` | **UPDATED**: Displayed active cycle badge for current billing period. |
| `frontend/src/screens/citizen/CitizenProperties.tsx` | **UPDATED**: Added status badges, financial summary cards, bill history modal, and audited deactivation confirmation modal. |
| `frontend/src/screens/admin/AdminAccounting.tsx` | **UPDATED**: Initialized billing period with timezone-aware `getCurrentBillingPeriod()`. |
| `tests/billing-period-property-management.test.ts` | **NEW**: 22 automated integration tests covering calendar logic, APIs, RBAC, RLS, and audits. |
| `docs/phase-9k28-billing-period-property-management-report.md` | **NEW**: Comprehensive phase audit and engineering report. |

---

## 6. Policy Decisions & Exclusions
1. **Property Ownership Transfers**: In line with the user instructions, ownership transfers were excluded because the municipal schema lacks legal title deed verification, sale deed documentation, and municipal registrar sign-off.
2. **Doorstep Cash Prohibition Preserved**: `doorstepCashEnabled = false` remains strictly enforced across database constraints, payment service, and API validators.
3. **Mock Gateway Simulation**: All payments remain simulated through `MOCK_GATEWAY`.
4. **No Financial Record Deletion**: Foreign key constraints and application logic strictly prevent deletion of properties with bills, complaints, or transaction history.

---

## 7. Final Verdict

### **READY FOR LOCAL REVIEW**
Both the current-period billing display and the authorized citizen property registration management workflows have been thoroughly implemented, verified against real database triggers, and validated by automated tests and static type-checks.
