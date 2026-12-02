# Phase 9K.9B — Minimal and Reversible PostgreSQL Client Tools Setup Plan (Windows)

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9B
**Document Type:** Tooling Setup Plan & Reversibility Assessment (Planning & Inspection Only)
**Author:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)
**Status:** Plan Formulated — Strict Safety Invariants Preserved — Awaiting Operator Approval

---

## 1. Executive Summary & Explicit Safety Statement

### Explicit Confirmation of Current Turn Invariants
In accordance with mandatory constraints:
- **Zero binaries installed, downloaded, or extracted:** No packages, installers, zip files, or executables were downloaded or run.
- **Zero system or PATH modifications:** Neither the system PATH, user PATH, Windows Registry, execution policies, nor persistent environment variables were altered.
- **Zero database connections or executions:** No PostgreSQL server was initialized or started; no database operations or restore drills were executed.
- **Zero project source modifications:** Application source code, migrations, tests, configurations, and existing documentation remain untouched.
- **Preserved Safety Flags:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- **GAP-05 Status:** Remains **OPEN / NOT VERIFIED**.

This document outlines a **minimal, isolated, and 100% reversible plan** to provide the required PostgreSQL client utilities (`pg_dump`, `pg_restore`, `psql`) in a temporary session on Windows, enabling future execution of the operational recovery drill without altering the development machine.

---

## 2. Verified Current Environment Baseline

The physical environment was audited through non-mutating checks:

| Subsystem / Tool | Verified Status | Evidence / Location |
| :--- | :---: | :--- |
| **Host Operating System** | Windows 11 Pro 64-bit | `Microsoft Windows NT 10.0.26300.0` (`x86_64`) |
| **Node.js & npm** | Present & Active | Node.js `v24.18.0`, npm `11.16.0` |
| **POSIX Shell** | Present & Verified | `C:\Program Files\Git\bin\bash.exe` (Git Bash) |
| **Cryptographic Checksum** | Present & Verified | `C:\Program Files\Git\usr\bin\sha256sum.exe` |
| **Container Runtimes** | **Absent** | Docker: Not found on PATH. WSL: Not installed (`wsl.exe -l -v` reports uninstalled). |
| **Existing PostgreSQL Binaries** | **Severely Incomplete** | `@embedded-postgres/windows-x64` in `node_modules` bundles only `postgres.exe`, `initdb.exe`, and `pg_ctl.exe` (`v18.4-beta`). Client tools (`pg_dump`, `pg_restore`, `psql`) are omitted by design. |
| **System-Wide Client Tools** | **Absent** | Recursive scan of `C:\Program Files`, `C:\Program Files (x86)`, and local AppData found **zero** copies of `pg_dump.exe`, `pg_restore.exe`, or `psql.exe`. |

---

## 3. Client-Tool Requirements & Version Compatibility Analysis

### 3.1 Script Tooling Requirements
Inspection of the backup and restore automation scripts established the exact binary requirements:

1. **`scripts/db-backup.sh`:**
   - Requires `pg_dump` on PATH (line 169: `command -v pg_dump`).
   - Invokes: `pg_dump -h "${DB_HOST}" -p "${DB_PORT}" -U "${DB_USER}" -F c -b -v -f "${TEMP_FILE}" "${DB_NAME}"`.
   - Requires `sha256sum`, `shasum -a 256`, or `openssl dgst -sha256` (lines 220–232).
   - **Does NOT invoke `psql`.**
2. **`scripts/db-restore.sh`:**
   - Requires `sha256sum`, `shasum`, or `openssl` for pre-connection checksum validation (lines 156–174).
   - Requires `pg_restore` on PATH (line 202: `command -v pg_restore`).
   - Invokes: `pg_restore "${RESTORE_OPTS[@]}" -d "${TARGET_DB}" "${BACKUP_FILE}"` (line 240).
   - **Does NOT invoke `psql`.**
3. **Role of `psql`:**
   - Neither shell script requires `psql`.
   - `psql` is required solely during the **preflight setup** (creating the disposable target database) and **post-restore verification** (querying migration counts, row counts, RLS status, and ledger debit/credit balances).
   - *Alternative:* Post-restore checks can also be executed via a standalone Node.js verification script utilizing the project's existing `pg` driver, but having `psql` simplifies manual terminal inspection.

