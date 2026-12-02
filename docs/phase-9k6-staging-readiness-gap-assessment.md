# Phase 9K.6 — Staging Readiness Gap Assessment and Closure Plan

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Assessment and Planning Only (Zero Infrastructure Deployed, Zero External Connections, Zero Code Changes)
**Date:** October 2026
**Audience:** Municipal IT, Security Reviewers, DevOps Engineers, and Project Leadership

---

## 1. Executive Summary & Staging Readiness Verdict

### 1.1 Executive Verdict: **CONDITIONAL — PENDING STAGING INFRASTRUCTURE SELECTION & OPERATIONAL DRILLS**

The Smart Municipal Waste Management Platform has achieved an advanced local technical readiness state following the successful completion and verification of Phases 9K.4 and 9K.5:
- **Database Privilege Hardening Complete:** Application database roles (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) operate strictly without `SUPERUSER`, `CREATEDB`, `CREATEROLE`, or `BYPASSRLS` privileges.
- **Clean Migration Lifecycle Verified:** All nine forward-only schema migrations execute sequentially under PostgreSQL advisory locks; 25 public tables are correctly owned by the migration role; and 87 table permissions are bounded to the unprivileged runtime role.
- **Row-Level Security (RLS) Enforced:** Tenant isolation across multiple municipalities is strictly enforced by PostgreSQL RLS with session-isolated transactions (`withTenantTransaction`), preventing cross-tenant leakage.
- **Safety Policy Invariants Active:** Cash collection remains strictly deactivated (`doorstepCashEnabled = false`), unconfirmed accounting policies remain dormant (`accountingPolicyConfirmed = false`), and payments operate solely through simulated gateways (`MOCK_GATEWAY`).
- **Dependency & Build Cleanliness:** Production dependencies pass `npm audit` with **0 vulnerabilities**, and the unified build pipeline (`npm run build:all`) produces clean backend and frontend artifacts.

**However, the platform is NOT yet ready for immediate staging deployment.** Crucial infrastructure, operational, and governance prerequisites remain unprovisioned or awaiting authorized decisions:
1. **Hosting Target Undecided:** Municipal IT has not yet authorized whether staging will run on a self-hosted Linux VM with Docker Compose (Option A) or a managed cloud database/PaaS (Option B).
2. **Operational Recovery Scripts Missing:** Automated backup scripts (`pg_dump` automation, scheduled retention, WAL archiving) and non-destructive restore drill procedures do not exist in the repository.
3. **Staging Network & Ingress Untested:** Ingress IP allowlists, host firewalls, and Let's Encrypt TLS termination exist only as architecture documentation, unvalidated against real network infrastructure.
4. **Token Revocation Gap:** In-memory session handling lacks an immediate revocation/blacklisting mechanism for deactivated accounts prior to natural JWT expiration.

---

## 2. Safety Invariants & Execution Constraints

During Phase 9K.6, the following mandatory safety constraints were strictly maintained:
- **Zero Cloud or Staging Infrastructure Provisioned:** No cloud instances, virtual machines, containers, or remote resources were created.
- **Zero External Database Connections:** No connection was attempted or established to any external, municipal, shared, or production database.
- **Zero Live Money Operations:** Doorstep cash collection remains strictly disabled (`doorstepCashEnabled = false`), accounting policy remains unconfirmed (`accountingPolicyConfirmed = false`), and payment operations remain purely simulated.
- **Zero External Integrations:** No live SMS, WhatsApp, payment gateway, or municipal ERP integrations were configured or contacted.
- **Zero Code or Configuration Modifications:** No application code, SQL migrations, environment templates, or configuration files were modified during this phase.

---

## 3. Staging Prerequisites Assessment (15 Categories)

Each prerequisite category has been evaluated against the actual codebase, test evidence, and operational assets, classified according to the five required assessment states:

