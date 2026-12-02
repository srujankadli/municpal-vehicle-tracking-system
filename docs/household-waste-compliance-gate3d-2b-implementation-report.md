# Gate 3D.2B Implementation Report: Secure Evidence Storage & Local Multipart Ingestion Engine

**Status:** COMPLETED & VERIFIED  
**Date:** 2026-10-30  
**Phase:** Gate 3D.2B (Household Waste Compliance — Secure Local Storage & Ingestion)  
**Database Target:** `waste_operational_utf8` (PostgreSQL 16+, UTF-8, Forced RLS)  
**Storage Architecture:** Local-First Isolated Filesystem (`IEvidenceStorageAdapter`)  
**Test Suite:** `tests/compliance-evidence-storage.test.ts` (25/25 Tests Passing)  

---

## 1. Executive Summary

In Gate 3D.2B, a secure, local-first evidence storage engine and zero-external-dependency streaming multipart ingestion pipeline were implemented for the Smart Municipal Waste Management Platform. The architecture adheres to all preservation and security constraints:

1. **Zero Database Drift:** Preserved `waste_management_dev` (WIN1252 operational ERP), `waste_management_utf8` (read-only reference), and `waste_operational_utf8` (dedicated compliance database). No new SQL migrations were introduced; the existing Migration 015 schema was utilized as approved.
2. **Local-First Isolated Storage:** Evidence is stored outside publicly served web directories in tenant-partitioned directory hierarchies (`uploads/compliance/evidence/<tenant_id>/YYYY/MM/<storage_id>.<ext>`) with POSIX read-only permissions (`0o444`), randomized UUIDs (zero client filename leakage), and strict anti-traversal validation.
3. **Deep Validation & Memory Safety:** Image payloads are validated in-process using pure Node.js binary decoding (magic bytes, structural marker verification, SOF/IHDR/VP8 dimension extraction, truncation defense, and disguised executable detection for PE/ELF/Mach-O/scripts) without spawning external subprocesses or vulnerable third-party parsers.
4. **Metadata Sanitization:** EXIF and GPS markers are stripped from JPEG (`APP1`), PNG (`tEXt`/`zTXt`/`iTXt`/`eXIf`), and WebP (`EXIF`/`XMP `) derivatives while preserving raw byte-level SHA-256 integrity of the original evidence.
5. **Atomic Promotion Workflow:** Uploads are written to `.quarantine/`, validated, checksummed, sanitized, and promoted via atomic rename (`fs.renameSync`). On any validation or database failure, quarantine artifacts are purged.
6. **Authorization & Forced RLS:** Integrated with the dedicated UTF-8 compliance connection pool (`withComplianceTransaction`) enforcing transaction-local context (`app.current_tenant_id`, `app.current_user_id`, `app.current_user_role`) and multi-tenant forced RLS across Driver, Citizen, Field Supervisor, and Municipal Admin roles.

---

## 2. Evidence Storage Architecture & Directory Layout

### 2.1 Filesystem Layout

Evidence files are saved to an isolated base path specified by configuration (`COMPLIANCE_EVIDENCE_STORAGE_DIR`, defaulting to `uploads/compliance/evidence` outside `frontend/` and Express public static middleware):

```
uploads/compliance/evidence/
├── .quarantine/                                 # Ephemeral unvalidated upload staging
│   ├── .staging-orig-<uuid>.tmp                # Unsanitized original payload
│   └── .staging-san-<uuid>.tmp                 # Sanitized derivative payload
└── <tenant_id>/                                # Tenant UUID partition (e.g. 1b9028f0-...)
    └── 2026/                                   # Calendar year
        └── 10/                                 # Calendar month
            ├── <storage_uuid>.jpg              # Sanitized derivative (public/citizen serving)
            ├── <storage_uuid>.jpg.orig         # Original bit-identical evidence (audit/legal)
            ├── <storage_uuid>.png
            ├── <storage_uuid>.png.orig
            ├── <storage_uuid>.webp
            └── <storage_uuid>.webp.orig
```

### 2.2 Storage Identifier Scheme

