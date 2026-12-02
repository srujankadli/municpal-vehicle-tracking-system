# Phase 9K.3 — Staging Target Decision and Database Privilege Remediation Plan

**Date:** 2026-10-19
**Repository:** Smart Municipal Waste Management Platform (`srujan/smart-muncipal-vehicle-tracking-system`)
**Author:** Antigravity Autonomous Pair Programmer (Phase 9K.3 Architecture Decision & Planning)
**Status:** Complete — Submitted for Municipal IT & Project Owner Review
**Mandatory Safety Invariant Confirmation:**
- Zero cloud resources provisioned; zero staging infrastructure deployed.
- Zero connections to external or production databases; zero migrations run on shared databases.
- Zero application code, SQL, migration, or configuration modifications made.
- `accountingPolicyConfirmed = false` and `doorstepCashEnabled = false` remain strictly unchanged.
- Zero credential or secret exposure.

---

## 1. Executive Recommendation

### Primary Recommendation: **Adopt Option A (Hardened Container Host on Dedicated Linux VM) for Staging Pilot, paired with Universal Least-Privilege Role Remediation.**

1. **Deployment Architecture Decision (Staging Pilot): Option A**
   - Host the staging environment on a dedicated, hardened Linux VM (Ubuntu 24.04 LTS or Debian 12) running Docker Compose with NGINX reverse proxy.
   - Restrict database port `5432` entirely to the private Docker bridge network (unexposed to host or internet).
   - Ingress restricted to municipal VPN / tester static IPs on port 443 with TLS 1.2/1.3.
   - **Rationale:** Minimizes procurement cycle, avoids recurring managed-cloud database overhead ($20–$40/month VM vs $80–$150/month multi-service cloud PaaS/DBaaS), eliminates VPC peering complexities, and provides a deterministic, reproducible staging testbed.

2. **Database Privilege Model Decision: Universal Least-Privilege Remediation**
   - Remediate `src/db/bootstrap.sql` to eliminate `SUPERUSER` and `REPLICATION` from `waste_dba_admin`.
   - Redefine `waste_dba_admin` with `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION` and assign administrative privileges via schema/database grants rather than system superuser rights.
   - **Rationale:** By stripping superuser assumptions from `bootstrap.sql`, the bootstrap script becomes **cloud-portable and universal**. It runs without modification on self-hosted Docker PostgreSQL *and* on managed cloud providers (AWS RDS, GCP Cloud SQL, Azure Database for PostgreSQL). This decouples the software codebase from the infrastructure decision and resolves Finding 9K2-01 cleanly.

---

## 2. Findings Supported by Code Inspection

Inspection of `src/db/bootstrap.ts`, `src/db/bootstrap.sql`, `src/db/migrate.ts`, `src/db/pool.ts`, and migrations `001` through `009` established the following architectural facts:

### 2.1 Role Utilization Analysis