| # | Prerequisite Category | Classification Status | Evidence / Implementation Reference | Key Gaps & Observations |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **Infrastructure Topology & Ownership** | **Blocked by a decision or external dependency** | `docs/phase-9-staging-preparation-plan.md` Section 3; `docs/phase-9k3-staging-target-and-privilege-plan.md` Section 2 | Formal choice between Option A (Linux VM Docker Compose) and Option B (Managed DBaaS) is undecided by Municipal IT. No staging host or owner assigned. |
| **2** | **Network Segmentation & Database Isolation** | **Documented but not tested** | `docs/phase-9-staging-preparation-plan.md` Section 3.2 (NGINX + UFW + Bridge network) | Network isolation, private bridge network, and unexposed DB port (5432) are documented but have not been deployed or tested on real network hardware. |
| **3** | **TLS & Certificate Validation** | **Documented but not tested** *(Host TLS)* / **Verified by code** *(App Headers)* | `src/app.ts` lines 27–34; `docs/phase-9-staging-preparation-plan.md` Section 5.1 | HSTS, CSP, and secure headers are verified by code. Let's Encrypt / Certbot TLS termination and certificate renewal automation at NGINX are documented but untested. |
| **4** | **Secret Provisioning & Rotation** | **Documented but not tested** *(Staging)* / **Verified by code** *(Local Validation)* | `src/config/index.ts` lines 232–274; `src/db/bootstrap.ts` lines 32–55; `.env.example` | Production secret validator prevents dev placeholders and enforces >=16 char passwords in code. Staging secret injection method (file `chmod 0600` vs Vault) remains unselected. |
| **5** | **Database Roles, Migrations & RLS** | **Verified by code or executed local tests** | `src/db/bootstrap.sql`; `src/db/migrate.ts`; `src/db/pool.ts`; `tests/bootstrap-remediation.test.ts`; Phase 9K.5 audit report | All 3 roles confirmed non-superuser with no RLS bypass. All 9 migrations apply cleanly under advisory lock. 25 tables owned by migration user; 87 grants to app user. Verified by test. |
| **6** | **Backups, Retention & Restore Testing** | **Missing** | `docs/phase-9-staging-preparation-plan.md` Section 6.2 | Automated backup scripts, cron schedules, offsite storage replication, RTO/RPO targets, and automated restore drill procedures are completely missing. |
| **7** | **Application Logging & Redaction** | **Verified by code or executed local tests** | `src/utils/logger.ts`; `src/utils/redactor.ts`; `src/utils/audit-logger.ts`; `src/api/middleware/request-logger.middleware.ts`; `tests/logging-redaction.test.ts` | Resolved in Phase 9K.7C. High-performance structured JSON logging via Pino with centralized recursive PII redaction (`[REDACTED]`), request correlation IDs, security audit events, and 16 automated tests inspecting serialized log output. |
| **8** | **Authentication, Token Expiry & Revocation** | **Verified by code or executed local tests** | `src/services/auth.service.ts`; `src/api/middleware/auth.middleware.ts`; `tests/account-deactivation.test.ts` | Bcrypt hashing, JWT generation, configurable expiry, and authoritative database active account checks enforced in requireAuth. Deactivated users are immediately denied. |
| **9** | **Rate Limiting & Multi-Instance Behavior** | **Partially Verified by code / Open (Multi-Instance)** | `src/services/rate-limit-store.interface.ts`; `src/services/memory-rate-limit-store.ts`; `src/services/rate-limit-store.factory.ts`; `src/api/middleware/rate-limit.middleware.ts`; `tests/rate-limiter.test.ts` | Storage abstraction (`RateLimitStore`), in-memory store with active TTL cleanup, fail-closed failure policy, and tenant-aware key isolation verified in Phase 9K.7D. In Phase 9K.7E, remediated all audit findings: dual-layer payment creation limiting, login brute-force defense via HMAC-keyed account limiter, telemetry CGNAT device-level limiter, webhook protection, and window semantics documentation. Distributed multi-instance coordination remains open pending shared store (Redis) deployment in staging. |
| **10** | **`/health` & `/ready` Probes** | **Verified by code or executed local tests** | `src/app.ts` lines 81–129; `tests/staging-hardening.test.ts` | Process liveness (`/health`) and bounded 2000ms database connectivity probe (`/ready` returning 200 or 503) are verified by code and integration tests. |
| **11** | **Frontend/Backend Origin & CORS** | **Verified by code or executed local tests** | `src/config/index.ts` lines 100–118; `src/app.ts` lines 36–52; `tests/staging-hardening.test.ts` | Strict origin allowlisting (`CORS_ALLOWED_ORIGINS`), preflight OPTIONS handling (HTTP 204), and production validator enforcement are verified by code and tests. |
| **12** | **Dependency Checks & Repeatable Builds** | **Verified by code or executed local tests** | `package.json`; `package-lock.json`; `npm audit` execution (October 2026) | `npm run build:all` compiles backend TypeScript and Vite frontend cleanly. `npm audit --omit=dev` and `npm audit` report 0 vulnerabilities. |
| **13** | **Synthetic Data Seeding & Isolation** | **Verified by code or executed local tests** | `src/db/seed.ts`; `tests/seed.test.ts` | Seeding populates Verdant Hills and Oceanfront Nagar Panchayat with `is_demo = true`, synthetic phone numbers (555-prefix), and fictitious coordinates. Zero live citizen data. |
| **14** | **Monitoring, Alerting & Incident Response** | **Missing** | `docs/phase-9-staging-preparation-plan.md` Section 6.1 | No metrics exporter (`/metrics`), alerting thresholds (error rate >1%, DB pool saturation >80%), or documented operational incident escalation runbooks exist. |
| **15** | **Payment & Cash-Collection Controls** | **Verified by code or executed local tests** | `src/config/index.ts` lines 171–226; `src/api/routes/payment.routes.ts`; `src/api/routes/driver.routes.ts` | `doorstepCashEnabled = false` (HTTP 403), `accountingPolicyConfirmed = false` (null timing), and `MOCK_GATEWAY` simulator verified in code and integration tests. |

