# Phase 9K.9E — PostgreSQL Client Tools Installation & Verification Report

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9E
**Execution Context:** Windows 11 x64 (Portable Tooling Setup)
**Status:** Verification & Extraction Completed Successfully — Awaiting Operator Review

---

## 1. Executive Summary & Safety Invariants

In accordance with operator authorization and strict safety constraints:
- **Download & Verification:** The official PostgreSQL 18.6 Windows x64 binary archive was downloaded and cryptographically verified against the official published SHA-256 digest before extraction.
- **Isolated Extraction:** Extracted to `C:\tools\pgsql-18\` outside `D:\project`. No existing files or directories were overwritten.
- **Executable Validation:** `pg_dump.exe`, `pg_restore.exe`, and `psql.exe` were invoked with explicit paths using `--version`. All three succeeded with exit code 0 and reported `PostgreSQL 18.6`.
- **System Invariants:**
  - **Zero PATH modifications:** System and user PATH variables remain completely untouched.
  - **Zero database operations:** No database was initialized, started, stopped, or contacted.
  - **Zero backup/restore runs:** Neither `scripts/db-backup.sh` nor `scripts/db-restore.sh` was executed.
  - **Zero source changes:** Application code, tests, migrations, and project configuration remain unchanged.
- **Preserved Governance Flags:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- **GAP-05 Status:** Remains **OPEN / NOT VERIFIED** (awaiting subsequent controlled recovery drill phase).

---

## 2. Preflight Check Results

Executed prior to any filesystem modification:

| Check Category | Inspection Target | Result / Evidence |
| :--- | :--- | :--- |
| **Operating System** | System Architecture | Windows 11 Home Single Language (Build: 26300), 64-bit OS, 64-bit Process |
| **Download Staging Collision** | `C:\tools\downloads` | Did not exist (no collision risk) |
| **Extraction Directory Collision** | `C:\tools\pgsql-18` | Did not exist (no collision risk) |
| **Disk Space Availability** | Drive `C:` | **Used:** 303.75 GB, **Free:** 137.69 GB (abundant for ~367 MB zip and ~1.5 GB extracted tree) |
| **Archive Endpoint Reachability** | `https://get.enterprisedb.com/...zip` | HTTP HEAD: `200 OK`, `Content-Length: 384620317` bytes |
| **Checksum Endpoint Reachability** | `https://get.enterprisedb.com/...sha256` | HTTP GET: `200 OK`, content returned successfully |
| **Session PATH Audit** | Baseline Environment | Baseline PATH length recorded (923 chars); read-only verification |

---

## 3. Official Artifact & Cryptographic Integrity Verification

### 3.1 Endpoints
- **Archive URL:** `https://get.enterprisedb.com/postgresql/postgresql-18.6-5-windows-x64-binaries.zip`
- **Checksum URL:** `https://get.enterprisedb.com/postgresql/postgresql-18.6-5-windows-x64-binaries.zip.sha256`

### 3.2 Download Execution & Size
- **Local Download Path:** `C:\tools\downloads\postgresql-18.6-5-windows-x64-binaries.zip`
- **Download Utility:** `curl.exe` (Windows System32)
- **Exit Code:** `0` (completed in 164.11 seconds)
- **Local File Size:** `384,620,317` bytes (366.8 MB) — exact match with remote `Content-Length`.

### 3.3 Cryptographic Hash Comparison
- **Official Published Checksum (Remote):**
  `e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2`
- **Locally Computed Checksum (`Get-FileHash -Algorithm SHA256`):**
  `e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2`
- **Comparison Result:**
  `MATCH = TRUE (EXACT MATCH)`

> [!NOTE]
> **Trust Limitation Disclosure:** The SHA-256 digest was retrieved from the same distribution host (`get.enterprisedb.com`) over TLS/HTTPS. While this guarantees transport integrity and protects against accidental corruption or man-in-the-middle tampering during transit, it does not constitute an independent third-party cryptographic signature.

---

## 4. Archive Inspection & Safe Extraction

### 4.1 In-Memory Pre-Extraction Inspection
Prior to extraction, the archive contents were inspected via `[System.IO.Compression.ZipFile]::OpenRead`:
- **Total Archive Entries:** 22,098 entries
- **Required Executables Found:**
  - `pgsql/bin/pg_dump.exe` (uncompressed size: 633,344 bytes)
  - `pgsql/bin/pg_restore.exe` (uncompressed size: 379,904 bytes)
  - `pgsql/bin/psql.exe` (uncompressed size: 653,824 bytes)
