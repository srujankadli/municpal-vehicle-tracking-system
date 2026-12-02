/**
 * Smart Municipal Waste Management Platform
 * Household Waste Segregation Compliance & Workflow Types (Gate 3D.3)
 */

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

export type HouseholdOccupancyType =
  | 'RESIDENTIAL_SINGLE'
  | 'APARTMENT_UNIT'
  | 'COMMERCIAL_SHOP'
  | 'INSTITUTIONAL';

export type OccupantRole =
  | 'PRIMARY_RESIDENT'
  | 'CO_RESIDENT'
  | 'PROPERTY_OWNER'
  | 'TENANT'
  | 'CARETAKER';

export interface ProvisionalViolationCategory {
  categoryCode: string;
  displayNameEn: string;
  displayNameKn: string;
  descriptionEn: string;
  descriptionKn: string;
  defaultSeverity: ViolationSeverity;
  ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION';
  statutoryPenaltyApproved: false;
}

export const PROVISIONAL_VIOLATION_CATEGORIES: Record<string, ProvisionalViolationCategory> = {
  MIXED_DRY_WET: {
    categoryCode: 'MIXED_DRY_WET',
    displayNameEn: 'Mixed Dry & Wet Waste',
    displayNameKn: 'ಮಿಶ್ರ ಒಣ ಮತ್ತು ಹಸಿ ತ್ಯಾಜ್ಯ',
    descriptionEn: 'Dry recyclables mixed with wet organic waste in the same bin.',
    descriptionKn: 'ಒಣ ಮತ್ತು ಹಸಿ ತ್ಯಾಜ್ಯವನ್ನು ಪ್ರತ್ಯೇಕಿಸದೆ ಒಂದೇ ತೊಟ್ಟಿಯಲ್ಲಿ ಬೆರೆಸಿರುವುದು.',
    defaultSeverity: 'MEDIUM',
    ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION',
    statutoryPenaltyApproved: false,
  },
  SANITARY_WASTE_UNWRAPPED: {
    categoryCode: 'SANITARY_WASTE_UNWRAPPED',
    displayNameEn: 'Unwrapped Sanitary Waste',
    displayNameKn: 'ಪ್ರತ್ಯೇಕವಾಗಿ ಸುತ್ತಿಡದ ನೈರ್ಮಲ್ಯ ತ್ಯಾಜ್ಯ',
    descriptionEn: 'Sanitary or diaper waste not wrapped in marked disposal paper.',
    descriptionKn: 'ಗುರುತಿಸಲಾದ ಕಾಗದದಲ್ಲಿ ಪ್ರತ್ಯೇಕವಾಗಿ ಸುತ್ತಿಡದ ನೈರ್ಮಲ್ಯ ತ್ಯಾಜ್ಯ.',
    defaultSeverity: 'HIGH',
    ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION',
    statutoryPenaltyApproved: false,
  },
  CONSTRUCTION_DEMOLITION: {
    categoryCode: 'CONSTRUCTION_DEMOLITION',
    displayNameEn: 'Construction & Demolition Debris',
    displayNameKn: 'ಕಟ್ಟಡ ಭಗ್ನಾವಶೇಷಗಳು',
    descriptionEn: 'Concrete, plaster, sand, or ceramic debris dumped in domestic waste.',
    descriptionKn: 'ಗೃಹಬಳಕೆಯ ಕಸದೊಂದಿಗೆ ಹಾಕಲಾದ ಸಿಮೆಂಟ್, ಮರಳು ಅಥವಾ ಕಟ್ಟಡದ ಕಲ್ಲುಗಳು.',
    defaultSeverity: 'HIGH',
    ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION',
    statutoryPenaltyApproved: false,
  },
  UNSORTED_ORGANIC_PLASTIC: {
    categoryCode: 'UNSORTED_ORGANIC_PLASTIC',
    displayNameEn: 'Plastic Bagged Organic Waste',
    displayNameKn: 'ಪ್ಲಾಸ್ಟಿಕ್ ಚೀಲಗಳಲ್ಲಿ ತುಂಬಿದ ಹಸಿ ಕಸ',
    descriptionEn: 'Kitchen waste tied in single-use plastic bags preventing composting.',
    descriptionKn: 'ಏಕ-ಬಳಕೆಯ ಪ್ಲಾಸ್ಟಿಕ್ ಚೀಲಗಳಲ್ಲಿ ಕಟ್ಟಿ ಎಸೆಯಲಾದ ಅಡುಗೆ ಮನೆಯ ಹಸಿ ಕಸ.',
    defaultSeverity: 'MEDIUM',
    ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION',
    statutoryPenaltyApproved: false,
  },
  HAZARDOUS_DOMESTIC_MIXED: {
    categoryCode: 'HAZARDOUS_DOMESTIC_MIXED',
    displayNameEn: 'Mixed Domestic Hazardous Waste',
    displayNameKn: 'ಅಪಾಯಕಾರಿ ಗೃಹ ತ್ಯಾಜ್ಯ',
    descriptionEn: 'Discarded batteries, tube lights, or pesticide cans in household bins.',
    descriptionKn: 'ಸಾಮಾನ್ಯ ಕಸದಲ್ಲಿ ಹಾಕಲಾದ ಬ್ಯಾಟರಿಗಳು, ದೀಪಗಳು ಅಥವಾ ಕೀಟನಾಶಕ ಡಬ್ಬಿಗಳು.',
    defaultSeverity: 'CRITICAL',
    ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION',
    statutoryPenaltyApproved: false,
  },
  OTHER_SEGREGATION_FAILURE: {
    categoryCode: 'OTHER_SEGREGATION_FAILURE',
    displayNameEn: 'Other Segregation Failure',
    displayNameKn: 'ಇತರೆ ತ್ಯಾಜ್ಯ ವಿಂಗಡಣಾ ವೈಫಲ್ಯ',
    descriptionEn: 'Other unclassified household segregation failure requiring supervisor review.',
    descriptionKn: 'ಮೇಲ್ವಿಚಾರಕರ ಪರಿಶೀಲನೆಗೆ ಅಗತ್ಯವಿರುವ ಇತರೆ ವಿಂಗಡಣಾ ವೈಫಲ್ಯ.',
    defaultSeverity: 'LOW',
    ordinanceStatus: 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION',
    statutoryPenaltyApproved: false,
  },
};