---

## 4. Prioritized Findings Register

The assessment identified 9 specific gaps across technical, operational, and organizational dimensions. Each finding is cataloged below with impact, remediation, approval requirements, and closure criteria:

```
┌───────────────┬─────────────────────────────────────────────────────────────┬──────────┐
│ Finding ID    │ Title                                                       │ Severity │
├───────────────┼─────────────────────────────────────────────────────────────┼──────────┤
│ GAP-01        │ Staging Hosting Architecture & Host Ownership Undecided     │ High     │
│ GAP-02        │ Automated Backup, Retention & Restore Drill Scripts Missing │ High     │
│ GAP-03        │ Staging Secret Provisioning & Storage Mechanism Undefined   │ Medium   │
│ GAP-04        │ In-Memory Rate Limiting Lacks Multi-Instance Coordination   │ Medium   │
│ GAP-05        │ Token Blacklist / Immediate Account Revocation Missing      │ Medium   │
│ GAP-06        │ Centralized Monitoring & Alerting Thresholds Missing        │ Medium   │
│ GAP-07        │ Staging Host Ingress Firewall & IP Allowlist Unverified     │ Low      │
│ GAP-08        │ Structured JSON Logging & PII Masking (Resolved in 9K.7C)   │ Resolved │
│ GAP-09        │ Municipal Financial & Tax Policies Unconfirmed (By Design)  │ Info     │
└───────────────┴─────────────────────────────────────────────────────────────┴──────────┘
```

### Detailed Finding Sheets

#### GAP-01 — Staging Hosting Architecture & Host Ownership Undecided
- **Severity:** High
- **Category:** Infrastructure Topology & Governance
- **Evidence:** `docs/phase-9-staging-preparation-plan.md` Section 3; `docs/phase-9k3-staging-target-and-privilege-plan.md` Section 2.
- **Potential Impact:** Inability to provision staging environment; risk of deploying to unapproved cloud infrastructure; budget overruns or security boundary misalignments.
- **Recommended Action:** Municipal IT and project leadership must formally select between Option A (Single-Host Containerized Linux VM) and Option B (Managed DBaaS/PaaS) via an Architectural Decision Record (ADR).
- **Can Address Locally?** No.
- **Approval Required:** Municipal IT Director, DevOps Lead, and Project Sponsor.
- **Closure Evidence:** Signed ADR and designated staging VM/cloud account with named operational owner.

#### GAP-02 — Automated Backup, Retention & Restore Drill Scripts Missing
- **Severity:** High
- **Category:** Backups and Disaster Recovery
- **Evidence:** Inspection of repository confirms `scripts/` contains only `dev-server.ts` and `verify-browser-cdp.ts`. No `pg_dump`, snapshot, or restore automation exists.
- **Potential Impact:** Irrecoverable loss of staging data or test history upon failure; inability to prove recovery point objective (RPO) or recovery time objective (RTO) for production readiness audits.
- **Recommended Action:** Author `scripts/db-backup.sh` and `scripts/db-restore.sh` supporting automated timestamped dumps, checksum verification, compression, and non-destructive restore into an isolated verification database.
- **Can Address Locally?** Yes (scripts and test harness can be developed and validated against local/container PostgreSQL).
- **Approval Required:** Municipal IT sign-off on RPO/RTO objectives and offsite backup storage retention policies.
- **Closure Evidence:** Executed restore drill proving clean restore of a seeded database snapshot with identical row counts and passing health checks.

