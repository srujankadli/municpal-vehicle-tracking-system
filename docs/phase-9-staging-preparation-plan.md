# Phase 9I — Isolated Staging Preparation Plan & Runbook

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Phase 9I Planning Document (Planning & Inspection Only — No Deployment)
**Date:** October 2026
**Audience:** Municipal IT, System Operators, DevOps Engineers, Security Reviewers, and Project Leadership

---

## 1. Executive Summary & Objective

The objective of Phase 9I is to define a comprehensive, concrete, and beginner-friendly preparation plan for deploying the Smart Municipal Waste Management Platform into an isolated staging environment.

### Safety Invariants & Constraints Maintained
- **Planning & Inspection Only:** Zero cloud resources provisioned; zero live deployment.
- **Strict Network & Data Isolation:** No connection to external or production municipal databases.
- **Forward-Only Database:** No migrations run against external infrastructure.
- **Synthetic Test Data Only:** Synthetic demo datasets (`is_demo = true`, Verdant Hills & Oceanfront Nagar Panchayat) only; zero real citizen PII.
- **Safety Policy Defaults:** `accountingPolicyConfirmed = false`, `doorstepCashEnabled = false`.
- **Zero Real Integrations:** Zero live payment gateway, bank verification, SMS, or WhatsApp integrations.
- **Zero Plaintext Secrets:** Safe placeholders only; zero secrets exposed.

---

## 2. Existing Repository & Build Artifact Analysis

Inspection of `D:\project` establishes the current software packaging and runtime baseline:

### 2.1 Backend Architecture
- **Language / Runtime:** Node.js (v20+ LTS recommended) with TypeScript.
- **Packaging:** CommonJS build output in `dist/` compiled via `tsc`.
- **Entrypoint:** `node dist/index.js` (listens on `PORT`, defaults to `3000`).
- **Framework:** Express 5.x with modular REST routing (`/api/v1/...`).
- **Database Client:** `pg` (node-postgres) with connection pooling and separated connection proxies (`runtimePool`, `migrationPool`, `adminPool`).
- **Health & Readiness Endpoints:**
  - `GET /health` (Process Liveness, uptime, environment, unconfirmed policy flags).
  - `GET /ready` (Database Readiness, bounded 2000ms `SELECT 1` ping returning 200 or 503).
- **Security Middleware:** Hardened headers (CSP, HSTS, X-Content-Type-Options, Permissions-Policy), strict CORS allowlist matching (`CORS_ALLOWED_ORIGINS`), and configurable reverse-proxy hop trust (`TRUST_PROXY_HOPS`).

### 2.2 Frontend Architecture
- **Language / Framework:** React 19 + TypeScript + Vite.
- **Location:** `frontend/` directory.
- **Build Output:** Static HTML, JavaScript, and CSS bundle compiled to `frontend/dist/` via `npm --prefix frontend run build`.
- **Serving Mechanism:** Pure client-side SPA (Single Page Application). In staging, this bundle must be served by an HTTP server (such as NGINX or Caddy) with SPA fallback routing (`try_files $uri /index.html`).

### 2.3 Persistence Architecture
- **Database Engine:** PostgreSQL 16+ (tested against PostgreSQL 18.4).
- **Schema Management:** 9 forward-only SQL migrations in `src/db/migrations/` tracked by `schema_migrations`.
- **Concurrency Control:** PostgreSQL 32-bit session advisory locking (`MIGRATION_ADVISORY_LOCK_ID = 987654321`) prevents parallel race conditions.
- **Security Model:** Strict 3-role privilege separation (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) enforcing PostgreSQL Row-Level Security (RLS) on all tenant-isolated tables.

---

## 3. Recommended Staging Architecture & Options Comparison

Staging must faithfully mirror production security and network boundaries while maintaining strict isolation from public networks and live municipal data.

### Option Comparison Matrix

