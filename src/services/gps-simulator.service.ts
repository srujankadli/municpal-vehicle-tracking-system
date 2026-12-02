import { TrackingService } from './tracking.service';
import { TelemetryAdapterRegistry } from './telemetry-adapter.service';
import { runtimePool, withTenantTransaction } from '../db/pool';

export interface RouteWaypoint {
  stepIndex: number;
  label: string;
  latitude: number;
  longitude: number;
  isStop: boolean;
  stopName?: string;
  dwellSeconds?: number;
}

export interface RouteDefinition {
  localityId?: string;
  localityName: string;
  routeName: string;
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  waypoints: RouteWaypoint[];
}

export interface SimulationStepResult {
  vehicleId: string;
  stepIndex: number;
  totalSteps: number;
  progressPercent: number;
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDegrees: number;
  currentWaypointLabel: string;
  nextStopLabel: string;
  distanceToNextStopMeters: number;
  isAtStop: boolean;
  isCompleted: boolean;
  recordedAt: string;
  sourceType: 'SIMULATION';
  simulationNotice: string;
  status: string;
}

// Deterministic Bengaluru Municipal Collection Route (Kasturi Nagar – B Channasandra Corridor)
// Bounding box: Lat [13.0010, 13.0145], Lon [77.6590, 77.6720]
const PINE_GROVE_ROUTE: RouteDefinition = {
  localityName: '1st Main Road, Kasturi Nagar',
  routeName: 'Kasturi Nagar – B Channasandra Collection Loop',
  bounds: {
    minLat: 13.0010,
    maxLat: 13.0145,
    minLon: 77.6590,
    maxLon: 77.6720,
  },
  waypoints: [
    { stepIndex: 0, label: 'BBMP Municipal Vehicle Depot (Kasturi Nagar)', latitude: 13.0018, longitude: 77.6602, isStop: false },
    { stepIndex: 1, label: 'Outer Ring Road Service Lane', latitude: 13.0028, longitude: 77.6614, isStop: false },
    { stepIndex: 2, label: 'Stop 1: 1st Main Road, Kasturi Nagar (PROP-VHMC-2026-001)', latitude: 13.0038, longitude: 77.6625, isStop: true, stopName: '1st Main Road, Kasturi Nagar', dwellSeconds: 15 },
    { stepIndex: 3, label: 'Doctors Colony Cross', latitude: 13.0050, longitude: 77.6635, isStop: false },
    { stepIndex: 4, label: 'Stop 2: Doctors Colony Commercial Strip (PROP-VHMC-2026-002)', latitude: 13.0068, longitude: 77.6652, isStop: true, stopName: 'Doctors Colony Commercial Strip', dwellSeconds: 20 },
    { stepIndex: 5, label: 'East NGEF Link Road', latitude: 13.0090, longitude: 77.6672, isStop: false },
    { stepIndex: 6, label: 'Stop 3: B Channasandra Main Sector', latitude: 13.0112, longitude: 77.6690, isStop: true, stopName: 'B Channasandra Sector', dwellSeconds: 15 },
    { stepIndex: 7, label: 'Compost Transfer Link Road', latitude: 13.0128, longitude: 77.6702, isStop: false },
    { stepIndex: 8, label: 'BBMP Organic Waste Processing Facility', latitude: 13.0138, longitude: 77.6712, isStop: true, stopName: 'BBMP Organic Waste Processing Facility', dwellSeconds: 30 },
  ],
};

interface VehicleSimState {
  currentStepIndex: number;
  lastSimulatedAt: number;
  isPaused: boolean;
}

export class GpsSimulatorService {
  private static simStates = new Map<string, VehicleSimState>();

  /**
   * Calculate true geographic bearing (heading) in degrees between two GPS coordinates
   */
  public static calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const toDeg = (rad: number) => (rad * 180) / Math.PI;

    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const deltaLambda = toRad(lon2 - lon1);

