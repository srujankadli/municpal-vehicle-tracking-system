# Phase 9K.24A Implementation Report — Waste Collection Schedule Data Model and API Design

**Execution Date:** 2026-10-21  
**Target Environment:** Local Full-Stack Web Application (`src/` + PostgreSQL 16+)  
**Verdict:** **READY FOR PHASE 9K.24B**

---

## 1. Executive Summary

Phase 9K.24A delivered the data model, database schema constraints, cross-tenant triggers, Row-Level Security (RLS) enforcement, backend domain service, and authenticated REST APIs for **Waste Collection Schedules & Citizen Timetables**.

The module satisfies Phase 1 requirements (In-Scope Item 3: "Defining waste collection schedules (days, time slots, waste categories: organic/wet, recyclable/dry, hazardous, bulk) and route paths"), establishing a secure foundation for both municipal operations staff planning and citizen timetable lookup without inventing fake foreign keys or ungrounded abstractions.

Key highlights of this phase:
1. **Migration `011_waste_collection_schedules.sql`**:
   - Table `collection_schedules` with strict check constraints on day of week, waste categories, time window (`end_time > start_time`), and effective date ranges (`effective_to >= effective_from`).
   - Cross-tenant reference integrity trigger (`fn_enforce_schedule_tenant_integrity`) validating locality, assigned vehicle, and assigned driver membership against the schedule's tenant.
   - Concurrency-safe overlap prevention trigger (`fn_enforce_schedule_overlap_rules`) preventing conflicting schedules for the same stream in the same locality while explicitly permitting multiple collections for distinct waste streams.
   - Demo inheritance trigger (`trg_enforce_tenant_demo_schedules`).
   - Strict Row-Level Security (RLS) isolating tenants and restricting writes exclusively to municipal staff.
2. **Schedule Domain Service (`src/services/schedule.service.ts`)**:
   - Transaction-isolated execution with session context (`app.current_tenant_id`, `app.current_user_id`, `app.current_user_role`).
   - Validated schedule creation, multi-attribute staff filtering, single schedule inspection, updates, and deactivation.
   - Citizen timetable retrieval resolving locality context directly or from registered property ownership, returning schedules grouped by day of week.
3. **REST API Endpoints (`src/api/v1/schedule.routes.ts`)**:
   - `POST /api/v1/schedules` — Municipal staff schedule creation.
   - `GET /api/v1/schedules` — Staff listing with locality, day of week, category, and date filtering.
   - `GET /api/v1/schedules/:id` — Single schedule inspection.
   - `PATCH /api/v1/schedules/:id` — Schedule updates.
   - `DELETE /api/v1/schedules/:id` — Schedule deletion / soft-deactivation.
   - `GET /api/v1/schedules/timetable` — Citizen timetable lookup for relevant locality / property.
4. **Focused Test Suites**:
   - `tests/schedule-database-rls.test.ts`: 6/6 tests passing.
   - `tests/schedule-api.test.ts`: 13/13 tests passing.

---

## 2. Schema Decisions and Domain Model

### 2.1 Table Structure: `collection_schedules`

| Column | Type | Constraints & Defaults | Description |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Unique schedule identifier |
| `tenant_id` | `UUID` | `NOT NULL REFERENCES tenants(id) ON DELETE CASCADE` | Tenant owner / municipality |
| `locality_id` | `UUID` | `NOT NULL REFERENCES localities(id) ON DELETE RESTRICT` | Target micro-zone / neighborhood |
| `route_name` | `VARCHAR(128)` | Optional (`NULL`) | Descriptive route path identifier (e.g. "Route 1A - North Greens") |
| `vehicle_id` | `UUID` | `REFERENCES vehicles(id) ON DELETE SET NULL` | Optional default collection truck |
| `driver_user_id` | `UUID` | `REFERENCES users(id) ON DELETE SET NULL` | Optional assigned driver or team lead |
| `day_of_week` | `VARCHAR(16)` | `CHECK IN ('MONDAY', ..., 'SUNDAY')` | Collection weekday |
| `frequency` | `VARCHAR(32)` | `DEFAULT 'WEEKLY' CHECK IN ('WEEKLY', 'BIWEEKLY', 'DAILY', 'MONTHLY')` | Recurrence frequency |
| `waste_category` | `VARCHAR(32)` | `DEFAULT 'MIXED' CHECK IN ('ORGANIC_WET', 'RECYCLABLE_DRY', 'HAZARDOUS', 'BULK', 'MIXED')` | Waste stream segregation category |
| `start_time` | `TIME` | `NOT NULL` | Window start (local municipal wall-clock time) |
| `end_time` | `TIME` | `NOT NULL` | Window end (local municipal wall-clock time) |
| `effective_from` | `DATE` | `NOT NULL DEFAULT CURRENT_DATE` | Date when schedule becomes effective |
| `effective_to` | `DATE` | Optional (`NULL` = ongoing indefinite) | Date when schedule expires |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Operational state flag |
| `created_by_user_id` | `UUID` | `REFERENCES users(id) ON DELETE SET NULL` | Staff attribution for creation |
| `updated_by_user_id` | `UUID` | `REFERENCES users(id) ON DELETE SET NULL` | Staff attribution for updates |
| `is_demo` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Inherited demo flag |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` | Record creation timestamp |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` | Last updated timestamp |

