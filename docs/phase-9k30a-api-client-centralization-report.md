# Phase 9K.30A: Frontend API Client Centralization Report

**Date:** 2026-10-22  
**Target:** Elimination of Direct Frontend Network Calls (`GAP-01`)  
**Audit Reference:** `docs/phase-9k29-comprehensive-application-audit.md`  
**Remediation Roadmap Reference:** `docs/phase-9k29-remediation-roadmap.md`  
**Verdict:** **READY FOR 9K.30B**

---

## 1. Executive Summary

Phase 9K.30A addressed the architectural gap identified in Phase 9K.29 (`GAP-01`), where certain frontend screens (`AdminOverview.tsx` and `DriverPortal.tsx`) performed raw browser `fetch()` invocations directly rather than routing through the centralized `ApiClient` (`frontend/src/api/client.ts`).

Direct `fetch()` invocations bypassed:
1. Dynamic backend base URL resolution via `VITE_API_BASE_URL`.
2. Automatic injection of `Authorization: Bearer <token>` and `X-Tenant-Id` headers.
3. Centralized error normalization, JSON parse safety, and HTTP status unwrapping into typed `ApiError` structures.
4. Automatic logout / redirection hooks on 401 Unauthorized responses.

All 7 direct `fetch()` calls across `AdminOverview.tsx` and `DriverPortal.tsx` have been migrated to strongly-typed methods on `apiClient`. Exactly **zero** direct `fetch()` invocations remain across the entire frontend screens directory (`frontend/src/screens/`).

---

## 2. Files Changed and Reasons

| File | Change Nature | Technical Rationale |
| :--- | :--- | :--- |
| `frontend/src/types/api.types.ts` | **Contract Extension** | Added request and response types for driver cash collection (`RecordDriverCashInput`, `RecordDriverCashResponse`, `VerifyDriverCashOtpInput`, `VerifyDriverCashOtpResponse`), driver bank receiving account registration (`SubmitDriverReceivingAccountInput`), and municipal health check (`SystemHealthResponse`). |
| `frontend/src/api/client.ts` | **Client API Extension** | Implemented 7 strongly typed centralized methods: `getHealth()`, `getDriverAssignments()`, `getDriverCollections()`, `getDriverReceivingAccounts()`, `recordDriverCash()`, `verifyDriverCashOtp()`, and `submitDriverReceivingAccount()`. |
| `frontend/src/screens/admin/AdminOverview.tsx` | **Migration** | Replaced raw `fetch('/health')` call with `apiClient.getHealth()`. Retained exact UI states and status indicators. |
| `frontend/src/screens/driver/DriverPortal.tsx` | **Migration** | Replaced 6 raw `fetch()` calls with centralized `apiClient` calls. Removed redundant token/tenant header constructions and unwrapped responses using standard `ApiResponse<T>` semantics. |
| `tests/frontend-ui.test.ts` | **Test Hardening** | Added test assertions in Section 3 verifying: (a) zero direct `fetch()` calls in `frontend/src/screens/`, (b) presence of all 7 migrated methods on `apiClient`, (c) proper query string and payload formatting, and (d) error normalization. |

---

## 3. Migrated Network Requests & API Client Mapping

Each direct call was matched against its backend route, HTTP verb, and auth context:

| # | Screen File | Original Direct Call | Migrated `apiClient` Method | Backend Route & Verb | Auth Context |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `AdminOverview.tsx` | `fetch('/health')` | `apiClient.getHealth()` | `GET /health` | Public / Provisional policy |
| 2 | `DriverPortal.tsx` | `fetch('/api/v1/driver/assignments', { headers: { Authorization, X-Tenant-Id } })` | `apiClient.getDriverAssignments()` | `GET /api/v1/driver/assignments` | Driver Bearer Token & Tenant ID |
| 3 | `DriverPortal.tsx` | `fetch('/api/v1/driver/collections?status=${status}', { headers: { Authorization, X-Tenant-Id } })` | `apiClient.getDriverCollections(status)` | `GET /api/v1/driver/collections?status=` | Driver Bearer Token & Tenant ID |
| 4 | `DriverPortal.tsx` | `fetch('/api/v1/driver/receiving-accounts', { headers: { Authorization, X-Tenant-Id } })` | `apiClient.getDriverReceivingAccounts()` | `GET /api/v1/driver/receiving-accounts` | Driver Bearer Token & Tenant ID |
| 5 | `DriverPortal.tsx` | `fetch('/api/v1/driver/cash-collections', { method: 'POST', body: ... })` | `apiClient.recordDriverCash(input)` | `POST /api/v1/driver/cash-collections` | Driver Bearer Token & Tenant ID |
| 6 | `DriverPortal.tsx` | `fetch('/api/v1/driver/cash-collections/verify-otp', { method: 'POST', body: ... })` | `apiClient.verifyDriverCashOtp(input)` | `POST /api/v1/driver/cash-collections/verify-otp` | Driver Bearer Token & Tenant ID |
| 7 | `DriverPortal.tsx` | `fetch('/api/v1/driver/receiving-accounts', { method: 'POST', body: ... })` | `apiClient.submitDriverReceivingAccount(input)` | `POST /api/v1/driver/receiving-accounts` | Driver Bearer Token & Tenant ID |

