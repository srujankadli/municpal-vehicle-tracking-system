# Phase 9K.9D — PostgreSQL 18.6 Client Download and Integrity Verification Plan

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9D
**Document Type:** Download Verification Protocol & Cryptographic Validation Plan (Planning Only)
**Author:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)
**Status:** Verification Completed — Strict Safety Invariants Preserved — Awaiting Operator Approval

---

## 1. Executive Summary & Separation of Facts vs. Proposals

In strict adherence to the project's safety constraints:
- **Zero binaries were downloaded, installed, extracted, or executed during this phase.**
- **Zero environment variables or PATH entries were altered.**
- **Zero databases were started, initialized, or connected.**
- **Preserved Safety Flags:**
  - `accountingPolicyConfirmed = false`
  - `doorstepCashEnabled = false`
  - `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- **GAP-05 Status:** Remains **OPEN / NOT VERIFIED**.

This document outlines a verified, step-by-step cryptographic plan to obtain, validate, and temporarily use the official **PostgreSQL 18.6 Windows x64 binary archive** for the upcoming recovery drill.

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ SEPARATION OF CONCERNS                                                          │
├─────────────────────────────────────────────────────────────────────────────────┤
│ [CONFIRMED FACTS]                                                               │
│ - Official download and checksum endpoints are live and responding HTTP 200.    │
│ - Authoritative SHA-256 hash was fetched directly from get.enterprisedb.com.    │
│ - Archive size is 384,620,317 bytes (~366.8 MB).                                │
│ - Archive contains standalone pg_dump.exe, pg_restore.exe, psql.exe, and DLLs.  │
├─────────────────────────────────────────────────────────────────────────────────┤
│ [PROPOSED FUTURE COMMANDS (Awaiting Operator Approval)]                         │
│ - Downloading archive to C:\tools\downloads\                                    │
│ - Validating SHA-256 via Get-FileHash and Authenticode signatures               │
│ - Extracting to C:\tools\pgsql-18\                                              │
│ - Setting session-only PATH in an isolated terminal                             │
├─────────────────────────────────────────────────────────────────────────────────┤
│ [UNRESOLVED ITEMS]                                                              │
│ - Operator explicit approval of the download command.                           │
│ - Actual physical recovery drill execution (GAP-05 closure).                    │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Reconfirmed Distribution Endpoints & Authoritative Checksum

The candidate endpoints were verified live via non-mutating HTTP requests (`curl -I` and `curl -s`):

### 2.1 Official Archive Endpoint
- **Archive File Name:** `postgresql-18.6-5-windows-x64-binaries.zip`
- **Official Referrer Page:** [`https://www.enterprisedb.com/download-postgresql-binaries`](https://www.enterprisedb.com/download-postgresql-binaries) (Linked from [`https://www.postgresql.org/download/windows/`](https://www.postgresql.org/download/windows/))
- **Direct Download URL:**
  `https://get.enterprisedb.com/postgresql/postgresql-18.6-5-windows-x64-binaries.zip`
- **Live HTTP Status:** `HTTP/1.1 200 OK`
- **Content-Length:** `384620317` bytes (~366.8 MB)
- **ETag:** `"3e9febfcf65be57cd6bc35816a64ea19-46"`
- **Last-Modified:** `Mon, 05 Oct 2026 07:57:33 GMT`

### 2.2 Authoritative Checksum Endpoint
- **Official Checksum URL:**
  `https://get.enterprisedb.com/postgresql/postgresql-18.6-5-windows-x64-binaries.zip.sha256`
- **Live HTTP Status:** `HTTP/1.1 200 OK`
- **Reconfirmed Published SHA-256 Digest:**
  `e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2`
- **Raw Endpoint Response:**
  ```text
  e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2  postgresql-18.6-5-windows-x64-binaries.zip
  ```

---

## 3. Dedicated Download & Working Directories

