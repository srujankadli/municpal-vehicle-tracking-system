# Gate 3C.1 — Dual-Database Backend Integration Report

**Execution Date:** October 30, 2026  
**Implementation Phase:** Gate 3C.1 (Backend Dual-Database Integration)  
**Primary Operational Database:** `waste_management_dev` (WIN1252, Port 5432)  
**Reference Municipal Database:** `waste_management_utf8` (UTF8, Port 5432)  
**Status:** Completed & Validated — All 14 Test Scenarios Passing  

---

## 1. Executive Summary

In accordance with Gate 3C.1 specifications, the backend application has been successfully integrated with the official Bengaluru Central municipal reference database (`waste_management_utf8`) using a non-disruptive **Dual-Database Architecture**.

- The application retains `waste_management_dev` as its primary operational database for all existing functionality: user authentication, tenant derivations, billing, payments, properties, complaints, collection schedules, and Pine Grove telemetry simulation.
- A dedicated, unprivileged read-only connection pool (`referencePool`) was introduced to query `waste_management_utf8` exclusively for official municipal corporation and 63 statutory ward boundaries.
- The reference service and API endpoints have been enhanced with `data_quality_status`, `data_quality_flags`, lightweight summary mode (`?summary=true`), HTTP ETag support, and RFC-compliant Cache-Control headers.
- Zero changes were made to `.env`, frontend files, or database schemas.
- 14 integration tests were added in `tests/bengaluru-central-dual-database.test.ts`, verifying 100% test passing.

---

## 2. Exact Files Modified

