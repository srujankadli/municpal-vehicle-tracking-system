# Phase 9K.8 — Governance Decision Register and Recovery Drill Readiness Plan

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.8
**Document Type:** Governance Framework, Decision Register, and Recovery Drill Plan
**Author:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)
**Status:** Complete — Plan Formulated — Awaiting Stakeholder Actions

---

## 1. Executive Summary & Baseline Status

This document establishes the formal **Governance Decision Register** and operational **Recovery Drill Readiness Plan** for the Smart Municipal Waste Management Platform. It serves as the bridge between completed local software hardening (Phases 9K through 9K.7G) and future staging deployment.

### 1.1 Mandatory Safety Invariant Confirmation
In accordance with audit and safety rules:
- **Zero infrastructure deployed or provisioned:** No virtual machines, cloud instances, containers, or Kubernetes clusters have been created or modified.
- **Zero external connections:** No connections were made to external databases, payment gateways, commercial SMS aggregators, or municipal ERP systems.
- **Zero destructive database operations:** No database restore, drop, or truncation commands were executed in this phase.
- **Zero package installations:** Neither PostgreSQL, Redis, nor npm packages were installed.
- **Preserved Safety Flags:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- **Zero decision usurpation:** All legal, accounting, hosting, and recovery policy decisions are cataloged as open human decisions requiring municipal authorization.

---

### 1.2 Baseline Verification & Codebase Reality Check

The current repository baseline was re-verified against existing documentation and live file inspection:

| Subsystem / Milestone | Source Artifacts | Verification Method | Current Status | Key Operational Reality |
| :--- | :--- | :---: | :---: | :--- |
| **Comprehensive Status Report** | `docs/current-project-state-and-completion-report.md` | Source Inspection | **VALIDATED** | Confirms local development is 100% green (309 tests passing), but staging is blocked by unresolved human decisions and unevidenced recovery drills. |
| **Local Regression Test Suite** | `tests/**/*.test.ts` (88 suites, 309 tests) | Newly Executed Command (`npm test`) | **PASS (Exit 0)** | 309 passed, 0 failed in 199.6s. Embedded PostgreSQL (`@embedded-postgres/windows-x64`) validates local business logic. |
| **Production Builds** | `src/` (`tsc`), `frontend/` (`vite build`) | Newly Executed Commands | **PASS (Exit 0)** | Backend emits clean JavaScript to `dist/`; frontend transforms 36 modules into production bundle in `frontend/dist/`. |
| **Dependency Security** | `package.json`, `frontend/package.json` | Newly Executed Commands (`npm audit`) | **PASS (Exit 0)** | 0 vulnerabilities found across root and frontend dependency trees. |
| **Database Bootstrap & Roles** | `src/db/bootstrap.ts`, `src/db/bootstrap.sql` | Source Inspection & Test (`tests/bootstrap-remediation.test.ts`) | **VERIFIED (Code)** | Tripartite least-privilege roles (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) operate strictly without `SUPERUSER` or `BYPASSRLS`. |
| **Schema Migrations** | `src/db/migrations/001_initial_schema.sql` through `009_direct_driver_payments.sql` | Source Inspection & Runner (`src/db/migrate.ts`) | **VERIFIED (Code)** | 9 forward-only migrations apply sequentially under PostgreSQL advisory lock `987654321`. |
| **Backup / Restore Scripts** | `scripts/db-backup.sh`, `scripts/db-restore.sh` | Operational Recovery Drill & Evidentiary Audit (Phases 9K.9G, 9K.9H, 9K.9I) | **VERIFIED (Local Standalone Environment)** | Real PostgreSQL backup and restore verified on disposable cluster (`127.0.0.1:5433`). 9 migrations, 25 tables, least-privilege roles, forced RLS, runtime tenant isolation, per-entry ledger balance, and 100% primary-key parity verified (see `docs/phase-9k9g-recovery-drill-report.md`, `docs/phase-9k9h-independent-recovery-audit.md`, `docs/phase-9k9i-recovery-assertion-gap-closure.md`, and `docs/phase-9k10-recovery-closeout.md`). **GAP-05 operationally verified for tested local environment. Managed-host backups, PITR, retention policies, and disaster recovery remain unverified.** |
| **Rate-Limiter Storage** | `src/services/memory-rate-limit-store.ts`, `src/services/rate-limit-store.factory.ts` | Source Inspection & Test (`tests/rate-limiter.test.ts`) | **PARTIAL / OPEN** | Dual-layer IP and HMAC-account limiters function in local memory. **Storage is process-local memory only; GAP-04 remains open for multi-instance clusters.** |

---

## 2. Human Decision Register

Technical engineering cannot substitute for municipal governance, fiscal policy, or statutory compliance. The following eight decisions require formal resolution by authorized stakeholders before transitioning into isolated staging or real-money production.

