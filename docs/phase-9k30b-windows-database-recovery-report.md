# Phase 9K.30B: Native Windows Database Backup and Restore Report

**Date:** 2026-10-22  
**Target:** Native Windows PowerShell Backup & Restore Tooling (`GAP-03`)  
**Audit Reference:** `docs/phase-9k29-comprehensive-application-audit.md`  
**Remediation Roadmap Reference:** `docs/phase-9k29-remediation-roadmap.md`  
**Verdict:** **READY WITH EXCLUSIONS**

---

## 1. Executive Summary

Phase 9K.30B resolved the platform tooling gap identified in Phase 9K.29 (`GAP-03`), where database backup and recovery operations relied exclusively on POSIX Bash scripts (`scripts/db-backup.sh` and `scripts/db-restore.sh`), creating operational friction on Windows operator workstations.

Two native PowerShell scripts have been designed, implemented, and verified:
1. `scripts/db-backup.ps1`: Safe, automated PostgreSQL custom-format (`.pgdump`) backup generator with atomic file locking and SHA-256 cryptographic checksum generation.
2. `scripts/db-restore.ps1`: Safe, guarded PostgreSQL database recovery script with SHA-256 pre-verification, explicit target database identification, interactive confirmation, and an automated safety halt preventing accidental overwrites of the active application database (`waste_management_dev`).

All 19 focused test scenarios in `tests/windows-db-backup-restore.test.ts` passed with zero failures. The existing 17 Bash-based test scenarios in `tests/db-backup-restore.test.ts` continue to pass with zero regressions.

---

## 2. Technical Inspection & Invariants Baseline

Prior to authoring the PowerShell scripts, the existing database configuration, tooling, and scripts were inspected:

| Dimension | Specification | Verification Notes |
| :--- | :--- | :--- |
| **Database Engine** | PostgreSQL 18 / 14+ | Multi-tenant schema with PostgreSQL Row-Level Security (RLS) policies. |
| **Backup Format** | PostgreSQL Custom Format (`-F c -b`) | Generates `.pgdump` compressed archives with embedded Table of Contents (TOC) metadata. |
| **Required Utilities** | `pg_dump.exe`, `pg_restore.exe` | Standard PostgreSQL client utilities. Checked via `Get-Command` on system PATH. |
| **Integrity Check** | SHA-256 Checksum (`<artifact>.sha256`) | Written alongside backup as `<hash>  <filename>`. Validated via `Get-FileHash -Algorithm SHA256`. |
| **Connection Defaults** | Host: `localhost`, Port: `5432`, DB: `waste_management_dev` | Overridable via CLI parameters (`-HostName`, `-Port`, `-DbName`, `-TargetDb`) or environment variables (`DB_HOST`, `DB_PORT`, `DB_NAME`, `RESTORE_TARGET_DB`). |
| **Authentication** | Tripartite DBA Role (`waste_dba_admin`) | Credential passing exclusively via `PGPASSWORD` session environment variable. Passwords are never accepted via CLI arguments or emitted in process arguments / logs. |
| **Restore Semantics** | Non-destructive by default | Restores with `--exit-on-error` and `--no-owner`. Destructive options (`--clean --if-exists`) are strictly gated behind `-ForceDestructiveOverwrite`. |
| **Concurrency Lock** | Atomic directory lock (`.backup_${DB_NAME}.lock`) | Created atomically; contains operating PID and ISO timestamp. Cleaned up in `finally` blocks. |

---

## 3. Files Created and Modified

| File | Nature of Change | Technical Rationale |
| :--- | :--- | :--- |
| `scripts/db-backup.ps1` | **New File** | Native Windows PowerShell database backup script implementing atomic temp-file promotion, lock directories, SHA-256 hashing, secret masking, and retention pruning. |
| `scripts/db-restore.ps1` | **New File** | Native Windows PowerShell database restore script implementing checksum validation, target identification, interactive confirmation prompts, active-DB safety halts, and non-destructive defaults. |
| `tests/windows-db-backup-restore.test.ts` | **New File** | Dedicated automated test suite covering 19 failure, validation, safety, concurrency, and secret protection scenarios for PowerShell scripts. |
| `docs/local-launch-runbook.md` | **Documentation Update** | Added Section 8 detailing PowerShell backup commands, verify-only integrity checks, disposable database restore procedures, and safety halt requirements. |

---

## 4. Safety Guardrails & Protection Mechanisms

### 4.1 Active Database Overwrite Safeguard (`[SAFETY_HALT]`)
If an operator specifies the active application database (`waste_management_dev` or `$env:DB_NAME`) as the restore destination, `db-restore.ps1` immediately halts:
```text
[SAFETY_HALT] Target database 'waste_management_dev' matches the active application database.
[SAFETY_HALT] Overwriting the active database is prohibited by default to protect live records.
[SAFETY_HALT] RECOMMENDED WORKFLOW:
  1. Restore into a disposable verification database: --target-db waste_restore_verify_<timestamp>
  2. Run validation queries and integration checks against the restored database.
  3. If intentional emergency overwrite is required, pass: --force-destructive-overwrite
```

