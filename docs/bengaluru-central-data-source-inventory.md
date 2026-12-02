# Bengaluru Central City Corporation — Municipal Data Source Inventory
## Phase 1 Read-Only Source Audit & Evaluation Report

**Document Version:** 1.0.0  
**Phase:** 1 of 5 (Read-only Project & Source Audit)  
**Evaluation Date:** 29 October 2026  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Parent Authority:** Greater Bengaluru Authority (GBA)  
**Status:** Audit Completed — Pending Stakeholder Review  

---

## 1. Executive Summary & Audit Overview

As part of transitioning the Smart Municipal Waste Management Platform from synthetic test fixtures (Verdant Hills & Oceanfront Nagar Panchayat) toward verified municipal data for **Bengaluru Central City Corporation**, an exhaustive, evidence-driven audit was conducted across all authorized official portals, geospatial servers, open government data repositories, and property tax portals.

### Key Governance & Statutory Finding:
Under the **Greater Bengaluru Governance Act, 2024**, the erstwhile unified municipal body (Bruhat Bengaluru Mahanagara Palike - BBMP) was restructured into five distinct City Corporations under the apex oversight of the **Greater Bengaluru Authority (GBA)**:
1. **Bengaluru Central City Corporation** (63 wards; 2 administrative zones: C.V. Raman Nagar & Gandhinagara)
2. **Bengaluru North City Corporation** (72 wards; 2 zones: Byatarayanapura & Yelahanka)
3. **Bengaluru South City Corporation** (84 wards; 2 zones: Jayanagar & Bommanahalli)
4. **Bengaluru East City Corporation** (70 wards; 2 zones: Mahadevapura & K.R. Pura)
5. **Bengaluru West City Corporation** (80 wards; 2 zones: Rajarajeshwarinagar & Malleshwaram)
Total across Greater Bengaluru: **369 wards**.

> [!IMPORTANT]
> **DELIMITATION BOUNDARY WARNING:**  
> Legacy BBMP datasets based on the historical 198-ward delimitation (or interim 243-ward draft of 2022) do **not** correspond to the modern statutory geography of Bengaluru Central City Corporation. Adopting older BBMP boundaries without reconciliation would fabricate obsolete municipal jurisdictions.

---

## 2. Exhaustive Candidate Dataset Inventory

Each candidate dataset investigated during the Phase 1 audit is formally recorded below with exact URLs, technical access verification results, licensing terms, field inventories, and staleness/limitations.

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 1: GBA Central City Corporation Ward Boundaries (369 Final Delimitation - Central Subset)        |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Greater Bengaluru Authority / BBMP Enterprise GIS Infrastructure
* **Exact Service Endpoint:** `https://gisapps.bbmp.gov.in/geoserver/wfs`
* **Query URL (Central Corporation Filter):**  
  `https://gisapps.bbmp.gov.in/geoserver/wfs?service=WFS&version=1.1.0&request=GetFeature&typeName=gba_boundary:ward_369_final&outputFormat=application/json&CQL_FILTER=Corporation%3D%27Central%27`