```mermaid
graph TD
    subgraph Municipal Administration & Legal
        D1[Decision D1: Hosting Target Selection]
        D2[Decision D2: Driver Beneficiary Legal Model]
        D3[Decision D3: Municipal Accounting Policy]
        D4[Decision D4: Doorstep Cash Policy]
    end

    subgraph Operations & Security Leadership
        D5[Decision D5: Recovery Objectives RPO/RTO]
        D6[Decision D6: Secrets Management Ownership]
        D7[Decision D7: Shared Rate-Limit Store Architecture]
        D8[Decision D8: Payment & SMS Provider Selection]
    end

    D1 --> G_STAGING[Staging Provisioning Gate]
    D5 --> G_STAGING
    D6 --> G_STAGING
    D7 --> G_STAGING

    D2 --> G_PROD[Production Deployment Gate]
    D3 --> G_PROD
    D4 --> G_PROD
    D8 --> G_PROD
```

---

### Decision D1 — Staging Hosting Target Selection
- **Description:** Selection of the physical or virtual infrastructure tier to host the staging pilot.
- **Why It Matters:** Determines network boundaries, firewall rules, Docker deployment manifests, database isolation models, and whether PostgreSQL runs in a container or on managed DBaaS.
- **Authorizing Role:** Municipal IT Infrastructure Lead / DevOps Lead.
- **Options Documented in Project:**
  - *Option A (Recommended for Pilot in Phase 9K.3):* Dedicated Linux Virtual Machine (Ubuntu 24.04 LTS or Debian 12) running Docker Compose with NGINX reverse proxy. Database port `5432` bound only to internal Docker bridge. Estimated cost: $20–$40/month.
  - *Option B:* Managed Cloud PaaS/DBaaS (AWS RDS / GCP Cloud SQL + Container Service). Requires private VPC subnet peering and managed secret store. Estimated cost: $80–$150+/month.
  - *Option C:* Dedicated On-Premises Municipal Data Center Server behind municipal hardware firewall.
- **Evidence Required to Close:** Written Architectural Decision Record (ADR) signed by IT Lead designating target host IP/FQDN and assigned operational owner.
- **Dependent Technical Work:**
  - Writing `docker-compose.staging.yml` or cloud provisioning Terraform/Ansible.
  - Ingress NGINX configuration and Let's Encrypt TLS automation.
  - Staging environment IP allowlisting.
- **Status:** **OPEN (Unresolved)**

---

### Decision D2 — Legal Authorization and Contractual Model for Direct Driver Payments
- **Description:** Determination of whether waste collection drivers may receive direct citizen digital payments/tips (`DRIVER_DIGITAL_DIRECT`) or if all funds must flow centrally into municipal revenue accounts.
- **Why It Matters:** Involves municipal labor contracts, tax withholding regulations (GST / TDS under Indian taxation law or municipal equivalents), tipping prohibitions, and potential corruption/extortion liability.
- **Authorizing Role:** Municipal Legal Counsel & Labor Relations Committee.
- **Options Documented in Project:**
  - *Option A (Direct Clearing):* Maintain `DRIVER_DIGITAL_DIRECT`. Citizens pay drivers directly for collection service; platform records municipal fee split and posts journal entry (Debit `2050` Due to Drivers / Credit `1040` AR). Requires commercial KYC/bank account verification for drivers.
  - *Option B (Centralized Municipal Treasury):* Deprecate `DRIVER_DIGITAL_DIRECT`. All citizen digital payments credit municipal clearing accounts (Debit `1030` Gateway Clearing / Credit `1040` AR). Driver compensation is handled exclusively through municipal payroll.
- **Evidence Required to Close:** Formal legal opinion memorandum signed by Municipal Legal Counsel approving Option A with statutory tax compliance guidelines, or directing removal of Option A in favor of Option B.
- **Dependent Technical Work:**
  - If Option A: Retain `src/db/migrations/009_direct_driver_payments.sql`, implement bank penny-drop verification, and update tax deduction triggers.
  - If Option B: Remove driver receiving account routes, simplify checkout flow to municipal billing only, and archive direct-driver ledger accounts.
- **Status:** **OPEN (Unresolved)**

---

### Decision D3 — Municipal Accounting Policy and Statutory Chart of Accounts
- **Description:** Formal adoption of the double-entry accounting schema, revenue recognition timing, and gateway fee allocation model.
- **Why It Matters:** `accountingPolicyConfirmed = false` currently blocks automated revenue recognition in code (`src/services/accounting.service.ts:662`). Operating with unapproved revenue timing risks state audit failure and financial reporting discrepancies.
- **Authorizing Role:** Municipal Chief Financial Officer (CFO) / City Comptroller / Treasury.
- **Options Documented in Project:**
  - *Revenue Recognition Timing:*
    - `ACCRUAL_AT_BILLING`: Revenue recognized (Credit `4010` Waste Service Revenue) when monthly bill is generated. Payments debit clearing and credit accounts receivable (`1040`).
    - `CASH_AT_CAPTURE`: Revenue recognized only when citizen payment is captured by gateway.
  - *Gateway Fee Allocation:*
    - `OPERATING_EXPENSE`: Municipality absorbs gateway transaction fees as bank charges (Debit `5010` Gateway Fee Expense).
    - `CITIZEN_SURCHARGE`: Gateway fees are surcharged directly to the citizen at checkout.
  - *Chart of Accounts Validation:*
    - Account `1030`: Payment Gateway Clearing
    - Account `1040`: Accounts Receivable (Waste Dues)
    - Account `2050`: Due to Independent Collection Drivers
    - Account `4010`: Waste Collection User Fee Revenue
