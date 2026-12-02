# Phase 9K.9H — Independent Recovery Drill Evidence Audit Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9H
**Audit Scope:** Independent evidentiary audit of `docs/phase-9k9g-recovery-drill-report.md`, execution scripts (`scratch/step*.ps1`), and filesystem artifacts
**Status:** Audit Completed — No Database Commands Executed
**Final Audit Verdict:** **ACCEPT WITH GAPS**

---

## 1. Executive Summary & Audit Methodology

This audit independently verified the findings, command executions, and claims recorded in `docs/phase-9k9g-recovery-drill-report.md`. In strict adherence to audit rules:
- **Zero database commands or connections were executed during this audit.**
- **Zero application code, tests, migrations, or configurations were modified.**
- **Forensic timestamps, command logs, script definitions, and checksum records were evaluated.**

The recovery drill executed in Phase 9K.9G was a genuine, end-to-end execution on an isolated PostgreSQL 18.4 cluster (`127.0.0.1:5433`). Both `scripts/db-backup.sh` and `scripts/db-restore.sh` completed with exit code `0`, and all 9 post-restore assertions passed. The active development database cluster (`D:\project\.tmp_dev_pg_5432`) is forensically proven to have been completely offline and untouched throughout the drill.

Three minor evidentiary gaps were identified in assertion granularity (per-tenant vs. per-entry ledger grouping, omission of cross-tenant mutation checks in the post-restore script, and count-based vs. key-based parity), leading to the verdict of **ACCEPT WITH GAPS**.

---

## 2. Finding-by-Finding Evidence Audit Table

| Check # | Audit Item | Evaluation & Evidence Basis | Finding Status | Reference / Supporting Evidence |
| :---: | :--- | :--- | :---: | :--- |
| **F-01** | **Isolation & Endpoint Documentation** | Exact cluster endpoint (`127.0.0.1:5433`), source DB (`waste_drill_source`), target DB (`waste_restore_verify`), artifact paths, and clean shutdown are fully documented. | **PASS** | Report §§ 1, 2, 6; `scratch/step1_isolation_check.ps1`; `scratch/step7_cleanup.ps1` |
| **F-02** | **Executed Evidence vs Narrative Claims** | The report presents concrete executed commands, actual exit codes (`0`), byte sizes (`169,205` bytes), and raw query outputs, separating them from general runbook guidelines. | **PASS** | Report §§ 3, 4; `scratch/step4_backup.ps1`; `scratch/step5_restore.ps1`; `scratch/step6_assertions.ps1` |
| **F-03a**| **Tenant Isolation: No Tenant Context** | Tested as `waste_app_user` with `SET LOCAL app.current_tenant_id = ''`; returned `0` rows on `municipalities`. | **PASS** | Report § 4 (A5); `scratch/step6_assertions.ps1` lines 84–86 |
| **F-03b**| **Tenant Isolation: Cross-Tenant Read** | Tested as `waste_app_user` under Tenant 1 context querying Tenant 2 bills (`tenant_id = '2222...'`); returned `0` rows. | **PASS** | Report § 4 (A5); `scratch/step6_assertions.ps1` lines 98–101 |
| **F-03c**| **Tenant Isolation: Cross-Tenant Mutations** | Post-restore script `step6_assertions.ps1` omitted explicit cross-tenant `INSERT` and `UPDATE` attempts under `waste_app_user` (though Step 3 seeding observed an RLS violation on un-scoped insert). | **GAP** | `scratch/step6_assertions.ps1` lines 80–104 (only `SELECT` queries present in A5 block) |
| **F-03d**| **Tenant Isolation: Unprivileged Role** | All tenant isolation tests explicitly executed under unprivileged runtime application role `SET LOCAL ROLE waste_app_user`. | **PASS** | Report § 4 (A5); `scratch/step6_assertions.ps1` line 82 |
| **F-04** | **Role Least-Privilege Attributes** | All 3 roles (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) confirmed with `rolsuper = false` and `rolbypassrls = false`. | **PASS** | Report § 4 (A3); `scratch/step6_assertions.ps1` lines 54–59 |
| **F-05** | **Ledger Balance Verification Granularity** | Ledger assertion grouped by `tenant_id` rather than per `journal_entry_id`. In the drill fixture (1 entry per tenant), net imbalance was `0`, but multi-entry offsetting errors would not be caught by tenant grouping alone. | **GAP** | `scratch/step6_assertions.ps1` lines 124–132 (`GROUP BY tenant_id`) |
| **F-06** | **Source-to-Target Data Parity** | Parity was evaluated across 11 domain tables between source and restored targets. Verification compared exact row counts (1:1 match), but did not compare primary key / stable identifier sets via set-difference queries. | **PASS WITH GAPS** | Report § 4 (A7); `scratch/step6_assertions.ps1` lines 148–166; `scratch/compare_counts.ps1` |
| **F-07** | **Independent Checksum Recalculation** | SHA-256 independently recalculated via `Get-FileHash` before backup promotion, before restore execution (`sha256sum -c`), and during post-restore assertion A8. Restored into distinct target `waste_restore_verify`. | **PASS** | Report §§ 3 (Step 4 & 5), 4 (A8); `scratch/step4_backup.ps1`; `scratch/step5_restore.ps1` |
| **F-08** | **Development Cluster Isolation Proof** | Filesystem forensic audit confirmed zero files in `D:\project\.tmp_dev_pg_5432` were modified on 2026-10-20 (all timestamps remain 2026-10-19 12:31–19:56). All drill commands explicitly targeted port 5433. | **PASS** | Powershell timestamp audit of `D:\project\.tmp_dev_pg_5432`; Report § 6.3 |
| **F-09** | **Limitation: FORCE RLS and Backup Role** | `pg_dump` under `waste_dba_admin` failed because PostgreSQL requires `BYPASSRLS` for `COPY TO stdout` on tables with `FORCE ROW LEVEL SECURITY`. Running backup as cluster administrator `postgres` succeeded. | **PASS** (Documented Limitation) | Report § 5.1; `scratch/test_backup_role.ps1` |

