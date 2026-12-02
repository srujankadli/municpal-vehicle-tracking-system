# Phase 9K.7D — Pluggable Rate-Limiter Storage and Multi-Instance Readiness Report

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Completed & Verified (Storage Abstraction Tested; Multi-Instance Shared Backend Intentionally Open)
**Date:** October 2026
**Audience:** Municipal IT, Security Auditors, DevOps Engineers, and Platform Architects

---

## 1. Executive Summary

In Phase 9K.7D, the Smart Municipal Waste Management Platform's rate-limiting subsystem was refactored to decouple policy definitions and Express middleware from the underlying storage mechanism.

Prior to this phase, rate limiting relied on a single in-process JavaScript `Map` tied to client IP addresses. While effective for single-instance development and testing, this architecture posed two major limitations:
1. **Unbounded Memory Growth Risk:** Entries were only overwritten upon subsequent requests from the exact same key after window expiration; stale keys were never purged, creating memory growth vulnerabilities under high-volume IP scans.
2. **Multi-Instance Counter Multiplying:** In a horizontally scaled staging or production environment with multiple replicas behind a load balancer, each process maintained completely independent in-memory counters. A client could burst up to $N \times \text{limit}$ requests across $N$ instances.
3. **No Fail-Closed Protection:** Storage exceptions were not trapped with a deterministic security failure policy.

Under Phase 9K.7D, a typed `RateLimitStore` abstraction was introduced alongside `MemoryRateLimitStore` featuring active TTL sweeping. Furthermore, key generation was hardened with server-verified tenant and user isolation, and fail-closed error handling (HTTP 503) was implemented for abuse-sensitive routes.

In accordance with strict phase constraints, **no Redis or external cache infrastructure was provisioned or connected**. Multi-instance rate limiting remains clearly documented as **OPEN** until an atomic shared store is deployed in staging.

---

## 2. Previous Architecture and Identified Risks

| Component | Previous State | Identified Security / Operational Risk |
| :--- | :--- | :--- |
| **Storage Engine** | Concrete `Map<string, RateLimitRecord>` embedded inside middleware file. | Tight coupling prevented plugging distributed backends (Redis/Memcached) without modifying route middleware. |
| **Memory Eviction** | Passive eviction only (overwritten on next hit after reset time). | Unbounded memory growth if hit by large numbers of transient, distinct IPs (e.g. distributed bot scans). |
| **Multi-Instance Scalability** | Process-local state. | In multi-container deployments, each process maintains isolated state. Rate limits are multiplied by replica count. |
| **Tenant Isolation** | Key: `${route}:${ip}` | Multiple users sharing a single NAT gateway or municipal office egress IP shared identical rate-limit buckets. |
| **Failure Mode** | Unhandled exception on store failure. | Potential for unhandled crashes or unmonitored request dropouts without structured audit events. |

---

## 3. Storage Interface and Implementation

### 3.1 Rate Limit Storage Interface (`src/services/rate-limit-store.interface.ts`)
The storage abstraction defines a minimal, typed contract:
```typescript
export interface RateLimitRecord {
  count: number;
  resetTime: number;
}

export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<RateLimitRecord> | RateLimitRecord;
  reset(): Promise<void> | void;
  cleanup?(now?: number): Promise<number> | number;
  size?(): Promise<number> | number;
}
```

### 3.2 In-Memory Implementation (`src/services/memory-rate-limit-store.ts`)
- **Sliding-Window Semantics:** On `increment(key, windowMs)`, if the record is missing or expired (`now > record.resetTime`), a new window is started (`count = 1, resetTime = now + windowMs`). Otherwise, `count` is atomically incremented in-process.
- **Active Memory Cleanup (`cleanup`):** A background timer sweeps the map every 60,000ms (configurable) and purges expired entries (`now > record.resetTime`). The timer uses `.unref()` to avoid blocking clean process termination.
- **Active Entry Safety:** `cleanup()` guarantees that counters with `resetTime >= now` are preserved with their exact count intact.
- **Deterministic Testing:** Supports injected clock function (`getTime?: () => number`) for precise, sleep-free unit testing.

### 3.3 Factory & Fail-Fast Multi-Instance Configuration (`src/services/rate-limit-store.factory.ts`)
- **Supported Backends:** Currently limited to `['memory']`.
- **Fail-Fast Policy:** If an administrator or deployer configures an unsupported backend (e.g., `RATE_LIMIT_STORE=redis`) without implementing and testing the adapter, `resolveRateLimitStore` and `validateProductionConfig` throw an explicit `[RATE_LIMIT_CONFIG_ERROR]` halting startup immediately. The system will **never** silently fall back to in-memory counters in a clustered production environment.

---

## 4. Key Design and Tenant Isolation

The key generation strategy (`defaultKeyGenerator`) prevents cross-tenant counter collisions while maintaining strict security:
- **Unauthenticated Endpoints (e.g. `/api/v1/auth/login`):** Key format is `${route}:${ip}`. Requires no user identity.
- **Authenticated Endpoints (e.g. Citizen Bills, Telemetry, Payments):** Incorporates server-verified identifiers:
  ```
  ${route}:${ip}:t_${req.tenant.tenantId}:u_${req.user.userId}
  ```
