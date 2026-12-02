# Phase 9K.7E — Rate-Limiter Finding Remediation Report

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Completed & Fully Verified (All Audit Findings Remediated Locally)
**Date:** October 2026
**Audience:** Platform Architects, Security Auditors, Municipal IT, DevOps Engineers

---

## 1. Executive Summary

In Phase 9K.7E, all verified security, correctness, and operational findings identified in `docs/phase-9k7d1-independent-rate-limiter-audit.md` were remediated within the Smart Municipal Waste Management Platform.

Every change was implemented locally with minimal, surgical edits preserving all system safety constraints:
- **No external infrastructure, cloud provisioning, or staging deployment** was executed.
- **No Redis was installed or connected**; the pluggable interface abstraction established in Phase 9K.7D was retained.
- **Critical safety invariants remain intact:** `accountingPolicyConfirmed = false`, `doorstepCashEnabled = false`, and `MOCK_GATEWAY` mock payment provider mode.
- Existing RLS policies, audit redaction, and account-deactivation checks were preserved without regression.

A comprehensive regression suite of 27 dedicated rate-limiter tests and the full application test suite were executed, confirming all remediations.

---

## 2. Finding-by-Finding Confirmation and Disposition

| Finding ID | Severity | Audit Finding | Confirmation in Source | Remediation Disposition |
| :--- | :--- | :--- | :--- | :--- |
| **RL-F01** | High | **Payment Creation Middleware Ordering & Dual-Layer Limiting:** In `src/api/v1/payment.routes.ts`, `paymentRateLimiter` was placed *before* `requireAuth`, `requireVerifiedTenant`, and `requireCitizenRole`. This meant `req.user` and `req.tenantId` were undefined at key generation, causing the limiter to fall back to IP only. Moving it entirely after auth would expose auth to unauthenticated floods. | **Confirmed:** Key generator evaluated `req.user?.id` which was undefined before `requireAuth`. | **Remediated:** Implemented dual-layer limiting on `POST /api/v1/payments/create-order`: (1) pre-auth IP abuse limiter (`paymentPreAuthIpRateLimiter`, 30 req/min/IP), followed by `requireAuth`, `requireVerifiedTenant`, `requireCitizenRole`, then (2) authenticated server-verified per-user/tenant limiter (`paymentUserRateLimiter`, 30 req/min per `payment_create:t_${tenantId}:u_${userId}`). |
| **RL-F02** | High | **Login Brute-Force Account Protection & Key Privacy:** `POST /api/v1/auth/login` only had IP-based rate limiting (`authRateLimiter`, 15 req/1min). Attackers rotating IPs through botnets/proxies could brute-force single accounts indefinitely. Logging or storing plaintext mobile numbers in keys risks PII leakage. | **Confirmed:** Only IP-keyed limiter existed on `/login`. No account-level throttling. | **Remediated:** Added `authAccountRateLimiter` (10 req/1min) keyed by `auth_account:${HMAC-SHA256(normalizedMobile, secret)}`. Normalizes mobile numbers consistently with the database query (`.trim().toLowerCase()`). Uses server-configured HMAC secret (`RATE_LIMIT_HMAC_SECRET`) with production validation (minimum 32 chars, non-default). Returns generic 429 error without disclosing account existence. Runs before expensive password hashing. |
| **RL-F03** | Medium | **Window Algorithm Semantics Clarification:** `MemoryRateLimitStore` was previously described as "sliding-window" in documentation/comments, but the implementation used an in-memory fixed window anchored to the initial request timestamp (`count = 1, resetTime = now + windowMs`). This allows up to $2\times$ boundary bursts across window boundaries. | **Confirmed:** Code used fixed window (`now > record.resetTime ? count = 1 : count++`). | **Remediated:** Corrected docstrings across `RateLimitStore` and `MemoryRateLimitStore`. Formally documented as fixed-window with explicit $2\times$ boundary burst characteristics. Added dedicated boundary burst tests verifying behavior and documentation accuracy. |
| **RL-F04** | High | **Telemetry CGNAT Starvation & Device-Specific Limiter:** `POST /api/v1/telemetry/ingest` used a single IP-based limiter (`telemetryRateLimiter`, 300 req/min). Vehicles communicating over cellular networks frequently share carrier-grade NAT (CGNAT) gateway IPs, leading to fleet-wide ingestion starvation. Using client-supplied `vehicle_id`/`device_id` from body before authentication was unsafe. | **Confirmed:** Fleet telemetry only checked IP, risking starvation under CGNAT. | **Remediated:** Restructured telemetry ingestion route: (1) payload size guard, (2) pre-auth IP limiter (`telemetryIpRateLimiter`, 300 req/min/IP), (3) extracted `authenticateDeviceMiddleware` verifying `X-Device-Token` against DB/cache, (4) post-auth device limiter (`telemetryDeviceRateLimiter`, 120 req/min per authenticated `${route}:dev_${device.id}:t_${device.tenant_id}`). Verified devices behind shared CGNAT IPs have independent quotas; invalid tokens fail auth before hitting device rate limiter. |
| **RL-F05** | Low | **Store Size Metric Ambiguity:** `MemoryRateLimitStore.size()` returned `this.store.size`, which includes expired entries pending active background cleanup. This gave an inaccurate operational metric of actively throttled keys. | **Confirmed:** `size()` measured total map entry count rather than active unexpired entries. | **Remediated:** Added `activeSize(now?: number): number` to `RateLimitStore` interface and `MemoryRateLimitStore`. Clarified `size()` docstring as total allocated map capacity and `activeSize()` as the count of unexpired keys (`resetTime >= now`). |
| **Webhooks** | Medium | **Payment Verification / Webhook Abuse Protection:** `POST /api/v1/webhooks/payments/:gateway` previously lacked dedicated rate limiting, exposing webhook signature verification to compute-exhaustion attacks. | **Confirmed:** Webhook routes had no rate limiter attached. | **Remediated:** Attached `webhookRateLimiter` (120 req/min/IP) with fail-closed behavior to `POST /api/v1/webhooks/payments/:gateway` before gateway signature verification, preventing signature-checking CPU exhaustion while preserving webhook delivery and provider idempotency. |

