import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app';
import { runtimePool, withTenantTransaction } from '../src/db/pool';
import { TrackingService } from '../src/services/tracking.service';
import { AuthService } from '../src/services/auth.service';
import { GpsSimulatorService } from '../src/services/gps-simulator.service';
import { TelemetryAdapterRegistry } from '../src/services/telemetry-adapter.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K.37A — Local GPS Simulator & Telemetry Reality Tests', () => {
  let vhmcTenantId: string;
  let onpTenantId: string;
  let adminUserId: string;
  let citizenUserId: string;
  let driverUserId: string;
  let adminToken: string;
  let citizenToken: string;
  let driverToken: string;
  let vhmcTruck1Id: string;

  before(async () => {
    await startPostgresTestServer(5436);

    const client = await runtimePool.connect();
    try {
      const { rows: tRows } = await client.query('SELECT id, slug FROM tenants ORDER BY slug ASC');
      vhmcTenantId = tRows.find((r) => r.slug === 'verdant-hills')!.id;
      onpTenantId = tRows.find((r) => r.slug === 'oceanfront-np')!.id;

      const { rows: uRows } = await client.query(
        "SELECT id, mobile_number FROM users WHERE mobile_number IN ('+919876543210', '+919876543212', '+919876543213')"
      );
      adminUserId = uRows.find((r) => r.mobile_number === '+919876543210')!.id;
      driverUserId = uRows.find((r) => r.mobile_number === '+919876543212')!.id;
      citizenUserId = uRows.find((r) => r.mobile_number === '+919876543213')!.id;

      adminToken = AuthService.generateToken({ userId: adminUserId, mobileNumber: '+919876543210' });
      driverToken = AuthService.generateToken({ userId: driverUserId, mobileNumber: '+919876543212' });
      citizenToken = AuthService.generateToken({ userId: citizenUserId, mobileNumber: '+919876543213' });

      await withTenantTransaction(vhmcTenantId, async (txClient) => {
        const { rows: vRows } = await txClient.query(
          "SELECT id FROM vehicles WHERE registration_number = 'MH-12-VH-2026-01' AND tenant_id = $1",
          [vhmcTenantId]
        );
        vhmcTruck1Id = vRows[0].id;
      });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
  });

  describe('1. Provider-Neutral Telemetry Adapters & Source Attribution', () => {
    it('SimulationTelemetryAdapter normalizes valid payload and stamps sourceType as SIMULATION', () => {
      const adapter = TelemetryAdapterRegistry.getAdapter('SIMULATION');
      assert.equal(adapter.sourceType, 'SIMULATION');

      const normalized = adapter.parseAndNormalize({
        latitude: 18.5225,
        longitude: 73.8570,
        speed_kmh: 22.5,
        heading_degrees: 45.0,
        recorded_at: new Date().toISOString(),
        vehicle_id: vhmcTruck1Id,
        stepIndex: 2,
      });

      assert.equal(normalized.sourceType, 'SIMULATION');
      assert.equal(normalized.latitude, 18.5225);
      assert.equal(normalized.longitude, 73.8570);
      assert.equal(normalized.speedKmh, 22.5);
      assert.equal(normalized.headingDegrees, 45.0);
      assert.equal(normalized.rawMetadata?.isSimulated, true);
    });

    it('StandardDeviceTelemetryAdapter normalizes hardware payload and stamps sourceType as PHYSICAL_DEVICE', () => {
      const adapter = TelemetryAdapterRegistry.getAdapter('PHYSICAL_DEVICE');
      assert.equal(adapter.sourceType, 'PHYSICAL_DEVICE');

      const normalized = adapter.parseAndNormalize({
        latitude: 18.5200,
        longitude: 73.8540,
        speed_kmh: 0.0,
        heading_degrees: 0.0,
        recorded_at: new Date().toISOString(),
        vehicle_id: vhmcTruck1Id,
      });

      assert.equal(normalized.sourceType, 'PHYSICAL_DEVICE');
      assert.equal(normalized.latitude, 18.5200);
      assert.equal(normalized.longitude, 73.8540);
    });

    it('rejects invalid or out-of-bounds coordinates in adapter parsing', () => {
      const adapter = TelemetryAdapterRegistry.getAdapter('SIMULATION');
      assert.throws(
        () => adapter.parseAndNormalize({ latitude: 95.0, longitude: 73.85, recorded_at: new Date().toISOString() }),
        /VALIDATION_FAILED.*Latitude/
      );
      assert.throws(
        () => adapter.parseAndNormalize({ latitude: 0.0, longitude: 0.0, recorded_at: new Date().toISOString() }),
        /VALIDATION_FAILED.*unacquired/
      );
    });
  });

  describe('2. Route Geometry & Bearing / Distance Calculations', () => {
    it('returns configured Pine Grove route definition with bounds and waypoints', () => {
      const route = GpsSimulatorService.getRouteDefinition();
      assert.ok(route.routeName.includes('Pine Grove'));
      assert.ok(route.waypoints.length >= 6);
      assert.ok(route.bounds.minLat < route.bounds.maxLat);
      assert.ok(route.bounds.minLon < route.bounds.maxLon);

      const firstWp = route.waypoints[0];
      assert.equal(firstWp.stepIndex, 0);
      assert.ok(firstWp.label.includes('Depot'));

      const stops = route.waypoints.filter((w) => w.isStop);
      assert.ok(stops.length >= 3, 'Must contain multiple collection stops');
    });

    it('calculates geographic bearing (heading) accurately between coordinates', () => {
      // Eastward travel along same latitude
      const headingEast = GpsSimulatorService.calculateBearing(18.5200, 73.8500, 18.5200, 73.8600);
      assert.ok(headingEast >= 89 && headingEast <= 91, `Expected ~90 degrees, got ${headingEast}`);

      // Northward travel along same longitude
      const headingNorth = GpsSimulatorService.calculateBearing(18.5200, 73.8500, 18.5300, 73.8500);
      assert.ok(headingNorth >= 0 && headingNorth <= 1, `Expected ~0 degrees, got ${headingNorth}`);
    });

    it('calculates ground distance in meters using Haversine approximation', () => {
      const dist = GpsSimulatorService.calculateDistanceMeters(18.5200, 73.8540, 18.5210, 73.8552);
      assert.ok(dist >= 100 && dist <= 250, `Expected ~150-200m distance, got ${dist}m`);
    });
  });

  describe('3. Route-Following Telemetry Ingestion & Database Persistence', () => {
    it('steps vehicle simulation, advances waypoint, and persists telemetry log with source_type', async () => {
      GpsSimulatorService.resetVehicleSimulation(vhmcTruck1Id);

      const step1 = await GpsSimulatorService.stepVehicleSimulation(vhmcTenantId, vhmcTruck1Id);
      assert.equal(step1.vehicleId, vhmcTruck1Id);
      assert.equal(step1.stepIndex, 0);
      assert.equal(step1.sourceType, 'SIMULATION');
      assert.equal(step1.status, 'ACCEPTED');
      assert.ok(step1.simulationNotice.includes('SIMULATION MODE'));

      // Check database persistence in latest_vehicle_positions and vehicle_telemetry_logs
      await withTenantTransaction(vhmcTenantId, async (client) => {
        const { rows: latest } = await client.query(
          'SELECT latitude, longitude, speed_kmh, source_type, freshness_status FROM latest_vehicle_positions WHERE vehicle_id = $1',
          [vhmcTruck1Id]
        );
        assert.equal(latest.length, 1);
        assert.equal(Number(latest[0].latitude), step1.latitude);
        assert.equal(Number(latest[0].longitude), step1.longitude);
        assert.equal(latest[0].source_type, 'SIMULATION');
        assert.equal(latest[0].freshness_status, 'CURRENT');

        const { rows: logs } = await client.query(
          'SELECT latitude, longitude, source_type FROM vehicle_telemetry_logs WHERE vehicle_id = $1 ORDER BY event_timestamp DESC LIMIT 1',
          [vhmcTruck1Id]
        );
        assert.equal(logs.length, 1);
        assert.equal(Number(logs[0].latitude), step1.latitude);
        assert.equal(logs[0].source_type, 'SIMULATION');
      });

      // Step 2: advances to next waypoint with plausible speed and bearing
      // Small pause to guarantee strictly monotonic timestamp
      await new Promise((r) => setTimeout(r, 100));
      const step2 = await GpsSimulatorService.stepVehicleSimulation(vhmcTenantId, vhmcTruck1Id);
      assert.equal(step2.stepIndex, 1);
      assert.notEqual(step2.latitude, step1.latitude);
      assert.ok(step2.speedKmh > 0, 'Moving vehicle on road should have positive velocity');
      assert.ok(step2.headingDegrees >= 0 && step2.headingDegrees < 360);
    });

    it('reflects simulated positions and source_type in Citizen Tracking API', async () => {
      const res = await request(app)
        .get('/api/v1/citizen/tracking')
        .set('Authorization', `Bearer ${citizenToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      const truck = res.body.data.find((v: any) => v.vehicle_id === vhmcTruck1Id);
      assert.ok(truck, 'Truck 1 should be visible to citizen');
      assert.equal(truck.source_type, 'SIMULATION');
      assert.equal(truck.simulation_notice, 'DEMONSTRATION MODE — SYNTHETIC TELEMETRY');
      assert.equal(truck.freshness, 'CURRENT');
    });

    it('reflects simulated positions and source_type in Authority Fleet Tracking API', async () => {
      const res = await request(app)
        .get('/api/v1/authority/tracking')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId);

      assert.equal(res.status, 200);
      const truck = res.body.data.find((v: any) => v.vehicle_id === vhmcTruck1Id);
      assert.ok(truck);
      assert.equal(truck.source_type, 'SIMULATION');
      assert.equal(truck.simulation_notice, 'DEMONSTRATION MODE — SYNTHETIC TELEMETRY');
      assert.equal(truck.freshness, 'CURRENT');
    });
  });

  describe('4. Simulation Controller Endpoints', () => {
    it('GET /api/v1/telemetry/routes returns route definition', async () => {
      const res = await request(app).get('/api/v1/telemetry/routes');
      assert.equal(res.status, 200);
      assert.ok(res.body.data.routeName);
      assert.ok(Array.isArray(res.body.data.waypoints));
    });

    it('POST /api/v1/telemetry/simulator/tick steps simulation for authorized vehicle', async () => {
      // Small pause for monotonic clock
      await new Promise((r) => setTimeout(r, 100));

      const res = await request(app)
        .post('/api/v1/telemetry/simulator/tick')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ vehicleId: vhmcTruck1Id });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.vehicleId, vhmcTruck1Id);
      assert.equal(res.body.data.sourceType, 'SIMULATION');
      assert.ok(res.body.data.progressPercent > 0);
    });

    it('POST /api/v1/telemetry/simulator/reset resets simulation back to depot', async () => {
      const res = await request(app)
        .post('/api/v1/telemetry/simulator/reset')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({ vehicleId: vhmcTruck1Id });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.status, 'RESET_TO_DEPOT');
      assert.equal(res.body.data.stepIndex, 0);
    });

    it('rejects simulator tick missing vehicleId with 400', async () => {
      const res = await request(app)
        .post('/api/v1/telemetry/simulator/tick')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', vhmcTenantId)
        .send({});

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'BAD_REQUEST');
    });

    it('rejects unauthorized unauthenticated requests to simulator endpoints with 401', async () => {
      const res = await request(app)
        .post('/api/v1/telemetry/simulator/tick')
        .send({ vehicleId: vhmcTruck1Id });

      assert.equal(res.status, 401);
    });
  });
});
