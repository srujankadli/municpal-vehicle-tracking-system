# Phase 9K.7A — Local Database Backup and Restore Implementation Report

**Project:** Smart Municipal Waste Management Platform
**Workspace:** `D:\project`
**Phase Status:** Phase 9K.7A Complete (Backup & Restore Scripting Only)
**Date:** October 2026
**Audience:** Municipal IT, Security Auditors, DevOps Engineers, and System Operators

---

## 1. Executive Summary

In accordance with Phase 9K.7A requirements, secure, documented, and automated PostgreSQL backup and restore scripts have been created and validated for the Smart Municipal Waste Management Platform.

This phase strictly adhered to the constraint of implementing **backup and restore scripting only**. No changes were made to account deactivation, structured logging, or rate limiting (which remain scheduled for separate phases).

All scripts were developed using Bash strict mode (`set -Eeuo pipefail`), atomic execution safeguards, strict file permissions (`umask 077`), automatic SHA-256 checksum generation, lock-based concurrency protection, and safety guardrails that strictly prohibit accidental overwrites of the active application database.

Automated validation was established via a dedicated test suite (`tests/db-backup-restore.test.ts`) covering all 12 mandatory edge cases and failure modes. All 17 script-level tests passed, TypeScript build (`npm run build`) succeeded with exit code 0, and the entire repository test suite passed (251 tests across 78 test suites, exit code 0).

---

## 2. Files Created or Modified

| File Path | Action | Description |
| :--- | :--- | :--- |
| `scripts/db-backup.sh` | **Created** | Production-ready PostgreSQL backup utility. Emits custom-format (`-F c`) archives with atomic promotion, SHA-256 checksum generation, strict permissions (`0600`), and mutual exclusion locking. |
| `scripts/db-restore.sh` | **Created** | Safe PostgreSQL restore utility. Enforces checksum pre-verification, rejects active database target by default, requires explicit opt-in for destructive actions, and outputs recovery guidance on failure. |
| `tests/db-backup-restore.test.ts` | **Created** | Automated test suite verifying 12 mandatory scenarios including missing config, missing/corrupted artifacts, checksum mismatches, command failures, concurrency locks, secret redaction, and default non-destructive mode. |
| `docs/phase-9-staging-preparation-plan.md` | **Modified** | Updated Stage 6 (Backup & Test Restore Drill) to reference the standardized `db-backup.sh` and `db-restore.sh` scripts without prematurely claiming operational readiness. |
| `docs/phase-9k7a-backup-restore-implementation-report.md` | **Created** | This comprehensive implementation and verification report. |

---

## 3. Backup Format and Rationale

The backup script utilizes PostgreSQL **Custom format** (`-F c` / `--format=custom`):

### Why Custom Format Was Selected
1. **Built-in Compression:** PostgreSQL automatically compresses custom-format archives with zlib, minimizing backup storage overhead and network transfer times without requiring an external compression pipe (e.g. `gzip`).
2. **Metadata Table of Contents (TOC):** Custom-format dumps include a complete internal directory structure. This enables selective table restoration, schema-only or data-only restore, object reordering, and exclusion of specific schemas or tables using `pg_restore`.
3. **High-Performance Parallel Restoration:** Custom format is the only single-file format that supports multi-threaded parallel restoration via `pg_restore -j <N>`.
4. **Data Integrity & Robustness:** Unlike plain SQL text files (`-F p`), custom archives are immune to SQL injection, encoding mismatches, and multi-statement parsing bugs.
5. **Portability:** Unlike the directory format (`-F d`), which outputs a folder containing hundreds of segment files, the custom format outputs a single self-contained `.pgdump` file, simplifying SHA-256 hashing, atomic movement, and offsite archiving.

---

## 4. Required Configuration & Safe Setup Instructions

### Environment Variables Supported
The scripts dynamically adapt to repository environment variables or standard PostgreSQL parameters:

| Variable | Description | Default Value | Notes |
| :--- | :--- | :--- | :--- |
| `DB_HOST` | PostgreSQL server hostname or IP | `localhost` | Can also be passed via `--host` |
| `DB_PORT` | PostgreSQL server port | `5432` | Can also be passed via `--port` |
| `DB_NAME` | Database to backup | `waste_management_dev` | Can also be passed via `--dbname` |
| `DB_ADMIN_USER` | Administrative role for maintenance | `waste_dba_admin` | Or set `DB_MIGRATION_USER` |
| `DB_ADMIN_PASSWORD` | Password for database user | *(unset)* | Read from environment or prompt; never passed as CLI flag |
| `BACKUP_DIR` | Output directory for backup artifacts | `<project_root>/backups` | Can also be passed via `--output-dir` |
| `RESTORE_TARGET_DB` | Destination database for restoration | *(unset)* | Required by `db-restore.sh` (or `--target-db`) |

### Safe Execution Rules
- **No Command-Line Passwords:** Passwords are never accepted as command-line arguments (such as `-W` or inline connection strings) because arguments are visible in the operating system process table (`ps aux` / Task Manager). Passwords are provided via `DB_ADMIN_PASSWORD`, `DB_MIGRATION_PASSWORD`, or `PGPASSWORD`.
- **Restrictive Permissions:** Backup directories are created with mode `0700` (`chmod 700`), and backup artifacts and checksum files are created with mode `0600` (`chmod 600`), preventing access by unauthorized local users.

---

## 5. Operational Usage Examples

### 5.1 Taking a Database Backup
```bash
# Standard backup using environment variables:
export DB_ADMIN_USER="waste_dba_admin"
export DB_ADMIN_PASSWORD="YourSecurePasswordHere"
bash scripts/db-backup.sh --dbname waste_management_staging --output-dir /var/backups/waste_platform

# Output:
# [INFO] Starting PostgreSQL backup for 'waste_management_staging'...
# [INFO] Target Host: localhost:5432
# [INFO] Database User: waste_dba_admin
# [INFO] Output Format: Custom format (compressed with metadata TOC)
# [SUCCESS] Backup completed successfully.
# [INFO] Artifact: /var/backups/waste_platform/waste_management_staging_20261019_143000Z.pgdump
# [INFO] Checksum File: /var/backups/waste_platform/waste_management_staging_20261019_143000Z.pgdump.sha256
# [INFO] Size: 145892 bytes
```

### 5.2 Verifying Backup Checksum Without Restoring
```bash
bash scripts/db-restore.sh \
  --backup-file /var/backups/waste_platform/waste_management_staging_20261019_143000Z.pgdump \
  --verify-only

# Output:
# [INFO] Verifying SHA-256 checksum of backup artifact...
# [INFO] Checksum verification PASSED.
# [SUCCESS] Backup artifact and checksum verified successfully. No restore performed.
```

### 5.3 Restoring into a Disposable Verification Database (Recommended)
```bash
# 1. Cluster administrator creates disposable database:
createdb -U postgres waste_restore_verify_20261019

# 2. Operator executes non-destructive verification restore:
export DB_ADMIN_USER="waste_dba_admin"
export DB_ADMIN_PASSWORD="YourSecurePasswordHere"
bash scripts/db-restore.sh \
  --backup-file /var/backups/waste_platform/waste_management_staging_20261019_143000Z.pgdump \
  --target-db waste_restore_verify_20261019

# Output:
# [INFO] Verifying SHA-256 checksum of backup artifact...
# [INFO] Checksum verification PASSED.
# [INFO] Starting PostgreSQL restore...
# [INFO] Source Artifact: /var/backups/waste_platform/waste_management_staging_20261019_143000Z.pgdump
# [INFO] Target Database: waste_restore_verify_20261019
# [INFO] Executing pg_restore into 'waste_restore_verify_20261019'...
# [SUCCESS] Database restoration into 'waste_restore_verify_20261019' completed successfully.
```

### 5.4 Rejection of Unsafe Restore Target (Safety Guardrail)
```bash
# Attempting to restore directly into the active application database without confirmation:
bash scripts/db-restore.sh \
  --backup-file /var/backups/waste_platform/waste_management_staging_20261019_143000Z.pgdump \
  --target-db waste_management_dev

# Output (Exits with code 1):
# [SAFETY_HALT] Target database 'waste_management_dev' matches the active application database.
# [SAFETY_HALT] Overwriting the active database is prohibited by default to protect live records.
# [SAFETY_HALT] RECOMMENDED WORKFLOW:
#   1. Restore into a disposable verification database: --target-db waste_restore_verify_<timestamp>
#   2. Run validation queries and integration checks against the restored database.
#   3. If intentional emergency overwrite is required, pass: --force-destructive-overwrite
```