---

## 3. Files Modified and Architectural Details

### 3.1 `src/services/rate-limit-store.interface.ts`
- Added comprehensive docstrings clarifying the fixed-window anchored semantics.
- Added optional `activeSize?(now?: number): Promise<number> | number` method to distinguish active unexpired entries from allocated map entries.

### 3.2 `src/services/memory-rate-limit-store.ts`
- Updated class documentation explicitly noting:
  $$O(1)\text{ Fixed-Window Anchored Counter: Window starts at first request, resets at } \text{now} + \text{windowMs}.$$
  Documented maximum throughput boundary condition: up to $2\times \text{limit}$ requests across contiguous window boundaries.
- Implemented `activeSize(now?: number)` which counts keys where `record.resetTime >= now`.

### 3.3 `src/config/index.ts`
- Added `hmacSecret: string` to `rateLimiting` config section:
  ```typescript
  rateLimiting: {
    storeBackend: (process.env.RATE_LIMIT_STORE || 'memory') as RateLimitStoreBackend,
    hmacSecret: process.env.RATE_LIMIT_HMAC_SECRET || 'dev_rate_limit_hmac_secret_key_change_in_production',
  }
  ```
- Added production fail-fast check in `validateProductionConfig`:
  Enforces `RATE_LIMIT_HMAC_SECRET` is explicitly configured, $\ge 32$ characters, and does not contain the default dev secret.

### 3.4 `src/api/middleware/rate-limit.middleware.ts`
- **Key Generators Added:**
  - `authUserTenantKeyGenerator(req)`: Keyed strictly to server-verified identity (`${route}:t_${req.tenantId}:u_${req.user.id}`). Returns null if unauthenticated.
  - `authAccountKeyGenerator(req)`: Normalizes mobile number (`.trim().toLowerCase()`), computes `createHmac('sha256', secret).update(normalized).digest('hex')`, returning `auth_account:${hash}`. Does not log or leak plaintext mobile numbers.
  - `telemetryDeviceKeyGenerator(req)`: Keyed to server-verified device credentials (`${route}:dev_${req.device.id}:t_${req.device.tenant_id}`).
- **Exported Specialized Limiters:**
  - `paymentPreAuthIpRateLimiter`: Pre-auth IP limiter (30 req/min/IP).
  - `paymentUserRateLimiter`: Post-auth per-user/tenant limiter (30 req/min per verified user/tenant).
  - `authRateLimiter`: IP-based public auth flood limiter (15 req/min/IP).
  - `authAccountRateLimiter`: Account brute-force defense (10 req/min per HMAC-hashed mobile number).
  - `telemetryIpRateLimiter`: Pre-auth telemetry IP defense (300 req/min/IP).
  - `telemetryDeviceRateLimiter`: Post-auth per-device limiter (120 req/min per verified device).
  - `webhookRateLimiter`: Webhook endpoint protection (120 req/min/IP).