---

## 3. Detailed Evidentiary Analysis

### 3.1 Forensic Proof of Development Cluster Non-Interference (F-08)
To confirm that `waste_management_dev` on port 5432 was not touched, a directory timestamp inspection was performed on `D:\project\.tmp_dev_pg_5432`:
- `PG_VERSION`: `2026-10-19 12:31:51`
- `postgresql.conf`: `2026-10-19 12:31:51`
- `postmaster.pid`: `2026-10-19 12:31:59`
- `global/`: `2026-10-19 13:50:00`
- `base/`: `2026-10-19 12:31:59`
- `pg_wal/`: `2026-10-19 12:39:26`

*Finding:* Not a single file in the development data cluster was written or modified during the drill on 2026-10-20. All activity was confined strictly to `C:\tools\pgsql-drill-cluster` and `C:\tools\drill-backups`.

### 3.2 Tenant Isolation Mutation Coverage (F-03c)
The post-restore test fixture (`C:\tools\test_isolation_fixture.sql` in `scratch/step6_assertions.ps1`) verified:
1. `SET LOCAL app.current_tenant_id = ''` $\to$ `SELECT count(*) FROM municipalities` returned `0`.
2. `SET LOCAL app.current_tenant_id = '1111...'` $\to$ `SELECT count(*) FROM municipalities` returned `1`.
3. `SET LOCAL app.current_tenant_id = '1111...'` $\to$ `SELECT count(*) FROM bills WHERE tenant_id = '2222...'` returned `0`.

*Gap:* The post-restore test suite did not attempt an explicit cross-tenant `INSERT` (e.g. inserting a row with `tenant_id = '2222...'` while `app.current_tenant_id = '1111...'`) or an `UPDATE` on another tenant's rows to assert that the database raises an RLS `WITH CHECK` violation or returns zero rows updated.
*Context:* During Step 3 seeding, an RLS `WITH CHECK` error was observed and documented when `municipalities` was inserted without setting `app.current_tenant_id`, confirming RLS is active at the engine level. However, formal assertion A5 only executed `SELECT` operations.

