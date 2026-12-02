# Phase 9K.9 — Operational Recovery Drill: Preflight and Execution Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9
**Review Type:** Operational Recovery Drill Preflight and Execution Assessment
**Author:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)
**Status:** Preflight Completed — Execution Blocked by Missing Local Client Binaries — Awaiting Review

---

## 1. Executive Summary & GAP-05 Verdict

### Official Verdict: **GAP-05: NOT VERIFIED**

```
┌────────────────────────────────────────────────────────────────────────────────┐
│ VERDICT: GAP-05 REMAINS NOT VERIFIED (BLOCKED AT STAGE 1 PREFLIGHT)            │
├────────────────────────────────────────────────────────────────────────────────┤
│ Rationale:                                                                     │
│ 1. Mandatory Stage 1 preflight successfully inspected scripts/db-backup.sh,    │
│    scripts/db-restore.sh, tests, and local environment toolchain.              │
│ 2. The required client utilities 'pg_dump' and 'pg_restore' are NOT installed   │
│    or present on the local system PATH.                                        │
│ 3. Executing scripts/db-backup.sh confirms immediate termination with code 1:   │
│    "[ERROR] 'pg_dump' utility not found on PATH. Ensure PostgreSQL client tools│
│    are installed."                                                             │
│ 4. Per strict constraints, the audit agent is forbidden from installing        │
│    packages, provisioning cloud resources, or modifying the system without     │
│    operator approval.                                                          │
│ 5. GAP-05 cannot be closed without an authentic restore and verification.       │
└────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Stage 1 — Mandatory Preflight Findings

A comprehensive inspection of `scripts/db-backup.sh`, `scripts/db-restore.sh`, `tests/db-backup-restore.test.ts`, `src/db/bootstrap.ts`, `src/db/migrate.ts`, and `docs/phase-9k8-governance-and-recovery-readiness-plan.md` was conducted.

### 2.1 Required Arguments and Environment Variables

#### Backup Script (`scripts/db-backup.sh`)
- **CLI Options:**
  - `--host <host>`: Database host (default: `localhost` or `DB_HOST`).
  - `--port <port>`: Database port (default: `5432` or `DB_PORT`).
  - `--dbname <name>`: Database name (default: `waste_management_dev` or `DB_NAME`).
  - `--user <user>`: Database role (or set `DB_ADMIN_USER` / `DB_MIGRATION_USER`).
  - `--output-dir <path>`: Destination backup directory (default: `${PROJECT_ROOT}/backups` or `BACKUP_DIR`).
  - `--prune-days <days>`: Optional integer to prune valid backups older than N days.
  - `-h`, `--help`: Display usage.
- **Environment Variables:**
  - `DB_HOST`, `DB_PORT`, `DB_NAME`
  - `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD`
  - `DB_MIGRATION_USER`, `DB_MIGRATION_PASSWORD`
  - `BACKUP_DIR`, `PGPASSWORD`
- **Security Rule Verified:** Passwords are **never accepted via CLI arguments**. They must be injected via environment variables (`DB_ADMIN_PASSWORD`, `DB_MIGRATION_PASSWORD`, or `PGPASSWORD`). If `--user` is omitted and neither `DB_ADMIN_USER` nor `DB_MIGRATION_USER` is set in the environment, the script halts with: `[ERROR] Database user is required.`

#### Restore Script (`scripts/db-restore.sh`)
- **CLI Options:**
  - `--backup-file <path>`: **Required.** Path to the `.pgdump` artifact.
  - `--target-db <name>`: **Required** (unless `--verify-only` is passed). Explicit destination database name.
  - `--host <host>`: Database host (default: `localhost` or `DB_HOST`).
  - `--port <port>`: Database port (default: `5432` or `DB_PORT`).
  - `--user <user>`: Database role (or set `DB_ADMIN_USER` / `DB_MIGRATION_USER`).
  - `--force-destructive-overwrite`: Required flag if target DB matches `waste_management_dev` or if existing objects will be cleaned via `pg_restore --clean --if-exists`.
  - `--verify-only`: Validate artifact existence and SHA-256 checksum without restoring.
  - `-h`, `--help`: Display usage.
- **Environment Variables:**
  - `RESTORE_TARGET_DB`, `DB_HOST`, `DB_PORT`
  - `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD`
  - `DB_MIGRATION_USER`, `DB_MIGRATION_PASSWORD`
  - `PGPASSWORD`
- **Security Rule Verified:** If `--backup-file` or `--target-db` (without `--verify-only`) is omitted, the script exits immediately with code 1.

---

### 2.2 Whether the Scripts Create, Overwrite, or Drop Databases

- **Database Creation:**
  - `db-backup.sh`: Does not create any database.
  - `db-restore.sh`: **Does NOT execute `CREATE DATABASE`.** The target database must already exist on the PostgreSQL cluster before `pg_restore` is invoked.
- **Database Dropping:**
  - Neither script contains `DROP DATABASE` statements.
- **Object Overwriting:**
  - `db-backup.sh`: Writes to a temporary file (`.tmp_backup_<timestamp>_<pid>.pgdump`) and atomically moves it to the final filename upon successful completion. It does not overwrite previous successful backups unless an exact timestamp collision occurs.
  - `db-restore.sh`:
    - By default, it runs with `RESTORE_OPTS=(--exit-on-error --no-owner)`. It does **not** drop existing tables; if an object already exists, `pg_restore` terminates immediately with an error.
    - If and only if `--force-destructive-overwrite` is passed, it adds `--clean --if-exists`, dropping and recreating existing tables, types, and views inside the target database.

---

### 2.3 How the Restore Script Identifies and Blocks the Development Database

In `scripts/db-restore.sh` lines 188–199:
```bash
ACTIVE_DB_CHECK="${DB_NAME:-${ACTIVE_APP_DB}}" # ACTIVE_APP_DB is hardcoded to 'waste_management_dev'
if [[ "${TARGET_DB}" == "${ACTIVE_DB_CHECK}" && ${FORCE_DESTRUCTIVE} -ne 1 ]]; then
  echo "[SAFETY_HALT] Target database '${TARGET_DB}' matches the active application database." >&2
  echo "[SAFETY_HALT] Overwriting the active database is prohibited by default to protect live records." >&2
  echo "[SAFETY_HALT] RECOMMENDED WORKFLOW:" >&2
  echo "  1. Restore into a disposable verification database: --target-db waste_restore_verify_$(date +%s)" >&2
  echo "  2. Run validation queries and integration checks against the restored database." >&2
  echo "  3. If intentional emergency overwrite is required, pass: --force-destructive-overwrite" >&2
  exit 1
