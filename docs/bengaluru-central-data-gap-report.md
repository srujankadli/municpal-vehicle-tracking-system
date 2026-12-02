# Bengaluru Central City Corporation — Municipal Data Gap Report
## Phase 1 Evidence-Based Data Gap & Authorization Analysis

**Document Version:** 1.0.0  
**Phase:** 1 of 5 (Read-only Project & Source Audit)  
**Evaluation Date:** 29 October 2026  
**Target Municipality:** Bengaluru Central City Corporation, Karnataka, India  
**Parent Authority:** Greater Bengaluru Authority (GBA)  
**Status:** Audit Completed — Pending Stakeholder Review  

---

## 1. Scope & Gap Methodology

Transitioning from synthetic test fixtures (Verdant Hills & Oceanfront Nagar Panchayat) to verified municipal reference data for **Bengaluru Central City Corporation** requires rigorous verification of what public data exists versus what data is missing, stale, ambiguous, inaccessible, or restricted.

In strict compliance with non-negotiable project safeguards:
- **No data has been invented or guessed.**
- **No private records or citizen tax registrations have been scraped.**
- **No unauthenticated or authenticated operational endpoints have been bypassed.**

This report establishes the exact technical, legal, and operational gaps identified during Phase 1 across all functional domains of the Smart Municipal Waste Management Platform.

---

## 2. Domain-by-Domain Data Gap Analysis

```mermaid
graph TD
    A[Bengaluru Central Corporation Transition] --> B[Domain 1: Territorial Boundaries]
    A --> C[Domain 2: SWM Facilities & Depots]
    A --> D[Domain 3: Vehicle Fleet & Telemetry]
    A --> E[Domain 4: Workforce & Drivers]
    A --> F[Domain 5: Properties & Service Accounts]
    A --> G[Domain 6: Tariffs & Opening Balances]
    A --> H[Domain 7: Citizen Complaints & Redressal]

    B --> B1[Verified: 63 Wards & Corporate Polygon via GeoServer WFS]
    B --> B2[GAP: Sub-ward micro-beat shapefiles not published]

    C --> C1[GAP: Legacy 198-ward DWCC data stale 2017-2021]
    C --> C2[Action: Requires Central SWM Dept Facility Roster]

    D --> D1[GAP: No public live GPS telemetry API exists]
    D --> D2[Action: Fleet simulation labeled; physical devices require DPA]

    E --> E1[GAP: Driver PII & bank accounts protected by DPDP Act]
    E --> E2[Action: Requires municipal administrative onboarding]

    F --> F1[GAP: Master property rolls private; scraping prohibited]
    F --> F2[Action: Citizen self-service claim flow & municipal PIN]

    G --> G1[GAP: Tax treatment GST/cess unconfirmed]
    G --> G2[Action: Requires Municipal CFO formal fee schedule]

    H --> H1[GAP: Closed ticketing system Sahara/eHelpline]
    H --> H2[Action: Webhook/API gateway integration agreement]
```

---

### Domain 1: Administrative Boundaries & Ward Geography

| Attribute | Current Platform Status | Real Central Corporation Availability | Gap Severity | Resolution / Required Authorization |
| :--- | :--- | :--- | :--- | :--- |
| **Municipal Entity** | Synthetic tenant: Verdant Hills Municipal Council (Maharashtra fictional) | Statutorily established as **Bengaluru Central City Corporation** (GBA Act, 2024) | High | Onboard verified tenant with official name, GBA parent link, and head office coordinates. |
| **Corporate Polygon** | Rectangular bounding box in Pune (18.5190..18.5280, 73.8530..73.8660) | Authoritative MultiPolygon available on GBA GeoServer (`gba_boundary:gba_corporation_boundary`, ID: 1) | Resolved | Verified for Phase 2 import design. |
| **Ward Master Data** | 2 synthetic wards (WARD-01, WARD-02) | Exactly **63 statutory wards** delimited under 2025/2026 gazette (`gba_boundary:ward_369_final`) | Resolved | Verified for Phase 2 import design. |
| **Locality / Sanitation Beat Polygons** | Synthetic localities (Pine Grove, Cedar Heights) | Micro-sanitation beats (sub-divisions within wards) are **not published** on public GeoServer. | Medium | Group service locations by ward or define verified prominent landmark localities pending beat shapefiles. |
| **Zonal Offices** | None | Zone 1 (C.V. Raman Nagar, M.G. Road) and Zone 2 (Gandhinagara, Hudson Circle) verified. | Resolved | Verified for Phase 2 import design. |

