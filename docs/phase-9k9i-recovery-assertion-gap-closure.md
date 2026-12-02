# Phase 9K.9I — Recovery Drill Assertion Gap Closure Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9I
**Document Type:** Evidentiary Verification & Gap Closure Report
**Target Environment:** Isolated Disposable PostgreSQL Cluster (`127.0.0.1:5433`)
**Status:** All 3 Evidentiary Gaps Successfully Tested and Verified
**Final Verdict:** **CLOSED (GAP-05 FULLY CLOSED AND INDEPENDENTLY VALIDATED)**

---

## 1. Executive Summary & Safety Invariants

This phase executed targeted, read-only and transactional rollback verification against the preserved disposable drill cluster (`127.0.0.1:5433`) to definitively resolve the three evidentiary gaps identified in [docs/phase-9k9h-independent-recovery-audit.md](file:///D:/project/docs/phase-9k9h-independent-recovery-audit.md):

1. **Gap F-03c:** Demonstrated explicit rejection of cross-tenant `INSERT` and `UPDATE` mutations under runtime role `waste_app_user`.
2. **Gap F-05:** Formulated and executed an individual, entry-by-entry ledger mathematical balance assertion (`GROUP BY journal_entry_id`).
3. **Gap F-06:** Executed bidirectional primary-key set-difference comparisons (`EXCEPT` queries) across all 11 domain tables between source and restored databases.

### Safety Invariants Audit
```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ SAFETY INVARIANTS COMPLIANCE                                                    │
├─────────────────────────────────────────────────────────────────────────────────┤
│ [PASS] Active Dev DB (port 5432) touched?        NO (completely offline)        │
│ [PASS] Dev Data Dir (D:\project\.tmp_dev_pg_5432) NO (timestamps untouched)    │
│ [PASS] Disposable cluster stopped after drill?   YES (port 5433 UNBOUND)        │
│ [PASS] Backup & Checksum artifacts preserved?    YES (in C:\tools\drill-backups)│
│ [PASS] accountingPolicyConfirmed?                false (preserved)              │
│ [PASS] doorstepCashEnabled?                      false (preserved)              │
│ [PASS] PAYMENT_DEFAULT_PROVIDER?                 MOCK_GATEWAY (preserved)       │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Gap F-03c: Cross-Tenant Mutation Rejection (Runtime Role)

### 2.1 Test Methodology
Executed inside the restored database (`waste_restore_verify`) under the unprivileged runtime application role:
```sql
SET LOCAL ROLE waste_app_user;
SET LOCAL app.current_tenant_id = '11111111-1111-1111-1111-111111111111'; -- Tenant 1 (North)
```

Three explicit mutation attacks were attempted against `bills` (which has `FORCE ROW LEVEL SECURITY` and `tenant_isolation_bills` policy active):

| Attack Scenario | Attempted Action | Enforcement Mechanism | Actual SQLSTATE | Observed Database Outcome | Result |
| :--- | :--- | :--- | :---: | :--- | :---: |
| **1a. Cross-Tenant Insert** | Tenant 1 inserts a new bill with `tenant_id = '2222...'` (Tenant 2) | RLS `WITH CHECK` clause | `42501` | **REJECTED**: `new row violates row-level security policy for table "bills"`. Zero rows inserted. | **PASS** |
| **1b. Cross-Tenant Update** | Tenant 1 attempts `UPDATE bills SET notes = '...' WHERE id = '<tenant_2_bill_id>'` | RLS `USING` filter clause | `00000` (Success) | **BLOCKED (INVISIBLE)**: `ROWS_UPDATED = 0`. Target row is completely invisible to Tenant 1 under `USING`. | **PASS** |
| **1c. Cross-Tenant Reassignment** | Tenant 1 attempts `UPDATE bills SET tenant_id = '2222...' WHERE id = '<tenant_1_bill_id>'` | RLS `WITH CHECK` clause | `42501` | **REJECTED**: `new row violates row-level security policy for table "bills"`. Zero rows modified. | **PASS** |

### 2.2 Post-Mutation Fixture Verification
Inspecting the table as cluster administrator confirmed:
- `SELECT count(*) FROM bills WHERE id = '99999999-9999-9999-9999-000000000001'` $\to$ `0` (Malicious bill was never committed).
- `SELECT notes FROM bills WHERE id = '22222222-2222-2222-2222-000000000014'` $\to$ `NULL` (Tenant 2 bill notes remained completely unaltered).

**F-03c Verdict:** **CLOSED (Demonstrated at engine level under `waste_app_user`).**

---

## 3. Gap F-05: Per-Journal-Entry Ledger Balance Verification

### 3.1 Test Query Formulation
To prevent offsetting inter-entry imbalances from being masked by tenant-level aggregation, the balance assertion was rewritten to group strictly by the primary key `journal_entry_id`:

```sql
SELECT
    je.id AS journal_entry_id,
    je.tenant_id,
    je.entry_number,
    je.status,
    COALESCE(SUM(CASE WHEN jel.entry_type = 'DEBIT' THEN jel.amount_minor_units ELSE 0 END), 0) AS total_debits,
    COALESCE(SUM(CASE WHEN jel.entry_type = 'CREDIT' THEN jel.amount_minor_units ELSE 0 END), 0) AS total_credits,
    COALESCE(SUM(CASE WHEN jel.entry_type = 'DEBIT' THEN jel.amount_minor_units ELSE -jel.amount_minor_units END), 0) AS entry_imbalance
FROM journal_entries je
LEFT JOIN journal_entry_lines jel ON jel.journal_entry_id = je.id
WHERE je.status = 'POSTED'
GROUP BY je.id, je.tenant_id, je.entry_number, je.status
ORDER BY je.entry_number;
```

### 3.2 Executed Evidence

#### Restored Target Database (`waste_restore_verify`):
```text
           journal_entry_id           |              tenant_id               | entry_number  | status | total_debits | total_credits | entry_imbalance
--------------------------------------+--------------------------------------+---------------+--------+--------------+---------------+-----------------
 11111111-1111-1111-1111-000000000011 | 11111111-1111-1111-1111-111111111111 | JE-N-2026-001 | POSTED |        50000 |         50000 |               0
 22222222-2222-2222-2222-000000000011 | 22222222-2222-2222-2222-222222222222 | JE-S-2026-001 | POSTED |        80000 |         80000 |               0
(2 rows)

 unbalanced_entry_count
------------------------
                      0
(1 row)
```

#### Source Database (`waste_drill_source`):
```text
           journal_entry_id           |              tenant_id               | entry_number  | status | total_debits | total_credits | entry_imbalance
--------------------------------------+--------------------------------------+---------------+--------+--------------+---------------+-----------------
 11111111-1111-1111-1111-000000000011 | 11111111-1111-1111-1111-111111111111 | JE-N-2026-001 | POSTED |        50000 |         50000 |               0
 22222222-2222-2222-2222-000000000011 | 22222222-2222-2222-2222-222222222222 | JE-S-2026-001 | POSTED |        80000 |         80000 |               0
(2 rows)

 unbalanced_entry_count
------------------------
                      0
(1 row)
```

*Fixture Scope Note:* The synthetic test dataset contains 2 posted journal entries (1 per tenant). Both entries were proven individually balanced ($\text{Debits} = \text{Credits}$, $\text{entry\_imbalance} = 0$). Unbalanced entry count in both source and restored target is strictly `0`.

**F-05 Verdict:** **CLOSED (Verified at individual primary key level).**

---

## 4. Gap F-06: Bidirectional Primary-Key Set Comparison

### 4.1 Methodology
For all 11 domain tables, the actual primary key was confirmed as `id (UUID)` from schema definitions. The sorted sets of primary keys were extracted from both `waste_drill_source` and `waste_restore_verify` and evaluated bidirectionally:
- $\text{Missing in Restored} = \text{Source Keys} \setminus \text{Restored Keys}$
- $\text{Extra in Restored} = \text{Restored Keys} \setminus \text{Source Keys}$

### 4.2 Exact Comparison Results

| Table Name | Primary Key Column | Source Key Count | Restored Key Count | Missing in Restored | Extra in Restored | Parity Status |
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

*Result:* Zero missing primary keys and zero extra primary keys across all 11 core domain tables. Every single primary key in the source database was restored into the exact matching target entity without truncation or ID re-generation.

**F-06 Verdict:** **CLOSED (100% bidirectional primary-key equivalence).**

---

## 5. Teardown and Cluster State Verification

Upon completion of the gap closure checks:
1. `pg_ctl stop -D "C:\tools\pgsql-drill-cluster" -m fast` was executed.
2. Verified exit code `0`.
3. Verified TCP port `5433` is completely released (`UNBOUND`).
4. Verified TCP port `5432` remains inactive and offline.
5. All backup artifacts and checksum files in `C:\tools\drill-backups\` remain intact and unmodified.

---

## 6. Final Audit Verdict & GAP-05 Status

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ GAP CLOSURE SUMMARY MATRIX                                                      │
├────────┬─────────────────────────────┬──────────────┬───────────────────────────┤
│ Gap ID │ Description                 │ Audit Status │ Closing Evidence          │
├────────┼─────────────────────────────┼──────────────┼───────────────────────────┤
│ F-03c  │ Cross-tenant mutation tests │    CLOSED    │ SQLSTATE 42501 on insert; │
│        │                             │              │ 0 rows updated on update; │
│        │                             │              │ SQLSTATE 42501 on reassign│
├────────┼─────────────────────────────┼──────────────┼───────────────────────────┤
│ F-05   │ Per-entry ledger balance    │    CLOSED    │ GROUP BY journal_entry_id │
│        │                             │              │ 0 unbalanced entries      │
├────────┼─────────────────────────────┼──────────────┼───────────────────────────┤
│ F-06   │ Primary-key set parity      │    CLOSED    │ 0 missing, 0 extra keys   │
│        │                             │              │ across all 11 tables      │
└────────┴─────────────────────────────┴──────────────┴───────────────────────────┘
```

### Final Verdict: **CLOSED**

All three evidentiary gaps have been definitively resolved with concrete database evidence and zero compromises to project safety invariants.

**GAP-05 (Operational database backup and restore recovery drill verification) is now FULLY CLOSED.**
