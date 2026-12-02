# Phase 9K.7E.2 — Rate-Limiter Documentation Reconciliation Report

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Documentation Reconciliation Complete
**Date:** October 2026
**Audience:** Platform Architects, Security Auditors, Municipal IT, DevOps Engineers

---

## 1. Executive Summary

In Phase 9K.7E.2, the documentation discrepancies and operational clarifications identified in `docs/phase-9k7e1-independent-rate-limiter-remediation-audit.md` were reconciled across all architecture, audit, and staging documents.

**Strict Constraint Adherence:**
- **Zero code modifications:** Application source code, middleware ordering, rate-limit thresholds, algorithms, and tests were unmodified.
- **Zero infrastructure changes:** No Redis was installed; no external services or staging environments were connected.
- **Safety policy invariants preserved:** `accountingPolicyConfirmed = false`, `doorstepCashEnabled = false`, and `MOCK_GATEWAY` mock mode remain active.
- **GAP-04 remains OPEN:** Distributed multi-instance rate limiting remains documented as open pending deployment of a shared atomic backend (e.g. Redis).

---

## 2. Definitive Rate Limiter Configuration Matrix

The following table reflects the actual, tested rate-limiting configurations present in `src/api/middleware/rate-limit.middleware.ts` and active across API routes:

| Limiter Identifier | Target Route & Method | Keying Strategy | Request Limit (`maxRequests`) | Time Window (`windowMs`) | Fail-Closed Policy | Protection Goal |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| **`authRateLimiter`** | `POST /api/v1/auth/login` | `${route}:${clientIp}` | **15** | **60,000 ms** (1 min) | `true` (HTTP 503) | Public IP-based authentication flood defense |
| **`authAccountRateLimiter`** | `POST /api/v1/auth/login` | `${route}:acct_${HMAC(rawMobile.trim().toLowerCase())}` (falls back to `${route}:ip_${clientIp}` if missing) | **10** | **60,000 ms** (1 min) | `true` (HTTP 503) | Account-level brute-force defense across rotating IPs; zero PII leakage |
| **`paymentPreAuthIpRateLimiter`** | `POST /api/v1/payments/create-order` | `${route}:${clientIp}` | **30** | **60,000 ms** (1 min) | `true` (HTTP 503) | Pre-auth flood protection preventing exhaustion of auth/DB resources |
| **`paymentUserRateLimiter`** | `POST /api/v1/payments/create-order` | `${route}:t_${req.tenant.tenantId}:u_${req.user.userId}` (server-verified identity) | **30** | **60,000 ms** (1 min) | `true` (HTTP 503) | Post-auth per-citizen/tenant quota; immune to IP rotation |
| **`telemetryIpRateLimiter`** | `POST /api/v1/telemetry/ingest` | `${route}:${clientIp}` | **300** | **60,000 ms** (1 min) | `true` (HTTP 503) | Volumetric network flood protection prior to device token lookup |
| **`telemetryDeviceRateLimiter`** | `POST /api/v1/telemetry/ingest` | `${route}:dev_${device.id}:t_${device.tenant_id}` (server-verified DB record) | **120** | **60,000 ms** (1 min) | `true` (HTTP 503) | Per-device telemetry ingestion quota; prevents CGNAT vehicle starvation |
| **`webhookRateLimiter`** | `POST /api/v1/webhooks/payments/:gateway` | `${route}:${clientIp}` | **120** | **60,000 ms** (1 min) | `true` (HTTP 503) | Protects HMAC signature verification and DB transactions from webhook floods |

---

## 3. Documentation Discrepancies Reconciled

| Item | Previous Conflicting Description | Reconciled Reality (Verified from Source) | Affected Documents Updated |
| :--- | :--- | :--- | :--- |
| **Login Account Limiter Quota & Window** | Described in Phase 9K.7E report as "5 req/15min" and "blocked after 5 failed attempts". | Configured in `src/api/middleware/rate-limit.middleware.ts` (lines 218–225) as **10 requests per 1 minute** (`maxRequests: 10`, `windowMs: 60_000`). | - `docs/phase-9k7e-rate-limiter-remediation-report.md`<br>- `docs/phase-9k7e1-independent-rate-limiter-remediation-audit.md` |
| **Mobile Number Normalization** | Described as stripping non-digits and taking the last 10 digits (`.trim().replace(/\D/g, '').slice(-10)`). | Implemented in `authAccountKeyGenerator` as **`rawMobile.trim().toLowerCase()`**, matching the SQL query `WHERE mobile_number = $1` which checks `[mobileNumber.trim()]`. | - `docs/phase-9k7e-rate-limiter-remediation-report.md`<br>- `docs/phase-9k7e1-independent-rate-limiter-remediation-audit.md`<br>- `docs/phase-9k6-staging-readiness-gap-assessment.md` |
| **Payment User Limiter Quota** | Listed in one table as 10 req/min and another as 30 req/min. | Formally reconciled to **30 requests per 1 minute** (`paymentUserRateLimiter`, `maxRequests: 30`, `windowMs: 60_000`). | - `docs/phase-9k7e-rate-limiter-remediation-report.md`<br>- `docs/phase-9k6-staging-readiness-gap-assessment.md` |
| **Telemetry Device Limiter Quota** | Listed in one table as 60 req/min and another as 120 req/min. | Formally reconciled to **120 requests per 1 minute** (`telemetryDeviceRateLimiter`, `maxRequests: 120`, `windowMs: 60_000`). | - `docs/phase-9k7e-rate-limiter-remediation-report.md`<br>- `docs/phase-9k6-staging-readiness-gap-assessment.md` |
| **HMAC Secret Rotation Operational Effect** | Unmentioned in earlier operational runbooks. | Added explicit operational documentation: rotating `RATE_LIMIT_HMAC_SECRET` produces new hashes, temporarily resetting active account rate-limit history until in-memory counters expire (within 60 seconds). | - `docs/phase-9-staging-preparation-plan.md`<br>- `docs/phase-9k7e-rate-limiter-remediation-report.md`<br>- `docs/phase-9k7e1-independent-rate-limiter-remediation-audit.md` |
| **Multi-Instance In-Memory Limitation (GAP-04)** | Varied phrasing across audit phases. | Harmonized across all documents: `MemoryRateLimitStore` maintains counters in single Node.js process memory. In horizontal multi-replica deployments, client quotas multiply across instances ($N \times \text{limit}$). GAP-04 remains **OPEN**. | - `docs/phase-9-staging-preparation-plan.md`<br>- `docs/phase-9k6-staging-readiness-gap-assessment.md`<br>- `docs/phase-9k7e-rate-limiter-remediation-report.md` |

