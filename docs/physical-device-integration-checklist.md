# Municipal Vehicle Tracking — Physical-Device Integration Checklist

**Status:** Ready for Hardware Selection  
**Integration Boundary:** Isolated via `ITelemetryAdapter` and `TrackingService.authenticateDevice()`  
**Security Standard:** SHA-256 Token Binding, PostgreSQL RLS, Monotonic Timestamp Enforcement  

---

## 1. Hardware Selection & Vendor Verification
- [ ] **H-01:** Identify specific GPS tracker hardware model (e.g., AIS-140 standard certified telematics unit, OBD-II tracker, or dedicated driver telemetry smartphone client).
- [ ] **H-02:** Obtain manufacturer protocol manual specifying payload structure, communication transport (HTTP POST, TCP raw socket, or MQTT), and packet framing.
- [ ] **H-03:** Obtain sample raw telemetry data frames from vendor or test bench across all vehicle operational states (stationary, moving, ignition off, GPS signal lost).

## 2. Ingestion Gateway & Adapter Implementation
- [ ] **A-01:** If hardware transmits via raw TCP/UDP socket or MQTT, configure a dedicated transport listener service that terminates socket connections and parses raw frames.
- [ ] **A-02:** Implement a concrete `ITelemetryAdapter` in `src/services/telemetry-adapter.service.ts` (e.g. `Ais140DeviceTelemetryAdapter`) implementing:
  - WGS84 coordinate parsing into decimal degrees (Latitude $\in [-90, +90]$, Longitude $\in [-180, +180]$).
  - Velocity conversion to ground speed in km/h ($0.0$ to $140.0$).
  - Bearing conversion to true north heading in degrees ($0.0$ to $359.99$).
  - ISO-8601 UTC timestamp extraction with validation against server clock drift ($\le 30$ seconds).
  - Explicit assignment of `sourceType = 'PHYSICAL_DEVICE'`.
- [ ] **A-03:** Verify that contextual $(0.0, 0.0)$ unacquired GPS fixes are cleanly caught and rejected before database persistence.

## 3. Cryptographic Credential Provisioning & Vehicle Binding
- [ ] **S-01:** For each physical tracker unit, generate a cryptographically secure key prefix and token using:
  ```typescript
  const { plaintextToken, tokenHash } = TrackingService.generateDeviceCredential('dev_vhmc_hw01');
  ```
- [ ] **S-02:** Insert or update the credential in `tracking_devices` table under verified municipal `tenant_id`, bound strictly 1-to-1 to the vehicle's `vehicle_id`.
- [ ] **S-03:** Store only the SHA-256 `token_hash` in PostgreSQL. Flash or provision the `plaintextToken` into the tracking device or gateway forwarder.
- [ ] **S-04:** Ensure secondary token rotation credentials (`secondary_token_hash`, `secondary_expires_at`) are utilized during periodic credential lifecycle rotation.

## 4. End-to-End Field Validation & Cutover
- [ ] **V-01:** Transmit live GPS breadcrumbs from a physical test vehicle on an active municipal shift.
- [ ] **V-02:** Verify `POST /api/v1/telemetry/ingest` responds with HTTP 202 `ACCEPTED` and validates anti-spoofing binding.
- [ ] **V-03:** Confirm that `latest_vehicle_positions` and `vehicle_telemetry_logs` record `source_type = 'PHYSICAL_DEVICE'`.
- [ ] **V-04:** Verify in `CitizenTracking` and `AdminTracking` maps that:
  - The vehicle badge shows `PHYSICAL_DEVICE` instead of `SIMULATION`.
  - The vehicle marker moves smoothly along the actual municipal roads based on real physical coordinates.
  - Signal freshness transitions correctly (`CURRENT` $\le 60$s, `STALE` $\le 300$s, `UNAVAILABLE` when shift ends).
- [ ] **V-05:** Verify that out-of-order or duplicate telemetry packets sent by cellular network retries are rejected with HTTP 409 without database corruption.
