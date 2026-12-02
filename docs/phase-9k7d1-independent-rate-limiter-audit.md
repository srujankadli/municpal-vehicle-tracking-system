# Phase 9K.7D.1 — Independent Rate-Limiter Security and Regression Audit Report

**Date:** 2026-10-19
**Auditor:** Independent Security & Architecture Review Agent
**Target Repository:** `D:\project` (Smart Municipal Waste Management Platform)
**Execution Mode:** Inspection and Testing Only (Zero modifications to application code, tests, configuration, or database)
**Policy Invariants Preserved:**
- `accountingPolicyConfirmed = false`
- `doorstepCashEnabled = false`
- `MOCK_GATEWAY = active`
- No cloud provisioning, no external connections, no Redis dependencies installed.

---

## 1. Executive Summary & Verdict

### Verdict: **CONDITIONAL PASS**

The Phase 9K.7D rate-limiter refactor successfully established a modular, pluggable storage interface (`RateLimitStore`), a high-performance in-memory implementation (`MemoryRateLimitStore`), a fail-fast backend factory (`resolveRateLimitStore`), and robust fail-closed error handling on security-sensitive routes. All 297 automated tests across 88 test suites (including 16 dedicated rate-limiter tests) pass cleanly without regression.

However, an independent end-to-end security inspection identified critical keying and architectural risks:
1. **Critical:** On `POST /api/v1/payments/create-order`, the rate limiter is mounted **before** authentication and tenant verification middleware. As a result, `req.user` and `req.tenant` are always `undefined` when the key is generated, collapsing the rate-limit dimension strictly to client IP. This allows unauthenticated attackers to cause IP-wide Denial of Service (DoS) for legitimate citizens sharing an IP address, while allowing attackers who rotate IPs to bypass per-user order creation limits entirely.
2. **High:** Authentication endpoint `POST /api/v1/auth/login` is limited solely by IP (15 req/60s). An attacker using distributed IP proxies can brute-force a single user's mobile number/credentials without triggering rate limiting.
3. **Medium:** The store implements a **fixed window anchored to first request** rather than a true sliding window, allowing double-limit burst traffic ($2 \times \text{limit}$) across the window expiration boundary.
4. **Medium:** Telemetry ingestion (`POST /api/v1/telemetry/ingest`) is limited by IP (150 req/60s). In municipal fleets operating behind cellular Carrier-Grade NAT (CGNAT), multiple vehicle trackers will share a single egress IP, risking false-positive throttling of mission-critical vehicle telematics.

Remediation must be performed in Phase 9K.7E before staging deployment. Until a shared store (e.g., Redis) is implemented, **distributed rate limiting is explicitly unsupported**.

---

## 2. Inspected Artifacts and Code Paths

The following source, configuration, test, and documentation files were completely read and analyzed:

### Storage Abstraction and Core Middleware
- `src/services/rate-limit-store.interface.ts`: Interface definitions for `RateLimitRecord` and `RateLimitStore` (`increment`, `reset`, `cleanup`, `size`).
- `src/services/memory-rate-limit-store.ts`: In-memory window store with atomic map mutations and unreferenced background cleanup timer.
- `src/services/rate-limit-store.factory.ts`: Store factory enforcing `SUPPORTED_RATE_LIMIT_BACKENDS = ['memory']` and startup validation.
- `src/api/middleware/rate-limit.middleware.ts`: `createRateLimiter`, `defaultKeyGenerator`, pre-configured limiter instances (`authRateLimiter`, `telemetryRateLimiter`, `paymentRateLimiter`), headers injection (`X-RateLimit-*`), and `failClosed` 503 error handling.

### Configuration, Bootstrap, and Application Entrypoints
- `src/config/index.ts`: Rate-limiting configuration (`storeBackend`, `windowMs`, `maxRequests`, `cleanupIntervalMs`), proxy trust configuration (`trustProxyHops`), and `validateProductionConfig`.
- `src/app.ts`: Express application setup, `app.set('trust proxy', config.trustProxyHops)`, middleware mounting order.
- `src/index.ts`: HTTP server initialization, environment validation, startup logging.