#### GAP-03 — Staging Secret Provisioning & Storage Mechanism Undefined
- **Severity:** Medium
- **Category:** Secret Management
- **Evidence:** `.env.example` documents environment variables, and `src/config/index.ts` validates production credential complexity, but no staging secret distribution mechanism (e.g., Vault, AWS Secrets Manager, or restricted file `chmod 0600`) is established.
- **Potential Impact:** Accidental leakage of staging secrets in shell history, unencrypted configuration files, or world-readable permissions on the staging host.
- **Recommended Action:** Establish standard staging secret deployment procedure: if Option A is selected, use a dedicated `.env.staging` owned by non-root user `deploy` with `chmod 0600`; if Option B, integrate cloud secret manager.
- **Can Address Locally?** Partially (can author secret template and file-permission validation script).
- **Approval Required:** Municipal IT Security Officer.
- **Closure Evidence:** Verified staging configuration where secrets are injected securely without being exposed in process arguments or accessible by unauthorized users.

#### GAP-04 — In-Memory Rate Limiting Lacks Multi-Instance Coordination (Abstraction & Audit Remediations Complete; Shared Backend Open)
- **Severity:** Medium (Partially Addressed — Local Storage Abstraction & Route Protections Complete; Distributed Store Open)
- **Category:** Rate Limiting & Scalability
- **Evidence:** `src/services/rate-limit-store.interface.ts`, `src/services/memory-rate-limit-store.ts`, `src/services/rate-limit-store.factory.ts`, `src/api/middleware/rate-limit.middleware.ts`, `src/config/index.ts`, `tests/rate-limiter.test.ts`.
- **Phase 9K.7D, 9K.7E & 9K.7E.2 Remediation:** Created `RateLimitStore` typed interface, implemented `MemoryRateLimitStore` with active TTL cleanup, added fail-fast configuration validation rejecting unsupported backends at startup, implemented fail-closed error handling (HTTP 503) for store failures, and verified tenant-isolated key generation. Remediated all audit findings and reconciled documentation: dual-layer payment creation limiting (pre-auth IP 30 req/min + post-auth user/tenant 30 req/min), login brute-force defense via HMAC-SHA256 account keying (10 req/min, normalized with `.trim().toLowerCase()`) with production secret validation, fleet telemetry CGNAT starvation defense via post-auth device rate limiting (120 req/min), payment webhook rate limiting (120 req/min), window semantics clarification and burst tests, active store size metrics, and documented HMAC secret rotation lifecycle.
- **Current Status:** **OPEN.** Multi-instance rate limiting requires deploying a shared atomic store (e.g., Redis) and driver adapter in staging. The in-memory store remains process-local and counters multiply across $N$ instances.
- **Closure Evidence Needed:** Deployment of a shared Redis cluster in staging with integration tests proving coordinated counters across multiple container processes.

#### GAP-05 — Token Blacklist / Immediate Account Revocation (RESOLVED IN PHASE 9K.7B)
- **Severity:** Medium (Resolved)
- **Category:** Authentication & Session Security
- **Evidence:** `src/services/auth.service.ts` (`getUserAccountStatus`), `src/api/middleware/auth.middleware.ts` (`requireAuth`), and `tests/account-deactivation.test.ts`.
- **Status:** **RESOLVED.** `requireAuth` now authoritatively checks `users.is_active` in PostgreSQL on every protected request. When an account is deactivated or deleted, any previously issued, unexpired JWT is immediately denied with HTTP 403 `USER_DEACTIVATED` or HTTP 401 `USER_NOT_FOUND`. Database connection failures fail closed with HTTP 503 `DATABASE_UNAVAILABLE`. All 14 tests verified.

#### GAP-06 — Centralized Monitoring & Alerting Thresholds Missing
- **Severity:** Medium
- **Category:** Observability & Incident Response
- **Evidence:** Application outputs unformatted console logs; no metric endpoints (`/metrics`) or integration with Prometheus, Datadog, or CloudWatch exist.
- **Potential Impact:** Delayed detection of service outages, silent database connection pool exhaustion, or unobserved API error rate spikes during pilot testing.
- **Recommended Action:** Define baseline staging alerting thresholds (e.g., HTTP 5xx error rate > 1%, `/ready` probe failure for > 30 seconds, database pool active connections > 80%) and document notification runbook.
- **Can Address Locally?** Partially (health check probes are ready; metric instrumentation can be added).
- **Approval Required:** Municipal IT Operations team (selection of monitoring stack).
- **Closure Evidence:** Documented monitoring configuration and successful simulated alert notification triggered by database disconnection.