| Criteria | Option A: Single-Host Containerized (Docker Compose + NGINX) | Option B: Managed PaaS / App Platform (e.g. AWS App Runner / DigitalOcean / Render) | Option C: Kubernetes / ECS Cluster |
| :--- | :--- | :--- | :--- |
| **Simplicity & Setup Speed** | **High** (Single VM, standardized compose file, straightforward troubleshooting). | **High** (Push container, managed database). | **Low** (High orchestration complexity, ingress controller, cert-manager). |
| **Operational Cost** | **Lowest** ($20–$40/month for a single 4GB/2-vCPU Linux VM). | **Medium** ($40–$90/month for managed app + managed PostgreSQL). | **Highest** ($120–$250+/month for control plane, nodes, NAT gateways). |
| **Isolation Boundary** | **Strong** (Isolated private Docker network, no external DB ingress, internal-only ports). | **Moderate** (Public endpoints with IP allowlisting or VPC peering). | **Strong** (Network policies, namespaces, private VPC). |
| **Database Control** | Direct access to run DBA bootstrap scripts and test pg_dump/restore drills. | Database superuser restricted; bootstrap scripts may require adjusted RDS master role. | StatefulSet or Cloud SQL; complex volume management. |
| **Recommendation** | **RECOMMENDED FOR STAGING PILOT** | **VIABLE ALTERNATIVE** | Over-engineered for initial staging pilot. |

### Recommended Staging Architecture: Option A (Single-Host Hardened Container Host)

```
[ Municipal VPN / Office Static IP ]
                │
                ▼ HTTPS (Port 443, TLS 1.2/1.3)
      ┌────────────────────────────────────────────────────────┐
      │ Staging Host VM (Ubuntu 24.04 LTS / Debian 12)         │
      │ Firewall (UFW): Only Ports 22 (SSH/VPN) & 443 (HTTPS)  │
      │                                                        │
      │  ┌──────────────────────────────────────────────────┐  │
      │  │ NGINX Reverse Proxy (Host or Container)          │  │
      │  │ - TLS Termination (Let's Encrypt / Certbot)      │  │
      │  │ - HTTP -> HTTPS Redirection                      │  │
      │  │ - IP Allowlist (Municipal VPN / Tester IPs only) │  │
      │  │ - Sanitizes / Overwrites X-Forwarded-For         │  │
      │  └───────────┬──────────────────────────┬───────────┘  │
      │              │                          │              │
      │   /api/*     ▼                          ▼ Static Assets│
      │  ┌─────────────────────────┐   ┌────────────────────┐  │
      │  │ Node.js Backend API     │   │ React SPA          │  │
      │  │ Container (port 3000)   │   │ Static HTML/JS/CSS │  │
      │  │ - Non-root node user    │   │ (frontend/dist/)   │  │
      │  │ - Express trust proxy=1 │   └────────────────────┘  │
      │  └───────────┬─────────────┘                           │
      │              │ Private Docker Network (Bridge)         │
      │              ▼ Database Port 5432 (Internal Only)      │
      │  ┌──────────────────────────────────────────────────┐  │
      │  │ PostgreSQL 16+ Database Container                │  │
      │  │ - Named Persistent Volume (pg_staging_data)      │  │
      │  │ - Dedicated Roles: admin, migration, runtime     │  │
      │  │ - RLS Enabled on Tenant Tables                   │  │
      │  └──────────────────────────────────────────────────┘  │
      └────────────────────────────────────────────────────────┘
```

#### Why Option A is Recommended for Staging:
1. **Zero External Surface:** The database container does not publish port 5432 to the host or internet. It is accessible solely through the internal Docker network by the API container.
2. **Deterministic Role Management:** Allows executing `src/db/bootstrap.sql` without cloud provider superuser limitations.
3. **Reproducibility:** A single `docker-compose.staging.yml` file defines the exact network, volume mounts, and service relationships.
4. **Budget Predictability:** Fixed low monthly cost without unexpected cloud egress charges.

---

## 4. Environment Separation & Configuration Specification

### 4.1 Environment Boundary Separation