---

## 4. Remaining Direct Network Calls Audit

A recursive search across `frontend/src/` for `fetch(` was performed:
```bash
grep -rn "fetch(" frontend/src
```
**Result:** Exactly 1 match found:
- `frontend/src/api/client.ts:87`: The internal HTTP transport invocation inside `ApiClient.request()`.

**Screens Audit:**
- `frontend/src/screens/admin/AdminOverview.tsx`: 0 direct `fetch()`
- `frontend/src/screens/driver/DriverPortal.tsx`: 0 direct `fetch()`
- `frontend/src/screens/driver/DriverWorkforceScreen.tsx`: 0 direct `fetch()`
- `frontend/src/screens/citizen/CitizenPortal.tsx`: 0 direct `fetch()`
- All other components in `frontend/src/components/`: 0 direct `fetch()`

**Justification:** Zero direct network calls remain in application screens. All networking flows through `apiClient.request()`.

---

## 5. Verification Results

### 5.1 Tests Actually Executed

| Test Suite / Command | Execution Context | Tests | Passed | Failed | Exit Code | Duration |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `npx tsx --test tests/frontend-ui.test.ts` | Focused frontend regression test verifying formatters, role guards, zero direct fetch static analysis, and API client request formatting | 22 | 22 | 0 | **0** | 209 ms |
| `npx tsx --test tests/driver-workforce-ui.test.ts` | Frontend UI logic, PII masking, metric calculators, and stale request guards | 13 | 13 | 0 | **0** | 255 ms |
| `npx tsx --test tests/driver-workforce-api.test.ts` | Driver workforce API endpoints, RLS isolation, shift assignments, and directory queries | 19 | 19 | 0 | **0** | 14.5 s |
| `npx tsx --test tests/payment-sandbox.test.ts` | Mock payment sandbox end-to-end integration and ledger consistency with isolated PostgreSQL | 12 | 12 | 0 | **0** | 15.6 s |
| `npm run frontend:build` | Frontend TypeScript compilation and Vite production build (`tsc -b && vite build`) | N/A | 44 modules | 0 errors | **0** | 5.0 s |
| `npm run build` | Backend TypeScript compilation (`tsc`) | N/A | Full project | 0 errors | **0** | 1.8 s |

### 5.2 Tests Merely Inspected
- `tests/live-e2e-verification.ts`: Inspected to confirm dev-server statefulness. When executed against a persistent dev server where Sunita Patel's seed bill was already paid in an earlier run, step 6.2 returns 409 conflict (`BILL_ALREADY_PAID`), as expected and documented in Phase 9K.29.
- `tests/phase-9k26-live-verification.ts`: Inspected for bill selection flow against active databases.

---

## 6. Unresolved Defects and Non-Blocking Notes

1. **Vite Bundle Chunk Warning (`GAP-07`)**:
   During `npm run frontend:build`, Vite issues a warning: `dist/assets/index-BBWwidJ-.js is 564.06 kB (> 500 kB)`. This is a documented non-blocking performance enhancement slated specifically for **Phase 9K.30B** (implementing `React.lazy` and `Suspense` chunk splitting in `App.tsx`).
2. **Statutory Policy Flags**:
   All 6 provisional flags (`doorstepCashEnabled = false`, `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`, `TAX_POLICY_CONFIRMED = false`, etc.) remain in their strict safe defaults.
3. **Database Invariants**:
   No migrations, schemas, or database records were modified, seeded, truncated, or reset.

---

## 7. Final Verdict

# **READY FOR 9K.30B**

All frontend networking gaps from `GAP-01` are successfully corrected. All requests in `DriverPortal.tsx` and `AdminOverview.tsx` route through `apiClient`, all 22 frontend tests and 13 driver workforce UI tests pass cleanly, and both frontend and backend production builds compile with exit code 0.
