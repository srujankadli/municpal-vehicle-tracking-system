# Phase 9K.29: Production-Readiness Remediation Roadmap

**Target Deployment Horizon:** Next Month  
**Target Architecture:** Multi-Tenant Municipal Solid Waste Platform  
**Audit Reference:** `docs/phase-9k29-comprehensive-application-audit.md`  

---

## Roadmap Overview & Remediation Principles

This document specifies an ordered, phased roadmap to resolve all findings in the Gap Register (`GAP-01` through `GAP-07`) and prepare the platform for real database, external payment gateway, and municipal authority integration.

### Core Remediation Rules:
1. **Zero Degradation of Invariants:** Tenant isolation, PostgreSQL RLS, double-entry mathematical balance, and audit immutability must never be compromised.
2. **Phase Independence:** Each phase has clear prerequisites, strict acceptance criteria, verifiable test suites, and explicit stop conditions.
3. **No Premature Feature Expansion:** Remediation focuses solely on production readiness, integration reliability, and security hardening.

---

## Phase 1: Frontend API Client Centralization & Performance Optimization

### 1.1 Scope
- **Resolve GAP-01:** Refactor `frontend/src/screens/driver/DriverPortal.tsx` and `frontend/src/screens/admin/AdminOverview.tsx` to eliminate all direct browser `fetch()` invocations.
- Ensure all network calls route through `apiClient`, prepending `VITE_API_BASE_URL` and utilizing centralized error handling and 401 token refresh/logout handlers.
- **Resolve GAP-07:** Implement React lazy-loading (`React.lazy` and `Suspense`) in `frontend/src/App.tsx` for admin, driver, and citizen screens to eliminate the bundle size warning (> 500 kB) during `npm run frontend:build`.

### 1.2 Prerequisites
- Existing local dev server running; no external dependencies required.

### 1.3 Acceptance Criteria
1. Zero instances of raw `fetch()` in any frontend screen file (`grep "fetch(" frontend/src/screens/` returns 0).
2. `VITE_API_BASE_URL` properly targets external API gateways when specified.
3. `npm run frontend:build` produces separate code-split chunks with no individual chunk exceeding 500 kB.

### 1.4 Required Tests
- `npx tsx --test tests/frontend-ui.test.ts`
- `npx tsx --test tests/driver-workforce-ui.test.ts`
- `npx tsx tests/phase-9k26-live-verification.ts`
- `npm run frontend:build`

### 1.5 Stop Conditions
- Any degradation in screen load time or broken API request in `DriverPortal` or `AdminOverview`.

---

## Phase 2: Operations Tooling & Distributed Redis Staging Readiness

### 2.1 Scope
- **Resolve GAP-03:** Author native PowerShell operational scripts (`scripts/db-backup.ps1` and `scripts/db-restore.ps1`) providing native Windows CLI backup/restore capabilities alongside the existing POSIX bash scripts.
- **Resolve GAP-04:** Prepare staging environment for distributed rate limiting by configuring `RATE_LIMIT_STORE='redis'` with cluster connection pooling and fail-closed safety.

### 2.2 Prerequisites
- Phase 1 complete.
- Local or staging Redis instance available on port 6379 (or via cloud provider).

### 2.3 Acceptance Criteria
1. `scripts/db-backup.ps1` executes `pg_dump` and generates verified `.sql` / `.dump` archives with SHA-256 checksums.
2. `scripts/db-restore.ps1` safely verifies database readiness before restoring schemas.
3. In multi-process environment, rate-limit counters increment atomically in Redis without isolated memory caches.

### 2.4 Required Tests
- `npx tsx --test tests/db-backup-restore.test.ts`
- `npx tsx --test tests/rate-limiter.test.ts`
- `npx tsx --test tests/redis-rate-limiter.test.ts`
- `npx tsx --test tests/redis-live-tcp.integration.test.ts`

### 2.5 Stop Conditions
- Redis connection timeout causing unhandled application crashes or failure to fall back gracefully.

---

## Phase 3: Statutory Policy Finalization & Real Payment Gateway Adapter