- **Evidence Required to Close:** Written, signed policy authorization from the Municipal CFO adopting the chart of accounts, timing model, and fee treatment.
- **Dependent Technical Work:**
  - Setting `ACCOUNTING_POLICY_CONFIRMED=true`, `REVENUE_RECOGNITION_TIMING`, and `GATEWAY_FEE_TREATMENT` in staging/production `.env`.
  - Unblocking automated revenue accrual triggers.
- **Status:** **OPEN (Unresolved)**

---

### Decision D4 — Doorstep Cash Collection Policy
- **Description:** Permanent determination of whether collection drivers are authorized to accept physical cash from citizens at doorsteps under any circumstances.
- **Why It Matters:** `doorstepCashEnabled = false` is enforced in code (`src/services/payment.service.ts:36`). Cash handling creates immediate risks of theft, non-issuance of receipts, dispute over uncredited dues, and physical security risks for sanitation staff.
- **Authorizing Role:** Municipal Sanitation Commissioner & Audit Committee.
- **Options Documented in Project:**
  - *Option A (Recommended):* Permanently deactivate doorstep cash for the platform. Require all payments to be digital (UPI, card, net banking) or paid in-person at municipal civic centers with formal computerized receipts.
  - *Option B (Cash with OTP Acknowledgement):* Implement two-factor cash collection: driver inputs cash amount in portal; citizen receives SMS OTP; driver enters OTP to confirm receipt. (High operational complexity, mobile dependency).
- **Evidence Required to Close:** Policy directive from Sanitation Commissioner confirming permanent deactivation (retaining `doorstepCashEnabled = false`) or authorizing Phase 10 development of the OTP cash workflow.
- **Dependent Technical Work:**
  - If Option A: Strip dead cash-payment code paths (`src/services/cash-payment.service.ts`), simplifying codebase.
  - If Option B: Author schema migrations for cash deposit reconciliation and cash-in-transit custody tracking.
- **Status:** **OPEN (Unresolved)**

---

### Decision D5 — Disaster Recovery Objectives: RPO, RTO, Retention, and Offsite Storage
- **Description:** Definition of statutory Recovery Point Objective (RPO), Recovery Time Objective (RTO), backup retention periods, and offsite storage replication requirements.
- **Why It Matters:** `scripts/db-backup.sh` accepts `--prune-days`, but automatic pruning and offsite sync (e.g., S3/Wasabi/NFS) require defined compliance windows. Without RPO/RTO targets, disaster recovery readiness cannot be objectively evaluated.
- **Authorizing Role:** Municipal IT Director & Disaster Recovery Committee.
- **Options Documented in Project:**
  - *Target RPO:* 1 Hour (requires hourly WAL archiving or hourly `pg_dump` crons).
  - *Target RTO:* 30 Minutes (time required to spin up verification DB and restore `.pgdump` artifact).
  - *Retention Window:* Daily backups retained for 30 days; weekly backups for 12 weeks; monthly financial snapshots retained for 7 years (`FINANCIAL_RETENTION_YEARS=7`).
  - *Offsite Storage:* Encrypted sync (`gpg` / `rclone`) to an offsite S3 bucket or isolated municipal disaster recovery facility.
- **Evidence Required to Close:** Formally approved Disaster Recovery Standard Operating Procedure (SOP) containing target RPO/RTO numbers and offsite storage credentials.
- **Dependent Technical Work:**
  - Setting up backup cron jobs on the staging/production host.
  - Authoring an offsite snapshot replication script (`scripts/sync-backups.sh`).
- **Status:** **OPEN (Unresolved)**

---

### Decision D6 — Secrets Management and Key Rotation Ownership
- **Description:** Designation of ownership, storage mechanism, and rotation protocol for cryptographic keys (`JWT_SECRET`, `RATE_LIMIT_HMAC_SECRET`, `PAYMENT_WEBHOOK_SECRET`) and database passwords.
- **Why It Matters:** In production, `validateProductionConfig` strictly halts application boot if secrets are shorter than 32 characters or match development placeholders. Secret compromise allows token forgery or rate limit bypass.
- **Authorizing Role:** Municipal IT Security Officer (CISO).
- **Options Documented in Project:**
  - *Option A (File-Based for VM Staging):* Dedicated staging `.env` owned by non-privileged user `waste_app_user` with permissions `chmod 0600`.
  - *Option B (Secret Store for Cloud):* Centralized secret manager (HashiCorp Vault, AWS Secrets Manager, or Doppler) with dynamic injection.
  - *Zero-Downtime Rotation Protocol:* Support for dual-secret verification (current and prior key) for JWT and webhook signatures during key rotation.
- **Evidence Required to Close:** Signed Secret Management Policy document designating the named secret custodian and rotation cadence.
- **Dependent Technical Work:**
  - Authoring secret rotation runbook.
  - Updating `auth.service.ts` if dual-secret JWT grace period is required.
