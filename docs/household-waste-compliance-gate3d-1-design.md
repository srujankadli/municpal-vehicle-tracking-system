# Gate 3D.1 — Household Waste Compliance, Driver Authority, and Fine Lifecycle Design

**Status:** Corrected Design Specification (Gate 3D.1.1 Documentation Alignment)  
**Date:** October 30, 2026  
**Timezone Reference:** `Asia/Kolkata` (IST, UTC+05:30)  
**Application Scope:** Smart Municipal Waste Management Platform  
**Target Municipalities:** Tier-1 Urban Local Bodies (incorporating Bruhat Bengaluru Mahanagara Palike / Bengaluru Central City Corporation reference standards)  
**Document Classification:** Architectural Blueprint, Statutory Enforcement Protocol, and Policy Alignment  

---

## Executive Summary & Tripartite Product Principles

This document establishes the end-to-end operational, legal, and software design for household waste collection compliance, field segregation inspections, driver violation reporting, authorized municipal penalties, and citizen dispute redressal.

The core design philosophy is founded on **Strict Tripartite Parity**, treating all three primary platform personas with equal product importance, UX fidelity, and architectural rigor:

```
                          ┌─────────────────────────────┐
                          │   Municipal Administration  │
                          │   (Executive Oversight,     │
                          │   Statutory Fine Authority, │
                          │   Appeals Adjudication)     │
                          └──────────────┬──────────────┘
                                         │
                   Formal Review         │ Policy, Tariffs,
                   & Authorization       │ Enforcement Mandate
                                         │
        ┌────────────────────────────────┴────────────────────────────────┐
        │                                                                 │
        ▼                                                                 ▼
┌─────────────────────────────┐                           ┌─────────────────────────────┐
│  Drivers & Field Operations │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─►│      Citizens & RWA         │
│  (Mobile-First Inspection,  │      Direct Service       │   (Compliance Visibility,   │
│   Evidence Capture, Safe    │     Delivery & Physical   │    Warning Explanations,    │
│   Collection Protocol)      │     Collection at Gate    │    Dispute & Fair Redress)  │
└─────────────────────────────┘                           └─────────────────────────────┘
```

1. **Drivers & Field Operations:** Empowered with mobile-first, high-contrast tools to inspect segregation, record collections, log safety flags, and document violations with photographic integrity. Drivers act strictly as field inspectors and reporters; they are prohibited from cash handling, arbitrary fine issuance, or retaliatory disputes.
2. **Citizens & Resident Welfare:** Given radical transparency into collection history, photo-verified inspection records, educational segregation guides, clear warning periods, transparent late-fee calculations, and accessible dispute/appeal mechanisms.
3. **Municipal Administration & Supervisors:** Provided with comprehensive verification queues, fine authorization controls grounded in statutory urban local body (ULB) bylaws, double-entry general ledger integration, fraud-prevention audits, and spatial compliance heatmaps across wards.

---

## 1. Existing Functionality Inventory

An exhaustive review of the running application (`waste_management_dev` on PostgreSQL, Express/TypeScript backend, React frontend) reveals substantial production-grade capabilities that must be reused without duplication:

| Functional Domain | Existing Implementation Artifacts | Reusable Capabilities & Constraints | Classification |
| :--- | :--- | :--- | :--- |
| **Authentication & IAM** | `src/middleware/auth.ts`, `001_initial_schema.sql` (`users`, `user_roles`, `user_tenant_memberships`) | JWT-based auth with `req.user.tenantId`, `userId`, `role`. Roles include `SYSTEM_ADMIN`, `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `COLLECTION_STAFF`, `CITIZEN_USER`. Tenant isolation enforced at gateway and session level. | `Existing verified functionality` |
| **Multi-Tenant RLS** | `004_roles_and_rls.sql`, `src/database/connection.ts` | Row-Level Security active on all operational tables using `SET LOCAL app.current_tenant_id = $1`. Database user `waste_app_user` operates under strict tenant sandboxing. | `Existing verified functionality` |
| **Property & Household Master** | `001_initial_schema.sql` (`properties`, `localities`, `wards`, `municipalities`) | Standard household entity is `properties`, uniquely keyed by `id` (UUID) with `property_identifier` (e.g. `PROP-2026-0001`), `property_type` (`RESIDENTIAL`, `COMMERCIAL`), `locality_id`, `citizen_user_id`, and `address_line`. | `Existing verified functionality` |
| **Fleet & Telemetry** | `005_vehicle_tracking.sql`, `src/services/telemetry.service.ts` | Real-time vehicle telemetry (`vehicle_telemetry_logs`), driver shifts (`vehicle_shifts`), and live vehicle spatial positions (`latest_vehicle_positions`) with Haversine distance computations. | `Existing verified functionality` |
| **Collection Routes & Stops** | `011_waste_collection_schedules.sql`, `012_driver_stop_logging.sql` (`collection_stop_logs`) | Supports planned routes and actual service stops. `collection_stop_logs` records `property_id`, `vehicle_id`, `driver_user_id`, `service_date`, `waste_category` (`ORGANIC_WET`, `RECYCLABLE_DRY`, `HAZARDOUS`, `BULK`, `MIXED`), and `collection_outcome` (`COLLECTED`, `PARTIALLY_COLLECTED`, `INACCESSIBLE`, `NOT_COLLECTED`, `SKIPPED`). | `Existing verified functionality` |
| **Billing & Payments** | `006_payments.sql` (`bills`, `payment_transactions`, `payment_events`) | Automated monthly billing, idempotency keys, stateful transaction processing (`PENDING`, `AUTHORIZED`, `SETTLED`, `FAILED`), and webhook event queues. | `Existing verified functionality` |
| **General Ledger & Accounting** | `002_accounting_ledger.sql` (`chart_of_accounts`, `journal_entries`, `journal_entry_lines`) | Double-entry accounting system with strict immutability. Account types include `ASSET` (Accounts Receivable), `REVENUE` (Fine & Tariff Revenue), `LIABILITY` (Unearned Deposits). | `Existing verified functionality` |
| **Citizen Complaints & Redress** | `010_complaint_redressal.sql` (`complaints`, `complaint_status_history`, `complaint_attachments`) | Citizen issue lifecycle (`SUBMITTED`, `ASSIGNED`, `IN_PROGRESS`, `RESOLVED`, `CLOSED`), SLA tracking, attachments with SHA-256 integrity hashes. | `Existing verified functionality` |
| **Municipal Reference Boundaries** | `waste_management_utf8` (connected via `src/config/reference-db.ts`) | Official Bengaluru Central City Corporation boundary and 63 statutory ward boundaries with complete bilingual (English/Kannada) metadata and verified spatial geometries. | `Existing verified functionality` |

---

## 2. Current Database Compatibility

To maintain strict schema integrity and avoid breaking existing functionality, the design delineates between **reusable existing tables** and **new proposed compliance entities**:

```
Existing Operational Tables (Unmodified)             Proposed Compliance Extension Tables
┌───────────────────────────────┐                   ┌─────────────────────────────────────────┐
│ properties                    │◄──────────────────┤ households                              │
│ (id, identifier, address_line)│                   │ (id, property_id, unit_number, qr_code) │
└──────────────┬────────────────┘                   └────────────────────┬────────────────────┘
               │                                                         │ 1:N