- **Runtime Dependency DLLs in `pgsql/bin/`:** 29 companion libraries present (including ICU 77, OpenSSL 3.x `libcrypto-3-x64.dll`, `libcurl.dll`, `libiconv-2.dll`, `libecpg.dll`, etc.).
- **Evaluation:** Archive layout conforms completely to standard EnterpriseDB portable package layout. Zero required binaries were missing.

### 4.2 Safe Extraction
- **Destination:** `C:\tools\pgsql-18\`
- **Isolation:** Completely outside `D:\project`.
- **Extraction Time:** 34.09 seconds.
- **Collision Check:** Target directory was created fresh; no pre-existing files were modified or overwritten.

### 4.3 Authenticode Code Signature Check
Inspection via `Get-AuthenticodeSignature` on the extracted executables returned:
```text
Path          : C:\tools\pgsql-18\pgsql\bin\pg_dump.exe
Status        : NotSigned

Path          : C:\tools\pgsql-18\pgsql\bin\pg_restore.exe
Status        : NotSigned

Path          : C:\tools\pgsql-18\pgsql\bin\psql.exe
Status        : NotSigned
```
*Finding:* EnterpriseDB community zip distribution archives contain unsigned portable PE binaries. Verification relies solely on the publisher's HTTPS TLS certificate and SHA-256 hash match.

---

## 5. Client Utility Executable Verification

Each client utility was tested individually using its explicit absolute path with the `--version` parameter:

### 5.1 Test Results

| Utility | Invocation Command | Exit Code | Stdout Output | Stderr | Status |
| :--- | :--- | :---: | :--- | :---: | :---: |
| **`pg_dump`** | `C:\tools\pgsql-18\pgsql\bin\pg_dump.exe --version` | `0` | `pg_dump (PostgreSQL) 18.6` | *None* | **PASS** |
| **`pg_restore`** | `C:\tools\pgsql-18\pgsql\bin\pg_restore.exe --version` | `0` | `pg_restore (PostgreSQL) 18.6` | *None* | **PASS** |
| **`psql`** | `C:\tools\pgsql-18\pgsql\bin\psql.exe --version` | `0` | `psql (PostgreSQL) 18.6` | *None* | **PASS** |

### 5.2 Dynamic Dependency Resolution
- All three binaries launched without runtime errors.
- Dynamic DLL resolution succeeded natively because all 29 companion DLLs reside in the same directory (`C:\tools\pgsql-18\pgsql\bin\`).
- No system-wide Visual C++ Redistributable or OpenSSL installation errors occurred.

---

## 6. Audit of Invariants & System Integrity

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ SYSTEM INVARIANT AUDIT                                                          │
├─────────────────────────────────────────────────────────────────────────────────┤
│ [PASS] System PATH modified?              NO (unaltered)                        │
│ [PASS] User PATH modified?                NO (unaltered)                        │
│ [PASS] Windows registry touched?          NO (unaltered)                        │
│ [PASS] Database service started/stopped?  NO (zero db interaction)              │
│ [PASS] Backup/restore scripts executed?   NO (zero script execution)            │
│ [PASS] Project files altered?             NO (D:\project tree strictly intact)  │
│ [PASS] accountingPolicyConfirmed?         false (preserved)                     │
│ [PASS] doorstepCashEnabled?               false (preserved)                     │
│ [PASS] PAYMENT_DEFAULT_PROVIDER?          MOCK_GATEWAY (preserved)              │
│ [PASS] GAP-05 Status?                     OPEN / NOT VERIFIED (preserved)       │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## 7. Operational Readiness & Next Steps

The client tooling prerequisite for the operational recovery drill is now completely satisfied:
- Portable PostgreSQL 18.6 utilities (`pg_dump`, `pg_restore`, `psql`) are ready in `C:\tools\pgsql-18\pgsql\bin\`.
- They match the PostgreSQL 18.4 embedded server engine, preventing the `pg_dump: error: server version mismatch` failure identified in Phase 9K.9A.
- They can be referenced either via absolute path or via a session-scoped `export PATH="/c/tools/pgsql-18/pgsql/bin:$PATH"` inside a dedicated Git Bash terminal without modifying the system environment.

### Recommended Next Milestone: Phase 9K.9F (Controlled Recovery Drill)
1. Launch disposable PostgreSQL test instance (e.g., port 5433).
2. Execute backup script: `./scripts/db-backup.sh`.
3. Verify backup checksum file generation.
4. Execute restore script against isolated verification target (`waste_restore_verify_<timestamp>`): `./scripts/db-restore.sh`.
5. Execute post-restore consistency checks (ledger balance, table count, RLS enabled).
6. Document verification evidence and close GAP-05.
7. Teardown temporary database and cleanup `C:\tools\` if desired.
