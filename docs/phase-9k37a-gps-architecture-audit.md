# Phase 9K.37A — GPS Tracking Reality Audit and Architecture Diagnosis

**Audit Timestamp:** 2026-10-28  
**Environment:** Local Municipal Pilot (Node.js 20+, Express 5, PostgreSQL 16+, React 18, TypeScript)  
**Corpus / System:** Smart Municipal Vehicle Tracking & Waste Management System  
**Status:** COMPLETE AUDIT — BASELINE ESTABLISHED

---

## 1. Executive Summary & Core Diagnosis

A thorough investigation of the municipal vehicle tracking subsystem was conducted across frontend components, API routes, database schemas, and background processes.

### Key Finding: Why GPS Tracking Does Not Feel Real
The existing platform contains a **production-hardened database schema and secure telemetry ingestion API**, but **fails to deliver a realistic tracking experience** due to four root causes:

1. **Hardcoded Vehicle Coordinates in Frontend SVG Maps:**
   - In `frontend/src/screens/citizen/CitizenTracking.tsx` (line 218), the vehicle marker is rendered at static SVG coordinates:
     ```tsx
     <g transform={`translate(295, 180) rotate(${selectedVehicle.heading_degrees || 85})`}>
     ```
   - In `frontend/src/screens/admin/AdminTracking.tsx` (line 398), the vehicle marker is similarly fixed at:
     ```tsx
     <g transform={`translate(340, 180) rotate(${selectedVehicle.heading_degrees || 90})`}>
     ```
   - Incoming WGS84 GPS coordinates (`latitude`, `longitude`) returned by the API are displayed as text numbers in a metric tile, but are **never converted or mapped to coordinates on the SVG canvas**. The truck icon never moves.

2. **Static Seed Data with Rapid Expiry:**
   - In `src/db/seed.ts` (lines 354–377), Truck 1 is seeded with a single static coordinate `(18.5215000, 73.8575000)` timestamped 15 seconds before seed execution.
   - Because no subsequent telemetry is generated, within **60 seconds** the vehicle position transitions to `STALE`, and within **300 seconds** to `UNAVAILABLE` (per `TrackingService.calculateFreshness`).
   - The user sees a frozen marker that quickly reports "Signal Delayed / Unavailable".

3. **Absence of a Local GPS Route Simulator Engine:**
   - While the payment subsystem possesses a full sandbox simulator (`MOCK_GATEWAY` in `payment-sandbox.test.ts` and `CitizenBills.tsx`), **no GPS simulation engine existed** in `src/services/` or `scripts/`.
   - The system had no background worker or interactive trigger to feed timed GPS breadcrumbs into `POST /api/v1/telemetry/ingest`.

4. **Absence of Physical Hardware Integration:**
   - No physical GPS tracking devices (e.g., AIS-140 GPS/GSM trackers, OBD-II dongles, or smartphone telemetry clients) are connected or configured.
   - Dedicated TCP/UDP socket servers, MQTT brokers, or raw NMEA/binary frame parsers are **NOT IMPLEMENTED**.

---

## 2. Detailed Data Path Trace

### 2.1 GPS Map and Vehicle Marker Components
- **Citizen Portal (`CitizenTracking.tsx`):**
  - Displays a vector SVG canvas (`viewBox="0 0 600 360"`) with decorative road arteries and neighborhood landmarks.
  - Marker transformation is hardcoded to `translate(295, 180)`.
  - Rotates by `heading_degrees` if available, but position is completely static.
- **Authority Console (`AdminTracking.tsx`):**
  - Displays an arterial municipal SVG canvas with depot and processing plant landmarks.
  - Marker transformation is hardcoded to `translate(340, 180)`.
  - Position remains completely static regardless of fleet movement.

### 2.2 Telemetry Delivery Mechanism (Polling vs Push)
- **Current Mechanism:** HTTP REST Polling.
  - `CitizenTracking.tsx` polls `GET /api/v1/citizen/tracking` every 15,000 ms (15 seconds).
  - `AdminTracking.tsx` polls `GET /api/v1/authority/tracking` every 15,000 ms (15 seconds).
