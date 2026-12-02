# Phase 9K.7E.1 — Independent Rate-Limiter Remediation Audit

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Audit Complete
**Audit Date:** October 2026
**Auditor:** Independent Security and Architecture Reviewer
**Audited Artifact:** [`docs/phase-9k7e-rate-limiter-remediation-report.md`](file:///d:/project/docs/phase-9k7e-rate-limiter-remediation-report.md) and related code changes

---

## 1. Executive Summary & Verdict

### Final Verdict: **PASS** (with Minor Documentation Reconciliation Observations)

An exhaustive, independent verification of the Phase 9K.7E rate-limiter remediation was conducted in workspace `D:\project`. All five primary findings (`RL-F01` through `RL-F05`) and the payment webhook protection identified in `docs/phase-9k7d1-independent-rate-limiter-audit.md` were evaluated directly against the TypeScript source code, runtime middleware pipelines, database isolation boundaries, and automated test suites.

### Key Audit Conclusions:
1. **RL-F01 (Payment Creation): Remediated & Verified.** A dual-layer rate limiter is now active. Pre-authentication IP flood defense runs first (`paymentPreAuthIpRateLimiter`), followed by strict authentication, tenant verification, and citizen role checks. The authenticated per-user/tenant limiter (`paymentUserRateLimiter`) runs strictly post-authorization, deriving keys solely from server-verified identity (`req.user.userId` and `req.tenant.tenantId`). Changing IP addresses cannot bypass user limits, and unauthenticated traffic cannot starve user quotas.
2. **RL-F02 (Login Brute-Force Protection): Remediated & Verified.** Dual-layer protection on `/api/v1/auth/login` combines IP flood limiting (`authRateLimiter`) with account-level limiting (`authAccountRateLimiter`). Account keys use a keyed HMAC-SHA256 digest of normalized mobile numbers (`auth_account:${hmac}`), completely hiding raw phone numbers from memory stores and security logs. The limiter runs prior to password verification, returns uniform 429 errors preventing account enumeration, and fails closed (HTTP 503) on storage failures. Production startup enforces strong, non-default secrets.
3. **RL-F03 (Fixed-Window Semantics): Remediated & Verified.** The algorithm in `MemoryRateLimitStore` is now accurately characterized as an $O(1)$ fixed-window anchored counter, with boundary burst behavior (up to $2\times \text{limit}$ across contiguous window boundaries) explicitly documented and verified via regression tests. No inaccurate sliding-window claims remain.
4. **RL-F04 (Fleet Telemetry CGNAT Isolation): Remediated & Verified.** Telemetry ingestion on `/api/v1/telemetry/ingest` separates pre-auth IP flood protection (`telemetryIpRateLimiter`, 300 req/min) from device token authentication (`authenticateDeviceMiddleware`). The post-auth limiter (`telemetryDeviceRateLimiter`, 120 req/min) uses server-verified database credentials (`req.device.id` and `req.device.tenant_id`), preventing carrier-grade NAT (CGNAT) starvation for fleet vehicles and ignoring client body fields.
5. **RL-F05 (Store Size Metric): Remediated & Verified.** Added `activeSize()` to `RateLimitStore` and `MemoryRateLimitStore` to accurately report unexpired keys (`resetTime >= now`), disambiguating it from total allocated map capacity (`size()`).
6. **Payment Webhook Endpoint: Remediated & Verified.** Inbound payment gateway callbacks on `/api/v1/webhooks/payments/:gateway` are protected by `webhookRateLimiter` (120 req/min/IP), running before expensive HMAC signature verification and database transaction processing.

---

## 2. Findings Register

| Finding ID | Severity | Category | Description | Verification Method | Status / Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **AUD-F01** | Low | Documentation Discrepancy | **Login Account Limiter Quota Discrepancy:** `docs/phase-9k7e-rate-limiter-remediation-report.md` previously described `authAccountRateLimiter` as "5 req/15min" and "5 failed attempts", whereas code (`src/api/middleware/rate-limit.middleware.ts` lines 218–225) configures `maxRequests: 10` and `windowMs: 60 * 1000` (10 req/1min). | Confirmed via code inspection | **Resolved in Phase 9K.7E.2:** Remediation report and operational documentation reconciled to state the actual 10 req/1min policy accurately. |
| **AUD-F02** | Low | Documentation Discrepancy | **Mobile Number Normalization Description:** Remediation report previously described phone normalization as stripping non-digits and taking last 10 digits (`.trim().replace(/\D/g, '').slice(-10)`). In code, `authAccountKeyGenerator` executes `rawMobile.trim().toLowerCase()`, aligning with the SQL query `[mobileNumber.trim()]`. | Confirmed via code inspection | **Resolved in Phase 9K.7E.2:** Remediation report updated to describe the actual `.trim().toLowerCase()` string transformation. |
| **AUD-F03** | Informational | Key Lifecycle & Ops | **HMAC Secret Rotation Behavior:** Rotating `RATE_LIMIT_HMAC_SECRET` in production alters the HMAC digest for all phone numbers. Existing in-memory counters become orphaned and reset. | Inferred from HMAC design | **Documented in Runbook & Section 6:** Because `windowMs` is 60 seconds, orphaned keys are purged within 60 seconds by background cleanup. Ops runbooks note that rotating secrets resets account rate-limit windows. |
| **AUD-F04** | Informational | Architectural Constraint | **Multi-Instance Rate Limiting Remains Open (GAP-04):** `MemoryRateLimitStore` operates strictly in-process. Across $N$ container replicas, effective limits are multiplied by $N$. | Confirmed in source and gap assessment | **Maintained as Open Gap:** GAP-04 in `docs/phase-9k6-staging-readiness-gap-assessment.md` correctly remains **OPEN** pending deployment of a shared atomic backend (e.g. Redis). |

---

## 3. Middleware Order Traces

### 3.1 Authentication Login Route (`POST /api/v1/auth/login`)
```
Inbound HTTP Request
  │
  ▼
[1] requestCorrelationMiddleware (Assigns X-Request-Id, starts tracing)
  │
  ▼
[2] authRateLimiter (Pre-auth IP flood limiter: max 15 req/min/IP)
  │ ├── If exceeded: 429 AUTH_RATE_LIMIT_EXCEEDED (Audit event logged)
  │ └── If store error: 503 RATE_LIMIT_SERVICE_UNAVAILABLE (fail-closed)
  │
  ▼
[3] authAccountRateLimiter (Account brute-force defense: max 10 req/min)
  │ ├── Extracts rawMobile from req.body.mobileNumber (falls back to IP if missing/non-string)
  │ ├── Computes HMAC-SHA256(rawMobile.trim().toLowerCase(), RATE_LIMIT_HMAC_SECRET)
  │ ├── If exceeded: 429 AUTH_ACCOUNT_RATE_LIMIT_EXCEEDED (generic message, no account disclosure)
  │ └── If store error: 503 RATE_LIMIT_SERVICE_UNAVAILABLE (fail-closed)
  │
  ▼
[4] Payload Validation (Checks presence and string type of mobileNumber and password)
  │ └── If invalid: 400 INVALID_CREDENTIALS_PAYLOAD
  │
  ▼
[5] Database Query (users table lookup via parameterized mobile_number = $1)
  │ ├── If not found: 401 INVALID_CREDENTIALS (Audit event AUTH_LOGIN_FAILURE)
  │ └── If inactive: 403 USER_DEACTIVATED (Audit event AUTH_USER_DEACTIVATED)
  │
  ▼
[6] Password Verification (bcrypt.compare / hash verification)
  │ ├── If mismatch: 401 INVALID_CREDENTIALS
  │ └── If valid: Generates signed JWT with user identity & active memberships
```

### 3.2 Payment Creation Route (`POST /api/v1/payments/create-order`)
```
Inbound HTTP Request
  │
  ▼
[1] paymentPreAuthIpRateLimiter (Pre-auth IP limiter: max 30 req/min/IP)
  │ └── Protects auth and DB pool against unauthenticated floods
  │
  ▼
[2] requireAuth (JWT token verification)
  │ ├── Cryptographically verifies JWT signature and expiration
  │ └── Authoritatively checks users.is_active in PostgreSQL (fails closed on DB outage)
  │
  ▼
[3] requireVerifiedTenant (Server-side tenant verification)
  │ ├── Extracts X-Tenant-Id header
  │ └── Authoritatively verifies user's active membership in tenant_users
  │
  ▼
[4] requireCitizenRole (Authorization boundary)
  │ └── Asserts req.tenant.roleName === 'CITIZEN' (403 AUTH_CITIZEN_ONLY_ENDPOINT)
  │
  ▼
[5] paymentUserRateLimiter (Post-auth user/tenant limiter: max 30 req/min)
  │ ├── Key generator: authUserTenantKeyGenerator (strict: ${route}:t_${tenantId}:u_${userId})
  │ ├── Uses only server-verified req.tenant.tenantId and req.user.userId
  │ └── Changing client IP does not alter or reset key
  │
  ▼
[6] PaymentController.createOrder (Input validation, bill lookup, mock gateway order creation)
```

### 3.3 Telemetry Ingestion Route (`POST /api/v1/telemetry/ingest`)
```
Inbound HTTP Request
  │
  ▼
[1] telemetryIpRateLimiter (Pre-auth IP flood limiter: max 300 req/min/IP)
  │ └── Blocks raw volumetric network attacks before token authentication
  │
  ▼
[2] Payload Size Guard (Checks Content-Length and body size <= 2 KB)
  │ └── Rejects oversized payloads with 413 PAYLOAD_TOO_LARGE
  │
  ▼
[3] authenticateDeviceMiddleware (Device token verification)
  │ ├── Extracts X-Device-Token header
  │ └── Queries tracking_devices via TrackingService.authenticateDevice()
  │     (Throws AUTH_INVALID_DEVICE_CREDENTIALS if invalid, preventing execution of step 4)
  │
  ▼
[4] telemetryDeviceRateLimiter (Post-auth per-device limiter: max 120 req/min)
  │ ├── Key generator: telemetryDeviceKeyGenerator (${route}:dev_${device.id}:t_${device.tenant_id})
  │ ├── Uses verified DB record (req.device.id, req.device.tenant_id)
  │ └── Completely ignores client payload vehicle_id/device_id fields
  │
  ▼
[5] TelemetryController.ingest (In-order timestamp check, speed calculation, DB insert)
```

### 3.4 Payment Webhook Route (`POST /api/v1/webhooks/payments/:gateway`)
```
Inbound HTTP Request
  │
  ▼
[1] webhookRateLimiter (Inbound gateway limiter: max 120 req/min/IP)
  │ ├── Blocks brute-force signature scanning and CPU exhaustion attacks
  │ └── Fails closed (503) on rate-limit storage failure
  │
  ▼
[2] PaymentService.handleWebhook
  │ ├── Step A: Cryptographic HMAC signature verification (adapter.parseWebhookEvent)
  │ ├── Step B: Database transaction start & advisory webhook session flag
  │ ├── Step C: Event deduplication check (payment_events table; returns DUPLICATE_IGNORED if replayed)
  │ └── Step D: State machine update & immutable ledger journal entry posting
```

---

## 4. Detailed Audit Area Evaluations

### 4.1 Login Account Limiter
- **Dual Execution:** Both `authRateLimiter` (IP) and `authAccountRateLimiter` (Account) execute sequentially.
- **Key Privacy:** Raw mobile numbers are never used in keys or logs. Key format is `auth_account:${SHA256-HMAC}`.
- **Enumeration Prevention:** When the account rate limit is exceeded, an identical 429 response is returned regardless of whether the mobile number exists in the database.
- **Fail-Closed Behavior:** Verified. When the store throws an error, `createRateLimiter` with `failClosed: true` captures the error, logs a structured `SYSTEM_SECURITY_ERROR` audit event, and returns HTTP 503.
- **Production Config Validation:** Verified. `validateProductionConfig` enforces `RATE_LIMIT_HMAC_SECRET` is defined, $\ge 32$ characters, and non-default.

### 4.2 Payment Creation Route
- **Order & Identity Types:** Pre-auth IP limiter protects the route; auth, tenant, and citizen role middleware execute before the authenticated limiter.
- **Trusted Server Identity:** `authUserTenantKeyGenerator` derives identity strictly from `req.user.userId` and `req.tenant.tenantId`. Query/body parameters are ignored.
- **IP Rotation Immunity:** Verified in Scenario 19 of `tests/rate-limiter.test.ts`. Rotating client IPs while keeping the same JWT does not reset or bypass the user rate limit.
- **Shared IP Fairness:** Distinct users sharing an IP (Scenario 18) possess independent quotas.

### 4.3 Telemetry Ingestion
- **CGNAT Starvation Prevention:** Verified in Scenario 23. Two tracking devices sharing IP `100.64.0.1` have independent counters (`dev_1:t_1` vs `dev_2:t_1`). Exhausting device 1's quota does not impact device 2.
- **Spoofing Resistance:** Verified in Scenario 24. Forging `device_id` or `vehicle_id` in the request body has no effect; the key generator relies exclusively on `(req as any).device`.
- **Invalid Credential Behavior:** If `X-Device-Token` is invalid, `authenticateDeviceMiddleware` aborts with an authentication error; `telemetryDeviceRateLimiter` is never reached.

### 4.4 Payment Webhook Endpoint
- **Pre-Signature Protection:** `webhookRateLimiter` is mounted before `PaymentService.handleWebhook`, protecting HMAC verification from CPU exhaustion.
- **Idempotency & Retries:** Gateway retries and duplicate events are handled downstream in SQL deduplication (`DUPLICATE_IGNORED`) without interference from the rate limiter.
- **Capacity:** 120 req/min/IP provides ample headroom for normal municipal webhook traffic while throttling floods.

### 4.5 Fixed-Window Semantics & Storage
- **Boundary Bursts:** Formally characterized and verified in Scenario 25. A burst of up to $2\times \text{limit}$ across the reset boundary is documented and expected for this $O(1)$ fixed window.
- **Store Size Metric:** `activeSize()` correctly counts unexpired keys (`now <= record.resetTime`), verified in Scenario 26.
- **Memory Cleanup:** `cleanup()` safely purges expired keys while leaving active counters untouched. Timer uses `.unref()` to avoid hanging process exit.

---

## 5. Independent Verification Test Results

All test suites were executed on `D:\project` without modifying any files or configurations:

| Test Suite / Command | Command Executed | Exit Code | Tests Passed | Tests Failed | Notes |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **TypeScript Build** | `npx tsc --noEmit` | **0** | N/A | 0 | 0 compile errors |
| **Rate Limiter Regression** | `npx tsx --test tests/rate-limiter.test.ts` | **0** | **27** | 0 | All 27 scenarios passed (102ms) |
| **Authentication & Deactivation** | `npx tsx --test tests/account-deactivation.test.ts` | **0** | **14** | 0 | All 14 tests passed |
| **Vehicle Tracking & Telemetry** | `npx tsx --test tests/vehicle-tracking.test.ts` | **0** | **34** | 0 | All 34 tests passed |
| **Payments & Webhooks** | `npx tsx --test tests/payments.test.ts` | **0** | **21** | 0 | All 21 tests passed |
| **Logging & PII Redaction** | `npx tsx --test tests/logging-redaction.test.ts` | **0** | **16** | 0 | All 16 tests passed |
| **Staging Prerequisites** | `npx tsx --test tests/staging-prerequisites.test.ts` | **0** | **17** | 0 | All 17 tests passed |
| **Full Regression Suite** | `npm test` | **0** | **309** | 0 | 88 suites, 309 tests passing |

---

## 6. Safety Invariant Affirmations

Throughout this audit, the following critical safety constraints were confirmed intact:
- `accountingPolicyConfirmed = false` maintained.
- `doorstepCashEnabled = false` maintained.
- `MOCK_GATEWAY` mock mode active.
- PostgreSQL RLS tenant isolation verified under unprivileged role `waste_app_user`.
- No cloud infrastructure or staging targets provisioned.
- No external databases, municipal networks, or Redis instances accessed.
- All testing performed exclusively using disposable local PostgreSQL instances.

---

## 7. Audit Recommendation

The Phase 9K.7E rate-limiter remediation is **APPROVED**.

Prior to staging deployment, the platform team should address the two minor documentation updates cataloged in **AUD-F01** and **AUD-F02** (updating report text to match the 10 req/1min implementation and `.trim().toLowerCase()` normalization). Multi-instance rate limiting remains properly tracked as an open requirement (GAP-04) pending infrastructure provisioning of a shared Redis instance.