---

### 3.2 Client vs. Server Version Compatibility

A crucial technical constraint in PostgreSQL is the **one-way version compatibility rule of `pg_dump`**:

```mermaid
graph TD
    subgraph Compatibility Rules
        R1[pg_dump Client Version >= PostgreSQL Server Version: SUCCESS]
        R2[pg_dump Client Version < PostgreSQL Server Version: FATAL ERROR]
    end

    subgraph Scenario 1: Dumping Embedded Postgres
        S1[Server: Embedded Postgres v18.4-beta]
        C1[Client: pg_dump v16.x]
        C1 -->|ERROR: Server version mismatch!| S1
    end

    subgraph Scenario 2: Dumping Documented Target
        S2[Server: Disposable Postgres v16.x LTS]
        C2[Client: pg_dump v16.x]
        C2 -->|MATCH: Clean Backup & Restore| S2
    end
```

1. **The Server Version Mismatch Error:**
   `pg_dump` refuses to dump from a server with a newer major version than itself:
   `pg_dump: error: server version: 18.4; pg_dump version: 16.x; aborting because of server version mismatch.`
2. **The Staging Architecture Baseline:**
   As documented in `docs/phase-2-system-architecture.md`, `docs/phase-9k3-staging-target-and-privilege-plan.md`, and `docs/phase-9k8-governance-and-recovery-readiness-plan.md`, the platform's production and staging specification is **PostgreSQL 16+ LTS** (e.g., PostgreSQL 16.4 / 16.5).
3. **The Embedded Package Reality:**
   The package `@embedded-postgres/windows-x64` in `node_modules` bundles an experimental pre-release (PostgreSQL 18.4-beta). This version was chosen by the npm package maintainer for testing, but is **not** the project's target deployment version. Official Windows binary distributions for PostgreSQL 18 do not exist as General Availability (GA) releases.
4. **Conclusion on Client Version:**
   The recommended client toolchain version is **PostgreSQL 16.x LTS** (specifically the latest stable minor release, e.g., 16.5 or 16.6). If testing locally, the disposable drill server should also run PostgreSQL 16.x LTS, aligning local recovery testing with the actual staging environment.

---

## 4. Comparison of Setup Options

Three candidate options were evaluated for making PostgreSQL client utilities available on Windows:

| Evaluation Factor | Option A: Official Windows Installer (Customized) | Option B: Official Portable Binaries Archive (Recommended) | Option C: Reuse Existing Local Binaries |
| :--- | :--- | :--- | :--- |
| **Distribution Source** | Official EnterpriseDB / PostgreSQL.org GUI Installer (`.exe`) | Official EnterpriseDB / PostgreSQL.org Windows Binaries (`.zip`) | Local Filesystem / `node_modules` |
| **Components Provided** | Selectable: Command Line Tools (`pg_dump`, `pg_restore`, `psql`, `libpq.dll`, SSL DLLs) | Full portable tree: `bin/` (`pg_dump.exe`, `pg_restore.exe`, `psql.exe`, `libpq.dll`, etc.) | None. Client tools are completely missing. |
| **Administrator Rights** | **Required** (Triggers Windows UAC prompt) | **NOT Required** (Extracts to user space) | N/A |
| **System-Wide Changes** | **Yes:** Modifies Windows Registry (`HKLM`), creates uninstaller entry in Apps & Features | **Zero:** No registry changes, no Windows services, no system files touched | N/A |
| **Session-Only PATH** | Possible, but installer defaults to global system PATH registration | **Native:** Perfectly suited for session-scoped PATH in single terminal | N/A |
| **Disk Footprint** | ~350 MB | ~120 MB (zipped) / ~380 MB (extracted) | 0 MB |
| **Rollback Simplicity** | Requires running GUI uninstaller and checking registry cleanup | **Instantaneous:** Simple folder deletion (`Remove-Item -Recurse`) | N/A |
| **Risks & Drawbacks** | May interfere with future system-wide installations; leaves registry residue | Requires manual download and extraction outside repository | **Infeasible:** Tooling does not exist. |
| **Integrity Verification** | Digital code-signing certificate (EnterpriseDB / Broadcom) | Official SHA-256 hash published on official download portal | N/A |