---

### Domain 2: Waste Facilities, Processing Plants & DWCCs

| Facility Type | Legacy BBMP Status | Central Corporation Reality | Gap Description | Required Authorization |
| :--- | :--- | :--- | :--- | :--- |
| **Dry Waste Collection Centres (DWCC)** | OpenCity KML dataset (~180 centers city-wide) | Stale (2017–2021); mapped to obsolete 198-ward IDs. Many centers relocated or operated under revised NGO concessions. | High staleness; missing 2026 ward re-indexing. | Written roster of active DWCCs from Central Corporation SWM Superintendent. |
| **Waste Transfer Stations** | Secondary compaction centers in central wards | Internal transport department assets; locations not published as open vector data. | Technical gap; no machine-readable API. | Official GIS export from GBA Mechanical Transport wing. |
| **Bio-methanisation & Wet Waste Plants** | Historical decentralized plants | Status varied; several pilot units converted or upgraded. | Operational ambiguity. | Current facility operational status report. |
| **Organic Waste Composting Units** | Synthetic fixture ("Municipal Processing & Compost Plant") | Decentralized wet waste centers operating in select central parks/markets. | Lack of open coordinates. | Ward-level facility inventory verified by field health inspectors. |

---

### Domain 3: Vehicle Fleet, Telemetry & Live Tracking

| Component | Current Implementation | Real Municipal Availability | Gap Analysis | Safeguard Compliance |
| :--- | :--- | :--- | :--- | :--- |
| **Vehicle Registration Numbers** | Synthetic (`MH-12-VH-2026-01`, `MH-12-VH-2026-02`) | Real fleet operated by private contractors (auto-tippers, compactor trucks with `KA-01`, `KA-02`, `KA-04` series). | Master vehicle register is an internal RTO/BBMP transport record; not public. | Retain existing vehicle records untouched. Future onboarding requires official fleet manifest. |
| **GPS Telemetry Feed** | Deterministic 9-step simulation in `GpsSimulatorService` | **Zero public GPS API exists.** Municipal waste trucks stream private telemetry to municipal command centers via proprietary AIS-140 trackers. | Physical GPS feeds are non-public. | **NEVER INVENT LIVE TELEMETRY.** Label all simulated routes explicitly as SIMULATION (`source_type = 'SIMULATION'`). Live GPS requires physical hardware onboarding. |
| **Collection Routes & Waypoints** | Fictional Pine Grove Morning Collection Loop | Official municipal collection routes are beat-level tribal knowledge managed by sanitation supervisors and contractor drivers. | No machine-readable route timetable API. | In Phase 4, calibrate simulation to a verified Central Corporation ward landmark sequence without claiming physical tracker connectivity. |
| **Collection Stop Reviews & Logs** | Driver stop review tables in PostgreSQL | Internal supervisor audits; no open API. | Operational record gap. | Preserve local review system for authorized staff. |

---

### Domain 4: Workforce, Drivers & Receiving Accounts

| Workforce Element | Current Platform Data | Real Municipal Availability | Gap & Privacy Risk | Statutory Constraint |
| :--- | :--- | :--- | :--- | :--- |
| **Permanent / Contract Drivers** | Synthetic user (`Ramesh Kumar`, `+919876543212`) | Contract drivers employed by private solid waste concessionaires and 'Pourakarmikas'. | Personnel rosters are confidential employment records. | **DPDP Act, 2023:** Bulk scraping or fabrication of driver identities is strictly illegal. |
| **Receiving Accounts (UPI / Bank)** | Synthetic demo account (`r****r@vhmc.demo`) | Drivers receive wages or incentive payouts through municipal treasury or contractor payroll. | Banking details are strictly confidential PII. | **DO NOT INVENT BANK/UPI RECORDS.** Direct driver payment flows must remain on mock sandboxes until formal municipal banking integration. |
| **Driver Shift Schedules** | Synthetic planned/active shifts | Daily sanitation shifts (typically 06:00 to 14:00 morning collection). | Shift schedules managed offline or via internal biometric logs. | Configure standard municipal shift templates for testing without fabricating personnel rosters. |