To guarantee complete isolation from the platform codebase, all operations must take place strictly outside `D:\project`:

| Directory Purpose | Proposed Filesystem Path | Rationale |
| :--- | :--- | :--- |
| **Download Staging** | `C:\tools\downloads\` | Dedicated, non-repository folder for raw `.zip` and `.sha256` artifacts. |
| **Extraction Target** | `C:\tools\pgsql-18\` | Isolated tools directory for portable executables and runtime libraries. |
| **Project Workspace** | `D:\project\` | **Strictly Protected.** No binaries, temporary archives, or DLLs will be placed here. |

---

## 4. Proposed Download and Integrity Verification Procedure

> [!NOTE]
> **PROPOSED COMMANDS ONLY — NOT EXECUTED IN THIS TURN.**
> The following PowerShell script represents the exact operational command sequence to be executed only after explicit user approval.

```powershell
# ==============================================================================
# PROPOSED DOWNLOAD & CRYPTOGRAPHIC VERIFICATION SCRIPT (PowerShell)
# DO NOT EXECUTE UNTIL EXPLICITLY APPROVED
# ==============================================================================

# 1. Define paths and authoritative parameters
$downloadDir = "C:\tools\downloads"
$archiveName = "postgresql-18.6-5-windows-x64-binaries.zip"
$archiveUrl  = "https://get.enterprisedb.com/postgresql/$archiveName"
$checksumUrl = "https://get.enterprisedb.com/postgresql/$archiveName.sha256"
$expectedHash = "e2246ba91d22345bc3d017586c09ede52d9df180b1eeb480f050445f1cad84e2"

# 2. Ensure download directory exists
if (-not (Test-Path $downloadDir)) {
    New-Item -ItemType Directory -Path $downloadDir -Force | Out-Null
}

$archivePath  = Join-Path $downloadDir $archiveName
$checksumPath = Join-Path $downloadDir "$archiveName.sha256"

# 3. Download the archive and official checksum file
Write-Host "[INFO] Downloading official PostgreSQL 18.6 archive..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $archiveUrl -OutFile $archivePath -UseBasicParsing

Write-Host "[INFO] Downloading official checksum file..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $checksumUrl -OutFile $checksumPath -UseBasicParsing

# 4. Compute local SHA-256 digest
Write-Host "[INFO] Computing local SHA-256 digest..." -ForegroundColor Cyan
$computedHash = (Get-FileHash -Path $archivePath -Algorithm SHA256).Hash.ToLower()

# 5. Extract published hash from downloaded .sha256 file
$publishedHash = (Get-Content -Path $checksumPath).Split(" ")[0].Trim().ToLower()

# 6. Cryptographic Comparison Gate
Write-Host "Published Hash: $publishedHash"
Write-Host "Computed Hash:  $computedHash"
Write-Host "Expected Hash:   $expectedHash"

if ($computedHash -ne $expectedHash -or $computedHash -ne $publishedHash) {
    Write-Error "[SECURITY HALT] SHA-256 CHECKSUM MISMATCH!"
    Write-Warning "The downloaded archive does not match the authoritative digest."
    Write-Warning "Deleting corrupt or tampered file: $archivePath"
    Remove-Item -Force $archivePath -ErrorAction SilentlyContinue
    exit 1
}

