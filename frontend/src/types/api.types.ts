/**
 * TypeScript API contracts matching backend endpoints
 */

export interface User {
  id: string;
  mobileNumber: string;
  fullName: string;
  email?: string;
  isActive?: boolean;
}

export interface TenantMembership {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  roleName: 'CITIZEN' | 'MUNICIPAL_ADMIN' | 'SUPERVISOR' | 'COLLECTION_STAFF' | 'DRIVER' | 'ACCOUNTANT';
  isDefault: boolean;
}

export interface LoginResponse {
  token: string;
  user: User;
  memberships: TenantMembership[];
}

export interface Ward {
  id: string;
  tenant_id: string;
  ward_number: string;
  ward_name: string;
  center_latitude?: number;
  center_longitude?: number;
  is_demo?: boolean;
}

export interface Locality {
  id: string;
  tenant_id: string;
  ward_id: string;
  locality_name: string;
  ward_number?: string;
  ward_name?: string;
  center_latitude?: number;
  center_longitude?: number;
  is_demo?: boolean;
}

export interface Municipality {
  id: string;
  name: string;
  slug: string;
  stateOrUt?: string;
  classification?: string;
  centerLatitude?: number;
  centerLongitude?: number;
  isDemo?: boolean;
  wards?: {
    id: string;
    wardNumber: string;
    wardName: string;
    localities: {
      id: string;
      localityName: string;
    }[];
  }[];
}

export interface Property {
  id: string;
  tenant_id: string;
  locality_id: string;
  citizen_user_id: string;
  property_type: 'RESIDENTIAL' | 'COMMERCIAL' | 'INSTITUTIONAL' | 'INDUSTRIAL';
  address_line: string;
  custom_identifier?: string;
  property_identifier?: string;
  locality_name?: string;
  ward_number?: string;
  ward_name?: string;
  citizen_name?: string;
  citizen_mobile?: string;
  bills_count?: number;
  unpaid_bills_count?: number;
  outstanding_minor_units?: string;
  is_active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at?: string;
}

export interface AssessmentRate {
  id: string;
  tenant_id: string;
  property_type: string;
  monthly_rate_minor_units: string;
  base_fee_minor_units?: string;
  billing_frequency?: string;
  tax_status_note?: string;
  effective_from: string;
  effective_to?: string;
  is_active: boolean;
}

export interface Bill {
  id: string;
  tenant_id: string;
  property_id: string;
  citizen_user_id: string;
  bill_number: string;
  billing_period?: string;
  billing_period_start: string;
  billing_period_end: string;
  amount_due_minor_units: string;
  amount_paid_minor_units: string;
  status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
  due_date: string;
  assigned_route_id?: string;
  assigned_driver_user_id?: string;
  assigned_driver_name?: string | null;
  assignedDriverName?: string | null;
  assigned_route_name?: string | null;
  assignedRouteName?: string | null;
  assigned_vehicle_identifier?: string | null;
  assignedVehicleIdentifier?: string | null;
  collection_date?: string | null;
  collectionDate?: string | null;
  citizen_name?: string;
  address_line?: string;
  property_type?: string;
  locality_name?: string;
  ward_number?: string;
  created_at: string;
  driver_account_type?: string | null;
  driver_account_masked?: string | null;
  driver_account_status?: string | null;
  cash_collection_reference?: string | null;
  cash_status?: string | null;
  cash_amount_minor_units?: string | null;
}

export interface PaymentTransaction {
  id: string;
  tenant_id: string;
  bill_id?: string;
  citizen_user_id: string;
  payment_method: string;
  amount_minor_units: string;
  currency: string;
  status: 'PENDING' | 'SUCCESSFUL' | 'PAID' | 'FAILED' | 'REFUND_PENDING' | 'REFUNDED';
  receipt_number?: string;
  gateway_provider: string;
  gateway_order_id?: string;
  gateway_payment_id?: string;
  created_at: string;
  updated_at: string;
  bill_number?: string | null;
  billing_period?: string | null;
  property_address?: string | null;
  property_identifier?: string | null;
  assigned_driver_name?: string | null;
  assignedDriverName?: string | null;
  assigned_route_name?: string | null;
  assignedRouteName?: string | null;
  assigned_vehicle_identifier?: string | null;
  assignedVehicleIdentifier?: string | null;
  collection_date?: string | null;
  collectionDate?: string | null;
}

export interface TrialBalanceAccount {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  normalBalance: string;
  debitTotalMinorUnits: string;
  creditTotalMinorUnits: string;
  netBalanceMinorUnits: string;
}

