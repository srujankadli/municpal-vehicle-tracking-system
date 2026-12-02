# Phase 9K.23B — Complaint Service and API Lifecycle Report

**Document Status:** Complete  
**Date:** 2026-10-21  
**Subphase:** Phase 9K.23B (Citizen Service Requests & Complaint Redressal — Backend Service & API Lifecycle)  
**Safety Invariants Verified:**
- `accountingPolicyConfirmed = false`
- `doorstepCashEnabled = false`
- `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- Git history and staging untouched (no commits, no branch switches, no manual staging).

---

## 1. Executive Summary

Phase 9K.23B implements the application business logic, service layer, and versioned REST API endpoints for **Citizen Service Requests & Complaint Redressal** in the Smart Municipal Waste Management Platform.

The service and API enforce:
1. Citizen identity derivation exclusively from trusted authentication context (`req.user.userId`).
2. Municipal tenant boundary enforcement via authoritative membership verification (`req.tenant.tenantId`).
3. Connection-isolated Row-Level Security (RLS) session context established dynamically inside PostgreSQL transactions.
4. Strict finite state machine lifecycle transitions preventing arbitrary status jumps or silent reopening of terminal (`RESOLVED`, `REJECTED`) complaints.
5. Role-validated supervisor assignment.
6. Mandatory resolution notes (>= 5 chars) on complaint resolution or rejection.

All 9 integration test scenarios in `tests/complaint-api.test.ts` passed cleanly (100% pass rate). Regression testing with `tests/complaint-database-rls.test.ts` passed all 8 scenarios. TypeScript compiler validation (`npx tsc --noEmit`) succeeded with 0 errors.

---

## 2. Files Changed / Created

| File | Status | Description |
|---|---|---|
| `src/types/complaint.types.ts` | Created (Untracked) | Domain types for categories, priorities, statuses, filter params, and complaint records. |
| `src/services/complaint.service.ts` | Created (Untracked) | Business logic service with parameterized queries, RLS transaction context, lifecycle validation, and supervisor assignment checks. |
| `src/api/v1/complaint.routes.ts` | Created (Untracked) | Express Router endpoints mounted under `/api/v1/complaints` with auth/tenant middleware and domain error handling. |
| `src/app.ts` | Modified (Unstaged) | Registered `complaintRoutes` under `/api/v1/complaints`. |
| `tests/complaint-api.test.ts` | Created (Untracked) | Comprehensive 9-scenario integration test suite verifying citizen and staff workflows, lifecycle transitions, and cross-tenant boundaries. |
| `docs/phase-9k23b-complaint-api-report.md` | Created (Untracked) | This report document. |

---

## 3. Endpoint Behavior & Specification

All endpoints require `Bearer` token authentication (`requireAuth`) and verified tenant membership (`requireVerifiedTenant`). Tenant and caller user identities are derived from trusted middleware properties, never from client-supplied request bodies.

### 3.1 `POST /api/v1/complaints`
- **Role:** `CITIZEN` (or authorized municipal staff). Blocked for `COLLECTION_STAFF` / `DRIVER`.
- **Request Body:**
  ```json
  {
    "localityId": "UUID",
    "propertyId": "UUID (optional)",
    "category": "MISSED_PICKUP | OVERFLOWING_BIN | ILLEGAL_DUMPING | DAMAGED_BIN | SPILLAGE",
    "priority": "LOW | MEDIUM | HIGH | URGENT (optional, default MEDIUM)",
    "description": "string (5 - 2000 characters)"
  }
  ```
- **Response:** `201 Created` with generated complaint record containing formatted `ticketNumber` (`CMP-YYYY-XXXXX`), status `SUBMITTED`, and provisional SLA deadline.
- **Validations:**
  - `localityId` must exist and belong to the authenticated tenant.
  - If `propertyId` is provided, it must belong to the selected locality and tenant, and must not belong to another citizen.
  - Enums and length constraints are enforced.

### 3.2 `GET /api/v1/complaints/my`
- **Role:** `CITIZEN` (caller sees only complaints they submitted).
- **Query Parameters:** `page`, `limit`, `status`, `category`.
- **Response:** `200 OK` with paginated complaints list (`total`, `page`, `limit`, `totalPages`, `complaints`).
- **Privacy:** Isolated by `citizen_user_id = req.user.userId` and RLS `app.current_user_id`.

### 3.3 `GET /api/v1/complaints`
- **Role:** Authorized Municipal Staff (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `SUPER_ADMIN`). Citizens and drivers are rejected with `403 FORBIDDEN_STAFF_ONLY`.
- **Query Parameters:** `status`, `category`, `localityId`, `assignedSupervisorId`, `page`, `limit`.
- **Response:** `200 OK` with paginated triage queue sorted by priority urgency (`URGENT` -> `HIGH` -> `MEDIUM` -> `LOW`) and oldest submission first.

### 3.4 `GET /api/v1/complaints/:id`
- **Role:** Citizen owner or authorized municipal staff.
- **Privacy Enforcement:** If a citizen attempts to access a complaint belonging to another citizen, access is rejected with `403 AUTH_FORBIDDEN_OBJECT_ACCESS`. If cross-tenant staff attempts access, RLS and query return `404 RESOURCE_NOT_FOUND`.
- **Response:** `200 OK` with detailed complaint record (including joined citizen details, locality name, property identifier, and assigned supervisor name).

### 3.5 `PATCH /api/v1/complaints/:id/assign`
- **Role:** Authorized Municipal Staff (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `SUPER_ADMIN`).
- **Request Body:** `{ "supervisorId": "UUID" }`
- **Response:** `200 OK` with updated complaint record.
- **Validations:**
  - `supervisorId` must exist, be an active user, have active membership in the same tenant, and possess an eligible role (`FIELD_SUPERVISOR`, `SUPERVISOR`, `MUNICIPAL_ADMIN`, `SUPER_ADMIN`).
  - Terminal complaints (`RESOLVED`, `REJECTED`) cannot be assigned (`409 TERMINAL_STATUS_CONFLICT`).
  - Automatically advances status from `SUBMITTED` or `IN_REVIEW` to `ASSIGNED`.

### 3.6 `PATCH /api/v1/complaints/:id/status`
- **Role:** Authorized Municipal Staff (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `SUPER_ADMIN`).
- **Request Body:** `{ "status": "ComplaintStatus", "resolutionNotes": "string (optional/required)", "priority": "ComplaintPriority (optional)" }`
- **Response:** `200 OK` with updated complaint record.
- **Lifecycle Invariants:**
  - Permitted transitions:
    - `SUBMITTED` &rarr; `IN_REVIEW`, `ASSIGNED`, `REJECTED`
    - `IN_REVIEW` &rarr; `ASSIGNED`, `IN_PROGRESS`, `REJECTED`
    - `ASSIGNED` &rarr; `IN_PROGRESS`, `ASSIGNED` (reassignment), `REJECTED`
    - `IN_PROGRESS` &rarr; `ASSIGNED`, `RESOLVED`, `REJECTED`
    - `RESOLVED` &rarr; Terminal (no transitions allowed; returns `409 TERMINAL_STATUS_CONFLICT`)
    - `REJECTED` &rarr; Terminal (no transitions allowed; returns `409 TERMINAL_STATUS_CONFLICT`)
  - Transitioning to `RESOLVED` strictly requires `resolutionNotes` (&ge; 5 characters).
  - Transitioning to `REJECTED` strictly requires `resolutionNotes` (&ge; 5 characters) explaining the rejection reason.

---

## 4. Test Verification Results

### 4.1 Integration Test Suite: `tests/complaint-api.test.ts`
```text
Command: npx tsx --test tests/complaint-api.test.ts

