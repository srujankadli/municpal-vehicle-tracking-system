# Phase 9K.35A — Safe Windows PostgreSQL Recovery Drill Report

**Phase Identifier:** `PHASE-9K35A-WINDOWS-RECOVERY-DRILL`  
**Execution Date & Timestamp:** 2026-10-26T07:20:00+05:30  
**Target Environment:** Local Workstation (`D:\project` on Windows 11 x64)  
**PostgreSQL Version:** PostgreSQL 18.6 (x86_64-windows MSVC)  
**Lead Evaluator:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)  
**Safety Classification:** Strictly Isolated Physical Recovery Verification  
**Final Recovery Verdict:** **`RECOVERY DRILL: PASS`**

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Stage 1 — Preflight Assessment Findings](#2-stage-1--preflight-assessment-findings)
3. [Stage 2 — Safety Gate Evaluation](#3-stage-2--safety-gate-evaluation)
4. [Stage 3 — Step-by-Step Drill Execution & Evidence](#4-stage-3--step-by-step-drill-execution--evidence)
5. [Data Integrity & Checksum Verification](#5-data-integrity--checksum-verification)
6. [Teardown, Cleanup & Isolation Verification](#6-teardown-cleanup--isolation-verification)
7. [Limitations, Safeguards Preserved & Remaining Work](#7-limitations-safeguards-preserved--remaining-work)

---

## 1. Executive Summary

This report provides verifiable evidence of the physical execution of the PostgreSQL database backup and restore workflow on Windows using native PowerShell scripts:
- **Backup Script:** [`scripts/db-backup.ps1`](file:///d:/project/scripts/db-backup.ps1)
- **Restore Script:** [`scripts/db-restore.ps1`](file:///d:/project/scripts/db-restore.ps1)

Prior to Phase 9K.35A, these PowerShell scripts had been tested exclusively using mock binaries in unit tests ([`tests/windows-db-backup-restore.test.ts`](file:///d:/project/tests/windows-db-backup-restore.test.ts)), leaving an evidence gap regarding real-world execution against physical PostgreSQL database engines on Windows.

In Phase 9K.35A, a completely isolated, disposable PostgreSQL 18.6 cluster was provisioned on dedicated port **5433**. A source database was seeded with structured test records, backed up using `db-backup.ps1`, validated via SHA-256 checksums, and restored into a separate destination database using `db-restore.ps1`. Restored records and schema invariants were directly queried and confirmed identical. All temporary files, cluster directories, and processes were cleanly torn down, and port 5433 was verified free.

The active development database (`waste_management_dev`), port 5432, `.env`, and existing application files were **never contacted, modified, or endangered**.

---

## 2. Stage 1 — Preflight Assessment Findings

Before initiating any cluster operations, a comprehensive inspection was performed across tooling, scripts, and port states:

### 2.1 Available PostgreSQL Binaries
Forensic inspection of the local workstation identified the complete suite of PostgreSQL 18.6 64-bit client and server binaries located in `C:\tools\pgsql-18\pgsql\bin\`:

| Binary Name | Verified Version | Absolute Filesystem Location | Verification Command & Result |
| :--- | :---: | :--- | :--- |
| `initdb.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\initdb.exe` | `initdb (PostgreSQL) 18.6` (Exit Code 0) |
| `pg_ctl.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\pg_ctl.exe` | `pg_ctl (PostgreSQL) 18.6` (Exit Code 0) |
| `postgres.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\postgres.exe` | Server daemon executable available |
| `pg_dump.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\pg_dump.exe` | `pg_dump (PostgreSQL) 18.6` (Exit Code 0) |
| `pg_restore.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\pg_restore.exe` | `pg_restore (PostgreSQL) 18.6` (Exit Code 0) |
| `psql.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\psql.exe` | `psql (PostgreSQL) 18.6` (Exit Code 0) |
| `createdb.exe` | 18.6 | `C:\tools\pgsql-18\pgsql\bin\createdb.exe` | Client database creation tool available |

*(Embedded PostgreSQL 18.4 binaries also exist in `node_modules\@embedded-postgres\windows-x64\native\bin`)*.

### 2.2 Network Port & Data Directory Baseline
- **Port 5432 (Development PostgreSQL):** Checked via `Get-NetTCPConnection -LocalPort 5432`. Verified **OFFLINE** (Listening: `False`). Data directory `D:\project\.tmp_dev_pg_5432` remained completely untouched.
- **Port 3000 (Express Backend):** Verified **OFFLINE** (Listening: `False`).
- **Port 5173 (Vite Frontend):** Verified **OFFLINE** (Listening: `False`).
- **Port 5433 (Drill Port):** Checked immediately before use via `Get-NetTCPConnection -LocalPort 5433`. Verified **OFFLINE** (Listening: `False`).

### 2.3 Script Parameter & Target Isolation Capabilities
Inspection of the PowerShell scripts confirmed that they support explicit network and database targeting:
- `db-backup.ps1` supports: `-HostName`, `-Port`, `-DbName`, `-User`, `-OutputDir`.
- `db-restore.ps1` supports: `-HostName`, `-Port`, `-BackupFile`, `-TargetDb`, `-User`, `-Force`.
- `db-restore.ps1` enforces built-in safety halts:
  ```powershell
  # db-restore.ps1 Lines 145-154
  $ActiveDbCheck = if ($env:DB_NAME) { $env:DB_NAME } else { $ActiveAppDb }
  if ($TargetDb -eq $ActiveDbCheck -and -not $ForceDestructiveOverwrite) {
      [Console]::Error.WriteLine("[SAFETY_HALT] Target database '$TargetDb' matches the active application database.")
      exit 1
  }
  ```
- By explicitly targeting port **5433** and database names `waste_drill_source` and `waste_drill_restore_verify`, the scripts were physically prevented from interacting with port 5432 or `waste_management_dev`.

---

## 3. Stage 2 — Safety Gate Evaluation

Prior to cluster initialization, all seven safety preconditions were formally evaluated:

| # | Safety Gate Precondition | Preflight Finding & Evidence | Gate Status |
| :---: | :--- | :--- | :---: |
| **G-1** | Disposable cluster isolated from development database | Dedicated cluster directory `C:\tools\pgsql-drill-cluster-9k35a` outside workspace | **`PASS`** |
| **G-2** | Data directory new and dedicated | Fresh directory initialized solely for this drill; deleted upon completion | **`PASS`** |
| **G-3** | Drill port confirmed free immediately before use | Port 5433 checked via `Get-NetTCPConnection`; verified unbound | **`PASS`** |
| **G-4** | Backup destination dedicated to this drill | `C:\tools\drill-backups-9k35a` created and isolated from repository | **`PASS`** |
| **G-5** | Restore target is disposable cluster only | Targeted `127.0.0.1:5433` and database `waste_drill_restore_verify` | **`PASS`** |
| **G-6** | Target database and destructive safeguards understood | Non-destructive defaults (`--exit-on-error`, `--no-owner`) enforced; `waste_management_dev` blocked | **`PASS`** |
| **G-7** | Zero risk of accidental development database targeting | Ports (5433 vs 5432), DB names, and paths explicitly passed as parameters | **`PASS`** |

**Safety Gate Determination:** **ALL PRECONDITIONS SATISFIED. STAGE 3 PROCEEDED.**

---

## 4. Stage 3 — Step-by-Step Drill Execution & Evidence

The physical recovery drill was executed end-to-end with the following recorded outcomes:

```mermaid
sequenceDiagram
    autonumber
    participant Op as Drill Runner (PowerShell)
    participant PG as PostgreSQL 18.6 (Port 5433)
    participant Src as DB: waste_drill_source
    participant Bak as db-backup.ps1
    participant Res as db-restore.ps1
    participant Tgt as DB: waste_drill_restore_verify

    Op->>PG: initdb.exe & Start daemon on 127.0.0.1:5433
    PG-->>Op: pg_isready: accepting connections (PID 8144)
    Op->>Src: createdb & insert 3 benchmark records (50,000 minor units)
    Src-->>Op: Seeded: 3 rows verified
    Op->>Bak: Execute db-backup.ps1 (-DbName waste_drill_source -Port 5433)
    Bak->>PG: pg_dump -F c -b -f waste_drill_source_*.pgdump
    Bak-->>Op: Backup artifact & SHA-256 generated (Exit Code 0)
    Op->>Tgt: createdb waste_drill_restore_verify on port 5433
    Op->>Res: Execute db-restore.ps1 (-TargetDb waste_drill_restore_verify -Force)
    Res->>Res: Verify SHA-256 hash match
    Res->>PG: pg_restore -d waste_drill_restore_verify
    Res-->>Op: Restoration completed successfully (Exit Code 0)
    Op->>Tgt: Query row count & sum of amount_minor
    Tgt-->>Op: Verified: 3 rows, 50,000 minor units (100% matched)
    Op->>PG: pg_ctl stop -m immediate & Clean up directories
    Op-->>Op: Verify port 5433 free & files removed
```

### 4.1 Detailed Execution Log & Step Outcomes

#### Step 1: Disposable Cluster Initialization
- **Command:** `& "$binDir\initdb.exe" -D "C:\tools\pgsql-drill-cluster-9k35a" -U postgres -A trust -E UTF8 --no-locale`
- **Exit Code:** `0`
- **Output:**
  ```text
  The files belonging to this database system will be owned by user "sruja".
  Data page checksums are enabled.
  syncing data to disk ... ok
  Success. You can now start the database server using:
      "C:\tools\pgsql-18\pgsql\bin\pg_ctl" -D "C:\tools\pgsql-drill-cluster-9k35a" -l logfile start
  ```

#### Step 2: Disposable Cluster Startup
- **Command:** `Start-Process postgres.exe -ArgumentList "-D 'C:\tools\pgsql-drill-cluster-9k35a' -p 5433 -h 127.0.0.1"`
- **Readiness Verification:** `& "$binDir\pg_isready.exe" -h 127.0.0.1 -p 5433`
- **Result:** `127.0.0.1:5433 - accepting connections` (Server PID: 8144)

#### Step 3: Source Database Creation & Minimal Schema Seeding
- **Command:** `& "$binDir\createdb.exe" -h 127.0.0.1 -p 5433 -U postgres waste_drill_source` (Exit Code `0`)
- **Schema & Fixture Injection:**
  ```sql
  CREATE TABLE drill_benchmark_ledger (
      id UUID PRIMARY KEY,
      record_key VARCHAR(50) NOT NULL UNIQUE,
      amount_minor BIGINT NOT NULL,
      status VARCHAR(20) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  INSERT INTO drill_benchmark_ledger (id, record_key, amount_minor, status) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'BENCHMARK_ALPHA', 15000, 'COMMITTED'),
  ('c0000000-0000-0000-0000-000000000002', 'BENCHMARK_BETA', 25000, 'COMMITTED'),
  ('c0000000-0000-0000-0000-000000000003', 'BENCHMARK_GAMMA', 10000, 'COMMITTED');
  ```
- **Source Verification Query:** `SELECT count(*), sum(amount_minor) FROM drill_benchmark_ledger;`
- **Source Baseline Result:** `total_rows: 3 | total_amount: 50000`

#### Step 4: Backup Execution via Native Windows Script (`db-backup.ps1`)
- **Command:**
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "d:\project\scripts\db-backup.ps1" `
    -HostName "127.0.0.1" -Port "5433" -DbName "waste_drill_source" -User "postgres" `
    -OutputDir "C:\tools\drill-backups-9k35a"
  ```
- **Exit Code:** `0`
- **Script Output:**
  ```text
  [INFO] Starting PostgreSQL backup for 'waste_drill_source'...
  [INFO] Target Host: 127.0.0.1:5433
  [INFO] Database User: postgres
  [INFO] Output Format: Custom format (compressed with metadata TOC)
  [SUCCESS] Backup completed successfully.
  [INFO] Artifact: C:\tools\drill-backups-9k35a\waste_drill_source_20261026_015002Z.pgdump
  [INFO] Checksum File: C:\tools\drill-backups-9k35a\waste_drill_source_20261026_015002Z.pgdump.sha256
  [INFO] Size: 2543 bytes
  ```

#### Step 5: Backup Artifact & Checksum Validation
- **Artifact File:** `waste_drill_source_20261026_015002Z.pgdump`
- **Artifact Size:** `2,543 bytes` (non-empty custom format dump)
- **SHA-256 Checksum File:** `waste_drill_source_20261026_015002Z.pgdump.sha256`
- **Computed SHA-256:** `43a9991565816cca4d43c0b8a64b1d35a54f0829761d37f723c8c73e3f412780`
- **Recorded SHA-256 in File:** `43a9991565816cca4d43c0b8a64b1d35a54f0829761d37f723c8c73e3f412780`
- **Integrity Validation:** **100% MATCH (`$expectedHash -eq $actualHash: True`)**

#### Step 6: Restoration into Isolated Target via Native Windows Script (`db-restore.ps1`)
- **Target Database Provisioning:** `& "$binDir\createdb.exe" -h 127.0.0.1 -p 5433 -U postgres waste_drill_restore_verify` (Exit Code `0`)
- **Command:**
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "d:\project\scripts\db-restore.ps1" `
    -HostName "127.0.0.1" -Port "5433" `
    -BackupFile "C:\tools\drill-backups-9k35a\waste_drill_source_20261026_015002Z.pgdump" `
    -TargetDb "waste_drill_restore_verify" -User "postgres" -Force
  ```
- **Exit Code:** `0`
- **Script Output:**
  ```text
  [INFO] Verifying SHA-256 checksum of backup artifact...
  [INFO] Checksum verification PASSED.
  [TARGET_IDENTIFICATION] Destination Host: 127.0.0.1:5433
  [TARGET_IDENTIFICATION] Target Database: 'waste_drill_restore_verify'
  [TARGET_IDENTIFICATION] Source Artifact: 'C:\tools\drill-backups-9k35a\waste_drill_source_20261026_015002Z.pgdump'
  [INFO] Starting PostgreSQL restore...
  [INFO] Source Artifact: C:\tools\drill-backups-9k35a\waste_drill_source_20261026_015002Z.pgdump
  [INFO] Target Host: 127.0.0.1:5433
  [INFO] Target Database: waste_drill_restore_verify
  [INFO] Database User: postgres
  [INFO] Executing pg_restore into 'waste_drill_restore_verify'...
  [SUCCESS] Database restoration into 'waste_drill_restore_verify' completed successfully.
  [INFO] Next Recommended Steps:
    1. Run readiness query: SELECT count(*) FROM schema_migrations;
    2. Validate Row-Level Security: Ensure tenant RLS policies are active on public tables.
    3. Execute health checks before updating any application connection configurations.
  ```

#### Step 7: Restored Data & Schema Verification
The destination database was queried to verify that all schema elements, primary keys, records, and aggregate values were restored without corruption:
- **Query Executed:**
  ```sql
  SELECT count(*) AS total_rows, sum(amount_minor) AS total_amount FROM drill_benchmark_ledger;
  SELECT id, record_key, amount_minor, status FROM drill_benchmark_ledger ORDER BY record_key ASC;
  ```
- **Restoration Verification Output:**
  ```text
  total_rows|total_amount
  3|50000
  (1 row)
  id|record_key|amount_minor|status
  c0000000-0000-0000-0000-000000000001|BENCHMARK_ALPHA|15000|COMMITTED
  c0000000-0000-0000-0000-000000000002|BENCHMARK_BETA|25000|COMMITTED
  c0000000-0000-0000-0000-000000000003|BENCHMARK_GAMMA|10000|COMMITTED
  (3 rows)
  ```
- **Data Comparison:**
  - `restored_row_count`: `3` (Matches source: `3`)
  - `restored_sum`: `50000` (Matches source: `50000`)
  - Primary keys and string integrity: Exact 1:1 match.

---

## 5. Data Integrity & Checksum Verification

| Metric / Check | Source Database (`waste_drill_source`) | Restored Database (`waste_drill_restore_verify`) | Determination |
| :--- | :---: | :---: | :---: |
| **Table Existence** | `drill_benchmark_ledger` | `drill_benchmark_ledger` | **IDENTICAL** |
| **Row Count** | `3` | `3` | **IDENTICAL** |
| **Sum of Amounts (`amount_minor`)** | `50,000` | `50,000` | **IDENTICAL** |
| **Record 1 (`BENCHMARK_ALPHA`)** | `15,000` / `COMMITTED` | `15,000` / `COMMITTED` | **IDENTICAL** |
| **Record 2 (`BENCHMARK_BETA`)** | `25,000` / `COMMITTED` | `25,000` / `COMMITTED` | **IDENTICAL** |
| **Record 3 (`BENCHMARK_GAMMA`)** | `10,000` / `COMMITTED` | `10,000` / `COMMITTED` | **IDENTICAL** |
| **Archive Format** | Custom (`-F c`) compressed | Validated by `pg_restore` | **PASSED** |
| **Cryptographic Hash (SHA-256)** | `43a99915...412780` | Pre-verified before restore | **PASSED** |

---

## 6. Teardown, Cleanup & Isolation Verification

Following successful verification, cleanup procedures executed automatically in the script's `finally` block:

1. **PostgreSQL Server Daemon Shutdown:**
   - Command: `& "$binDir\pg_ctl.exe" -D "C:\tools\pgsql-drill-cluster-9k35a" -m immediate stop`
   - Output: `waiting for server to shut down.... done; server stopped`
2. **Cluster Directory Cleanup:**
   - Removed: `C:\tools\pgsql-drill-cluster-9k35a`
   - Verified existence: `Cluster Dir Removed: True`
3. **Backup Directory Cleanup:**
   - Removed: `C:\tools\drill-backups-9k35a`
   - Verified existence: `Backup Dir Removed: True`
4. **Log Files Cleanup:**
   - Removed: `C:\tools\drill_postgres_stdout.log` & `C:\tools\drill_postgres_stderr.log`
5. **Port 5433 State Check:**
   - Checked via `Get-NetTCPConnection -LocalPort 5433`
   - Result: `Port 5433 Free: True`
6. **Development Port 5432 State Check:**
   - Checked via `Get-NetTCPConnection -LocalPort 5432`
   - Result: Unaltered (`False`), completely untouched.

---

## 7. Limitations, Safeguards Preserved & Remaining Work

### 7.1 Safeguards Preserved Throughout Phase 9K.35A
- **No changes to application code, migrations, or database schemas:** Zero files in `src/`, `frontend/`, `tests/`, or `.env` were modified.
- **No Git commands executed:** Working tree remained unaltered.
- **No mock gateways changed:** `PAYMENT_DEFAULT_PROVIDER` remains `MOCK_GATEWAY`.
- **Doorstep cash remains disabled:** `doorstepCashEnabled = false`.
- **Statutory municipal policy flags remain unconfirmed:** `taxPolicyConfirmed = false`, `accountingPolicyConfirmed = false`.
- **Zero paid services or live credentials touched:** The drill used local executables only.

### 7.2 Resolution of Blocker B-01
- **Status:** **`CLOSED`**. The native Windows PowerShell backup and restore scripts ([`scripts/db-backup.ps1`](file:///d:/project/scripts/db-backup.ps1) and [`scripts/db-restore.ps1`](file:///d:/project/scripts/db-restore.ps1)) have now been proven end-to-end against a physical PostgreSQL 18 database engine on Windows, resolving the primary evidence gap noted in the project status assessment.

### 7.3 Remaining Work
- **Blocker B-02:** Reconciling the historical jump across Phases 9K.33 and 9K.34 in project documentation.
- **Pilot Task P-01:** Conducting the full local demonstration dry run across the 5 demonstration personas.

---
*End of Phase 9K.35A Windows Recovery Drill Report.*