### Route Definitions and Domain Middleware
- `src/api/v1/auth.routes.ts`: `POST /login`, `POST /refresh-token`, `POST /logout`.
- `src/api/v1/payment.routes.ts`: `POST /create-order`, `POST /verify`, `GET /history`, `GET /status/:paymentId`.
- `src/api/v1/telemetry.routes.ts`: `POST /ingest`, `GET /vehicle/:vehicleId/latest`, `GET /live-map`.
- `src/api/v1/driver-portal.routes.ts`: Driver portal routes and interaction with cash collection.
- `src/services/cash-payment.service.ts`: Cash payment workflow with independent DB-backed driver rate limit (2-second interval, 5 pending payments cap).
- `src/api/middleware/auth.middleware.ts`: JWT verification, user deactivation checks, `req.user` injection.
- `src/api/middleware/tenant.middleware.ts`: Tenant verification, `req.tenant` injection.
- `src/api/middleware/error.middleware.ts`: Global error handler, response sanitization, request ID tracing.
- `src/utils/audit-logger.ts` & `src/utils/logger.ts`: Security audit events (`RATE_LIMIT_EXCEEDED`, `SYSTEM_SECURITY_ERROR`), PII redaction.

### Test Suites and Previous Reports
- `tests/rate-limiter.test.ts`: 16 unit and integration tests covering factory, store, middleware, fail-closed behavior, and headers.
- `tests/security-audit.test.ts`: 26 security audit logging tests.
- `tests/logging-redaction.test.ts`: 16 structured JSON logging and redaction tests.
- `docs/phase-9k7d-rate-limiter-storage-refactor.md`: Previous phase implementation report.
- `docs/phase-9k6-staging-readiness-gap-assessment.md`: Staging readiness baseline.

---

## 3. Findings Matrix

| Finding ID | Severity | Category | Description | Affected Locations | Status |
|---|---|---|---|---|---|
| **RL-F01** | **Critical** | Security / Key Design | Rate limiter mounted before authentication on payment order creation; user and tenant contexts are undefined in key | `src/api/v1/payment.routes.ts:38-44`<br>`src/api/middleware/rate-limit.middleware.ts:25-34` | Open |
| **RL-F02** | **High** | Security / Brute Force | Authentication login endpoint lacks per-identity (mobile number/account) limiting, enabling distributed brute-force attacks | `src/api/v1/auth.routes.ts:26-30`<br>`src/api/middleware/rate-limit.middleware.ts:167-173` | Open |
| **RL-F03** | **Medium** | Architecture / Throttling | Fixed-window semantics permit $2 \times \text{limit}$ burst across window expiration boundary | `src/services/memory-rate-limit-store.ts:44-59` | Open |
| **RL-F04** | **Medium** | Operations / Reliability | Telemetry ingestion rate limit is keyed strictly on IP, risking starvation of GPS trackers behind cellular CGNAT gateways | `src/api/v1/telemetry.routes.ts:18-24`<br>`src/api/middleware/rate-limit.middleware.ts:182-188` | Open |
| **RL-F05** | **Low** | Diagnostics | `store.size()` returns stale/expired keys prior to cleanup sweep, skewing administrative metric accuracy | `src/services/memory-rate-limit-store.ts:69-71` | Open |
| **RL-INFO1**| **Informational**| Deployment | In-memory store does not share state across multiple processes; distributed rate limiting is unsupported | `src/services/memory-rate-limit-store.ts`<br>`src/services/rate-limit-store.factory.ts` | Verified by Design |

---

## 4. Detailed Findings and Evidence

### RL-F01: Middleware Ordering Inversion on Payment Order Creation (CRITICAL)
- **Code Reference:** `src/api/v1/payment.routes.ts`, lines 38-44:
  ```typescript
  router.post(
      '/create-order',
      paymentRateLimiter,
      requireAuth,
      requireVerifiedTenant,
      validateBody(createPaymentOrderSchema),
      // ...
  );
  ```
- **Code Reference:** `src/api/middleware/rate-limit.middleware.ts`, lines 25-34:
  ```typescript
  export const defaultKeyGenerator = (req: Request): string => {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const route = req.baseUrl ? `${req.baseUrl}${req.path}` : req.path;
      const tenantId = (req as any).tenant?.id || (req as any).user?.tenantId;
      const userId = (req as any).user?.id;

      if (tenantId && userId) {
          return `${route}:${ip}:t_${tenantId}:u_${userId}`;
      }
      return `${route}:${ip}`;
  };
  ```