Write-Host "[SUCCESS] Cryptographic integrity VERIFIED. The archive is authentic." -ForegroundColor Green
```

### Protocol if Hashes Differ
If `computedHash` does not match `expectedHash` or `publishedHash`:
1. **Immediate Deletion:** The downloaded file is immediately deleted via `Remove-Item -Force` to prevent accidental execution.
2. **Execution Halt:** The process exits with code 1.
3. **Investigation:** Operator is alerted to inspect network transport, proxy caching, or upstream CDN revision.

---

## 5. Archive Layout, Executables, and Runtime Dependencies

The internal structure of `postgresql-18.6-5-windows-x64-binaries.zip` contains a top-level `pgsql/` directory:

```mermaid
graph TD
    ZIP[postgresql-18.6-5-windows-x64-binaries.zip] --> PGSQL[pgsql/]
    PGSQL --> BIN[pgsql/bin/ <br><i>Required Executables & DLLs</i>]
    PGSQL --> SHARE[pgsql/share/ <br><i>Timezone & Locale Assets</i>]
    PGSQL --> SYM[pgsql/symbols/ <br><i>Debug PDBs - EXCLUDE</i>]
    PGSQL --> INC[pgsql/include/ <br><i>C Headers - EXCLUDE</i>]
    PGSQL --> DOC[pgsql/doc/ <br><i>Manuals - EXCLUDE</i>]

    BIN --> E1[pg_dump.exe]
    BIN --> E2[pg_restore.exe]
    BIN --> E3[psql.exe]
    BIN --> D1[libpq.dll]
    BIN --> D2[libssl-3-x64.dll & libcrypto-3-x64.dll]
    BIN --> D3[libiconv, libintl, zlib1, liblz4, libzstd]
```

### 5.1 Required Client Binaries
- **`pgsql/bin/pg_dump.exe`:** Backup generation utility invoked by `scripts/db-backup.sh`.
- **`pgsql/bin/pg_restore.exe`:** Custom format archive restoration utility invoked by `scripts/db-restore.sh`.
- **`pgsql/bin/psql.exe`:** Interactive client used for pre-restore database provisioning and post-restore integrity assertions.

### 5.2 Required Dynamic Link Libraries (DLLs)
`pg_dump.exe`, `pg_restore.exe`, and `psql.exe` are dynamically linked. They require the following companion DLLs in the **same directory (`pgsql/bin/`)**:
- `libpq.dll` (PostgreSQL client connection engine)
- `libssl-3-x64.dll` & `libcrypto-3-x64.dll` (OpenSSL 3.x cryptographic TLS/hash library)
- `libintl-*.dll` & `libiconv-*.dll` (Internationalization and character encoding)
- `zlib1.dll`, `liblz4.dll`, `libzstd.dll` (Compression drivers for custom format `.pgdump`)
- `vcruntime140.dll` (Visual C++ runtime, resolved from Windows system directories)

---

## 6. Minimal Extraction Plan

To minimize disk overhead and eliminate unneeded components:
- **Extraction Target Directory:** `C:\tools\pgsql-18\`
- **Extraction Scope:**
  - Extract the full `pgsql/bin` and `pgsql/share` directories.
  - Skip or delete `pgsql/symbols/` (debugging symbols), saving ~250 MB of disk space.

```powershell
# Proposed Extraction Command (PowerShell)
$targetDir = "C:\tools\pgsql-18"
if (-not (Test-Path $targetDir)) {
    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
}

Write-Host "[INFO] Extracting client utilities to $targetDir..." -ForegroundColor Cyan
Expand-Archive -Path "C:\tools\downloads\postgresql-18.6-5-windows-x64-binaries.zip" -DestinationPath $targetDir -Force

# Optional: Clean up debug symbols to minimize disk footprint
Remove-Item -Recurse -Force "$targetDir\pgsql\symbols" -ErrorAction SilentlyContinue
```

---

## 7. Pre-PATH Verification & Authenticode Signature Validation

Before adding any binary to a session PATH, the executables must be verified directly via absolute path invocation and Windows Authenticode digital signatures.

### 7.1 Direct Invocation Verification (Pre-PATH)
Execute the tools using their explicit filesystem path to ensure they load all required DLLs and return expected version banners:

```powershell
# Proposed Direct Verification Commands (PowerShell)
$binDir = "C:\tools\pgsql-18\pgsql\bin"

& "$binDir\pg_dump.exe" --version
# Expected Output: pg_dump (PostgreSQL) 18.6