### 2.2 Table Constraints & Triggers
- **Time Window Constraint (`chk_schedule_time_window`):** Enforces `end_time > start_time`.
- **Date Range Constraint (`chk_schedule_effective_range`):** Enforces `effective_to IS NULL OR effective_to >= effective_from`.
- **Cross-Tenant Integrity Trigger (`trg_enforce_schedule_tenant_integrity`):**
  - Confirms `locality_id` belongs to `tenant_id`.
  - Confirms `vehicle_id` (if provided) belongs to `tenant_id`.
  - Confirms `driver_user_id` (if provided) has an active membership in `user_tenant_memberships` for `tenant_id`.
- **Overlap Prevention Trigger (`trg_enforce_schedule_overlap_rules`):**
  - Prevents active overlapping time windows for the **same** waste category on the **same** day in the **same** locality during overlapping effective dates.
  - **Permits multiple collections for different categories** on the same day (e.g. `ORGANIC_WET` morning 07:00–09:30 and `RECYCLABLE_DRY` 09:30–11:00 or simultaneous collections by different trucks).

---

## 3. Security and Authorization Behavior

### 3.1 Row-Level Security (RLS) Policies
- **Tenant Isolation Policy (`tenant_isolation_schedules`):**
  - Defined `AS RESTRICTIVE FOR ALL`.
  - Enforces `tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID`.
  - Missing tenant setting strictly yields zero rows.
- **Permissive Read Policy (`schedule_read_policy`):**
  - Municipal Staff (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `OFFICER`, `SUPER_ADMIN`) can view all schedules (active and inactive, past, present, and future).
  - Authenticated Citizens can only view schedules where `is_active = TRUE` and `effective_from <= CURRENT_DATE` and `(effective_to IS NULL OR effective_to >= CURRENT_DATE)`.
- **Permissive Write Policy (`schedule_insert_policy`, `schedule_update_policy`):**
  - Only authorized municipal staff roles can insert or update rows. Citizens receive database-level RLS policy violations if attempting direct writes.
- **Permissive Delete Policy (`schedule_delete_policy`):**
  - Hard deletion is restricted to senior administrators (`MUNICIPAL_ADMIN`, `SUPER_ADMIN`); field supervisors perform soft-deactivation (`is_active = FALSE`).

---

## 4. Backend API Contracts

All endpoints are mounted under `/api/v1/schedules` and require authentication and verified tenant headers (`Authorization: Bearer <jwt>`, `X-Tenant-Id: <tenant-uuid>`).

### 4.1 Staff Endpoints