- **Vulnerability Mechanism:**
  When a request arrives at `POST /api/v1/payments/create-order`, Express executes `paymentRateLimiter` first. Because `requireAuth` and `requireVerifiedTenant` have not yet executed, `req.user` and `req.tenant` are `undefined`. The key generator falls back to `${route}:${ip}`.
- **Security Impact:**
  1. **Denial of Service for Shared IPs:** Multiple legitimate citizens operating from a municipal kiosk, public Wi-Fi, or office network share the single 30 req/min bucket. An unauthenticated attacker sending 30 rapid requests to `/create-order` blocks all authentic users on that IP from creating payment orders.
  2. **Bypass of Per-User Rate Limiting:** A malicious authenticated user can rotate IP addresses (or use proxies) to create unlimited payment orders, bypassing the intended limit because the key contains no user ID.

---

### RL-F02: Lack of Per-Identity Limiting on Login (HIGH)
- **Code Reference:** `src/api/v1/auth.routes.ts`, lines 26-30:
  ```typescript
  router.post(
      '/login',
      authRateLimiter,
      validateBody(loginSchema),
      async (req: Request, res: Response, next: NextFunction) => { ... }
  );
  ```
- **Vulnerability Mechanism:**
  `authRateLimiter` applies a limit of 15 requests per 60 seconds keyed strictly by IP (`/api/v1/auth/login:${ip}`). An attacker attempting to brute-force or credential-stuff a specific citizen or administrator account can distribute login requests across a residential proxy pool or botnet. Because no two requests need originate from the same IP, the rate limiter never triggers, and the victim account can be targeted thousands of times per minute.
- **Security Impact:**
  Failure to limit login attempts per target identifier (`mobileNumber`) creates a severe password brute-force and credential stuffing exposure.

---

### RL-F03: Fixed-Window Boundary Burst Doubling (MEDIUM)
- **Code Reference:** `src/services/memory-rate-limit-store.ts`, lines 44-59:
  ```typescript
  let record = this.store.get(key);
  if (!record || now > record.resetTime) {
      record = {
          count: 1,
          resetTime: now + windowMs,
      };
      this.store.set(key, record);
      return { totalHits: 1, resetTime: record.resetTime };
  }
  record.count += 1;
  return { totalHits: record.count, resetTime: record.resetTime };
  ```
- **Analysis:**
  The store creates a fixed window expiring at `now + windowMs` upon the first request. It does not slide with incoming requests.
- **Scenario:**
  With `windowMs = 60,000` (60s) and `maxRequests = 30`:
  - At $t = 59.9\text{s}$, client sends 30 requests $\rightarrow$ All 30 pass.
  - At $t = 60.1\text{s}$, `now > record.resetTime`, so a new window begins.
  - At $t = 60.1\text{s}$, client sends another 30 requests $\rightarrow$ All 30 pass.
  - **Result:** 60 requests are accepted within an interval of 200 milliseconds ($2 \times \text{limit}$).
- **Impact:**
  While acceptable for basic DoS protection, sensitive endpoints (such as payment processing) may experience burst overloads twice the configured rate.

---

### RL-F04: Telemetry Carrier-Grade NAT (CGNAT) Contention (MEDIUM)
- **Code Reference:** `src/api/v1/telemetry.routes.ts`, lines 18-24:
  ```typescript
  router.post(
      '/ingest',
      telemetryRateLimiter,
      validateBody(telemetryIngestSchema),
      // ...
  );
  ```
- **Analysis:**
  `telemetryRateLimiter` enforces 150 requests per 60 seconds per IP.
- **Operational Reality:**
  In municipal waste operations, vehicle GPS trackers, onboard computers, and driver mobile apps connect over cellular data networks. Most cellular operators route IoT devices through Carrier-Grade NAT (CGNAT) gateways with shared public IP addresses.
- **Impact:**
  If 10 municipal collection trucks in a city district share an APN egress IP and transmit location updates every 3 seconds (200 requests/minute total), `telemetryRateLimiter` will throttle 50 legitimate telemetry pings per minute, degrading real-time vehicle tracking.

---

### RL-F05: Store `size()` Metric Skew (LOW)
- **Code Reference:** `src/services/memory-rate-limit-store.ts`, lines 69-71:
  ```typescript
  async size(): Promise<number> {
      return this.store.size;
  }
  ```
- **Analysis:**
  The Map `this.store` contains all keys that have not yet been swept by the 5-minute periodic `cleanup()` interval. Any query to `size()` reflects both active and expired keys. While functionally harmless to request handling (expired keys are reset on access), operational metrics reporting `store.size()` will overestimate active tracking volume.