✔ Phase 9K.23B: Complaint Redressal Backend Service and API Integration Tests
  ✔ 1. Citizen can successfully submit a complaint with valid fields and receives auto-generated ticket (24ms)
  ✔ 2. Rejects invalid complaint submissions (missing fields, invalid enums, short description) (21ms)
  ✔ 3. Citizen can view their own complaint history with pagination, isolated from other citizens (10ms)
  ✔ 4. Enforces strict privacy boundaries: Citizen A cannot read Citizen B complaint by ID (12ms)
  ✔ 5. Staff triage list allows municipal staff but strictly blocks citizens and drivers (16ms)
  ✔ 6. Staff can assign complaint to a field supervisor, validating tenant and role boundaries (22ms)
  ✔ 7. Enforces explicit lifecycle status transitions and resolution note requirements (36ms)
  ✔ 8. Supports complaint rejection flow with mandatory reason and terminal enforcement (22ms)
  ✔ 9. Enforces strict cross-tenant staff isolation across all complaint API endpoints (18ms)

ℹ tests 9
ℹ suites 1
ℹ pass 9
ℹ fail 0
ℹ duration_ms 11405
Exit code: 0
```

### 4.2 Database RLS Regression Suite: `tests/complaint-database-rls.test.ts`
```text
Command: npx tsx --test tests/complaint-database-rls.test.ts

✔ Phase 9K.23A: Complaint Redressal Database Schema, Constraints & RLS Security Tests
  ✔ 1. Verifies complaints table schema, RLS enablement, and sequence grants (44ms)
  ✔ 2. Enforces valid categories, priorities, and status enum constraints (36ms)
  ✔ 3. Generates unique, concurrency-safe ticket numbers with CMP-YYYY-XXXXX presentation format (184ms)
  ✔ 4. Calculates provisional SLA deadlines and records resolution timestamps automatically (17ms)
  ✔ 5. Enforces cross-tenant reference integrity on locality and property (8ms)
  ✔ 6. Enforces citizen ownership and privacy boundaries under RLS (9ms)
  ✔ 7. Enforces staff cross-tenant isolation and allows staff triage within tenant (9ms)
  ✔ 8. Returns zero rows when app.current_tenant_id is missing or empty (1ms)

ℹ tests 8
ℹ suites 1
ℹ pass 8
ℹ fail 0
ℹ duration_ms 12647
Exit code: 0
```

### 4.3 TypeScript Verification
```text
Command: npx tsc --noEmit
Exit code: 0 (Zero diagnostic errors across full repository)
```

---

## 5. Remaining Limitations & Exclusions

1. **Frontend Integration:** In accordance with Phase 9K.23B instructions, frontend screens (citizen complaint form, tracking view, supervisor triage table) were not touched and are reserved for Phase 9K.23C.
2. **Provisional SLA Calculation:** Provisional SLA deadlines (24 hours for `HIGH`/`URGENT`, 48 hours for `LOW`/`MEDIUM`) remain provisional engineering defaults pending municipal council tariff/policy ratification.
3. **Photo Attachments:** Complaint photo evidence upload (multipart file storage) is not part of this core subphase and can be added once object storage integration is provisioned.

---

## 6. Final Verdict

**`READY FOR PHASE 9K.23C`**

The backend service and API lifecycle for Complaint Redressal are fully implemented, verified, and ready for frontend integration in Phase 9K.23C.