* **Dataset / Document Title:** `gba_boundary:ward_369_final` (WFS Feature Collection)
* **Publishing Authority:** Greater Bengaluru Authority (GBA) / BBMP GIS Cell
* **Publication / Revision Date:** Late 2025 / Early 2026 (Final Gazette Notification Post-Objections)
* **Date Retrieved:** 29 October 2026
* **Geographic Coverage:** Bengaluru Central City Corporation (Strictly filtered via `Corporation = 'Central'`)
* **Format & Actual Availability:** Documented OGC WFS 1.1.0 API, downloadable machine-readable GeoJSON, GML, KML, and SHAPE-ZIP. Verified live and accessible.
* **Feature Count:** Exactly 63 features (confirmed via `resultType=hits`: `numberOfFeatures="63"`).
* **License & Reuse Terms:** Open Municipal Geospatial Service published by GBA for public delimitation visualization under National Data Sharing and Accessibility Policy (NDSAP) / Government Open Data License (GODL-India).
* **Fields Actually Present:**
  - `Corporation` (String: `'Central'`)
  - `corporation_kn` (Kannada String: `'ಕೇಂದ್ರ'`)
  - `corporation_id` (Integer: `1`)
  - `ac` (Assembly Constituency Name: e.g. `'Chickpet'`, `'Shivajinagar'`, `'Gandhinagar'`, `'Shantinagar'`, `'C V Raman Nagar'`, `'Chamarajpete'`)
  - `ac_kn` (Assembly Constituency in Kannada)
  - `ac_no` (Assembly Constituency Number: e.g. `162`)
  - `Assembly` (Formatted AC: e.g. `'162 - Shivajinagar'`)
  - `ward_id` (Official Delimitation Ward Number: Integer, `1` to `63` in Central Corporation)
  - `ward_name` (Official Ward Name in English: e.g. `'Bharathinagar'`, `'Ulsoor'`, `'Vasanth Nagar'`, `'Sampangiramnagar'`, `'Chickpet'`)
  - `ward_name_kn` (Official Ward Name in Kannada)
  - `Ward_Name` (Composite Identifier: e.g. `'42 - Vasanth Nagar'`)
  - `TOT_P` (Total Population: Integer, Census 2011 projected baseline)
  - `TOT_M` (Male Population: Integer)
  - `TOT_F` (Female Population: Integer)
  - `SC_P` / `SC_M` / `SC_F` (Scheduled Caste Population breakdowns)
  - `ST_P` / `ST_M` / `ST_F` (Scheduled Tribe Population breakdowns)
  - `low_range` / `high_range` (Statutory population variance threshold bounds)
  - `RO_Code` / `RO_Division` (Returning Officer Division)
  - `ARO_Code` / `ARO_Sub_Division` (Assistant Returning Officer Sub-Division)
  - `zone` (Zone Code: `'Zone1'`, `'Zone2'`)
  - `zone_name` (Zone Name: `'C.V. Raman Nagar'`, `'Gandhinagara'`)
  - `geometry` (MultiPolygon vector coordinates in EPSG:32643 / EPSG:4326)
* **Known Limitations & Staleness Risks:** Geometry is based on 2025/2026 gazetted delimitation. Any future sub-ward micro-divisions by newly elected corporation councils would require a new revision tag.
* **Appropriateness:** **RECOMMENDED for Phase 2 Reference-Data Model.** Technically verified, machine-readable, strictly covers Central Corporation, and aligns 100% with statutory law.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 2: GBA Corporation Outer Boundary Polygon (Central Corporation)                                   |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Greater Bengaluru Authority / BBMP Enterprise GIS Infrastructure
* **Exact Service Endpoint:** `https://gisapps.bbmp.gov.in/geoserver/wfs`
* **Query URL:**  
  `https://gisapps.bbmp.gov.in/geoserver/wfs?service=WFS&version=1.1.0&request=GetFeature&typeName=gba_boundary:gba_corporation_boundary&outputFormat=application/json&CQL_FILTER=corporation_id%3D1`
* **Dataset / Document Title:** `gba_boundary:gba_corporation_boundary`
* **Publishing Authority:** Greater Bengaluru Authority (GBA)
* **Publication / Revision Date:** September 2025 (Gazetted Delimitation Act, 2024)
* **Date Retrieved:** 29 October 2026
* **Geographic Coverage:** Outer bounding polygon encompassing the entire territorial jurisdiction of Bengaluru Central City Corporation.
* **Format & Actual Availability:** Documented OGC WFS 1.1.0 GeoJSON API. Verified live.
* **License & Reuse Terms:** Public administrative boundary published for civic governance under NDSAP / GODL-India.
* **Fields Actually Present:**
  - `id` (Integer: `1`)
  - `corporation` (String: `'Central'`)
  - `corporation_id` (Integer: `1`)
  - `corporation_kn` (Kannada String: `'ಕೇಂದ್ರ'`)
  - `Corporation` (String: `'Central'`)
  - `geometry` (MultiPolygon vector bounding outer boundary of Central Corporation)