- **Push Telemetry (WebSockets / SSE):**
  - `NOT IMPLEMENTED`. Express server does not configure `ws` or Server-Sent Events for location streaming.
  - Polling at 15-second intervals is functionally adequate for local testing provided coordinates actually change between intervals, but fails when the backend has no new coordinates.

### 2.3 Backend Telemetry & Location APIs
- **`POST /api/v1/telemetry/ingest`:**
  - Authenticates in-vehicle hardware via `X-Device-Token` header.
  - SHA-256 token hashing verified against `tracking_devices` table under a scoped database RLS policy (`app.device_auth_lookup = 'true'`).
  - Enforces strict anti-spoofing: vehicle and tenant identities are derived from the database device binding, not client payload.
  - Validates coordinate bounds: Latitude $\in [-90, 90]$, Longitude $\in [-180, 180]$, contextual rejection of $(0.0, 0.0)$.
  - Enforces clock skew limit (rejects future timestamps > 30s) and speed limits (rejects $> 140$ km/h).
  - Enforces monotonic sequencing: Rejects out-of-order or duplicate telemetry with HTTP 409 (`REPLAYED_OR_OUT_OF_ORDER_TELEMETRY`).
  - Dual-layer rate limiting: IP rate limiting before authentication, per-device token-bucket rate limiting after authentication.
- **`GET /api/v1/citizen/tracking`:**
  - Citizen role check (`requireCitizenRole` middleware).
  - Verified property locality boundary: Citizens can only observe vehicles actively serving localities where they own or occupy registered properties (`properties` table).
  - Full PII and security stripping: Device serials, tokens, and driver phone numbers are never returned.
- **`GET /api/v1/authority/tracking`:**
  - Role-gated: Allows `MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`, `SUPER_ADMIN`.
  - Explicitly rejects `DRIVER` and `COLLECTION_STAFF` with HTTP 403 to prevent driver operational surveillance leaks.
  - Multi-tenant boundary enforced via PostgreSQL RLS.

### 2.4 Database Schema & Location History Storage
- **Migration `005_vehicle_tracking.sql`:**
  - `vehicles`: Master vehicle records owned by tenant (`is_demo` flag).
  - `tracking_devices`: Cryptographic credential bindings (`token_hash`, `secondary_token_hash`, `status`).
  - `vehicle_shifts`: Operational shifts (`shift_status` $\in$ `['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED']`).
  - `vehicle_telemetry_logs`: Append-only historical breadcrumbs with timestamp and validation status.
  - `latest_vehicle_positions`: 1-to-1 authoritative operational snapshot with `freshness_status` $\in$ `['CURRENT', 'STALE', 'UNAVAILABLE']`.
- **Database Role Isolation:**
  - Tables protected under PostgreSQL Row-Level Security (`ENABLE ROW LEVEL SECURITY; FORCE ROW LEVEL SECURITY`).
  - Unprivileged application role `waste_app_user` cannot access records outside `app.current_tenant_id`.

### 2.5 Route Geometry, Movement, Speed, Heading, and Stops
- `collection_schedules` (Migration `011_waste_collection_schedules.sql`) and `collection_stop_logs` (Migration `012_driver_stop_logging.sql`) store schedule metadata and stop completion outcomes.
- **Missing Capability:** Neither schema nor memory structures define actual ordered geographic route polylines (ordered GPS waypoints connecting collection stops). Coordinates were treated as disconnected points.

### 2.6 Simulator Controls & UI Visibility
- **Current State:** There were no simulator controls (Start, Step, Pause, Reset) in the UI or API for vehicle tracking.
- Synthetic coordinates in seed data were marked with `is_demo = true`, but no active simulation loop was running.