### 4.2 Explicit Target Identification & Confirmation
Before initiating any database modification, `db-restore.ps1` prints:
```text
[TARGET_IDENTIFICATION] Destination Host: localhost:5432
[TARGET_IDENTIFICATION] Target Database: 'waste_restore_verify_01'
[TARGET_IDENTIFICATION] Source Artifact: 'backups/waste_management_dev_20261022.pgdump'
```
- In interactive shells, the operator must explicitly type `YES` to proceed.
- In headless/automated environments, the operator must pass `-Force` or `-ForceDestructiveOverwrite`; otherwise, the script halts to prevent accidental execution.

### 4.3 Checksum Enforcement
Restoration is aborted immediately if:
- The `.sha256` checksum file is missing.
- The computed hash does not match the expected hash (`[CHECKSUM_MISMATCH]`).

### 4.4 Non-Destructive Default Mode
When restoring into a verification database, objects are restored additively. Destructive drop flags (`--clean` and `--if-exists`) are never passed to `pg_restore` unless `-ForceDestructiveOverwrite` is explicitly set.

### 4.5 Credential Masking
Passwords from `DB_ADMIN_PASSWORD`, `DB_MIGRATION_PASSWORD`, or `PGPASSWORD` are piped directly to the PostgreSQL client library via environment variables and scrubbed in `finally` blocks. No secret is ever printed to stdout or stderr.

---

## 5. Verification Results

### 5.1 Tests Actually Executed

| Test Command / Suite | Scope & Description | Total | Passed | Failed | Exit Code | Duration |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `npx tsx --test tests/windows-db-backup-restore.test.ts` | Windows native PowerShell backup and restore verification (missing config, tool absence, checksum mismatch, verify-only mode, atomic locks, safety halts, confirmation guards, and secret redaction) | 19 | 19 | 0 | **0** | 9.5 s |
| `npx tsx --test tests/db-backup-restore.test.ts` | Existing Bash script regression suite validating `db-backup.sh` and `db-restore.sh` | 17 | 17 | 0 | **0** | 4.7 s |
| `npm run build` | Backend TypeScript compilation (`tsc`) | N/A | Full repo | 0 errors | **0** | 1.8 s |

### 5.2 Test Breakdown (`tests/windows-db-backup-restore.test.ts`)
1. **Missing Required Configuration**:
   - `backup rejects execution when DB_USER is missing` (PASS)
   - `backup rejects execution when DB_NAME is empty` (PASS)
   - `restore rejects execution when -BackupFile is omitted` (PASS)
   - `restore rejects execution when -TargetDb is omitted` (PASS)
2. **Missing Tools on PATH**:
   - `backup fails clearly when pg_dump is missing from PATH` (PASS)
   - `restore fails clearly when pg_restore is missing from PATH` (PASS)
3. **Missing or Invalid Backup Artifact**:
   - `restore fails immediately if the specified backup file does not exist` (PASS)
   - `restore fails immediately if the backup file is 0 bytes` (PASS)
4. **Missing Checksum and Checksum Mismatch**:
   - `restore rejects backup if .sha256 checksum file is missing` (PASS)
   - `restore rejects backup if SHA-256 checksum does not match artifact` (PASS)
   - `verify-only validates checksum and exits 0 without restoring` (PASS)
5. **Failed Backup Command Handling**:
   - `cleans up temporary file and lock directory when pg_dump fails` (PASS)
   - `rejects backup if pg_dump produces an empty 0-byte file` (PASS)
6. **Target Identification & Confirmation Safety**:
   - `displays target identification and refuses unconfirmed non-interactive restore` (PASS)
   - `rejects restoring into active application database without destructive flag` (PASS)
   - `permits restore into active DB when -ForceDestructiveOverwrite is provided` (PASS)
7. **Concurrent Backup Execution Handled Safely**:
   - `aborts cleanly when an existing lock directory is present` (PASS)
8. **Secrets Absent From Captured Output**:
   - `never prints database passwords in stdout or stderr during backup or restore` (PASS)
9. **Default Mode Does Not Drop Schema**:
   - `restoration into a verification database runs without --clean or --if-exists flags` (PASS)

---

## 6. Documented Exclusions & Outstanding Items

As required by the phase safety constraints:
1. **End-to-End Live Restore Against Physical PostgreSQL Cluster**:
   - The local development environment uses `@embedded-postgres` (which bundles `postgres.exe` and `pg_ctl.exe`, but does not bundle `pg_dump.exe` or `pg_restore.exe` on system PATH).
   - Execution against a running physical PostgreSQL instance requires the operator to have PostgreSQL client tools installed (e.g. from the official PostgreSQL Windows installer at `C:\Program Files\PostgreSQL\<version>\bin`).
   - In accordance with the safety instructions, destructive restore was **not** run against the active application database (`waste_management_dev`), and all validation, safety refusal, target identification, confirmation, and checksum paths were verified using isolated test runners.
   - End-to-end restore against a physical staging PostgreSQL instance will be performed during staging environment bring-up once external PostgreSQL client binaries are provisioned.

---

## 7. Final Verdict

# **READY WITH EXCLUSIONS**

The native Windows PowerShell backup and restore scripts (`scripts/db-backup.ps1` and `scripts/db-restore.ps1`) are fully implemented and verified across 19 automated test scenarios. All safety invariants, active-DB overwrite guards, target identification steps, and checksum verifications are enforced. Live end-to-end restore against a physical PostgreSQL instance is documented as an exclusion awaiting staging environment client tool provisioning.