---

### Domain 5: Property Assessment, Service Locations & Billing

| Property Data | Current Platform Data | Real Municipal Availability | Gap & Legal Risk | Safeguard Compliance |
| :--- | :--- | :--- | :--- | :--- |
| **Property PIN / Assessment Number** | Synthetic identifiers (`PROP-VHMC-2026-001`) | Official PID (Property Identification Number) in 10-digit format under BBMP eAasthi. | Property tax database (`bbmptax.karnataka.gov.in`) requires PID + 3 letters of owner's name. | **ABSOLUTE SCRAPING PROHIBITION:** Bulk querying or scraping resident property records is strictly prohibited. |
| **Citizen Contact Details (Mobile/Email)** | Synthetic demo accounts (`+919876543213`) | Registered mobile numbers in property tax roll. | Citizen PII protected under DPDP Act. | Citizens must claim their own service locations via secure self-service OTP verification (`/claim-account`). |
| **Doorstep Cash Payments** | Marked inactive (`is_active = FALSE`) | Doorstep cash collection by collection drivers is phased out or prohibited in many ULBs. | Policy ambiguity. | Keep doorstep cash disabled (`is_active = FALSE`) per local pilot safety guidelines. |

---

### Domain 6: Fee Structure, Tariffs & Accounting Ledger

| Accounting Item | Platform Configuration | Real Municipal Status | Policy & Governance Gap |
| :--- | :--- | :--- | :--- |
| **Solid Waste User Fee Tariffs** | Synthetic rates (₹150 residential, ₹500 commercial) | SWM cess is assessed as a surcharge on annual property tax under KMC Act / Greater Bengaluru Governance Act. Direct monthly utility fee schedules vary by property category. | **UNCONFIRMED PENDING TAX COUNSEL REVIEW:** Exact monthly waste tariff requires formal gazette notification from Bengaluru Central City Corporation Finance Committee. |
| **GST / Cess Treatment** | `NULL` with note `UNCONFIRMED_PENDING_TAX_AUTHORITY_REVIEW` | Municipal sovereign utility functions may be exempt or subject to specific GST council notifications. | Zero tax cannot be assumed; requires written municipal tax opinion. |
| **Opening Arrears Balance** | Synthetic balanced journal entry (`JE-VHMC-2026-001`) | Live municipal legacy arrears would require audited balance sheet extraction from BBMP SAS tax arrears ledger. | Statutory audit requirement; cannot be estimated or fabricated. |

---

### Domain 7: Citizen Grievances & Redressal Integration

| Grievance Component | Platform Implementation | Real Municipal Availability | Integration Gap |
| :--- | :--- | :--- | :--- |
| **Complaint Logging & Workflow** | Internal PostgreSQL `complaints` table with categories (MISSED_COLLECTION, OVERFLOWING_BIN, etc.) | BBMP Sahara / GBA eHelpline (`https://support.bbmp.gov.in/ehelpline/`) operates as the official centralized civic grievance portal. | Closed authenticated government portal. |
| **Integration Architecture** | Self-contained platform complaint management with RLS and audit trails | Bridging platform tickets to BBMP Sahara requires an authorized REST webhook/API agreement with GBA CeG. | Retain internal complaint workflow; document requirements for external ticketing bridge. |

---

## 3. Municipal Authorization Roadmap for Full Real-Data Production Cutover

To achieve complete real-data cutover in future phases beyond reference data, the following formal administrative instruments must be executed:

1. **Data Processing Agreement (DPA):** Signed between the platform provider and Bengaluru Central City Corporation designating the Corporation as Data Controller and platform as Data Processor under the DPDP Act, 2023.
2. **Authorized GIS Shapefile Transfer:** Official transfer of internal sanitation beat vector layers and verified DWCC coordinate registers by the GBA GIS Cell.
3. **SWM Tariff Notification:** Certified copy of the gazetted Solid Waste Management User Fee schedule issued by the Central City Corporation Administrator.
4. **AIS-140 Vehicle Telemetry Gateway Access:** Authorized API credentials to ingest real-time GPS telemetry from contracted fleet monitoring servers.
5. **Municipal Payment Gateway Onboarding:** Formal merchant onboarding with the authorized municipal aggregator (e.g. SBI ePay / HDFC Bank Government Solutions).
