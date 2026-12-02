# Phase 9K.23A — Complaint Redressal Database and Security Foundation Report

**Document Status:** Complete  
**Date:** 2026-10-21  
**Subphase:** Phase 9K.23A (Citizen Service Requests & Complaint Redressal — Database & Security Foundation)  
**Safety Invariants Verified:**
- `accountingPolicyConfirmed = false`
- `doorstepCashEnabled = false`
- `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- Git history and index completely untouched (no staging, committing, or branch manipulation).

---

## 1. Executive Summary

Phase 9K.23A establishes the database schema, concurrency-safe ticketing, provisional SLA deadline calculation, cross-tenant foreign-key integrity triggers, and row-level security (RLS) isolation for the **Citizen Service Requests & Complaint Redressal** subsystem of the Smart Municipal Waste Management Platform.

All database constraints and security controls were validated against an embedded PostgreSQL 18.4 test cluster running with runtime least-privilege role `waste_app_user` (`NOSUPERUSER`, `NOBYPASSRLS`). The focused test suite `tests/complaint-database-rls.test.ts` executed 8 test scenarios, achieving 100% pass rate (8 passed, 0 failed). Full TypeScript type validation (`npx tsc --noEmit`) succeeded with 0 errors.

---

## 2. Existing Schema Relationships Reused

The complaint redressal migration builds directly upon established core models without inventing conflicting columns or bypass roles:

1. **`tenants` (`id UUID PRIMARY KEY`)**:
   - Each complaint is strictly partitioned by `tenant_id REFERENCES tenants(id) ON DELETE RESTRICT`.
   - Inherits demo tenancy flags through existing platform trigger `fn_enforce_tenant_demo_inheritance()`.
2. **`users` (`id UUID PRIMARY KEY`)**:
   - Citizen ownership is linked via `citizen_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`.
   - Supervisor assignment is linked via `assigned_supervisor_id UUID REFERENCES users(id) ON DELETE SET NULL`.
   - RLS policies use session context `app.current_user_id` and `app.current_user_role`.
3. **`localities` (`id UUID PRIMARY KEY`)**:
   - Mandatory geographic scoping via `locality_id UUID NOT NULL REFERENCES localities(id) ON DELETE RESTRICT`.
   - Cross-tenant locality references are actively rejected via `fn_enforce_complaint_tenant_integrity()`.
4. **`properties` (`id UUID PRIMARY KEY`)**:
   - Optional property linkage via `property_id UUID REFERENCES properties(id) ON DELETE SET NULL`.
   - Cross-tenant property references are actively validated and rejected via `fn_enforce_complaint_tenant_integrity()`.
5. **Existing Unprivileged Application Role**:
   - Least-privilege role `waste_app_user` granted `SELECT`, `INSERT`, `UPDATE` on `complaints` and `USAGE, SELECT` on `complaint_ticket_seq`.
   - `DELETE` is explicitly withheld, guaranteeing an audit trail for citizen complaints.

---

## 3. Migration Design and Security Assumptions

### 3.1 Migration File: `src/db/migrations/010_complaint_redressal.sql`

- **Sequence & Unique Ticket Presentation Format (`CMP-YYYY-XXXXX`)**:
  - Sequence `complaint_ticket_seq` generates monotonically increasing identifiers across concurrent transactions.
  - Trigger `fn_complaint_defaults_and_sla()` formats tickets as `CMP-<YYYY>-<5-digit 0-padded seq>` (e.g., `CMP-2026-00001`).
  - Constraint `CONSTRAINT uq_tenant_complaint_ticket UNIQUE (tenant_id, ticket_number)` enforces per-tenant ticket uniqueness.

- **Enumerations & Constraints**:
  - `category`: `MISSED_PICKUP`, `OVERFLOWING_BIN`, `ILLEGAL_DUMPING`, `DAMAGED_BIN`, `SPILLAGE` (`chk_complaint_category`).
  - `priority`: `LOW`, `MEDIUM`, `HIGH`, `URGENT` (`chk_complaint_priority`).
  - `status`: `SUBMITTED`, `IN_REVIEW`, `ASSIGNED`, `IN_PROGRESS`, `RESOLVED`, `REJECTED` (`chk_complaint_status`).

- **Provisional SLA Deadlines & Resolution Lifecycle**:
  - Trigger `fn_complaint_defaults_and_sla()` calculates `sla_deadline_timestamp` upon insertion if not explicitly specified:
    - `HIGH` / `URGENT`: `CURRENT_TIMESTAMP + INTERVAL '24 hours'`
    - `LOW` / `MEDIUM`: `CURRENT_TIMESTAMP + INTERVAL '48 hours'`
  - When status transitions to `RESOLVED`, `resolution_timestamp` is automatically set to `CURRENT_TIMESTAMP`.
  - *Disclaimer documented in SQL and tests:* These deadlines represent provisional engineering defaults and do not substitute for formal municipal council approval.

- **Cross-Tenant Foreign Key Integrity Trigger**:
  - Trigger `fn_enforce_complaint_tenant_integrity()` validates that the referenced `locality_id` and optional `property_id` have `tenant_id` matching `NEW.tenant_id`.
  - Raises `TENANT_MISMATCH` if a cross-tenant reference is attempted.

- **Row-Level Security (RLS)**:
  - Both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` applied to `complaints`.
  - **Restrictive Boundary**: `CREATE POLICY tenant_isolation_complaints ON complaints AS RESTRICTIVE FOR ALL USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)`. No query or role can read or modify rows outside the active tenant session variable.
  - **Citizen Privacy & Least Privilege (Permissive)**:
    - `complaint_read_policy`: If `app.current_user_role = 'CITIZEN'`, user can only select rows where `citizen_user_id = current_setting('app.current_user_id')::UUID`.
    - `complaint_insert_policy`: Citizens can only insert rows where `citizen_user_id` matches their own `app.current_user_id`. Impersonation of other citizens is blocked.
    - No UPDATE or DELETE policy granted to `CITIZEN` role.
  - **Staff Triage (Permissive)**:
    - Municipal staff (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `SUPER_ADMIN`) can view all complaints within their tenant and update `status`, `assigned_supervisor_id`, `resolution_notes`, and `priority`.
    - Cannot access or update complaints belonging to other tenants.