export interface HouseholdRecord {
  id: string;
  tenantId: string;
  propertyId: string;
  unitNumber: string;
  householdIdentifier: string;
  qrCodeHash: string | null;
  occupancyType: HouseholdOccupancyType;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HouseholdOccupantRecord {
  id: string;
  tenantId: string;
  householdId: string;
  citizenUserId: string;
  occupancyRole: OccupantRole;
  isBillingContact: boolean;
  canSubmitAppeals: boolean;
  validFrom: string;
  validTo: string | null;
  createdAt: string;
}

export interface ComplianceInspectionRecord {
  id: string;
  tenantId: string;
  householdId: string;
  propertyId: string;
  stopLogId: string | null;
  driverUserId: string;
  vehicleId: string | null;
  inspectionTimestamp: string;
  inspectionTimestampLocal: string; // Formatted Asia/Kolkata ISO string (+05:30)
  inspectionOutcome: InspectionOutcome;
  safetyHazardCategory: SafetyHazardCategory;
  wasteCollected: boolean;
  collectionReason: string | null;
  householdIdentifier?: string;
  unitNumber?: string;
  violationReportId?: string | null;
  workflowStatus?: ViolationWorkflowStatus | null;
  supervisorDecision?: SupervisorDecision | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface ViolationReportRecord {
  id: string;
  tenantId: string;
  inspectionId: string;
  householdId: string;
  propertyId: string;
  reportedByDriverId: string;
  violationCategory: string;
  severityLevel: ViolationSeverity;
  driverNotes: string | null;
  workflowStatus: ViolationWorkflowStatus;
  supervisorReviewerId: string | null;
  reviewedAt: string | null;
  supervisorNotes: string | null;
  supervisorDecision: SupervisorDecision | null;
  isRepeatViolation?: boolean;
  priorViolationsLast30Days?: number;
  evidenceCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateInspectionInput {
  tenantId: string;
  driverUserId: string;
  householdId: string;
  stopLogId?: string;
  vehicleId?: string;
  inspectionOutcome: InspectionOutcome;
  safetyHazardCategory?: SafetyHazardCategory;
  violationCategory?: string;
  driverNotes?: string;
}

export interface ReviewViolationInput {
  tenantId: string;
  supervisorUserId: string;
  violationReportId: string;
  supervisorDecision: SupervisorDecision;
  supervisorNotes: string;
}

export interface ComplianceOverviewStats {
  tenantId: string;
  totalInspections: number;
  compliantCount: number;
  complianceRatePercent: number;
  mixedWasteCount: number;
  unsafeHazardousCount: number;
  inaccessibleCount: number;
  pendingViolationsCount: number;
  reviewedViolationsCount: number;
  repeatOffenderHouseholdsCount: number;
  categoryBreakdown: Record<string, number>;
  workflowStatusBreakdown: Record<string, number>;
}