#### `POST /api/v1/schedules`
- **Caller:** `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `OFFICER`, `SUPER_ADMIN`.
- **Body:**
  ```json
  {
    "localityId": "uuid",
    "routeName": "Route 1A - North Greens",
    "vehicleId": "uuid (optional)",
    "driverUserId": "uuid (optional)",
    "dayOfWeek": "MONDAY",
    "frequency": "WEEKLY",
    "wasteCategory": "ORGANIC_WET",
    "startTime": "07:00",
    "endTime": "09:30",
    "effectiveFrom": "2026-10-01",
    "effectiveTo": null,
    "isActive": true
  }
  ```
- **Responses:** `201 Created` with full record; `400 Bad Request` (validation); `403 Forbidden` (non-staff); `409 Conflict` (overlapping schedule).

#### `GET /api/v1/schedules`
- **Caller:** Municipal Staff.
- **Query Params:** `localityId`, `dayOfWeek`, `wasteCategory`, `isActive`, `effectiveDate`, `page`, `limit`.
- **Response:** `200 OK` with paginated records and joined locality, ward, vehicle, and driver names.

#### `GET /api/v1/schedules/:id`
- **Caller:** Authenticated Staff or Citizens.
- **Response:** `200 OK` single record or `404 Not Found`.

#### `PATCH /api/v1/schedules/:id`
- **Caller:** Municipal Staff.
- **Body:** Partial updates (`startTime`, `endTime`, `routeName`, `vehicleId`, `driverUserId`, `isActive`, `effectiveTo`).
- **Response:** `200 OK` updated record; `400 Bad Request`; `409 Conflict`.

#### `DELETE /api/v1/schedules/:id`
- **Caller:** Municipal Staff.
- **Response:** `200 OK` indicating deletion or soft-deactivation.

### 4.2 Citizen Endpoint

#### `GET /api/v1/schedules/timetable`
- **Caller:** Authenticated Citizen or Staff.
- **Query Params:**
  - `localityId` (optional): Specific locality within the municipality.
  - `propertyId` (optional): Registered property owned by the citizen.
- **Behavior:**
  - Verifies citizen ownership if `propertyId` is provided. If owned by another user, returns `403 Forbidden`.
  - If neither query param is provided, discovers localities from citizen's active registered properties in the tenant.
  - Returns only `is_active = TRUE` schedules currently within their effective date window.
  - Response structure groups items by day of week (`MONDAY` through `SUNDAY`):
    ```json
    {
      "status": "SUCCESS",
      "data": [
        {
          "locality": {
            "id": "uuid",
            "localityName": "Pine Grove",
            "wardNumber": "WARD-01",
            "wardName": "Highland Ridge"
          },
          "timetable": {
            "MONDAY": [ ... ],
            "TUESDAY": [ ... ],
            "WEDNESDAY": [],
            "THURSDAY": [],
            "FRIDAY": [],
            "SATURDAY": [],
            "SUNDAY": []
          },
          "activeCount": 2
        }
      ]
    }
    ```

---

## 5. Test Commands and Execution Results

### 5.1 Schedule Database & RLS Tests
- **Command:** `npx tsx --test tests/schedule-database-rls.test.ts`
- **Result:** **PASSED (6/6 tests pass, 0 failures, 12.4s)**
  - Schema, RLS enablement, and index verification.
  - `chk_schedule_day_of_week`, `chk_schedule_waste_category`, `chk_schedule_time_window`, and `chk_schedule_effective_range` constraint verification.
  - Cross-tenant locality, vehicle, and driver reference integrity enforcement.
  - Overlap prevention for same waste stream vs. multiple stream coexistence.
  - RLS citizen filtering (active/effective dates) vs. staff comprehensive view.
  - Strict tenant boundary isolation (zero row leakage when tenant is empty or cross-tenant).

### 5.2 Schedule API Integration Tests
- **Command:** `npx tsx --test tests/schedule-api.test.ts`
- **Result:** **PASSED (13/13 tests pass, 0 failures, 12.7s)**
  - Staff schedule creation with valid inputs (`201 Created`).
  - Role protection: citizen and driver creation blocked (`403 Forbidden`).
  - Validation: bad days, bad categories, reversed times, reversed dates (`400 Bad Request`).
  - Overlap conflict handling (`409 Conflict`).
  - Staff listing and multi-attribute filtering.
  - Cross-tenant isolation in staff listing.
  - Schedule retrieval by ID (`200 OK`) and cross-tenant `404 Not Found`.
  - Staff patch updates (`200 OK`) and soft-deactivation (`200 OK`).
  - Citizen timetable retrieval by locality and property (`200 OK`).
  - Citizen cross-property access lockout (`403 Forbidden`).

### 5.3 Regression Checks
- **Command:** `npx tsx --test tests/complaint-ui.test.ts tests/frontend-ui.test.ts`
- **Result:** **PASSED (42/42 tests pass, 0 failures, 169ms)**
- **Command:** `npx tsc --noEmit`
- **Result:** **PASSED (0 errors, exit code 0)**
- **Command:** `npm run frontend:build`
- **Result:** **PASSED (0 errors, built in 126ms)**

---

## 6. Unresolved Policy Decisions Documented

1. **Municipal Time-Zone Convention:**
   - **Current State:** Neither the `municipalities` nor `tenants` tables possess a dedicated `timezone` column. The PostgreSQL cluster defaults to `Asia/Calcutta` (or UTC).
   - **Resolution in 9K.24A:** The `start_time` and `end_time` columns use PostgreSQL `TIME` (time without timezone), representing local municipal wall-clock time. This adheres to ISO conventions for recurring weekly timetables (e.g. 07:00 AM local time).
   - **Pending Municipal Action:** A formal municipal configuration field (e.g. `municipalities.timezone VARCHAR(64) DEFAULT 'Asia/Kolkata'`) should be ratified before multi-state deployments across differing Indian Standard Time / island territories.
2. **Citizen Route Visibility:**
   - Detailed geographic shapefiles / GPS waypoint paths for routes are not yet stored in a dedicated `routes` geometry table. For Phase 9K.24A, schedules store an optional `route_name VARCHAR(128)` to designate routes cleanly without creating ungrounded geometry foreign keys.

---

## 7. Strict Invariants Verification

- **Git Working Tree:** Zero Git staging (`git add`), unstaging (`git reset`), commits (`git commit`), or branch modifications performed.
- **Accounting Policy:** `accountingPolicyConfirmed = false` preserved.
- **Doorstep Cash Policy:** `doorstepCashEnabled = false` preserved.
- **Payment Provider:** `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'` preserved.
- **No External Services:** Zero paid cloud services deployed or provisioned.

---

## 8. Final Verdict

**`READY FOR PHASE 9K.24B`**

The waste collection schedule data model, schema constraints, security triggers, RLS policies, backend service, and REST API endpoints are fully implemented and verified with 100% test passing rates.