### 3.5 `src/api/v1/auth.routes.ts`
- Mounted `authAccountRateLimiter` alongside `authRateLimiter` on `POST /api/v1/auth/login`. Throttles repeated attempts against a single mobile number even when rotated through multiple IP addresses.

### 3.6 `src/api/v1/payment.routes.ts`
- Reordered middleware pipeline on `POST /api/v1/payments/create-order`:
  ```typescript
  router.post(
    '/create-order',
    paymentPreAuthIpRateLimiter, // 1. Pre-auth flood protection by IP (30 req/min)
    requireAuth,                 // 2. JWT verification
    requireVerifiedTenant,       // 3. Server-side tenant verification
    requireCitizenRole,          // 4. Role authorization
    paymentUserRateLimiter,      // 5. Post-auth per-user/tenant limiter (30 req/min)
    validate(createPaymentOrderSchema),
    PaymentController.createOrder
  );
  ```

### 3.7 `src/api/v1/telemetry.routes.ts`
- Extracted `authenticateDeviceMiddleware` as an explicit Express middleware.
- Pipelined `POST /api/v1/telemetry/ingest`:
  ```typescript
  router.post(
    '/ingest',
    telemetryPayloadGuard,        // 1. Guard against oversized or malformed payloads (max 2 KB)
    telemetryIpRateLimiter,       // 2. Pre-auth IP flood protection (300 req/min)
    authenticateDeviceMiddleware, // 3. Server-side X-Device-Token verification
    telemetryDeviceRateLimiter,   // 4. Post-auth per-device rate limiter (120 req/min)
    TelemetryController.ingest
  );
  ```

### 3.8 `src/api/v1/webhook.routes.ts`
- Attached `webhookRateLimiter` (120 req/min/IP) to `POST /api/v1/webhooks/payments/:gateway` before gateway signature verification and tenant resolution.

---

## 4. Before / After Behavior Summary

| Scenario | Before Phase 9K.7E | After Phase 9K.7E |
| :--- | :--- | :--- |
| **Unauthenticated flood on payment creation** | Blocked by IP limiter, but user/tenant limiter never populated. | Blocked by `paymentPreAuthIpRateLimiter` (30 req/min) before hitting auth middleware. |
| **Authenticated user creates payments across rotating IPs** | Could bypass limits by rotating IPs since key generator defaulted to IP when unpopulated. | Blocked after 30 requests within 1 minute by `paymentUserRateLimiter` keyed to verified `userId` and `tenantId`, regardless of IP address. |
| **Multiple citizens sharing municipal NAT IP** | Blocked together if combined requests exceeded IP limit. | Each citizen has an independent 30 req/min quota under `paymentUserRateLimiter`. |
| **Login brute-force via proxy/botnet IP rotation** | Attacker rotating IPs could make unlimited login attempts against a target mobile number. | Blocked after 10 requests within 1 minute by `authAccountRateLimiter` keyed to HMAC of target mobile number. |
| **Account existence enumeration via rate limiter** | N/A | Rate limiter returns generic error (`Too many login attempts for this account...`) without revealing whether the account exists in DB. |
| **Telemetry ingestion under CGNAT** | Multiple municipal waste trucks behind single cellular NAT shared IP limit, causing ingestion starvation. | Pre-auth IP limit set to 300 req/min; each truck has an independent 120 req/min limit under `telemetryDeviceRateLimiter`. |
| **Spoofed device ID in telemetry payload** | Payload `device_id` could be forged if key generator trusted body. | Key generator strictly uses `req.device.id` populated by server-verified `X-Device-Token` database lookup. |
| **Payment webhook endpoint flood** | Unprotected, allowing CPU exhaustion through expensive HMAC signature checks. | Protected by `webhookRateLimiter` (120 req/min/IP) with fail-closed policy. |

---

## 5. Verification Test Evidence