- **Trust Boundary Enforcement:** Tenant and user IDs are strictly sourced from verified server-side middleware context (`req.tenant.tenantId`, `req.user.userId`). **Never** trusts unauthenticated request bodies or query parameters.
- **Credential & PII Omission:** Keys and audit logs never embed passwords, tokens, OTPs, mobile numbers, or bank account details.
- **Reverse Proxy Spoofing Defense:** Respects Express `trust proxy` configuration (`config.trustProxyHops`). When `trustProxyHops = 0`, client-supplied `X-Forwarded-For` headers are discarded, preventing IP rotation spoofing.

---

## 5. Failure Behavior by Route Category

| Route Category | Endpoint Examples | Failure Policy (`failClosed`) | Failure Response | Audit Event |
| :--- | :--- | :--- | :--- | :--- |
| **Authentication** | `POST /api/v1/auth/login` | `failClosed: true` | HTTP 503 `RATE_LIMIT_SERVICE_UNAVAILABLE` | `SYSTEM_SECURITY_ERROR` |
| **Payments** | `POST /api/v1/payments/create-order` | `failClosed: true` | HTTP 503 `RATE_LIMIT_SERVICE_UNAVAILABLE` | `SYSTEM_SECURITY_ERROR` |
| **Telemetry Ingest** | `POST /api/v1/telemetry/ingest` | `failClosed: true` | HTTP 503 `RATE_LIMIT_SERVICE_UNAVAILABLE` | `SYSTEM_SECURITY_ERROR` |
| **Informational / Low-Risk** | Optional custom routes | `failClosed: false` | Passes to `next()` (fail open) | Structured log warning |

---

## 6. Multi-Instance Deployments: What Is and Is Not Safe

### 6.1 Safe with In-Memory Store
- Single-instance Node.js processes (local development, test suites, and single-container staging).
- Sub-millisecond in-process atomic counter increments.
- Active memory management with automatic TTL eviction.
- Fail-closed error handling and audit logging.

### 6.2 NOT Safe with In-Memory Store
- **Multiple Containers or Pods:** Running 3 load-balanced instances of the backend with the in-memory store allows a malicious client to send $3 \times \text{limit}$ requests before being blocked across all instances.
- **Zero Cross-Instance Coordination:** Process A cannot see or increment counters recorded by Process B.
- **Process Restarts:** In-memory counters are cleared upon container restart or deployment rollouts.

---

## 7. Verification and Test Results

### 7.1 Focused Rate Limiter Test Suite (`tests/rate-limiter.test.ts`)
Command: `npx tsx --test tests/rate-limiter.test.ts`
- **Result:** Exit code 0, 16 passed, 0 failed.
- **Scenarios Verified:**
  1. `MemoryRateLimitStore` implements `RateLimitStore` interface.
  2. Increments counted accurately within active sliding window.
  3. Entries expire and reset count after window duration.
  4. Cleanup purges expired entries without evicting active records.
  5. In-process concurrent increments execute atomically without race conditions.
  6. Tenant-aware key generation isolates rate limits across distinct municipalities.
  7. Route and user separation prevents counter cross-contamination.
  8. Unauthenticated endpoints function cleanly without user IDs.
  9. Spoofed `X-Forwarded-For` headers cannot bypass limits under `trustProxyHops = 0`.
  10. HTTP 429 response includes standard `RateLimit-*` and `Retry-After` headers.
  11. Storage failure follows documented policy (HTTP 503 fail-closed on sensitive routes; fail-open on low-risk routes).
  12. Unsupported store backends (e.g. `redis`) fail fast during startup and config validation.
  13. Standard exports (`authRateLimiter`, `telemetryRateLimiter`, `paymentRateLimiter`) are preserved.
  14. Policy invariants (`doorstepCashEnabled = false`, `accountingPolicyConfirmed = false`, `MOCK_GATEWAY`) preserved.
  15. Key generation strictly avoids embedding passwords, tokens, OTPs, or PII.
  16. Multi-instance independence confirmed: distinct store instances maintain isolated state.

### 7.2 Security, Auth, Logging & Integration Test Suites
Command: `npx tsx --test tests/rate-limiter.test.ts tests/logging-redaction.test.ts tests/auth.test.ts tests/account-deactivation.test.ts tests/api-integration.test.ts`
- **Result:** Exit code 0, 56 passed across 12 suites, 0 failed.

### 7.3 Cash Collection and Payment Regression Test Suites
Command: `npx tsx --test tests/payments.test.ts tests/assigned-driver-payment-details.test.ts tests/direct-driver-payments.test.ts`
- **Result:** Exit code 0, 61 passed across 18 suites, 0 failed.

### 7.4 Full Platform Regression Test Suite (`npm test`)
Command: `npm test`
- **Result:** Exit code 0, 297 passed across 88 suites, 0 failed, 0 skipped.
- **Duration:** 148.1 seconds against disposable local PostgreSQL instances.

### 7.5 TypeScript Build Verification
Command: `npm run build` (`tsc`)
- **Result:** Exit code 0, zero compilation errors.

---

## 8. Remaining Operational Requirements for Distributed Storage (Future Phase)

To graduate GAP-04 from **OPEN** to **RESOLVED** for horizontal scaling:
1. **Redis Service Provisioning:** Provision a secure Redis instance or cluster in the staging network.
2. **Redis Driver Implementation:** Create `RedisRateLimitStore` implementing `RateLimitStore` using atomic Redis commands (e.g., Lua script executing `INCR` and `PEXPIRE` atomically).
3. **Connection Pooling & Health Probes:** Add Redis health checks to `/ready` probe.
4. **Multi-Process Integration Tests:** Author an automated test harness running two separate backend HTTP servers against the shared Redis container to verify counter coordination.
