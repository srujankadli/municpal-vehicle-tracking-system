# Prioritized Implementation Roadmap — Smart Municipal Waste Management Platform

**Document Identifier:** `ROADMAP-2026-OCT`  
**Effective Date:** 2026-10-26  
**Target Environment:** Smart Municipal Waste Management Platform (`D:\project`)  
**Baseline Document:** `docs/current-project-state-assessment.md`  
**Author:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)  
**Governance Notice:** This roadmap categorizes, sequences, and defines acceptance criteria for all remaining engineering, pilot, and production activities. All invariant safeguards (mock gateway default, disabled doorstep cash, unconfirmed statutory policy flags) must be strictly maintained until authorized.

---

## Table of Contents

1. [Roadmap Architecture & Strategic Prioritization](#1-roadmap-architecture--strategic-prioritization)
2. [Priority 1: Critical Blockers (Must Resolve Before Moving to Staging)](#2-priority-1-critical-blockers-must-resolve-before-moving-to-staging)
3. [Priority 2: High-Priority Operational Risks](#3-priority-2-high-priority-operational-risks)
4. [Priority 3: Remaining Local Pilot Rehearsal & Demonstration Tasks](#4-priority-3-remaining-local-pilot-rehearsal--demonstration-tasks)
5. [Priority 4: Production-Only Requirements (Post-Pilot)](#5-priority-4-production-only-requirements-post-pilot)
6. [Priority 5: Optional Enhancements (Non-Blocking)](#6-priority-5-optional-enhancements-non-blocking)
7. [Recommended Next Phase & Execution Plan](#7-recommended-next-phase--execution-plan)

---

## 1. Roadmap Architecture & Strategic Prioritization

The platform's engineering foundation is robust and fully verified for local execution. However, advancing the system beyond local demonstration requires navigating distinct operational tiers:

```mermaid
flowchart TD
    subgraph Tier 1 [Immediate: Local Pilot Rehearsal & Tooling]
        T1A[Physical Windows DB Restore Drill]
        T1B[Pilot Demonstration Dry Run]
        T1C[Missing Phase Documentation Reconciliation]
    end

    subgraph Tier 2 [Governance: Municipal Council Resolutions]
        T2A[Resolution on GST Taxability]
        T2B[CFO Sign-Off on Accrual Revenue Timing]
        T2C[Legal Ratification of Data Retention]
        T2D[Property PIN Mapping Strategy]
    end

    subgraph Tier 3 [Infrastructure: Staging & Telemetry Integration]
        T3A[Staging Server & Ingress TLS Proxy]
        T3B[Managed Redis Rate-Limiter Deployment]
        T3C[Commercial Payment Gateway Aggregator]
        T3D[Telecom DLT-Approved SMS Gateway]
        T3E[AIS-140 Physical GPS Ingestion Listener]
    end

    subgraph Tier 4 [Production Rollout]
        T4A[Municipal Ward-by-Ward Go-Live]
        T4B[Live Citizen Billing & Bank Settlement]
    end

    Tier 1 --> Tier 2
    Tier 2 --> Tier 3
    Tier 3 --> Tier 4
```

---

## 2. Priority 1: Critical Blockers (Must Resolve Before Moving to Staging)

These items prevent deployment to any persistent, multi-user staging server.

### Blocker B-01: End-to-End Physical PostgreSQL Recovery Drill on Windows
- **Category:** Local Tooling & Disaster Recovery Verification
- **Why It Is Needed:** Phase 9K.30B authored native Windows PowerShell backup/restore scripts (`scripts/db-backup.ps1` and `scripts/db-restore.ps1`) and validated them using mock binaries in `tests/windows-db-backup-restore.test.ts`. While this verified parameter parsing, lock handling, and checksum validation, an actual end-to-end physical database restore has never been executed using these PowerShell scripts against an isolated PostgreSQL instance on Windows (the only physical drill conducted was in Phase 9K.9G on Linux/Bash with migrations 001–009).
- **Dependencies:** Windows PowerShell 5.1/7+, PostgreSQL client binaries (`pg_dump.exe`, `pg_restore.exe`), isolated disposable cluster on port 5433.
- **Acceptance Criteria:**
  1. A disposable PostgreSQL cluster is initialized on port 5433 (`waste_drill_source`).
  2. All 12 forward migrations and demo seed data are applied.
  3. `db-backup.ps1` produces a valid `.pgdump` archive and `.sha256` checksum.
  4. `db-restore.ps1` successfully restores the archive into `waste_drill_restore_verify`.
  5. 9 structural data assertions (row counts, table existence, RLS integrity, balanced ledger debits/credits) pass against the restored target.
  6. Disposable cluster is safely shut down with zero modification to dev cluster on port 5432.

### Blocker B-02: Missing Phase Documentation Reconciliation (Phases 9K.33 & 9K.34)
- **Category:** Documentation & Audit Governance
- **Why It Is Needed:** The project documentation jumps from Phase 9K.32 (October 22, 2026) directly to this assessment. External stakeholders or auditors inspecting the repo may assume incomplete intermediate work. The repository must formally record whether Phases 9K.33 and 9K.34 were planned, skipped, or consolidated into Phase 9K.32.
- **Dependencies:** None.
- **Acceptance Criteria:**
  1. Audit note or archival reconciliation document published in `docs/` explaining the sequence from Phase 9K.32 to Phase 9K.35/current baseline.
  2. Index in `docs/` updated to reflect the authoritative phase chronology.

### Blocker B-03: Staging Infrastructure Hosting Target Selection
- **Category:** Infrastructure & Deployment Decision
- **Why It Is Needed:** The municipal IT authority has not selected the hosting architecture (e.g., State Data Center Linux VM, municipal on-premise server, or cloud VPC). Ingress proxying (NGINX/Caddy), SSL/TLS certificates, and firewall topologies cannot be configured without this decision.
- **Dependencies:** Municipal IT Steering Committee formal decision.
- **Acceptance Criteria:**
  1. Written selection of target OS, IP allocation, domain names, and network architecture.
  2. Staging environment specification document created.

---

## 3. Priority 2: High-Priority Operational Risks

These items involve regulatory, legal, and operational risks that must be resolved prior to public citizen onboarding.

### Risk R-01: Unconfirmed Municipal Statutory Policy Flags
- **Category:** Legal & Financial Governance
- **Why It Is Needed:** Six critical statutory policies currently default to `false` or provisional values:
  1. `TAX_POLICY_CONFIRMED=false` (GST applicability to municipal sanitation fee)
  2. `ACCOUNTING_POLICY_CONFIRMED=false` (Accrual at billing vs cash at collection)
  3. `DATA_RETENTION_CONFIRMED=false` (Retention periods for citizen PII and financial records)
  4. `PROPERTY_ID_STRATEGY=PLATFORM_GENERATED` (Platform UUID vs Municipal Property PIN)
  5. `COMPLAINT_PHOTO_BLURRING_MANDATORY=false` (Citizen privacy rights)
  6. `ERP_SETTLEMENT_ENABLED=false` (Integration with municipal treasury ledger)
- **Dependencies:** Formal resolutions enacted by Municipal Council and signed by Municipal Commissioner / CFO.
- **Acceptance Criteria:**
  1. Signed municipal resolutions received and cataloged.
  2. Environment configuration flags updated to reflect ratified policy decisions.
  3. Corresponding automated tests in `tests/config.test.ts` updated to assert ratified values.

### Risk R-02: Doorstep Cash Policy Ratification
- **Category:** Field Operational Risk
- **Why It Is Needed:** Doorstep cash collection is currently hard-disabled in code (`doorstepCashEnabled = false`) to prevent field staff from handling unmonitored cash. If municipalities wish to permit cash, a formal custody transfer and daily supervisor reconciliation policy must be enacted.
- **Dependencies:** Municipal Council resolution on cash collection authority.
- **Acceptance Criteria:**
  1. If cash remains prohibited: Retain existing hard HTTP 403 `FEATURE_DISABLED` block permanently.
  2. If cash is permitted: Define physical cash receipt numbering, supervisor daily deposit lockboxes, and two-party OTP handshake rules before toggling the flag.

### Risk R-03: Redis Multi-Pod Rate Limiting Configuration for Cloud Deployments
- **Category:** Security & Scalability
- **Why It Is Needed:** The platform currently defaults to `RATE_LIMIT_STORE='memory'`. In a multi-instance staging or production deployment behind a load balancer, memory-based rate limiting allows an attacker to bypass rate limits across multiple server pods.
- **Dependencies:** Staging infrastructure provisioning; Redis instance available.
- **Acceptance Criteria:**
  1. Staging deployment configured with `RATE_LIMIT_STORE='redis'` and secure `REDIS_URL`.
  2. Automated health check verifies Redis connectivity on startup.
  3. Fallback behavior (fail-closed vs fail-open) verified under simulated Redis partition.

---

## 4. Priority 3: Remaining Local Pilot Rehearsal & Demonstration Tasks

These activities prepare the team for conducting a safe, smooth, and convincing local pilot demonstration for municipal stakeholders.

### Pilot Task P-01: End-to-End Local Demonstration Dry Run
- **Category:** Local Pilot Preparation
- **Why It Is Needed:** Ensure that the local pilot demonstration can be executed flawlessly following `docs/phase-9k32-local-pilot-operations-guide.md` without unexpected runtime errors or port conflicts.
- **Dependencies:** Available ports 3000, 5173, and 5432.
- **Acceptance Criteria:**
  1. Execute `npm run dev:backend` and confirm embedded PostgreSQL and Express launch cleanly.
  2. Execute `npm run frontend:dev` and confirm Vite binds to port 5173.
  3. Step through the 5 demonstration personas (`Aarav Sharma` - Discovery, `Vikram Singh` - Super Admin, `Ramesh Kumar` - Driver Stops, `Sunita Patel` - Citizen Bills/Payment Sandbox, `Ananya Roy` - Accountant Trial Balance).
  4. Verify all screens load cleanly with zero console errors.
  5. Execute clean shutdown and confirm all ports return to free status.

### Pilot Task P-02: Operator Demonstration Cheatsheet & Presentation Slides
- **Category:** Stakeholder Communication & Documentation
- **Why It Is Needed:** Provide municipal executive stakeholders with a clear, non-technical explanation of the platform's benefits, security controls, and governance roadmap during the pilot demonstration.
- **Dependencies:** Completion of Pilot Task P-01.
- **Acceptance Criteria:**
  1. 1-page executive demonstration cheatsheet created summarizing key personas, URLs, and test workflows.
  2. Slide deck illustrating municipal benefits, citizen self-service, and ledger transparency.

---

## 5. Priority 4: Production-Only Requirements (Post-Pilot)

These requirements are intentionally excluded from the local pilot and must only be undertaken after successful stakeholder demonstration and formal procurement.

### Prod Item PR-01: Commercial Payment Gateway Aggregator Integration
- **Category:** Commercial Banking Integration
- **Scope:** Replace `MockPaymentGatewayAdapter` with live Razorpay / PayU API adapter.
- **Prerequisites:** Municipal commercial merchant bank account, KYC verification, gateway API credentials, registered webhook endpoints with TLS.
- **Acceptance Criteria:**
  1. Live order creation, UPI QR generation, card/netbanking checkout modal integration.
  2. Webhook signature verification against live production secret.
  3. Settlement fee reconciliation matching municipal accounting policy.

### Prod Item PR-02: Telecom DLT-Registered Commercial SMS Gateway Integration
- **Category:** Regulatory Telecom Integration
- **Scope:** Replace stdout OTP logging with CDAC / Gupshup / Kaleyra commercial SMS gateway.
- **Prerequisites:** Telecom Distributed Ledger Technology (DLT) entity registration (TRAI requirement in India), approved transactional SMS templates for bills, OTPs, and complaint updates.
- **Acceptance Criteria:**
  1. Statutory OTP delivered to real citizen mobile devices within <15 seconds.
  2. DLT template ID included in API payloads.

### Prod Item PR-03: Physical AIS-140 Vehicle GPS Hardware Telemetry Ingestion
- **Category:** IoT Hardware Ingestion
- **Scope:** Ingest live binary or MQTT/TCP telemetry packets from physical automotive GPS devices installed on municipal collection vehicles.
- **Prerequisites:** Physical vehicle tracking units (VTUs) meeting Indian standard AIS-140, SIM cards with private APN or fixed IP, TCP/UDP ingestion listener service.
- **Acceptance Criteria:**
  1. Ingestion listener decodes AIS-140 NMEA sentences into latitude, longitude, speed, and ignition status.
  2. `POST /api/v1/telemetry/ingest` validates device tokens and updates vehicle live positions within 5 seconds of packet receipt.

### Prod Item PR-04: Production Ingress Proxy, TLS Certificates & WAF
- **Category:** Production Network Security
- **Scope:** Deploy NGINX or AWS ALB in front of Express with automated Let's Encrypt TLS renewal, HSTS preload, and AWS WAF / Cloudflare DDoS protection.
- **Prerequisites:** Public domain name registered by municipality (`*.gov.in` or municipal domain).
- **Acceptance Criteria:**
  1. HTTPS-only enforcement with TLS 1.3.
  2. CSP, HSTS, X-Frame-Options headers verified via SSL Labs (Grade A+).

---

## 6. Priority 5: Optional Enhancements (Non-Blocking)

These improvements enhance maintainability and user experience but should not delay the local pilot or staging preparation.

### Enhancement E-01: Automated E2E Cypress or Playwright Browser Test Suite
- **Why It Is Helpful:** Currently, live browser verification is conducted via Chrome DevTools Protocol scripts (`scripts/verify-browser-cdp.ts`). Migrating to standard Playwright would provide cross-browser testing (Firefox, WebKit) and visual regression screenshots.
- **Status:** Optional / Post-Pilot.

### Enhancement E-02: Offline Progressive Web App (PWA) Support for Drivers
- **Why It Is Helpful:** Collection truck drivers occasionally enter basement parking or narrow alleys with weak cellular signals. Adding service worker caching would allow offline collection stop logging and queue synchronization.
- **Status:** Optional / Phase 2 Feature.

### Enhancement E-03: Multi-Language Localization (Regional Language UI)
- **Why It Is Helpful:** Providing citizen and driver interfaces in regional languages (e.g., Kannada, Hindi, Marathi, Tamil) alongside English would increase field worker adoption.
- **Status:** Optional / Phase 2 Feature.

---

## 7. Recommended Next Phase & Execution Plan

### Recommended Immediate Next Phase: **Phase 9K.35 — Physical Windows Recovery Drill & Local Pilot Demonstration Rehearsal**

### Justification:
1. **Closes the Single Unverified Operational Gap (Blocker B-01):** The only operational safety procedure not yet proven end-to-end on Windows is a physical PostgreSQL disaster recovery using `scripts/db-restore.ps1` against a live database instance. Proving this closes all engineering prerequisites.
2. **Rehearses the Stakeholder Demonstration (Pilot Task P-01):** Validates the complete local launch workflow (`npm run dev:backend`, `npm run frontend:dev`, and persona walkthroughs) without code modifications, ensuring zero surprises during municipal presentation.
3. **Reconciles the Documentation Baseline (Blocker B-02):** Officially resolves the missing Phase 9K.33/9K.34 gap in the project history.
4. **Maintains Zero-Risk Safeguards:** Does not require live payments, live SMS, physical GPS, or premature statutory policy toggle.

### Detailed Scope & Phased Activities for Phase 9K.35:
- **Activity 1:** Initialize an isolated, disposable PostgreSQL cluster on port 5433 (`C:\tools\pgsql-drill-cluster-win`).
- **Activity 2:** Run `db-backup.ps1` to produce a timestamped backup with SHA-256 verification.
- **Activity 3:** Run `db-restore.ps1` into a disposable verification database (`waste_restore_verify_win`).
- **Activity 4:** Execute read-only verification queries against `waste_restore_verify_win` confirming table existence, row counts, and RLS policies.
- **Activity 5:** Safely terminate and clean up the disposable port 5433 cluster.
- **Activity 6:** Conduct a 100% read-only local launch drill of backend (port 3000) and frontend (port 5173), verifying all 5 stakeholder demonstration personas.
- **Activity 7:** Author `docs/phase-9k35-recovery-drill-and-pilot-rehearsal-report.md`.

---
*End of Prioritized Implementation Roadmap.*