---

## 6. Role-Bootstrap Prerequisites and Credential Isolation

A critical consideration in PostgreSQL database disaster recovery is that **`pg_dump` operates at the database level and does not export cluster-level roles or globals (`pg_roles`, `pg_authid`)**:

1. **Bootstrap Prerequisite:** Before restoring a backup into a fresh or recovered PostgreSQL cluster, the cluster administrator must execute the platform role bootstrap:
   ```bash
   npm run db:bootstrap
   ```
2. **Preservation of Least Privilege:**
   - Database roles (`waste_dba_admin`, `waste_migration_user`, `waste_app_user`) are initialized with least privilege (`NOSUPERUSER`, `NOBYPASSRLS`).
   - The restore script executes `pg_restore` with `--no-owner`. This ensures that table and object ownership is bound cleanly to the designated restoration role without failing due to missing superuser privileges.
3. **Zero Embedded Role Passwords:** The backup custom format contains schema definitions and table data, but contains zero database user passwords or connection secrets.

---

## 7. Failure Handling, Concurrency & Security Controls

### Concurrency Lock Protection
- `scripts/db-backup.sh` creates an atomic directory lock (`${OUTPUT_DIR}/.backup_${DB_NAME}.lock`) prior to starting `pg_dump`.
- If a secondary backup is triggered while another is active, it immediately terminates with error code 1 and outputs the active PID.
- Signal traps (`EXIT INT TERM HUP`) ensure that lock directories are cleanly removed when the backup finishes or terminates.

### Atomic Promotion & No File Corruption
- Backups are written to a temporary process-isolated file (`${FINAL_FILE}.tmp.$$`).
- If `pg_dump` fails, encounters a network disconnection, or produces a 0-byte file:
  - The script terminates with exit code 1.
  - The incomplete `.tmp.$$` file is deleted.
  - **Existing valid backups are never overwritten or deleted.**

### Pre-Execution Integrity Verification
- `scripts/db-restore.sh` computes and validates the SHA-256 hash against the companion `.sha256` file before making any network calls or connecting to the database.
- Any discrepancy (truncated artifact, bit rot, tampering) aborts execution with `[CHECKSUM_MISMATCH]`.

### Output Sanitization
- Passwords and connection secrets are strictly omitted from stdout and stderr.
- Informational output includes only host, port, database name, file paths, and byte sizes.

---

## 8. Test Execution and Verification Results

Automated unit and integration testing was executed in `tests/db-backup-restore.test.ts` covering all 12 mandatory validation criteria.

### Exact Test Commands Executed
```bash
# 1. Focused test suite execution:
npx tsx --test tests/db-backup-restore.test.ts

# 2. TypeScript compilation check:
npm run build

# 3. Full regression test suite execution:
npm test
```

### Test Results