### Recommendation: **Option B (Official Portable Binaries Archive)**
Option B provides the **smallest change surface, zero registry modifications, zero administrative privilege escalation, and effortless 100% rollback**.

---

## 5. Proposed Reversible Setup Procedure (Option B)

> [!NOTE]
> **PROPOSED PROCEDURE ONLY — DO NOT EXECUTE IN THIS PHASE.**
> The following 8-step runbook is prepared for future execution after explicit operator review and approval.

```mermaid
sequenceDiagram
    autonumber
    actor Operator as Project Operator
    participant EDB as Official PostgreSQL / EDB Portal
    participant Disk as Local Tools Directory (C:\tools\pgsql-16)
    participant Term as Isolated Terminal Session (Git Bash / PS)

    Operator->>EDB: 1. Download official postgresql-16.x-windows-x64-binaries.zip
    Operator->>Operator: 2. Verify SHA-256 hash against official checksum
    Operator->>Disk: 3. Extract to dedicated directory C:\tools\pgsql-16
    Operator->>Term: 4. Open fresh Git Bash or PowerShell session
    Operator->>Term: 5. Set session-only PATH (export PATH="/c/tools/pgsql-16/pgsql/bin:$PATH")
    Operator->>Term: 6. Verify pg_dump --version and pg_restore --version
    Operator->>Term: 7. Execute recovery drill scripts safely
    Operator->>Term: 8. Close terminal (Session PATH vanishes immediately)
    Operator->>Disk: 9. Optional: Delete C:\tools\pgsql-16 for 100% clean rollback
```

---

### Step-by-Step Execution Runbook (For Future Approved Execution)