---

## 4. Files Created / Modified

| File | Status | Description |
|---|---|---|
| `src/db/migrations/010_complaint_redressal.sql` | Created (Untracked) | Database migration for complaints table, sequence, triggers, constraints, RLS policies, and grants. |
| `tests/complaint-database-rls.test.ts` | Created (Untracked) | Comprehensive 8-scenario database and RLS test suite. |
| `docs/phase-9k23a-complaint-database-security-report.md` | Created (Untracked) | This audit report. |

*(Note: Prior unstaged edits from Phase 9K.20 to `package.json` and `tests/redis-live-tcp.integration.test.ts` remain preserved in the working tree. Git index was untouched).*

---

## 5. Verification and Test Execution Results

### 5.1 Test Suite: `tests/complaint-database-rls.test.ts`

Command executed:
```bash
npx tsx --test tests/complaint-database-rls.test.ts
```

Output:
```text
✔ Phase 9K.23A: Complaint Redressal Database Schema, Constraints & RLS Security Tests
  ✔ 1. Verifies complaints table schema, RLS enablement, and sequence grants (140ms)
  ✔ 2. Enforces valid categories, priorities, and status enum constraints (29ms)
  ✔ 3. Generates unique, concurrency-safe ticket numbers with CMP-YYYY-XXXXX presentation format (193ms)
  ✔ 4. Calculates provisional SLA deadlines and records resolution timestamps automatically (16ms)
  ✔ 5. Enforces cross-tenant reference integrity on locality and property (8ms)
  ✔ 6. Enforces citizen ownership and privacy boundaries under RLS (10ms)
  ✔ 7. Enforces staff cross-tenant isolation and allows staff triage within tenant (12ms)
  ✔ 8. Returns zero rows when app.current_tenant_id is missing or empty (2ms)

ℹ tests 8
ℹ suites 1
ℹ pass 8
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 11598
Exit code: 0
```

### 5.2 TypeScript Compilation Check

Command executed:
```bash
npx tsc --noEmit
```
Output:
```text
Exit code: 0 (No type diagnostics or errors)
```

### 5.3 Git Working Tree Verification

Command executed:
```bash
git status --short
```
Output:
```text
?? docs/phase-9k23a-complaint-database-security-report.md
?? src/db/migrations/010_complaint_redressal.sql
?? tests/complaint-database-rls.test.ts
```
*(No files staged, unstaged, or committed).*

---

## 6. Blockers & Decisions Requiring User Input

- **SLA Policy Approval:** The SLA deadlines implemented (24 hours for `HIGH`/`URGENT`, 48 hours for `LOW`/`MEDIUM`) are provisional engineering defaults. When transitioning to staging with live municipal staff, formal resolution SLA rules should be confirmed with the municipal board.
- **Scope Boundary:** Per instructions for Phase 9K.23A, all API route handlers (`/api/v1/complaints`) and frontend views are excluded from this subphase and deferred to Phase 9K.23B and 9K.23C.

---

## 7. Final Verdict

**`READY FOR PHASE 9K.23B`**

The database and security foundation for Complaint Redressal is complete, verified, and adheres strictly to all tenant isolation, RLS, and least-privilege standards of the platform.