* **Known Limitations & Staleness Risks:** High-level boundary only; does not provide internal ward beats or collection micro-routes.
* **Appropriateness:** **RECOMMENDED for Phase 2 Reference-Data Model.** Authoritative corporate polygon to establish geographic spatial scope and prevent out-of-boundary vehicle telemetry.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 3: Bengaluru Central Corporation Zonal Head Offices & Administrative Structure                   |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Greater Bengaluru Authority & BBMP "Know Your Ward & City Corporation" Portal
* **Exact Webpage URL:** `https://bbmp.gov.in/KnowYourNewCorporation/index.html` (verified via embedded configuration & `https://gisapi.bbmp.gov.in/gisviewer-api/dropdown`)
* **Dataset / Document Title:** Central Corporation Zonal Directory & Headquarters Master
* **Publishing Authority:** Greater Bengaluru Authority (GBA)
* **Publication / Revision Date:** 2025–2026 Civic Restructuring
* **Date Retrieved:** 29 October 2026
* **Geographic Coverage:** Bengaluru Central City Corporation (Zones 1 & 2)
* **Format & Actual Availability:** Structured REST JSON (`/gisviewer-api/dropdown`) and verified static civic registry.
* **License & Reuse Terms:** Public municipal administrative directory published for citizen guidance.
* **Fields Actually Present:**
  - **Zone 1 (C.V. Raman Nagar Zone):**
    - Head Office: 10th Floor (Formerly East Zonal Commissioner Office), Public Utility Building, M.G. Road, Bengaluru - 560001
    - Applicable Assembly Constituencies: Shantinagar, C V Raman Nagar
  - **Zone 2 (Gandhinagara Zone):**
    - Head Office: Annexure - 3 Building, Greater Bengaluru Authority Office Premises, N.R. Square, Hudson Circle, Bengaluru - 560002
    - Applicable Assembly Constituencies: Shivajinagar, Gandhinagar, Chickpet, Chamarajpete
* **Known Limitations & Staleness Risks:** Represents primary zonal offices; ward-level health inspector offices and dry-waste transit depots require secondary field roster verification.
* **Appropriateness:** **RECOMMENDED for Phase 2 Reference-Data Model.**

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 4: Official Bengaluru Central City Corporation Web Portal                                        |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Bengaluru Central City Corporation Official Portal
* **Exact URLs Investigated:**  
  - `https://www.bengalurucentral.karnataka.gov.in/` (FAILED — TLS Certificate Mismatch; SAN issued for `bengalurucentral.karnataka.gov.in`)
  - `https://bengalurucentral.karnataka.gov.in/` (REACHABLE — Returns React SPA index shell `<div id="root"></div>`)
  - `https://bengalurucentral.karnataka.gov.in/static/js/main.cec7f4ff.js` (FAILED — HTTP 403 Forbidden on asset load)