### 2.7 Security, Tenant Isolation, and Input Validation
- **Strengths:** Verified across 34 automated unit/integration tests in `tests/vehicle-tracking.test.ts` (all 34 passing).
- Zero leaks across tenants, strict anti-spoofing, monotonic timestamp enforcement, and proper error handling on malformed or out-of-order payloads.

---

## 3. Capability Classification

| Subsystem / Feature | Capability Classification | Current Implementation Details |
|---|---|---|
| **Physical GPS Device Feed** | **`NOT IMPLEMENTED`** | No physical AIS-140/OBD-II hardware connected; no TCP/UDP/MQTT socket listener. |
| **Telemetry Ingestion API** | **`PERSISTED TELEMETRY`** | `POST /api/v1/telemetry/ingest` accepts, validates, and persists breadcrumbs to PostgreSQL. |
| **Historical Location Storage** | **`PERSISTED TELEMETRY`** | `vehicle_telemetry_logs` and `latest_vehicle_positions` tables under full RLS. |
| **Vehicle Movement Engine** | **`NOT IMPLEMENTED`** | No route-following simulation engine or background movement generator exists. |
| **Seed Coordinates** | **`STATIC DATA`** | Fixed single-point WGS84 coordinates in `src/db/seed.ts` (lat 18.5215, lon 73.8575). |
| **UI Map Marker Positioning** | **`STATIC DATA`** | Hardcoded SVG coordinates `(295, 180)` in Citizen UI and `(340, 180)` in Admin UI. |
| **Staleness / Freshness State** | **`PERSISTED TELEMETRY`** | Correctly computes `CURRENT` ($\le 60$s), `STALE` ($\le 300$s), `UNAVAILABLE` ($>300$s or shift inactive). |
| **Access Control & RLS** | **`PERSISTED TELEMETRY`** | Strict tenant isolation and citizen property boundaries enforced under `waste_app_user`. |
| **Real-time Push (WebSocket/SSE)** | **`NOT IMPLEMENTED`** | Frontend relies on 15s REST polling; no server push mechanism configured. |

---

## 4. Proposed Smallest Safe Improvement (Phase 2 & 3 Plan)

To make GPS tracking completely realistic and testable without modifying existing seed data, compromising security, or guessing hardware specs:

1. **Deterministic Route Geometry & Simulation Engine (`src/services/gps-simulator.service.ts`):**
   - Define realistic, structured route polylines for municipal localities (e.g., Pine Grove Route in Verdant Hills).
   - Compute smooth waypoint progression, plausible vehicle speed (15–25 km/h on transit, 0 km/h at stops), realistic headings ($0^{\circ}$–$359^{\circ}$ based on segment direction), and simulated collection dwell times.
   - Tag all simulated events with `source_type: 'SIMULATION'` so simulated data can never be confused with physical device telemetry.

2. **Backend Telemetry Ingestion Integration:**
   - Provide a safe local simulation controller (`POST /api/v1/telemetry/simulator/tick` or background tick loop) that ingests route-following coordinates through the existing `TrackingService.ingestTelemetry()` pipeline using valid demo device credentials.
   - Persist every simulated fix into `vehicle_telemetry_logs` and update `latest_vehicle_positions`.

3. **Frontend Coordinate Projection & Dynamic Markers:**
   - Implement WGS84-to-SVG coordinate mapping using the locality's geographic bounding box.
   - Render the actual route polyline and waypoint stops on the SVG map.
   - Dynamically position and orient the vehicle marker at its computed `(x, y)` coordinate with heading rotation.
   - Display prominent **SIMULATION MODE** badges and real-time telemetry indicators (speed, heading, distance to next stop, staleness).

4. **Physical-Device Ingestion Contract & Adapter Interface (Phase 3):**
   - Specify a provider-neutral ingestion contract (`ITelemetryAdapter`) standardizing timestamp formats, WGS84 coordinate systems, device identification, and source attribution (`PHYSICAL_DEVICE` vs `SIMULATION`).
   - Create a physical-device integration checklist for when hardware is procured.
