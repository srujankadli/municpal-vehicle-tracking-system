# Phase 9K.37A — Local GPS Simulator & Physical-Device-Ready Architecture Implementation Report

**Date:** 2026-10-28  
**Phase:** 9K.37A (GPS Reality Audit, Local Simulator & Integration Contract)  
**Status:** IMPLEMENTED, TESTED & VERIFIED (68/68 Automated Tests Passing)

---

## 1. Executive Summary

This report documents the implementation of Phase 9K.37A, which resolves the root causes of why vehicle GPS tracking previously felt static and unrealistic. The implementation introduces:
1. **A Local Route-Following GPS Simulator Engine (`GpsSimulatorService`)** that generates realistic, timed, route-adherent telemetry (plausible speeds, headings, and collection stop pauses).
2. **Provider-Neutral Telemetry Adapters (`ITelemetryAdapter`)** that cleanly decouple protocol formats, standardizing incoming GPS data while enforcing explicit source attribution (`SIMULATION` vs `PHYSICAL_DEVICE`).
3. **Additive Database Schema Migration (`013_telemetry_source_and_simulation.sql`)** that records `source_type` on all telemetry logs and operational snapshots under PostgreSQL Row-Level Security.
4. **Geographic Coordinate Projection (`geo-projection.ts`) & Dynamic Map Markers** in both Citizen and Authority map screens, transforming WGS84 coordinates directly onto SVG viewports.
5. **Interactive Local Simulation Controls** allowing testers and administrators to step vehicles along their collection loops or enable auto-run directly in the UI.
6. **A Standardized Physical-Device Ingestion Contract & Checklist** establishing the exact integration path for future in-vehicle hardware without guesswork.

---

## 2. Architecture & Data Path Overview

### 2.1 Complete Telemetry Data Path

```mermaid
flowchart TD
    subgraph DataSources [Telemetry Sources]
        Sim[GpsSimulatorService / UI Controls] -->|source_type: SIMULATION| SimAdapter[SimulationTelemetryAdapter]
        Hardware[Future Physical GPS / AIS-140 Tracker] -.->|source_type: PHYSICAL_DEVICE| DevAdapter[StandardDeviceTelemetryAdapter]
    end

    SimAdapter -->|NormalizedTelemetryPayload| IngestAPI["POST /api/v1/telemetry/ingest\n(X-Device-Token Header)"]
    DevAdapter -.->|NormalizedTelemetryPayload| IngestAPI

    subgraph SecurityLayer [Security & Validation Layer]
        IngestAPI --> RateLimit[Dual IP & Device Rate Limiters]
        RateLimit --> DeviceAuth["TrackingService.authenticateDevice()\n(SHA-256 Token Hash Verification)"]
        DeviceAuth --> AntiSpoof["Anti-Spoofing & Replay Guard\n(Monotonic Timestamps, Clock Skew <=30s)"]
    end

    subgraph Persistence [PostgreSQL Database with RLS]
        AntiSpoof --> DBLogs["INSERT INTO vehicle_telemetry_logs\n(source_type, coordinates, speed, heading)"]
        AntiSpoof --> DBLatest["UPSERT latest_vehicle_positions\n(source_type, freshness_status)"]
    end

    subgraph Consumption [Client Portals]
        DBLatest --> CitAPI["GET /api/v1/citizen/tracking\n(Locality Restricted, PII Stripped)"]
        DBLatest --> AuthAPI["GET /api/v1/authority/tracking\n(Authority Roles Only, Drivers 403)"]
        CitAPI --> CitMap["CitizenTracking.tsx\n(Dynamic SVG Projection, Simulation Badges)"]
        AuthAPI --> AuthMap["AdminTracking.tsx\n(Fleet Projection, Step Controls)"]
    end
```

### 2.2 Key Invariants & Safeguards Preserved
- **Strict Anti-Spoofing:** Device tokens remain strictly bound 1-to-1 to vehicles in `tracking_devices`. Payloads cannot spoof vehicle identity.
- **Monotonic Sequence Enforcement:** Telemetry older than or identical to the latest accepted position is rejected with HTTP 409 (`REPLAYED_OR_OUT_OF_ORDER_TELEMETRY`).
- **No Fabricated Operational Claims:** All simulated telemetry is clearly labeled `SIMULATION` in the database, API response, and UI badges. No simulated truck is ever misrepresented as a physical vehicle.
- **Driver Role Protection:** Drivers and collection staff remain strictly barred from accessing authority fleet tracking dashboards (enforced with HTTP 403).
- **Tenant Isolation:** All database reads and writes execute under PostgreSQL Row-Level Security (`waste_app_user`) bounded by `app.current_tenant_id`.