| Parameter | Local Development | Staging Environment | Production (Future Pilot) |
| :--- | :--- | :--- | :--- |
| **Node Environment** | `development` / `test` | `production` (`NODE_ENV=production`) | `production` (`NODE_ENV=production`) |
| **Database Instance** | Disposable local container or embedded PostgreSQL | Dedicated isolated staging database (`waste_management_staging`) | Managed production PostgreSQL with Multi-AZ & PITR |
| **Data Classification** | Synthetic demo fixtures | Synthetic demo fixtures only (`is_demo = true`) | Real municipal records & real citizen properties |
| **Domain Name** | `localhost:5173` / `localhost:3000` | `staging.waste.municipality.gov.in` (Private DNS) | `waste.municipality.gov.in` |
| **Network Access** | Localhost only | Restricted to Municipal VPN / Tester IP allowlist | Public Internet with Cloudflare / WAF |
| **Payment Mode** | Mock sandbox (`PAYMENT_MOCK_SUCCESS_RATE=1.0`) | Mock sandbox (`PAYMENT_MOCK_SUCCESS_RATE=1.0`) | Authorized Payment Gateway (Razorpay/PayU) |
| **Cash Collection** | `DOORSTEP_CASH_ENABLED=false` | `DOORSTEP_CASH_ENABLED=false` | Requires Municipal Council Resolution |

### 4.2 Staging Environment-Variable Checklist (Safe Placeholders)

The staging environment file (`.env.staging`) must be generated dynamically on the host and stored outside version control with file permissions `0600`.

```ini
# ==============================================================================
# SMART MUNICIPAL WASTE MANAGEMENT PLATFORM - STAGING CONFIGURATION
# ==============================================================================
NODE_ENV=production
PORT=3000

# 1. Reverse Proxy & Network Ingress
# Exactly 1 hop if behind host NGINX reverse proxy
TRUST_PROXY_HOPS=1
# Exact approved staging origin (no wildcards, must match frontend URL)
CORS_ALLOWED_ORIGINS=https://staging.waste.municipality.gov.in

# 2. Authentication Secrets (Minimum 32 cryptographically random characters)
# Generated via: openssl rand -base64 36
JWT_SECRET=staging_jwt_secret_replace_with_openssl_rand_base64_36
JWT_EXPIRES_IN=8h

# 3. Isolated Staging Database (Internal Docker DNS or Staging DB Host)
DB_HOST=postgres-staging
DB_PORT=5432
DB_NAME=waste_management_staging

# 4. Role-Separated Database Credentials
# Admin Role (used solely during initial role bootstrap)
DB_ADMIN_USER=waste_dba_admin
DB_ADMIN_PASSWORD=staging_dba_pwd_replace_with_openssl_rand_base64_24

# Migration Role (used solely during CI/CD migration script execution)
DB_MIGRATION_USER=waste_migration_user
DB_MIGRATION_PASSWORD=staging_mig_pwd_replace_with_openssl_rand_base64_24

# Runtime Application Role (used by API during standard runtime; non-superuser, RLS enforced)
DB_APP_USER=waste_app_user
DB_APP_PASSWORD=staging_app_pwd_replace_with_openssl_rand_base64_24

# Connection Pool Sizing
DB_POOL_MAX=20
DB_IDLE_TIMEOUT_MS=30000

# 5. Simulated Payment Gateway Configuration
# Must be set to satisfy validateProductionConfig(); mock mode remains active
PAYMENT_WEBHOOK_SECRET=staging_mock_webhook_secret_min_32_chars_long
PAYMENT_MOCK_SUCCESS_RATE=1.0

# 6. Policy Flags (Mandatory Pilot Safety Invariants)
# Both flags MUST remain false in staging
DOORSTEP_CASH_ENABLED=false
ACCOUNTING_POLICY_CONFIRMED=false
TAX_POLICY_CONFIRMED=false

# 7. Telemetry & Tracking Ingestion Bounds
TRACKING_CURRENT_SECONDS=60
TRACKING_STALE_SECONDS=300
TRACKING_MAX_SPEED_KMH=140

# 8. Rate Limiting Configuration (Single Process Memory Backend)
RATE_LIMIT_STORE=memory
RATE_LIMIT_HMAC_SECRET=staging_rate_limit_hmac_secret_min_32_characters_long
```

### 4.3 Secret Generation & Rotation Procedure
- **Generation:** All passwords and secret keys must be generated using cryptographically secure random sources:
  ```bash
  openssl rand -hex 32
  ```