* **Dataset / Document Title:** Bengaluru Central Corporation Civic Portal
* **Publishing Authority:** Government of Karnataka / Center for e-Governance (CeG) / GBA
* **Date Retrieved:** 29 October 2026
* **Geographic Coverage:** Intended for Central City Corporation
* **Format & Actual Availability:** Inaccessible for automated machine consumption. Main JavaScript application bundle returns HTTP 403 Forbidden.
* **License & Reuse Terms:** Government of Karnataka Copyright (stated in CeG layout).
* **Fields Present:** None accessible due to asset HTTP 403 restriction.
* **Known Limitations & Staleness Risks:** Server is currently an early-stage deployment shell with restricted public asset delivery.
* **Appropriateness:** **REJECTED.** No downloadable datasets or open APIs can be retrieved from this portal currently without credentials or authorized infrastructure access.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 5: Official City Corporation Delimitation Maps Portal (`bbmp.gov.in/maps/`)                      |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Bruhat Bengaluru Mahanagara Palike Maps Portal
* **Exact URL Investigated:** `https://www.bbmp.gov.in/maps/`
* **Status:** **INACCESSIBLE / NETWORK TIMEOUT** (dial tcp 117.236.190.57:443: connection attempt failed/timed out).
* **Publishing Authority:** Erstwhile BBMP
* **Appropriateness:** **REJECTED.** Server is offline/unresponsive. Even if online, legacy maps on `bbmp.gov.in` reflect pre-2024 unified boundaries.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 6: Official BBMP Solid Waste Management Portal (`apps.bbmp.gov.in/SWM`)                           |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** BBMP SWM Application Portal
* **Exact URL Investigated:** `https://apps.bbmp.gov.in/SWM/Home/Forms/Home.aspx`
* **Status:** **INACCESSIBLE / SERVER ERROR** (HTTP 500 Internal Server Error).
* **Publishing Authority:** BBMP Solid Waste Management Department
* **Appropriateness:** **REJECTED.** The legacy ASP.NET application is throwing an internal 500 fault and cannot be queried.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 7: Karnataka Open Government Data Portal (`karnataka.data.gov.in`)                                |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Karnataka Open Government Data (OGD) Platform
* **Exact URL Investigated:** `https://karnataka.data.gov.in/`
* **Status:** Operational web portal, but **ZERO DATASETS AVAILABLE** (`0 RESOURCES`, `0 CATALOG`, `0 DEPARTMENTS`).
* **Publishing Authority:** Centre for Open Data / NIC Karnataka
* **Appropriateness:** **REJECTED.** Sub-portal currently lists 0 resources.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 8: India Open Government Data Portal (`data.gov.in`)                                              |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** National Data Sharing and Accessibility Platform (NDSAP) / data.gov.in
* **Exact URL Investigated:** `https://data.gov.in/`
* **Dataset / Document Title:** National Municipal Solid Waste Compliance Summaries (CPCB)
* **Publishing Authority:** Central Pollution Control Board (CPCB) / Ministry of Housing and Urban Affairs (MoHUA)
* **Date Retrieved:** 29 October 2026
* **Geographic Coverage:** National / State aggregates (State of Karnataka summary). Does **not** break down by local municipal corporations or provide ward-level facility locations for Bengaluru Central.
* **Format & Actual Availability:** CSV / PDF reports.
* **Appropriateness:** **REJECTED.** Lacks municipal and ward-level granularity for Bengaluru Central City Corporation.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 9: Bengaluru Property-Tax Portal (`bbmptax.karnataka.gov.in`)                                    |
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** Bengaluru City Corporations Property Tax System (Self-Assessment Scheme)
* **Exact URL Investigated:** `https://bbmptax.karnataka.gov.in/`
* **Publishing Authority:** Greater Bengaluru Authority / Government of Karnataka
* **Status:** Fully active online citizen tax assessment portal.
* **Assessment Functionality:** Requires mandatory `10-digit Application No. or PID No.` combined with `first 3 letters of owner's name` to look up individual property tax records.
* **Privacy & Governance Restriction:** Private citizen property assessment data.
* **Safeguard Compliance:** In strict adherence to non-negotiable safeguards and the Digital Personal Data Protection (DPDP) Act, 2023, **no scraping, automated form queries, or resident record lookups were performed or will be attempted**.
* **Appropriateness:** **REJECTED FOR INGESTION.** Useful solely as an official confirmation of GBA's five-corporation nomenclature and tax deadline calendars.

---

```
+---------------------------------------------------------------------------------------------------------------------+
| CANDIDATE DATASET 10: Legacy BBMP Dry Waste Collection Centres (DWCC) & Waste Processing Units (OpenCity Civic Data)|
+---------------------------------------------------------------------------------------------------------------------+
```
* **Official Source Name:** OpenCity Bengaluru Urban Data Repository (BBMP SWM Archive)
* **Exact URLs Investigated:** `https://data.opencity.in/dataset/bbmp-solid-waste-management-data`
* **Dataset Titles:**
  - `BBMP Dry Waste Collection Centres Map (KML)`
  - `BBMP Waste Processing Plants & Units (KML)`
* **Publishing Authority:** Sourced originally from BBMP SWM Dept (2017–2021)
* **Date Retrieved:** 29 October 2026
* **Geographic Coverage:** Erstwhile 198 BBMP wards across greater Bengaluru.
* **Format & Availability:** Downloadable KML / CSV files.
* **Known Limitations & Staleness Risks:** **HIGH STALENESS RISK.** Records are 5 to 9 years old. They map to the old 198-ward numbers, not the 63 wards of the new Bengaluru Central City Corporation. Many legacy DWCC locations have shifted, expanded, or closed under newer GBA waste concession contracts.
* **Appropriateness:** **CONDITIONALLY REJECTED / RESERVED FOR RECONCILIATION ONLY.** Must not be imported directly into production without written verification by the Central Corporation Sanitation Superintendent.