| Role Name | Defined In Code | Configured In Pool (`src/db/pool.ts`) | Used by Migrations? | Used by Runtime API? | Actual Privileges Needed | Current Code Privileges (`src/db/bootstrap.sql`) |
| :--- | :--- | :--- | :---: | :---: | :--- | :--- |
| **Cluster Administrator** (`postgres` / cloud master) | `src/db/bootstrap.ts` | Temporary standalone `Client` during bootstrap | No | No | `CREATE DATABASE`, `CREATE ROLE`, `CREATE EXTENSION` (`uuid-ossp`, `pgcrypto`), `ALTER SCHEMA public OWNER` | Existing system account |
| **`waste_dba_admin`** | `src/db/bootstrap.sql:47` | `adminPool` (Max 2 conn) | **No** | **No** | None during routine app operation. Out-of-band maintenance, vacuum, index rebuild, kill session. | `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION` |
| **`waste_migration_user`** | `src/db/bootstrap.sql:57` | `migrationPool` (Max 5 conn) | **Yes** (`src/db/migrate.ts`) | **No** | Owns schema `public`, table DDL, RLS enablement, RLS policy creation, DML grants to `waste_app_user`, advisory locks. | `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION` |
| **`waste_app_user`** | `src/db/bootstrap.sql:70` | `runtimePool` (Max 20 conn) | **No** | **Yes** (`src/index.ts`, all routes) | `USAGE` on schema `public`, DML on operational tables, `SELECT` on reference tables and views, `USAGE, SELECT` on sequences. Strictly constrained by RLS. | `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, `NOREPLICATION` |

### 2.2 Key Architectural Revelations
1. **`waste_dba_admin` is entirely unused by application logic:**
   - Codebase grep across `src/` confirmed that `adminPool` is declared in `src/db/pool.ts:98` but is **never invoked** by any route, controller, service, migration, or background task.
   - It exists purely as an administrative placeholder. Granting it `SUPERUSER` and `REPLICATION` in `bootstrap.sql:47` was an unnecessary over-privilege that broke cloud compatibility without providing any application benefit.
2. **`waste_migration_user` already follows least privilege:**
   - It is not a superuser (`NOSUPERUSER`) and cannot bypass RLS (`NOBYPASSRLS`).
   - It functions correctly solely because `src/db/bootstrap.sql:89` assigns schema ownership to it: `ALTER SCHEMA public OWNER TO waste_migration_user`.
   - As owner of the schema and all tables created therein, it has full rights to create tables, alter tables, enable RLS, add policies, and grant table permissions to `waste_app_user`.
3. **`waste_app_user` is fully isolated:**
   - Has zero DDL privileges, cannot alter tables or roles, and is constrained by RLS on all tenant tables (`USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)`).

---

## 3. Comparison of Staging Deployment Options

| Evaluation Vector | Option A: Self-Hosted Docker Compose on Dedicated VM | Option B: Managed Cloud PostgreSQL (AWS RDS / GCP Cloud SQL / Azure PG) |
| :--- | :--- | :--- |
| **Administrative Control** | **Full.** Complete control over OS, PostgreSQL configuration (`postgresql.conf`, `pg_hba.conf`), extension installation, and log retention. | **Restricted.** No access to host OS or physical filesystem. Configuration managed via provider parameter groups. |
| **Superuser Availability** | **Available.** The default `postgres` role has full superuser rights on the cluster. | **Unavailable.** Master user is placed in a managed group (e.g. `rds_superuser` on AWS) and **cannot** grant `SUPERUSER` or `REPLICATION`. |
| **Network & Attack Surface** | **Minimal / Private.** Database port `5432` binds only to the internal Docker bridge network; zero ingress from host interface or internet. | **VPC-Dependent.** Must reside in a private VPC subnet. Requires VPC peering, private link, or bastion host for administration. |
| **OS & Database Patching** | **Manual / DevOps.** OS updates, security patches, and PostgreSQL minor upgrades require manual Ansible/scripted execution. | **Automated.** Provider handles OS security patching, minor PostgreSQL updates, and maintenance windows automatically. |
| **Backups & Recovery** | **Scripted.** Requires scheduled `pg_dump` cron jobs, volume snapshots, and manual point-in-time recovery testing. | **Native PITR.** Continuous WAL archiving, automated daily snapshots, and one-click point-in-time restore out of the box. |
| **TLS & Encryption** | Host NGINX terminates TLS 1.2/1.3 for incoming traffic. Internal container communication is on a loopback bridge. Volume encryption via LUKS. | Native TLS enforced by default using cloud provider CAs. Storage encrypted at rest via AWS KMS / GCP Cloud KMS. |
| **Current Code Compatibility** | **100% Compatible.** Current `src/db/bootstrap.sql` succeeds without modification. | **Incompatible.** Current `src/db/bootstrap.sql` fails with `ERROR: must be superuser to create superuser` unless remediated. |
| **Estimated Cost** | **$20 – $40 / month** (Single 4GB RAM, 2 vCPU VM e.g. Hetzner, DigitalOcean Droplet, or on-premise municipal VM). | **$70 – $150+ / month** (Separate managed app compute + db.t4g.small RDS instance + storage + egress + backup storage). |
| **Setup Complexity & Speed** | **Fast.** Single `docker-compose.staging.yml` file, single deploy step, minimal external dependencies. | **Moderate.** Requires provisioning VPC, subnets, route tables, security groups, RDS instances, and IAM credentials. |

---

## 4. Proposed Least-Privilege Role Model

To ensure universal compatibility across both Option A and Option B, the database role model is redesigned to adhere strictly to the principle of least privilege:

```mermaid
graph TD
    CA[Cluster Administrator / Master User<br><i>postgres or rds_superuser</i>]
    WDA[waste_dba_admin<br><i>NOSUPERUSER, NOCREATEDB, NOCREATEROLE</i><br>Out-of-band Maintenance]
    WMU[waste_migration_user<br><i>Owner of public schema</i><br>Runs DDL Migrations & Sets RLS]
    WAU[waste_app_user<br><i>Unprivileged Runtime User</i><br>DML Only, Constrained by RLS]

    CA -->|1. Provisions Roles via bootstrap.sql| WDA
    CA -->|2. Provisions Roles via bootstrap.sql| WMU
    CA -->|3. Provisions Roles via bootstrap.sql| WAU
    CA -->|4. Grants Public Schema Ownership| WMU
    CA -->|5. Grants Database Connect| WMU
    CA -->|6. Grants Database Connect| WAU

    WMU -->|Executes DDL & Grants Table DML| WAU