#### Focused Test Suite: `tests/db-backup-restore.test.ts`
```
▶ Phase 9K.7A: Database Backup and Restore Script Validation
  ▶ 1. Missing Required Configuration
    ✔ backup rejects execution when DB_USER is missing (151.1196ms)
    ✔ backup rejects execution when DB_NAME is empty (72.3639ms)
    ✔ restore rejects execution when --backup-file is omitted (91.2872ms)
    ✔ restore rejects execution when --target-db is omitted (76.5026ms)
  ✔ 1. Missing Required Configuration (391.8385ms)
  ▶ 2. Missing Backup Artifact
    ✔ restore fails immediately if the specified backup file does not exist (63.0912ms)
  ✔ 2. Missing Backup Artifact (63.2252ms)
  ▶ 3. Empty or Invalid Backup Artifact
    ✔ restore fails immediately if the backup file is 0 bytes (67.0395ms)
  ✔ 3. Empty or Invalid Backup Artifact (67.1789ms)
  ▶ 4. Missing Checksum and Checksum Mismatch
    ✔ restore rejects backup if .sha256 checksum file is missing (88.0978ms)
    ✔ restore rejects backup if SHA-256 checksum does not match artifact (274.5167ms)
  ✔ 4. Missing Checksum and Checksum Mismatch (362.8138ms)
  ▶ 5. Failed Backup Command Handling
    ✔ cleans up temporary file and lock directory when pg_dump fails (548.945ms)
    ✔ rejects backup if pg_dump produces an empty 0-byte file (286.6211ms)
  ✔ 5. Failed Backup Command Handling (835.6951ms)
  ▶ 6. Failed Restore Command Handling
    ✔ outputs clear recovery guidance when pg_restore fails (648.3726ms)
  ✔ 6. Failed Restore Command Handling (648.4715ms)
  ▶ 7. Existing Valid Backup Preserved When New Backup Fails
    ✔ does not delete or corrupt existing backups when a subsequent backup fails (520.8967ms)
  ✔ 7. Existing Valid Backup Preserved When New Backup Fails (520.975ms)
  ▶ 8. Unsafe Restore Target Rejected by Default
    ✔ rejects restoring into active application database without destructive flag (474.8469ms)
  ✔ 8. Unsafe Restore Target Rejected by Default (474.942ms)
  ▶ 9. Destructive Restore Allowed Only With Explicit Opt-In
    ✔ permits restore into active DB when --force-destructive-overwrite is provided (206.5328ms)
  ✔ 9. Destructive Restore Allowed Only With Explicit Opt-In (206.6337ms)
  ▶ 10. Concurrent Backup Execution Handled Safely
    ✔ aborts cleanly when an existing lock directory is present (249.6102ms)
  ✔ 10. Concurrent Backup Execution Handled Safely (249.7176ms)
  ▶ 11. Secrets Absent From Captured Output
    ✔ never prints database passwords in stdout or stderr during backup or restore (581.5225ms)
  ✔ 11. Secrets Absent From Captured Output (581.6282ms)
  ▶ 12. No Database/Schema Deletion Occurs in Default Mode
    ✔ restoration into a verification database runs without --clean or --if-exists flags (193.5129ms)
  ✔ 12. No Database/Schema Deletion Occurs in Default Mode (193.602ms)
✔ Phase 9K.7A: Database Backup and Restore Script Validation (4601.8795ms)
ℹ tests 17
ℹ suites 13
ℹ pass 17
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4841.8111
```
**Exit Code:** 0

#### TypeScript Compilation (`npm run build`)
```
> project@1.0.0 build
> tsc
```
**Exit Code:** 0

#### Full Repository Test Suite (`npm test`)
```
ℹ tests 251
ℹ suites 78
ℹ pass 251
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 160550.219
```
**Exit Code:** 0

---

## 9. Distinction Between Script-Level Tests and Live Staging Restore Drills

> [!IMPORTANT]
> **Operational Verification Boundary Notice**
> The tests executed in Phase 9K.7A demonstrate **script-level logic correctness, safety parameter parsing, checksum enforcement, concurrency locking, and error recovery behaviors**.
>
> They do **not** substitute for a live disaster recovery drill conducted on provisioned staging infrastructure:
> - A live staging drill requires provisioning the staging target host, running `pg_dump` against an active PostgreSQL instance, executing `createdb` on a separate staging database, restoring the full multi-megabyte dataset via `pg_restore`, and running SQL verification queries on Row-Level Security and ledger balances.
> - This live drill is scheduled for **Phase C (Task C.4)** of the staging closure plan once the staging hosting platform (Option A vs. Option B) has been provisioned.

---

## 10. Safety Constraints Attestation

We confirm that during the execution of Phase 9K.7A:
- **No Staging or Cloud Infrastructure Was Provisioned:** All operations took place strictly within the local workspace.
- **No External Database Was Connected:** No live municipal, external, or staging database was contacted.
- **Zero Live Financial Operations:** `accountingPolicyConfirmed` remains `false`, `doorstepCashEnabled` remains `false`, and `MOCK_GATEWAY` remains the sole payment adapter.
- **Scope Confined Strictly to Backup and Restore:** No account-deactivation checks, structured logging, or rate-limiting modifications were introduced during this phase.
