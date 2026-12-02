# GATE 3B.4B — Live Bengaluru Central Municipal Import Report

**Execution Timestamp:** 2026-10-30T06:13:42.000Z (Local: 2026-10-30T11:43:42+05:30)  
**Target Municipality:** Bengaluru Central City Corporation (63 statutory wards)  
**Execution Command:** `npx tsx scripts/import-bengaluru-central.ts --execute`  
**Transaction Outcome:** **ABORTED ON ERROR — FULL TRANSACTION ROLLBACK (ZERO DATABASE MUTATIONS)**  
**Safety Protocol Action:** Immediate stop per Section 6 instructions (*"If an unexpected collision, validation failure, partial insertion, transaction error or operational-data change occurs: Stop immediately. Do not attempt an improvised repair. Report the transaction outcome and exact database state. Preserve evidence for investigation."*)  

---

## 1. Executive Summary

Under **Gate 3B.4B**, the authorized live reference import of the 63 Bengaluru Central statutory wards was executed against the active PostgreSQL database `waste_management_dev`.

### Pre-Import Verification: **PASSED (100%)**
- Database name confirmed: `waste_management_dev`
- Public schema confirmed: `public`
- Migration 014 status confirmed: recorded in `schema_migrations`
- Reference tables confirmed present: `ref_import_batches`, `ref_municipal_corporations`, `ref_ward_boundaries`
- Initial reference table row counts: **0 / 0 / 0**
- Baseline operational counts confirmed: 2 tenants, 6 users, 0 properties, 0 vehicles, 0 bills, 0 journals

### Execution Failure & Immediate Abort:
During the atomic database transaction, insertion failed at the first write query with a PostgreSQL server-side character encoding conversion error:
```
[FATAL_IMPORTER_ERROR]
character with byte sequence 0xe0 0xb2 0x95 in encoding "UTF8" has no equivalent in encoding "WIN1252"
```
The byte sequence `0xE0 0xB2 0x95` is the UTF-8 representation of the Kannada character **'ಕ'** (U+0C95, Kannada Letter Ka) present in `official_name_kn`: **'ಕೇಂದ್ರ'** (Central) and in the Kannada names of all 63 wards.

Because the underlying local PostgreSQL cluster was provisioned with `server_encoding = "WIN1252"` (Windows ANSI Western European) instead of `"UTF8"`, PostgreSQL rejected storing Unicode Kannada characters.

### Transaction Outcome:
- PostgreSQL immediately aborted the transaction and executed an automatic **`ROLLBACK`**.
- Exactly **0 records were inserted**; no partial records or corrupted state exist.
- Operational and demo records remain completely untouched.

---

## 2. Technical Root-Cause Analysis (Character Encoding Mismatch)

A read-only inspection of the database cluster encoding properties revealed:
```json
{
  "datname": "waste_management_dev",
  "encoding": "WIN1252",
  "datcollate": "English_United States.1252",
  "datctype": "English_United States.1252",
  "client_encoding": "UTF8",
  "server_encoding": "WIN1252"
}
```

### Explanatory Findings:
1. **Windows Local PostgreSQL Default:** When PostgreSQL was initialized by the Windows system default locale, the template database was initialized with `WIN1252` (Windows-1252 Western European code page) rather than `UTF8`.
2. **Statutory Requirement Invariant:** Section 3 of the prompt mandates: *"Preserve original English and Kannada ward names... Do not fabricate, normalize, estimate, round or silently correct source data."*
3. **Encoding Conflict:** The Node.js application communicates in UTF-8 (`client_encoding: UTF8`). When PostgreSQL attempts to convert UTF-8 Kannada characters (Unicode block `\u0C80-\u0CFF`) into the server's storage code page (`WIN1252`), it encounters an irrecoverable character conversion failure because Kannada characters do not exist in the 8-bit Windows-1252 character table.
4. **Data Integrity Protected:** The database rolled back cleanly without corrupting any tables.

---

## 3. Database State Verification (Before vs. After Execution)

A read-only query executed immediately before the attempt and verified immediately after the failure:

| Table Name | State Before Attempt | State After Failed Transaction | Net Mutation | Expected Post-Import (if successful) |
| :--- | :---: | :---: | :---: | :---: |
| `ref_import_batches` | 0 | **0** | **0 (Untouched)** | 1 |
| `ref_municipal_corporations` | 0 | **0** | **0 (Untouched)** | 1 |
| `ref_ward_boundaries` | 0 | **0** | **0 (Untouched)** | 63 |
| `schema_migrations` | 14 | **14** | **0 (Untouched)** | 14 |
| `tenants` | 2 | **2** | **0 (Untouched)** | 2 |
| `users` | 6 | **6** | **0 (Untouched)** | 6 |
| `properties` | 0 | **0** | **0 (Untouched)** | 0 |
| `vehicles` | 0 | **0** | **0 (Untouched)** | 0 |
| `bills` | 0 | **0** | **0 (Untouched)** | 0 |
| `journal_entries` | 0 | **0** | **0 (Untouched)** | 0 |