#### GAP-07 — Staging Host Ingress Firewall & IP Allowlist Unverified
- **Severity:** Low
- **Category:** Network Segmentation & Ingress
- **Evidence:** `docs/phase-9-staging-preparation-plan.md` Section 3.2 details UFW firewall rules and NGINX IP allowlisting, but these have not been deployed on physical or virtual network interfaces.
- **Potential Impact:** Unintended exposure of staging API to public internet port scanners or automated exploit traffic.
- **Recommended Action:** Configure staging host firewall (UFW) to allow only ports 22 (SSH via VPN) and 443 (HTTPS), with NGINX configured to restrict access to municipal VPN and office IP CIDR blocks.
- **Can Address Locally?** No.
- **Approval Required:** Municipal IT Network Administrator (providing official IP CIDR ranges).
- **Closure Evidence:** Network port scan (nmap) and external curl test confirming that non-allowlisted IP addresses receive HTTP 403 Forbidden or dropped connections.

#### GAP-08 — Structured JSON Logging & PII Masking Pipeline (Resolved in Phase 9K.7C)
- **Severity:** Low (Resolved)
- **Category:** Application Logging & Compliance
- **Evidence:** `src/utils/logger.ts`, `src/utils/redactor.ts`, `src/utils/audit-logger.ts`, `src/api/middleware/request-logger.middleware.ts`, `src/api/middleware/error.middleware.ts`.
- **Potential Impact:** Previously, inability to parse unstructured logs or risk of accidental credential/PII leakage.
- **Remediation Implemented (Phase 9K.7C):** Integrated `pino` high-speed structured logger emitting single-line JSON records. Implemented centralized recursive deep redaction (`src/utils/redactor.ts`) covering passwords, tokens, JWTs, OTPs, bank/IFSC, and citizen PII with `[REDACTED]`. Bound request correlation IDs (`X-Request-Id`) across request lifecycles. Created dedicated security audit event logger (`recordSecurityAudit`).
- **Verification Evidence:** `tests/logging-redaction.test.ts` passing all 16 scenarios, asserting directly on raw serialized stream outputs. Full test suite passing.

#### GAP-09 — Municipal Financial & Tax Policies Unconfirmed (By Design)
- **Severity:** Informational
- **Category:** Municipal Governance & Accounting Invariants
- **Evidence:** `src/config/index.ts` lines 171–213: `taxPolicyConfirmed = false`, `accountingPolicyConfirmed = false`, `dataRetentionConfirmed = false`, `doorstepCashEnabled = false`.
- **Potential Impact:** Expected and mandatory safety state for pilot. Features remain dormant to prevent unauthorized financial postings or premature compliance assertions.
- **Recommended Action:** Maintain all unconfirmed flags as `false` throughout the staging pilot. Formal activation requires written legal and CFO sign-off.
- **Can Address Locally?** N/A (verified in code and configuration).
- **Approval Required:** Municipal Chief Financial Officer (CFO), Municipal Commissioner, and Legal Counsel.
- **Closure Evidence:** Audit verification confirming all unconfirmed flags evaluate to `false` during staging preflight checks.

---

## 5. Required Owner Decisions Register

The following six decisions cannot be made by autonomous agents or engineering assumptions; each requires explicit review and written authorization from designated human stakeholders:

```
┌────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┐
│ #  │ Decision Title                       │ Options & Proposed Recommendation        │ Required Authorized Owner     │
├────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┤
│ D1 │ Staging Infrastructure Target        │ Option A (Single VM Docker Compose) vs   │ Municipal IT Director &       │
│    │                                      │ Option B (Managed DBaaS/PaaS).           │ Lead Infrastructure Architect │
│    │                                      │ Proposal: Option A for staging pilot.    │                               │
├────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┤
│ D2 │ Staging Domain & Network Access      │ Public FQDN with IP allowlist vs         │ Municipal Network Admin &     │
│    │                                      │ Internal-only VPN domain.                │ IT Security Officer           │
│    │                                      │ Proposal: VPN/allowlist-restricted FQDN. │                               │
├────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┤
│ D3 │ Secret Management Method             │ Restricted host file (.env chmod 0600) vs│ Municipal IT Security Officer │
│    │                                      │ Cloud Secret Manager (Vault/AWS SM).     │                               │
│    │                                      │ Proposal: Restricted file for Option A.  │                               │
├────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┤
│ D4 │ Backup & Disaster Recovery Targets   │ RPO (e.g. 24h) and RTO (e.g. 2h);        │ Municipal IT Operations &     │
│    │                                      │ Offsite backup retention schedule.       │ Data Governance Committee     │
│    │                                      │ Proposal: Daily dump, 7-day retention.   │                               │
├────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┤
│ D5 │ Rate Limiting & Session Architecture │ Single-instance in-memory vs             │ Backend Lead & Systems        │
│    │                                      │ Shared Redis cache for clustering.       │ Architect                     │
│    │                                      │ Proposal: Single-instance for pilot.     │                               │
├────┬──────────────────────────────────────┬──────────────────────────────────────────┬───────────────────────────────┤
│ D6 │ Payment & Cash Legal Policies        │ Maintain mock gateway & disabled cash vs │ Municipal CFO, Tax Counsel &  │
│    │                                      │ Live banking partner onboarding.         │ Municipal Commissioner        │
│    │                                      │ Proposal: Keep mock/disabled for pilot.  │                               │
└────┴──────────────────────────────────────┴──────────────────────────────────────────┴───────────────────────────────┘
```