- **Storage:** Secrets must reside in a secure secret store (e.g. HashiCorp Vault, AWS Secrets Manager, or protected environment file owned by `root:root` with mode `0600`).
- **Rotation:**
  - **Database Credentials:** Rotate by running `ALTER ROLE <role> WITH PASSWORD '<new>';` followed by updating the environment configuration and triggering a graceful restart.
  - **JWT Secret:** Rotating `JWT_SECRET` invalidates all existing active sessions immediately, requiring users to log in again.
  - **Rate Limit HMAC Secret:** Rotating `RATE_LIMIT_HMAC_SECRET` produces new hash digests for all account keys, temporarily resetting effective account rate-limit history until in-memory counters expire (within 60 seconds).
  - **In-Memory Store Multi-Instance Note:** The default `RATE_LIMIT_STORE=memory` is process-local. In multi-instance deployments, client quotas multiply across instances ($N \times \text{limit}$). Distributed shared rate limiting (GAP-04) requires provisioning a shared atomic store (e.g. Redis).

---

## 5. Safe Database Initialization Runbook (Planning Only — Do Not Execute)

This runbook documents the exact sequence an operator will execute to initialize staging without risking data contamination or privilege leakage.

### Stage 1: Provision Isolated PostgreSQL Database
1. Provision a dedicated PostgreSQL 16+ instance or container with UTF-8 encoding:
   ```bash
   createdb -h localhost -p 5432 -U postgres -E UTF8 waste_management_staging
   ```
2. Confirm the database is completely empty and unreachable from the public internet.

### Stage 2: Provision Role Boundaries (Out-of-band DBA Execution)
1. Execute the automated bootstrap runner connecting as the cluster superuser (`postgres` or cloud master DBA account), which avoids chicken-and-egg connection failures before `waste_dba_admin` exists and securely binds role passwords from `.env.staging`:
   ```bash
   BOOTSTRAP_ADMIN_USER=postgres \
   BOOTSTRAP_ADMIN_PASSWORD='<cluster_super_pwd>' \
   npm run db:bootstrap
   ```
2. The bootstrap runner executes `src/db/bootstrap.sql` inside a transaction, setting session variables `app.bootstrap_*` with parameter binding:
   - In production mode (`NODE_ENV=production`), `validateBootstrapCredentials()` ensures all role passwords are at least 16 characters and contain no development placeholders (`dev_secret`, `local_dev`).
   - Provisions `waste_dba_admin` (`NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION`).
   - Provisions `waste_migration_user` (`NOSUPERUSER`, `NOBYPASSRLS`, owns schema `public`).
   - Provisions `waste_app_user` (`NOSUPERUSER`, `NOBYPASSRLS`, DML only, RLS enforced).
   - Provisions extensions `uuid-ossp` and `pgcrypto`.
3. **Safe Re-Execution & Credential Preservation:**
   - Repeated runs of `npm run db:bootstrap` are safe and idempotent: existing role passwords are NOT overwritten unless `rotateExistingPasswords: true` is explicitly passed.
   - Privileges are continually enforced (`NOSUPERUSER`, `NOBYPASSRLS`).
4. Verify role attributes:
   ```sql
   SELECT rolname, rolsuper, rolbypassrls, rolinherit, rolcanlogin
   FROM pg_roles
   WHERE rolname IN ('waste_dba_admin', 'waste_migration_user', 'waste_app_user');
   ```
   *Gate:* `rolsuper` and `rolbypassrls` must be `false` for all three roles (`waste_dba_admin`, `waste_migration_user`, and `waste_app_user`). Role passwords must not match local development defaults.

### Stage 3: Apply Forward Migrations
1. Run the migration tool as `waste_migration_user`:
   ```bash
   npm run migrate
   ```
2. The migration engine:
   - Acquires `pg_advisory_lock(987654321)`.
   - Inspects `schema_migrations`.
   - Applies migrations `001_initial_schema.sql` through `009_direct_driver_payments.sql` sequentially inside individual transactions.
   - Releases the advisory lock in `finally`.
3. Verify migration table status:
   ```sql
   SELECT migration_name, applied_at FROM schema_migrations ORDER BY id;
   ```
   *Gate:* Exactly 9 migrations must be recorded as applied.

### Stage 4: Seed Synthetic Demo Data
1. Run the database seed script under `waste_migration_user`:
   ```bash
   npm run seed
   ```