- **Status:** **OPEN (Unresolved)**

---

### Decision D7 — Shared Rate-Limit Store Architecture (GAP-04 Resolution)
- **Description:** Architectural decision on whether staging will deploy a distributed Redis store or operate as a documented single-instance application.
- **Why It Matters:** GAP-04 remains open. `MemoryRateLimitStore` is process-local. If staging or production runs more than one backend container or Node.js worker, rate limits are bypassed across replicas.
- **Authorizing Role:** Lead Backend Architect & DevOps Lead.
- **Options Documented in Project:**
  - *Option A (Single-Instance Staging):* Explicitly restrict staging to a single container instance (`replicas: 1`). Document process-local rate limiting as acceptable for staging UAT. Defer Redis implementation to production preparation.
  - *Option B (Implement Redis Before Staging):* Deploy an isolated Redis instance on the staging host. Implement `RedisRateLimitStore` implementing `RateLimitStore` interface using atomic Lua scripts (`INCR` + conditional `EXPIRE`) and connection timeouts (<50ms).
- **Evidence Required to Close:** Architectural Decision Record (ADR) selecting Option A (documenting single-replica limit) or Option B (specifying Redis deployment and testing).
- **Dependent Technical Work:**
  - If Option B: Implement `src/services/redis-rate-limit-store.ts`, add `ioredis` dependency, update factory, and run multi-process concurrency tests.
- **Status:** **OPEN (Unresolved)**

---

### Decision D8 — Payment Gateway & Commercial SMS Provider Selection
- **Description:** Selection of commercial payment gateway aggregator and telecommunications SMS/DLT provider for staging sandbox and live production.
- **Why It Matters:** Currently, `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'` and user login generates synthetic console OTPs. Staging user acceptance testing (UAT) requires genuine banking sandboxes and actual mobile SMS delivery.
- **Authorizing Role:** Municipal Procurement Office & City Treasurer.
- **Options Documented in Project:**
  - *Payment Gateway:* Razorpay, PayU, or Stripe (must support UPI Intent, Net Banking, and webhooks).
  - *SMS / OTP Provider:* MSG91, Twilio, or Airtel IQ (requires commercial contract and regulatory DLT template registration under telecom regulations).
- **Evidence Required to Close:** Executed merchant sandbox agreement and approved SMS sender ID / DLT registration approval certificate.
- **Dependent Technical Work:**
  - Authoring concrete provider adapters implementing `IPaymentGatewayAdapter` and `ISmsService`.
  - Configuring webhook HMAC signature verification for the selected provider.
- **Status:** **OPEN (Unresolved)**

---

## 3. Safe Recovery Drill Runbook (GAP-05 Preparation)