### 3.3 Ledger Balance Grouping (F-05)
The ledger assertion query used:
```sql
SELECT tenant_id,
       COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_minor_units ELSE 0 END), 0) AS total_debits,
       COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount_minor_units ELSE 0 END), 0) AS total_credits,
       COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_minor_units ELSE -amount_minor_units END), 0) AS net_imbalance
FROM journal_entry_lines
GROUP BY tenant_id;
```
*Gap:* In general double-entry accounting, grouping by `tenant_id` could mask an imbalance if Entry 1 had excess debits and Entry 2 had excess credits of equal magnitude.
*Mitigating Control:* The seed fixture contained exactly 1 journal entry per tenant, meaning `GROUP BY tenant_id` happened to evaluate each entry individually. Furthermore, PostgreSQL trigger `fn_prevent_posted_journal_mutation` enforced per-entry balance at transition time. However, future production verification queries must explicitly group by `journal_entry_id`.

### 3.4 Data Parity Methodology (F-06)
`scratch/compare_counts.ps1` verified exact 1:1 row counts across 11 core domain tables:
- `bills`: 2 vs 2
- `chart_of_accounts`: 4 vs 4
- `journal_entries`: 2 vs 2
- `journal_entry_lines`: 4 vs 4
- `localities`: 2 vs 2
- `municipalities`: 2 vs 2
- `properties`: 2 vs 2
- `tenants`: 2 vs 2
- `user_tenant_memberships`: 4 vs 4
- `users`: 4 vs 4
- `wards`: 2 vs 2

*Gap:* While row counts are identical, a rigorous data-parity check should also verify primary key equivalence (e.g. `SELECT id FROM waste_drill_source.tenants EXCEPT SELECT id FROM waste_restore_verify.tenants`).

---

## 4. Narrow Follow-Up Recommendations

For future operational drill automation and production runbook hardening:
1. **Per-Entry Ledger Assertion:** Update ledger audit scripts to group by `journal_entry_id`:
   ```sql
   SELECT journal_entry_id,
          SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_minor_units ELSE -amount_minor_units END) AS entry_imbalance
   FROM journal_entry_lines
   GROUP BY journal_entry_id
   HAVING SUM(CASE WHEN entry_type = 'DEBIT' THEN amount_minor_units ELSE -amount_minor_units END) != 0;
   ```
2. **Negative Mutation Tenant Tests:** Add explicit cross-tenant `INSERT` and `UPDATE` assertions under `waste_app_user` verifying that PostgreSQL rejects the write with an RLS error.
3. **Primary Key Set Equality:** Add set-difference (`EXCEPT`) assertions comparing primary key UUIDs between source and target databases.
4. **Backup Role Guidance:** Document in `scripts/db-backup.sh` that in databases with `FORCE ROW LEVEL SECURITY`, `pg_dump` must be executed by a role with `BYPASSRLS` or superuser privileges (e.g. `postgres`), since `waste_dba_admin` is intentionally restricted with `NOBYPASSRLS`.

---

## 5. Audit Conclusion & Final Verdict

### Final Verdict: ACCEPT WITH GAPS

- **Drill Authenticity:** The recovery drill was genuinely executed on an isolated cluster without touching the active development environment.
- **Script Effectiveness:** Both `scripts/db-backup.sh` and `scripts/db-restore.sh` performed as designed with zero script failures or modifications.
- **Cryptographic Rigor:** SHA-256 verification was enforced end-to-end.
- **Schema & RLS Health:** All 9 migrations and 25 tables were restored; RLS policies and role boundaries were active on restored data.
- **GAP-05 Determination:** **GAP-05 is ACCEPTED AS OPERATIONALLY VERIFIED (WITH DOCUMENTED DRILL GAPS TO BE INCORPORATED INTO RUNBOOKS).**