```

### Detailed Privilege Breakdown:

#### 1. Cluster Administrator (Bootstrap Role)
- **Role Name:** `postgres` (or provider master account such as `cloudsqlsuperuser` / `rds_superuser`).
- **Privilege Scope:** Used **only** during initial database bootstrap or disaster recovery.
- **Actions Permitted:**
  - `CREATE DATABASE "<targetDatabase>"` (if not pre-provisioned).
  - `CREATE ROLE waste_dba_admin ...` (without `SUPERUSER`).
  - `CREATE ROLE waste_migration_user ...` (without `SUPERUSER`).
  - `CREATE ROLE waste_app_user ...` (without `SUPERUSER`).
  - `CREATE EXTENSION IF NOT EXISTS "uuid-ossp"` (trusted extension).
  - `CREATE EXTENSION IF NOT EXISTS "pgcrypto"` (trusted extension).
  - `ALTER SCHEMA public OWNER TO waste_migration_user`.
  - `GRANT CONNECT ON DATABASE ... TO waste_migration_user, waste_app_user`.
  - `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.

#### 2. Dedicated DBA Role (`waste_dba_admin`)
- **Role Definition:** `WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`.
- **Privilege Scope:** Out-of-band administrative diagnostics, vacuuming, reindexing, and performance monitoring.
- **Grants:**
  - `GRANT CONNECT ON DATABASE "<database>" TO waste_dba_admin;`
  - `GRANT waste_migration_user TO waste_dba_admin;` *(Optional: allows DBA to inspect or alter schema objects without superuser)*.
- **Removal of Legacy Attributes:**
  - `SUPERUSER`: **Removed.** (Unnecessary; breaks managed cloud compatibility).
  - `REPLICATION`: **Removed.** (Unnecessary; no logical/physical streaming replication used by app).
  - `CREATEDB`: **Removed.** (Unnecessary; database is provisioned during bootstrap; application does not create databases per tenant).
  - `CREATEROLE`: **Removed.** (Unnecessary; all roles are fixed and created at cluster bootstrap).

#### 3. Migration Role (`waste_migration_user`)
- **Role Definition:** `WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`.
- **Privilege Scope:** Schema evolution and DDL migrations (`src/db/migrate.ts`).
- **Grants & Ownership:**
  - Owner of schema `public` (`ALTER SCHEMA public OWNER TO waste_migration_user`).
  - Owner of all tables, views, functions, triggers, and sequences in `public`.
  - Authorized to execute `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
  - Authorized to create and drop RLS policies.
  - Authorized to grant DML privileges on created tables to `waste_app_user`.
  - Authorized to acquire application advisory lock (`SELECT pg_advisory_lock(987654321)`).

#### 4. Runtime Application Role (`waste_app_user`)
- **Role Definition:** `WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`.
- **Privilege Scope:** Routine API connection pool (`src/index.ts`).
- **Grants:**
  - `USAGE` on schema `public`.
  - Explicit DML permissions (`SELECT, INSERT, UPDATE, DELETE`) on tenant operational tables.
  - Read-only `SELECT` permissions on reference tables (`tenants`, `user_roles`) and reporting views.
  - `USAGE, SELECT` on auto-increment sequences.
- **Restrictions:**
  - Zero DDL privileges (cannot create, alter, or drop tables/columns).
  - Zero role management privileges.
  - Strictly filtered by PostgreSQL RLS on all tenant tables via `current_setting('app.current_tenant_id', true)`.

---

## 5. Provider-Specific Limitations and Unknowns

If municipal IT subsequently directs that staging or production must run on managed cloud PostgreSQL, the following provider-specific characteristics must be verified:

| Provider | Master Role | Extension Handling | Connection Pooling & SSL | Specific Unknowns to Confirm |
| :--- | :--- | :--- | :--- | :--- |
| **AWS RDS / Aurora PostgreSQL** | `postgres` (member of `rds_superuser`) | `uuid-ossp` and `pgcrypto` supported without elevated rights. | Requires AWS RDS CA bundle (`rds-ca-bundle.pem`) for SSL verification. Max connections capped by instance class RAM. | Whether VPC peering or AWS Client VPN will be provided to access staging RDS privately. |
| **Google Cloud SQL** | `postgres` (member of `cloudsqlsuperuser`) | Trusted extensions allowed via `cloudsql.enable_pgcrypto` flags if applicable. | Cloud SQL Auth Proxy recommended for secure local and container tunneling. | Whether Cloud SQL Auth Proxy sidecar will be deployed alongside Node.js container. |
| **Azure Database for PostgreSQL (Flexible Server)** | Custom admin name (e.g. `azureuser`) | Extensions must be enabled in `azure.extensions` parameter group first. | Requires TLS 1.2+ and DigiCert Global Root CA. | Parameter group whitelist for `pgcrypto` and `uuid-ossp` approval. |

---

## 6. Remediation Plan

The remediation plan eliminates the superuser dependency while maintaining 100% backward compatibility with local testing and forward compatibility with both Option A and Option B.

### 6.1 Proposed Code Modifications (To be executed in a future phase upon approval)

1. **`src/db/bootstrap.sql`:**
   - Modify line 47 from:
     ```sql
     EXECUTE format(
         'CREATE ROLE waste_dba_admin WITH LOGIN SUPERUSER CREATEDB CREATEROLE REPLICATION PASSWORD %L',
         v_dba_pwd
     );
     ```
     To:
     ```sql
     EXECUTE format(
         'CREATE ROLE waste_dba_admin WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
         v_dba_pwd
     );
     ```
   - Update verification block at lines 104–114 to assert `rolsuper = false`, `rolcreaterole = false`, `rolcreatedb = false` across all three roles.
2. **`tests/bootstrap-remediation.test.ts`:**
   - Update lines 122–132 to assert that `waste_dba_admin` has `rolsuper === false`, `rolcreaterole === false`, and `rolcreatedb === false`.
3. **`docs/phase-9-staging-preparation-plan.md`:**
   - Update Section 2 and Section 5.1 role descriptions to reflect the least-privilege, cloud-portable tripartite model.

### 6.2 Execution Sequence for Staging Deployment

```
Step 1: Code Remediation (Update bootstrap.sql & bootstrap-remediation.test.ts)
                          │
                          ▼
