# Phase 9K.10 — Recovery Closeout and Readiness Register Reconciliation Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.10
**Document Type:** Recovery Closeout & Governance Reconciliation Report
**Execution Environment:** Windows 11 x64 (Disposable Port 5433 Cluster)
**Historical Reports Consolidated:**
- [`docs/phase-9k9g-recovery-drill-report.md`](file:///d:/project/docs/phase-9k9g-recovery-drill-report.md) — Operational Recovery Drill Execution Report
- [`docs/phase-9k9h-independent-recovery-audit.md`](file:///d:/project/docs/phase-9k9h-independent-recovery-audit.md) — Independent Recovery Drill Evidence Audit Report
- [`docs/phase-9k9i-recovery-assertion-gap-closure.md`](file:///d:/project/docs/phase-9k9i-recovery-assertion-gap-closure.md) — Recovery Drill Assertion Gap Closure Report
- [`docs/phase-9k8-governance-and-recovery-readiness-plan.md`](file:///d:/project/docs/phase-9k8-governance-and-recovery-readiness-plan.md) — Staging Governance and Readiness Register

**Recovery Status:** **GAP-05 OPERATIONALLY VERIFIED (LOCAL STANDALONE ENVIRONMENT)**
**Staging & Production Status:** **NOT APPROVED (BLOCKED BY MUNICIPAL DECISIONS D1–D8 AND GAPS 01–04, 06–08)**

---

## 1. Executive Summary & Scope Definition

This report closes out the recovery verification sequence executed across Phases 9K.9G, 9K.9H, and 9K.9I for the Smart Municipal Waste Management Platform. It reconciles the operational evidence, independent audit findings, and targeted gap-closure results into a unified, traceable record.

### 1.1 Recovery Scope and Boundaries
- **In-Scope (Verified):**
  - Execution of repository backup and restore shell scripts (`scripts/db-backup.sh` and `scripts/db-restore.sh`) against authentic PostgreSQL client utilities (`pg_dump` 18.6, `pg_restore` 18.6, `psql` 18.6).
  - Clean initialization, schema migration (migrations 001–009), and synthetic data seeding on an isolated disposable PostgreSQL 18.4 server instance.
  - Custom-format (`-Fc`) compressed backup generation, cryptographic SHA-256 digest creation, and pre-restore checksum validation.
  - Clean database restoration into a freshly created target database (`waste_restore_verify`).
  - Comprehensive post-restore verification of schema objects, least-privilege roles, forced Row-Level Security (RLS), runtime tenant isolation, per-entry double-entry ledger balance, and bidirectional primary-key data parity.
- **Explicit Non-Scope (Not Tested / Unverified):**
  - **Managed DBaaS & Cloud Backups:** Automated cloud snapshots, IAM-delegated backups (e.g. AWS RDS, Azure Database for PostgreSQL, GCP Cloud SQL) were not tested.
  - **Continuous Archiving & PITR:** Write-Ahead Logging (WAL) archiving, point-in-time recovery to arbitrary timestamps, and standby replication were not configured or tested.
  - **Backup Retention & Offsite Lifecycle:** Grandfather-Father-Son (GFS) retention, WORM immutability, cloud bucket replication, and automated pruning were not tested.
  - **Disaster Recovery (DR) SLAs:** Formal Recovery Point Objective (RPO) and Recovery Time Objective (RTO) under high-volume production load or cross-region failover were not evaluated.

---

## 2. Environment Topology and Execution Artifacts

All recovery drill operations were conducted strictly within a disposable, local test harness to guarantee zero interference with active development environments or production assets.

### 2.1 Cluster Topology

| Component | Filesystem / Network Endpoint | Version / Specification | Operational Status |
| :--- | :--- | :--- | :---: |
| **Disposable Data Directory** | `C:\tools\pgsql-drill-cluster` | PostgreSQL 18.4 Server cluster | Cleanly shut down (`UNBOUND`) |
| **Cluster Binding** | `127.0.0.1:5433` | Local TCP socket | Port 5433 verified free |
| **Client Utilities** | `C:\tools\pgsql-18\pgsql\bin\` | PostgreSQL 18.6 (`pg_dump`, `pg_restore`, `psql`) | Session-scoped PATH only |
| **Server Engine** | `@embedded-postgres/windows-x64` | PostgreSQL 18.4 (MSVC 64-bit) | Executed as temporary daemon |
| **Backup Artifact Storage** | `C:\tools\drill-backups\` | Local directory outside repo | Preserved for independent review |
| **Development Cluster (Untouched)** | `D:\project\.tmp_dev_pg_5432` | Port 5432 / `waste_management_dev` | Offline; forensically untouched |

### 2.2 Backup and Restore Artifact Registry

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ RECOVERY ARTIFACT RECORD                                                        │
├──────────────────────┬──────────────────────────────────────────────────────────┤
│ Source Database      │ waste_drill_source (on 127.0.0.1:5433)                   │
│ Restoration Target   │ waste_restore_verify (on 127.0.0.1:5433)                 │
│ Backup Script        │ scripts/db-backup.sh (Exit code: 0)                      │
│ Restore Script       │ scripts/db-restore.sh (Exit code: 0)                     │
│ Primary Artifact     │ C:\tools\drill-backups\waste_drill_source_20261020_...   │
│                      │ ...103957Z.pgdump                                        │
│ File Size            │ 169,205 bytes                                            │
│ Checksum Artifact    │ C:\tools\drill-backups\waste_drill_source_20261020_...   │
│                      │ ...103957Z.pgdump.sha256                                 │
│ SHA-256 Digest       │ 289320a9341e850e519c8ec28f636792e1a777a44167c4a825fbd244 │
│                      │ 58b0a4a5                                                 │
│ Pre-Restore Integrity│ Verified via `sha256sum -c` (Preflight Check Passed)     │
│ Archive TOC Entries  │ 368 valid TOC archive items verified via pg_restore --list│
└──────────────────────┴──────────────────────────────────────────────────────────┘
```

---

## 3. Consolidated Technical Verification Results

The table below reconciles the nine primary post-restore assertions established in Phase 9K.9G and the independent evidence reviewed in Phase 9K.9H:

| ID | Verification Category | Specification & Objective | Observed Database Outcome | Status |
| :---: | :--- | :--- | :--- | :---: |
| **V1** | **Migration Completeness** | Confirm `schema_migrations` contains all 9 repo migrations in chronological order. | Exactly 9 migrations present (`001_initial_schema.sql` through `009_direct_driver_payments.sql`). | **PASS** |
| **V2** | **Schema Integrity** | Confirm all 25 public base tables, views, constraints, sequences, and triggers are restored. | 25 public base tables confirmed present; 0 missing tables; trigger `fn_prevent_posted_journal_mutation` active. | **PASS** |
| **V3** | **Least-Privilege Roles** | Confirm application database roles exist with strict unprivileged attributes. | `waste_dba_admin`, `waste_migration_user`, `waste_app_user` confirmed with `rolsuper = false` and `rolbypassrls = false`. | **PASS** |
| **V4** | **Row-Level Security** | Confirm RLS is enabled and forced on all tenant-isolated domain tables. | 8 tenant domain tables confirmed with `rowsecurity = true`; 29 tenant isolation policies verified active. | **PASS** |
| **V5** | **Runtime Tenant Isolation** | Query restored tables as unprivileged `waste_app_user` under varying tenant contexts. | No tenant context $\to$ 0 rows; Tenant 1 context $\to$ 1 row; Tenant 1 querying Tenant 2 $\to$ 0 rows. | **PASS** |
| **V6** | **General Ledger Integrity** | Confirm mathematical balance equation ($\sum \text{Debits} = \sum \text{Credits}$) in restored database. | Net imbalance is strictly `0` paise across all tenants; debit and credit totals balance exactly. | **PASS** |
| **V7** | **Data Parity (Row Counts)** | Compare exact entity counts between source and restored targets. | 1:1 row count parity across all 11 domain tables (`bills: 2`, `coa: 4`, `je: 2`, `jel: 4`, etc.). | **PASS** |
| **V8** | **Cryptographic Integrity** | Confirm physical archive matches SHA-256 signature prior to restoration. | Computed SHA-256 digest matches `.sha256` manifest identically; verified before DB connection. | **PASS** |
| **V9** | **Dev Cluster Isolation** | Confirm active development database (`D:\project\.tmp_dev_pg_5432`) was untouched. | Port 5432 remained offline; filesystem audit proves zero files modified on 2026-10-20. | **PASS** |

### Technical Nuance: FORCE ROW LEVEL SECURITY and Backup Execution
- **Observation:** Running `pg_dump` under `waste_dba_admin` (which holds `NOBYPASSRLS`) failed with `ERROR: query would be affected by row-level security policy for table "assessment_rates"`.
- **Root Cause:** PostgreSQL intentionally enforces RLS on `COPY ... TO stdout` unless the executing role possesses the `BYPASSRLS` attribute or is a superuser. Without this, backups would silently omit records outside the session tenant context.
- **Resolution:** In adherence to security best practices, `waste_dba_admin` and `waste_app_user` were NOT granted `BYPASSRLS`. Instead, the cluster administrative role (`postgres`) was passed via `--user postgres` to `scripts/db-backup.sh`. This ensures full database dumps without relaxing application role boundaries.

---

## 4. Audit Gap Closure Evidence (Phase 9K.9H Audit $\to$ Phase 9K.9I Closure)

The independent audit in Phase 9K.9H yielded an overall verdict of **ACCEPT WITH GAPS** due to three narrow assertion limitations. Phase 9K.9I executed targeted verifications on the preserved drill cluster to definitively close these gaps.

```mermaid
flowchart TD
    subgraph Phase 9K.9H Audit Findings
        G1[Gap F-03c: Omission of Cross-Tenant Mutation Tests in A5]
        G2[Gap F-05: Ledger Assertion Grouped by Tenant, Not Entry]
        G3[Gap F-06: Parity Checked Counts, Not Primary Key Sets]
    end

    subgraph Phase 9K.9I Verification Actions
        V1[Execute Cross-Tenant INSERT, UPDATE & REASSIGN under waste_app_user]
        V2[Execute GROUP BY journal_entry_id Balance Query]
        V3[Execute Bidirectional EXCEPT Set Difference on UUIDs]
    end

    subgraph Phase 9K.10 Reconciled Verdict
        C1[F-03c CLOSED: SQLSTATE 42501 Enforced & 0 Rows Modified]
        C2[F-05 CLOSED: 0 Unbalanced Entries at Primary Key Level]
        C3[F-06 CLOSED: 0 Missing & 0 Extra Keys Across 11 Tables]
    end

    G1 --> V1 --> C1
    G2 --> V2 --> C2
    G3 --> V3 --> C3
```

### 4.1 Gap F-03c: Cross-Tenant Mutation Rejection (Runtime Role)
- **Audit Finding:** Phase 9K.9G assertion A5 only executed `SELECT` queries. Cross-tenant mutation attacks under unprivileged runtime role `waste_app_user` were not explicitly demonstrated post-restore.
- **Verification Method:** Executed against `waste_restore_verify` under unprivileged role `waste_app_user` with `app.current_tenant_id` set to Tenant 1 (`11111111-1111-1111-1111-111111111111`).
- **Executed Evidence:**
  1. *Cross-Tenant INSERT:* Attempted to insert a bill with `tenant_id = '2222...'` (Tenant 2).
     $\to$ **Database Outcome:** Rejected with SQLSTATE `42501` (`new row violates row-level security policy for table "bills"`).
  2. *Cross-Tenant UPDATE:* Attempted to update notes on Tenant 2's bill (`WHERE id = '<tenant_2_bill_id>'`).
     $\to$ **Database Outcome:** Blocked by RLS `USING` filter (`ROWS_UPDATED = 0`). Target row was completely invisible.
  3. *Cross-Tenant Reassignment:* Attempted to reassign Tenant 1's bill to Tenant 2 (`SET tenant_id = '2222...'`).
     $\to$ **Database Outcome:** Rejected with SQLSTATE `42501` (`new row violates row-level security policy for table "bills"`).
- **Post-Test Inspection:** Administrative verification confirmed zero malicious bills were committed and Tenant 2 notes remained `NULL`.
- **Gap Status:** **CLOSED**.

### 4.2 Gap F-05: Per-Journal-Entry Ledger Balance Verification
- **Audit Finding:** Phase 9K.9G grouped ledger lines by `tenant_id`. While mathematically valid for the 1-entry-per-tenant synthetic fixture, grouping by tenant could theoretically mask offsetting imbalances between multiple entries in production.
- **Verification Method:** Formulated and executed an individual, entry-by-entry balance query grouping strictly by `journal_entry_id` across all `POSTED` entries in both `waste_drill_source` and `waste_restore_verify`:
  ```sql
  SELECT je.id AS journal_entry_id, je.tenant_id, je.entry_number,
         SUM(CASE WHEN jel.entry_type = 'DEBIT' THEN jel.amount_minor_units ELSE -jel.amount_minor_units END) AS entry_imbalance
  FROM journal_entries je
  LEFT JOIN journal_entry_lines jel ON jel.journal_entry_id = je.id
  WHERE je.status = 'POSTED'
  GROUP BY je.id, je.tenant_id, je.entry_number;
  ```
- **Executed Evidence:**
  - `JE-N-2026-001` (Tenant 1): Debits = 50,000, Credits = 50,000 $\to$ `entry_imbalance = 0`.
  - `JE-S-2026-001` (Tenant 2): Debits = 80,000, Credits = 80,000 $\to$ `entry_imbalance = 0`.
  - Total unbalanced entries (`entry_imbalance != 0`): strictly `0`.
- **Gap Status:** **CLOSED**.

### 4.3 Gap F-06: Bidirectional Primary-Key Set Comparison
- **Audit Finding:** Phase 9K.9G verified identical row counts (1:1), but did not prove that primary-key UUID sets were identical between source and restored databases.
- **Verification Method:** Executed bidirectional set-difference (`EXCEPT`) queries comparing primary-key UUIDs between `waste_drill_source` and `waste_restore_verify` across all 11 domain tables:
  $$\text{Missing in Target} = \text{Source Keys} \setminus \text{Restored Keys}$$
  $$\text{Extra in Target} = \text{Restored Keys} \setminus \text{Source Keys}$$
- **Executed Evidence:**

| Table Name | Primary Key Column | Source Count | Target Count | Missing in Target | Extra in Target | Parity Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `tenants` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |
| `municipalities` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |
| `wards` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |
| `localities` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |
| `users` | `id (UUID)` | 4 | 4 | 0 | 0 | **PASS** |
| `user_tenant_memberships` | `id (UUID)` | 4 | 4 | 0 | 0 | **PASS** |
| `properties` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |
| `chart_of_accounts` | `id (UUID)` | 4 | 4 | 0 | 0 | **PASS** |
| `journal_entries` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |
| `journal_entry_lines` | `id (UUID)` | 4 | 4 | 0 | 0 | **PASS** |
| `bills` | `id (UUID)` | 2 | 2 | 0 | 0 | **PASS** |

- **Gap Status:** **CLOSED (100% bidirectional primary-key equivalence).**

---

## 5. Cleanup Results and Development Environment Isolation Evidence

### 5.1 Teardown Execution
1. Following Phase 9K.9I gap closure, the disposable cluster was shut down via:
   `pg_ctl stop -D "C:\tools\pgsql-drill-cluster" -m fast` (Exit code: 0).
2. Network audit confirms TCP port `5433` is completely released and inactive (`UNBOUND`).
3. TCP port `5432` remains inactive and offline.
4. Backup artifact `waste_drill_source_20261020_103957Z.pgdump` (169,205 bytes) and its corresponding `.sha256` manifest in `C:\tools\drill-backups\` are preserved intact for future audit reference.

### 5.2 Forensic Proof of Development Cluster Non-Interference
To prove that `waste_management_dev` on port 5432 was never contacted or altered, directory timestamps on `D:\project\.tmp_dev_pg_5432` were forensically evaluated:
- `PG_VERSION`: `2026-10-19 12:31:51`
- `postgresql.conf`: `2026-10-19 12:31:51`
- `postmaster.pid`: `2026-10-19 12:31:59`
- `global/`: `2026-10-19 13:50:00`
- `base/`: `2026-10-19 12:31:59`
- `pg_wal/`: `2026-10-19 12:39:26`

*Conclusion:* Zero files in the development cluster data directory were created, opened, or modified on 2026-10-20. All drill activities were completely confined to `C:\tools\` on port 5433.

---

## 6. Remaining Limitations & Operating Boundaries

While GAP-05 is operationally verified for the local standalone environment, the following boundaries and limitations must be explicitly recognized:

1. **Synthetic Fixture Scale:**
   The verified dataset consisted of 2 tenants, 4 users, 2 bills, and 2 journal entries. While structurally complete across all 9 schema migrations and 25 tables, this fixture does not simulate terabyte-scale data volumes, large binary objects, or high-concurrency backup contention.
2. **Local Disposable Cluster vs. Staging/Production Host:**
   The drill was executed on a local single-node Windows 11 host with direct disk access. It did not test remote network latencies, SSH-tunneled backups, Kubernetes CronJobs, or Linux container mount permissions.
3. **Continuous WAL Archiving & Point-in-Time Recovery (PITR):**
   The backup mechanism tested is a point-in-time snapshot dump (`pg_dump -Fc`). Continuous WAL archiving (via `archive_command` or tools like `pgBackRest` / `WAL-G`) was not tested. Replaying transactions up to a specific minute before an incident requires staging architecture selection (Decision D1).
4. **Offsite Storage & Lifecycle Policies:**
   Automated replication of backup archives to immutable, air-gapped cloud storage (e.g. AWS S3 with Object Lock or Azure Blob with immutable storage) has not been implemented or tested.

---

## 7. Readiness Register Reconciliation & Preserved Decisions

### 7.1 Readiness Register Status Reconciliation
In [`docs/phase-9k8-governance-and-recovery-readiness-plan.md`](file:///d:/project/docs/phase-9k8-governance-and-recovery-readiness-plan.md), the status of **Backup / Restore Scripts (GAP-05)** is reconciled from `PARTIAL / NOT VERIFIED` to:
$$\text{\textbf{VERIFIED (Local Standalone Environment)}}$$
- **Reference Evidence:** Documented across `docs/phase-9k9g-recovery-drill-report.md`, `docs/phase-9k9h-independent-recovery-audit.md`, `docs/phase-9k9i-recovery-assertion-gap-closure.md`, and this closeout report.
- **Scope Restriction:** Strictly certifies that local backup and restore scripts function correctly against authentic PostgreSQL binaries, enforce cryptographic integrity, restore all schema objects and migrations, enforce tenant isolation and RLS, balance posted ledger entries, and achieve 100% primary-key parity.

### 7.2 Preserved Unresolved Decisions & Mandatory Safety Restrictions
In strict adherence to governance constraints, technical verification of backup scripts **DOES NOT** waive or resolve human municipal decisions or unrelated technical gaps:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ PRESERVED UNRESOLVED DECISIONS AND RESTRICTIONS REGISTER                        │
├────────────────────┬─────────────────────────────┬──────────────────────────────┤
│ Item Identifier    │ Category                    │ Preserved Status & Invariant │
├────────────────────┼─────────────────────────────┼──────────────────────────────┤
│ Decision D1        │ Staging Hosting Target      │ UNRESOLVED (VM vs Container) │
│ Decision D2 / GAP-02│ Direct Driver Payment Legal │ UNRESOLVED (Counsel Review)  │
│ Decision D3 / GAP-01│ Accounting Policy Sign-Off  │ UNCONFIRMED (accountingPolicy│
│                    │                             │ Confirmed = false)           │
│ Decision D4        │ Doorstep Cash Policy        │ DISABLED (doorstepCashEnabled│
│                    │                             │ = false)                     │
│ Decisions D5–D8    │ TLS, SMS, Backups, Secrets  │ UNRESOLVED (Pending D1)      │
│ GAP-03             │ Payment Gateway Adapter     │ MOCK_GATEWAY (Preserved)     │
│ GAP-04             │ Multi-Instance Rate Limit   │ OPEN (Requires Redis Store)  │
│ GAP-06             │ SMS / OTP Gateway           │ OPEN (No DLT / Provider)     │
│ GAP-07             │ Staging Host & Ingress      │ OPEN (No Host Provisioned)   │
│ GAP-08             │ Secret Management Lifecycle │ OPEN (No Vault / KMS Setup)  │
└────────────────────┴─────────────────────────────┴──────────────────────────────┘
```

---

## 8. Final Closeout Verdict

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ RECOVERY CLOSEOUT VERDICT                                                       │
├─────────────────────────────────────────────────────────────────────────────────┤
│ Operational Recovery Drill (9K.9G):      PASS (All 9 Core Assertions Passed)    │
│ Independent Evidence Audit (9K.9H):      ACCEPT WITH GAPS (3 Granular Gaps Found)│
│ Assertion Gap Closure (9K.9I):           CLOSED (All 3 Gaps Successfully Tested)│
│ Post-Drill Environment Cleanup:          VERIFIED (Cluster Stopped, Port Free)  │
│ Dev Cluster Isolation:                   VERIFIED (Zero Impact on Port 5432)    │
│ GAP-05 Final Status:                     OPERATIONALLY VERIFIED (LOCAL)         │
│ Overall Staging Readiness Gate 1:        PASS                                   │
│ Overall Staging / Production Approval:   BLOCKED (Awaiting Decisions D1–D8)     │
└─────────────────────────────────────────────────────────────────────────────────┘
```

**Conclusion:**
The local database backup and restore recovery procedures for the Smart Municipal Waste Management Platform are verified, audited, and closed. **GAP-05 is formally OPERATIONALLY VERIFIED for the local standalone environment.** Staging deployment remains blocked pending municipal stakeholder authorization of Decisions D1 through D8.