---

## 3. Files Created and Modified

### 3.1 Database Migrations
- [`src/db/migrations/013_telemetry_source_and_simulation.sql`](file:///d:/project/src/db/migrations/013_telemetry_source_and_simulation.sql):
  - Adds `source_type VARCHAR(20) NOT NULL DEFAULT 'SIMULATION'` to `vehicle_telemetry_logs` and `latest_vehicle_positions`.
  - Attaches check constraints (`chk_telemetry_log_source_type`, `chk_latest_pos_source_type`) restricting values to `'SIMULATION'` or `'PHYSICAL_DEVICE'`.

### 3.2 Backend Services & Types
- [`src/types/tracking.types.ts`](file:///d:/project/src/types/tracking.types.ts):
  - Added `TelemetrySourceType = 'SIMULATION' | 'PHYSICAL_DEVICE'`.
  - Added `source_type` to `TelemetryIngestPayload`, `CitizenTrackingSnapshot`, and `AuthorityVehicleSnapshot`.
- [`src/services/telemetry-adapter.service.ts`](file:///d:/project/src/services/telemetry-adapter.service.ts) *(NEW)*:
  - Defines `ITelemetryAdapter`, `NormalizedTelemetryPayload`, `SimulationTelemetryAdapter`, `StandardDeviceTelemetryAdapter`, and `TelemetryAdapterRegistry`.
- [`src/services/gps-simulator.service.ts`](file:///d:/project/src/services/gps-simulator.service.ts) *(NEW)*:
  - Implements route geometry for municipal localities (Pine Grove collection loop).
  - Computes geographic bearing/heading, Haversine ground distance, and simulated dwell times at collection stops.
  - Ingests telemetry directly through `TrackingService.ingestTelemetry()` with valid demo device tokens.
- [`src/services/tracking.service.ts`](file:///d:/project/src/services/tracking.service.ts):
  - Updated `ingestTelemetry()` to accept and persist `source_type`.
  - Updated `getCitizenTracking()` and `getAuthorityFleetTracking()` to query and return `source_type` and `simulation_notice`.
- [`src/api/v1/telemetry.routes.ts`](file:///d:/project/src/api/v1/telemetry.routes.ts):
  - Added `GET /api/v1/telemetry/routes` returning route waypoints and bounding boxes.
  - Added `POST /api/v1/telemetry/simulator/tick` allowing authenticated testing clients to step vehicle movement.
  - Added `POST /api/v1/telemetry/simulator/reset` resetting the vehicle simulation back to the depot.

### 3.3 Frontend Components & Projection
- [`frontend/src/types/api.types.ts`](file:///d:/project/frontend/src/types/api.types.ts):
  - Exported `RouteWaypoint`, `RouteDefinition`, `SimulationStepResult`, and updated tracking snapshot interfaces.
- [`frontend/src/api/client.ts`](file:///d:/project/frontend/src/api/client.ts):
  - Added `getRouteDefinition()`, `stepVehicleSimulation()`, and `resetVehicleSimulation()` helper methods.
- [`frontend/src/utils/geo-projection.ts`](file:///d:/project/frontend/src/utils/geo-projection.ts) *(NEW)*:
  - Equirectangular planar projection mapping WGS84 coordinates `(lat, lon)` to SVG canvas coordinates `(x, y)`.
  - Utility generating SVG `<path d="..." />` polylines connecting route waypoints.
- [`frontend/src/screens/citizen/CitizenTracking.tsx`](file:///d:/project/frontend/src/screens/citizen/CitizenTracking.tsx):
  - Upgraded static map to dynamic projected map showing route polyline, collection stops, and live moving vehicle marker.
  - Added local simulator controls ("▶ Step Simulation", "⏯ Auto-Run (3.5s)", "⏮ Reset Route").
  - Prominent SIMULATION badges and connection indicators (`CURRENT`, `STALE`, `UNAVAILABLE`).
- [`frontend/src/screens/admin/AdminTracking.tsx`](file:///d:/project/frontend/src/screens/admin/AdminTracking.tsx):
  - Upgraded fleet console with dynamic SVG map projection, route waypoints, and simulation controls.
  - Displayed `source_type` attribution and security binding metadata.

### 3.4 Automated Tests
- [`tests/gps-simulator-and-reality.test.ts`](file:///d:/project/tests/gps-simulator-and-reality.test.ts) *(NEW)*:
  - 14 automated unit & integration tests verifying adapters, route calculations, simulation stepping, persistence, API endpoints, and RBAC guards.

---

## 4. Test Results and Verification

### 4.1 Automated Test Execution Results

| Test Suite | Focus Area | Result | Duration |
|---|---|---|---|
| `tests/gps-simulator-and-reality.test.ts` | Route geometry, adapter normalization, simulator ticking, DB persistence, simulation endpoints | **14 / 14 PASS** | 14.0s |
| `tests/vehicle-tracking.test.ts` | Phase 5 core tracking invariants, replay guards, anti-spoofing, citizen boundaries, RLS | **34 / 34 PASS** | 12.8s |
| `tests/authority-tracking-permissions.test.ts` | Authority-only tracking permissions, driver prohibition (HTTP 403), cross-tenant isolation | **20 / 20 PASS** | 13.1s |
| **Total Automated Tests** | **Comprehensive Regression & GPS Verification** | **68 / 68 PASS** | **39.9s** |

### 4.2 Build Verification
- **Backend Build (`npm run build`):** Exit Code 0 (TypeScript compilation clean with zero errors).
- **Frontend Build (`npm run frontend:build`):** Exit Code 0 (`tsc -b && vite build` bundled 46 modules cleanly in 207ms).

---

## 5. Physical-Device Integration Checklist

When the municipal authority procures physical in-vehicle tracking hardware, follow this exact step-by-step procedure:

```markdown
### Hardware Selection & Protocol Verification
- [ ] 1. Identify GPS tracker hardware model (e.g., AIS-140 compliant vehicle tracking unit, Teltonika, Concox, or smartphone telemetry client).
- [ ] 2. Obtain hardware vendor protocol specification (TCP socket raw binary packet, MQTT JSON telemetry, or HTTP/HTTPS POST).
- [ ] 3. Obtain sample raw device payload from vendor or laboratory test bench.

### Network Gateway & Ingestion Adapter
- [ ] 4. If the device communicates via TCP/UDP raw socket, implement a standalone gateway listener that receives frames, validates packet checksums, and parses NMEA/AIS-140 sentences.
- [ ] 5. Implement a dedicated `ITelemetryAdapter` for the device protocol (e.g., `Ais140DeviceTelemetryAdapter`) in `src/services/telemetry-adapter.service.ts`.
- [ ] 6. Ensure the adapter parses:
       - Latitude & Longitude in WGS84 decimal degrees.
       - Ground speed in km/h.
       - True north heading in degrees [0, 360).
       - Hardware event timestamp in UTC ISO-8601.
       - Hardware IMEI / Device Serial Number.
- [ ] 7. Ensure the adapter sets `sourceType = 'PHYSICAL_DEVICE'` explicitly.

### Credential Provisioning & Vehicle Binding
- [ ] 8. For each physical unit, generate a cryptographically secure token using `TrackingService.generateDeviceCredential(keyPrefix)`.
- [ ] 9. Store the SHA-256 token hash in `tracking_devices.token_hash` bound to the verified municipal `tenant_id` and `vehicle_id`.
- [ ] 10. Flash or configure the device with the plaintext token or IMEI credential.
- [ ] 11. Verify that `POST /api/v1/telemetry/ingest` accepts the device token and assigns the fix to the correct vehicle.

### Pilot Verification & Safe Cutover
- [ ] 12. Confirm that physical telemetry updates `latest_vehicle_positions` with `source_type = 'PHYSICAL_DEVICE'`.
- [ ] 13. Confirm the UI automatically transitions the vehicle badge from `SIMULATION` to `PHYSICAL_DEVICE`.
- [ ] 14. Verify anti-spoofing and replay attack protections remain active.
- [ ] 15. Verify that no test simulation data is mixed into physical operational reporting.
```

---

## 6. Known Limitations
1. **Network Push vs Polling:** The client currently polls REST endpoints every 10–15 seconds. For sub-second visual fluidity, a lightweight WebSocket or Server-Sent Events (SSE) stream can be added when physical devices with high-frequency feeds (1 Hz) are deployed.
2. **Local Environment Only:** Simulation tick endpoints (`/simulator/tick` and `/simulator/reset`) are strictly disabled in production (`config.env === 'production'`) to prevent unauthorized synthetic telemetry injection.
