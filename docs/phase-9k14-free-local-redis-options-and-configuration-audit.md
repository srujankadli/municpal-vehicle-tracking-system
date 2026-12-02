# Phase 9K.14 — Free Local Redis Test Options and Rate-Limiter Configuration Audit

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.14
**Document Type:** Investigation & Configuration Audit Report
**Subsystem:** Distributed Rate Limiting & Local Runtime Evaluation
**Verdict:** **READY FOR OPERATOR APPROVAL**

---

## 1. Executive Summary & Verification Context

Phase 9K.14 was commissioned to conduct an investigation and code audit to:
1. Independently audit the rate-limiter store selection fix introduced in Phase 9K.13 across all sensitive application routes.
2. Investigate free, safe, and fully reversible local Redis-compatible runtime options on the existing Windows 11 development machine to enable live TCP integration testing without paid subscriptions, cloud resources, or permanent system changes.
3. Maintain strict cost and scope controls: **zero** unauthorized downloads or installations, **zero** modifications to machine/registry/PATH configuration, and **zero** alterations to financial, payment, or municipal invariants.

### 1.1 Summary of Findings
- **Store-Selection Remediation Audit:** The Phase 9K.13 fix (`getStore = () => store || resolveRateLimitStore(config.rateLimiting.storeBackend)`) was verified. All eight standard route limiters (`authRateLimiter`, `authAccountRateLimiter`, `paymentPreAuthIpRateLimiter`, `paymentUserRateLimiter`, `telemetryIpRateLimiter`, `telemetryDeviceRateLimiter`, `telemetryRateLimiter`, and `webhookRateLimiter`) resolve the configured store dynamically without creating redundant Redis clients per request.
- **Fail-Closed Guarantee:** Confirmed that connection or execution failures in `RedisRateLimitStore` immediately halt requests with HTTP 503 (`RATE_LIMIT_SERVICE_UNAVAILABLE`) and emit `SYSTEM_SECURITY_ERROR` audit entries. There is **zero silent fallback** to in-process memory on sensitive routes.
- **Local Runtime Availability:** Confirmed that no Redis daemon (`redis-server.exe`), Docker engine, Podman, or WSL subsystem currently exists on the host. Ports `6379` and `6380` are closed and unmapped.
- **Viable Free Local Runtime Identified:** A trustworthy, zero-cost, portable open-source Redis for Windows distribution (`tporadowski/redis` v5.0.14.1 portable `.zip`) is identified. It supports all Redis commands and Lua 5.1 scripts used by `RedisRateLimitStore`, requires **zero administrative elevation**, makes **zero registry/service/PATH modifications**, runs entirely in memory without writing to disk (`--save ""`), binds strictly to `127.0.0.1:6380`, and is completely reversible by terminating the process and deleting a dedicated disposable directory (`C:\tools\redis-disposable\`).
- **Alternative Staging Deferral (Decision D1):** Deferring live TCP execution until the Linux VM staging host is provisioned with official `redis:7-alpine` Docker container requires zero local runtime setup.
- **Phase 9K.14 Verdict:** **`READY FOR OPERATOR APPROVAL`**.

---

## 2. Codebase & Implementation Audit

In accordance with Section 1 and Section 2 of the phase mandate, the current implementations were inspected in detail.

### 2.1 Component Review Table

| Component File | Role & Implementation State | Findings |
| :--- | :--- | :--- |
| [`src/services/redis-rate-limit-store.ts`](file:///d:/project/src/services/redis-rate-limit-store.ts) | Implements `RateLimitStore` using `ioredis` and atomic Lua script (`INCREMENT_LUA_SCRIPT`). | **Compliant.** Atomic Lua execution, bounded connect/command timeouts (3000ms / 2000ms), `enableOfflineQueue: false` (fast fail), prefix namespacing (`wm:rl:`), error event listener attached to prevent unhandled process crashes, explicit `disconnect()` method. |
| [`src/services/rate-limit-store.interface.ts`](file:///d:/project/src/services/rate-limit-store.interface.ts) | Defines `RateLimitStore` and `RateLimitRecord`. | **Compliant.** Method signatures support both synchronous and asynchronous (`Promise<RateLimitRecord> \| RateLimitRecord`) execution, allowing seamless substitution of memory and Redis stores. |
| [`src/services/rate-limit-store.factory.ts`](file:///d:/project/src/services/rate-limit-store.factory.ts) | Resolves store by backend string (`'memory'` vs `'redis'`). | **Compliant.** Implements singleton caching for `defaultRedisStore` when called without custom options; explicitly throws `[RATE_LIMIT_CONFIG_ERROR]` on unsupported backend names. |
| [`src/api/middleware/rate-limit.middleware.ts`](file:///d:/project/src/api/middleware/rate-limit.middleware.ts) | Express rate-limiting middleware and route limiter exports. | **Compliant.** Uses lazy `getStore()` evaluation; wraps store increment in try/catch; enforces HTTP 503 fail-closed response and security audit logging on storage failures. |
| [`src/config/index.ts`](file:///d:/project/src/config/index.ts) | Configuration schema & `validateProductionConfig()`. | **Compliant.** Validates `storeBackend` against `['memory', 'redis']`; validates Redis host and port boundaries (1–65535); enforces `RATE_LIMIT_HMAC_SECRET` in production. |
| [`tests/rate-limiter.test.ts`](file:///d:/project/tests/rate-limiter.test.ts) | In-memory limiter test suite (27 scenarios). | **Compliant.** Validates IP spoofing protection, CGNAT cellular device quotas, account-level HMAC protection, dual-layer payment limits, and explicit rejection of unsupported backends. |
| [`tests/redis-rate-limiter.test.ts`](file:///d:/project/tests/redis-rate-limiter.test.ts) | Distributed store test suite (11 scenarios). | **Compliant.** Validates multi-instance shared state (GAP-04 simulation), atomicity under concurrency, key isolation, fail-closed HTTP 503 handling, and production configuration validator. |
| [`package.json`](file:///d:/project/package.json) | Package dependencies and lockfile. | **Compliant.** `ioredis@^5.11.1` present in dependencies. `npm audit` confirms **0 vulnerabilities** across all 185 packages. |

*(Note: The prompt referenced `src/services/rate-limit.middleware.ts`; the actual repository path is [`src/api/middleware/rate-limit.middleware.ts`](file:///d:/project/src/api/middleware/rate-limit.middleware.ts), which was audited).*

---

### 2.2 Audit of the Phase 9K.13 Store-Selection Fix

Phase 9K.13 reported that standard route limiters previously had an in-memory store hardcoded as their fallback default. The remediation replaced static store assignment with lazy resolution:

```typescript
// src/api/middleware/rate-limit.middleware.ts:118
const getStore = (): RateLimitStore => store || resolveRateLimitStore(config.rateLimiting.storeBackend);
```

#### Detailed Verification of the 8 Required Audit Criteria:

1. **All intended route limiters use the configured store:**
   - Audited all exported standard route limiters:
     - `authRateLimiter` (IP login defense)
     - `authAccountRateLimiter` (HMAC account brute-force defense)
     - `paymentPreAuthIpRateLimiter` (Pre-auth payment flood defense)
     - `paymentUserRateLimiter` (Authenticated user & tenant quota)
     - `paymentRateLimiter` (Legacy alias $\to$ `paymentPreAuthIpRateLimiter`)
     - `telemetryIpRateLimiter` (Telemetry endpoint flood defense)
     - `telemetryDeviceRateLimiter` (Authenticated device quota)
     - `telemetryRateLimiter` (Legacy alias $\to$ `telemetryIpRateLimiter`)
     - `webhookRateLimiter` (Inbound gateway delivery limiter)
   - Every one of these limiters is instantiated via `createRateLimiter({ ... })` **without** passing a hardcoded `store` option.
   - Therefore, all route limiters call `getStore()`, dynamically resolving `resolveRateLimitStore(config.rateLimiting.storeBackend)`. When `RATE_LIMIT_STORE=redis`, all route limiters automatically route traffic to the Redis store.

2. **Store selection occurs safely without creating unnecessary Redis clients:**
   - In `src/services/rate-limit-store.factory.ts`:
     ```typescript
     let defaultRedisStore: RedisRateLimitStore | null = null;
     export function resolveRateLimitStore(backend: string = 'memory', options?: RedisStoreOptions): RateLimitStore {
       // ...
       if (normalized === 'redis') {
         if (options) {
           return new RedisRateLimitStore(options);
         }
         if (!defaultRedisStore) {
           defaultRedisStore = new RedisRateLimitStore({ ... });
         }
         return defaultRedisStore;
       }
     }
     ```
   - When called by route middleware without `options`, `resolveRateLimitStore` checks the module-scoped variable `defaultRedisStore`.
   - On the first request, `defaultRedisStore` is created. On all subsequent requests across all routes, the cached singleton is returned.
   - **Verification:** Exactly **one** `RedisRateLimitStore` and **one** underlying `ioredis` client instance are created for the application runtime. No connection leaks occur on per-request calls.

3. **Redis clients have a clear, controlled lifecycle and are not leaked:**
   - `RedisRateLimitStore` sets `ownsClient = true` when instantiating its internal `ioredis` instance.
   - It attaches an `error` listener (`this.client.on('error', ...)`) to prevent unhandled event crashes.
   - It implements `disconnect()` which attempts graceful `client.quit()` and falls back to immediate `client.disconnect()`.
   - `ioredis` is initialized with `lazyConnect: true`, meaning TCP sockets are not established until the first rate-limiting command is executed.
   - *Lifecycle Observation:* The factory `resolveRateLimitStore` caches `defaultRedisStore` in module scope. During application shutdown in [`src/index.ts`](file:///d:/project/src/index.ts), `runtimePool.end()` is awaited, while Node process exit drops the Redis socket. To provide clean graceful shutdown in long-running integration harnesses or test suites, an exported cleanup function (`closeDefaultRedisStore()`) is recommended (see Section 2.3).

4. **The in-memory backend continues to work with existing behavior:**
   - Default setting `config.rateLimiting.storeBackend` defaults to `'memory'`.
   - `resolveRateLimitStore('memory')` returns `defaultMemoryStore`.
   - All 27 existing tests in `tests/rate-limiter.test.ts` execute cleanly and pass without regressions.

5. **Unsupported backend names fail explicitly:**
   - `resolveRateLimitStore('memcached')` throws `[RATE_LIMIT_CONFIG_ERROR] Unsupported rate limit storage backend: 'memcached'`.
   - `validateProductionConfig()` checks `cfg.rateLimiting.storeBackend` against `['memory', 'redis']` and marks the configuration invalid if any unknown string is configured.
   - There is zero silent fallback to in-memory counters when an invalid distributed backend name is passed.

6. **Redis connection failures cannot silently trigger in-memory fallback on high-risk routes:**
   - `rate-limit.middleware.ts` wraps `activeStore.increment(key, windowMs)` in a `try / catch` block.
   - If an error is caught and `failClosed = true` (default on all sensitive routes):
     - Logs `RATE_LIMIT_STORAGE_ERROR`.
     - Writes `SYSTEM_SECURITY_ERROR` to the audit log.
     - Immediately terminates the request with HTTP 503 (`RATE_LIMIT_SERVICE_UNAVAILABLE`).
   - The code **never** falls back to `defaultMemoryStore` upon Redis failure.

7. **Startup configuration validation matches actual runtime behavior:**
   - `validateProductionConfig()` enforces that `REDIS_HOST` is defined and `REDIS_PORT` is between 1 and 65535 whenever `RATE_LIMIT_STORE=redis`.
   - In production mode (`NODE_ENV=production`), `src/index.ts` calls `validateProductionConfig()` and exits with code 1 if validation fails.

8. **Tests cover authentication, payments, webhooks, telemetry, tenant isolation, and the configured backend:**
   - Tenant isolation across distinct municipalities: `tests/rate-limiter.test.ts` (Scenario 6) and `tests/redis-rate-limiter.test.ts` (Scenario 6).
   - Authentication dual-layer defenses: `tests/rate-limiter.test.ts` (Scenarios 13, 20, 21).
   - Payment dual-layer defenses: `tests/rate-limiter.test.ts` (Scenarios 17, 18, 19).
   - Telemetry CGNAT & device isolation: `tests/rate-limiter.test.ts` (Scenarios 23, 24).
   - Payment webhook flood protection: `tests/rate-limiter.test.ts` (Scenario 27).
   - Multi-instance distributed coordination: `tests/redis-rate-limiter.test.ts` (Scenario 4).
   - Fail-closed storage failure handling: `tests/redis-rate-limiter.test.ts` (Scenario 8).

---

### 2.3 Proposed Smallest Safe Correction (Lifecycle Enhancement)

While the singleton pattern in `rate-limit-store.factory.ts` is safe and functional, `defaultRedisStore` cannot currently be explicitly disconnected during test teardown or graceful server shutdown without terminating the Node.js process.

**Proposed Smallest Safe Correction:**
Add an exported `closeDefaultRedisStore()` helper in [`src/services/rate-limit-store.factory.ts`](file:///d:/project/src/services/rate-limit-store.factory.ts):

```typescript
/**
 * Safely disconnects and resets the default Redis store singleton.
 * Used during graceful application shutdown and integration test teardown.
 */
export async function closeDefaultRedisStore(): Promise<void> {
  if (defaultRedisStore) {
    await defaultRedisStore.disconnect();
    defaultRedisStore = null;
  }
}
```

This ensures complete lifecycle control and zero connection dangling in test runners or process reloads.

---

## 3. Investigation of Free Local Redis Runtime Options

### 3.1 Host Environment Baseline Verification
The Windows 11 host was probed to confirm whether any Redis-compatible runtime is already available:
- `Get-Command redis-server`: Not found.
- `Get-Command docker`: Not found.
- `Get-Command podman`: Not found.
- `wsl.exe -l -v`: WSL not installed.
- `Test-NetConnection 127.0.0.1 -Port 6379`: Connection failed (TCP inactive).
- `Test-NetConnection 127.0.0.1 -Port 6380`: Connection failed (TCP inactive).
- `C:\tools` audit: Contains only PostgreSQL binaries (`pgsql-18`, `pgsql-drill-cluster`, `drill-backups`, `downloads`). Zero Redis binaries exist.

---

### 3.2 Evaluation of Free Runtime Candidates

| Runtime Candidate | Cost / License | Windows Compatibility | Lua / Command Parity | Privileges & System Impact | Isolation & Reversibility | Feasibility Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **Option A: Standalone Open-Source Redis for Windows (`tporadowski/redis`)** | **$0 / Free**<br>(BSD 3-Clause open source) | Native Windows x64 binary (`redis-server.exe`). No VM or WSL required. | **100% Parity** with commands used by `RedisRateLimitStore` (`EVAL`, `HGET`, `HSET`, `HINCRBY`, `PEXPIRE`, `KEYS`, `DEL`). | **Zero admin elevation.**<br>No service registration.<br>No registry edits.<br>No PATH edits. | **High Isolation:**<br>Can extract to `C:\tools\redis-disposable\`.<br>Binds to `127.0.0.1:6380`.<br>`--save ""` (pure in-memory).<br>**100% reversible:** stop process and delete folder. | **RECOMMENDED FOR LOCAL DRILL** |
| **Option B: Memurai Developer Edition** | **$0 for dev/test**<br>(Proprietary EULA) | Native Windows 64-bit service. Compatible with Redis 7. | Full Redis 7 Lua and command parity. | **Requires Admin Elevation.**<br>Installs as a Windows MSI package.<br>Registers background service by default. | **Moderate Isolation:**<br>Requires Windows Uninstaller to remove; leaves registry and service traces. | **VIABLE BUT INTRUSIVE** |
| **Option C: WSL2 + Official Redis Alpine** | **$0 / Free**<br>(Open Source) | Requires Windows Virtual Machine Platform + Linux kernel. | 100% official Linux Redis parity. | **Requires Admin Elevation.**<br>Requires OS reboot.<br>High setup overhead. | Moderate isolation; heavy system footprint. | **NOT RECOMMENDED FOR LOCAL DRILL** |
| **Option D: Defer to Staging VM (Municipal Decision D1)** | **$0 local cost**<br>(Utilizes planned staging VM) | Official Docker `redis:7-alpine` container on Linux VM. | 100% official Linux Redis parity. | **Zero local changes.**<br>Zero downloads to dev machine.<br>Zero host changes. | Total isolation on dedicated staging network. | **RECOMMENDED ALTERNATIVE** |
| **Option E: In-Memory / Mock TCP Servers (npm packages)** | **$0 / Free** | Typically wrapper scripts that download binaries or mock APIs in-process. | Incomplete; most do not expose genuine TCP sockets or fail on Windows without WSL. | N/A (Test doubles do not provide authentic TCP socket semantics). | Fails project requirement for authentic live TCP socket integration. | **REJECTED (MOCK ONLY)** |

---

### 3.3 Detailed Analysis of Recommended Option A (Standalone Portable Redis)

#### Licensing & Source Authenticity
- **Origin:** Fork of Microsoft Open Tech's native Windows Redis port, maintained by Tomasz Poradowski (`tporadowski/redis`).
- **Repository:** GitHub `tporadowski/redis` (4,500+ stars, transparent build pipelines, signed releases with published SHA-256 hashes).
- **License:** BSD 3-Clause (fully permissive, zero commercial restrictions, 100% free).
- **Artifact:** Portable zip archive (e.g. `Redis-x64-5.0.14.1.zip`). Does **not** use an installer.

#### Compatibility with `RedisRateLimitStore`
`RedisRateLimitStore` relies on:
1. `EVAL` executing Lua script: Redis 5.0.14.1 includes embedded Lua 5.1 engine with full support for `redis.call('HGET', ...)`, `redis.call('HSET', ...)`, `redis.call('HINCRBY', ...)`, and `redis.call('PEXPIRE', ...)`.
2. Hash operations: `HGET`, `HSET`, `HINCRBY` are standard Redis 2.0+ primitives.
3. Millisecond key expiry: `PEXPIRE` is standard Redis 2.6+ primitive.
4. Maintenance commands: `KEYS` and `DEL` are standard Redis 1.0+ primitives.
5. Protocol: Redis RESP2 protocol, fully supported by `ioredis@^5.11.1`.

#### Security, Isolation & Loopback Networking
- **Port Isolation:** Configured on dedicated port `6380` (avoids default 6379 entirely).
- **Network Interface:** Bound strictly to loopback `127.0.0.1` (no external interface exposure).
- **Disk Isolation:** Launched with `--save ""` which disables RDB disk snapshots and AOF persistence. The server operates as a purely ephemeral, in-memory daemon that leaves zero persistent state files on disk.
- **Directory Isolation:** Extracted exclusively to `C:\tools\redis-disposable\`.

#### Teardown and Complete Reversibility
1. **Graceful Shutdown:** `.\redis-cli.exe -p 6380 shutdown nosave` or PowerShell `Stop-Process -Id $redisPid`.
2. **Directory Deletion:** Remove `C:\tools\redis-disposable\`.
3. **Verification:** Confirm port `6380` is closed via `Test-NetConnection`.
4. **Machine Impact:** Zero registry entries, zero services, zero PATH modifications, zero residual files.

---

## 4. Cost and Scope Controls

All strict phase constraints were maintained throughout this investigation:

| Scope Boundary | Enforcement Evidence |
| :--- | :--- |
| **Hosted / Cloud Redis** | **Zero cloud provisioning.** No AWS, Azure, GCP, Upstash, or Redis Enterprise instances contacted or created. |
| **Financial Expenditure** | **$0.00 spent.** No commercial software purchased or licensed. |
| **Local System Downloads** | **Zero downloads executed.** No binaries, installers, or packages were downloaded during Phase 9K.14. |
| **Local Machine Settings** | **Zero modifications.** System `PATH`, Windows Registry, and Windows Services remain completely untouched. |
| **PostgreSQL Database Isolation** | Development database (`.tmp_dev_pg_5432`) and disposable cluster (`C:\tools\pgsql-drill-cluster`) were never started or contacted. |
| **Accounting Invariant** | `accountingPolicyConfirmed = false` preserved in code and config. |
| **Cash Invariant** | `doorstepCashEnabled = false` preserved in code and config. |
| **Payment Provider Invariant** | `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'` preserved in code and config. |

---

## 5. Verification Testing Results

To verify that the workspace remains in a known-good state, regression test suites, typechecks, and build scripts were executed:

### 5.1 Test Execution Matrix

| Test Suite / Command | Scope / Objective | Exit Code | Result | Duration |
| :--- | :--- | :---: | :---: | :---: |
| `npx tsx --test tests/rate-limiter.test.ts` | In-memory limiter, IP spoofing, HMAC, CGNAT quotas | **0** | **27 of 27 passed** | 105ms |
| `npx tsx --test tests/redis-rate-limiter.test.ts` | Redis driver, Lua atomicity, multi-instance test-double, fail-closed 503 | **0** | **11 of 11 passed** | 56ms |
| Combined: `tests/rate-limiter.test.ts` + `tests/redis-rate-limiter.test.ts` | Full rate-limiting regression suite | **0** | **38 of 38 passed** | 789ms |
| `npx tsc --noEmit` | Strict TypeScript compiler check | **0** | **0 errors / clean** | ~2.5s |
| `npm run build` | Full CommonJS compilation to `dist/` | **0** | **Clean build** | ~2.2s |

*Note: As required by project governance, test-double coverage is explicitly cataloged as unit verification and is not claimed as live TCP verification.*

---

## 6. Safest Recommended Next Steps

### Recommendation: Two Approved Paths for Operator Decision

The operator may choose between two safe, governance-compliant paths:

#### Path 1 — Local Disposable Redis Verification Drill (Immediate Local Closure)
If the operator wishes to close GAP-04 locally on Windows 11 prior to staging host provisioning:
1. **Operator Approval:** Review and approve the download and temporary execution of `tporadowski/redis` v5.0.14.1 portable zip.
2. **Download & Checksum Phase (Phase 9K.15A):** Download archive to `C:\tools\downloads\`, verify official SHA-256 checksum before extraction, extract to `C:\tools\redis-disposable\`.
3. **Live TCP Verification Drill (Phase 9K.15B):**
   - Start daemon: `redis-server.exe --port 6380 --bind 127.0.0.1 --save ""`.
   - Run dedicated live TCP test suite connecting to `127.0.0.1:6380`.
   - Verify shared counter synchronization, atomic Lua execution, bounded timeouts, and physical server termination fail-closed HTTP 503 responses over real TCP sockets.
   - Execute clean teardown (`redis-cli.exe -p 6380 shutdown nosave`) and delete `C:\tools\redis-disposable\`.
4. **Outcome:** Full closure of GAP-04 with zero persistent machine changes and $0 cost.

#### Path 2 — Staging VM Deferral (Municipal Decision D1)
If the operator prefers zero binary downloads to the Windows development machine:
1. Preserve GAP-04 as **OPEN (Pending Staging)** in the readiness register.
2. Execute live Redis TCP verification during the Staging Host Deployment Phase using the official `redis:7-alpine` Docker Compose container on the Linux Staging VM.
3. **Outcome:** Zero downloads or local tooling setup on Windows.

---

## 7. Remaining Blockers and Limitations

1. **GAP-04 Remains OPEN:** Because no Redis server was started or installed on the host during this audit phase, live TCP socket verification has not yet occurred. GAP-04 remains cataloged as OPEN until live execution is completed under either Path 1 or Path 2.
2. **Redis Topologies:** The implementation targets standalone Redis over TCP. Clustered Redis (Redis Cluster sharding) or Redis Sentinel high-availability configurations are not configured in this release.

---

## 8. Official Phase 9K.14 Verdict

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ OFFICIAL VERDICT: READY FOR OPERATOR APPROVAL                                   │
├─────────────────────────────────────────────────────────────────────────────────┤
│ 1. Codebase Audit: Phase 9K.13 store-selection fix is verified correct.         │
│    All 8 route limiters dynamically resolve the configured store; singleton     │
│    caching prevents client leaks; fail-closed HTTP 503 is strictly enforced.    │
│ 2. Local Runtime: A free, safe, zero-elevation, portable Redis distribution     │
│    (tporadowski/redis v5.0.14.1) is identified and fully evaluated.             │
│ 3. Cost & Scope: $0 cost, zero downloads performed, zero system modifications.  │
│ 4. Next Step: Awaiting explicit operator review and choice between Path 1       │
│    (Local Disposable Drill) and Path 2 (Staging VM Deferral).                   │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

*Deliverable [`docs/phase-9k14-free-local-redis-options-and-configuration-audit.md`](file:///d:/project/docs/phase-9k14-free-local-redis-options-and-configuration-audit.md) is permanently published in the repository.*