---

### RL-INFO1: Multi-Instance Distributed Rate Limiting Unsupported (INFORMATIONAL)
- **Verification:**
  `src/services/rate-limit-store.factory.ts` explicitly rejects any backend other than `'memory'` with `[RATE_LIMIT_CONFIG_ERROR]`. If multiple Node.js processes are launched behind a load balancer, each process will maintain its own independent in-memory map. An attacker with 3 backend instances could issue $3 \times \text{limit}$ requests. Distributed rate limiting requires a centralized store (such as Redis), which is intentionally deferred to Phase 9K.7E.

---

## 5. Route-by-Route Keying and Middleware-Order Assessment

| Route | Method | Rate Limiter | Middleware Pipeline Order | Key Components (Actual) | Intended Limiting Dimension | Bypass Possible? | Risk Evaluation |
|---|---|---|---|---|---|---|---|
| `/api/v1/auth/login` | POST | `authRateLimiter`<br>(15 / 60s) | `rateLimiter` $\rightarrow$ `validateBody` $\rightarrow$ handler | `/api/v1/auth/login:${ip}` | IP & Target Account | **Yes** (IP rotation bypasses target account protection) | **High** (Credential brute force) |
| `/api/v1/auth/refresh-token` | POST | `authRateLimiter`<br>(15 / 60s) | `rateLimiter` $\rightarrow$ `validateBody` $\rightarrow$ handler | `/api/v1/auth/refresh-token:${ip}` | IP | Minor (requires valid refresh token) | Acceptable |
| `/api/v1/auth/logout` | POST | `authRateLimiter`<br>(15 / 60s) | `rateLimiter` $\rightarrow$ `requireAuth` $\rightarrow$ handler | `/api/v1/auth/logout:${ip}` | IP / Authenticated User | Minor (unauthenticated calls blocked after limiter) | Low |
| `/api/v1/payments/create-order` | POST | `paymentRateLimiter`<br>(30 / 60s) | **`rateLimiter`** $\rightarrow$ `requireAuth` $\rightarrow$ `requireVerifiedTenant` $\rightarrow$ `validateBody` | `/api/v1/payments/create-order:${ip}` *(user & tenant are undefined)* | User & Tenant | **Yes** (IP rotation bypasses per-user limit; unauth IP DoS possible) | **Critical** (Tenant/User isolation failure) |
| `/api/v1/payments/verify` | POST | None | `requireAuth` $\rightarrow$ `requireVerifiedTenant` $\rightarrow$ `validateBody` | N/A | User & Payment ID | N/A (Protected by payment gateway state & idempotency) | Medium (Should be rate limited) |
| `/api/v1/payments/history` | GET | None | `requireAuth` $\rightarrow$ `requireVerifiedTenant` $\rightarrow$ handler | N/A | User & Tenant | N/A | Low (Standard pagination applies) |
| `/api/v1/telemetry/ingest` | POST | `telemetryRateLimiter`<br>(150 / 60s) | `rateLimiter` $\rightarrow$ `validateBody` $\rightarrow$ handler | `/api/v1/telemetry/ingest:${ip}` | Device / Vehicle ID | **Yes** (CGNAT false positives; rotation bypass) | **Medium** (Fleet telemetry degradation) |
| `/api/v1/telemetry/vehicle/:id/latest` | GET | None | `requireAuth` $\rightarrow$ handler | N/A | User / Tenant | N/A | Low |
| `/api/v1/telemetry/live-map` | GET | None | `requireAuth` $\rightarrow$ handler | N/A | User / Tenant | N/A | Low |
| `/api/v1/driver-portal/cash-collections` | POST | None (Middleware)<br>DB-backed (Service) | `requireAuth` $\rightarrow$ `requireRole(['driver'])` $\rightarrow$ `cashPaymentService` | DB-level: `driver_id` (2s cooldown, 5 pending cap) | Authenticated Driver | **No** (Database transaction enforced) | **Secure** (Strongest implementation in codebase) |

---

## 6. Store Correctness and Failure Handling Assessment