> [!IMPORTANT]
> All recommendations listed above represent proposed engineering baselines. None of these recommendations constitute an approved decision until formally authorized by the respective owner.

---

## 6. Phased Closure Plan

To systematically close the identified gaps without introducing regressions, remediation is partitioned into four sequential phases. **No phase may begin without formal sign-off of its predecessor.**

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Phase A: Local Code & Configuration Hardening (Local Workspace Only — No Infra)         │
│  - Task A.1: Backup and Restore Shell Scripts (pg_dump & verify harness)               │
│  - Task A.2: Pluggable Rate-Limiter Storage Interface                                  │
│  - Task A.3: User Status / Token Version Invalidation Check in AuthService             │
│  - Task A.4: Structured JSON Logging & PII Redaction Filter                            │
└────────────────────────────────────────┬───────────────────────────────────────────────┘
                                         │
                                         ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Phase B: Staging Infrastructure & Security Controls (Requires Municipal IT Provisioning)│
│  - Task B.1: Architectural Decision Record (ADR) Authorization (D1–D5)                 │
│  - Task B.2: Staging Host OS Hardening, Non-Root User & UFW Firewall Setup             │
│  - Task B.3: NGINX Ingress Proxy, TLS Certificate & IP Allowlist Deployment           │
│  - Task B.4: Staging Secret Ingestion & Permission Verification (0600)                 │
└────────────────────────────────────────┬───────────────────────────────────────────────┘
                                         │
                                         ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Phase C: Deployment Rehearsal & Operational Recovery Validation                        │
│  - Task C.1: Database Bootstrap Rehearsal via Cluster Admin on Staging DB              │
│  - Task C.2: Sequential Schema Migration (1–9) & Synthetic Seeding Rehearsal           │
│  - Task C.3: Containerized Application Startup & Probe Verification (/health, /ready)  │
│  - Task C.4: Database Backup & Restore Drill Rehearsal                                 │
└────────────────────────────────────────┬───────────────────────────────────────────────┘
                                         │
                                         ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Phase D: Staging Acceptance Review & Pilot Sign-Off                                    │
│  - Task D.1: End-to-End Synthetic Pilot User Flow Verification (Citizen, Driver, Admin)│
│  - Task D.2: Security & Network Penetration Verification (CORS, Rate Limit, Ingress)   │
│  - Task D.3: Policy Invariant Audit (accountingPolicyConfirmed=false, cash=disabled)   │
│  - Task D.4: Final Staging Acceptance Sign-Off by Municipal Leadership                 │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### Phase A: Local Code & Configuration Hardening
*Scope: Local repository changes only. Zero external infrastructure required.*

#### Task A.1: Backup and Restore Automation Scripts
- **Dependencies:** None.
- **Action:** Create `scripts/db-backup.sh` and `scripts/db-restore.sh` with parameter validation, compressed output, SHA-256 checksum generation, and dry-run restore capability.
- **Acceptance Criteria:** Backup script produces valid compressed dump file from PostgreSQL; restore script recreates schema and tables in a scratch database matching source record counts.
- **Verification Evidence:** Automated test in local test harness executing full backup-and-restore cycle.
- **Approvals Required:** None (local development).

#### Task A.2: Pluggable Rate-Limiter Storage Interface
- **Dependencies:** None.
- **Action:** Refactor `src/api/middleware/rate-limit.middleware.ts` to accept an abstract `RateLimitStore` provider interface, preserving in-memory store as default.
- **Acceptance Criteria:** Existing rate-limiting test suites pass unchanged; interface allows seamless injection of Redis store in clustered environments.
- **Verification Evidence:** `tests/rate-limit.test.ts` passes with 100% assertions.
- **Approvals Required:** None.