---

## 4. Files Inspected and Updated

### 4.1 Source & Middleware Files Inspected (No Changes Made)
1. `src/api/middleware/rate-limit.middleware.ts` — Verified exact exports, key generators, quotas, and windows.
2. `src/services/memory-rate-limit-store.ts` — Verified fixed-window anchored semantics, activeSize, and unreferenced cleanup timer.
3. `src/config/index.ts` — Verified production fail-fast check for `RATE_LIMIT_HMAC_SECRET` ($\ge 32$ chars, non-default).
4. `src/api/v1/auth.routes.ts` — Verified middleware order and parameterized SQL query.
5. `src/api/v1/payment.routes.ts` — Verified pre-auth IP and post-auth citizen user/tenant middleware order.
6. `src/api/v1/telemetry.routes.ts` — Verified IP limiter, 2 KB payload guard, token authentication, and device limiter order.
7. `src/api/v1/webhook.routes.ts` — Verified IP limiter mounted before payment webhook signature verification.

### 4.2 Documentation Files Updated
1. [`docs/phase-9k7e-rate-limiter-remediation-report.md`](file:///d:/project/docs/phase-9k7e-rate-limiter-remediation-report.md):
   - Corrected RL-F01, RL-F02, and RL-F04 quotas and windows in Sections 2, 3.4, and 4.
   - Corrected mobile normalization description to `.trim().toLowerCase()`.
   - Added Section 6.3 describing HMAC secret rotation lifecycle.
   - Updated full test suite verification count to 309 tests.
2. [`docs/phase-9k7e1-independent-rate-limiter-remediation-audit.md`](file:///d:/project/docs/phase-9k7e1-independent-rate-limiter-remediation-audit.md):
   - Updated AUD-F01 and AUD-F02 in Findings Register as resolved via Phase 9K.7E.2 documentation reconciliation.
   - Cross-referenced Section 6 HMAC rotation runbook details.
3. [`docs/phase-9-staging-preparation-plan.md`](file:///d:/project/docs/phase-9-staging-preparation-plan.md):
   - Added rate limiting configuration (`RATE_LIMIT_STORE=memory`, `RATE_LIMIT_HMAC_SECRET`) to staging `.env` specification (Section 4.2).
   - Added HMAC secret rotation runbook instructions and multi-instance in-memory multiplication constraints (Section 4.3).
4. [`docs/phase-9k6-staging-readiness-gap-assessment.md`](file:///d:/project/docs/phase-9k6-staging-readiness-gap-assessment.md):
   - Reconciled GAP-04 description with exact Phase 9K.7E & 9K.7E.2 parameters while explicitly confirming status remains **OPEN**.

---

## 5. Remaining Operational & Architectural Limitations

1. **In-Memory Process-Local Counters (GAP-04):**
   - In-memory counters are local to each Node.js process. In horizontal scaling configurations with $N$ load-balanced instances, effective rate limits are multiplied by $N$.
   - **Resolution Requirement:** Deployment of a shared atomic backend (e.g., Redis cluster) and adapter in staging. GAP-04 remains **OPEN**.
2. **Fixed-Window Boundary Bursts:**
   - As an $O(1)$ fixed-window anchored store, up to $2\times$ the configured quota can arrive across the reset boundary. At current municipal limits (e.g., 10 login attempts/min, 30 payment orders/min), this remains conservative and secure.
3. **HMAC Secret Rotation Impact:**
   - Rotating `RATE_LIMIT_HMAC_SECRET` produces new digests, which temporarily resets account rate-limit history. Because windows are 60 seconds, orphaned keys are purged in $\le 60$ seconds with negligible operational impact.

---

## 6. Validation Results

1. **`git diff --check` Execution:**
   - Ran `git diff --check`. Returned exit code 0 with zero whitespace or conflict errors.
2. **Code Integrity Confirmation:**
   - Zero application code, configuration logic, SQL migrations, or test files were modified during Phase 9K.7E.2.
   - All changes were strictly confined to Markdown documentation files (`docs/`).

---

## 7. Policy & Safety Invariant Affirmations

- `accountingPolicyConfirmed = false` maintained.
- `doorstepCashEnabled = false` maintained.
- `MOCK_GATEWAY` mock mode active.
- No Redis installed or connected.
- No cloud infrastructure or staging deployment initiated.