2. Populates synthetic datasets for:
   - Tenants: `Verdant Hills Municipal Council (Demo)` and `Oceanfront Nagar Panchayat (Demo)` (`is_demo = TRUE`).
   - Standard roles, synthetic citizen users, properties, demo garbage trucks, and fictional driver profiles.
   - Doorstep cash accounts flagged `is_active = FALSE`.
3. *Gate:* Confirm zero real citizen mobile numbers or names exist in `users`.

### Stage 5: Invariant & Isolation Verification Drill
1. **Tenant Isolation & RLS Check:** Query tables as `waste_app_user` without setting `app.current_tenant_id`:
   ```sql
   SET ROLE waste_app_user;
   SELECT COUNT(*) FROM bills;
   ```
   *Expected Result:* Returns `0` rows (RLS blocks access when tenant context is null).
2. **Ledger Balance Verification:** Check general ledger balances:
   ```sql
   SELECT tenant_id, SUM(debit_amount_minor_units) AS total_debit, SUM(credit_amount_minor_units) AS total_credit
   FROM journal_entry_lines
   GROUP BY tenant_id;
   ```
   *Expected Result:* `total_debit == total_credit` for every tenant.
3. **Audit Log Immutability:** Attempt to update a posted journal entry as `waste_app_user`:
   ```sql
   UPDATE journal_entries SET description = 'Tampered' WHERE status = 'POSTED';
   ```
   *Expected Result:* Database trigger raises `IMMUTABLE_RECORD` exception and aborts.

### Stage 6: Backup & Test Restore Verification Drill
Before allowing any user access:
1. Perform logical backup using the platform's standardized backup script:
   ```bash
   bash scripts/db-backup.sh --dbname waste_management_staging --output-dir ./backups
   ```
   - Automatically outputs custom-format archive (`-F c`) with mode `0600`.
   - Generates and verifies SHA-256 checksum file (`<artifact>.sha256`).
   - Uses mutual exclusion lock to prevent concurrent overwrites.
2. Note on cluster roles: `pg_dump` exports single database schema and table rows, but does NOT export global roles (`pg_roles`). The target cluster must already have roles provisioned via `src/db/bootstrap.sql` (`npm run db:bootstrap`).
3. Restore into a temporary, isolated test database using the safety-hardened restore script:
   ```bash
   # Create a disposable target verification database
   createdb -U postgres staging_restore_test
   # Execute verification restore (rejects active database by default; validates SHA-256 before restoring)
   bash scripts/db-restore.sh --backup-file ./backups/waste_management_staging_<timestamp>.pgdump --target-db staging_restore_test
   ```
4. Validate restored database integrity:
   - **Row Counts & Schema:** Compare `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public'` between source and restored database.
   - **Role Grants:** Confirm `waste_app_user` permissions exist on all tables.
   - **Tenant Isolation:** Run `SET ROLE waste_app_user; SELECT COUNT(*) FROM bills;` -> must return 0 rows.
   - **Ledger Balance:** Run `SELECT tenant_id, SUM(debit_amount_minor_units), SUM(credit_amount_minor_units) FROM journal_entry_lines GROUP BY tenant_id;` -> debits must equal credits.
   - **Immutability Trigger:** Attempt `UPDATE journal_entries SET description = 'Tamper' WHERE status = 'POSTED';` -> must fail with `IMMUTABLE_RECORD`.
5. Clean up the temporary test database:
   ```bash
   dropdb -U postgres staging_restore_test
   ```
6. *Gate:* Disaster recovery drill is confirmed successful. Safe to proceed to application container startup. Note: The existence of the scripts does not substitute for an operator executing this drill on live staging infrastructure.

---

## 6. Operational Checks & Run-Time Procedures

### 6.1 Liveness & Readiness Probes
- **Orchestrator Liveness Probe:** Points to `GET http://localhost:3000/health`.
  - Interval: 15s. Failure threshold: 3.
  - Ensures the Node.js event loop is responsive.
- **Orchestrator Readiness Probe:** Points to `GET http://localhost:3000/ready`.
  - Interval: 10s. Timeout: 2500ms. Failure threshold: 2.
  - Ensures PostgreSQL connection pool is alive and responds to `SELECT 1` within 2000ms.
  - Automatically isolates a container from ingress traffic during database hiccups without restarting the process.