export interface TrialBalanceReport {
  tenantId: string;
  generatedAt: string;
  isBalanced: boolean;
  totalDebitsMinorUnits: string;
  totalCreditsMinorUnits: string;
  differenceMinorUnits: string;
  accounts: TrialBalanceAccount[];
}

export interface ReconciliationDiscrepancy {
  type: string;
  entityId: string;
  referenceNumber?: string;
  expected: any;
  actual: any;
  details: string;
}

export interface ReconciliationSummary {
  tenantId: string;
  municipalityName: string;
  generatedAt: string;
  ledgerBalanced: boolean;
  totalDebitsMinorUnits: string;
  totalCreditsMinorUnits: string;
  trialBalanceImbalanceMinorUnits: string;
  totalBillsAudited: number;
  matchedBillsCount: number;
  discrepantBillsCount: number;
  totalPaymentsAudited: number;
  matchedPaymentsCount: number;
  unpostedPaymentsCount: number;
  quarantinedAnomaliesCount: number;
  discrepancies: ReconciliationDiscrepancy[];
  quarantinedAnomalies: any[];
  auditDisclaimer: string;
}

export interface MonthlyCollectionSummary {
  billingPeriod: string;
  municipalityName: string;
  overall: {
    totalBills: number;
    totalAmountDueMinorUnits: string;
    totalAmountPaidMinorUnits: string;
    totalOutstandingMinorUnits: string;
    collectionRatePercentage: number;
    paidBillsCount: number;
    partiallyPaidBillsCount: number;
    unpaidBillsCount: number;
  };
  breakdownByRouteAndDriver: {
    billingPeriod: string;
    municipalityName: string;
    routeId: string | null;
    routeName: string | null;
    driverUserId: string | null;
    driverName: string | null;
    totalBills: number;
    totalAmountDueMinorUnits: string;
    totalAmountPaidMinorUnits: string;
    totalOutstandingMinorUnits: string;
    collectionRatePercentage: number;
    paidBillsCount: number;
    partiallyPaidBillsCount: number;
    unpaidBillsCount: number;
    operationalAttributionNotice: string;
  }[];
  operationalAttributionNotice: string;
}

export interface GatewayOrder {
  gatewayOrderId: string;
  gatewayProvider: string;
  amountMinorUnits: string | number;
  currency: string;
  status: string;
  rawResponse?: any;
}

export interface CreateOrderResponse {
  status: string;
  data: {
    payment: PaymentTransaction;
    order: GatewayOrder;
  };
}

export type SandboxPaymentOutcome = 'SUCCESS' | 'FAILURE' | 'PENDING' | 'CANCELLED' | 'TIMEOUT' | 'DUPLICATE_NOTIFICATION';

export interface SimulateSandboxPaymentInput {
  paymentTransactionId: string;
  outcome: SandboxPaymentOutcome;
  failureReason?: string;
}

export interface SimulateSandboxPaymentResponse {
  status: string;
  data: {
    paymentTransaction: PaymentTransaction;
    webhookResult?: any;
    simulationOutcome: SandboxPaymentOutcome;
    status: string;
    message: string;
    isSimulated: boolean;
  };
}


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

export interface CitizenTrackingSnapshot {
  vehicle_id: string;
  vehicle_label: string;
  registration_number: string;
  shift_id: string;
  shift_status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  locality_id: string;
  locality_name: string;
  ward_number: string;
  latitude: number | null;
  longitude: number | null;
  speed_kmh: number | null;
  heading_degrees: number | null;
  last_recorded_at: string | null;
  freshness: 'CURRENT' | 'STALE' | 'UNAVAILABLE';
  elapsed_seconds: number;
  is_demo: boolean;
  source_type?: 'SIMULATION' | 'PHYSICAL_DEVICE';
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
  shift_status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | null;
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
  freshness: 'CURRENT' | 'STALE' | 'UNAVAILABLE';
  elapsed_seconds: number;
  last_recorded_at: string | null;
  is_demo: boolean;
  source_type?: 'SIMULATION' | 'PHYSICAL_DEVICE';
  simulation_notice?: string;
}

export interface ChartOfAccount {
  id: string;
  tenant_id: string;
  account_code: string;
  account_name: string;
  account_type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  normal_balance?: string;
  is_active: boolean;
}

export interface JournalEntryLine {
  id?: string;
  line_number: number;
  account_id: string;
  account_code?: string;
  account_name?: string;
  entry_type: 'DEBIT' | 'CREDIT';
  amount_minor_units: string;
  currency?: string;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  tenant_id: string;
  entry_number: string;
  posting_date: string;
  status: 'DRAFT' | 'POSTED' | 'REVERSED';
  business_event_type: string;
  business_event_id: string;
  currency: string;
  description: string;
  lines?: JournalEntryLine[];
  created_at: string;
}