Step 2: Regression Verification (npm run build:all, bootstrap tests, npm test)
                          │
                          ▼
Step 3: Staging Host Provisioning (Dedicated Ubuntu 24.04 VM with Docker Compose)
                          │
                          ▼
Step 4: Environment Configuration (Generate .env.staging with 0600 permissions)
                          │
                          ▼
Step 5: Automated Bootstrap Execution (npm run db:bootstrap connecting as cluster admin)
                          │
                          ▼
Step 6: Schema Migrations (npm run db:migrate connecting as waste_migration_user)
                          │
                          ▼
Step 7: Synthetic Demo Seeding (npm run db:seed connecting as waste_migration_user)
                          │
                          ▼
Step 8: Application Launch & Readiness Probe (GET /health and GET /ready)
```

### 6.3 Compatibility, Rollback, and Recovery Risks
- **Backward Compatibility:** Zero risk. Neither the runtime application nor migrations consume `waste_dba_admin` privileges. All 231 tests will continue passing.
- **Rollback Strategy:**
  - If bootstrap fails during staging deployment, the transaction rolls back cleanly via `client.query('ROLLBACK')`.
  - If a subsequent migration fails, the forward-only migration lock (`schema_migrations`) ensures the failure is contained, and correcting migrations can be applied without database destruction.
  - Staging host volume snapshots (`pg_staging_data`) can be reverted instantaneously.

---

## 7. Decisions Requiring Authorized Human Approval

Before proceeding to Phase 9L (Remediation Implementation) or Phase 10 (Staging Infrastructure Provisioning), the project owner and municipal IT authority must formally approve the following decisions:

1. **Deployment Architecture Approval:**
   - Formally confirm **Option A (Dedicated VM with Docker Compose)** as the approved staging pilot topology, or designate an alternative provider.
2. **Least-Privilege Privilege Model Approval:**
   - Approve stripping `SUPERUSER`, `CREATEDB`, `CREATEROLE`, and `REPLICATION` from `waste_dba_admin` in `src/db/bootstrap.sql`.
3. **Domain & Network Ingress Details:**
   - Provide the exact staging FQDN (e.g. `staging.waste.municipality.gov.in`) and the municipal VPN / IP range permitted through the firewall.
4. **Policy Invariants Confirmation:**
   - Reaffirm that `accountingPolicyConfirmed` and `doorstepCashEnabled` remain `false` for the staging pilot.

---

## 8. Explicit Safety Confirmation

During this phase:
- **Zero code changes were committed:** All application source code, SQL files, migrations, configuration defaults, and environment files remain untouched.
- **Zero infrastructure was deployed:** No cloud resources, virtual machines, or managed services were provisioned.
- **Zero external connections were made:** No production or external databases were queried or touched.
- **Zero secrets were revealed:** All credential representations in this plan use safe synthetic placeholders.
- **Policy flags remained strictly intact:** `accountingPolicyConfirmed = false` and `doorstepCashEnabled = false`.