> [!NOTE]
> **RECOVERY DRILL STATUS (Reconciled in Phase 9K.10):**
> The operational recovery drill specified below was executed in **Phase 9K.9G** on an isolated disposable PostgreSQL 18.4 cluster (`127.0.0.1:5433`), independently audited in **Phase 9K.9H**, and finalized with targeted assertion gap closure in **Phase 9K.9I**.
> **GAP-05 is OPERATIONALLY VERIFIED for the tested local standalone environment.**
> See [`docs/phase-9k10-recovery-closeout.md`](file:///d:/project/docs/phase-9k10-recovery-closeout.md) for full evidence, audit gap closures, and technical assertions. Managed-host backups, continuous WAL archiving / PITR, retention lifecycles, and disaster recovery failover remain unverified pending Staging Hosting Decision D1.

```mermaid
flowchart TD
    subgraph Step 1: Isolation & Preflight
        A[1.1 Provision Disposable PostgreSQL 16+ on Separate Port] --> B[1.2 Confirm Database Identity & Safety Invariants]
        B --> C[1.3 Pre-provision Roles via npm run db:bootstrap]
    end

    subgraph Step 2: Seed & Backup Creation
        C --> D[2.1 Run Migrations 001-009 & Seed Synthetic Data]
        D --> E[2.2 Execute scripts/db-backup.sh]
        E --> F[2.3 Validate Backup Artifact & SHA-256 Checksum]
    end

    subgraph Step 3: Evidenced Restoration
        F --> G[3.1 Execute scripts/db-restore.sh to Unique Target DB]
        G --> H[3.2 Verify Exit Code 0 & Execution Trace]
    end

    subgraph Step 4: Verification & Cleanup
        H --> I[4.1 Run Schema & Row Count Validation Queries]
        I --> J[4.2 Run Read-Only Ledger Invariant Integrity Check]
        J --> K[4.3 Run RLS Tenant Isolation Check]
        K --> L[4.4 Drop Disposable Target DB & Archive Evidence Log]
    end
```

---

### 3.1 Prerequisites & Required Tooling
The operator executing this drill must verify the presence of the following tools on the execution host:
1. **PostgreSQL Client Tools (Version 16+):**
   - `pg_dump` (Client version matching server major version).
   - `pg_restore` (Supports custom format `.pgdump`).
   - `psql` (Interactive query client).
2. **Cryptographic Checksum Utility:**
   - `sha256sum` (Coreutils), `shasum -a 256`, or `openssl dgst -sha256`.
3. **Shell Environment:**
   - Git Bash (Windows) or POSIX-compliant `/bin/bash` with `umask 077` support.
4. **Isolated PostgreSQL Server Target:**
   - A dedicated disposable PostgreSQL instance (e.g., Docker container running on port `5433` or disposable local instance).
   - **MANDATORY:** Must NOT point to the primary development database (`waste_management_dev` on port `5432`).

---

### 3.2 Target Identity & Anti-Collision Safeguards
To guarantee that the primary development database or staging records are never overwritten:
1. **Unique Disposable Database Name Convention:**
   ```bash
   export DRILL_DATE="$(date +%Y%m%d_%H%M%S)"
   export DRILL_SOURCE_DB="waste_drill_source_${DRILL_DATE}"
   export DRILL_RESTORE_DB="waste_restore_verify_${DRILL_DATE}"
   ```
2. **Explicit Port & Host Isolation:**
   ```bash
   export DRILL_PGHOST="127.0.0.1"
   export DRILL_PGPORT="5433" # Isolated drill port, distinct from 5432
   ```
3. **Safety Halt Invariant in `scripts/db-restore.sh`:**
   Lines 190–199 of `scripts/db-restore.sh` reject restoring into `waste_management_dev` unless `--force-destructive-overwrite` is explicitly supplied. For this drill, **`--force-destructive-overwrite` is prohibited**; the operator must restore exclusively into `${DRILL_RESTORE_DB}`.

---

### 3.3 Phase 1: Cluster Role Pre-Provisioning
PostgreSQL custom-format dumps (`pg_dump -Fc`) back up schemas and tables, but **do not export cluster-wide roles**. Restoring without preexisting roles causes `pg_restore` to fail with ownership and grant errors.

**Action:** Before restore, provision the tripartite roles on the disposable drill instance:
```bash
# 1. Connect as cluster admin (postgres) to disposable server
export PGPASSWORD="disposable_admin_password"
psql -h "${DRILL_PGHOST}" -p "${DRILL_PGPORT}" -U postgres -d postgres << 'EOF'
-- Ensure clean test databases
DROP DATABASE IF EXISTS waste_drill_source;
DROP DATABASE IF EXISTS waste_restore_verify;
EOF

# 2. Run bootstrap script targeting disposable port
BOOTSTRAP_ADMIN_USER="postgres" \
BOOTSTRAP_ADMIN_PASSWORD="disposable_admin_password" \
DB_HOST="${DRILL_PGHOST}" \
DB_PORT="${DRILL_PGPORT}" \
DB_NAME="${DRILL_SOURCE_DB}" \
DB_ADMIN_PASSWORD="drill_dba_password_16chars!" \
DB_MIGRATION_PASSWORD="drill_migration_password_16chars!" \
DB_APP_PASSWORD="drill_app_password_16chars!" \
npx tsx src/db/bootstrap.ts
```

---

### 3.4 Phase 2: Schema Migration, Synthetic Seeding & Source Verification
Populate the source drill database with full schema migrations and synthetic demo datasets:
```bash
# 1. Apply migrations 001-009 under waste_migration_user
DB_HOST="${DRILL_PGHOST}" \
DB_PORT="${DRILL_PGPORT}" \
DB_NAME="${DRILL_SOURCE_DB}" \
DB_MIGRATION_USER="waste_migration_user" \
DB_MIGRATION_PASSWORD="drill_migration_password_16chars!" \
npx tsx src/db/migrate.ts

# 2. Seed synthetic demo records (Verdant Hills & Oceanfront Nagar Panchayat)
DB_HOST="${DRILL_PGHOST}" \
DB_PORT="${DRILL_PGPORT}" \
DB_NAME="${DRILL_SOURCE_DB}" \
DB_MIGRATION_USER="waste_migration_user" \
DB_MIGRATION_PASSWORD="drill_migration_password_16chars!" \
npx tsx src/db/seed.ts
```

**Pre-Backup Baseline Query (Capture Source Row Counts):**
```bash
psql -h "${DRILL_PGHOST}" -p "${DRILL_PGPORT}" -U waste_app_user -d "${DRILL_SOURCE_DB}" << 'EOF' > source_baseline_counts.txt
SELECT 'tenants' AS tbl, count(*) FROM tenants
UNION ALL SELECT 'users', count(*) FROM users
UNION ALL SELECT 'properties', count(*) FROM properties
UNION ALL SELECT 'bills', count(*) FROM bills
UNION ALL SELECT 'ledger_journals', count(*) FROM ledger_journals
UNION ALL SELECT 'ledger_entries', count(*) FROM ledger_entries
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations;
EOF
```

---

### 3.5 Phase 3: Executing the Backup Protocol
Invoke `scripts/db-backup.sh` against the disposable source database:
```bash
export DRILL_BACKUP_DIR="${PWD}/backups/drill_${DRILL_DATE}"
mkdir -p "${DRILL_BACKUP_DIR}"

DB_HOST="${DRILL_PGHOST}" \
DB_PORT="${DRILL_PGPORT}" \
DB_NAME="${DRILL_SOURCE_DB}" \
DB_MIGRATION_USER="waste_migration_user" \
DB_MIGRATION_PASSWORD="drill_migration_password_16chars!" \
BACKUP_DIR="${DRILL_BACKUP_DIR}" \
bash scripts/db-backup.sh
```

**Verification of Generated Artifacts:**
1. Locate generated `.pgdump` file:
   ```bash
   BACKUP_FILE="$(ls -t "${DRILL_BACKUP_DIR}"/*.pgdump | head -n 1)"
   CHECKSUM_FILE="${BACKUP_FILE}.sha256"
   ```
2. Verify file permissions: `ls -la "${BACKUP_FILE}"` (must be `0600` / `-rw-------`).
3. Verify standalone checksum validation:
   ```bash
   bash scripts/db-restore.sh --backup-file "${BACKUP_FILE}" --verify-only
   ```
   *Expected Output:* `[INFO] Checksum verification PASSED.` followed by `[SUCCESS] Backup artifact and checksum verified successfully. No restore performed.`

---

### 3.6 Phase 4: Executing the Restoration Protocol
Execute `scripts/db-restore.sh` into the fresh, dedicated verification database:

1. **Pre-Create Empty Target Database:**
   ```bash
   psql -h "${DRILL_PGHOST}" -p "${DRILL_PGPORT}" -U waste_migration_user -d postgres -c "CREATE DATABASE ${DRILL_RESTORE_DB} OWNER waste_migration_user;"
   ```
2. **Execute Restoration Script:**
   ```bash
   DB_HOST="${DRILL_PGHOST}" \
   DB_PORT="${DRILL_PGPORT}" \
   DB_MIGRATION_USER="waste_migration_user" \
   DB_MIGRATION_PASSWORD="drill_migration_password_16chars!" \
   bash scripts/db-restore.sh \
     --backup-file "${BACKUP_FILE}" \
     --target-db "${DRILL_RESTORE_DB}" \
     --host "${DRILL_PGHOST}" \
     --port "${DRILL_PGPORT}" \
     --user "waste_migration_user"
   ```
   *Pass Criterion:* Exit code must be **0**. Standard output must report `[SUCCESS] Database restoration into '${DRILL_RESTORE_DB}' completed successfully.`

---

### 3.7 Phase 5: Post-Restore Verification Checks

#### Check 1: Schema Migration Completeness
```sql
-- Connect to restored DB as waste_app_user
SELECT count(*) AS total_migrations FROM schema_migrations;
-- PASS CRITERION: Exactly 9 applied migrations.
```

#### Check 2: Table & Row Count Equivalence
```bash
psql -h "${DRILL_PGHOST}" -p "${DRILL_PGPORT}" -U waste_app_user -d "${DRILL_RESTORE_DB}" << 'EOF' > restored_counts.txt
SELECT 'tenants' AS tbl, count(*) FROM tenants
UNION ALL SELECT 'users', count(*) FROM users
UNION ALL SELECT 'properties', count(*) FROM properties
UNION ALL SELECT 'bills', count(*) FROM bills
UNION ALL SELECT 'ledger_journals', count(*) FROM ledger_journals
UNION ALL SELECT 'ledger_entries', count(*) FROM ledger_entries
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations;
EOF

diff source_baseline_counts.txt restored_counts.txt
# PASS CRITERION: Zero differences between source and restored counts.
```

#### Check 3: Read-Only Ledger Invariant Integrity Check
Execute read-only SQL verifying mathematical balance across all restored journal entries:
```sql
SELECT
  j.id AS journal_id,
  j.journal_number,
  j.status,
  sum(e.debit_amount_minor_units) AS total_debits,
  sum(e.credit_amount_minor_units) AS total_credits,
  (sum(e.debit_amount_minor_units) - sum(e.credit_amount_minor_units)) AS imbalance
FROM ledger_journals j
JOIN ledger_entries e ON j.id = e.journal_id
GROUP BY j.id, j.journal_number, j.status
HAVING sum(e.debit_amount_minor_units) <> sum(e.credit_amount_minor_units);
-- PASS CRITERION: Zero rows returned (all journals strictly balance).
```

#### Check 4: Row-Level Security (RLS) Policy Active State
Verify that PostgreSQL has not dropped or disabled RLS policies during restoration:
```sql
SELECT
  tablename,
  rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('users', 'properties', 'bills', 'payment_transactions', 'vehicle_telemetry_logs');
-- PASS CRITERION: Every tenant-scoped table has rowsecurity = true.
```

#### Check 5: Unprivileged Role Access Verification
Verify that `waste_app_user` cannot execute DDL:
```sql
-- Connect as waste_app_user
CREATE TABLE public.malicious_test (id int);
-- PASS CRITERION: Fails with ERROR: permission denied for schema public.
```

---

### 3.8 Phase 6: Teardown & Evidence Archival
1. **Archive Drill Evidence Log:**
   Store command outputs, `diff` reports, and execution timestamps in `docs/evidence/phase-9k8-restore-drill-evidence.log`.
2. **Clean Up Disposable Test Databases:**
   ```bash
   psql -h "${DRILL_PGHOST}" -p "${DRILL_PGPORT}" -U postgres -d postgres << EOF
   DROP DATABASE IF EXISTS ${DRILL_SOURCE_DB};
   DROP DATABASE IF EXISTS ${DRILL_RESTORE_DB};
   EOF
   rm -rf "${DRILL_BACKUP_DIR}" source_baseline_counts.txt restored_counts.txt
   ```
3. **GAP-05 Status Determination:**
   Upon successful, documented completion of this runbook, publish an evidenced report to formally close **GAP-05**.

---

## 4. Dependency-Ordered Readiness Gates

Progression from local development to staging and production is governed by six sequential gates. Work must proceed strictly in this order to prevent building on unapproved assumptions.

```mermaid
flowchart TD
    subgraph Gate 1: Local Pre-Requisites
        G1[Gate 1: Independent Drill Execution & GAP-05 Closure]
    end

    subgraph Gate 2: Municipal Governance
        G2[Gate 2: Formal Sign-Off on Decisions D1 through D4]
    end

    subgraph Gate 3: Infrastructure Provisioning
        G3[Gate 3: Staging Host, TLS Ingress & Secret Distribution]
    end

    subgraph Gate 4: Staging Architecture
        G4[Gate 4: Single-Instance Scope or Redis RateStore GAP-04]
    end

    subgraph Gate 5: Staging Verification
        G5[Gate 5: Staging Bootstrap, Seed & End-to-End UAT]
    end

    subgraph Gate 6: Production Cutover
        G6[Gate 6: Real Gateway KYC, DLT SMS & Accounting Approval]
    end

    G1 --> G2
    G2 --> G3
    G3 --> G4
    G4 --> G5
    G5 --> G6
```

---

### Gate 1: Local Engineering & Recovery Verification (Immediate)
*Tasks that can be completed without external authorization:*
1. **Execute Disposable PostgreSQL Restore Drill (Closes GAP-05):** Execute the runbook defined in Section 3 on a disposable local PostgreSQL container and record evidence.
2. **Author Staging Docker Compose Specification:** Create `docker-compose.staging.yml` reflecting least-privilege database roles, private bridge networking, and unexposed DB ports.
3. **Draft Staging NGINX Reverse Proxy Configuration:** Prepare NGINX configuration templates with TLS 1.3 termination, security headers (CSP, HSTS), and rate-limit header forwarding.

---

### Gate 2: Municipal Governance Authorization (Prerequisite for Infrastructure)
*Tasks requiring formal stakeholder authorization:*
1. **Authorize Decision D1 (Staging Hosting Target):** Municipal IT Lead must select Option A (Linux VM) or Option B (Cloud PaaS) via written ADR.
2. **Authorize Decision D2 (Direct Driver Payments):** Municipal Legal Counsel must issue written guidance on whether `DRIVER_DIGITAL_DIRECT` is approved or if payments must be centralized.
3. **Authorize Decision D3 (Municipal Accounting Policy):** Municipal CFO must approve double-entry ledger accounts (`1030`, `1040`, `2050`, `4010`) and revenue recognition timing.
4. **Authorize Decision D4 (Doorstep Cash Collection):** Sanitation Commissioner must confirm permanent deactivation of physical doorstep cash.

---

### Gate 3: Infrastructure Selection & Staging Provisioning
*Tasks requiring physical or virtual infrastructure:*
1. **Provision Staging Host:** Deploy target Linux VM with SSH key-only access and firewall (UFW: allow 80, 443, 22).
2. **Configure Host DNS & TLS Certificate:** Point staging domain (e.g., `staging.waste.municipal.gov.in`) to host IP and issue Let's Encrypt TLS certificate via Certbot.
3. **Provision Staging Secrets (Decision D6):** Inject cryptographically random staging secrets (`JWT_SECRET >= 32 chars`, `RATE_LIMIT_HMAC_SECRET >= 32 chars`, and distinct DB role passwords) with `chmod 0600`.
4. **Deploy Staging PostgreSQL 16+ Server:** Provision staging database container and execute `npm run db:bootstrap` to configure `waste_dba_admin`, `waste_migration_user`, and `waste_app_user`.

---

### Gate 4: Rate Limiting & Scalability Alignment
*Tasks addressing GAP-04:*
1. **Determine Deployment Scale (Decision D7):**
   - If single-container staging: Explicitly set `replicas: 1`, document process-local in-memory limiting as accepted for staging, and maintain GAP-04 open for production.
   - If multi-container staging: Provision Redis 7+ instance on private network, implement `RedisRateLimitStore` with atomic Lua scripts, and close GAP-04.

---

### Gate 5: Staging User Acceptance Testing (UAT) Approval
*Checks required before staging sign-off:*
1. **Staging Schema Migration:** Run `npm run migrate` on staging under `waste_migration_user`; confirm migrations 001–009 apply cleanly.
2. **Staging Synthetic Seeding:** Run `npm run seed` on staging; verify demo tenants, properties, and test users.
3. **Staging Preflight Validation:** Run `npm run dev` with `NODE_ENV=production` configuration; verify `validateProductionConfig` passes with 0 errors.
4. **Full End-to-End Workflow Testing:** Execute citizen billing/payments, driver route tracking, telemetry ingestion, and supervisor dashboards across simulated desktop and mobile clients.

---

### Gate 6: Production Cutover Requirements (Strictly Blocked at Present)
*Requirements for real-money deployment:*
1. **Payment Gateway Merchant Onboarding (Decision D8 / GAP-03):** Obtain live merchant account (Razorpay/Stripe), configure banking webhook secrets, and implement live adapter.
2. **Commercial SMS & Telecom DLT Registration (Decision D8 / GAP-06):** Complete regulatory DLT registration of SMS sender ID and templates; configure production SMS gateway.
3. **Driver Bank Account Verification:** Integrate penny-drop or UPI verification for all driver receiving accounts in `driver_receiving_accounts`.
4. **Production Configuration Unlock:** Set `ACCOUNTING_POLICY_CONFIRMED=true` in production environment after written CFO approval.

---

## 5. Outstanding Risks and Assumptions

| Risk ID | Risk Description | Likelihood | Impact | Severity | Mitigation Strategy |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **RSK-01** | **Restore Script Mock Reliance:** `scripts/db-restore.sh` passes unit tests but has never run against real `pg_dump`/`pg_restore`. | Medium | High | **HIGH** | Strict execution of Section 3 runbook on disposable PostgreSQL 16+ before staging provisioning. |
| **RSK-02** | **Direct Driver Payment Legal Liability:** Operating `DRIVER_DIGITAL_DIRECT` without formal legal sign-off risks tax and labor compliance violations. | Medium | High | **HIGH** | Maintain mock gateway. Block feature activation in staging until Municipal Legal Counsel issues written approval (Decision D2). |
| **RSK-03** | **Accounting Policy Rejection:** Municipal CFO may reject the proposed chart of accounts or demand cash-basis revenue recognition. | Low | High | **MEDIUM** | Software already supports configurable `revenueRecognitionTiming` (`ACCRUAL_AT_BILLING` vs `CASH_AT_CAPTURE`); maintain unconfirmed flag until CFO specifies choice. |
| **RSK-04** | **Multi-Instance Rate Limit Bypass (GAP-04):** Deploying multiple backend replicas without Redis allows clients to bypass rate quotas. | High | Medium | **MEDIUM** | Restrict staging pilot to single-replica container deployment (`replicas: 1`) until Redis store is implemented. |
| **RSK-05** | **Secret Leakage via Configuration Files:** Staging secrets accidentally committed or exposed via permissive file permissions. | Low | High | **MEDIUM** | Enforce `validateProductionConfig` at boot; require `.env.staging` file permissions `0600`; strictly exclude `.env.*` from Git. |

---

## 6. One Recommended Next Action

To make measurable engineering progress without violating audit boundaries or guessing stakeholder intent, the project should execute the following specific action:

### **Recommended Action: Phase 9K.9 — Operational Recovery Drill Execution and GAP-05 Closure**

```mermaid
flowchart LR
    A[Phase 9K.8: Readiness Plan & Register COMPLETE] --> B[Phase 9K.9: Execute Recovery Drill on Disposable Target]
    B --> C[Publish Evidenced Drill Log & Close GAP-05]
    C --> D[Submit Governance Register to Municipal Leadership]
```

### Action Specification:
1. **Why It Should Come Next:**
   - The runbook is fully specified in Section 3 of this document.
   - It requires **no municipal decisions, no cloud infrastructure, and no external purchases**.
   - It can be executed entirely on a local or disposable containerized PostgreSQL 16+ instance.
   - It directly closes **GAP-05**, eliminating the primary technical unknown in operational database recovery.
2. **Prerequisites:**
   - Access to a running PostgreSQL 16+ instance on an isolated port (e.g. Docker container or disposable local cluster).
   - PostgreSQL client utilities (`pg_dump`, `pg_restore`, `psql`).
3. **What It Should Deliver:**
   - A published execution evidence report (`docs/phase-9k9-recovery-drill-evidence-report.md`) containing raw execution logs, matching checksums, and zero-difference row count verifications.
   - Formal closure of **GAP-05**.
4. **What Must Remain Untouched:**
   - `accountingPolicyConfirmed = false`
   - `doorstepCashEnabled = false`
   - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
   - Existing schema migrations (001–009) and application source code.
5. **How Completion Will Be Verified:**
   - An independent audit of the execution log showing exit code 0 on `scripts/db-restore.sh` and zero imbalance on post-restore ledger checks.

---

## 7. Report Path & Deliverable Citation

This governance framework and recovery readiness plan is permanently recorded in the project documentation:
👉 [`docs/phase-9k8-governance-and-recovery-readiness-plan.md`](file:///d:/project/docs/phase-9k8-governance-and-recovery-readiness-plan.md)