┌──────────────▼────────────────┐                   ┌────────────────────▼────────────────────┐
│ collection_stop_logs          │                   │ household_occupants                     │
│ (id, vehicle_id, driver_id)   │                   │ (id, household_id, citizen_user_id)     │
└──────────────┬────────────────┘                   └────────────────────┬────────────────────┘
               │                                                         │ 1:N
               │                                    ┌────────────────────▼────────────────────┐
               └───────────────────────────────────►│ compliance_inspections                  │
                                                    │ (id, stop_log_id, household_id, status) │
                                                    └────────────────────┬────────────────────┘
                                                                         │ 1:N
                                                    ┌────────────────────▼────────────────────┐
                                                    │ violation_reports                       │
                                                    │ (id, inspection_id, category, severity) │
                                                    └────────────────────┬────────────────────┘
                                                                         │ 1:N
                                                    ┌────────────────────▼────────────────────┐
                                                    │ penalty_notices (Phase 2 Civil Notice)  │
                                                    │ (id, violation_id, base_p, status, due) │
                                                    └────────────────────┬────────────────────┘
                                                                         │ 1:1
                                                    ┌────────────────────▼────────────────────┐
                                                    │ fine_appeals                            │
                                                    │ (id, notice_id, citizen_id, resolution) │
                                                    └─────────────────────────────────────────┘
```

### Table Mapping & Architectural Boundaries

| Existing Table | Role in Compliance Architecture | Modification Required? |
| :--- | :--- | :--- |
| `properties` | Serves as the physical cadastral/assessment parcel. Mapped to 1:N `households`. | **None.** Reused as-is. |
| `collection_stop_logs` | Represents the physical stop event on a route. Contains `driver_user_id`, `vehicle_id`, `service_date`. | **None.** New inspections link back via nullable `stop_log_id`. |
| `users` | Drivers (`COLLECTION_STAFF`), Supervisors (`FIELD_SUPERVISOR`), Admins (`MUNICIPAL_ADMIN`), Citizens (`CITIZEN`). | **None.** Standard JWT claims map directly to authorized actions. |
| `bills` | Existing recurring monthly sanitation utility bills. | **None.** Fines remain distinct civil instruments to prevent cross-contamination of utility bills. |
| `payment_transactions` | Captures financial settlement events. | **Polymorphic reference proposal:** `related_entity_type` (`BILL` vs `PENALTY_NOTICE`). |
| `journal_entries` | Books statutory penalties to general ledger. | **None.** Integration deferred until formal Municipal Finance policy approval. |

---

## 3. Household Collection Workflow

### Standard Operating Procedure (SOP-SWM-01)

The field collection process balances regulatory compliance with operational speed:

```mermaid
flowchart TD
    Start([Driver Arrives at Household]) --> Identify[1. Identify Household via QR Scan / Search / Geofence]
    Identify --> Inspect[2. Visual Segregation Inspection]
    Inspect --> SafetyCheck{Is Waste Safe?}
    
    %% Hazardous Branch
    SafetyCheck -- "NO: Hazardous / Bio / Sharp / Corrosive" --> UnsafeProtocol[ABORT COLLECTION: Trigger Unsafe Protocol]
    UnsafeProtocol --> CaptureUnsafeEvidence[Capture Safety Photo & Geo-Tag]
    UnsafeProtocol --> TagHazard[Select Hazard Class: BIO / CHEMICAL / SHARP]
    TagHazard --> AlertSupervisor[Dispatch Immediate Supervisor Alert]
    AlertSupervisor --> NotifyCitizenSafety[Emergency Safety Notice Sent to Citizen]
    
    %% Safe Branch
    SafetyCheck -- "YES: Ordinary Waste" --> SegregationCheck{Is Segregation Compliant?}
    
    SegregationCheck -- "YES: 100% Compliant" --> CollectClean[Collect Segregated Bins Wet / Dry]
    CollectClean --> LogCleanStop[Log Outcome: COLLECTED - Fully Compliant]
    LogCleanStop --> CompleteStop([Stop Complete])
    
    SegregationCheck -- "NO: Mixed / Contaminated" --> CollectMixed[COLLECT ORDINARY WASTE: Do Not Strand Household]
    CollectMixed --> CheckHistory[System Queries Rolling Household Violation History]
    CheckHistory --> DecisionTier{Offense Count in Ward Window?}
    
    DecisionTier -- "1st Incident" --> GenWarning[Generate Formal Warning Notice Level 1]
    DecisionTier -- "2nd Incident" --> GenWarning2[Generate Escalated Warning Level 2]
    DecisionTier -- "3rd+ Incident" --> RecommendFine[Submit Recommended Fine Tier]
    
    GenWarning --> CaptureEvidence[Driver Captures Contamination Photo]
    GenWarning2 --> CaptureEvidence
    RecommendFine --> CaptureEvidence
    
    CaptureEvidence --> SubmitInspection[Submit Inspection & Stop Log]
    SubmitInspection --> AsyncCitizenAlert[Push Notification & In-App Alert to Citizen]
    SubmitInspection --> ReviewQueue[Enters Municipal Supervisor Review Queue]
    ReviewQueue --> CompleteStop