- Filesystem file basenames use cryptographically random UUIDv4 identifiers generated server-side.
- Client filenames (e.g. `IMG_20261030_123456.jpg` or malicious payloads like `../../etc/passwd`) are discarded immediately.
- Canonical storage URIs adhere to the standard scheme:  
  `local://<tenant_id>/<YYYY>/<MM>/<storage_uuid>.<extension>`
- All filesystem components are enforced to match strict regex rules:
  - Tenant ID: `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`
  - Storage ID: `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`
  - Year: `^\d{4}$`
  - Month: `^\d{2}$`
  - Extension: `^(jpg|png|webp)$`

### 2.3 Provider-Neutral Storage Adapter (`IEvidenceStorageAdapter`)

The storage subsystem is abstracted behind `IEvidenceStorageAdapter` in [`src/services/evidence-storage.adapter.ts`](file:///D:/project/src/services/evidence-storage.adapter.ts):

```typescript
export interface StoreEvidenceOptions {
  tenantId: string;
  storageId: string;
  extension: 'jpg' | 'png' | 'webp';
  originalBuffer: Buffer;
  sanitizedBuffer: Buffer;
}

export interface StoredEvidenceResult {
  storageUri: string;
  relativeFilePath: string;
  sanitizedSizeBytes: number;
  originalSizeBytes: number;
}

export interface ReadEvidenceResult {
  buffer: Buffer;
  fileSizeBytes: number;
}

export interface IEvidenceStorageAdapter {
  storeEvidence(options: StoreEvidenceOptions): Promise<StoredEvidenceResult>;
  readEvidence(storageUri: string, tenantId: string, options?: { readOriginal?: boolean }): Promise<ReadEvidenceResult>;
  verifyIntegrity(storageUri: string, tenantId: string, expectedOriginalSha256: string): Promise<boolean>;
  deleteEvidence(storageUri: string, tenantId: string): Promise<void>;
}
```

Implementation notes for `LocalFilesystemStorageAdapter`:
- `assertWithinBaseDir(resolvedPath)` guarantees that the target path resolves within the configured storage directory using `path.relative`.
- `chmodSync(0o444)` sets immutable read-only permissions on stored files.
- `verifyIntegrity` reads the `.orig` file, recomputes SHA-256 via `node:crypto`, and validates matching against the database record before returning image streams.

---

## 3. Streaming Multipart Ingestion & Pure Node.js Binary Validation

### 3.1 Streaming Multipart Parser (`multipart.middleware.ts`)

- Implemented in [`src/api/middleware/multipart.middleware.ts`](file:///D:/project/src/api/middleware/multipart.middleware.ts) with zero external npm dependencies.
- Parses `multipart/form-data` streams using binary boundary searching (`Buffer.indexOf`).
- Enforces hard limits:
  - Total payload limit: 10 MB (`MAX_TOTAL_BODY_BYTES`)
  - Single file upload limit: 5 MB (`maxEvidenceSizeBytes: 5242880`)
  - Exceeding size triggers immediate abort and HTTP 413 `FILE_TOO_LARGE`.
- Extracts text fields (`violationReportId`, `notes`, `latitude`, `longitude`, `accuracyMeters`) and populates `req.file` with `{ filename, fieldname, encoding, mimetype, buffer, size }`.

### 3.2 Magic Bytes and Format Signature Detection

`ImageValidatorService` in [`src/services/image-validator.service.ts`](file:///D:/project/src/services/image-validator.service.ts) verifies header signatures before any decoding:

| Format | Magic Bytes / Header Signature | Offset | Validation Rules |
| :--- | :--- | :--- | :--- |
| **JPEG** | `0xFF 0xD8 0xFF` | 0 | SOI followed by valid marker (`0xE0..0xEF`, `0xDB`, `0xC0..0xC2`) |
| **PNG** | `0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A` | 0 | 8-byte PNG signature; first chunk must be `IHDR` (length 13) |
| **WebP** | `RIFF` (0..3) + `WEBP` (8..11) | 0, 8 | Formats `VP8 ` (lossy), `VP8L` (lossless), or `VP8X` (extended) |

### 3.3 Disguised Executable Defense

Before parsing, image buffers are scanned against known executable signatures:
- **DOS/Windows PE Executable:** `MZ` (`0x4D 0x5A`)
- **Linux ELF Executable:** `0x7F 'E' 'L' 'F'` (`0x7F 0x45 0x4C 0x46`)
- **macOS Mach-O Executable:** `0xFE 0xED 0xFA 0xCE`, `0xFE 0xED 0xFA 0xCF`, `0xCE 0xFA 0xED 0xFE`, `0xCF 0xFA 0xED 0xFE`, `0xCA 0xFE 0xBA 0xBE`
- **Shell / Script Shebang:** `#!` (`0x23 0x21`)
- Any match throws `DISGUISED_EXECUTABLE` with HTTP 400.

### 3.4 Dimension Bounds and Truncation Checks

| Check | Requirement | Enforcement Mechanism |
| :--- | :--- | :--- |
| **Maximum Dimensions** | Width & Height $\le 8192 \times 8192$ px | JPEG: SOF0/SOF2 width/height; PNG: IHDR width/height; WebP: VP8/VP8L/VP8X width/height. Exceeding throws `INVALID_IMAGE_DIMENSIONS` (HTTP 400). |
| **Minimum Dimensions** | Width & Height $\ge 1 \times 1$ px | Zero dimensions throw `INVALID_IMAGE_DIMENSIONS`. |
| **JPEG Truncation** | Terminated with EOI | Scans backward for `0xFF 0xD9`. Missing EOI throws `TRUNCATED_IMAGE` (HTTP 400). |
| **PNG Truncation** | Terminated with `IEND` chunk | Verifies `IEND` chunk and 32-bit CRC. Missing chunk throws `TRUNCATED_IMAGE`. |
| **WebP Truncation** | Complete RIFF payload | Verifies file length matches `RIFF` header chunk size $+ 8$. Missing bytes throws `TRUNCATED_IMAGE`. |

---

## 4. Metadata Sanitization & EXIF/GPS Stripping

To protect citizen and driver privacy, EXIF and GPS coordinates embedded by mobile phone camera hardware are stripped before evidence is made available for viewing:

1. **JPEG Stripping:**
   - Traverses JPEG markers sequentially (`0xFF 0xE0` through `0xFF 0xFE`).
   - Drops `0xFF 0xE1` (`APP1` EXIF/XMP).
   - Retains essential tables: `0xFF 0xDB` (DQT), `0xFF 0xC4` (DHT), `0xFF 0xC0`/`0xC2` (SOF), and `0xFF 0xDA` (SOS image scan).
2. **PNG Stripping:**
   - Filters out ancillary metadata chunks: `eXIf`, `tEXt`, `zTXt`, `iTXt`.
   - Retains critical chunks: `IHDR`, `PLTE`, `IDAT`, `IEND`.
3. **WebP Stripping:**
   - For `VP8X` chunks, strips `EXIF` and `XMP ` sub-chunks and clears flags byte bits 3 (Exif) and 2 (XMP).
4. **Original Preservation:**
   - The original, unmodified bitstream is archived under `<storage_uuid>.<ext>.orig` and hashed via SHA-256.
   - The original SHA-256 is stored in `violation_evidence.sha256_hash` for evidentiary integrity verification.

---

## 5. Duplicate Detection & Content Addressing

- **SHA-256 Calculation:** Every uploaded file is digested via `crypto.createHash('sha256')`.
- **Scoped Duplicate Rejection:** When an identical image (matching SHA-256) is uploaded against the *same* `violation_report_id` within the tenant, the service rejects the request with HTTP 409 `DUPLICATE_EVIDENCE_FOR_REPORT`.
- **Cross-Tenant Secrecy:** Duplicate checks are strictly partitioned by `tenant_id`. An identical image uploaded in Tenant B is neither detected nor rejected by Tenant A's state, preventing side-channel information leakage.

---

## 6. Role-Based Access Control & Forced RLS Isolation

All access rules defined in the approved design are enforced at both the API service layer and the PostgreSQL Row-Level Security layer:

| Role | Upload Evidence | View Metadata | View Binary Image | Restrictions / Enforcement |
| :--- | :---: | :---: | :---: | :--- |
| **COLLECTION_STAFF / DRIVER** | YES | YES | YES | Can upload/view **only** for reports they personally initiated (`reported_by_driver_id = userId`). Uploading to another driver's report is rejected with HTTP 403 `DRIVER_ASSIGNMENT_MISMATCH`. |
| **CITIZEN** | NO | YES | YES | Read-only. Permitted **only** if the citizen is an active occupant (`valid_to IS NULL OR valid_to >= CURRENT_DATE`) of the household referenced by the violation report. Viewing unassociated households returns HTTP 404 `EVIDENCE_NOT_FOUND`. |
| **FIELD_SUPERVISOR** | NO | YES | YES | Full read access across all households and violation reports within their municipal tenant boundary. Cross-tenant access is rejected with HTTP 404. |
| **MUNICIPAL_ADMIN** | NO | YES | YES | Full administrative read access within tenant boundary. Cross-tenant access returns HTTP 404. |
| **UNAUTHENTICATED** | NO | NO | NO | Missing or invalid Bearer token returns HTTP 401 `UNAUTHORIZED`. |
| **CROSS-TENANT** | NO | NO | NO | Requests with mismatched `X-Tenant-Id` header return HTTP 404 (existence is never leaked across tenants). |

---

## 7. Test Suite Execution & Acceptance Results

The acceptance test suite [`tests/compliance-evidence-storage.test.ts`](file:///D:/project/tests/compliance-evidence-storage.test.ts) was executed against an isolated, disposable PostgreSQL cluster on port 5445. All 25 mandatory test cases passed successfully.

### 7.1 Test Results Summary

```
✔ Gate 3D.2B: Secure Evidence Storage and Local Multipart Ingestion Engine (13077.6578ms)
ℹ tests 25
ℹ suites 1
ℹ pass 25
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 15251.9194
```

### 7.2 Detailed Test Case Matrix

| # | Test Case Description | Verified Behavior | Status |
| :---: | :--- | :--- | :---: |
| **1** | Valid JPEG upload succeeds | Returns HTTP 201, records metadata, returns `image/jpeg` MIME | **PASS** |
| **2** | Valid PNG upload succeeds | Returns HTTP 201, records metadata, returns `image/png` MIME | **PASS** |
| **3** | Valid WebP upload succeeds | Returns HTTP 201, records metadata, returns `image/webp` MIME | **PASS** |
| **4** | File exceeding 5 MB rejected | Multipart engine aborts with HTTP 413 `FILE_TOO_LARGE` | **PASS** |
| **5** | MIME/signature mismatch rejected | Declares JPEG, sends PNG payload -> HTTP 400 `MIME_SIGNATURE_MISMATCH` | **PASS** |
| **6** | Disguised executable rejected | Windows PE header (`MZ`) disguised as `.jpg` -> HTTP 400 `DISGUISED_EXECUTABLE` | **PASS** |
| **7** | Corrupted marker structure rejected | Corrupted JPEG markers -> HTTP 400 `MALFORMED_IMAGE` | **PASS** |
| **8** | Truncated image rejected | Missing JPEG EOI termination marker -> HTTP 400 `TRUNCATED_IMAGE` | **PASS** |
| **9** | Oversized dimensions rejected | $8193 \times 16$ px image -> HTTP 400 `INVALID_IMAGE_DIMENSIONS` | **PASS** |
| **10** | Cryptographic SHA-256 correctness | Hash matches Node.js `crypto.createHash('sha256')` standard exactly | **PASS** |
| **11** | Duplicate upload handling | Second upload of identical image to same report -> HTTP 409 `DUPLICATE_EVIDENCE_FOR_REPORT` | **PASS** |
| **12** | EXIF/GPS stripping | Retrieved sanitized image has EXIF/GPS text stripped completely | **PASS** |
| **13** | Randomized storage identifiers | Filesystem paths use random UUIDs; client filename is discarded | **PASS** |
| **14** | Anti-traversal defense | Traversal path `../../etc/passwd` rejected by storage adapter with `StorageSecurityError` | **PASS** |
| **15** | Cross-tenant isolation | Tenant B admin requesting Tenant A evidence receives HTTP 404 | **PASS** |
| **16** | Driver authorization mismatch | Driver B uploading evidence to Driver A report -> HTTP 403 `DRIVER_ASSIGNMENT_MISMATCH` | **PASS** |
| **17** | Citizen household authorization | Citizen A (occupant) receives 200; Citizen B (non-occupant) receives 404 | **PASS** |
| **18** | Supervisor scope restrictions | Field Supervisor retrieves evidence metadata within tenant scope (HTTP 200) | **PASS** |
| **19** | Unauthenticated retrieval rejected | Missing JWT token -> HTTP 401 | **PASS** |
| **20** | Finalized report immutability | Uploading evidence to `ACTIONED` report -> HTTP 400 `VIOLATION_REPORT_FINALIZED` | **PASS** |
| **21** | Interrupted upload cleanup | Aborted upload leaves zero orphaned files in target tenant storage | **PASS** |
| **22** | Disk write failure rollback | Simulated storage exception rolls back DB transaction and returns HTTP 500 | **PASS** |
| **23** | Storage tampering detection | Tampered filesystem byte payload triggers HTTP 500 `EVIDENCE_INTEGRITY_CORRUPTED` | **PASS** |
| **24** | Kannada Unicode text handling | Kannada notes (`ಕಸ ವಿಂಗಡಣೆ ಪುರಾವೆ`) round-trip cleanly without encoding loss | **PASS** |
| **25** | Direct public access blocked | Direct HTTP GET to static evidence path returns HTTP 404 | **PASS** |

---

## 8. Database Preservation Audit

The real PostgreSQL cluster (`localhost:5432`) was inspected before and after test execution to verify absolute isolation and zero synthetic pollution:

```
=== Database: waste_management_dev ===
Encoding: WIN1252
  tenants: 2 rows, users: 6 rows (Unchanged operational ERP state)

=== Database: waste_management_utf8 ===
Encoding: UTF8
  ref_municipal_corporations: 1 rows
  ref_ward_boundaries: 63 rows (Unchanged Bengaluru Central reference state)

=== Database: waste_operational_utf8 ===
Encoding: UTF8
  households: 0 rows
  household_occupants: 0 rows
  compliance_inspections: 0 rows
  violation_reports: 0 rows
  violation_evidence: 0 rows (Clean production-ready state; 0 synthetic test rows)
```

- **Cleanliness:** All synthetic entities and uploads were executed strictly inside the disposable test database on port 5445. The active compliance database has zero synthetic records.
- **Dual-Database Regression Tests:** `tests/bengaluru-central-dual-database.test.ts` passed 14/14 tests.
- **Production Builds:**
  - Backend: `npm run build` (`tsc`) executed with exit code 0.
  - Frontend: `npm --prefix frontend run build` (`tsc -b && vite build`) executed with exit code 0 (47 modules transformed).

---

## 9. Next Gate Dependencies & Transition Plan

Gate 3D.2B is fully satisfied. The platform now possesses a validated, secure evidence repository.

### Ready for Next Phase:
- **Gate 3D.3 (Penalty Notices, Calculation Engine, & Appeals Lifecycle):**
  - Implement penalty notice generation referencing violation evidence.
  - Apply the simple daily interest rule ($A = P + [P \times 0.01 \times d]$) without compounding or maximum caps.
  - Implement the four-stage appeal workflow (Submitted $\rightarrow$ Acknowledged $\rightarrow$ Hearing Scheduled $\rightarrow$ Decided).
- **Gate 3D.4 (Citizen & Driver Portals):**
  - Portal UI components for drivers to attach camera photos and citizens to view evidence.

---
*Implementation completed strictly within Gate 3D.2B scope. Awaiting authorization before proceeding.*

