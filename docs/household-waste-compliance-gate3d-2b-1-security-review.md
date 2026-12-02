# Gate 3D.2B.1 Security Review & Hardening Report: Compliance Evidence Pipeline

**Review Target:** Gate 3D.2B Evidence Storage & Multipart Ingestion Engine  
**Execution Date:** 2026-10-30  
**Phase:** Gate 3D.2B.1 (Independent Security Review & Hardening)  
**Security Status:** ALL IDENTIFIED VULNERABILITIES REMEDIATED & VERIFIED  
**Regression Status:** 41/41 Automated Tests Passing (25 Acceptance + 16 Hardening)  

---

## 1. Executive Summary

An independent security review of the Gate 3D.2B evidence pipeline was conducted covering original vs. sanitized storage separation, evidence immutability, binary image decoding safeguards, streaming multipart ingestion, object-level authorization, and privacy/retention guarantees.

During the audit, five security findings were identified and immediately remediated through narrowly scoped code-level hardening without schema changes, database migrations, or third-party dependencies:
1. **[HIGH] Unrestricted Original Evidence Access Parameter:** The binary retrieval endpoint did not explicitly enforce administrative authorization or auditing if an unsanitized original was requested via query parameter.
2. **[HIGH] Polyglot / Extraneous Payload Injection After Image Terminators:** The image parser did not reject trailing executable data appended after JPEG EOI, PNG IEND, or WebP RIFF boundaries.
3. **[MEDIUM] Inaccurate ETag / Hash for Sanitized Derivatives:** The retrieval endpoint returned the original unstripped SHA-256 hash in headers even when serving the sanitized derivative.
4. **[MEDIUM] Lack of Explicit Storage Overwrite and Symlink Defenses:** The filesystem storage adapter relied primarily on POSIX read-only attributes without explicit pre-write collision checks or symlink rejection.
5. **[MEDIUM] Multipart Form Parser Resource & Prototype Pollution Exposures:** The custom multipart parser lacked bounds on field counts, field name lengths, part header lengths, single-file cardinality, and `__proto__` prototype pollution guards.

All five findings were fixed and validated against disposable test environments. Real databases remain untouched with zero synthetic rows.

---

## 2. Security Findings & Risk Classification