---

## 3. Summary of Dataset Recommendations

| Candidate Dataset | Publishing Authority | Coverage | Format / Availability | Status | Technical / Legal Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GBA 63 Ward Delimitation (`gba_boundary:ward_369_final`)** | GBA / BBMP GIS | Bengaluru Central (63 wards) | OGC WFS 1.1.0 GeoJSON / SHP | **RECOMMENDED (Phase 2)** | Statutorily authoritative, machine-readable, exact 63 wards, rich demographic and administrative attributes. |
| **GBA Central Corporation Outer Polygon (`gba_boundary:gba_corporation_boundary`)** | GBA / BBMP GIS | Bengaluru Central Corporation Boundary | OGC WFS 1.1.0 GeoJSON | **RECOMMENDED (Phase 2)** | Official corporate bounding polygon; establishes spatial bounding box for telemetry and UI maps. |
| **Central Corporation Zonal Structure & Head Offices** | GBA Portal Registry | Zones 1 & 2 (C.V. Raman Nagar & Gandhinagara) | REST JSON API & Verified Directory | **RECOMMENDED (Phase 2)** | Verified administrative offices and assembly constituency mapping. |
| **Central Corporation Web Portal (`bengalurucentral.karnataka.gov.in`)** | GBA / CeG | Bengaluru Central | React SPA Shell (Asset 403 Forbidden) | **REJECTED** | Inaccessible machine endpoints; asset HTTP 403 forbidden. |
| **BBMP Maps Portal (`bbmp.gov.in/maps/`)** | BBMP | Legacy BBMP | Web Server Timeout | **REJECTED** | Server unresponsive; reflects obsolete 198-ward delimitation. |
| **BBMP SWM Portal (`apps.bbmp.gov.in/SWM`)** | BBMP SWM Dept | Legacy BBMP | HTTP 500 Server Error | **REJECTED** | Server fault; obsolete schema. |
| **Karnataka Open Data (`karnataka.data.gov.in`)** | CeG / NIC | Karnataka State | Web Catalog (0 Datasets) | **REJECTED** | 0 datasets published in catalog. |
| **National Open Data (`data.gov.in`)** | MoHUA / CPCB | State Aggregates | PDF / CSV Aggregates | **REJECTED** | Lacks municipal ward granularity for Bengaluru Central. |
| **Property Tax Portal (`bbmptax.karnataka.gov.in`)** | GBA / BBMP | Property Assessments | Secured Form | **REJECTED** | Scraping prohibited by privacy law and non-negotiable safeguards. |
| **Legacy BBMP DWCC / Processing Plants (OpenCity)** | BBMP Archive | Legacy 198 Wards | KML / CSV | **REJECTED (STALE)** | 5-9 years old; mismatched ward numbers; requires municipal re-verification. |

---

## 4. Verification of Delimitation Map & Machine Readability

The delimitation map for Bengaluru Central City Corporation was explicitly checked against the project safeguard:
> *"Verify the current Central Corporation delimitation map and associated ward identifiers before deciding the geographic data model. If the map is PDF-only, scanned, or otherwise unsuitable for reliable machine import, report that limitation rather than fabricating geometry."*

### Verification Result:
- The delimitation map is **NOT** restricted to a scanned PDF.
- The official vector geometry is hosted as an **authoritative OGC Web Feature Service (WFS 1.1.0)** on GBA's GeoServer cluster at `https://gisapps.bbmp.gov.in/geoserver/wfs` under layer `gba_boundary:ward_369_final`.
- Filter query `Corporation = 'Central'` returns exactly 63 valid MultiPolygon vector features with complete ward IDs, Kannada/English names, assembly constituency mappings, returning officer zones, and projected census populations.
- Coordinate Reference System is EPSG:32643 (UTM 43N) and EPSG:4326 (WGS84 Latitude/Longitude).

**Conclusion:** The geospatial boundary dataset is machine-readable, topologically structured, and legally authoritative under the Greater Bengaluru Governance Act, 2024.
