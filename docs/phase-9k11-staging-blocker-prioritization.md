# Phase 9K.11 — Staging Blocker Prioritization and Decision Register

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.11
**Document Type:** Staging Readiness Plan, Blocker Prioritization & Governance Register
**Operational Status:** Planning & Documentation Only — Zero Infrastructure Provisioned — Zero Code Changes
**Baseline Inputs Consolidated:**
- [`docs/phase-9k10-recovery-closeout.md`](file:///d:/project/docs/phase-9k10-recovery-closeout.md) — Recovery Closeout Report
- [`docs/phase-9k8-governance-and-recovery-readiness-plan.md`](file:///d:/project/docs/phase-9k8-governance-and-recovery-readiness-plan.md) — Governance & Recovery Readiness Plan
- [`docs/phase-9k7f-consolidated-local-security-review.md`](file:///d:/project/docs/phase-9k7f-consolidated-local-security-review.md) — Security Review & Readiness Baseline
- [`docs/phase-9k6-staging-readiness-gap-assessment.md`](file:///d:/project/docs/phase-9k6-staging-readiness-gap-assessment.md) — Staging Readiness Gap Assessment
- [`docs/phase-9-staging-preparation-plan.md`](file:///d:/project/docs/phase-9-staging-preparation-plan.md) — Staging Preparation Architecture Plan
- [`docs/phase-9-staging-preflight-audit.md`](file:///d:/project/docs/phase-9-staging-preflight-audit.md) — Staging Preflight Audit Report

---

## 1. Executive Summary & Policy Invariants

Following the successful completion of the **Phase 9K.10** database recovery closeout, this report reconciles the full register of open technical blockers, external dependencies, and municipal policy decisions required prior to staging deployment.

### 1.1 Strict Governance & Safety Invariants
In accordance with platform safety constraints:
- **Zero Deployment / Zero Infrastructure:** No cloud resources, virtual machines, containers, or network ingress are provisioned in this phase.
- **Safety Flags Locked in Code & Config:**
  - `accountingPolicyConfirmed = false` (No unverified financial journal recognition).
  - `doorstepCashEnabled = false` (Doorstep cash collection disabled by hard assertion).
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'` (Zero real digital money movement).
- **Data & Credential Hygiene:** Zero live citizen PII, real bank credentials, or live merchant API secrets are used or committed.
- **GAP-04 Status:** In-memory rate limiting remains open for multi-instance deployments until a shared atomic store (e.g. Redis) is implemented and verified.
- **GAP-05 Status Boundary:** Certified as **Operationally Verified for Local Standalone Environment**. Managed DBaaS backups, continuous WAL archiving / point-in-time recovery (PITR), offsite retention, and cross-region disaster recovery SLAs remain unverified.
- **No Governance Presumption:** The engineering team will not assume or fabricate legal, accounting, hosting, retention, or procurement decisions on behalf of municipal authorities.

---

## 2. Reconciled Blocker & Gap Inventory

The table below reconciles the current state of every open gap, cross-referencing historical numbering drift across documents:

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ RECONCILED BLOCKER & GAP REGISTER                                                                      │
├────────┬───────────────────────────────────────────┬────────────────────────────────┬──────────────────┤
│ Gap ID │ Title / Description                       │ Classification                 │ Reconciled Status│
├────────┼───────────────────────────────────────────┼────────────────────────────────┼──────────────────┤
│ GAP-01 │ Accounting Policy Sign-Off (Decision D3)  │ Municipal/Legal Decision       │ OPEN / UNCONFIRM │
│ GAP-02 │ Direct Driver Beneficiary (Decision D2)   │ Municipal/Legal Decision       │ OPEN / UNRESOLVED│
│ GAP-03 │ Live Payment Gateway Integration          │ External Provider Dependency   │ OPEN (MOCK_GW)   │
│ GAP-04 │ Distributed Rate Limiting (Multi-Instance)│ Technical Remediation          │ OPEN (Memory)    │
│ GAP-05 │ DB Backup & Restore Recovery Drill        │ Operational Evidence           │ VERIFIED (Local) │
│ GAP-06 │ Production SMS / OTP Gateway (Decision D6)│ External Provider Dependency   │ OPEN / UNCONFIG  │
│ GAP-07 │ Staging Ingress, TLS & Host (Decision D1) │ Infrastructure Decision        │ OPEN / UNTARGETED│
│ GAP-08 │ Secret Management & Rotation (Decision D8)│ Infrastructure / Ops Evidence  │ OPEN / UNDEFINED │
└────────┴───────────────────────────────────────────┴────────────────────────────────┴──────────────────┘
```

### 2.1 Documentation Drift & Numbering Cross-Reference
To eliminate historical confusion between Phase 9K.6 and Phase 9K.7F/9K.8:
- **Phase 9K.6 GAP-02 vs. Phase 9K.7F+ GAP-05:** In Phase 9K.6, "Automated Backup & Restore Drill Missing" was cataloged as `GAP-02`. In Phase 9K.7F, open blockers were re-indexed, and Database Backup/Restore Drill became `GAP-05`. Both refer to the same operational recovery requirement, which is now **VERIFIED (LOCAL)** per Phase 9K.10.
- **Phase 9K.6 GAP-05 (Token Revocation):** Resolved in Phase 9K.7B via PostgreSQL-authoritative `users.is_active` validation in `requireAuth` (`tests/account-deactivation.test.ts`). This is completely closed and distinct from recovery drill `GAP-05`.
- **Phase 9K.6 GAP-08 (Structured Logging):** Resolved in Phase 9K.7C via JSON request logging and PII masking (`tests/logging-redaction.test.ts`). This is distinct from secret management `GAP-08`.

---

## 3. Comprehensive Blocker Classification & Deep Dive

Each blocker is evaluated across its operational impact, prerequisites, local feasibility, and completion criteria.

### 3.1 Blocker GAP-01 / Decision D3: Municipal Accounting Policy Sign-Off
- **Classification:** **Municipal/Legal Decision Required**
- **Affected Subsystems:** `src/config/index.ts`, `src/services/payment.service.ts`, `src/services/accounting.service.ts`.
- **Current Status:** `policies.accountingPolicyConfirmed = false`. All payment recognition assertions fail closed.
- **Why It Blocks Staging/Production:** In municipal accounting, posting journal entries for waste property assessments and collection fees creates official balance sheet liabilities. Operating with unapproved revenue recognition violates municipal fiscal laws and audit committee standards.
- **Prerequisites & Dependencies:** Presentation of the double-entry chart of accounts (1010 Cash, 1020 Receivables, 2010 Payables, 4010 Assessment Revenue, 5010 Collector Costs) to the Municipal Chief Financial Officer (CFO) or Treasury.
- **Smallest Safe Next Action:** Maintain `false` in code. Prepare a standardized 2-page Accounting Policy Brief for the Municipal CFO summarizing the double-entry event mapping.
- **Can Proceed Locally?** No. Formal sign-off requires municipal action.
- **Completion Evidence:** Signed policy approval letter or administrative memorandum from Municipal CFO, followed by setting `ACCOUNTING_POLICY_CONFIRMED=true` in staging `.env`.
- **Municipal Authorization Required:** **YES (Mandatory).**

### 3.2 Blocker GAP-02 / Decision D2: Direct Driver Beneficiary Legal Model
- **Classification:** **Municipal/Legal Decision Required**
- **Affected Subsystems:** `src/api/v1/payment.routes.ts`, `src/services/payment.service.ts`, `src/db/migrations/009_direct_driver_payments.sql`.
- **Current Status:** `DRIVER_DIGITAL_DIRECT` payment type is implemented in code but restricted behind feature flags and mock gateway.
- **Why It Blocks Staging/Production:** Direct digital tipping or collection payments from citizens to municipal solid-waste drivers implicate municipal employment contracts, anti-tipping/anti-extortion statutes, and mandatory tax withholding (TDS under Income Tax Act / GST).
- **Prerequisites & Dependencies:** Legal analysis by Municipal Legal Counsel.
- **Smallest Safe Next Action:** Keep feature guarded behind mock gateway; author a 1-page Legal Invariant Brief outlining the technical flow and requesting formal guidance.
- **Can Proceed Locally?** No. Requires formal legal opinion.
- **Completion Evidence:** Written legal memorandum from Municipal Legal Counsel approving direct citizen-to-driver payments (with tax withholding specs) or formally prohibiting direct payments (triggering removal of route).
- **Municipal Authorization Required:** **YES (Mandatory).**

### 3.3 Blocker GAP-03: Live Payment Gateway Provider & Webhook Adapter
- **Classification:** **External Provider or Procurement Dependency**
- **Affected Subsystems:** `src/config/index.ts`, `src/services/payment-gateway.adapter.ts`, `src/api/v1/webhook.routes.ts`.
- **Current Status:** `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`. `MockPaymentGatewayService` handles synthetic checkouts.
- **Why It Blocks Staging/Production:** Staging cannot test end-to-end citizen digital payments or bank redirect flows without a sandbox integration with an approved payment aggregator (e.g. Razorpay, PayU, or Cashfree).
- **Prerequisites & Dependencies:** Procurement of municipal merchant aggregator account or sandbox API keys.
- **Smallest Safe Next Action:**
  1. *Local Engineering:* Implement a concrete provider adapter interface (e.g. `RazorpayPaymentAdapter`) with HMAC-SHA256 webhook signature verification and sandbox credentials structure, guarded by feature flag.
  2. *Procurement:* Request municipal finance team to register an authorized sandbox account.
- **Can Proceed Locally?** Partially. Adapter code, payload types, and cryptographic signature verification unit tests can be built locally with mock payloads; live sandbox end-to-end testing requires sandbox credentials.
- **Completion Evidence:** 100% green unit tests for adapter signature verification, followed by verified webhook roundtrip in staging using test cards.
- **Municipal Authorization Required:** **YES (For merchant account procurement).**

### 3.4 Blocker GAP-04: Distributed Rate Limiting (Multi-Instance Scaling)
- **Classification:** **Technical Remediation**
- **Affected Subsystems:** `src/services/memory-rate-limit-store.ts`, `src/services/rate-limit-store.factory.ts`, `src/config/index.ts`.
- **Current Status:** `MemoryRateLimitStore` operates in local process memory. Multi-instance coordination is open.
- **Why It Blocks Staging/Production:** If staging or production is deployed across multiple Node.js processes, container replicas, or behind a round-robin load balancer, rate limits (IP limiter, login account brute-force limiter, fleet telemetry limiter) are isolated per process, allowing attackers to multiply requests across $N$ instances.
- **Prerequisites & Dependencies:** None. The `RateLimitStore` typed abstraction is already in place.
- **Smallest Safe Next Action:** Implement `RedisRateLimitStore` implementing `RateLimitStore` using atomic Redis operations (sliding window via sorted sets or Lua script), with fail-closed behavior (HTTP 503) on Redis failure, covered by automated integration tests.
- **Can Proceed Locally?** **YES (100% Safe Local Work).**
- **Completion Evidence:** Automated unit and integration test suite passing with `ioredis` / mock Redis, proving atomic sliding window increments, TTL cleanup, and fail-closed handling.
- **Municipal Authorization Required:** **NO (Pure technical engineering).**

### 3.5 Blocker GAP-05: Operational Database Recovery Verification
- **Classification:** **Operational Evidence Required**
- **Affected Subsystems:** `scripts/db-backup.sh`, `scripts/db-restore.sh`, PostgreSQL recovery tooling.
- **Current Status:** **OPERATIONALLY VERIFIED FOR LOCAL STANDALONE ENVIRONMENT.** Fully evidenced in `docs/phase-9k10-recovery-closeout.md`.
- **Why It Blocks Staging/Production (Remaining Scope):** The local drill verified script syntax, PostgreSQL 18 binary execution, RLS, and data parity on a single disposable node. Staging/production deployment requires:
  - Validating backup execution on the actual staging host OS (Linux).
  - Automating recurring backup execution via cron/systemd.
  - Setting formal municipal retention (GFS schedule) and offsite immutable replication policies.
  - Defining continuous WAL archiving / point-in-time recovery (PITR) architecture.
- **Prerequisites & Dependencies:** Staging Hosting Target Selection (Decision D1).
- **Smallest Safe Next Action:** Create an automated staging cron wrapper script and document offsite backup replication options for Municipal IT.
- **Can Proceed Locally?** Local scripts and templates can be prepared; staging execution requires host provisioning.
- **Completion Evidence:** Successful test execution of `scripts/db-backup.sh` and `scripts/db-restore.sh` on the provisioned staging host.
- **Municipal Authorization Required:** **YES (For retention & offsite storage policy D7).**

### 3.6 Blocker GAP-06 / Decision D6: Production SMS / OTP Gateway & DLT Registration
- **Classification:** **External Provider or Procurement Dependency**
- **Affected Subsystems:** `src/services/auth.service.ts`, `src/services/cash-payment.service.ts`.
- **Current Status:** OTP generation uses deterministic synthetic generation logged to local console.
- **Why It Blocks Staging/Production:** Real citizen and driver mobile devices cannot receive login OTPs or collection verification codes over telecom networks without commercial SMS gateway routing and TRAI DLT template registration.
- **Prerequisites & Dependencies:** Municipal procurement of SMS gateway credits (e.g. CDAC, NIC SMS, Twilio, or MSG91) and approval of SMS message templates on telecom DLT portal.
- **Smallest Safe Next Action:**
  1. *Local Engineering:* Create `SmsProvider` typed interface and `ConsoleSmsProvider` / `MockSmsProvider` adapter to isolate telephony logic.
  2. *Procurement:* Draft SMS message templates (Login OTP, Cash Collection OTP) for municipal DLT registration.
- **Can Proceed Locally?** Partially. Code interface and mock adapter can be completed locally; telephony testing requires provider credentials.
- **Completion Evidence:** Verified delivery of OTP SMS to test mobile handset on staging network.
- **Municipal Authorization Required:** **YES (Procurement and DLT registration).**

### 3.7 Blocker GAP-07 / Decisions D1 & D5: Staging Hosting Target, DNS, TLS & Ingress
- **Classification:** **Infrastructure Decision Required**
- **Affected Subsystems:** Deployment Architecture, Reverse Proxy, Ingress Network.
- **Current Status:** Target host unselected; domain and TLS unconfigured; `cors.allowedOrigins` empty in production configuration.
- **Why It Blocks Staging/Production:** The platform cannot be deployed, network-isolated, or accessed by municipal testers without a provisioned server, assigned IP/DNS, and valid TLS termination.
- **Prerequisites & Dependencies:** Municipal IT Director selection between Option A (Linux VM with Docker Compose) and Option B (Municipal Datacenter / Cloud).
- **Smallest Safe Next Action:**
  1. *Local Engineering:* Author containerized NGINX reverse-proxy configuration template enforcing TLS 1.3, CSP, HSTS, rate-limiting pass-through, and CORS allowlisting.
  2. *Governance:* Submit Decision D1 Brief to Municipal IT.
- **Can Proceed Locally?** Partially. Reverse-proxy configuration files and Docker Compose templates can be authored locally; deployment requires host.
- **Completion Evidence:** Staging server reachable over HTTPS (`https://staging.waste.municipality.gov.in/health`) with valid certificate and clean reverse-proxy headers.
- **Municipal Authorization Required:** **YES (Mandatory).**

### 3.8 Blocker GAP-08 / Decision D8: Secret Management & Key Rotation Lifecycle
- **Classification:** **Infrastructure / Operational Evidence Required**
- **Affected Subsystems:** `src/config/index.ts`, Environment Provisioning.
- **Current Status:** Secrets validated on boot, but distribution and rotation mechanisms are undefined.
- **Why It Blocks Staging/Production:** Committing plain `.env` files or hardcoding database/JWT secrets exposes the entire municipality to credential theft and unauthorized data access.
- **Prerequisites & Dependencies:** Hosting Target Selection (Decision D1).
- **Smallest Safe Next Action:** Author a Staging Secret Management Protocol defining restricted file permission standards (`chmod 0600` owned by `deploy`), environment variable injection, and zero-downtime rotation procedures for `JWT_SECRET` and `RATE_LIMIT_HMAC_SECRET`.
- **Can Proceed Locally?** **YES (100% Safe Local Work).**
- **Completion Evidence:** Formally published secret management runbook and staging boot verification showing zero secrets logged in process tables or build logs.
- **Municipal Authorization Required:** **YES (For access control to production secrets).**

---

## 4. Prioritized Blocker Register & Dependency Ordering

The remediation of blockers must proceed in a structured, dependency-ordered sequence across four distinct execution tracks:

```mermaid
flowchart TD
    subgraph Track A: Safe Local Technical Work [Zero External Dependencies - Immediate Execution]
        A1[GAP-04: RedisRateLimitStore Implementation & Tests]
        A2[GAP-07: NGINX Ingress & TLS 1.3 Configuration Template]
        A3[GAP-06: SmsProvider Interface & Mock Adapter Architecture]
        A4[GAP-03: PaymentProvider Interface & Sandbox Specs]
        A5[GAP-08: Staging Secret Distribution & Rotation Runbook]
    end

    subgraph Track B: Municipal Stakeholder Decisions [Human Policy & Legal Governance]
        B1[Decision D1: Staging Host Selection - Option A Recommended]
        B2[Decision D2: Direct Driver Legal Opinion Brief]
        B3[Decision D3: Accounting Policy & Chart of Accounts Brief]
        B4[Decision D4: Doorstep Cash Policy Reaffirmation]
        B5[Decision D7: Backup Retention & DR SLA Brief]
    end

    subgraph Track C: Staging Infrastructure Provisioning [Blocked on D1 + Track A]
        C1[Host OS Hardening & User Provisioning]
        C2[Docker Compose, NGINX Reverse Proxy & TLS Certs]
        C3[Redis & PostgreSQL 16+ Infrastructure]
        C4[Secure Secret Injection chmod 0600]
    end

    subgraph Track D: Staging Operational Acceptance [Gates 4 & 5]
        D1[Database Bootstrap & Migrations 001-009]
        D2[Staging Host db-backup & db-restore Drill Execution]
        D3[Multi-Instance Rate Limiter Smoke Tests]
        D4[Synthetic User Acceptance Testing]
    end

    Track A --> Track C
    B1 --> Track C
    B5 --> D2
    Track C --> Track D
    B2 -.-> StagingSignoff[Final Staging Acceptance & Sign-off]
    B3 -.-> StagingSignoff
    B4 -.-> StagingSignoff
    Track D --> StagingSignoff
```

### 4.1 Dependency Sequencing Matrix

| Execution Priority | Item ID | Blocker Name | Track | Primary Blocker / Prerequisite | Local Work Possible? |
| :---: | :---: | :--- | :---: | :--- | :---: |
| **P1** | **GAP-04** | Distributed Redis Rate Limiter | **Track A** | None | **YES (Complete locally)** |
| **P2** | **GAP-08** | Staging Secret Distribution Runbook | **Track A** | None | **YES (Complete locally)** |
| **P3** | **GAP-07 (T)** | NGINX Staging Reverse-Proxy Template | **Track A** | None | **YES (Complete locally)** |
| **P4** | **GAP-06 (T)** | SmsProvider Typed Abstraction | **Track A** | None | **YES (Complete locally)** |
| **P5** | **GAP-03 (T)** | Payment Provider Interface & Specs | **Track A** | None | **YES (Complete locally)** |
| **P6** | **Decision D1** | Staging Hosting Platform Selection | **Track B** | Municipal IT Review | **NO (Municipal action)** |
| **P7** | **Decision D3** | Accounting Policy Sign-Off (GAP-01) | **Track B** | Municipal CFO Review | **NO (Municipal action)** |
| **P8** | **Decision D2** | Driver Direct Payment Legal (GAP-02)| **Track B** | Legal Counsel Review | **NO (Municipal action)** |
| **P9** | **Decision D7** | Retention & DR SLA Policy | **Track B** | Municipal IT Review | **NO (Municipal action)** |
| **P10** | **GAP-07 (I)** | Staging Host Provisioning & TLS | **Track C** | Decision D1 + GAP-07 (T) | **NO (Requires host)** |
| **P11** | **GAP-05 (S)** | Staging Host Backup/Restore Drill | **Track D** | GAP-07 (I) + Decision D7 | **NO (Requires host)** |
| **P12** | **Staging Signoff** | Final Staging Acceptance | **Track D** | Track B + Track C + Track D | **NO (Stakeholder signoff)**|

---

## 5. Municipal Decision Checklist & Action Briefs

The following five decisions require formal stakeholder action. Standardized action briefs are defined below:

### 5.1 Decision D1 Action Brief: Staging Hosting Target Selection
- **Target Authority:** Municipal IT Director / Lead Infrastructure Architect.
- **Recommended Option:** **Option A (Dedicated Isolated Linux VM with Docker Compose).**
- **Rationale:** Option A provides full containerized isolation matching production topology (separate backend, frontend, PostgreSQL, and Redis containers) at low operational complexity and cost, without premature cloud vendor lock-in.
- **Required Municipal Action:** Formally approve Option A and allocate a virtual machine (4 vCPU, 8 GB RAM, 100 GB SSD) with private network access.

### 5.2 Decision D2 Action Brief: Direct Driver Beneficiary Legal Model
- **Target Authority:** Municipal Legal Counsel / Labor Commissioner.
- **Core Question:** Under state municipal service rules and labor regulations, can citizens electronically tip or pay solid-waste truck drivers directly via the municipal mobile application?
- **Options Presented:**
  - *Option 2A (Prohibited):* Remove direct driver payments entirely. All collections flow exclusively to municipal treasury.
  - *Option 2B (Authorized Direct):* Permit direct citizen tipping with automated municipal tax (TDS) deduction.
  - *Option 2C (Municipal Incentive Pool):* Direct citizen tips flow into a collective municipal driver welfare fund distributed monthly.
- **Required Municipal Action:** Issue formal legal opinion selecting Option 2A, 2B, or 2C.

### 5.3 Decision D3 Action Brief: Municipal Accounting Policy Sign-Off
- **Target Authority:** Municipal Chief Financial Officer (CFO) / Comptroller.
- **Core Question:** Does the platform's double-entry general ledger event specification comply with state municipal accounting standards?
- **Event Mappings Presented:**
  - Property Assessment Generation $\to$ Debit 1020 (Receivables), Credit 4010 (Assessment Revenue).
  - Citizen Digital Payment Settlement $\to$ Debit 1010 (Cash/Bank), Credit 1020 (Receivables).
  - Penalty Assessment $\to$ Debit 1020 (Receivables), Credit 4020 (Penalty Income).
- **Required Municipal Action:** Sign accounting policy approval memorandum authorizing activation of `accountingPolicyConfirmed = true` in staging.

### 5.4 Decision D4 Action Brief: Doorstep Cash Collection Policy
- **Target Authority:** Municipal Treasury & Revenue Committee.
- **Current Position:** `doorstepCashEnabled = false` (Permanently disabled in code).
- **Required Municipal Action:** Formally re-affirm that doorstep physical cash collection is prohibited to prevent cash leakage and driver security risks, maintaining the feature disabled.

### 5.5 Decision D7 Action Brief: Backup Retention & Disaster Recovery SLA
- **Target Authority:** Municipal IT Security & Operations Committee.
- **Proposed Retention Policy:**
  - Daily Backups: Retained for 14 days (local staging disk).
  - Weekly Snapshots: Retained for 8 weeks (offsite storage).
  - Monthly Snapshots: Retained for 12 months (immutable archive).
- **Proposed SLAs:** RPO $\le$ 24 hours (nightly automated dump); RTO $\le$ 2 hours (restoration runbook).
- **Required Municipal Action:** Approve backup retention schedule and allocate offsite storage destination.

---

## 6. Safe Local Work That Can Proceed Immediately (Track A)

Before municipal stakeholders convene or infrastructure is provisioned, the engineering team can safely execute five high-value technical deliverables locally in `D:\project` without violating safety invariants:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ SAFE LOCAL TECHNICAL WORK REGISTER (TRACK A)                                   │
├────┬─────────────────────────────┬──────────────────────────────────────────────┤
│ No.│ Deliverable                 │ Implementation Scope                         │
├────┼─────────────────────────────┼──────────────────────────────────────────────┤
│ 1  │ RedisRateLimitStore         │ Implement distributed RateLimitStore with    │
│    │ (GAP-04 Remediation)        │ sliding window Lua script & fail-closed HTTP │
│    │                             │ 503 handling. Add automated mock/unit tests. │
├────┼─────────────────────────────┼──────────────────────────────────────────────┤
│ 2  │ NGINX Ingress Configuration │ Author `deploy/nginx/staging.conf` with TLS  │
│    │ Template (GAP-07 Prep)      │ 1.3, CSP, HSTS, rate-limiting headers, and   │
│    │                             │ reverse-proxy hop trust configuration.       │
├────┼─────────────────────────────┼──────────────────────────────────────────────┤
│ 3  │ SmsProvider Abstraction     │ Create `SmsProvider` interface, DLT template │
│    │ (GAP-06 Prep)               │ payload definitions, and Mock/Console adapter│
│    │                             │ for isolated testing.                        │
├────┼─────────────────────────────┼──────────────────────────────────────────────┤
│ 4  │ Payment Gateway Adapter     │ Author concrete provider interface, webhook  │
│    │ Specification (GAP-03 Prep) │ signature verification logic, and payload    │
│    │                             │ test suites using mock provider data.        │
├────┼─────────────────────────────┼──────────────────────────────────────────────┤
│ 5  │ Staging Secret Distribution │ Author `docs/staging-secret-management.md`   │
│    │ Runbook (GAP-08 Prep)       │ and `.env.staging.template` defining file    │
│    │                             │ permissions (0600) and rotation runbooks.    │
└────┴─────────────────────────────┴──────────────────────────────────────────────┘
```

---

## 7. Staging Acceptance Criteria & Gate Verification Matrix

Staging readiness is evaluated across six sequential verification gates:

| Gate | Category | Acceptance Criteria | Current Status |
| :---: | :--- | :--- | :---: |
| **Gate 1** | **Local Engineering & Recovery** | Full unit/regression suite green (309 tests); production builds pass; local backup/restore drill operationally verified. | **PASSED (Phase 9K.10)** |
| **Gate 2** | **Distributed Scaling & Hardening** | `RedisRateLimitStore` implemented and tested; staging NGINX and secret templates authored. | **READY TO EXECUTE (Track A)** |
| **Gate 3** | **Municipal Governance** | Formal stakeholder sign-offs on Decisions D1 (Hosting), D2 (Driver), D3 (Accounting), D4 (Cash), D7 (Retention). | **PENDING MUNICIPALITY (Track B)** |
| **Gate 4** | **Staging Infrastructure** | Staging Linux VM provisioned; TLS 1.3 verified; secrets injected securely (`chmod 0600`); PostgreSQL and Redis running. | **PENDING D1 (Track C)** |
| **Gate 5** | **Staging Operational Validation**| Real database restore drill executed on staging host; multi-instance rate limits verified; synthetic E2E tests pass. | **PENDING Track C (Track D)** |
| **Gate 6** | **Staging Sign-Off** | Formal authorization for internal municipal User Acceptance Testing (UAT). | **PENDING Gates 1–5** |

---

## 8. Explicit Exclusions & Unresolved Invariants

To maintain uncompromising integrity:
1. **Live Money Movement:** Completely prohibited. `PAYMENT_DEFAULT_PROVIDER` remains `MOCK_GATEWAY`.
2. **Doorstep Physical Cash:** Completely prohibited. `doorstepCashEnabled` remains `false`.
3. **Accounting Recognition:** Unconfirmed. `accountingPolicyConfirmed` remains `false`.
4. **Direct Driver Collections:** Feature remains locked behind flags until Legal Counsel signs off.
5. **Real Citizen Data:** Prohibited. Staging will exclusively utilize synthetic municipal datasets (`is_demo = true`).

---

## 9. Recommended Next Action

The project should proceed with **Track A, Deliverable 1**:
👉 **Implement `RedisRateLimitStore` to resolve the technical remediation requirement of GAP-04**, accompanied by comprehensive unit tests and automated fallback validation, while municipal leadership reviews the Decision Briefs for Decisions D1 through D4.