fi
```
**Mechanism:**
1. The script compares `TARGET_DB` against `ACTIVE_APP_DB` (`waste_management_dev`) or `DB_NAME`.
2. If matched, execution halts immediately with `[SAFETY_HALT]` (exit code 1) unless the operator explicitly supplied `--force-destructive-overwrite`.
3. The script requires explicit `--target-db <name>` on every execution; it never defaults to the active application database.

---

### 2.4 Whether Checksum Verification Occurs Before Connecting to PostgreSQL

In `scripts/db-restore.sh` lines 142–186:
- **Execution Order:** Checksum verification is executed in **Step 3**, *before* checking the `pg_restore` binary (Step 5) and *before* connecting to PostgreSQL (Step 7).
- **Mechanism:**
  1. Checks for `${BACKUP_FILE}.sha256`. If missing, aborts immediately with `[ERROR] Required SHA-256 checksum file missing`.
  2. Runs `sha256sum -c`, `shasum -a 256 -c`, or `openssl dgst -sha256`.
  3. If the computed hash fails to match the checksum file, it aborts with `[CHECKSUM_MISMATCH]` (exit code 1).
- **Verdict:** **CONFIRMED.** No database connection, authentication, or SQL execution is attempted if the backup artifact is missing, altered, or fails checksum validation.

---

### 2.5 How Database Roles and Ownership Are Handled

- **PostgreSQL Custom Format Limitation:**
  `pg_dump -Fc` dumps database schema, tables, and data, but **does not export cluster-level roles** (`CREATE ROLE`).
- **Restore Handling:**
  In `scripts/db-restore.sh` line 232:
  `RESTORE_OPTS=(--exit-on-error --no-owner)`
  The `--no-owner` flag instructs `pg_restore` to omit SQL ownership statements, creating objects with the user running the restore (`DB_USER`, e.g., `waste_migration_user`).
- **Cluster Role Prerequisite:**
  Any object grants referencing `waste_app_user` or `waste_dba_admin` will fail during restore if those roles do not already exist on the target cluster.
  Therefore, **`src/db/bootstrap.ts` must be executed against the target cluster prior to restoration**.

---

### 2.6 Whether Failure Cleanup Could Remove a Valid Backup or Damage an Existing Database

- **Backup Failure Cleanup (`scripts/db-backup.sh` lines 120–135):**
  ```bash
  cleanup() {
    local exit_code=$?
    if [[ -n "${LOCK_DIR}" && -d "${LOCK_DIR}" ]]; then
      rmdir "${LOCK_DIR}" 2>/dev/null || true
    fi
    if [[ ${exit_code} -ne 0 && -n "${TEMP_FILE}" && -f "${TEMP_FILE}" ]]; then
      rm -f "${TEMP_FILE}" 2>/dev/null || true
      rm -f "${TEMP_FILE}.sha256" 2>/dev/null || true
    fi
    unset PGPASSWORD || true
  }
  trap cleanup EXIT INT TERM HUP
  ```
  - Cleanup targets **only** the ephemeral temporary file (`TEMP_FILE`).
  - Previously completed `.pgdump` and `.sha256` files in `OUTPUT_DIR` are untouched.
  - The database is completely untouched by `db-backup.sh`.
- **Restore Failure Cleanup (`scripts/db-restore.sh` lines 114–117):**
  ```bash
  cleanup() {
    unset PGPASSWORD || true
  }
  trap cleanup EXIT INT TERM HUP
  ```
  - Restore cleanup unsets the session `PGPASSWORD` only.
  - It does **not** delete the source backup artifact.
  - It does **not** drop or truncate the target database on failure; it outputs recovery guidance warning that the target DB may be in an inconsistent state.

---

### 2.7 Required Local Tools and Versions

| Required Utility | Purpose in Drill | Present on System? | Resolved Path / Status |
| :--- | :--- | :---: | :--- |
| **POSIX Shell** | Execute `.sh` automation | **YES** | `C:\Program Files\Git\bin\bash.exe` |
| **sha256sum** | Compute & verify artifact hashes | **YES** | `C:\Program Files\Git\usr\bin\sha256sum.exe` |
| **pg_dump (v16+)** | Generate custom-format archive | **NO** | **MISSING on PATH and filesystem** |
| **pg_restore (v16+)** | Restore custom-format archive | **NO** | **MISSING on PATH and filesystem** |
| **psql (v16+)** | Verification SQL queries | **NO** | **MISSING on PATH and filesystem** |

---

### 2.8 Whether a Disposable Local PostgreSQL Instance Is Already Available

- The repository dev-dependency `@embedded-postgres/windows-x64` v18.4.0-beta.17 provides embedded PostgreSQL binaries in `node_modules/@embedded-postgres/windows-x64/native/bin/`.
- File inspection of this directory reveals:
  - Present: `postgres.exe`, `initdb.exe`, `pg_ctl.exe`, and support DLLs.
  - **Absent:** `pg_dump.exe`, `pg_restore.exe`, `psql.exe`.
- Because `@embedded-postgres` is designed solely as an in-process server for unit tests, it intentionally omits the client toolchain (`pg_dump`, `pg_restore`, `psql`).
- No separate PostgreSQL 16+ installation exists in `C:\Program Files\PostgreSQL`, and Docker is not available on PATH.
- Therefore, **the client toolchain required by `scripts/db-backup.sh` and `scripts/db-restore.sh` is not available in the current environment**.

---

## 3. Exact Commands Executed and Results

The following read-only preflight commands were executed to verify the actual script interfaces and dependency detection:

### Command 1: Test `scripts/db-backup.sh --help`
- **Invocation:**
  ```powershell
  & "C:\Program Files\Git\bin\bash.exe" scripts/db-backup.sh --help
  ```
- **Exit Code:** `0`
- **Output:** Clean CLI usage banner correctly detailing options (`--host`, `--port`, `--dbname`, `--user`, `--output-dir`, `--prune-days`).

### Command 2: Test `scripts/db-restore.sh --help`
- **Invocation:**
  ```powershell
  & "C:\Program Files\Git\bin\bash.exe" scripts/db-restore.sh --help
  ```
- **Exit Code:** `0`
- **Output:** Clean CLI usage banner correctly detailing required options (`--backup-file`, `--target-db`) and safety constraints.

### Command 3: Test Dependency Failure Guard in `scripts/db-backup.sh`
- **Invocation:**
  ```powershell
  & "C:\Program Files\Git\bin\bash.exe" scripts/db-backup.sh --dbname test_db --user test_user
  ```
- **Exit Code:** `1`
- **Observed Output:**
  ```
  [ERROR] 'pg_dump' utility not found on PATH. Ensure PostgreSQL client tools are installed.
  ```
- **Confirmation:** Proves that `scripts/db-backup.sh` fails safely without modifying any files or connecting to any database when `pg_dump` is missing.

---

## 4. Stage 2 & Stage 3 Assessment: Execution Halt

Per the prompt instructions:
> *"If PostgreSQL binaries, an isolated instance, or required credentials are unavailable, stop and report the missing prerequisite. Do not install packages, provision cloud resources, or connect to external services without approval."*
> *"Stop and request review if the actual script behavior differs from the documented runbook, any destructive action is ambiguous, or an isolated target cannot be guaranteed. Do not improvise flags or commands."*

### Why Execution Did Not Proceed
1. **Missing Binaries:** The drill cannot execute because neither `pg_dump` nor `pg_restore` is available on the machine.
2. **Strict Non-Improvisation Rule:** The agent is strictly forbidden from installing software or modifying system PATH without user consent.
3. **No Mock Substitution:** In Phase 9K.7A, tests were passed using mock bash scripts (`mock_bin/pg_dump`). Phase 9K.9 explicitly requires testing against real PostgreSQL binaries. Mock testing is prohibited for closing GAP-05.

---

## 5. Prerequisite Remediation for Operator

To complete Stage 2 (Execution) and Stage 3 (Verification) in a future turn, the operator has two options:

### Option A: Install Official PostgreSQL Client Tools (Recommended for Windows)
1. Download and install PostgreSQL 16+ Command Line Tools for Windows (or standard PostgreSQL installer from [postgresql.org](https://www.postgresql.org/download/windows/)).
2. Add the PostgreSQL `bin` directory (typically `C:\Program Files\PostgreSQL\16\bin`) to the system `PATH`.
3. Verify that `pg_dump --version`, `pg_restore --version`, and `psql --version` return clean version strings in Git Bash.

### Option B: Execute in Docker or Staging Linux VM
1. If staging is provisioned on a Linux host (per Decision D1), execute the drill on that host where `postgresql-client-16` is installed via `apt-get install -y postgresql-client-16`.

---

## 6. Cleanup Status

- No databases were created, modified, or dropped.
- No temporary backup files were written.
- No environment changes were made.
- Cleanup status: **CLEAN (Zero residue).**

---

## 7. Deliverable Citation

This operational drill preflight report is permanently filed at:
👉 [`docs/phase-9k9-operational-recovery-drill-report.md`](file:///d:/project/docs/phase-9k9-operational-recovery-drill-report.md)