### 6.1 Store Correctness
- **Window Boundary Behavior:** When `now > record.resetTime`, the store immediately resets `record.count = 1` and updates `record.resetTime = now + windowMs`.
- **Concurrency in Single Process:** Node.js runs an event-driven, single-threaded JavaScript execution model. The synchronous operations inside `MemoryRateLimitStore.increment()` (Map lookup, count arithmetic, and Map write) execute without asynchronous interleaving or race conditions within a single process.
- **Memory Growth & Leak Prevention:**
  The `MemoryRateLimitStore` schedules a recurring cleanup timer (`cleanupIntervalMs`, default 5 minutes):
  ```typescript
  this.cleanupTimer = setInterval(() => {
      this.cleanup();
  }, cleanupIntervalMs);
  if (this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
  }
  ```
  Calling `.unref()` ensures the timer does not hold the Node.js event loop open during graceful shutdown or CLI test runs. `cleanup()` iterates over `this.store.entries()` and deletes only keys where `now > record.resetTime`, preserving all active counters.
- **Process Restart Behavior:** All in-memory rate-limit records are wiped on process restart. Active counters reset to 0.

### 6.2 Failure Handling & Fail-Closed Behavior
- **Security Policy:**
  In `src/api/middleware/rate-limit.middleware.ts`, `createRateLimiter` accepts `failClosed: boolean` (default: `true` for security-sensitive limiters: `authRateLimiter`, `paymentRateLimiter`, `telemetryRateLimiter`).
- **Store Error Trap:**
  ```typescript
  try {
      record = await store.increment(key, windowMs);
  } catch (err: any) {
      logger.error('Rate limit store error', {
          error: err.message,
          path: req.path,
          ip: req.ip,
          failClosed,
      });

      if (failClosed) {
          auditLogger.logSecurityEvent({
              eventType: 'SYSTEM_SECURITY_ERROR',
              severity: 'HIGH',
              details: {
                  reason: 'Rate limit store failure — request blocked (fail-closed)',
                  error: err.message,
                  path: req.path,
              },
          });
          return res.status(503).json({
              success: false,
              error: {
                  code: 'RATE_LIMIT_SERVICE_UNAVAILABLE',
                  message: 'Security validation temporarily unavailable',
              },
          });
      }
      return next();
  }
  ```
- **Auditing & Logging Safety:**
  When a store failure occurs:
  1. A structured error log is recorded via `logger.error()`.
  2. A `SYSTEM_SECURITY_ERROR` audit record is generated via `auditLogger.logSecurityEvent()`.
  3. The response returns HTTP 503 `RATE_LIMIT_SERVICE_UNAVAILABLE` without exposing internal stack traces, DB credentials, or memory pointers.
  4. Tested and confirmed in `tests/rate-limiter.test.ts` ("should block requests when failClosed is true").

---

## 7. Backend Configuration & Factory Validation

### 7.1 Backend Whitelisting
`src/services/rate-limit-store.factory.ts` establishes:
```typescript
export const SUPPORTED_RATE_LIMIT_BACKENDS: RateLimitBackendType[] = ['memory'];
```
Any attempt to specify `RATE_LIMIT_STORE=redis`, `RATE_LIMIT_STORE=memcached`, or any unknown string throws a synchronous `Error`:
```
[RATE_LIMIT_CONFIG_ERROR] Unsupported rate-limit store backend: "redis". Supported backends: memory
```

### 7.2 Startup & Production Config Validation
In `src/config/index.ts`:
```typescript
export function validateProductionConfig(): void {
    // ...
    const supportedBackends = ['memory'];
    if (!supportedBackends.includes(config.rateLimiting.storeBackend)) {
        errors.push(
            `Unsupported rateLimiting.storeBackend: "${config.rateLimiting.storeBackend}". ` +
            `Must be one of: ${supportedBackends.join(', ')}`
        );
    }
}
```
If an invalid backend is configured in production, `validateProductionConfig()` collects the error and throws during server bootstrap in `src/index.ts`, preventing unvalidated servers from binding to the network.

---

## 8. Test and Regression Verification

All tests were executed against the unmodified codebase in `D:\project`. No application code, test files, or configurations were modified.

### 8.1 TypeScript Build Check
- **Command:** `npx tsc --noEmit`
- **Exit Code:** 0
- **Result:** Zero compile errors, strict type checking passed.