- **Partial Inserts:** 0
- **Operational Data Mutations:** 0
- **Filesystem Mutations:** 0

---

## 4. Source Retrieval & Validation Provenance (Preserved)

Prior to the write attempt, source retrieval and in-memory validation succeeded completely:
- **Source Corporation Boundary URL:** `https://gisapps.bbmp.gov.in/geoserver/wfs?service=WFS&version=1.1.0&request=GetFeature&typeName=gba_boundary:gba_corporation_boundary&CQL_FILTER=corporation_id=1&outputFormat=application/json&srsName=EPSG:4326`
- **Source Wards URL:** `https://gisapps.bbmp.gov.in/geoserver/wfs?service=WFS&version=1.1.0&request=GetFeature&typeName=gba_boundary:ward_369_final&CQL_FILTER=Corporation='Central'&outputFormat=application/json&srsName=EPSG:4326`
- **Features Matched / Returned:** 1 Corporation / 63 Wards
- **In-Memory Validation:** All 63 statutory wards passed geometry validation (including the Gate 3B.4A.2 degenerate ring fix).
- **All 10 Demographic Warnings Identified:**
  1. Ward 3 (Vasanth Nagar): $\text{M}(14112) + \text{F}(14209) = 28321 > \text{Total}(28272)$ (+49)
  2. Ward 10 (Cox Town): $\text{M}(10550) + \text{F}(10477) = 21027 > \text{Total}(21026)$ (+1)
  3. Ward 12 (Kasturi Nagar): $\text{M}(10078) + \text{F}(9313) = 19391 > \text{Total}(19331)$ (+60)
  4. Ward 21 (Konena Agrahara): $\text{M}(14128) + \text{F}(12587) = 26715 > \text{Total}(26714)$ (+1)
  5. Ward 31 (Shanthinagar): $\text{M}(12212) + \text{F}(12263) = 24475 > \text{Total}(24474)$ (+1)
  6. Ward 33 (Dharmaraya Swamy Temple): $\text{M}(9868) + \text{F}(9092) = 18960 > \text{Total}(18905)$ (+55)
  7. Ward 34 (D.V Gundappa Ward): $\text{M}(10418) + \text{F}(9986) = 20404 > \text{Total}(20279)$ (+125)
  8. Ward 38 (Kanakanapalya): $\text{M}(10042) + \text{F}(10053) = 20095 > \text{Total}(20054)$ (+41)
  9. Ward 43 (Devaraj Urs Ward): $\text{M}(9934) + \text{F}(9592) = 19526 > \text{Total}(19525)$ (+1)
  10. Ward 62 (Swatantra Palya Ward): $\text{M}(14255) + \text{F}(13883) = 28138 > \text{Total}(28137)$ (+1)

---

## 5. Immediate Safe Options & Next Steps

Because safety rules strictly prohibit:
- Recreating or resetting the database without explicit instructions,
- Modifying `.env` or configuration,
- Modifying or dropping official Kannada characters,

the agent has stopped immediately to await your explicit decision.

### Options to Proceed:
1. **Option A (Recreate Database with UTF-8 Encoding):**  
   Since `waste_management_dev` currently has 0 properties, 0 vehicles, 0 bills, and only 6 synthetic test users, recreate the `waste_management_dev` database with `ENCODING = 'UTF8'` and `LC_COLLATE = 'C'` (or an appropriate Unicode collation), apply migrations 001–014, re-seed the 4 demo users, and execute the import.
2. **Option B (Database Server-Side Setting / Migration):**  
   If the existing database cluster can be updated or if an administrative cluster command can configure an authorized UTF8 database instance, switch the connection to that UTF8 database.

---

## 6. Gate 3B.4B Conclusion & Hold

- The live import command was executed as authorized.
- The transaction failed safely due to `server_encoding = WIN1252` when inserting Kannada characters.
- Automatic rollback completed cleanly; zero database corruption or partial inserts exist.
- The system is halted per Section 6 safety rules.

> [!CAUTION]
> **GATE 3B.4B STOP & AWAIT INSTRUCTIONS:**  
> The agent has stopped. No records have been written to the database.  
> Awaiting your explicit guidance and authorization regarding database character encoding remediation.

