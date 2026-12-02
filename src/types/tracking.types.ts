export type FreshnessStatus = 'CURRENT' | 'STALE' | 'UNAVAILABLE';
export type ShiftStatus = 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
export type DeviceCredentialStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type TelemetrySourceType = 'SIMULATION' | 'PHYSICAL_DEVICE';
export type TelemetryValidationStatus =
  | 'ACCEPTED'
  | 'REJECTED_OUT_OF_BOUNDS'
  | 'REJECTED_FUTURE_TIMESTAMP'
  | 'REJECTED_OUT_OF_ORDER'
  | 'REJECTED_SPEED_SPIKE';

export interface TelemetryIngestPayload {
  latitude: number;
  longitude: number;
  speed_kmh?: number;
  heading_degrees?: number;
  recorded_at: string;
  vehicle_id?: string;
  source_type?: TelemetrySourceType;
}

export interface AuthenticatedDevice {
  id: string;
  tenantId: string;
  vehicleId: string;
  deviceSerial: string;
  keyPrefix: string;
  status: DeviceCredentialStatus;
  isDemo: boolean;
}

export interface CitizenTrackingSnapshot {
  vehicle_id: string;
  vehicle_label: string;
  registration_number: string;
  locality_id: string;
  locality_name: string;
  ward_number?: string;
  latitude: number;
  longitude: number;
  speed_kmh: number;
  heading_degrees: number;
  freshness: FreshnessStatus;
  elapsed_seconds: number;
  last_recorded_at: string;
  shift_status: ShiftStatus;
  is_demo: boolean;
  source_type: TelemetrySourceType;
  simulation_notice?: string;
}

export interface AuthorityVehicleSnapshot {
  vehicle_id: string;
  registration_number: string;
  vehicle_label: string;
  vehicle_type: string;
  capacity_metric_tonnes: number;
  operational_status: string;
  is_active: boolean;
  shift_id: string | null;
  shift_status: ShiftStatus | null;
  shift_date: string | null;
  locality_id: string | null;
  locality_name: string | null;
  ward_id: string | null;
  ward_number: string | null;
  ward_name: string | null;
  driver_user_id: string | null;
  driver_name: string | null;
  latitude: number | null;
  longitude: number | null;
  speed_kmh: number | null;
  heading_degrees: number | null;
  freshness: FreshnessStatus;
  elapsed_seconds: number;
  last_recorded_at: string | null;
  is_demo: boolean;
  source_type: TelemetrySourceType;
  simulation_notice?: string;
}
