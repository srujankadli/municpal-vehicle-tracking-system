# Phase 9K.37A — GPS Tracking Reality Audit and Live Map Diagnosis

**Reference:** [Full Architecture Audit](file:///d:/project/docs/phase-9k37a-gps-architecture-audit.md)  
**Audit Date:** 2026-10-28  
**Scope:** Investigation into vehicle GPS tracking reality, data path trace, behavior classification, and local simulation gap analysis.

---

## 1. Executive Summary: Why Vehicle GPS Tracking Does Not Feel Real

During inspection of the existing municipal waste management application, vehicle GPS tracking was determined to be **static and non-interactive** for the following specific reasons:

1. **Map Markers are Fixed to Static Screen Coordinates:**
   - In `frontend/src/screens/citizen/CitizenTracking.tsx`, line 218: the vehicle marker is permanently rendered at SVG coordinate `(295, 180)`:
     ```tsx
     <g transform={`translate(295, 180) rotate(${selectedVehicle.heading_degrees || 85})`}>
     ```
   - In `frontend/src/screens/admin/AdminTracking.tsx`, line 398: the vehicle marker is permanently rendered at SVG coordinate `(340, 180)`:
     ```tsx
     <g transform={`translate(340, 180) rotate(${selectedVehicle.heading_degrees || 90})`}>
     ```
   - Neither component maps incoming WGS84 GPS latitude/longitude coordinates to positions on the SVG viewport.

2. **Single Seed Telemetry Record with Fast Expiry:**
   - In `src/db/seed.ts`, Truck 1 (`MH-12-VH-2026-01`) is seeded with a single coordinate `(18.5215000, 73.8575000)` timestamped 15 seconds before seed execution.
   - Because no subsequent telemetry is generated, within **60 seconds** the vehicle position becomes `STALE`, and within **300 seconds** it becomes `UNAVAILABLE`.
   - Consequently, when testing the platform in a browser, the truck is either frozen in place or flagged as offline.

3. **Missing Local Simulator Engine:**
   - Unlike the payment subsystem which has an interactive mock sandbox simulator (`CitizenBills.tsx` / `POST /api/v1/payments/sandbox/simulate-outcome`), vehicle tracking has **no running simulator engine**.
   - No background daemon or test controller emits successive route coordinates into `POST /api/v1/telemetry/ingest`.

4. **Missing Physical Device Feeds:**
   - No physical GPS hardware, TCP/UDP device listeners, or MQTT brokers are configured.

---

## 2. Complete Data Path Trace

1. **GPS Map and Vehicle Marker Components:**
   - Render vector SVGs with fixed waypoints and hardcoded truck positions. Real GPS latitude and longitude are displayed only as text numbers in stat cards.
2. **Frontend Polling & Push Mechanism:**
   - `CitizenTracking.tsx` and `AdminTracking.tsx` poll `GET /api/v1/citizen/tracking` and `GET /api/v1/authority/tracking` every 15 seconds.
   - No WebSockets, SSE, or real-time push streams exist.
3. **Backend Vehicle-Location & Telemetry APIs:**
   - `POST /api/v1/telemetry/ingest`: High-security ingestion endpoint with SHA-256 token verification, anti-spoofing, coordinate validation, 30s clock drift limits, monotonic sequence enforcement (HTTP 409 on out-of-order or duplicate telemetry), and dual-layer rate limiting.
   - `GET /api/v1/citizen/tracking`: Role-checked (`CITIZEN`), locality-bounded (citizen must have properties in the locality), PII-stripped.
   - `GET /api/v1/authority/tracking`: Authority-only (`MUNICIPAL_ADMIN`, `FIELD_SUPERVISOR`, `SUPERVISOR`). Drivers and citizens are strictly prohibited with HTTP 403.
4. **Database Schema & Location History:**
   - Migration `005_vehicle_tracking.sql` defines `vehicles`, `tracking_devices`, `vehicle_shifts`, `vehicle_telemetry_logs`, and `latest_vehicle_positions`.
   - PostgreSQL Row-Level Security (RLS) is forced on all tracking tables under `waste_app_user`.
5. **Route Geometry & Vehicle Movement:**
   - No route geometry or waypoints were modeled or loaded into memory. Coordinates were isolated points without trajectory or velocity vectors.
6. **Existing Simulator Controls:**
   - None existed. There were no UI buttons, backend simulation loops, or CLI scripts to step or run GPS movement.
7. **Authentication & Tenant Isolation:**
   - Verified by 34 automated tests in `tests/vehicle-tracking.test.ts`. Scoped RLS policies (`app.device_auth_lookup`) safely isolate tenant records while permitting token validation.

---

## 3. Explicit Capability Classification

| Capability | Status | Description |
|---|---|---|
| **REAL DEVICE TELEMETRY** | **NOT CONFIGURED** | No physical GPS tracker, OBD-II device, TCP/UDP listener, or MQTT feed is configured. |
| **PERSISTED TELEMETRY** | **IMPLEMENTED** | Telemetry logs (`vehicle_telemetry_logs`) and snapshots (`latest_vehicle_positions`) are persisted in PostgreSQL with timestamps and validation flags. |
| **SIMULATION** | **PARTIALLY IMPLEMENTED** | Seed records contain synthetic flags (`is_demo = true`), but no simulation loop moves the vehicle along a route. |
| **STATIC DATA** | **IMPLEMENTED** | Single fixed coordinates in seed data; static SVG marker coordinates in UI (`295, 180` and `340, 180`). |
| **NOT IMPLEMENTED** | **GAP** | Route geometry polylines, WGS84-to-screen projection, dynamic route simulation engine, physical device adapters. |

---

## 4. Next Steps
Proceeding to Phase 2 (Local GPS Route Simulator & Map Projection) and Phase 3 (Physical-Device Ingestion Contract & Checklist).