### 8.2 Focused Rate-Limiter Test Suite
- **Command:** `npx jest tests/rate-limiter.test.ts`
- **Exit Code:** 0
- **Summary:** 1 suite passed, 16 tests passed, 0 failed.
- **Coverage Areas Tested:**
  - In-memory store counter increments and window expiry.
  - Expired key removal during cleanup.
  - Active key preservation during cleanup.
  - Store reset functionality.
  - Key generator fallback logic.
  - Rate limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`).
  - HTTP 429 `RATE_LIMIT_EXCEEDED` enforcement and audit logging.
  - Fail-closed HTTP 503 behavior on store error.
  - Factory backend validation and rejection of unsupported stores.

### 8.3 Security Audit and Redaction Regression Suites
- **Command:** `npx jest tests/security-audit.test.ts`
  - **Exit Code:** 0
  - **Summary:** 1 suite passed, 26 tests passed, 0 failed.
- **Command:** `npx jest tests/logging-redaction.test.ts`
  - **Exit Code:** 0
  - **Summary:** 1 suite passed, 16 tests passed, 0 failed.

### 8.4 Full Project Regression Test Run
- **Command:** `npm test`
- **Exit Code:** 0
- **Summary:** 88 test suites passed, 297 tests passed, 0 failed.
- **Pass Rate:** 100%

---

## 9. Prioritized Remediation Plan (Phase 9K.7E)

The following remediations are ordered from the smallest, safest change to broader architectural enhancements:

### Step 1: Re-order Middleware on Payment Routes (Immediate / Safe)
- **Target:** `src/api/v1/payment.routes.ts`
- **Change:** Position `requireAuth` and `requireVerifiedTenant` **before** `paymentRateLimiter`:
  ```typescript
  router.post(
      '/create-order',
      requireAuth,
      requireVerifiedTenant,
      paymentRateLimiter,
      validateBody(createPaymentOrderSchema),
      // ...
  );
  ```
- **Benefit:** `defaultKeyGenerator` will now receive valid `req.user.id` and `req.tenant.id`, generating the correct key `${route}:${ip}:t_${tenantId}:u_${userId}`. This immediately eliminates the shared-IP DoS vulnerability and prevents per-user payment rate limit bypasses.

### Step 2: Implement Per-Identifier (Mobile Number) Limiter on Auth Routes
- **Target:** `src/api/v1/auth.routes.ts`
- **Change:** Add a secondary rate limiter or composite key generator on `POST /login` that extracts sanitized `req.body.mobileNumber`.
  - Limit 1: IP-based (e.g., 30 req/min per IP to prevent network flooding).
  - Limit 2: Account-based (e.g., 5 failed attempts per 15 min per mobile number to prevent targeted brute-force).
- **Benefit:** Stops distributed brute-force attacks across rotating proxies.

### Step 3: Implement Device-Keyed Rate Limiting for Telemetry
- **Target:** `src/api/v1/telemetry.routes.ts`
- **Change:** Inspect incoming payload for `vehicle_id` or hardware `device_id` (or mutual TLS / API key), and key telemetry rate limits by `device_id` rather than raw cellular CGNAT IP.
- **Benefit:** Protects municipal fleets from false-positive throttling when operating under shared APN carrier networks.

### Step 4: Add Rate Limiting to Payment Verification
- **Target:** `src/api/v1/payment.routes.ts`
- **Change:** Attach `paymentRateLimiter` (or a dedicated `paymentVerifyRateLimiter`) to `POST /api/v1/payments/verify`.
- **Benefit:** Defends payment verification against automated transaction probing.

### Step 5: Implement Redis / Distributed Store (Deferred to Multi-Instance Staging)
- **Target:** `src/services/redis-rate-limit-store.ts` (new)
- **Requirement:** Provision Redis cluster, implement `RateLimitStore` with Redis atomic lua scripts or Redis cell, add integration tests with disposable Redis container, and enable `RATE_LIMIT_STORE=redis`.
- **Note:** Explicitly deferred until staging infrastructure is approved.

---

## 10. Explicit Confirmation of Distributed Rate Limiting Status

> **OFFICIAL DECLARATION:**
> The current rate-limiting subsystem uses an **in-process, memory-only** storage backend (`MemoryRateLimitStore`).
> **Distributed rate limiting is NOT supported** in this release.
> Deploying the application across multiple container instances or load-balanced worker processes will partition rate-limit counters per instance, multiplying the effective limit by the number of active processes. Multi-instance rate limiting requires a centralized, shared storage backend (such as Redis) and must not be operated across multi-node topologies until Phase 9K.7E is completed and independently validated.