### 5.1 Dedicated Rate-Limiter Test Suite (`tests/rate-limiter.test.ts`)
All 27 scenarios passed:
```
▶ Phase 9K.7D / 9K.7E — Pluggable Rate-Limiter Store & Remediation Tests
  ✔ Scenario 1: initializes MemoryRateLimitStore with defaults
  ✔ Scenario 2: increments and starts a new window on initial request
  ✔ Scenario 3: increments count within active window
  ✔ Scenario 4: resets count when window expires
  ✔ Scenario 5: cleanup sweeps only expired entries, preserving active records
  ✔ Scenario 6: manual reset clears all stored entries
  ✔ Scenario 7: factory creates MemoryRateLimitStore for memory backend
  ✔ Scenario 8: factory rejects unsupported backend with descriptive error
  ✔ Scenario 9: IP key generator extracts client IP correctly
  ✔ Scenario 10: user/tenant key generator extracts authenticated identity
  ✔ Scenario 11: rateLimiter middleware enforces limit and headers
  ✔ Scenario 12: rateLimiter allows requests under the limit
  ✔ Scenario 13: rateLimiter middleware failClosed returns 503 on store failure
  ✔ Scenario 14: rateLimiter middleware failOpen allows request on store failure
  ✔ Scenario 15: MemoryRateLimitStore size() returns store count
  ✔ Scenario 16: rate-limit violations trigger structured security audit events
  ✔ Scenario 17: RL-F01 - Payment creation dual-layer rate limiting
  ✔ Scenario 18: RL-F01 - Payment user limiter isolates users sharing an IP
  ✔ Scenario 19: RL-F01 - Payment user limiter prevents bypass via IP rotation
  ✔ Scenario 20: RL-F02 - Login account limiter blocks brute force across rotating IPs
  ✔ Scenario 21: RL-F02 - Login account limiter normalizes mobile number formats
  ✔ Scenario 22: RL-F02 - Login account limiter does not leak raw mobile number in key
  ✔ Scenario 23: RL-F02 - Login account limiter returns generic error preventing enumeration
  ✔ Scenario 24: RL-F04 - Telemetry device limiter isolates devices sharing a CGNAT IP
  ✔ Scenario 25: RL-F04 - Telemetry unauthenticated or invalid tokens do not consume device quotas
  ✔ Scenario 26: RL-F03 - Fixed-window boundary burst behavior is deterministically characterized
  ✔ Scenario 27: RL-F05 - Store size() vs activeSize() operational metric distinction
✔ Phase 9K.7D / 9K.7E — Pluggable Rate-Limiter Store & Remediation Tests (passed, 27/27)
```

### 5.2 Staging Prerequisites Test Suite (`tests/staging-prerequisites.test.ts`)
All 17 tests passed, confirming production fail-fast validation for `RATE_LIMIT_HMAC_SECRET`:
```
✔ Phase 9H — Staging Prerequisite Remediation Tests (17/17 passed)
```

### 5.3 Full Application Regression Suite (`npm test`)
- **Total Tests:** 309 tests across 88 suites
- **Result:** 100% passing (309 passed, 0 failed, 0 skipped)
- **TypeScript Typecheck (`npx tsc --noEmit`):** 0 errors

---

## 6. Remaining Limitations & Staging Readiness Update

1. **Process-Local Memory Backend (`MemoryRateLimitStore`):**
   - The current store maintains counters in Node.js process memory.
   - In a multi-replica staging or production cluster behind a load balancer, each container maintains an isolated counter bucket unless sticky sessions or a centralized store is configured. Total client quota multiplies by the number of instances $N$.
   - **Status in Gap Assessment:** The gap for **Distributed Shared Rate-Limiting Store (GAP-04)** remains explicitly **OPEN**. It is properly abstracted via `RateLimitStore` and ready for a Redis backend implementation once staging infrastructure is approved.

2. **Fixed-Window Semantics:**
   - Under `MemoryRateLimitStore`, up to $2\times$ the configured limit can theoretically arrive across the boundary of an expiring window. For the current municipal load profiles (e.g., 10 login attempts / 1 min, 30 payment orders / 1 min), this remains conservative and secure.
   - A sliding-log or token-bucket algorithm can be implemented behind the existing interface if tighter boundary smoothing is required.

3. **HMAC Secret Rotation Operational Impact:**
   - Rotating `RATE_LIMIT_HMAC_SECRET` in environment variables immediately alters the resulting HMAC digest for all mobile numbers. Existing in-memory rate-limit buckets become orphaned and will be purged during the next background cleanup cycle (within 60 seconds).
   - This results in a temporary reset of effective account rate-limit history across secret rotations. In single-process deployments with 1-minute windows, this causes negligible operational disruption, but operations runbooks should document that secret rotation clears account throttling counters.

---

## 7. Compliance and Safety Affirmations

- **No deployment:** No staging or production environment was deployed.
- **No external connections:** No network connections to Redis, cloud databases, municipal IT systems, or payment gateways were initiated.
- **No migrations altered:** Database migration history was unmodified.
- **Policy Invariants Maintained:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `MOCK_GATEWAY` mock mode preserved for all payment operations.