### 3.1 Scope
- **Resolve GAP-02:** Formalize the Six Statutory Municipal Policy decisions with municipal stakeholders:
  1. Statutory GST tax exemption or rate (`TAX_POLICY_CONFIRMED`).
  2. Revenue recognition timing and fee allocation (`ACCOUNTING_POLICY_CONFIRMED`).
  3. Data retention schedules (`DATA_RETENTION_CONFIRMED`).
  4. Property identifier strategy (`PROPERTY_ID_STRATEGY`).
  5. Grievance photo upload and privacy blurring (`COMPLAINT_PHOTOS_ALLOWED`).
  6. ERP settlement boundary export format (`ERP_SETTLEMENT_ENABLED`).
- **Resolve GAP-05:** Implement a production payment adapter (e.g. `RazorpayPaymentAdapter` or `PayUPaymentAdapter`) implementing the existing `IPaymentGatewayAdapter` interface, with authentic HMAC-SHA256 webhook signature validation.

### 3.2 Prerequisites
- Formal municipal council resolutions approving policy settings.
- Production merchant account credentials and webhook secrets.

### 3.3 Acceptance Criteria
1. Statutory flags toggled to `true` with non-null configuration values in `.env`.
2. Production gateway orders created securely via backend API.
3. Gateway capture webhooks verified with cryptographic HMAC signatures.
4. Balanced double-entry journal entries posted automatically to General Ledger on payment capture.
5. Invariant `doorstepCashEnabled = false` preserved unless specifically approved by municipal council.

### 3.4 Required Tests
- `npx tsx --test tests/config.test.ts`
- `npx tsx --test tests/payment-sandbox.test.ts`
- `npx tsx --test tests/payments.test.ts`
- `npx tsx --test tests/accounting-service.test.ts`
- `npx tsx --test tests/ledger-hardening.test.ts`

### 3.5 Stop Conditions
- Any journal imbalance (`Debits != Credits`) or webhook replay vulnerability.

---

## Phase 4: Production Hardware Telemetry & SMS Gateway Integration

### 4.1 Scope
- **Resolve GAP-06:** Implement an edge protocol listener service (TCP/UDP) to ingest raw AIS-140 GPS telematics packets from in-vehicle tracking hardware, parse coordinates, and forward to `/api/v1/telemetry/ingest` with authenticated device tokens.
- Implement an authentic SMS gateway adapter (CDAC / Gupshup / Twilio) to deliver statutory challenge OTPs and grievance status notifications to citizen mobile numbers.

### 4.2 Prerequisites
- Phase 3 complete.
- In-vehicle AIS-140 GPS trackers installed with active cellular SIM cards.
- Approved DLT SMS templates and gateway credentials.

### 4.3 Acceptance Criteria
1. Hardware GPS trackers stream live coordinates into the platform with latency < 5 seconds.
2. Ingestion pipeline rejects drift > 30s into future and enforces 2KB payload bounds.
3. Live SMS dispatched and received on registered citizen devices during verification workflows.

### 4.4 Required Tests
- `npx tsx --test tests/vehicle-tracking.test.ts`
- `npx tsx --test tests/complaint-api.test.ts`
- Hardware field testing with municipal collection trucks.

### 4.5 Stop Conditions
- Telemetry ingestion throughput causing database connection pool exhaustion or latency spikes > 250ms.

---

## Phase 5: Production Staging Pre-Flight & Cutover Gate

### 5.1 Scope
- Execute full rehearsal on production staging infrastructure.
- Run database migrations on managed PostgreSQL 16+ cluster with connection pooling (e.g. PgBouncer).
- Run end-to-end security audit and penetration test.

### 5.2 Prerequisites
- Phases 1 through 4 complete.
- Target cloud infrastructure provisioned with TLS certificates and domain bindings.

### 5.3 Acceptance Criteria
1. `validateProductionConfig()` returns `{ valid: true, errors: [] }`.
2. Zero RLS bypasses or cross-tenant data leaks under high concurrent load (500 virtual users).
3. Database backup and point-in-time recovery verified on the production cluster.
4. Municipal leadership sign-off on end-to-end pilot workflows.

### 5.4 Required Tests
- `npm test` (All 36 test suites executed with 100% pass rate)
- `npm run build:all`
- `npx tsx tests/live-e2e-verification.ts`

### 5.5 Stop Conditions
- Any security vulnerability, failed migration, or data leakage observed during pre-flight drills.