| File | Purpose of Modification |
| :--- | :--- |
| [src/config/index.ts](file:///d:/project/src/config/index.ts) | Added `config.database.referenceName` reading dynamically from `process.env.DB_REFERENCE_NAME \|\| 'waste_management_utf8'` while preserving default `config.database.name = 'waste_management_dev'`. |
| [src/db/pool.ts](file:///d:/project/src/db/pool.ts) | Implemented `getReferencePool()` and exported `referencePool` proxy with max 5 connections, 30-second idle timeout, 5-second connection timeout, connection error handler, and graceful shutdown in `resetPools()`. |
| [src/services/municipal-reference.service.ts](file:///d:/project/src/services/municipal-reference.service.ts) | Routed `getCorporation()`, `getWards()`, and `getWardByNumber()` through `referencePool`. Added `data_quality_status` and `data_quality_flags` to `SELECT` projections. Added support for `summary?: boolean` to omit `boundary_geometry` when requested. |
| [src/api/v1/reference.routes.ts](file:///d:/project/src/api/v1/reference.routes.ts) | Added `ETag` generation, conditional request handling (`304 Not Modified`), `Cache-Control` (`public, max-age=86400, stale-while-revalidate=604800`), `?summary=true` parameter handling, and structured HTTP 503 (`REFERENCE_DATA_UNAVAILABLE`) error mapping. |
| [tests/bengaluru-central-dual-database.test.ts](file:///d:/project/tests/bengaluru-central-dual-database.test.ts) | Added 14 comprehensive integration tests validating dual-database connectivity, authentication stability, RLS isolation, ETag conditional caching, and write rejection. |

---

## 3. Connection Pool Architecture

The backend now operates with clear architectural separation between operational and reference data:

```
                       ┌────────────────────────────────────────────────────────┐
                       │                   Express API Server                   │
                       └───────────────────┬────────────────┬───────────────────┘
                                           │                │
                    Operational / Auth     │                │ Municipal Reference
                    Queries (RLS Enforced) │                │ Queries (Public)
                                           ▼                ▼
                     ┌───────────────────────────┐    ┌───────────────────────────┐
                     │       runtimePool         │    │       referencePool       │
                     │  (waste_management_dev)   │    │  (waste_management_utf8)  │
                     │  Role: waste_app_user     │    │  Role: waste_app_user     │
                     │  Max: 20 connections      │    │  Max: 5 connections       │
                     │  Idle: 30,000 ms          │    │  Idle: 30,000 ms          │
                     └─────────────┬─────────────┘    └─────────────┬─────────────┘
                                   │                                │
                                   ▼                                ▼
                     ┌───────────────────────────┐    ┌───────────────────────────┐
                     │ - users & credentials     │    │ - ref_import_batches      │
                     │ - tenants & memberships   │    │ - ref_municipal_corps     │
                     │ - properties & billing    │    │ - ref_ward_boundaries     │
                     │ - accounting & complaints │    │   (63 statutory wards     │
                     │ - telemetry & GPS loop    │    │    in validated UTF-8)    │
                     └───────────────────────────┘    └───────────────────────────┘
```

### Pool Invariants:
1. **Zero Migration Exposure:** `referencePool` performs zero DDL migrations. Migrations are executed solely out-of-band or via `migrationPool`.
2. **Unprivileged Credentials:** Both `runtimePool` and `referencePool` authenticate using the unprivileged `waste_app_user` role (`NOSUPERUSER`, `NOBYPASSRLS`).
3. **Graceful Teardown:** Both pools are registered in `resetPools()` and cleanly terminated on application shutdown or test completion.

---

## 4. API Endpoint Contracts

All municipal reference endpoints are mounted at `/api/v1/reference`:

### 4.1 Corporation Metadata & Boundary
- **Endpoint:** `GET /api/v1/reference/bengaluru-central/corporation`
- **Access:** Public (Read-Only)
- **Headers:** `Cache-Control: public, max-age=86400, stale-while-revalidate=604800`, `ETag: W/"..."`
- **Response Structure (200 OK):**
  ```json
  {
    "corporation": {
      "id": "4366c86b-5368-4c9f-a17e-d993cf43235d",
      "corporation_code": "BCCC",
      "official_name_en": "Bengaluru Central City Corporation",
      "official_name_kn": "ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ",
      "state_or_ut": "Karnataka",
      "parent_authority": "Greater Bengaluru Authority",
      "statutory_act": "Greater Bengaluru Governance Act, 2024",
      "total_gazetted_wards": 63,
      "center_latitude": "12.9689563",
      "center_longitude": "77.6139664",
      "bounding_box_min_lat": "12.9163445",
      "bounding_box_max_lat": "13.0123891",
      "bounding_box_min_lon": "77.5438649",
      "bounding_box_max_lon": "77.6804387",
      "boundary_geometry": { "type": "MultiPolygon", "coordinates": [...] }
    },
    "provenance": {
      "authority": "Greater Bengaluru Authority (GBA) / BBMP GIS Enterprise",
      "statutoryFramework": "Greater Bengaluru Governance Act, 2024",
      "boundaryVersion": "GBA-DELIM-2025-INTERNAL-V1",
      "retrievalTimestamp": "2026-10-30T08:04:58.527Z",
      "payloadSha256": "feb1fff35a82bcacf7e1bf24422e90fbbc88fdc93f831deb07b73429e9905273"
    }
  }
  ```

### 4.2 All 63 Statutory Wards
- **Endpoint:** `GET /api/v1/reference/bengaluru-central/wards`
- **Query Parameters:**
  - `summary=true`: Omits `boundary_geometry` polygon coordinates for fast directory listing (~61 KB response vs ~464 KB full response).
- **Headers:** `Cache-Control`, `ETag`, conditional `If-None-Match` -> `304 Not Modified`
- **Response Structure (200 OK):**
  ```json
  {
    "totalGazettedWards": 63,
    "boundaryVersion": "GBA-DELIM-2025-INTERNAL-V1",
    "isSummary": false,
    "data": [
      {
        "source_ward_number": 1,
        "ward_code": "WARD-001",
        "ward_name_en": "Ramaswamy Palya",
        "ward_name_kn": "ರಾಮಸ್ವಾಮಿ ಪಾಳ್ಯ",
        "assembly_constituency_name_en": "C.V. Raman Nagar",
        "zone_name": "Gandhinagara",
        "census_population_total": 26124,
        "census_population_male": 13164,
        "census_population_female": 12960,
        "validation_status": "VALIDATED",
        "data_quality_status": "VERIFIED",
        "data_quality_flags": [],
        "boundary_geometry": { "type": "MultiPolygon", "coordinates": [...] }
      },
      ...
      {
        "source_ward_number": 12,
        "ward_code": "WARD-012",
        "ward_name_en": "Kasturi Nagar",
        "ward_name_kn": "ಕಸ್ತೂರಿ ನಗರ",
        "census_population_total": 19331,
        "census_population_male": 10078,
        "census_population_female": 9313,
        "validation_status": "VALIDATED",
        "data_quality_status": "WARNING_ARITHMETIC_MISMATCH",
        "data_quality_flags": ["WARN_DEMOGRAPHIC_SUM_MISMATCH"]
      }
    ]
  }
  ```

### 4.3 Individual Ward Lookup
- **Endpoint:** `GET /api/v1/reference/bengaluru-central/wards/:wardNumber`
- **Validation:** `:wardNumber` must be an integer between 1 and 63. Non-integer or out-of-bounds numbers return HTTP 400 (`INVALID_WARD_NUMBER`).
- **Response Structure (200 OK):** Single ward object matching the above structure.

### 4.4 Error Handling Contract
If the reference database is offline or experiencing connection failures:
- **HTTP Status:** 503 Service Unavailable
- **Payload:**
  ```json
  {
    "error": {
      "code": "REFERENCE_DATA_UNAVAILABLE",
      "message": "Municipal reference database is temporarily unavailable.",
      "remediation": "Check database connectivity or configuration for the municipal reference service."
    }
  }
  ```

---

## 5. Security & Isolation Verification

| Security Boundary | Verification Method | Result |
| :--- | :--- | :--- |
| **Write Protection on Reference DB** | Executed `INSERT` on `ref_import_batches` via `referencePool` (`waste_app_user`) | **REJECTED** (`42501 permission denied`) |
| **Write Protection on Reference Wards** | Executed `UPDATE` on `ref_ward_boundaries` via `referencePool` (`waste_app_user`) | **REJECTED** (`42501 permission denied`) |
| **Tenant Boundary Isolation** | Executed cross-tenant property queries under RLS in `waste_management_dev` | **ENFORCED** (Zero cross-tenant leakage between VHMC and ONP) |
| **Credential Sanitization** | Error handlers and connection loggers inspected | **VERIFIED** (Zero passwords, secrets, or SQL tokens exposed in logs or API errors) |
| **Fallback Prohibition** | Queried non-existent corporation code (`NON_EXISTENT_CORP`) | **VERIFIED** (Returns `404`, never falls back to Pune or synthetic geography) |

---

## 6. Test Suite Execution Results

A dedicated automated test suite was implemented in [tests/bengaluru-central-dual-database.test.ts](file:///d:/project/tests/bengaluru-central-dual-database.test.ts). All 14 required integration test scenarios pass:

```
▶ Gate 3C.1: Dual-Database Backend Integration & Reference Verification
  ✔ 1. Operational pool still connects to waste_management_dev (38.6ms)
  ✔ 2. Reference pool connects to waste_management_utf8 (29.7ms)
  ✔ 3. Existing login still works with operational database accounts (90.3ms)
  ✔ 4. Tenant isolation remains unchanged under PostgreSQL RLS in operational database (4.7ms)
  ✔ 5. Corporation endpoint returns the correct Bengaluru Central corporation (15.1ms)
  ✔ 6. Ward endpoint returns exactly 63 statutory wards in sequential order (19.4ms)
  ✔ 7. Kannada names are returned correctly with full Unicode integrity (13.1ms)
  ✔ 8. Exactly 10 demographic warning records remain visible with row-level quality flags (14.5ms)
  ✔ 9. Individual ward lookup works for valid ward numbers and rejects invalid ward numbers (12.4ms)
  ✔ 10. Summary query parameter omits boundary_geometry for fast listings (20.4ms)
  ✔ 11. ETag and conditional requests return 304 Not Modified when ETag matches (15.0ms)
  ✔ 12. Reference database outage returns structured HTTP 503 with REFERENCE_DATA_UNAVAILABLE (0.6ms)
  ✔ 13. No fallback to fake municipal geography occurs when corporation is not found (11.5ms)
  ✔ 14. Reference database writes are strictly rejected under unprivileged waste_app_user (32.8ms)
✔ Gate 3C.1: Dual-Database Backend Integration & Reference Verification (320.2ms)
ℹ tests 14
ℹ suites 1
ℹ pass 14
ℹ fail 0
```

Regression testing confirmed zero regressions across existing test suites (`tests/bengaluru-central-importer.test.ts`, `tests/auth.test.ts`, `tests/config.test.ts` — 77 total tests passing). `npx tsc --noEmit` passed with zero errors.

---

## 7. Remaining Limitations & Next Phase

- **Frontend Integration Pending (Phase 3C.2 / Gate 4):**
  - The frontend (`frontend/src/`) has not been modified in this phase.
  - The API endpoints are fully active and test-verified, ready for frontend client consumption (`ApiClient` methods, TypeScript interfaces, and UI rendering).
- **Simulator Separation:**
  - The GPS vehicle simulator continues to operate on its local Pune Pine Grove route for demo vehicle telemetry.
  - When frontend views display Bengaluru Central reference boundaries, they must render in their own geographic bounds without conflating Pune truck movements.

---

## 8. Conclusion & Stop Protocol

- Dual-database backend integration is complete, verified, and operational.
- No further changes will be made until explicit user authorization is provided for the frontend integration phase.
- **Current Status: STOPPED.**