### 6.2 Log Hygiene & PII Protection
- **Rule:** Logs must never output sensitive customer data or credentials.
- **Enforced Filters:**
  - Zero logging of `Authorization: Bearer <token>` or request body password fields.
  - Telemetry payloads log vehicle ID and status, not GPS floating-point numbers in plain info logs.
  - Challenge OTPs are suppressed in production mode (returned as `challengeOtp: undefined` and never printed in server logs).
  - Database connection errors log generic descriptions; passwords and connection URLs are never logged.

### 6.3 Rate Limiting in Staging
- Sensitive endpoints are protected by in-memory sliding window limiters:
  - `POST /api/v1/auth/login`: 15 requests / minute per IP.
  - `POST /api/v1/telemetry/ingest`: 150 requests / minute per IP.
  - `POST /api/v1/payments/create-order`: 30 requests / minute per IP.
  - `POST /api/v1/driver/cash-collections`: 2-second cooldown per driver.
- When `TRUST_PROXY_HOPS=1`, client IP is extracted from the sanitized `X-Forwarded-For` header appended by NGINX.
- Exceeded limits receive HTTP 429 `TOO_MANY_REQUESTS` with `Retry-After: <seconds>`.

### 6.4 Forward-Only Deployment Rollback Strategy
- **Golden Rule:** Because double-entry ledger entries and financial transactions are legally binding and cryptographically sequential, **destructive SQL rollbacks (`DROP TABLE`, `DOWN` migrations) are strictly prohibited**.
- **Rollback Procedure:**
  1. If a newly deployed backend version contains application bugs, revert the application container/bundle to the previous Git commit tag.
  2. The schema remains forward-compatible (new columns must be nullable or have safe defaults).
  3. If a database correction is required, author a new compensating forward migration (e.g. `010_compensating_fix.sql`).
  4. If an incorrect journal was posted, execute an authorized compensating journal reversal entry via `POST /api/v1/accounting/reversals`.

---

## 7. Outstanding Technical & Policy Blockers

The following items cannot be resolved by engineering alone and require formal governance, legal, and municipal decisions before any live pilot:

| Blocker Category | Nature of Blocker | Impact on System | Responsible Authority | Required Action |
| :--- | :--- | :--- | :--- | :--- |
| **1. Distributed Rate Limiting** | Technical | Multi-container clusters will enforce rate limits per-pod rather than globally. | DevOps / Lead Engineer | Provision a Redis cluster and swap in Redis-backed token bucket store before horizontal pod autoscaling. |
| **2. Stateless JWT Revocation** | Technical | 8-hour JWT cannot be revoked immediately upon user role change or logout without secret rotation. | Security Architect | Implement short-lived access tokens (15m) + refresh token rotation in database, or Redis token denylist. |
| **3. Automated DR & PITR** | Technical | Staging uses manual backup scripts; production requires continuous WAL archiving. | Database Administrator | Configure continuous pgBackRest or AWS RDS Automated Backups with 35-day Point-in-Time Recovery. |
| **4. Revenue Recognition Policy** | Policy / Finance | Revenue recognition timing (`ACCRUAL_AT_BILLING` vs `CASH_AT_CAPTURE`) is unconfirmed. | Municipal Chief Financial Officer (CFO) | Formally approve municipal accounting policy. Set `accountingPolicyConfirmed = true` upon sign-off. |
| **5. Municipal GST Tax Status** | Policy / Tax | Municipal waste fees may be tax-exempt or subject to 18% GST depending on state notification. | Municipal Tax Counsel | Issue formal legal opinion on GST applicability. Configure `taxPolicyConfirmed = true` and `taxDefaultRateBps`. |
| **6. Direct-to-Driver Payments** | Legal / Municipal | Sanitation staff receiving direct digital payments/tips from citizens requires statutory authority. | Municipal Commissioner & Legal Counsel | Pass municipal resolution authorizing direct driver UPI receipt or designate as non-municipal voluntary gratuity. |
| **7. Real Payment Gateway** | Commercial / Finance | Gateway credentials (Razorpay/PayU) must be KYC-verified in the name of the municipal treasury. | Municipal Treasury / Accounts Officer | Execute merchant agreement, complete escrow/settlement account setup, obtain live API & webhook keys. |
| **8. Driver Bank Account Verification** | Banking / KYC | Direct driver payouts require automated penny-drop validation before accepting transactions. | Municipal HR / Bank Partner | Integrate NPCI penny-drop bank account validation API into driver onboarding. |
| **9. SMS / WhatsApp DLT Registration** | Telecom / Regulatory | Doorstep cash challenge OTPs require Indian TRAI DLT template registration for SMS delivery. | Municipal IT / Telecom Partner | Register Entity and SMS Templates (Principal Entity ID + Header ID) on TRAI DLT portal before cash pilot. |