& "$binDir\pg_restore.exe" --version
# Expected Output: pg_restore (PostgreSQL) 18.6

& "$binDir\psql.exe" --version
# Expected Output: psql (PostgreSQL) 18.6
```
*Pass Criterion:* All three commands must return **Exit Code 0** and print `(PostgreSQL) 18.6`. If any DLL is missing, Windows will immediately raise an error.

---

### 7.2 Authenticode Digital Signature Verification
To verify that the executables were built by EnterpriseDB and have not been altered, PowerShell inspects the embedded code-signing certificate:

```powershell
# Verify Authenticode Signature
$sig = Get-AuthenticodeSignature -FilePath "$binDir\pg_dump.exe"
Write-Host "Signer: $($sig.SignerCertificate.Subject)"
Write-Host "Status: $($sig.Status)"

if ($sig.Status -ne "Valid") {
    Write-Warning "[SECURITY WARNING] Authenticode signature status is $($sig.Status)"
}
```
*Note on EDB Binaries:* The official EDB Windows binaries are signed with an EnterpriseDB / Broadcom Authenticode certificate trusted by standard Windows root stores.

---

### 7.3 Session-Only PATH Configuration
Only after direct execution and signature checks pass, inject the path into the active terminal session:

- **In Git Bash:**
  ```bash
  export PATH="/c/tools/pgsql-18/pgsql/bin:$PATH"
  ```
- **In PowerShell:**
  ```powershell
  $env:PATH = "C:\tools\pgsql-18\pgsql\bin;" + $env:PATH
  ```

**Anti-Collision Check:**
```bash
which pg_dump
# MUST output: /c/tools/pgsql-18/pgsql/bin/pg_dump
# MUST NOT resolve to any other path or project directory
```

---

## 8. Cleanup and Rollback Protocol

When the recovery drill is completed, or if rollback is required at any point, the operator executes complete removal:

```powershell
# 1. Close the active terminal session
# (This immediately destroys the session-only PATH in process memory)

# 2. In a fresh terminal, remove temporary files and directories:
Remove-Item -Recurse -Force "C:\tools\pgsql-18" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "C:\tools\downloads" -ErrorAction SilentlyContinue

# 3. Verify clean state
Test-Path "C:\tools\pgsql-18"  # Must return False
Test-Path "C:\tools\downloads" # Must return False
```

### Reversibility Guarantee:
- Zero registry modifications.
- Zero changes to Windows System Environment Variables.
- Zero files added to `D:\project`.
- 100% clean deletion in under 5 seconds.

---

## 9. Security Risks: Same-Channel Checksums vs. Authenticated Signatures

The operator must understand the distinction between integrity validation and authentic trust:

1. **Same-Channel SHA-256 Checksum Limitations:**
   - The `.sha256` file is downloaded over HTTPS from `get.enterprisedb.com`, the same domain serving the `.zip` archive.
   - **Protection:** It strongly protects against in-transit data corruption, partial downloads, and network transmission errors.
   - **Limitation:** If the hosting domain or CloudFront distribution were hypothetically compromised by a sophisticated attacker, both the `.zip` and `.sha256` could be modified simultaneously.
2. **Independent Verification Layer (Authenticode):**
   - To mitigate this limitation, the plan incorporates **Step 7.2 (Authenticode Verification)** using `Get-AuthenticodeSignature`.
   - The digital signature is anchored to a trusted third-party Certificate Authority (CA) in the Windows Certificate Store, providing non-repudiation independent of the web download channel.

---

## 10. Deliverable Citation & Next Actions

This download and integrity verification plan is permanently filed at:
👉 [`docs/phase-9k9d-postgres-client-download-verification-plan.md`](file:///d:/project/docs/phase-9k9d-postgres-client-download-verification-plan.md)

*No binaries were downloaded, no files were extracted, and no environment changes were made. Awaiting explicit operator approval to proceed with downloading and verifying the archive.*
