/**
 * Type definitions for Driver Workforce Management & Operational Visibility
 * Phase: 9K.27
 */

export interface DriverShiftSummary {
  shiftId: string;
  shiftDate: string;
  shiftStatus: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  startTime: string | null;
  endTime: string | null;
  vehicleId: string;
  vehicleRegistration: string;
  vehicleLabel: string;
  localityId: string;
  localityName: string;
  wardNumber?: string;
  wardName?: string;
  routeName?: string;
  telemetryFreshness?: 'CURRENT' | 'DELAYED' | 'STALE' | 'UNAVAILABLE' | null;
  telemetryTimestamp?: string | null;
}

export interface DriverCollectionMetrics {
  assignedStopsCount: number;
  recordedStopsCount: number;
  collectedCount: number;
  partiallyCollectedCount: number;
  inaccessibleCount: number;
  notCollectedCount: number;
  skippedCount: number;
  exceptionsCount: number;
  completionRatePercentage: number | null;
}

export interface DriverDirectoryItem {
  driverUserId: string;
  fullName: string;
  mobileMasked: string;
  emailMasked: string | null;
  isActive: boolean;
  roleName: string;
  tenantId: string;
  municipalityName: string;
  joinedAt: string;
  currentShift: DriverShiftSummary | null;
  todayPerformance: DriverCollectionMetrics;
  activeAccountsCount: number;
  hasVerifiedAccount: boolean;
  openComplaintsInLocalityCount: number;
}

export interface DriverDirectoryFilterParams {
  search?: string;
  localityId?: string;
  vehicleId?: string;
  shiftStatus?: string;
  isActive?: boolean;
  serviceDate?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedDriverDirectoryResult {
  drivers: DriverDirectoryItem[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
  summary: {
    totalDrivers: number;
    activeDrivers: number;
    driversOnShift: number;
  };
}

export interface DriverScheduleItem {
  scheduleId: string;
  dayOfWeek: string;
  frequency: string;
  wasteCategory: string;
  routeName: string | null;
  startTime: string;
  endTime: string;
  vehicleId: string | null;
  vehicleRegistration: string | null;
  vehicleLabel: string | null;
  localityId: string;
  localityName: string;
  isActive: boolean;
}

export interface DriverRouteGrievanceItem {
  complaintId: string;
  ticketNumber: string;
  category: string;
  priority: string;
  status: string;
  localityName: string;
  createdAt: string;
  slaDeadline: string;
}

export interface DriverReceivingAccountSummary {
  id: string;
  accountType: 'UPI_VPA' | 'BANK_ACCOUNT';
  accountIdentifierMasked: string;
  accountHolderName: string;
  verificationStatus: 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED';
  verifiedAt: string | null;
  isActive: boolean;
}

export interface DriverProfileDetail {
  profile: DriverDirectoryItem;
  unmaskedMobile?: string;
  currentShift: DriverShiftSummary | null;
  recentShifts: DriverShiftSummary[];
  recurringSchedules: DriverScheduleItem[];
  collectionSummary: DriverCollectionMetrics;
  recentStopLogs: any[];
  routeGrievances: DriverRouteGrievanceItem[];
  receivingAccounts: DriverReceivingAccountSummary[];
  dataGapsNotice: {
    missingFields: string[];
    rationale: string;
  };
}

export interface AssignDriverShiftInput {
  driverUserId: string;
  vehicleId: string;
  localityId: string;
  shiftDate: string;
  shiftStatus?: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  startTime?: string;
  endTime?: string;
}
