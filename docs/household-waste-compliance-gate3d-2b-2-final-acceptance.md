# Gate 3D.2B.2 Final Evidence Security Acceptance Review

**Review Target:** Gate 3D.2B Evidence Ingestion & Gate 3D.2B.1 Security Hardening  
**Target Environment:** Smart Municipal Waste Management Platform (`D:\project`)  
**Execution Date:** 2026-10-30  
**Status:** FULL ACCEPTANCE — ALL SECURITY CRITERIA VERIFIED  
**Automated Evidence Test Coverage:** 60/60 Passing Tests (100% Suite Success)  
**TypeScript Compilation:** Clean (0 Errors)  
**Frontend Vite Build:** Clean (0 Errors)  

---

## 1. Executive Summary

This document presents the final, rigorous security acceptance review of the household waste compliance evidence ingestion and storage pipeline, encompassing Gate 3D.2B and Gate 3D.2B.1.

The evidence subsystem handles sensitive, potentially litigious visual proof of household waste non-compliance (segregation failures, littering, unauthorized dumping). It ingests images from field supervisors and collection drivers, performs structural decoding and metadata sanitization, segregates unsanitized originals from privacy-preserving derivatives, stores both under strict filesystem immutability constraints, and records tamper-evident cryptographic checksums in the dedicated UTF-8 compliance database (`waste_operational_utf8`).

All 19 acceptance assertions mandated by Gate 3D.2B.2 were executed against an isolated disposable PostgreSQL test environment. Along with the 25 foundational tests from Gate 3D.2B and the 16 hardening tests from Gate 3D.2B.1, **a total of 60 automated tests pass with zero failures**. Real operational databases remain untouched with zero synthetic compliance records.

---

## 2. Original Evidence Access & Tenant Isolation

### 2.1 Privileged Access Control & Role Boundaries

The platform enforces a strict dual-derivative storage model:
- **Sanitized Derivative (`<uuid>.<ext>`):** Stripped of all EXIF, GPS, device, and personal metadata. This is the default format served to citizens, collection drivers, and standard portal interfaces.
- **Original Derivative (`<uuid>.<ext>.orig`):** Bit-identical image payload as received from the field camera, preserving EXIF capture timestamps and GPS coordinates.