#### Task A.3: Active User & Token Revocation Check
- **Dependencies:** None.
- **Action:** Add user deactivation check to `AuthService.getVerifiedMembership` and sensitive API endpoints so that deactivating a membership immediately blocks further access regardless of JWT expiration.
- **Acceptance Criteria:** Suspended or deactivated user receives HTTP 403 / HTTP 401 immediately upon next request.
- **Verification Evidence:** Unit test verifying token rejection upon user status change.
- **Approvals Required:** None.

#### Task A.4: Structured JSON Logger & PII Masking
- **Dependencies:** None.
- **Action:** Implement lightweight structured logging formatter that automatically redacts `password`, `token`, `otp`, and `mobileNumber` fields before outputting to stdout/stderr.
- **Acceptance Criteria:** All logs emitted in valid single-line JSON format; sensitive fields replaced with `[REDACTED]`.
- **Verification Evidence:** Unit tests asserting output format and redaction.
- **Approvals Required:** None.

---

### Phase B: Staging Infrastructure & Security Controls
*Scope: Provisioning and hardening of isolated staging infrastructure.*

#### Task B.1: Architectural Decision Record (ADR) Authorization
- **Dependencies:** Completion of Phase A; review of Phase 9K.6 report.
- **Action:** Formally record decisions D1 through D5 in an ADR signed by Municipal IT and Project Leadership.
- **Acceptance Criteria:** Explicit selection of hosting model, staging domain, IP allowlist CIDRs, and secret management method.
- **Verification Evidence:** Signed ADR document in `docs/adr/`.
- **Approvals Required:** Municipal IT Director, Lead Architect.

#### Task B.2: Staging Host Provisioning & OS Hardening
- **Dependencies:** Task B.1.
- **Action:** Provision Ubuntu 24.04 LTS host; configure non-root service accounts; apply security patches; configure UFW firewall to block all ports except 22 (SSH via VPN) and 443 (HTTPS).
- **Acceptance Criteria:** Unnecessary OS services disabled; SSH restricted to key-based auth; firewall active.
- **Verification Evidence:** Host audit report and port-scan verification.
- **Approvals Required:** Municipal IT Operations.

#### Task B.3: NGINX Ingress Proxy & TLS Deployment
- **Dependencies:** Task B.2.
- **Action:** Install and configure NGINX reverse proxy with Let's Encrypt TLS certificate; configure IP allowlist; configure HTTP-to-HTTPS redirect; sanitize incoming `X-Forwarded-For` headers.
- **Acceptance Criteria:** Staging domain serves valid TLS certificate; unauthorized external IPs receive HTTP 403 Forbidden.
- **Verification Evidence:** SSL Labs / testssl.sh report showing TLS 1.2/1.3 with A+ rating; curl verification of IP restriction.
- **Approvals Required:** Municipal Network Security Lead.

#### Task B.4: Staging Secret Provisioning
- **Dependencies:** Task B.1, B.2.
- **Action:** Deploy staging secrets per authorized method (e.g. `.env.staging` with permissions `0600` owned by non-root user).
- **Acceptance Criteria:** Production validator (`validateProductionConfig()`) passes with zero warnings; secrets are not readable by other users.
- **Verification Evidence:** File permission check (`ls -l .env.staging`) showing `0600`.
- **Approvals Required:** Municipal Security Officer.

---

### Phase C: Deployment Rehearsal & Recovery Validation
*Scope: End-to-end execution of bootstrap, migration, seeding, and recovery drills on staging host.*

#### Task C.1: Database Bootstrap Rehearsal
- **Dependencies:** Tasks B.2, B.4.
- **Action:** Execute `npm run db:bootstrap` against staging PostgreSQL using cluster administrator credentials.
- **Acceptance Criteria:** Tripartite roles (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) created without superuser or bypassrls privileges.
- **Verification Evidence:** SQL query output verifying role attributes (`rolsuper=false`, `rolbypassrls=false`).
- **Approvals Required:** Database Administrator.

#### Task C.2: Schema Migrations & Synthetic Data Seeding
- **Dependencies:** Task C.1.
- **Action:** Run `npm run migrate` followed by `npm run seed`.
- **Acceptance Criteria:** All 9 migrations apply in order; 25 tables owned by `waste_migration_user`; synthetic demo tenants seeded with `is_demo = true`.
- **Verification Evidence:** Migration table output and record count validation.
- **Approvals Required:** Database Administrator.

