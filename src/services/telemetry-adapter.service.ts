import { TelemetrySourceType, TelemetryIngestPayload } from '../types/tracking.types';

/**
 * Normalized telemetry payload contract.
 * Standardizes incoming GPS fixes regardless of originating device protocol.
 */
export interface NormalizedTelemetryPayload {
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDegrees: number;
  recordedAt: string;
  sourceType: TelemetrySourceType;
  vehicleId?: string;
  rawMetadata?: Record<string, unknown>;
}

/**
 * Provider-neutral telemetry adapter interface.
 * Isolates transport and serialization protocols (JSON, raw TCP frame, MQTT)
 * from core business logic, RLS enforcement, and database writes.
 */
export interface ITelemetryAdapter {
  readonly adapterName: string;
  readonly sourceType: TelemetrySourceType;

  /**
   * Parses, validates, and transforms raw protocol input into a normalized telemetry payload.
   * Throws Error with explicit validation codes if raw input fails semantic rules.
   */
  parseAndNormalize(rawInput: unknown): NormalizedTelemetryPayload;
}

/**
 * Simulation Telemetry Adapter.
 * Stamped explicitly with sourceType = 'SIMULATION'.
 * Guarantees simulated telemetry cannot be misidentified as verified physical telemetry.
 */
export class SimulationTelemetryAdapter implements ITelemetryAdapter {
  public readonly adapterName = 'LOCAL_ROUTE_SIMULATOR_ADAPTER';
  public readonly sourceType: TelemetrySourceType = 'SIMULATION';

  public parseAndNormalize(rawInput: unknown): NormalizedTelemetryPayload {
    if (!rawInput || typeof rawInput !== 'object') {
      throw new Error('VALIDATION_FAILED: Simulated telemetry payload must be a JSON object.');
    }

    const payload = rawInput as Record<string, any>;

    const lat = Number(payload.latitude);
    const lon = Number(payload.longitude);
    if (isNaN(lat) || lat < -90 || lat > 90) {
      throw new Error('VALIDATION_FAILED: Latitude must be between -90 and 90 degrees.');
    }
    if (isNaN(lon) || lon < -180 || lon > 180) {
      throw new Error('VALIDATION_FAILED: Longitude must be between -180 and 180 degrees.');
    }

    if (Math.abs(lat) < 0.0000001 && Math.abs(lon) < 0.0000001) {
      throw new Error('VALIDATION_FAILED: Coordinate (0.0, 0.0) rejected contextually as unacquired fix.');
    }

    const recordedAt = payload.recorded_at || payload.recordedAt;
    if (!recordedAt) {
      throw new Error('VALIDATION_FAILED: Missing required recorded_at timestamp.');
    }
    const d = new Date(recordedAt);
    if (isNaN(d.getTime())) {
      throw new Error('VALIDATION_FAILED: Malformed recorded_at ISO-8601 timestamp.');
    }

    const speed = payload.speed_kmh !== undefined ? Number(payload.speed_kmh) : payload.speedKmh !== undefined ? Number(payload.speedKmh) : 0;
    if (isNaN(speed) || speed < 0 || speed > 140) {
      throw new Error(`VALIDATION_FAILED: Implausible vehicle speed (${speed} km/h). Must be 0-140 km/h.`);
    }

    const heading = payload.heading_degrees !== undefined ? Number(payload.heading_degrees) : payload.headingDegrees !== undefined ? Number(payload.headingDegrees) : 0;
    if (isNaN(heading) || heading < 0 || heading >= 360) {
      throw new Error('VALIDATION_FAILED: Heading must be between 0 and 359.99 degrees.');
    }

    return {
      latitude: lat,
      longitude: lon,
      speedKmh: speed,
      headingDegrees: heading,
      recordedAt: d.toISOString(),
      sourceType: 'SIMULATION',
      vehicleId: payload.vehicle_id || payload.vehicleId,
      rawMetadata: {
        simulatorEngine: 'MunicipalRouteSimulator/1.0',
        routeStep: payload.stepIndex,
        isSimulated: true,
      },
    };
  }
}

/**
 * Standard Device Telemetry Adapter.
 * Stamped explicitly with sourceType = 'PHYSICAL_DEVICE'.
 * Used when a physical in-vehicle tracking unit sends standardized JSON telemetry.
 */
export class StandardDeviceTelemetryAdapter implements ITelemetryAdapter {
  public readonly adapterName = 'STANDARD_PHYSICAL_DEVICE_ADAPTER';
  public readonly sourceType: TelemetrySourceType = 'PHYSICAL_DEVICE';

  public parseAndNormalize(rawInput: unknown): NormalizedTelemetryPayload {
    if (!rawInput || typeof rawInput !== 'object') {
      throw new Error('VALIDATION_FAILED: Device telemetry payload must be a JSON object.');
    }

    const payload = rawInput as Record<string, any>;

    const lat = Number(payload.latitude);
    const lon = Number(payload.longitude);
    if (isNaN(lat) || lat < -90 || lat > 90) {
      throw new Error('VALIDATION_FAILED: Latitude must be between -90 and 90 degrees.');
    }
    if (isNaN(lon) || lon < -180 || lon > 180) {
      throw new Error('VALIDATION_FAILED: Longitude must be between -180 and 180 degrees.');
    }

    if (Math.abs(lat) < 0.0000001 && Math.abs(lon) < 0.0000001) {
      throw new Error('VALIDATION_FAILED: Coordinate (0.0, 0.0) rejected contextually as unacquired fix.');
    }

    const recordedAt = payload.recorded_at || payload.recordedAt;
    if (!recordedAt) {
      throw new Error('VALIDATION_FAILED: Missing required recorded_at timestamp.');
    }
    const d = new Date(recordedAt);
    if (isNaN(d.getTime())) {
      throw new Error('VALIDATION_FAILED: Malformed recorded_at ISO-8601 timestamp.');
    }

    const speed = payload.speed_kmh !== undefined ? Number(payload.speed_kmh) : payload.speedKmh !== undefined ? Number(payload.speedKmh) : 0;
    if (isNaN(speed) || speed < 0 || speed > 140) {
      throw new Error(`VALIDATION_FAILED: Implausible vehicle speed (${speed} km/h). Must be 0-140 km/h.`);
    }

    const heading = payload.heading_degrees !== undefined ? Number(payload.heading_degrees) : payload.headingDegrees !== undefined ? Number(payload.headingDegrees) : 0;
    if (isNaN(heading) || heading < 0 || heading >= 360) {
      throw new Error('VALIDATION_FAILED: Heading must be between 0 and 359.99 degrees.');
    }

    return {
      latitude: lat,
      longitude: lon,
      speedKmh: speed,
      headingDegrees: heading,
      recordedAt: d.toISOString(),
      sourceType: 'PHYSICAL_DEVICE',
      vehicleId: payload.vehicle_id || payload.vehicleId,
      rawMetadata: payload.metadata || {},
    };
  }
}

/**
 * Adapter Registry.
 * Resolves the appropriate adapter based on requested source or header.
 */
export class TelemetryAdapterRegistry {
  private static simulationAdapter = new SimulationTelemetryAdapter();
  private static deviceAdapter = new StandardDeviceTelemetryAdapter();

  public static getAdapter(sourceType: TelemetrySourceType): ITelemetryAdapter {
    if (sourceType === 'SIMULATION') {
      return this.simulationAdapter;
    }
    return this.deviceAdapter;
  }
}