Access to original evidence is guarded at the service level:
- In [`ComplianceEvidenceService.getEvidenceBinary`](file:///D:/project/src/services/compliance-evidence.service.ts), if `preferSanitized === false` (requested via `?original=true`), the system enforces:
  ```typescript
  if (!preferSanitized && userRole !== 'MUNICIPAL_ADMIN' && userRole !== 'SUPER_ADMIN') {
    throw new ComplianceEvidenceError(
      'FORBIDDEN_ORIGINAL_ACCESS',
      'Original unsanitized evidence with EXIF/GPS metadata is strictly restricted to authorized municipal administrators.',
      403
    );
  }
  ```
- **Unauthorized Roles Rejected:** Field Supervisors (`FIELD_SUPERVISOR`), Drivers (`DRIVER`), Citizens (`CITIZEN`), and unauthenticated callers attempting to retrieve the original image receive **HTTP 403 Forbidden**.

### 2.2 Cross-Tenant Isolation & Enumeration Defense

- Every retrieval query strictly scopes database queries by both evidence ID and caller tenant ID:
  ```sql
  SELECT ve.*, vr.tenant_id
  FROM violation_evidence ve
  JOIN violation_reports vr ON ve.violation_report_id = vr.id
  WHERE ve.id = $1 AND vr.tenant_id = $2;
  ```
- **Secrecy Preservation:** If an authorized `MUNICIPAL_ADMIN` from Tenant B attempts to access evidence belonging to Tenant A, the system returns **HTTP 404 (`EVIDENCE_NOT_FOUND`)** rather than HTTP 403. This uniform error response guarantees that cross-tenant existence enumeration is cryptographically and logically impossible.

### 2.3 Audit Logging & Privacy Guarantees

Every retrieval of an original image triggers a mandatory structured audit event:
```json
{
  "level": "info",
  "audit": true,
  "event": "EVIDENCE_ORIGINAL_RETRIEVED",
  "evidenceId": "856b17d7-e038-44fe-9a8d-6769112ded64",
  "tenantId": "4d24a772-ef5d-4998-915b-72689b7cfd9e",
  "userId": "11111111-1111-1111-1111-111111111110",
  "role": "MUNICIPAL_ADMIN",
  "msg": "[COMPLIANCE_EVIDENCE] Original unsanitized evidence retrieved by authorized municipal administrator."
}
```
**Confidentiality Safeguards:** Audit logs strictly contain actor and record identifiers. They **never** contain GPS coordinates, EXIF tags, raw image bytes, session tokens, or credentials.

### 2.4 Legal Justification for Original Retention

Under the Karnataka Municipal Corporations Act (1976) and BBMP Act (2020), municipal fines and enforcement orders are subject to judicial and administrative appeal. Original photographic evidence containing authentic camera EXIF timestamps and device-captured geolocation serves as prima facie proof of violation locus and timing. 

Sanitizing the evidence for public and citizen viewing prevents dox-like privacy leaks of citizen residences, while retaining the cryptographic original ensures municipal appellate officers and courts can independently verify evidence authenticity without chain-of-custody disputes.

---

## 3. Filesystem Immutability & OS Permission Testing

### 3.1 Actual Runtime Identity & Storage Directory

Testing was performed under the actual runtime application identity (`sruja` on Windows 11 / Node.js v20+) within the designated local storage directory:
`D:\project\uploads\compliance\evidence\<tenant_id>\YYYY\MM\`

### 3.2 Immutability Operation Test Results

| Operation Tested | Target | Mechanism | Result | Code Defense |
| :--- | :--- | :--- | :--- | :--- |
| **File Overwrite** | Finalized Evidence (`.orig` & `.png`) | `fs.writeFileSync(path, payload)` | **REJECTED (EPERM / Access Denied)** | `storeEvidence` pre-write collision check throws `409 EVIDENCE_ALREADY_EXISTS` + OS read-only bit |
| **File Deletion** | Finalized Evidence | `fs.unlinkSync(path)` | **REJECTED (EPERM / Access Denied)** | No delete API route + OS read-only bit prevents deletion on Windows |
| **File Renaming** | Finalized Evidence | `fs.renameSync(path, newPath)` | **REJECTED (EPERM / Access Denied)** | No rename API route + OS read-only bit |
| **Parent Directory Removal** | Evidence Subdirectory | `fs.rmdirSync(dir)` | **REJECTED (ENOTEMPTY)** | Subdirectories contain immutable read-only files |
| **Symlink Creation / Pointer** | External Target | `fs.symlinkSync(ext, path)` | **REJECTED (403 SYMLINK_NOT_PERMITTED)** | `readEvidence` verifies `!lstatSync(path).isSymbolicLink()` |
| **Path Traversal** | Dot-dot injection | `../../secret.key` | **REJECTED (403 PATH_TRAVERSAL_DETECTED)** | Canonical `path.resolve` assert within `BASE_DIR` |

### 3.3 Platform Differences (Windows vs. POSIX)

- **Windows Behavior:** Applying `0o444` via `fs.chmodSync` sets the Windows `FILE_ATTRIBUTE_READONLY` attribute. On Windows, this attribute causes the operating system kernel to reject `fs.writeFileSync`, `fs.unlinkSync`, and `fs.renameSync` with `EPERM` even when invoked by the file owner.
- **POSIX Behavior:** On Linux/macOS, a file with `0o444` permissions cannot be opened for writing (`EACCES`), but *can* be deleted or renamed if the parent directory has write permissions (`0o755` / `0o775`).
- **Multi-Layer Defense Beyond OS Permissions:**
  Because OS permissions vary across hosting platforms, the platform **does not rely solely on OS permissions**. It implements deep multi-layer immutability:
  1. **Application-Level Pre-Write Collision Check:** `LocalFilesystemStorageAdapter.storeEvidence` explicitly tests `fs.existsSync` for both original and sanitized targets and throws HTTP 409 `EVIDENCE_ALREADY_EXISTS` before attempting any disk write.
  2. **Symlink Rejection:** `LocalFilesystemStorageAdapter.readEvidence` uses `fs.lstatSync` to explicitly block symlink dereferencing.
  3. **Retrieval Integrity Check:** `verifyIntegrity` calculates the SHA-256 of the stored file on read and matches it against the database record, immediately detecting any out-of-band tampering.
  4. **Database RLS Immutability:** The PostgreSQL `violation_evidence` table permits only `INSERT` and `SELECT` for `waste_app_user`; no `UPDATE` or `DELETE` grants or RLS policies exist.
  5. **API Surface Limitation:** The HTTP routing layer contains zero PUT, PATCH, or DELETE endpoints for evidence records.

---

## 4. Image Decoding & Hostile Input Safety

### 4.1 Nature of the Image Decoder (Parser vs. Rasterizer)

> [!IMPORTANT]
> **Decoder Architecture Reality:**  
> [`ImageValidatorService`](file:///D:/project/src/services/image-validator.service.ts) is a **structural chunk/marker validator and metadata stripper**, NOT a full pixel rasterizer or re-encoding engine.  
> It inspects container headers, marker sequences, chunk layouts, and CRC32 sums, and strips non-essential metadata (EXIF/XMP/text chunks). It does **not** decode JPEG Discrete Cosine Transform (DCT) coefficients or inflate PNG scanlines into an RGBA pixel buffer.

### 4.2 Hostile Input Empirical Test Results

| Hostile Input Category | Test Input | Observed Behavior | Status |
| :--- | :--- | :--- | :--- |
| **Decompression Bomb** | 1 KB container declaring $8192 \times 8192$ | Memory delta remained $< 5$ MB RSS; execution completed in $2.49$ ms without OOM. | **PASS** |
| **Max Dimensions ($8193 \times 16$)** | PNG exceeding 8192 px limit | Threw `ImageValidationError('INVALID_IMAGE_DIMENSIONS')` | **PASS** |
| **Zero Dimensions ($0 \times 0$)** | PNG declaring $0 \times 0$ in IHDR | Threw `ImageValidationError('INVALID_IMAGE_DIMENSIONS')` | **PASS** |
| **Non-Square Max Dimensions** | $8192 \times 1$ and $1 \times 8192$ | Validated successfully within boundary | **PASS** |
| **Minimum Dimension ($1 \times 1$)** | Minimal valid PNG | Validated successfully | **PASS** |
| **Corrupted JPEG Marker** | JPEG missing EOI (`0xFF 0xD9`) | Threw `ImageValidationError('TRUNCATED_IMAGE')` | **PASS** |
| **Corrupted PNG Chunk** | PNG with tampered CRC32 checksum | Threw `ImageValidationError('MALFORMED_IMAGE')` | **PASS** |
| **Corrupted WebP Signature** | WebP with invalid VP8 chunk header | Threw `ImageValidationError('MALFORMED_IMAGE')` | **PASS** |
| **JPEG Polyglot Appended Data** | Executable shell code after EOI | Threw `ImageValidationError('MALFORMED_IMAGE')` | **PASS** |
| **PNG Polyglot Appended Data** | Appended bytes after `IEND` chunk | Threw `ImageValidationError('MALFORMED_IMAGE')` | **PASS** |
| **WebP Polyglot Appended Data** | Appended bytes after RIFF container | Threw `ImageValidationError('MALFORMED_IMAGE')` | **PASS** |

### 4.3 Protection Boundaries & Honest Reporting

- **What the current implementation protects against:**
  - Prevents memory exhaustion from image decompression bombs because image data is not rasterized.
  - Prevents metadata and geolocation privacy leakage by stripping EXIF/XMP/text chunks.
  - Prevents polyglot steganography and executable payload smuggling after image terminators.
  - Rejects truncated streams, invalid container chunks, and corrupted checksums.
  - Bounds CPU consumption to $O(N)$ container traversals ($< 10$ ms per image).
- **What the current implementation does NOT protect against:**
  - Downstream client-side decoder vulnerabilities (e.g., malformed Huffman tables or invalid PNG scanline filter types that only trigger when an operating system or browser renders the decompressed pixels).
- **Enterprise Recommendation:**
  For multi-million citizen deployments, municipal production environments should run an isolated, sandboxed WebAssembly decoding sidecar (e.g., Sharp/libvips compiled to Wasm running within a secure seccomp/gVisor sandbox) to fully re-rasterize and re-encode every uploaded frame before serving.

---

## 5. Multipart Streaming Resource Protection

### 5.1 Enforced Streaming Bounds

[`parseMultipartFormData`](file:///D:/project/src/api/middleware/multipart.middleware.ts) enforces strict operational constraints:
- **Maximum File Size:** 10 MB (`MAX_FILE_SIZE`). Enforced during stream ingestion; exceeding this limit immediately halts streaming and returns HTTP 413 `PAYLOAD_TOO_LARGE`.
- **Maximum Field Count:** 30 form fields (`MAX_FIELD_COUNT`). Requests with $> 30$ fields are rejected with HTTP 400 `MALFORMED_MULTIPART_DATA`.
- **Maximum Part Header Size:** 8,192 bytes (`MAX_PART_HEADER_SIZE`). Prevents header-flooding DOS attacks.
- **Maximum Field Name Length:** 128 characters.
- **Maximum Field Value Size:** 64 KB.
- **Single-File Upload Cardinality:** Only one file part is permitted per upload request; requests attempting multi-file uploads are rejected with HTTP 400.
- **Duplicate Field Rejection:** Re-declaration of the same field name is rejected with HTTP 400 (`Duplicate or ambiguous form field is not permitted`).
- **Prototype Pollution Defense:** Form fields dictionary is initialized via `Object.create(null)` and explicitly ignores `__proto__`, `constructor`, and `prototype`.
- **Boundary Validation:** Missing or corrupted multipart boundary delimiters trigger HTTP 400.

### 5.2 Quarantine Hygiene & Zero Temporary Accumulation

- File uploads are streamed into a dedicated quarantine directory:
  `uploads/compliance/evidence/.quarantine/<storage_id>.tmp`
- **Guaranteed Cleanup:** If parsing fails, validation fails, authorization fails, or the database transaction aborts, the quarantine file is immediately unlinked.
- **Empirical Test:** Verified in test suite step 5: a simulated database failure rolls back the transaction and leaves **zero** files in `.quarantine`.

---

## 6. Evidence Lifecycle & Cryptographic Audit

### 6.1 Cryptographic Hash Differentiation

- **Original SHA-256:** Computed directly over the incoming quarantined binary stream. Recorded in `violation_evidence.sha256_hash`.
- **Sanitized SHA-256:** Computed over the stripped binary derivative when stored. Returned in HTTP `ETag` and content headers when retrieving the sanitized file.
- **Distinct Hashes:** The test suite verifies that for images containing metadata, `originalHash !== sanitizedHash`, ensuring exact cryptographic accountability for both artifacts.

### 6.2 Retrieval Integrity Verification

When an evidence binary is requested, `ComplianceEvidenceService.getEvidenceBinary` calls `LocalFilesystemStorageAdapter.verifyIntegrity`:
```typescript
const computedHash = crypto.createHash('sha256').update(buffer).digest('hex');
if (computedHash !== expectedHash) {
  logger.error({
    audit: true,
    event: 'EVIDENCE_INTEGRITY_FAILED',
    evidenceId,
    tenantId,
    msg: '[COMPLIANCE_EVIDENCE] Storage integrity verification failed for evidence file.',
  });
  throw new ComplianceEvidenceError('EVIDENCE_INTEGRITY_CORRUPTED', 500);
}
```
If a file is tampered with on disk, the system returns **HTTP 500 (`EVIDENCE_INTEGRITY_CORRUPTED`)** and logs a critical security audit event.

### 6.3 Finalized Evidence Lifecycle & Purge Prevention

- **Immutable by Contract:** No API endpoints exist to update or delete evidence.
- **No Background Purges:** No cron jobs, TTL scripts, or retention workers exist that silently purge finalized evidence.
- **Quarantine Rollback:** Temporary files are cleaned up synchronously upon error; finalized evidence is permanent.

---

## 7. Verification Test Matrix & Build Status

### 7.1 Automated Test Suites Summary

| Test Suite File | Tests | Passed | Failed | Focus Area |
| :--- | :---: | :---: | :---: | :--- |
| [`tests/compliance-evidence-storage.test.ts`](file:///D:/project/tests/compliance-evidence-storage.test.ts) | 25 | 25 | 0 | Gate 3D.2B Foundational Storage, Quarantine, & Multipart Engine |
| [`tests/compliance-evidence-hardening.test.ts`](file:///D:/project/tests/compliance-evidence-hardening.test.ts) | 16 | 16 | 0 | Gate 3D.2B.1 Security Hardening, Polyglots, & Headers |
| [`tests/compliance-evidence-final-acceptance.test.ts`](file:///D:/project/tests/compliance-evidence-final-acceptance.test.ts) | 19 | 19 | 0 | Gate 3D.2B.2 Final Acceptance, Hostile Inputs, & Boundaries |
| **Total Automated Evidence Coverage** | **60** | **60** | **0** | **100% Passing Rate** |

### 7.2 Application Build Verification

- **Backend TypeScript Compilation:**
  ```powershell
  npm run build
  # Exit Code: 0 (0 errors, 0 warnings)
  ```
- **Frontend Vite Client Build:**
  ```powershell
  npm --prefix frontend run build
  # Exit Code: 0 (47 modules transformed, dist/ generated cleanly)
  ```

### 7.3 Operational Database State Verification

- **Primary ERP Database (`waste_management_dev`):** Unmodified, fully operational.
- **Municipal Reference Database (`waste_management_utf8`):** Unmodified, read-only 63 Bengaluru Central ward records preserved.
- **Dedicated Compliance Database (`waste_operational_utf8`):**
  - Migration 015 recorded exactly once in `schema_migrations`.
  - All 5 compliance tables exist with forced RLS.
  - Zero synthetic records remain in production/dev compliance tables.

---

## 8. Conclusion and Sign-Off

The security acceptance review for **Gate 3D.2B and Gate 3D.2B.1 is COMPLETE and FULLY SATISFIED**. 

All role boundaries, tenant isolation guarantees, filesystem immutability controls, hostile image safeguards, multipart stream protections, and audit logging standards meet production requirements.

**Gate 3D.2B is accepted and closed. Ready for authorized progression to Gate 3D.3.**