#### Task C.3: Containerized Application Packaging & Startup
- **Dependencies:** Tasks B.3, C.2.
- **Action:** Build and launch containerized application; verify reverse proxy routing.
- **Acceptance Criteria:** `GET /health` returns 200 OK; `GET /ready` returns 200 OK with `database: "CONNECTED"`.
- **Verification Evidence:** HTTP curl responses for health and ready endpoints.
- **Approvals Required:** DevOps Lead.

#### Task C.4: Database Backup & Restore Drill Rehearsal
- **Dependencies:** Task C.3.
- **Action:** Execute `scripts/db-backup.sh` to capture staging baseline; simulate database corruption in a scratch DB; execute `scripts/db-restore.sh`.
- **Acceptance Criteria:** Restore completes within target RTO; restored database passes integrity check and all API health probes.
- **Verification Evidence:** Documented restore log with timestamps and checksum verifications.
- **Approvals Required:** Municipal IT Operations.

---

### Phase D: Staging Acceptance Review & Pilot Sign-Off
*Scope: Final acceptance testing, security validation, and formal pilot authorization.*

#### Task D.1: End-to-End Synthetic User Flow Validation
- **Dependencies:** Task C.3.
- **Action:** Execute synthetic end-to-end test scenarios across citizen complaint filing, fleet telemetry tracking, and municipal administrative dashboard views.
- **Acceptance Criteria:** All test workflows succeed using synthetic data without errors.
- **Verification Evidence:** Test execution log and screenshot evidence.
- **Approvals Required:** QA Lead.

#### Task D.2: Security & Network Penetration Verification
- **Dependencies:** Task D.1.
- **Action:** Execute automated security check validating CORS preflight, rate-limit headers (429 on abuse), and cross-tenant RLS isolation.
- **Acceptance Criteria:** Zero unauthorized cross-tenant data access; rate-limit headers active; CORS enforces allowlist.
- **Verification Evidence:** Security audit log.
- **Approvals Required:** IT Security Reviewer.

#### Task D.3: Policy Invariant Audit
- **Dependencies:** Task D.1.
- **Action:** Independently verify that `accountingPolicyConfirmed = false`, `doorstepCashEnabled = false`, and payments use `MOCK_GATEWAY`.
- **Acceptance Criteria:** All invariant checks pass with zero deviations.
- **Verification Evidence:** Audit log confirming safety defaults.
- **Approvals Required:** Compliance Auditor.

#### Task D.4: Formal Staging Pilot Sign-Off
- **Dependencies:** Tasks D.1 through D.3.
- **Action:** Present staging environment and test results to municipal leadership for formal authorization to commence staging pilot.
- **Acceptance Criteria:** Written sign-off from all required stakeholders.
- **Verification Evidence:** Signed Staging Acceptance Certificate.
- **Approvals Required:** Municipal Commissioner, IT Director, CFO.

---

## 7. Safety Confirmation & Compliance Attestation

We hereby attest that during the execution of Phase 9K.6:
1. **No Cloud or Staging Infrastructure Was Deployed:** No servers, virtual machines, cloud databases, or network resources were created or modified.
2. **No External Database Was Connected:** All checks and evaluations were performed strictly against local repository files, configuration templates, and previously executed local tests.
3. **No Secrets Were Committed or Exposed:** No plaintext secrets or staging credentials were generated, exposed, or committed to version control.
4. **Safety Policies Remained Deactivated:** `accountingPolicyConfirmed` remains `false`, `doorstepCashEnabled` remains `false`, and live payments, cash collection, SMS, and external integrations remain strictly disabled.
5. **No Code or Schema Changes Occurred:** The repository code, SQL migrations, and environment configuration remain identical to the validated state from Phase 9K.5.

---

## 8. Summary of Top Blockers & Recommended Next Step

### Top 3 Blockers Before Staging Deployment:
1. **Decision D1 (Hosting Model):** Municipal IT must authorize Option A (Single VM Docker Compose) or Option B (Managed DBaaS).
2. **Finding GAP-02 (Operational Recovery Scripts):** Automated backup, checksum, and restore drill scripts must be authored and verified locally.
3. **Decision D2 (Ingress & Network Access):** Municipal network administrators must provide the approved IP allowlist CIDR blocks for staging ingress.

### Recommended Next Step:
Proceed to **Phase 9K.7 (Phase A Remediation — Local Operational Scripting and Code Hardening)**:
- Author and test `scripts/db-backup.sh` and `scripts/db-restore.sh` using the local disposable test database.
- Refactor the rate limiter to use a pluggable store interface.
- Implement token version invalidation and structured JSON logging.
- Maintain all safety invariants and zero-infrastructure constraints.
