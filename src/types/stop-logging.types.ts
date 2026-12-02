/**
 * Phase 9K.24C: Driver Collection Stop Logging & Route Adherence Types
 */

import { WasteCategory } from './schedule.types';

export type CollectionOutcome =
  | 'COLLECTED'
  | 'PARTIALLY_COLLECTED'
  | 'INACCESSIBLE'
  | 'NOT_COLLECTED'
  | 'SKIPPED';

export type StopExceptionReason =
  | 'GATE_LOCKED'
  | 'ROAD_BLOCKED'
  | 'NOT_PRESENT'
  | 'CONTAMINATED_WASTE'
  | 'OVERFILLED_BIN'
  | 'VEHICLE_BREAKDOWN'
  | 'OTHER';

export interface DriverAssignedStop {
  propertyId: string;
  propertyIdentifier: string;
  addressLine: string;
  propertyType: string;
  localityId: string;
  localityName: string;
  wardNumber?: string;
  wardName?: string;
  routeName?: string;
  scheduleId?: string;
  wasteCategory: WasteCategory;
  shiftId?: string;
  vehicleId?: string;
  vehicleRegistration?: string;
  vehicleLabel?: string;
  status: 'PENDING' | 'RECORDED';
  lastOutcome?: CollectionOutcome;
  lastExceptionReason?: string | null;
  recordedAt?: string;
  notes?: string | null;
}

export interface RecordStopOutcomeInput {
  propertyId: string;
  collectionOutcome: CollectionOutcome;
  wasteCategory?: WasteCategory;
  exceptionReason?: StopExceptionReason | string;
  notes?: string;
  serviceDate?: string; // YYYY-MM-DD (defaults to today)
}

export interface CollectionStopRecord {
  id: string;
  tenantId: string;
  propertyId: string;
  propertyIdentifier?: string;
  addressLine?: string;
  propertyType?: string;
  localityId: string;
  localityName?: string;
  wardNumber?: string;
  wardName?: string;
  shiftId?: string | null;
  scheduleId?: string | null;
  routeName?: string | null;
  vehicleId?: string | null;
  vehicleRegistration?: string | null;
  vehicleLabel?: string | null;
  driverUserId: string;
  driverName?: string;
  serviceDate: string; // YYYY-MM-DD
  collectionOutcome: CollectionOutcome;
  wasteCategory: WasteCategory;
  exceptionReason?: string | null;
  notes?: string | null;
  recordedAt: string;
  supervisorReviewedByUserId?: string | null;
  supervisorReviewedByName?: string | null;
  supervisorReviewedAt?: string | null;
  supervisorNotes?: string | null;
  supervisorOverrideOutcome?: CollectionOutcome | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupervisorStopReviewParams {
  serviceDate?: string;
  localityId?: string;
  driverUserId?: string;
  outcome?: CollectionOutcome;
  exceptionsOnly?: boolean;
  page?: number;
  limit?: number;
}

export interface SupervisorStopReviewResult {
  stops: CollectionStopRecord[];
  metrics: {
    totalStopsLogged: number;
    collectedCount: number;
    exceptionsCount: number;
    completionRatePercentage: number;
  };
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface ReviewStopRecordInput {
  supervisorNotes?: string;
  supervisorOverrideOutcome?: CollectionOutcome;
}