---

## 8. Ordered Staging Deployment Checklist & Gate Criteria

The following table defines the step-by-step gating sequence to be executed in a future deployment phase. Each step requires explicit verification before proceeding.

```
[ Gate 1: Architecture Sign-Off ]
               │
               ▼
[ Gate 2: Staging Host Provisioning ]
               │
               ▼
[ Gate 3: Database Role Bootstrap ]
               │
               ▼
[ Gate 4: Forward Migrations Run ]
               │
               ▼
[ Gate 5: Synthetic Seed & Verification ]
               │
               ▼
[ Gate 6: Backup / Restore Drill ]
               │
               ▼
[ Gate 7: Application Build & Startup ]
               │
               ▼
[ Gate 8: Health & Ingress Validation ]
               │
               ▼
[ Gate 9: Role-Based User Journey Smoke Test ]
```

### Detailed Gate Matrix

| Step | Action | Required Output / Verification Criteria | Stop/Go Decision Gate | Responsible Party |
| :---: | :--- | :--- | :--- | :--- |
| **1** | Architecture & Threat Model Review | Staging architecture approved; IP allowlist established; zero public database exposure confirmed. | **STOP** if database is publicly accessible or TLS plan is missing. | Security Staff & Municipal IT |
| **2** | Host & Firewall Setup | Host VM provisioned; UFW firewall configured (ports 22 & 443 only); Docker & NGINX installed. | **STOP** if unneeded ports (3000, 5432) are open to public internet. | DevOps / SysAdmin |
| **3** | Database Role Bootstrap | Run `src/db/bootstrap.sql`. Roles created with strong passwords; `waste_app_user` has `rolsuper=false`, `rolbypassrls=false`. | **STOP** if runtime role has superuser or bypassrls privileges. | DBA / Security Lead |
| **4** | Apply Schema Migrations | Run `npm run migrate`. Advisory lock acquired; migrations 001–009 applied in forward sequence. | **STOP** if any migration fails or advisory lock is deadlocked. | Backend Engineer |
| **5** | Seed Synthetic Demo Data | Run `npm run seed`. 2 demo tenants created with `is_demo=true`; demo citizens and vehicles populated. | **STOP** if any real citizen data or real PII is loaded. | Project Owner |
| **6** | Invariant & DR Verification | RLS isolation verified; ledger debits = credits; `pg_dump` and `pg_restore` drill succeeds cleanly. | **STOP** if ledger is unbalanced or backup fails to restore. | DBA & Finance Auditor |
| **7** | Container Build & Config Injection | Inject `.env.staging` (mode 0600); run `validateProductionConfig()`; compile frontend and backend. | **STOP** if `validateProductionConfig()` detects insecure dev passwords. | DevOps Engineer |
| **8** | Probes & Ingress Verification | `GET /health` returns 200; `GET /ready` returns 200; disallowed CORS origins return 403. | **STOP** if `/ready` returns 503 or CORS origin reflection is detected. | QA Engineer |
| **9** | E2E Role-Based Smoke Test | Citizen, Driver, and Admin login, tracking map, and bill payment verified with synthetic mock gateway. | **GO FOR STAGING TESTING** if all role journeys pass without error. | Project Owner & QA |

---

## 9. Next Steps in a Future Deployment Phase

When leadership authorizes Phase 10 (Staging Deployment Execution), operators will:
1. Provision the target Linux host and private Docker network.
2. Generate cryptographically strong staging passwords for all three database roles.
3. Execute the gated steps in Section 8 in strict sequential order.
4. Issue staging credentials to municipal pilot stakeholders for internal acceptance testing.