```

### Protocol for Hazardous, Biomedical, and Unsafe Waste

> [!CAUTION]
> **Strict Driver Safety Guarantee:** Under Section 15 of the Solid Waste Management Rules (2016) and Occupational Safety Standards, drivers and sanitation field workers are **strictly prohibited** from handling uncontained medical waste, anatomical parts, broken glass/syringes, toxic chemicals, industrial solvents, or animal carcasses.

1. **Immediate Collection Abort:** The driver does **not** lift, empty, or compact the container.
2. **Safety Barrier:** Driver maintains a safe perimeter.
3. **Emergency Logging in Driver UI:** Driver taps **"Report Unsafe Waste"** (accessible via dedicated high-visibility red action button).
4. **Mandatory Tagging:** Driver selects the primary hazard category:
   - `HAZ_BIOMEDICAL`: Syringes, dressings, clinical needles, infectious materials.
   - `HAZ_CHEMICAL`: Acids, solvents, motor oil, flammable liquids.
   - `HAZ_SHARP`: Exposed glass shards, rusted industrial metals.
   - `HAZ_CORPSE_ANIMAL`: Animal carcasses.
5. **Photographic Proof:** Driver captures a wide-angle photograph highlighting the hazard tag and household doorway.
6. **Instant Escalation:** The platform dispatches an immediate high-priority task to the Ward Health Inspector and sends an automated emergency SMS/push advisory to the property owner warning of health endangerment. Specialized biomedical collection units (BMW-certified) are routed.

---

## 4. Driver Permissions and Mobile-First Screens

### Driver Authority Boundaries

| Action | Permitted? | Architectural & Legal Rationale | Classification |
| :--- | :---: | :--- | :--- |
| **Inspect segregation at gate** | Yes | Primary field inspection mandate under SWM by-laws. | `Proposed design` |
| **Capture photographic evidence** | Yes | In-app camera capture with server-validated timestamp. | `Proposed design` |
| **Recommend fine or violation level** | Yes | Advisory field report based on visual observation. | `Proposed design` |
| **Directly issue a legally binding fine** | **NO** | Quasi-judicial penalty imposition requires statutory delegated municipal authority. | `Requires legal or privacy review` |
| **Accept cash payment at gate** | **NO** | Total prohibition against cash handling eliminates extortion, bribery, and reconciliations. | `Requires municipal policy approval` |
| **Modify or delete submitted evidence** | **NO** | Tamper-evident, write-once audit log; files committed to SHA-256 storage. | `Proposed design` |
| **View citizen contact info or dispute logs** | **NO** | Prevents field confrontations, harassment, or intimidation of citizens. | `Requires legal or privacy review` |

### Driver Mobile Screen Inventory (Responsive / PWA Optimized)

```
┌────────────────────────────────────────────────────────────────────────┐
│                        DRIVER MOBILE SCREEN INVENTORY                   │
├─────────────────────┬──────────────────────┬───────────────────────────┤
│ Screen ID           │ Title / Route        │ Key UI Components & Interactions           │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **DRV-SCR-001**     │ Active Shift & Route │ - Shift Start / End toggle                │
│                     │ `/driver/route`      │ - Progress indicator: "Stop 42 of 120"     │
│                     │                      │ - High-contrast street navigation list    │
│                     │                      │ - Color-coded compliance badges           │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **DRV-SCR-002**     │ Household Gate Stop  │ - Big Action: "Scan Property QR"           │
│                     │ `/driver/stop/:id`   │ - Manual Lookup: Street # / Property ID   │
│                     │                      │ - Household details: Name masked, Type    │
│                     │                      │ - Prior rolling compliance indicator      │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **DRV-SCR-003**     │ Inspection & Segreg. │ - Big Green: "Compliant - Collect All"    │
│                     │ `/driver/inspect`    │ - Big Yellow: "Mixed Waste - Collect & Log"│
│                     │                      │ - Big Red: "Unsafe Waste - DO NOT COLLECT"│
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **DRV-SCR-004**     │ Evidence Capture     │ - Fullscreen camera view with crosshair   │
│                     │ `/driver/evidence`   │ - GPS Accuracy indicator                  │
│                     │                      │ - Contamination tags (e.g., "Plastic in   │
│                     │                      │   Wet", "Sanitary in Dry")                │
│                     │                      │ - Review & One-Click Submit               │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **DRV-SCR-005**     │ Daily Activity & Logs│ - Today's tally: 112 Collected, 8 Mixed,  │
│                     │ `/driver/history`    │   1 Unsafe.                               │
│                     │                      │ - Read-only timeline of logged stops      │
│                     │                      │ - Supervisor review status indicators     │
└─────────────────────┴──────────────────────┴───────────────────────────┘
```

---

## 5. Citizen Permissions and Portal Screens

### Citizen Rights & Information Boundaries

| Action | Permitted? | Privacy & Accountability Rule | Classification |
| :--- | :---: | :--- | :--- |
| **View property collection history** | Yes | Filterable timeline of all driver visits and collection outcomes. | `Proposed design` |
| **Inspect evidence photos of own house** | Yes | Photo viewer showing contamination bins. | `Requires legal or privacy review` |
| **View neighboring properties' data** | **NO** | Strict RLS; access restricted to authenticated tenant + citizen UUID. | `Existing verified functionality` |
| **View driver's real full name or phone**| **NO** | Displays only anonymized identifier (e.g. `Collector #402 / Vehicle KA-01-EA-4912`). | `Requires legal or privacy review` |
| **Dispute violation / Submit appeal** | Yes | Multi-stage appeal filing workflow within designated window. | `Proposed design` |
| **Pay fine through official gateway** | Yes | Direct settlement via approved digital payment gateway. | `Proposed design` |
| **Request segregation guidance** | Yes | One-click button requesting educational guidance materials. | `Proposed design` |

### Citizen Portal Screen Inventory

```
┌────────────────────────────────────────────────────────────────────────┐
│                        CITIZEN PORTAL SCREEN INVENTORY                  │
├─────────────────────┬──────────────────────┬───────────────────────────┤
│ Screen ID           │ Title / Route        │ Key UI Components & Interactions           │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **CTZ-SCR-001**     │ Waste Compliance Hub │ - Property Selector (for multi-property)  │
│                     │ `/citizen/compliance`│ - Compliance Grade Indicator              │
│                     │                      │ - Active Warnings Banner (Amber alert)    │
│                     │                      │ - Outstanding Penalties Card with countdown│
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **CTZ-SCR-002**     │ Violation & Evidence │ - Date & time of inspection (IST)         │
│                     │ `/citizen/violations`│ - Photo viewer modal                      │
│                     │                      │ - Specific contamination identified       │
│                     │                      │ - Educational guidance: "How to fix"      │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **CTZ-SCR-003**     │ Penalty Notice & Pay │ - Statutory notice PDF download           │
│                     │ `/citizen/notice/:id`│ - Fine Breakdown: Base P + Overdue Fees   │
│                     │                      │ - Grace Period countdown (Day 3 of 7)     │
│                     │                      │ - Action: "Pay Now"                       │
│                     │                      │ - Action: "File Dispute/Appeal"           │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **CTZ-SCR-004**     │ Dispute / Appeal Form│ - Ground for appeal dropdown              │
│                     │ `/citizen/appeal/:id`│ - Citizen explanation statement           │
│                     │                      │ - Counter-evidence photo/document upload  │
│                     │                      │ - Stage tracker: Submitted -> Review      │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **CTZ-SCR-005**     │ Segregation Handbook │ - Searchable waste sorting dictionary     │
│                     │ `/citizen/guide`     │ - Wet (Green) vs Dry (Blue) vs Sanit (Red)│
│                     │                      │ - Schedule lookup for Ward collection     │
└─────────────────────┴──────────────────────┴───────────────────────────┘
```

---

## 6. Municipal Administration Screens

### Administrative Oversight & Quasi-Judicial Role

Municipal Administrators (`MUNICIPAL_ADMIN`) and Ward Supervisors (`FIELD_SUPERVISOR`) hold exclusive legal authority under state municipal enactments to convert driver field violation reports into legally enforceable penalty notices.

### Administration Screen Inventory

```
┌────────────────────────────────────────────────────────────────────────┐
│                   MUNICIPAL ADMINISTRATION SCREEN INVENTORY             │
├─────────────────────┬──────────────────────┬───────────────────────────┤
│ Screen ID           │ Title / Route        │ Key UI Components & Interactions           │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **ADM-SCR-001**     │ Enforcement Command  │ - Ward-level compliance heatmap           │
│                     │ `/admin/compliance`  │ - Daily KPI ribbon: Inspections, Warnings,│
│                     │                      │   Penalties Issued, Collection Revenue    │
│                     │                      │ - Unsafe waste emergency queue            │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **ADM-SCR-002**     │ Violation Review Deck│ - Side-by-side photographic evidence view │
│                     │ `/admin/reviews`     │ - Driver report vs Citizen property record│
│                     │                      │ - Actions: "Issue Warning", "Authorize    │
│                     │                      │   Fine", "Dismiss Report"                 │
│                     │                      │ - Mandatory dismissal reason note         │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **ADM-SCR-003**     │ Appeals Adjudication │ - Dossier: Driver photo vs Citizen defense│
│                     │ `/admin/appeals`     │ - Hearing scheduling / Desk adjudication  │
│                     │                      │ - Actions: "Accept for Review", "Uphold", │
│                     │                      │   "Waive / Dismiss", "Reduce"             │
│                     │                      │ - Policy-governed escalation control      │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **ADM-SCR-004**     │ Penalty Policy Matrix│ - Tiered fine tariff configuration table  │
│                     │ `/admin/tariffs`     │ - Grace period definition (7 calendar days│
│                     │                      │ - Daily late fee rate (1.0% simple)       │
│                     │                      │ - Gazetted by-law reference links         │
├─────────────────────┼──────────────────────┼───────────────────────────┤
│ **ADM-SCR-005**     │ Financial & Audit Log│ - Double-entry reconciliation export      │
│                     │ `/admin/audit-ledger`│ - Collections vs Outstanding Receivables  │
│                     │                      │ - Complete immutable trail of supervisor  │
│                     │                      │   overrides and fine cancellations        │
└─────────────────────┴──────────────────────┴───────────────────────────┘
```

---

## 7. Violation and Evidence Lifecycle

To protect constitutional due process and prevent arbitrary abuse, an incident transitions through eight deterministic, irreversible stages:

```
┌──────────────┐     Contamination     ┌──────────────┐     Supervisor      ┌──────────────┐
│  Inspection  │──────────────────────►│  Violation   │────────────────────►│   Warning    │ (Offense 1-2)
│  (Gate Stop) │       Detected        │    Report    │       Review        └──────────────┘
└──────────────┘                       └──────┬───────┘                            │
                                              │                                    │ Habitual
                                              │ Severe / Repeat                    ▼ (Offense 3+)
                                              ▼                             ┌──────────────┐
                                       ┌──────────────┐  Administrative     │  Authorized  │
                                       │ Recommended  │────────────────────►│Penalty Notice│
                                       │    Penalty   │   Authorization     │   (Form 4)   │
                                       └──────────────┘                     └──────┬───────┘
                                                                                   │
                                      ┌────────────────────────────────────────────┴───────────┐
                                      │                                                        │
                              7-Day Grace / Pay                                           Within 15 Days
                                      │                                                        │
                                      ▼                                                        ▼
                               ┌──────────────┐       Formal Review                     ┌──────────────┐
                               │   Settled    │◄────────────────────────────────────────┤    Appeal    │
                               │   Payment    │            Fine Upheld /                │   Dispute    │
                               └──────────────┘            Penalty Paid                 └──────┬───────┘
                                                                                               │
                                                                                        Fine Dismissed
                                                                                               │
                                                                                               ▼
                                                                                        ┌──────────────┐
                                                                                        │  Resolution  │
                                                                                        │  (Dismissed) │
                                                                                        └──────────────┘
```

### Stage Definitions & Legal Boundaries

1. **`INSPECTION`:** The atomic act of evaluating waste at a property gate during an active vehicle shift. Records server-side date, time, driver UUID, vehicle UUID, and GPS location.
2. **`VIOLATION_REPORT`:** Created by a driver upon discovering non-compliance. Contains photographic evidence, category tags, and initial notes. **Generates zero accounting entries and carries zero legal debt liability.**
3. **`WARNING`:** Formal educational notice issued for early non-severe infractions within a defined window. Carries no monetary penalty.
4. **`RECOMMENDED_PENALTY`:** System- or driver-suggested monetary tariff based on municipal escalation rules. Remains purely advisory.
5. **`AUTHORIZED_PENALTY_NOTICE`:** Formal, legal municipal instrument signed digitally by an authorized municipal officer. **This is the exact point at which an Accounts Receivable ledger booking is created.**
6. **`PAYMENT`:** Settlement of the fine and applicable late fees via an approved payment gateway, resulting in ledger reconciliation.
7. **`APPEAL`:** Citizen-initiated dispute filed through the portal, traversing through five distinct stages (see Section 9).
8. **`RESOLUTION`:** Final administrative order either upholding, reducing, or dismissing the penalty.

---

## 8. Fine Calculation and Payment Lifecycle

### Mathematical Formulation & Business Rules

Let:
- $P$ be the immutable base penalty authorized by the municipality.
- $T_{\text{issue}}$ be the formal timestamp of fine authorization recorded by the **trusted server** in timezone `Asia/Kolkata` (IST).
- $T_{\text{grace\_end}}$ be the cutoff time of the grace period, defined strictly as:
  $$T_{\text{grace\_end}} = \text{DateAdd}(T_{\text{issue}}, 7\text{ calendar days}) \text{ at 23:59:59.999 IST}$$
- $d$ be the number of completed overdue calendar days beyond the 7-day grace period, evaluated using trusted server timestamps in `Asia/Kolkata`:
  $$d = \max\left(0, \left\lfloor \frac{T_{\text{eval}} - T_{\text{grace\_end}}}{24 \times 60 \times 60}\right\rfloor\right)$$
- The first daily increase applies on the **eighth calendar day** ($d = 1$).
- $r$ be the daily simple interest rate ($r = 0.01$, representing $1\%$ of the ORIGINAL fine per day).
- $A$ be the total current amount payable:
  $$A = P + \left(P \times 0.01 \times d\right)$$

### Core Calculation Properties

1. **Simple Addition, Never Compounding:** The late fee is calculated strictly on the original base fine $P$. Prior overdue increments never earn interest.
2. **Immutability of Base Fine $P$:** Under no circumstances is the base fine $P$ modified in the database.
3. **Absence of Arbitrary Cap:** **No 100% cap or ceiling has been approved.** The formula $A = P + (P \times 0.01 \times d)$ operates unbounded unless a specific maximum penalty ceiling is formally enacted by municipal council resolution and gazetted by-law. Any potential ceiling is classified as `Requires municipal policy approval` and `Requires legal or privacy review`.
4. **Trusted Server-Side Clock Authority:** Financial timestamps ($T_{\text{issue}}$, $T_{\text{eval}}$, $T_{\text{payment}}$) are **strictly generated by the database/application server**. Mobile device or driver terminal clocks are never trusted for time calculations.

### Currency Rounding Analysis & Unresolved Decision

> [!IMPORTANT]
> **Pending Policy Decision:** Banker's Rounding (Half to Even) is **not** an approved policy. The specific deterministic currency rounding rule must be formally selected and approved by Municipal Finance prior to code implementation.

#### Rounding Method Comparison on Edge Cases

| Base Fine ($P$) | Overdue Days ($d$) | Raw Calculated Interest ($P \times 0.01 \times d$) | Method A: Round Half-Up | Method B: Round Half-to-Even (Banker's) | Method C: Truncate / Floor | Method D: Exact Integer Paise Arithmetic |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **₹500.00** | 1 | ₹5.0000 | ₹5.00 | ₹5.00 | ₹5.00 | 500 paise |
| **₹250.50** | 1 | ₹2.5050 | ₹2.51 | ₹2.50 | ₹2.50 | 251 paise |
| **₹333.33** | 1 | ₹3.3333 | ₹3.33 | ₹3.33 | ₹3.33 | 333 paise |
| **₹333.33** | 7 | ₹23.3331 | ₹23.33 | ₹23.33 | ₹23.33 | 2333 paise |
| **₹125.75** | 2 | ₹2.5150 | ₹2.52 | ₹2.52 | ₹2.51 | 252 paise |

**Recommendation for Financial Governance:** The platform should adopt **Exact Integer Paise Arithmetic** (`base_fine_paise`), storing all financial amounts as integer cents/paise. However, because $1\%$ of an odd paise amount (e.g., $1\%$ of 33,333 paise = 333.33 paise) produces fractional paise, the municipality must choose whether fractional paise round Half-Up, Half-to-Even, or Floor.

### Exemplar Escalation Timeline (Base Fine $P = \text{₹}500.00$, Integer Paise Arithmetic)

| Calendar Day | Event / Server Timestamp (Asia/Kolkata) | Overdue Day ($d$) | Formula Applied | Amount Payable ($A$) |
| :---: | :--- | :---: | :--- | :---: |
| **Day 0** | Official Notice Issued (e.g. Oct 1, 10:00:00 IST) | $d = 0$ | Grace period active ($P$) | **₹500.00** |
| **Day 3** | Mid Grace Period (Oct 4, 15:30:00 IST) | $d = 0$ | Grace period active ($P$) | **₹500.00** |
| **Day 7** | Grace Period Cutoff (Oct 8, 23:59:59.999 IST) | $d = 0$ | Final millisecond of grace period | **₹500.00** |
| **Day 8** | First Overdue Day (Oct 9, 00:00:00.000 IST) | $d = 1$ | $₹500 + (₹500 \times 0.01 \times 1)$ | **₹505.00** |
| **Day 14** | Overdue Day 7 (Oct 15, 12:00:00.000 IST) | $d = 7$ | $₹500 + (₹500 \times 0.01 \times 7)$ | **₹535.00** |
| **Day 30** | Overdue Day 23 (Oct 31, 18:00:00.000 IST) | $d = 23$ | $₹500 + (₹500 \times 0.01 \times 23)$ | **₹615.00** |
| **Day 120**| Extended Overdue (Jan 29, 00:00:00.000 IST) | $d = 113$| $₹500 + (₹500 \times 0.01 \times 113)$ | **₹1,065.00** |

---

## 9. Appeals and Dispute Process

### Multi-Stage Appeal Lifecycle

To ensure strict legal compliance, appeal handling is structured into five distinct, sequential stages:

```
┌─────────────────┐       Citizen Action
│ 1. SUBMITTED    │ ───────────────────────────────────────────┐
└─────────────────┘                                            │
         │                                                     │ Escalation Continues
         ▼ Automated Gateway Acknowledgement                   │ (No Automatic Stay)
┌─────────────────┐                                            │
│ 2. ACKNOWLEDGED │ ───────────────────────────────────────────┤
└─────────────────┘                                            │
         │                                                     │
         ▼ Supervisor Preliminary Screen                       │
┌─────────────────┐                                            │
│ 3. ACCEPTED FOR │ ◄── Stay Proposed Here ───────────────────┘
│    REVIEW       │     (Subject to Municipal Legal Approval)
└─────────────────┘
         │
         ▼ Case Under Investigation
┌─────────────────┐
│ 4. UNDER REVIEW │
└─────────────────┘
         │
         ▼ Formal Adjudication Order
┌─────────────────┐
│ 5. RESOLVED     │ ──► [UPHELD / REDUCED / DISMISSED]
└─────────────────┘
```

1. **Stage 1: Appeal Submitted:** Citizen transmits an appeal form with reason category, statement, and optional attachments.
2. **Stage 2: Appeal Received and Acknowledged:** Server validates filing prerequisites (within statutory filing window), logs server-side timestamp, and issues an automated acknowledgment receipt. **Filing an appeal does NOT automatically pause fine escalation.**
3. **Stage 3: Appeal Accepted for Formal Review:** A municipal supervisor reviews the filing for prima facie merit. If accepted, the case transitions to formal docket review.
   > [!IMPORTANT]
   > **Policy Dependency:** The proposed rule to pause late-fee accrual ($d$) during Stage 3 and Stage 4 is **strictly subject to municipal policy and legal approval**. Under municipal bylaws, if an appeal is found frivolous or abusive, accrued interest may be retroactively reinstated.
4. **Stage 4: Appeal Under Review:** Formal examination of driver photographs, GPS tracks, property historical compliance, and citizen-provided counter-evidence.
5. **Stage 5: Appeal Resolved:** The adjudicating officer issues a written statutory order:
   - *Dismissed / Waived:* Fine canceled in its entirety; reversing journal entry posted.
   - *Reduced:* Fine lowered to a lesser amount or converted to a formal warning.
   - *Upheld / Rejected:* Original fine reaffirmed; overdue accrual resumes according to municipal policy.

---

## 10. Proposed Database Entities

The following five normalized relational tables are designed for inclusion in the operational database (`waste_management_dev` / UTF-8 schema) in a subsequent implementation gate. All tables strictly enforce multi-tenant isolation via `tenant_id` and RLS policies.

### 1. `compliance_inspections`
Tracks every gate inspection performed by a collection driver during a shift.

```sql
CREATE TABLE compliance_inspections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    stop_log_id UUID REFERENCES collection_stop_logs(id) ON DELETE SET NULL,
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
    inspection_timestamp TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, -- Trusted server clock
    inspection_outcome VARCHAR(32) NOT NULL, -- COMPLIANT, MIXED_WASTE, UNSAFE_HAZARDOUS, INACCESSIBLE
    safety_hazard_category VARCHAR(32),      -- NONE, BIO_MEDICAL, CHEMICAL, SHARP, TOXIC, CORPSES
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_inspection_outcome CHECK (inspection_outcome IN ('COMPLIANT', 'MIXED_WASTE', 'UNSAFE_HAZARDOUS', 'INACCESSIBLE')),
    CONSTRAINT chk_safety_hazard CHECK (safety_hazard_category IN ('NONE', 'BIO_MEDICAL', 'CHEMICAL', 'SHARP', 'TOXIC', 'CORPSES'))
);

CREATE INDEX idx_compliance_inspections_tenant_prop ON compliance_inspections(tenant_id, property_id);
CREATE INDEX idx_compliance_inspections_timestamp ON compliance_inspections(tenant_id, inspection_timestamp DESC);
```

### 2. `violation_reports`
Created when an inspection outcome is `MIXED_WASTE` or `UNSAFE_HAZARDOUS`.

```sql
CREATE TABLE violation_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    inspection_id UUID NOT NULL REFERENCES compliance_inspections(id) ON DELETE CASCADE,
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    reported_by_driver_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    violation_category VARCHAR(64) NOT NULL, -- UNSEGREGATED_DOMESTIC, WET_IN_DRY, DRY_IN_WET, HAZARDOUS_DUMPING, LITTERING_SURROUND
    severity_level VARCHAR(16) NOT NULL,    -- LOW, MEDIUM, HIGH, CRITICAL
    driver_notes TEXT,
    workflow_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_REVIEW', -- PENDING_REVIEW, WARNING_ISSUED, PENALTY_RECOMMENDED, DISMISSED, ACTIONED
    supervisor_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    supervisor_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_violation_status CHECK (workflow_status IN ('PENDING_REVIEW', 'WARNING_ISSUED', 'PENALTY_RECOMMENDED', 'DISMISSED', 'ACTIONED'))
);

CREATE INDEX idx_violation_reports_pending ON violation_reports(tenant_id, workflow_status) WHERE workflow_status = 'PENDING_REVIEW';
CREATE INDEX idx_violation_reports_property ON violation_reports(tenant_id, property_id, created_at DESC);
```

### 3. `violation_evidence`
Photographic and sensor evidence supporting a violation report.

```sql
CREATE TABLE violation_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    violation_report_id UUID NOT NULL REFERENCES violation_reports(id) ON DELETE CASCADE,
    file_storage_uri VARCHAR(512) NOT NULL,
    sha256_hash CHAR(64) NOT NULL,           -- Verifies file content integrity
    mime_type VARCHAR(64) NOT NULL,          -- image/jpeg, image/png
    file_size_bytes INTEGER NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL,        -- Captured timestamp
    latitude NUMERIC(10, 7),
    longitude NUMERIC(10, 7),
    accuracy_meters NUMERIC(6, 2),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_violation_evidence_report ON violation_evidence(tenant_id, violation_report_id);
```

### 4. `penalty_notices`
The formal municipal financial instrument issued to a property.

```sql
CREATE TABLE penalty_notices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    notice_number VARCHAR(64) NOT NULL UNIQUE, -- e.g. PN-2026-BLR-0001
    violation_report_id UUID NOT NULL REFERENCES violation_reports(id) ON DELETE RESTRICT,
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    citizen_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    authorized_by_officer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    base_fine_paise INTEGER NOT NULL,          -- Immutable base fine P in integer paise
    issue_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, -- Official notice issue date (Server Clock)
    grace_period_end_date TIMESTAMPTZ NOT NULL, -- Issue date + 7 calendar days at 23:59:59.999 IST
    daily_late_rate NUMERIC(5, 4) NOT NULL DEFAULT 0.0100, -- 1.0% per day simple
    notice_status VARCHAR(32) NOT NULL DEFAULT 'AUTHORIZED', -- AUTHORIZED, APPEAL_PENDING, APPEAL_REVIEW, PAID, DISMISSED, WRITTEN_OFF
    payment_transaction_id UUID REFERENCES payment_transactions(id) ON DELETE SET NULL,
    paid_at TIMESTAMPTZ,
    settled_amount_paise INTEGER,
    journal_entry_id UUID REFERENCES journal_entries(id) ON DELETE SET NULL, -- Booking upon formal authorization
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_penalty_status CHECK (notice_status IN ('AUTHORIZED', 'APPEAL_PENDING', 'APPEAL_REVIEW', 'PAID', 'DISMISSED', 'WRITTEN_OFF')),
    CONSTRAINT chk_positive_fine CHECK (base_fine_paise > 0)
);

CREATE INDEX idx_penalty_notices_prop ON penalty_notices(tenant_id, property_id);
CREATE INDEX idx_penalty_notices_status ON penalty_notices(tenant_id, notice_status);
CREATE INDEX idx_penalty_notices_grace ON penalty_notices(tenant_id, grace_period_end_date) WHERE notice_status = 'AUTHORIZED';
```

### 5. `fine_appeals`
Captures citizen disputes, formal hearing records, and municipal adjudications.

```sql
CREATE TABLE fine_appeals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    penalty_notice_id UUID NOT NULL REFERENCES penalty_notices(id) ON DELETE RESTRICT,
    appellant_citizen_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    appeal_reason_category VARCHAR(64) NOT NULL, -- FALSE_IDENTIFICATION, NEIGHBOR_DUMPING, SEGREGATION_DISPUTED, CCTV_CONTRADICTION, EXTENUATING_CIRCUMSTANCE
    citizen_statement TEXT NOT NULL,
    counter_evidence_uri VARCHAR(512),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    acknowledged_at TIMESTAMPTZ,
    accepted_for_review_at TIMESTAMPTZ,
    appeal_status VARCHAR(32) NOT NULL DEFAULT 'SUBMITTED', -- SUBMITTED, ACKNOWLEDGED, ACCEPTED_FOR_REVIEW, UNDER_REVIEW, UPHELD, DISMISSED, REDUCED
    escalation_paused BOOLEAN NOT NULL DEFAULT FALSE,       -- Controlled by municipal policy approval
    adjudicated_by_officer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    adjudicated_at TIMESTAMPTZ,
    adjudication_order_text TEXT,
    revised_fine_paise INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_appeal_status CHECK (appeal_status IN ('SUBMITTED', 'ACKNOWLEDGED', 'ACCEPTED_FOR_REVIEW', 'UNDER_REVIEW', 'UPHELD', 'DISMISSED', 'REDUCED'))
);

CREATE INDEX idx_fine_appeals_notice ON fine_appeals(tenant_id, penalty_notice_id);
CREATE INDEX idx_fine_appeals_status ON fine_appeals(tenant_id, appeal_status);
```

### Row-Level Security (RLS) Policies

All five compliance tables shall be protected by standard multi-tenant RLS:

```sql
ALTER TABLE compliance_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE violation_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE violation_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE penalty_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE fine_appeals ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_compliance_inspections ON compliance_inspections
    USING (tenant_id::text = current_setting('app.current_tenant_id', true));

CREATE POLICY tenant_isolation_violation_reports ON violation_reports
    USING (tenant_id::text = current_setting('app.current_tenant_id', true));

CREATE POLICY tenant_isolation_violation_evidence ON violation_evidence
    USING (tenant_id::text = current_setting('app.current_tenant_id', true));

CREATE POLICY tenant_isolation_penalty_notices ON penalty_notices
    USING (tenant_id::text = current_setting('app.current_tenant_id', true));

CREATE POLICY tenant_isolation_fine_appeals ON fine_appeals
    USING (tenant_id::text = current_setting('app.current_tenant_id', true));
```

---

## 11. Accounting Safeguards & Decoupled General Ledger Integration

> [!IMPORTANT]
> **Separation of Compliance Implementation from Accounting Policy:**  
> Under executive directives and Gate 3D.1.3 architecture alignment, accounting policy remains unconfirmed (`accountingPolicyConfirmed: false`).  
> **Accounts 1210, 4110, and 4120 are NOT provisioned in Migration 015.**  
> Compliance inspections, driver violation recommendations, supervisor warnings, and civil penalty notices in Phase 1 operate purely as statutory civil enforcement records with **zero General Ledger entries**. The double-entry accounting integration designed below is a separate, approval-gated module that will be activated only when Municipal Finance and Legal Counsel formally execute an accounting order.

### Lifecycle Timing of Future Accounting Entries (Approval-Gated Module)

To prevent fraudulent or fictitious debt creation, accounting entries are strictly aligned with statutory legal authority:

```
Field Inspection & Driver Recommendation ──► ZERO Accounting Impact (No Receivable Recognized)
Supervisor Formally Authorizes Fine     ──► ZERO Accounting Impact in Phase 1
                                            (Future Bridge: DEBIT Penalties Receivable 1210,
                                             CREDIT Fine Revenue 4110 upon Policy Approval)
Citizen Settles Fine + Late Interest    ──► Future Bridge: DEBIT Treasury Clearing 1010,
                                             CREDIT Penalties Receivable 1210 & Late Interest 4120
Appeal Adjudicated & Fine Dismissed     ──► Future Bridge: Reversal Journal Entry
```

### Detailed Journal Entry Scenarios

1. **At Inspection or Recommendation Stage:**
   - **No Journal Entry is Created.** Field violation reports and driver recommendations carry zero financial validity and do not constitute legal receivables.
2. **Upon Formal Fine Authorization (Day 0):**
   - A legally enforceable debt is established by an authorized municipal officer.
   - Entry:
     - `DR 1210 (Penalties Receivable - Municipal Wards)`: $P$
     - `CR 4110 (Revenue - Solid Waste Non-Compliance Fines)`: $P$
3. **Upon Settlement During Grace Period (Day 5, $A = P$):**
   - Entry:
     - `DR 1010 (Treasury Clearing / Cash)`: $P$
     - `CR 1210 (Penalties Receivable - Municipal Wards)`: $P$
4. **Upon Settlement After Grace Period (Day 14, Overdue $d = 7$, Total $A = P + \text{Late Fee}$):**
   - Entry:
     - `DR 1010 (Treasury Clearing / Cash)`: $P + \text{Late Fee}$
     - `CR 1210 (Penalties Receivable - Municipal Wards)`: $P$
     - `CR 4120 (Revenue - Statutory Late Interest Charges)`: $\text{Late Fee}$
5. **Upon Appeal Approval and Penalty Dismissal / Waiver:**
   - Entry:
     - `DR 4110 (Revenue - Solid Waste Non-Compliance Fines)`: $P$
     - `CR 1210 (Penalties Receivable - Municipal Wards)`: $P$
     - *Memo: Reversal order issued by Municipal Adjudicator.*
6. **Refund Scenario (Citizen Paid Prior to Appeal Being Upheld):**
   - Entry:
     - `DR 4110 (Revenue - Solid Waste Non-Compliance Fines)`: $P$
     - `DR 4120 (Revenue - Statutory Late Interest Charges)`: $\text{Late Fee}$
     - `CR 2150 (Accounts Payable - Citizen Refund Clearing)`: Total
     - Subsequent disbursement debits `2150` and credits Treasury `1010`.

---

## 12. Systematic Inventory and Labeling of Assumptions

Every assumption, proposed operational target, and policy assertion in this document is explicitly categorized according to governance criteria:

| Item / Topic | Description & Current Context | Classification Label | Governing Authority / Dependency |
| :--- | :--- | :--- | :--- |
| **Authentication & Roles** | JWT with tenant isolation and roles (`COLLECTION_STAFF`, `CITIZEN_USER`, `MUNICIPAL_ADMIN`, etc.). | `Existing verified functionality` | Core Application Architecture |
| **Double-Entry General Ledger** | Existing tables `chart_of_accounts`, `journal_entries`, `journal_entry_lines`. | `Existing verified functionality` | Core Financial Engine |
| **Property Master Entities** | Canonical household entity `properties` linked to wards and localities. | `Existing verified functionality` | Core Database Schema |
| **25-Second Gate Stop Target** | Operational SLA target for driver gate inspection and QR scan. | `Proposed design` | Field Operations Committee |
| **Mobile-First Driver Workflow** | Driver UI screens for stop logs, camera capture, and hazard flagging. | `Proposed design` | UX & Engineering Specification |
| **Citizen Self-Service Portal** | Compliance history, photo inspection modal, and dispute submission. | `Proposed design` | Product Specification |
| **RWA-Related Aggregations** | Grouped compliance scores and bulk reports for Resident Welfare Associations. | `Requires municipal policy approval` | Urban Local Body Citizen Engagement Cell |
| **Evidence & Photo Retention Period**| 180-day storage for undisputed inspection photos; permanent retention for disputed. | `Requires legal or privacy review` | Municipal Data Privacy & Legal Cell |
| **GPS Metadata & Geofencing** | Capturing driver coordinates and validating $\le 50$m proximity to property. | `Requires further technical investigation` | Field Device Telemetry Benchmark |
| **Offline Driver Sync & Conflict** | IndexedDB local storage and background sync for zero-connectivity zones. | `Requires further technical investigation` | Mobile Client Architecture |
| **Statutory Escalation Rate (1%/day)**| Simple daily 1% late fee addition ($A = P + [P \times 0.01 \times d]$). | `Requires municipal policy approval` | Gazetted Municipal By-laws |
| **Currency Rounding Method** | Selection between Half-Up, Banker's (Half-to-Even), or Floor on fractional paise. | `Requires municipal policy approval` | Municipal Chief Financial Officer |
| **Appeal Stay on Escalation** | Proposed rule to freeze overdue day counter ($d$) when appeal is accepted for review. | `Requires municipal policy approval` | Municipal Legal Cell |
| **Fine Issuance Exclusivity** | Total prohibition against drivers levying fines or accepting cash. | `Requires legal or privacy review` | Karnataka Municipal Corporations Act |
| **Unsafe Waste Abort Protocol** | Immediate collection halt on biomedical, hazardous, sharp, or toxic waste. | `Proposed design` | SWM Rules 2016 & Worker Safety Standards |

---

## 13. Security and Legal Approval Requirements

### Statutory Delegation & Municipal Validity

1. **Constitutional & State Law Authority:** Municipal solid waste fines must strictly derive authority from Section 431 of the Karnataka Municipal Corporations Act (1976), the Solid Waste Management Rules (2016), and BBPS Municipal By-laws (2020).
2. **Non-Delegable Quasi-Judicial Power:** Drivers and private contracted collection operators **cannot legally levy fines**. All fines generated by the system are held in `PENDING_REVIEW` until an officer with gazetted delegated authority signs the electronic notice.
3. **Evidence Tamper-Resistance:**
   - Photographs must contain cryptographic SHA-256 hashes generated at client capture time.
   - GPS coordinates must verify that the driver was within proximity of the property centroid at the timestamp of inspection.
4. **Data Privacy & Personal Identifiable Information (PII):**
   - Property evidence photos must strictly focus on waste containers.
   - Client applications must display warning overlays instructing drivers never to photograph human faces, interior residential rooms, or minor children.
   - Photos must be stored in private, signed-URL storage buckets with clear retention policies.

---

## 14. Implementation Sequence

The transition from this design to production deployment is planned across five sequential, non-disruptive implementation gates:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   IMPLEMENTATION ROADMAP (GATES 3D.2 - 3D.6)           │
├─────────────────────┬──────────────────────────────────────────────────┤
│ Gate & Title        │ Core Scope of Work                               │
├─────────────────────┼──────────────────────────────────────────────────┤
│ **Gate 3D.2**       │ Database Migration & Domain Entities             │
│ Schema Provisioning │ - Apply Migration `015_household_compliance.sql` │
│                     │ - Create the 5 compliance tables + RLS policies  │
│                     │ - Integrate double-entry ledger accounts (4110)  │
├─────────────────────┼──────────────────────────────────────────────────┤
│ **Gate 3D.3**       │ Backend Services & Escalation Engine             │
│ Backend Logic       │ - Implement `ComplianceInspectionService`        │
│                     │ - Implement deterministic $A = P + [P(0.01)d]$   │
│                     │ - Server-side cron for daily midnight fee updates│
│                     │ - REST API endpoints for Driver/Citizen/Admin    │
├─────────────────────┼──────────────────────────────────────────────────┤
│ **Gate 3D.4**       │ Driver Mobile-First Experience                   │
│ Driver Portal       │ - PWA / Responsive UI for `/driver/inspect`      │
│                     │ - In-app camera capture with GPS checks          │
│                     │ - High-contrast offline storage & queue sync     │
├─────────────────────┼──────────────────────────────────────────────────┤
│ **Gate 3D.5**       │ Citizen Hub & Dispute Redressal                  │
│ Citizen Portal      │ - Compliance Hub & Fine Payment UI               │
│                     │ - Photo evidence inspector modal                 │
│                     │ - Multi-stage dispute / Appeal submission UI     │
├─────────────────────┼──────────────────────────────────────────────────┤
│ **Gate 3D.6**       │ Administrative Review Deck & Acceptance          │
│ Admin & E2E Tests   │ - Supervisor evidence approval queue             │
│                     │ - Appeals adjudication console                   │
│                     │ - 30+ automated E2E integration test suite       │
└─────────────────────┴──────────────────────────────────────────────────┘
```

---

## 15. Comprehensive Test Scenarios

The future implementation must pass all 32 structured acceptance test scenarios before gate sign-off:

### A. Driver Inspections & Evidence Capture
- **TC-DRV-01:** Driver logs compliant collection stop $\to$ `compliance_inspections` recorded with status `COMPLIANT`; no violation created.
- **TC-DRV-02:** Driver logs mixed waste $\to$ requires at least one photograph $\to$ rejection if photo missing.
- **TC-DRV-03:** Driver logs hazardous syringe/biomedical waste $\to$ collection marked `UNSAFE_HAZARDOUS` $\to$ collection aborted $\to$ emergency notification dispatched.
- **TC-DRV-04:** Driver attempts to issue fine directly $\to$ HTTP 403 Forbidden (drivers lack `fine:authorize` permission).
- **TC-DRV-05:** Tamper detection: client modifies photo bytes after hash calculation $\to$ backend rejects payload with `EVIDENCE_HASH_MISMATCH`.

### B. Citizen Access & Privacy
- **TC-CTZ-01:** Citizen queries `/api/citizen/properties/:id/compliance` for owned property $\to$ HTTP 200 OK with inspection history.
- **TC-CTZ-02:** Citizen attempts to query neighbor's property $\to$ RLS blocks query; returns HTTP 404/403.
- **TC-CTZ-03:** Citizen views photo evidence $\to$ URL served via short-lived signed HMAC token (valid 15 minutes).
- **TC-CTZ-04:** Citizen views driver info $\to$ driver full name and phone number are stripped from response.

### C. Fine Calculations & Grace Periods ($A = P + [P \times 0.01 \times d]$)
- **TC-CALC-01:** Fine issued on Oct 1 $\to$ checked on Oct 7 at 23:59:59 IST $\to d = 0 \implies A = P$.
- **TC-CALC-02:** Checked on Oct 8 at 00:00:00 IST (Day 8) $\to d = 1 \implies A = P + (P \times 0.01 \times 1)$.
- **TC-CALC-03:** Checked on Oct 15 at 12:00:00 IST (Day 15) $\to d = 8 \implies A = P + (P \times 0.01 \times 8)$.
- **TC-CALC-04:** Client clock manipulation test: driver/client terminal clock set forward by 10 days $\to$ backend ignores client time and calculates based solely on server time $\to d$ unaffected.
- **TC-CALC-05:** Long-duration overdue: checked at $d = 120$ days $\to$ fee continues linear progression without arbitrary cap unless municipal policy ceiling is configured.

### D. Multi-Stage Appeals & Stay
- **TC-APP-01:** Citizen submits appeal on Day 5 (within grace period) $\to$ status transitions to `SUBMITTED`, then `ACKNOWLEDGED`. Late fee counter continues normal evaluation until formal acceptance.
- **TC-APP-02:** Supervisor marks appeal as `ACCEPTED_FOR_REVIEW` $\to$ policy-configured stay applied; overdue day counter frozen.
- **TC-APP-03:** Supervisor upholds appeal (Citizen wins) $\to$ penalty status `DISMISSED` $\to$ ledger reversing journal entry posted.
- **TC-APP-04:** Supervisor rejects appeal $\to$ penalty status returns to `AUTHORIZED`; unpauses counter according to municipal policy.

### E. Multi-Tenant RLS & Security
- **TC-SEC-01:** Cross-tenant penetration: Tenant B administrator queries Tenant A's violation reports $\to$ zero rows returned.
- **TC-SEC-02:** SQL injection test on `property_identifier` and search query parameters $\to$ sanitized; parameter binding verified.

---

## 16. Risks and Unresolved Questions

| ID | Operational / Technical Risk | Impact | Recommended Mitigation |
| :---: | :--- | :--- | :--- |
| **R-1** | **Driver Offline Sync Latency:** Drivers operate in basement gates or narrow gullies with zero cellular connectivity. | High | Implement IndexedDB local caching on Driver PWA; cache offline stops and retry uploads with exponential backoff upon network restoration. |
| **R-2** | **Legal Authority for Daily Late Fees:** State municipal acts often require express gazetted notification for interest increases. | High | Obtain formal written confirmation from Municipal Legal Cell before setting `daily_late_rate` $> 0$; maintain configuration toggle to disable interest if legally challenged. |
| **R-3** | **Cloud Storage Egress & Privacy Costs:** Storing 50,000 high-resolution photos per month causes storage bloat and bandwidth costs. | Medium | Client-side compression to max $1280 \times 720$ JPEG at 75% quality ($\approx 250$ KB/image); automated cold-storage tiering to S3 Glacier after 90 days. |
| **R-4** | **Retaliatory Citizen Disputes Against Drivers:** Citizens confronting sanitation workers at the gate following fine notifications. | Critical | Keep driver names anonymous; emphasize in notifications that fines are issued by the Municipal Health Office, not the collection worker. |
| **R-5** | **Currency Rounding Policy Mandate:** Risk of rounding discrepancies between municipal accounting ledger and citizen payment gateway. | Medium | Require Municipal Finance approval on integer paise rounding rules prior to code implementation in Gate 3D.3. |

---

## 17. Stop Condition & Governance Verification

This document represents the corrected design specification for Gate 3D.1.1. In accordance with strict gate constraints:
- **No application code has been modified.**
- **No migrations or database tables have been created.**
- **No payment gateways or external services have been enabled.**
- **Operational database `waste_management_dev` and Reference database `waste_management_utf8` remain untouched.**

**Status:** Awaiting explicit user approval before proceeding to implementation in Gate 3D.2.