#### Step 1: Official Source Acquisition
- **Official Source URL:**
  `https://www.enterprisedb.com/download-postgresql-binaries` (Linked directly from [postgresql.org/download/windows](https://www.postgresql.org/download/windows/)).
- **Target Distribution:**
  `PostgreSQL 16.x for Windows x86-64` (e.g., `postgresql-16.5-1-windows-x64-binaries.zip`).
- **Destination Download:** User's temporary download directory (e.g., `C:\Users\sruja\Downloads\`).

#### Step 2: Cryptographic Checksum Verification
Before opening or extracting the archive, verify its integrity against the official SHA-256 checksum published on the download page:
```powershell
# PowerShell verification
$expectedHash = "<OFFICIAL_SHA256_FROM_EDB_WEBSITE>"
$actualHash = (Get-FileHash -Algorithm SHA256 "C:\Users\sruja\Downloads\postgresql-16.5-1-windows-x64-binaries.zip").Hash
if ($actualHash -eq $expectedHash) { Write-Host "CHECKSUM VERIFIED: MATCH" -ForegroundColor Green } else { Write-Error "CHECKSUM MISMATCH!" }
```

#### Step 3: Isolated Extraction Outside Repository
Extract the archive into a dedicated, non-repository directory:
```powershell
# Create dedicated tools folder outside D:\project
New-Item -ItemType Directory -Path "C:\tools\pgsql-16" -Force
Expand-Archive -Path "C:\Users\sruja\Downloads\postgresql-16.5-1-windows-x64-binaries.zip" -DestinationPath "C:\tools\pgsql-16"
```
*Resulting Path:* `C:\tools\pgsql-16\pgsql\bin\` contains `pg_dump.exe`, `pg_restore.exe`, `psql.exe`, and required DLLs.

#### Step 4: Session-Only PATH Configuration
Open a single terminal dedicated to the drill. Inject the tools directory **only into the current process memory**:

- **In Git Bash:**
  ```bash
  export PATH="/c/tools/pgsql-16/pgsql/bin:$PATH"
  ```
- **In PowerShell:**
  ```powershell
  $env:PATH = "C:\tools\pgsql-16\pgsql\bin;" + $env:PATH
  ```

#### Step 5: Verification of Resolution and Versions
Confirm that the utilities resolve exclusively to the isolated directory:
```bash
# In Git Bash
which pg_dump
which pg_restore
which psql

pg_dump --version
pg_restore --version
psql --version
```
*Expected Output:*
- Path: `/c/tools/pgsql-16/pgsql/bin/pg_dump`
- Version: `pg_dump (PostgreSQL) 16.x`

#### Step 6: Execute the Safe Recovery Drill
Execute the Phase 9K.8 recovery drill runbook (using unique target DB `waste_restore_verify_<timestamp>`).

#### Step 7: Session Teardown
Close the terminal window. The session `$PATH` immediately evaporates. The global Windows system PATH remains completely untouched.

#### Step 8: Complete Rollback Procedure
To leave zero residual files on the system:
```powershell
Remove-Item -Recurse -Force "C:\tools\pgsql-16"
Remove-Item -Force "C:\Users\sruja\Downloads\postgresql-16.5-1-windows-x64-binaries.zip"
```
*Result:* 100% clean rollback. Zero registry changes, zero filesystem residue, zero project impact.

---

## 6. Future Recovery-Drill Safeguards

When the approved tooling is made available in a future phase, the recovery drill must strictly enforce the operational safeguards formulated in Phase 9K.8:

1. **Server Identity & Port Verification:**
   - The drill must target an isolated PostgreSQL server (e.g., port `5433`), distinct from any development instance on `5432`.
   - The operator must verify server connectivity before initiating operations: `psql -h 127.0.0.1 -p 5433 -U postgres -d postgres -c "SELECT version();"`.
2. **Target Database Safety Invariant:**
   - The restore target must use an ephemeral, timestamped name:
     `TARGET_DB="waste_restore_verify_$(date +%Y%m%d_%H%M%S)"`.
   - The safety halt in `scripts/db-restore.sh:190` will automatically abort execution if `TARGET_DB` resolves to `waste_management_dev`.
3. **Pre-Connection Checksum Verification:**
   - `scripts/db-restore.sh` will compute the SHA-256 hash of the generated `.pgdump` archive and verify it against `.sha256` before opening any database connection.
4. **Synthetic Test Data Exclusivity:**
   - The backup source will be seeded strictly with synthetic demo data (Verdant Hills Council and Oceanfront Nagar Panchayat) from `src/db/seed.ts`. Zero live or citizen data will be present.
5. **Post-Restore Integrity Queries (Read-Only):**
   - **Schema Migrations:** Verify exactly 9 migrations applied (`SELECT count(*) FROM schema_migrations`).
   - **Row Count Equivalence:** Verify source vs. restored table counts via SQL `diff`.
   - **Tenant RLS:** Verify `relrowsecurity = true` on all tenant tables (`users`, `properties`, `bills`, `payment_transactions`, `vehicle_telemetry_logs`).
   - **Ledger Invariance:** Execute read-only query verifying `sum(debit) == sum(credit)` across all journals.
6. **Preservation of Existing Assets:**
   - Pre-existing backups in `backups/` will not be pruned or overwritten.
7. **GAP-05 Status Governance:**
   - GAP-05 will remain **OPEN** until the drill produces verified log evidence with exit code 0 and passing post-restore queries.

---

## 7. Remaining Unknowns and Risks

| Risk / Unknown ID | Description | Impact | Mitigation Plan |
| :--- | :--- | :---: | :--- |
| **UNK-01** | **Download Portal Availability:** EnterpriseDB download portal changes or network firewall restrictions blocking zip download. | Low | Download directly via browser from official PostgreSQL.org mirror. |
| **UNK-02** | **C++ Runtime Dependency:** EDB binaries occasionally require Microsoft Visual C++ Redistributable (2015–2022). | Low | Windows 11 systems almost universally have `vcruntime140.dll` installed. Can verify via `where.exe vcruntime140.dll`. |
| **UNK-03** | **PostgreSQL 18 Server Mismatch if using Embedded Engine:** If the operator attempts to run the drill against `@embedded-postgres` (v18.4) instead of a PostgreSQL 16 server, `pg_dump` 16 will refuse to dump. | Medium | Use the portable archive's bundled `postgres.exe` (v16.x) to run the disposable drill cluster on port 5433, ensuring full v16 client-server alignment. |

---

## 8. Report Path & Deliverable Citation

This setup plan is permanently recorded in the project documentation:
👉 [`docs/phase-9k9b-windows-postgres-client-setup-plan.md`](file:///d:/project/docs/phase-9k9b-windows-postgres-client-setup-plan.md)