    const y = Math.sin(deltaLambda) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);

    const bearing = (toDeg(Math.atan2(y, x)) + 360) % 360;
    return Math.round(bearing * 100) / 100;
  }

  /**
   * Calculate approximate Haversine ground distance in meters
   */
  public static calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000; // Earth radius in meters
    const toRad = (deg: number) => (deg * Math.PI) / 180;

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  }

  /**
   * Retrieves configured route geometry for a locality (or dynamically builds one around centerLat/centerLon).
   */
  public static getRouteDefinition(
    _localityId?: string,
    centerLat?: number,
    centerLon?: number,
    localityName?: string
  ): RouteDefinition {
    if (
      typeof centerLat === 'number' &&
      !isNaN(centerLat) &&
      typeof centerLon === 'number' &&
      !isNaN(centerLon)
    ) {
      const area = localityName || 'Bengaluru Ward';
      const round = (n: number) => Math.round(n * 1000000) / 1000000;
      const pts = [
        { dLat: -0.0042, dLon: -0.0045, label: `${area} Municipal Depot`, isStop: false },
        { dLat: -0.0028, dLon: -0.0030, label: `${area} Approach Road`, isStop: false },
        { dLat: -0.0012, dLon: -0.0014, label: `Stop 1: ${area} Sector A`, isStop: true, stopName: `${area} Sector A`, dwellSeconds: 15 },
        { dLat: 0.0000, dLon: 0.0000, label: `${area} Main Junction`, isStop: false },
        { dLat: 0.0014, dLon: 0.0016, label: `Stop 2: ${area} Market Cross`, isStop: true, stopName: `${area} Market Cross`, dwellSeconds: 20 },
        { dLat: 0.0026, dLon: 0.0028, label: `${area} Residential Cross`, isStop: false },
        { dLat: 0.0036, dLon: 0.0038, label: `Stop 3: ${area} Extension`, isStop: true, stopName: `${area} Extension`, dwellSeconds: 15 },
        { dLat: 0.0044, dLon: 0.0046, label: `${area} Transfer Link`, isStop: false },
        { dLat: 0.0050, dLon: 0.0052, label: `BBMP Processing & Transfer Point (${area})`, isStop: true, stopName: `${area} Processing Point`, dwellSeconds: 30 },
      ];

      return {
        localityName: area,
        routeName: `${area} Collection Loop`,
        bounds: {
          minLat: round(centerLat - 0.0055),
          maxLat: round(centerLat + 0.0060),
          minLon: round(centerLon - 0.0055),
          maxLon: round(centerLon + 0.0060),
        },
        waypoints: pts.map((p, idx) => ({
          stepIndex: idx,
          label: p.label,
          latitude: round(centerLat + p.dLat),
          longitude: round(centerLon + p.dLon),
          isStop: p.isStop,
          stopName: p.stopName,
          dwellSeconds: p.dwellSeconds,
        })),
      };
    }

    return PINE_GROVE_ROUTE;
  }

  /**
   * Advances the vehicle simulation by one realistic route step.
   * Feeds the telemetry directly through the authenticated device ingestion pipeline.
   * Persists timestamped records to vehicle_telemetry_logs and latest_vehicle_positions.
   */
  public static async stepVehicleSimulation(
    tenantId: string,
    vehicleId: string
  ): Promise<SimulationStepResult> {
    const route = this.getRouteDefinition();
    const waypoints = route.waypoints;
    const totalSteps = waypoints.length;

    // Retrieve or initialize simulation state
    let state = this.simStates.get(vehicleId);
    if (!state) {
      state = {
        currentStepIndex: 0,
        lastSimulatedAt: Date.now() - 5000,
        isPaused: false,
      };
      this.simStates.set(vehicleId, state);
    } else {
      // Loop or advance
      state.currentStepIndex = (state.currentStepIndex + 1) % totalSteps;
      state.lastSimulatedAt = Date.now();
    }

    const currentWp = waypoints[state.currentStepIndex];
    const nextWp = waypoints[(state.currentStepIndex + 1) % totalSteps];

    // Compute realistic heading and speed
    const heading = this.calculateBearing(currentWp.latitude, currentWp.longitude, nextWp.latitude, nextWp.longitude);
    const speedKmh = currentWp.isStop ? 0.0 : 18.5;

    // Find next upcoming collection stop
    let nextStop = waypoints.find((w, idx) => idx > state.currentStepIndex && w.isStop);
    if (!nextStop) {
      nextStop = waypoints.find((w) => w.isStop) || nextWp;
    }
    const distToNextStop = this.calculateDistanceMeters(
      currentWp.latitude,
      currentWp.longitude,
      nextStop.latitude,
      nextStop.longitude
    );

    const isCompleted = state.currentStepIndex === totalSteps - 1;
    const progressPercent = Math.round(((state.currentStepIndex + 1) / totalSteps) * 100);

    // Retrieve device token from database to execute authentic ingestion
    const client = await runtimePool.connect();
    let deviceKeyPrefix: string;
    let deviceId: string;
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.device_auth_lookup', 'true', true)");
      const devRes = await client.query(
        'SELECT id, key_prefix FROM tracking_devices WHERE vehicle_id = $1 AND tenant_id = $2 AND status = $3',
        [vehicleId, tenantId, 'ACTIVE']
      );
      if (devRes.rows.length === 0) {
        throw new Error(`NO_ACTIVE_TRACKING_DEVICE: Vehicle ${vehicleId} has no active tracking device.`);
      }
      deviceKeyPrefix = devRes.rows[0].key_prefix;
      deviceId = devRes.rows[0].id;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // Authenticate device representation
    const authDevice = {
      id: deviceId,
      tenantId,
      vehicleId,
      deviceSerial: `SIM-${deviceKeyPrefix}`,
      keyPrefix: deviceKeyPrefix,
      status: 'ACTIVE' as const,
      isDemo: true,
    };

    // Construct telemetry payload
    const nowIso = new Date().toISOString();
    const adapter = TelemetryAdapterRegistry.getAdapter('SIMULATION');
    const normalized = adapter.parseAndNormalize({
      latitude: currentWp.latitude,
      longitude: currentWp.longitude,
      speed_kmh: speedKmh,
      heading_degrees: heading,
      recorded_at: nowIso,
      vehicle_id: vehicleId,
      stepIndex: state.currentStepIndex,
    });

    // Ingest through hardened TrackingService pipeline
    const ingestRes = await TrackingService.ingestTelemetry(authDevice, {
      latitude: normalized.latitude,
      longitude: normalized.longitude,
      speed_kmh: normalized.speedKmh,
      heading_degrees: normalized.headingDegrees,
      recorded_at: normalized.recordedAt,
      vehicle_id: vehicleId,
      source_type: 'SIMULATION',
    });

    return {
      vehicleId,
      stepIndex: state.currentStepIndex,
      totalSteps,
      progressPercent,
      latitude: currentWp.latitude,
      longitude: currentWp.longitude,
      speedKmh,
      headingDegrees: heading,
      currentWaypointLabel: currentWp.label,
      nextStopLabel: nextStop.label,
      distanceToNextStopMeters: distToNextStop,
      isAtStop: currentWp.isStop,
      isCompleted,
      recordedAt: normalized.recordedAt,
      sourceType: 'SIMULATION',
      simulationNotice: 'SIMULATION MODE — DETERMINISTIC ROUTE TELEMETRY',
      status: ingestRes.status,
    };
  }

  /**
   * Resets vehicle simulation state back to beginning (Depot)
   */
  public static resetVehicleSimulation(vehicleId: string): void {
    this.simStates.delete(vehicleId);
  }

  /**
   * Gets current in-memory simulation state for a vehicle
   */
  public static getSimulationState(vehicleId: string): VehicleSimState | undefined {
    return this.simStates.get(vehicleId);
  }
}