export interface ApiError {
  code: string;
  message: string;
  details?: any;
}

export interface DriverReceivingAccount {
  id: string;
  tenant_id: string;
  driver_user_id: string;
  driver_name?: string;
  driver_mobile?: string;
  account_type: 'UPI_VPA' | 'BANK_ACCOUNT';
  account_identifier_masked: string;
  account_holder_name: string;
  bank_ifsc?: string | null;
  verification_status: 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED' | 'REVOKED';
  verified_by_user_id?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  rejection_reason?: string | null;
  revocation_reason?: string | null;
  is_active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface CashCollectionAcknowledgement {
  id: string;
  tenant_id: string;
  payment_transaction_id: string;
  bill_id: string;
  bill_number?: string;
  billing_period?: string;
  property_identifier?: string;
  address_line?: string;
  driver_user_id: string;
  driver_name?: string;
  citizen_user_id: string;
  citizen_name?: string;
  citizen_mobile?: string;
  collection_reference: string;
  verification_status: 'REPORTED_PENDING_ACK' | 'ACKNOWLEDGED_BY_CITIZEN' | 'SUPERVISOR_VERIFIED' | 'CASH_DISPUTED' | 'REVERSED';
  verification_method: 'CITIZEN_OTP' | 'CITIZEN_PORTAL_CONFIRM' | 'SUPERVISOR_PHYSICAL_STUB';
  amount_minor_units: string;
  acknowledged_at?: string | null;
  supervisor_user_id?: string | null;
  supervisor_name?: string | null;
  supervisor_verified_at?: string | null;
  supervisor_notes?: string | null;
  dispute_reason?: string | null;
  disputed_at?: string | null;
  reversal_reason?: string | null;
  reversed_at?: string | null;
  created_at: string;
}

export interface DriverAssignedCollection {
  bill_id: string;
  bill_number: string;
  billing_period: string;
  amount_due_minor_units: string;
  amount_paid_minor_units: string;
  outstanding_balance_minor_units: string;
  bill_status: string;
  property_id: string;
  property_identifier: string;
  address_line: string;
  locality_name: string;
  ward_number: string;
  citizen_name: string;
  citizen_mobile?: string;
  active_cash_acknowledgement_id?: string;
  active_cash_collection_ref?: string;
  active_cash_status?: string;
}

export type ComplaintCategory =
  | 'MISSED_PICKUP'
  | 'OVERFLOWING_BIN'
  | 'ILLEGAL_DUMPING'
  | 'DAMAGED_BIN'
  | 'SPILLAGE';

export type ComplaintPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export type ComplaintStatus =
  | 'SUBMITTED'
  | 'IN_REVIEW'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'REJECTED';

export interface Complaint {
  id: string;
  tenantId: string;
  ticketNumber: string;
  citizenUserId: string;
  citizenName?: string;
  citizenMobile?: string;
  localityId: string;
  localityName?: string;
  propertyId?: string | null;
  propertyIdentifier?: string | null;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  status: ComplaintStatus;
  description: string;
  assignedSupervisorId?: string | null;
  assignedSupervisorName?: string | null;
  resolutionNotes?: string | null;
  slaDeadlineTimestamp: string;
  resolutionTimestamp?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateComplaintInput {
  localityId: string;
  propertyId?: string;
  category: ComplaintCategory;
  priority?: ComplaintPriority;
  description: string;
}

export interface UpdateComplaintStatusInput {
  status: ComplaintStatus;
  resolutionNotes?: string;
  priority?: ComplaintPriority;
}

export interface PaginatedComplaints {
  complaints: Complaint[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ==========================================
// Phase 9K.24: Waste Collection Schedules
// ==========================================
export type DayOfWeek =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

export type ScheduleFrequency =
  | 'WEEKLY'
  | 'BIWEEKLY'
  | 'DAILY'
  | 'MONTHLY';

export type WasteCategory =
  | 'ORGANIC_WET'
  | 'RECYCLABLE_DRY'
  | 'HAZARDOUS'
  | 'BULK'
  | 'MIXED';

export interface CollectionScheduleRecord {
  id: string;
  tenantId: string;
  localityId: string;
  localityName?: string;
  wardNumber?: string;
  wardName?: string;
  routeName?: string | null;
  vehicleId?: string | null;
  vehicleRegistration?: string | null;
  vehicleLabel?: string | null;
  driverUserId?: string | null;
  driverName?: string | null;
  dayOfWeek: DayOfWeek;
  frequency: ScheduleFrequency;
  wasteCategory: WasteCategory;
  startTime: string; // 'HH:MM:SS'
  endTime: string;   // 'HH:MM:SS'
  effectiveFrom: string; // 'YYYY-MM-DD'
  effectiveTo?: string | null; // 'YYYY-MM-DD'
  isActive: boolean;
  createdByUserId?: string | null;
  updatedByUserId?: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduleInput {
  localityId: string;
  routeName?: string;
  vehicleId?: string;
  driverUserId?: string;
  dayOfWeek: DayOfWeek;
  frequency?: ScheduleFrequency;
  wasteCategory: WasteCategory;
  startTime: string;
  endTime: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  isActive?: boolean;
}

export interface UpdateScheduleInput {
  localityId?: string;
  routeName?: string | null;
  vehicleId?: string | null;
  driverUserId?: string | null;
  dayOfWeek?: DayOfWeek;
  frequency?: ScheduleFrequency;
  wasteCategory?: WasteCategory;
  startTime?: string;
  endTime?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  isActive?: boolean;
}

export interface ScheduleFilterParams {
  page?: number;
  limit?: number;
  localityId?: string;
  dayOfWeek?: DayOfWeek;
  wasteCategory?: WasteCategory;
  isActive?: boolean;
  effectiveDate?: string;
}

export interface PaginatedSchedulesResult {
  schedules: CollectionScheduleRecord[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface CitizenTimetableResult {
  locality: {
    id: string;
    localityName: string;
    wardNumber?: string;
    wardName?: string;
  };
  timetable: Record<DayOfWeek, CollectionScheduleRecord[]>;
  activeCount: number;
}

// ==========================================
// Phase 9K.24C: Driver Stop Logging & Route Adherence
// ==========================================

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
  serviceDate?: string;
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
  serviceDate: string;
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

// ==========================================
// Phase 9K.27: Driver Workforce Management
// ==========================================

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

export interface RecordDriverCashInput {
  billId: string;
  amountMinorUnits: number;
  verificationMethod: 'CITIZEN_OTP' | 'SUPERVISOR_PHYSICAL_STUB' | string;
  notes?: string;
}

export interface RecordDriverCashResponse {
  status: string;
  message: string;
  data: {
    acknowledgementId: string;
    paymentTransactionId: string;
    collectionReference: string;
    challengeOtp?: string;
    demoNotice?: string;
    expiresAt: string;
    status: string;
  };
}

export interface VerifyDriverCashOtpInput {
  collectionReference: string;
  otp: string;
}

export interface VerifyDriverCashOtpResponse {
  status: string;
  message: string;
  data: {
    status: string;
    receiptNumber: string;
    amountMinorUnits: string;
  };
}

export interface SubmitDriverReceivingAccountInput {
  accountType: 'UPI_VPA' | 'BANK_ACCOUNT';
  accountIdentifier: string;
  accountHolderName: string;
  bankIfsc?: string;
}

export interface SystemHealthResponse {
  status: string;
  timestamp: string;
  environment: string;
  policies: {
    taxPolicyConfirmed: boolean;
    accountingPolicyConfirmed: boolean;
    dataRetentionConfirmed: boolean;
    propertyIdStrategy: string;
    doorstepCashEnabled: boolean;
  };
}

// ==========================================
// Municipal Reference (Bengaluru Central) Types
// ==========================================

export interface GeoJsonMultiPolygon {
  type: 'MultiPolygon';
  coordinates: number[][][][];
}

export interface MunicipalCorporationReference {
  id: string;
  import_batch_id: string;
  boundary_version: string;
  source_corporation_id: number;
  corporation_code: string;
  official_name_en: string;
  official_name_kn: string;
  state_or_ut: string;
  parent_authority: string;
  statutory_act: string;
  total_gazetted_wards: number;
  center_latitude: number;
  center_longitude: number;
  bounding_box_min_lat: number;
  bounding_box_max_lat: number;
  bounding_box_min_lon: number;
  bounding_box_max_lon: number;
  boundary_geometry?: GeoJsonMultiPolygon;
  is_current: boolean;
  effective_from: string;
  created_at: string;
  source_authority?: string;
  source_endpoint_url?: string;
  retrieval_timestamp?: string;
  payload_sha256_hash?: string;
}

export interface MunicipalProvenance {
  authority: string;
  statutoryFramework: string;
  boundaryVersion: string;
  retrievalTimestamp: string | null;
  payloadSha256: string | null;
  isInternalVersionConvention: boolean;
  notice: string;
}

export interface WardBoundaryReference {
  id: string;
  boundary_version: string;
  source_feature_id: string;
  source_ward_number: number;
  ward_code: string;
  ward_name_en: string;
  ward_name_kn: string;
  assembly_constituency_number: number;
  assembly_constituency_name_en: string;
  assembly_constituency_name_kn: string;
  zone_code?: string | null;
  zone_name?: string | null;
  returning_officer_division?: string | null;
  assistant_returning_officer_division?: string | null;
  census_population_total: number;
  census_population_male: number;
  census_population_female: number;
  center_latitude: number;
  center_longitude: number;
  bounding_box_min_lat: number;
  bounding_box_max_lat: number;
  bounding_box_min_lon: number;
  bounding_box_max_lon: number;
  boundary_geometry?: GeoJsonMultiPolygon;
  validation_status: 'VALIDATED' | 'QUARANTINED';
  data_quality_status: 'VERIFIED' | 'WARNING_ARITHMETIC_MISMATCH';
  data_quality_flags: string[];
}

export interface BengaluruCorporationResponse {
  corporation: MunicipalCorporationReference;
  provenance: MunicipalProvenance;
}

export interface BengaluruWardsResponse {
  totalGazettedWards: number;
  boundaryVersion: string;
  isSummary: boolean;
  data: WardBoundaryReference[];
}

export interface BengaluruWardDetailResponse {
  ward: WardBoundaryReference;
}

// ==========================================
// Gate 3D: Household Waste Compliance Types
// ==========================================

export type InspectionOutcome =
  | 'COMPLIANT'
  | 'MIXED_WASTE'
  | 'UNSAFE_HAZARDOUS'
  | 'INACCESSIBLE';

export type SafetyHazardCategory =
  | 'NONE'
  | 'BIO_MEDICAL'
  | 'CHEMICAL'
  | 'SHARP'
  | 'TOXIC'
  | 'CORPSES';

export type ViolationSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ViolationWorkflowStatus =
  | 'PENDING_REVIEW'
  | 'WARNING_ISSUED'
  | 'PENALTY_RECOMMENDED'
  | 'DISMISSED'
  | 'ACTIONED';

export type SupervisorDecision =
  | 'ISSUE_WARNING'
  | 'RECOMMEND_PENALTY'
  | 'DISMISS'
  | 'REINSPECT';

export interface ProvisionalViolationCategory {
  categoryCode: string;
  displayNameEn: string;
  displayNameKn: string;
  descriptionEn: string;
  descriptionKn: string;
  defaultSeverity: ViolationSeverity;
  ordinanceStatus: string;
  statutoryPenaltyApproved: boolean;
}

export interface HouseholdRecord {
  id: string;
  tenantId: string;
  propertyId: string;
  unitNumber: string;
  householdIdentifier: string;
  qrCodeHash?: string | null;
  occupancyType: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ComplianceInspectionRecord {
  id: string;
  tenantId: string;
  householdId: string;
  householdIdentifier?: string;
  unitNumber?: string;
  propertyId: string;
  stopLogId?: string | null;
  driverUserId: string;
  vehicleId?: string | null;
  inspectionTimestamp: string;
  inspectionTimestampLocal: string;
  inspectionOutcome: InspectionOutcome;
  safetyHazardCategory: SafetyHazardCategory;
  wasteCollected: boolean;
  collectionReason?: string | null;
  driverNotes?: string | null;
  driverObservations?: string | null;
  violationReportId?: string | null;
  workflowStatus?: ViolationWorkflowStatus | null;
  supervisorDecision?: SupervisorDecision | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface CreateInspectionInput {
  householdId: string;
  stopLogId?: string;
  vehicleId?: string;
  inspectionOutcome: InspectionOutcome;
  safetyHazardCategory?: SafetyHazardCategory;
  violationCategory?: string;
  driverNotes?: string;
}

export interface CreateInspectionResponse {
  status: string;
  data: {
    inspection: ComplianceInspectionRecord;
    violationReport: {
      id: string;
      tenantId: string;
      inspectionId: string;
      householdId: string;
      propertyId: string;
      reportedByDriverId: string;
      violationCategory: string;
      severityLevel: ViolationSeverity;
      driverNotes: string;
      workflowStatus: ViolationWorkflowStatus;
      isRepeatViolation?: boolean;
      priorViolationsLast30Days?: number;
      createdAt: string;
    } | null;
  };
}

export interface EvidenceUploadResponse {
  status: string;
  data: {
    id: string;
    violationReportId: string;
    tenantId: string;
    mimeType: string;
    fileSizeBytes: number;
    sha256Hash: string;
    capturedAt: string;
    hasExifStripped: boolean;
    createdAt: string;
  };
}