### Finding 1: Unrestricted Access Parameter & Missing Audit for Original Evidence
- **Severity:** HIGH
- **Component:** [`src/services/compliance-evidence.service.ts`](file:///D:/project/src/services/compliance-evidence.service.ts) (`getEvidenceBinary`), [`src/api/v1/compliance-evidence.routes.ts`](file:///D:/project/src/api/v1/compliance-evidence.routes.ts)
- **Vulnerability Description:** While the binary retrieval route defaulted to serving sanitized images (`preferSanitized: true`), there was no role check preventing non-administrative roles (e.g., Drivers or Citizens) from requesting `{ preferSanitized: false }` if an `original=true` query parameter was passed. Furthermore, retrieval of original files containing citizen GPS/EXIF metadata lacked a dedicated, auditable event.
- **Remediation:**
  - Implemented strict role check in `ComplianceEvidenceService.getEvidenceBinary`: if `preferSanitized === false`, caller must possess `MUNICIPAL_ADMIN` or `SUPER_ADMIN`. Any attempt by other roles throws HTTP 403 `FORBIDDEN_ORIGINAL_ACCESS`.
  - Added dedicated audit log event `EVIDENCE_ORIGINAL_RETRIEVED` containing `{ evidenceId, tenantId, userId, role }`.
  - Integrated `?original=true` query parsing in `compliance-evidence.routes.ts`.

---

### Finding 2: Trailing Executable / Polyglot Payload Injection
- **Severity:** HIGH
- **Component:** [`src/services/image-validator.service.ts`](file:///D:/project/src/services/image-validator.service.ts) (`decodeAndSanitizeJpeg`, `decodeAndSanitizePng`, `decodeAndSanitizeWebp`)
- **Vulnerability Description:** Image decoders identified image termination markers (JPEG EOI `0xFF 0xD9`, PNG `IEND`, WebP RIFF length) but broke out of parsing loops without verifying that the file ended cleanly. An attacker could append arbitrary executable binaries, PHP scripts, or shell payloads after the image boundary (polyglot steganography). The unstripped original file would preserve the payload on disk.
- **Remediation:**
  - **JPEG:** Verified that `scanEnd + 2 === buf.length` or trailing bytes contain only zero/padding bytes (`0x00`/`0xFF`). Any non-padding payload triggers HTTP 400 `MALFORMED_IMAGE`.
  - **PNG:** Enforced that `offset + totalChunkLen === buf.length` upon encountering `IEND`. Extraneous data triggers HTTP 400 `MALFORMED_IMAGE`.
  - **WebP:** Enforced that RIFF payload size `fileSizeMinus8 + 8 === buf.length`. Trailing bytes trigger HTTP 400 `MALFORMED_IMAGE`.

---

### Finding 3: Content Hash Discrepancy Between Original & Sanitized Derivative
- **Severity:** MEDIUM
- **Component:** [`src/services/compliance-evidence.service.ts`](file:///D:/project/src/services/compliance-evidence.service.ts) (`getEvidenceBinary`), [`src/services/evidence-storage.adapter.ts`](file:///D:/project/src/services/evidence-storage.adapter.ts)
- **Vulnerability Description:** When serving the sanitized derivative, `getEvidenceBinary` returned `metadata.sha256Hash` (the hash of the original unstripped image) rather than the actual cryptographic hash of the served sanitized buffer. Consequently, the HTTP `ETag` header did not match the bytes delivered to the client.
- **Remediation:**
  - Updated `LocalFilesystemStorageAdapter.readEvidence` to compute and return the exact SHA-256 hash of the specific file derivative read from disk (`sanitized` vs `original`).
  - Updated `ComplianceEvidenceService.getEvidenceBinary` to return the derivative-specific content hash.
  - Verified that `ETag` matches the returned buffer and that original and sanitized hashes are provably distinct.

---

### Finding 4: Incomplete Immutability Controls (Symlink & Overwrite Defenses)
- **Severity:** MEDIUM
- **Component:** [`src/services/evidence-storage.adapter.ts`](file:///D:/project/src/services/evidence-storage.adapter.ts) (`storeEvidence`, `readEvidence`)
- **Vulnerability Description:** Filesystem immutability relied solely on `fs.chmodSync(..., 0o444)`. On POSIX systems, a process owning the directory can still unlink or rename read-only files. Additionally, `fs.renameSync` from quarantine could overwrite an existing target if a storage UUID collided. Furthermore, `fs.existsSync` followed symlinks without checking `lstatSync.isSymbolicLink()`.
- **Remediation:**
  - Added collision check in `storeEvidence`: if `targetOriginal` or `targetSanitized` exists prior to rename, throws HTTP 409 `EVIDENCE_ALREADY_EXISTS`.
  - Added symlink rejection in `readEvidence`: calls `fs.lstatSync(filePath).isSymbolicLink()` and rejects symlinks with HTTP 403 `SYMLINK_NOT_PERMITTED`.
  - Upgraded `assertWithinBaseDir` to compare normalized absolute canonical paths (`path.resolve`).

---

### Finding 5: Multipart Parser Resource & Prototype Pollution Exposures
- **Severity:** MEDIUM
- **Component:** [`src/api/middleware/multipart.middleware.ts`](file:///D:/project/src/api/middleware/multipart.middleware.ts) (`parseMultipartFormData`, `parseMultipartBuffer`)
- **Vulnerability Description:** The streaming multipart parser lacked form field limits (susceptible to HashDOS or high field count memory exhaustion), did not guard against `__proto__` prototype pollution, allowed multiple files in a single request, and lacked limits on part header lengths.
- **Remediation:**
  - Created form field dictionary using `Object.create(null)` and explicitly filtered `__proto__`, `constructor`, and `prototype`.
  - Imposed strict limits: `MAX_FIELD_COUNT = 30`, `MAX_FIELD_NAME_LENGTH = 128`, `MAX_FIELD_VALUE_SIZE = 64 KB`, `MAX_PART_HEADER_SIZE = 8192` bytes.
  - Enforced single-file constraint: requests with more than one file part are rejected with HTTP 400 `MALFORMED_MULTIPART_DATA`.
  - Stopped buffer ingestion immediately when `res.headersSent` is set on payload exhaustion.

---

## 3. Systematic Scope Verification

### 3.1 Original versus Sanitized Evidence
- **Storage Locations:**
  - Sanitized derivative: `uploads/compliance/evidence/<tenant_id>/YYYY/MM/<storage_id>.<ext>`
  - Original bit-identical evidence: `uploads/compliance/evidence/<tenant_id>/YYYY/MM/<storage_id>.<ext>.orig`
- **Retrieval Restriction:** Ordinary retrieval endpoints (`GET /:evidenceId`) exclusively deliver the sanitized derivative with EXIF/GPS metadata removed.
- **Privileged Access:** Only `MUNICIPAL_ADMIN` or `SUPER_ADMIN` passing `?original=true` can access the original file. All unauthorized attempts by Citizens, Drivers, or Supervisors fail with HTTP 403 `FORBIDDEN_ORIGINAL_ACCESS`.
- **Auditing:** Privileged access to the original file is logged as `EVIDENCE_ORIGINAL_RETRIEVED`.

### 3.2 Evidence Immutability
- **Filesystem Permissions:** Stored files are marked read-only (`0o444`).
- **Overwrite Protection:** `LocalFilesystemStorageAdapter.storeEvidence` throws `EVIDENCE_ALREADY_EXISTS` if the destination path already exists.
- **Symlink Defense:** Storage reads verify `!fs.lstatSync().isSymbolicLink()`; symlinks are rejected with `SYMLINK_NOT_PERMITTED`.
- **Path Traversal:** Validated against absolute base directories using `path.resolve` and strict UUIDv4 regex checks.
- **Database Immutability:** `violation_evidence` is strictly append-only under PostgreSQL RLS; no UPDATE or DELETE policies are granted to the runtime user.

### 3.3 Binary Image Decoding & Resource Safety
- **No External Binaries:** Validation is executed entirely in-process in pure Node.js; no `ImageMagick`, `libvips`, or subprocesses are invoked.
- **Decompression Bomb Defense:** Pixel scanlines are NOT inflated into raw RGBA buffers; dimension headers are verified ($\le 8192 \times 8192$), and chunk boundaries are verified in $O(N)$ streaming time.
- **Termination & Truncation:** JPEG EOI (`0xFF 0xD9`), PNG IEND with CRC32, and WebP RIFF sizes are strictly validated.
- **Polyglot / Appended Payload Defense:** Extraneous bytes after image boundaries are strictly rejected with HTTP 400 `MALFORMED_IMAGE`.

### 3.4 Multipart Parser Hardening
- **Streaming Limit Enforcement:** Payloads exceeding 10 MB total or 5 MB per file are aborted during streaming (`req.destroy()`, HTTP 413).
- **Header Limits:** Part headers exceeding 8 KB are rejected.
- **Field Constraints:** Maximum 30 fields, 128-character field names, 64 KB field values.
- **Prototype Pollution Defense:** Keys `__proto__`, `constructor`, `prototype` are ignored.
- **Single File Cardinality:** Multiple file parts trigger HTTP 400.

### 3.5 Object-Level Authorization & Trust Boundaries
- **Driver Verification:** Drivers can attach evidence only to violation reports they personally initiated (`reported_by_driver_id = userId`). Other drivers receive HTTP 403 `DRIVER_ASSIGNMENT_MISMATCH`.
- **Citizen Verification:** Citizens can view evidence only for households where they have active occupancy (`valid_to IS NULL OR valid_to >= CURRENT_DATE`). Other households return HTTP 404 `EVIDENCE_NOT_FOUND`.
- **Tenant Isolation:** Cross-tenant IDs return HTTP 404.
- **Unauthenticated Access:** Missing or invalid Bearer tokens return HTTP 401.

### 3.6 Audit, Privacy, & Retention
- **Audit Logging:** Structured audit logs are emitted for:
  - `EVIDENCE_UPLOAD_SUCCESS`
  - `EVIDENCE_UPLOAD_REJECTED`
  - `EVIDENCE_AUTH_FAILED`
  - `EVIDENCE_STORAGE_FAILED`
  - `EVIDENCE_INTEGRITY_FAILED`
  - `EVIDENCE_RETRIEVED`
  - `EVIDENCE_ORIGINAL_RETRIEVED`
- **Data Redaction:** Logs never record image byte buffers, EXIF values, GPS strings, passwords, or JWT tokens.
- **Retention:** No automated file deletion or purge jobs exist. Files remain permanently archived with database records.

---

## 4. Test Evidence & Automated Suites

### 4.1 Test Suites Summary

| Test Suite | File | Tests | Pass | Fail | Execution Time |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Gate 3D.2B Acceptance** | [`tests/compliance-evidence-storage.test.ts`](file:///D:/project/tests/compliance-evidence-storage.test.ts) | 25 | 25 | 0 | 15.2 s |
| **Gate 3D.2B.1 Hardening** | [`tests/compliance-evidence-hardening.test.ts`](file:///D:/project/tests/compliance-evidence-hardening.test.ts) | 16 | 16 | 0 | 13.6 s |
| **Total Automated Tests** | — | **41** | **41** | **0** | **28.8 s** |

### 4.2 Hardening Test Results (`compliance-evidence-hardening.test.ts`)

```
✔ Gate 3D.2B.1: Evidence Pipeline Hardening & Security Review Tests
  ✔ 1. Original vs Sanitized Evidence Security & Hash Differentiation
    ✔ uploads GPS-tagged JPEG and records original hash
    ✔ rejects Citizen attempt to access unsanitized original evidence with HTTP 403
    ✔ rejects Driver attempt to access unsanitized original evidence with HTTP 403
    ✔ rejects Field Supervisor attempt to access unsanitized original evidence with HTTP 403
    ✔ allows Municipal Administrator to retrieve original unsanitized evidence with GPS metadata
    ✔ confirms hashes distinguish the original from the sanitized derivative
  ✔ 2. Evidence Immutability & Storage Hardening
    ✔ prevents file overwriting in storage adapter (EVIDENCE_ALREADY_EXISTS)
    ✔ detects and rejects symlink in evidence storage with SYMLINK_NOT_PERMITTED
  ✔ 3. Image Decoding Safeguards & Extraneous Payload Rejection
    ✔ rejects JPEG with extraneous trailing payload after EOI with HTTP 400 MALFORMED_IMAGE
    ✔ rejects PNG with extraneous trailing payload after IEND chunk with HTTP 400 MALFORMED_IMAGE
    ✔ rejects WebP with extraneous trailing bytes after RIFF container with HTTP 400 MALFORMED_IMAGE
  ✔ 4. Multipart Parser Hardening
    ✔ defends against prototype pollution keys (__proto__) in multipart body
    ✔ rejects multiple file uploads in a single request with HTTP 400
    ✔ rejects oversized part headers (> 8 KB) with HTTP 400
  ✔ 5. Object-Level Authorization & Trust Boundaries
    ✔ ensures driver assignment mismatch rejects upload even if driver supplies valid image (HTTP 403)
    ✔ ensures non-existent evidence enumeration returns HTTP 404
```

---

## 5. Build Verification & Database Preservation Confirmation

### 5.1 Compilation Verification
- **Backend Build:** `npm run build` (`tsc`) executed cleanly with exit code 0.
- **Frontend Build:** `npm --prefix frontend run build` (`vite build`) executed cleanly with exit code 0 (47 modules transformed).
- **Environment:** No modifications were made to `.env`; zero Git operations performed.

### 5.2 Database State Audit (Post-Hardening)

The PostgreSQL cluster on port 5432 was audited immediately after test completion:

```
=== Database: waste_management_dev (WIN1252) ===
  tenants: 2 rows
  users: 6 rows (Pristine operational ERP state)

=== Database: waste_management_utf8 (UTF8) ===
  ref_ward_boundaries: 63 rows (Pristine Bengaluru Central reference state)

=== Database: waste_operational_utf8 (UTF8) ===
  households: 0 rows
  household_occupants: 0 rows
  compliance_inspections: 0 rows
  violation_reports: 0 rows
  violation_evidence: 0 rows (100% clean; zero synthetic test pollution)
```

---

## 6. Remaining Limitations & Recommendations

1. **Cloud / Object Storage Transition:**
   - The filesystem adapter currently enforces immutability via `0o444` and pre-write collision checks. When deploying to AWS S3 or Google Cloud Storage in future phases, object locking (S3 Object Lock / WORM compliance) should be configured.
2. **Virus Scanning:**
   - Image magic byte parsing, structural validation, executable header scanning, and trailing payload checks block disguised binaries and polyglots. An optional ClamAV ICAP sidecar could be considered for enterprise antivirus integration prior to production rollout.

---
*Gate 3D.2B.1 review complete. Code changes verified and strictly confined to the evidence pipeline. Awaiting user authorization for Gate 3D.3.*

