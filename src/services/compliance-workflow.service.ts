import { runtimePool, withComplianceTransaction } from '../db/pool';
import { logger } from '../utils/logger';
import {
  CreateInspectionInput,
  ReviewViolationInput,
  ComplianceInspectionRecord,
  ViolationReportRecord,
  HouseholdRecord,
  ComplianceOverviewStats,
  PROVISIONAL_VIOLATION_CATEGORIES,
  InspectionOutcome,
  SafetyHazardCategory,
  SupervisorDecision,
  ViolationWorkflowStatus,
} from '../types/compliance.types';

export class ComplianceWorkflowError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number = 400) {
    super(message);
    this.name = 'ComplianceWorkflowError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Generates an ISO timestamp string with Asia/Kolkata offset (+05:30)
 */
export function getAsiaKolkataTimestamp(date: Date = new Date()): {
  iso: string;
  localString: string;
} {
  const iso = date.toISOString();
  const kolkataOffsetMs = 5.5 * 60 * 60 * 1000;
  const localDate = new Date(date.getTime() + kolkataOffsetMs);
  const year = localDate.getUTCFullYear();
  const month = String(localDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(localDate.getUTCDate()).padStart(2, '0');
  const hours = String(localDate.getUTCHours()).padStart(2, '0');
  const minutes = String(localDate.getUTCMinutes()).padStart(2, '0');
  const seconds = String(localDate.getUTCSeconds()).padStart(2, '0');
  const localString = `${year}-${month}-${day}T${hours}:${minutes}:${seconds}+05:30`;
  return { iso, localString };
}

export class ComplianceWorkflowService {
  /**
   * 1. Creates an inspection associated with an authorized collection assignment.
   * Enforces Option A (Collect and Report) or Safety Exceptions (Refuse Unsafe Waste).
   */
  public static async createInspection(
    input: CreateInspectionInput,
    userRole: string = 'COLLECTION_STAFF'
  ): Promise<{
    inspection: ComplianceInspectionRecord;
    violationReport: ViolationReportRecord | null;
  }> {
    const {
      tenantId,
      driverUserId,
      householdId,
      stopLogId,
      vehicleId,
      inspectionOutcome,
      safetyHazardCategory = 'NONE',
      violationCategory,
      driverNotes,
    } = input;

    // Validate inspection outcome
    const validOutcomes: InspectionOutcome[] = [
      'COMPLIANT',
      'MIXED_WASTE',
      'UNSAFE_HAZARDOUS',
      'INACCESSIBLE',
    ];
    if (!validOutcomes.includes(inspectionOutcome)) {
      throw new ComplianceWorkflowError(
        'INVALID_INSPECTION_OUTCOME',
        `Outcome must be one of: ${validOutcomes.join(', ')}`,
        400
      );
    }

    // Guard against hazardous category mismatch: hazard categories can ONLY be reported with UNSAFE_HAZARDOUS
    if (safetyHazardCategory && safetyHazardCategory !== 'NONE' && inspectionOutcome !== 'UNSAFE_HAZARDOUS') {
      throw new ComplianceWorkflowError(
        'HAZARD_OUTCOME_MISMATCH',
        'Safety hazard categories (bio-medical, chemical, sharp, toxic) can only be reported with UNSAFE_HAZARDOUS outcome.',
        400
      );
    }

    // Role check: Only collection staff, supervisors, and admins can record inspections
    const allowedRoles = ['COLLECTION_STAFF', 'DRIVER', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(userRole)) {
      throw new ComplianceWorkflowError(
        'FORBIDDEN_INSPECTION_ACTION',
        'Citizen accounts are not authorized to create driver compliance inspections.',
        403
      );
    }

    return withComplianceTransaction(
      tenantId,
      async (client) => {
        // 1. Verify household exists and is active within tenant
        const { rows: householdRows } = await client.query(
          `SELECT id, tenant_id, property_id, unit_number, household_identifier, is_active
           FROM households
           WHERE id = $1 AND tenant_id = $2`,
          [householdId, tenantId]
        );

        if (householdRows.length === 0) {
          throw new ComplianceWorkflowError(
            'HOUSEHOLD_NOT_FOUND',
            'Target household was not found in the verified municipal database for this tenant.',
            404
          );
        }

        const household = householdRows[0];
        if (!household.is_active) {
          throw new ComplianceWorkflowError(
            'HOUSEHOLD_INACTIVE',
            'Cannot record compliance inspection for a deactivated household.',
            400
          );
        }

        // 2. Verify driver-to-stop assignment if caller is driver / collection staff and stopLogId is provided
        if ((userRole === 'COLLECTION_STAFF' || userRole === 'DRIVER') && stopLogId) {
          const opClient = await runtimePool.connect();
          let stopRows: any[];
          try {
            await opClient.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantId]);
            await opClient.query("SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', false)");
            const qRes = await opClient.query(
              `SELECT id, tenant_id, property_id, driver_user_id, vehicle_id
               FROM collection_stop_logs
               WHERE id = $1 AND tenant_id = $2`,
              [stopLogId, tenantId]
            );
            stopRows = qRes.rows;
          } finally {
            opClient.release();
          }

          if (stopRows.length === 0) {
            throw new ComplianceWorkflowError(
              'STOP_LOG_NOT_FOUND',
              'Collection stop log record not found in tenant scope.',
              404
            );
          }

          const stopLog = stopRows[0];
          if (stopLog.driver_user_id !== driverUserId) {
            throw new ComplianceWorkflowError(
              'FORBIDDEN_DRIVER_ASSIGNMENT_MISMATCH',
              'Cannot record compliance inspection for a collection stop assigned to another driver.',
              403
            );
          }

          if (stopLog.property_id !== household.property_id) {
            throw new ComplianceWorkflowError(
              'HOUSEHOLD_PROPERTY_MISMATCH',
              'Household does not belong to the property of the specified collection stop.',
              400
            );
          }
        }

        // Determine collection outcome & safety constraints
        let wasteCollected = true;
        let collectionReason: string | null = null;
        let severityLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' = 'LOW';
        let resolvedViolationCategory: string = violationCategory || 'OTHER_SEGREGATION_FAILURE';

        if (inspectionOutcome === 'COMPLIANT') {
          wasteCollected = true;
          collectionReason = 'Normal collection; waste properly segregated.';
        } else if (inspectionOutcome === 'MIXED_WASTE') {
          // OPTION A: Ordinary mixed waste IS collected
          wasteCollected = true;
          collectionReason = 'Option A: Non-segregated waste collected and recorded for compliance follow-up.';
          
          if (!driverNotes || driverNotes.trim().length === 0) {
            throw new ComplianceWorkflowError(
              'MISSING_DRIVER_NOTES',
              'Driver notes explaining the segregation violation are required when recording mixed waste.',
              400
            );
          }

          if (violationCategory && PROVISIONAL_VIOLATION_CATEGORIES[violationCategory]) {
            severityLevel = PROVISIONAL_VIOLATION_CATEGORIES[violationCategory].defaultSeverity;
          } else {
            severityLevel = 'MEDIUM';
          }
        } else if (inspectionOutcome === 'UNSAFE_HAZARDOUS') {
          // SAFETY EXCEPTION: Waste is NOT collected
          wasteCollected = false;

          const validHazards: SafetyHazardCategory[] = [
            'BIO_MEDICAL',
            'CHEMICAL',
            'SHARP',
            'TOXIC',
            'CORPSES',
          ];
          if (!validHazards.includes(safetyHazardCategory) || safetyHazardCategory === 'NONE') {
            throw new ComplianceWorkflowError(
              'INVALID_SAFETY_HAZARD_CATEGORY',
              `Hazardous waste incidents require an explicit safety hazard category: ${validHazards.join(', ')}`,
              400
            );
          }

          if (!driverNotes || driverNotes.trim().length < 5) {
            throw new ComplianceWorkflowError(
              'MISSING_SAFETY_EXPLANATION',
              'A detailed explanation of the safety hazard is required before refusing collection.',
              400
            );
          }

          collectionReason = `Collection refused due to unsafe hazardous material (${safetyHazardCategory}).`;
          severityLevel = 'CRITICAL';
          resolvedViolationCategory = `SAFETY_HAZARD_${safetyHazardCategory}`;
        } else if (inspectionOutcome === 'INACCESSIBLE') {
          // Inaccessible stop (gate locked, blocked)
          wasteCollected = false;
          collectionReason = driverNotes || 'Household collection point was inaccessible.';
        }

        // Compute local timestamp in Asia/Kolkata timezone
        const timeInfo = getAsiaKolkataTimestamp();

        // 2. Insert compliance inspection record
        const { rows: inspectionRows } = await client.query(
          `INSERT INTO compliance_inspections (
             tenant_id,
             household_id,
             property_id,
             stop_log_id,
             driver_user_id,
             vehicle_id,
             inspection_timestamp,
             inspection_outcome,
             safety_hazard_category
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            tenantId,
            household.id,
            household.property_id,
            stopLogId || null,
            driverUserId,
            vehicleId || null,
            timeInfo.iso,
            inspectionOutcome,
            safetyHazardCategory,
          ]
        );

        const rawInspection = inspectionRows[0];
        const inspectionRecord: ComplianceInspectionRecord = {
          id: rawInspection.id,
          tenantId: rawInspection.tenant_id,
          householdId: rawInspection.household_id,
          propertyId: rawInspection.property_id,
          stopLogId: rawInspection.stop_log_id,
          driverUserId: rawInspection.driver_user_id,
          vehicleId: rawInspection.vehicle_id,
          inspectionTimestamp: rawInspection.inspection_timestamp.toISOString(),
          inspectionTimestampLocal: timeInfo.localString,
          inspectionOutcome: rawInspection.inspection_outcome,
          safetyHazardCategory: rawInspection.safety_hazard_category,
          wasteCollected,
          collectionReason,
          createdAt: rawInspection.created_at.toISOString(),
        };

        let violationRecord: ViolationReportRecord | null = null;

        // 3. If mixed waste or hazardous safety hazard, create violation report
        if (inspectionOutcome === 'MIXED_WASTE' || inspectionOutcome === 'UNSAFE_HAZARDOUS') {
          // Check for repeated non-dismissed violations for this household in the last 30 days
          const { rows: historyRows } = await client.query(
            `SELECT count(*) AS prior_count
             FROM violation_reports
             WHERE tenant_id = $1
               AND household_id = $2
               AND workflow_status != 'DISMISSED'
               AND created_at >= (CURRENT_TIMESTAMP - INTERVAL '30 days')`,
            [tenantId, household.id]
          );

          const priorCount = parseInt(historyRows[0]?.prior_count || '0', 10);
          const isRepeat = priorCount > 0;

          // Escalate severity if repeated
          if (isRepeat && severityLevel === 'MEDIUM') {
            severityLevel = 'HIGH';
          }

          const { rows: violationRows } = await client.query(
            `INSERT INTO violation_reports (
               tenant_id,
               inspection_id,
               household_id,
               property_id,
               reported_by_driver_id,
               violation_category,
               severity_level,
               driver_notes,
               workflow_status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING_REVIEW')
             RETURNING *`,
            [
              tenantId,
              rawInspection.id,
              household.id,
              household.property_id,
              driverUserId,
              resolvedViolationCategory,
              severityLevel,
              driverNotes,
            ]
          );

          const rawV = violationRows[0];
          violationRecord = {
            id: rawV.id,
            tenantId: rawV.tenant_id,
            inspectionId: rawV.inspection_id,
            householdId: rawV.household_id,
            propertyId: rawV.property_id,
            reportedByDriverId: rawV.reported_by_driver_id,
            violationCategory: rawV.violation_category,
            severityLevel: rawV.severity_level,
            driverNotes: rawV.driver_notes,
            workflowStatus: rawV.workflow_status,
            supervisorReviewerId: rawV.supervisor_reviewer_id,
            reviewedAt: rawV.reviewed_at ? rawV.reviewed_at.toISOString() : null,
            supervisorNotes: rawV.supervisor_notes,
            supervisorDecision: rawV.supervisor_decision,
            isRepeatViolation: isRepeat,
            priorViolationsLast30Days: priorCount,
            evidenceCount: 0,
            createdAt: rawV.created_at.toISOString(),
            updatedAt: rawV.updated_at.toISOString(),
          };
        }

        // Structured audit log
        logger.info(
          {
            audit: true,
            event: 'COMPLIANCE_INSPECTION_RECORDED',
            inspectionId: rawInspection.id,
            violationReportId: violationRecord?.id || null,
            householdId: household.id,
            tenantId,
            driverUserId,
            outcome: inspectionOutcome,
            wasteCollected,
            isRepeatViolation: violationRecord?.isRepeatViolation || false,
          },
          '[COMPLIANCE_WORKFLOW] Household waste inspection successfully recorded.'
        );

        return {
          inspection: inspectionRecord,
          violationReport: violationRecord,
        };
      },
      { userId: driverUserId, roleName: userRole }
    );
  }

  /**
   * 2. Retrieve inspection details with strict role and tenant boundaries.
   */
  public static async getInspectionById(
    inspectionId: string,
    tenantId: string,
    userId: string,
    userRole: string
  ): Promise<{
    inspection: ComplianceInspectionRecord;
    household: HouseholdRecord;
    violationReport: ViolationReportRecord | null;
  }> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows } = await client.query(
          `SELECT ci.*, h.unit_number, h.household_identifier, h.occupancy_type, h.is_active,
                  vr.id AS violation_report_id, vr.violation_category, vr.severity_level,
                  vr.driver_notes, vr.workflow_status, vr.supervisor_reviewer_id,
                  vr.reviewed_at, vr.supervisor_notes, vr.supervisor_decision,
                  vr.created_at AS violation_created_at, vr.updated_at AS violation_updated_at
           FROM compliance_inspections ci
           JOIN households h ON ci.household_id = h.id
           LEFT JOIN violation_reports vr ON ci.id = vr.inspection_id
           WHERE ci.id = $1 AND ci.tenant_id = $2`,
          [inspectionId, tenantId]
        );

        if (rows.length === 0) {
          throw new ComplianceWorkflowError('INSPECTION_NOT_FOUND', 'Inspection record not found in tenant scope.', 404);
        }

        const r = rows[0];

        // Citizen role boundary check: Citizen must belong to this household
        if (userRole === 'CITIZEN') {
          const { rows: occupantRows } = await client.query(
            `SELECT 1 FROM household_occupants
             WHERE household_id = $1 AND citizen_user_id = $2 AND tenant_id = $3`,
            [r.household_id, userId, tenantId]
          );
          if (occupantRows.length === 0) {
            throw new ComplianceWorkflowError('INSPECTION_NOT_FOUND', 'Inspection record not found in citizen scope.', 404);
          }
        } else if (userRole === 'COLLECTION_STAFF' || userRole === 'DRIVER') {
          if (r.driver_user_id !== userId) {
            throw new ComplianceWorkflowError('INSPECTION_NOT_FOUND', 'Inspection record not found in driver scope.', 404);
          }
        }

        const wasteCollected = r.inspection_outcome === 'COMPLIANT' || r.inspection_outcome === 'MIXED_WASTE';
        const inspection: ComplianceInspectionRecord = {
          id: r.id,
          tenantId: r.tenant_id,
          householdId: r.household_id,
          propertyId: r.property_id,
          stopLogId: r.stop_log_id,
          driverUserId: r.driver_user_id,
          vehicleId: r.vehicle_id,
          inspectionTimestamp: r.inspection_timestamp.toISOString(),
          inspectionTimestampLocal: getAsiaKolkataTimestamp(new Date(r.inspection_timestamp)).localString,
          inspectionOutcome: r.inspection_outcome,
          safetyHazardCategory: r.safety_hazard_category,
          wasteCollected,
          collectionReason: null,
          createdAt: r.created_at.toISOString(),
        };

        const household: HouseholdRecord = {
          id: r.household_id,
          tenantId: r.tenant_id,
          propertyId: r.property_id,
          unitNumber: r.unit_number,
          householdIdentifier: r.household_identifier,
          qrCodeHash: null,
          occupancyType: r.occupancy_type,
          isActive: r.is_active,
          createdAt: r.created_at.toISOString(),
          updatedAt: r.created_at.toISOString(),
        };

        let violationReport: ViolationReportRecord | null = null;
        if (r.violation_report_id) {
          violationReport = {
            id: r.violation_report_id,
            tenantId: r.tenant_id,
            inspectionId: r.id,
            householdId: r.household_id,
            propertyId: r.property_id,
            reportedByDriverId: r.driver_user_id,
            violationCategory: r.violation_category,
            severityLevel: r.severity_level,
            driverNotes: r.driver_notes,
            workflowStatus: r.workflow_status,
            supervisorReviewerId: r.supervisor_reviewer_id,
            reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
            supervisorNotes: r.supervisor_notes,
            supervisorDecision: r.supervisor_decision,
            createdAt: r.violation_created_at.toISOString(),
            updatedAt: r.violation_updated_at.toISOString(),
          };
        }

        return { inspection, household, violationReport };
      },
      { userId, roleName: userRole }
    );
  }

  /**
   * 3. Citizen: List households verified for the citizen.
   */
  public static async listCitizenHouseholds(
    tenantId: string,
    citizenUserId: string
  ): Promise<HouseholdRecord[]> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows } = await client.query(
          `SELECT h.*
           FROM households h
           JOIN household_occupants ho ON h.id = ho.household_id
           WHERE ho.citizen_user_id = $1 AND ho.tenant_id = $2 AND h.is_active = true
           ORDER BY h.household_identifier ASC`,
          [citizenUserId, tenantId]
        );

        return rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          propertyId: r.property_id,
          unitNumber: r.unit_number,
          householdIdentifier: r.household_identifier,
          qrCodeHash: r.qr_code_hash,
          occupancyType: r.occupancy_type,
          isActive: r.is_active,
          createdAt: r.created_at.toISOString(),
          updatedAt: r.updated_at.toISOString(),
        }));
      },
      { userId: citizenUserId, roleName: 'CITIZEN' }
    );
  }

  /**
   * 4. Citizen: List inspections for citizen's households only.
   */
  public static async listCitizenInspections(
    tenantId: string,
    citizenUserId: string,
    filters?: { householdId?: string; limit?: number; offset?: number }
  ): Promise<ComplianceInspectionRecord[]> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const limit = Math.min(filters?.limit || 50, 100);
        const offset = filters?.offset || 0;

        let query = `
          SELECT ci.*
          FROM compliance_inspections ci
          JOIN household_occupants ho ON ci.household_id = ho.household_id
          WHERE ho.citizen_user_id = $1 AND ci.tenant_id = $2
        `;
        const params: any[] = [citizenUserId, tenantId];

        if (filters?.householdId) {
          query += ` AND ci.household_id = $3`;
          params.push(filters.householdId);
        }

        query += ` ORDER BY ci.inspection_timestamp DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        params.push(limit, offset);

        const { rows } = await client.query(query, params);

        return rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          householdId: r.household_id,
          propertyId: r.property_id,
          stopLogId: r.stop_log_id,
          driverUserId: r.driver_user_id,
          vehicleId: r.vehicle_id,
          inspectionTimestamp: r.inspection_timestamp.toISOString(),
          inspectionTimestampLocal: getAsiaKolkataTimestamp(new Date(r.inspection_timestamp)).localString,
          inspectionOutcome: r.inspection_outcome,
          safetyHazardCategory: r.safety_hazard_category,
          wasteCollected: r.inspection_outcome === 'COMPLIANT' || r.inspection_outcome === 'MIXED_WASTE',
          collectionReason: null,
          createdAt: r.created_at.toISOString(),
        }));
      },
      { userId: citizenUserId, roleName: 'CITIZEN' }
    );
  }

  /**
   * 5. Citizen: List violation reports for citizen's households only.
   * Excludes driver GPS, accuracy, and filesystem storage paths for privacy.
   */
  public static async listCitizenViolations(
    tenantId: string,
    citizenUserId: string,
    filters?: { householdId?: string; limit?: number; offset?: number }
  ): Promise<ViolationReportRecord[]> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const limit = Math.min(filters?.limit || 50, 100);
        const offset = filters?.offset || 0;

        let query = `
          SELECT vr.*,
                 (SELECT count(*) FROM violation_evidence ve WHERE ve.violation_report_id = vr.id) AS evidence_count
          FROM violation_reports vr
          JOIN household_occupants ho ON vr.household_id = ho.household_id
          WHERE ho.citizen_user_id = $1 AND vr.tenant_id = $2
        `;
        const params: any[] = [citizenUserId, tenantId];

        if (filters?.householdId) {
          query += ` AND vr.household_id = $3`;
          params.push(filters.householdId);
        }

        query += ` ORDER BY vr.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        params.push(limit, offset);

        const { rows } = await client.query(query, params);

        return rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          inspectionId: r.inspection_id,
          householdId: r.household_id,
          propertyId: r.property_id,
          reportedByDriverId: r.reported_by_driver_id,
          violationCategory: r.violation_category,
          severityLevel: r.severity_level,
          driverNotes: r.driver_notes,
          workflowStatus: r.workflow_status,
          supervisorReviewerId: r.supervisor_reviewer_id,
          reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
          supervisorNotes: r.supervisor_notes,
          supervisorDecision: r.supervisor_decision,
          evidenceCount: parseInt(r.evidence_count || '0', 10),
          createdAt: r.created_at.toISOString(),
          updatedAt: r.updated_at.toISOString(),
        }));
      },
      { userId: citizenUserId, roleName: 'CITIZEN' }
    );
  }

  /**
   * 6. Citizen: Retrieve specific violation report details.
   */
  public static async getCitizenViolationById(
    violationId: string,
    tenantId: string,
    citizenUserId: string
  ): Promise<{
    violation: ViolationReportRecord;
    evidence: Array<{ id: string; mimeType: string; fileSizeBytes: number; capturedAt: string }>;
  }> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows } = await client.query(
          `SELECT vr.*
           FROM violation_reports vr
           JOIN household_occupants ho ON vr.household_id = ho.household_id
           WHERE vr.id = $1 AND vr.tenant_id = $2 AND ho.citizen_user_id = $3`,
          [violationId, tenantId, citizenUserId]
        );

        if (rows.length === 0) {
          throw new ComplianceWorkflowError('VIOLATION_NOT_FOUND', 'Violation report not found in citizen scope.', 404);
        }

        const r = rows[0];

        // Retrieve attached evidence with EXIF/GPS stripped
        const { rows: evidenceRows } = await client.query(
          `SELECT id, mime_type, file_size_bytes, captured_at
           FROM violation_evidence
           WHERE violation_report_id = $1 AND tenant_id = $2
           ORDER BY created_at ASC`,
          [violationId, tenantId]
        );

        const violation: ViolationReportRecord = {
          id: r.id,
          tenantId: r.tenant_id,
          inspectionId: r.inspection_id,
          householdId: r.household_id,
          propertyId: r.property_id,
          reportedByDriverId: r.reported_by_driver_id,
          violationCategory: r.violation_category,
          severityLevel: r.severity_level,
          driverNotes: r.driver_notes,
          workflowStatus: r.workflow_status,
          supervisorReviewerId: r.supervisor_reviewer_id,
          reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
          supervisorNotes: r.supervisor_notes,
          supervisorDecision: r.supervisor_decision,
          evidenceCount: evidenceRows.length,
          createdAt: r.created_at.toISOString(),
          updatedAt: r.updated_at.toISOString(),
        };

        const evidence = evidenceRows.map((e) => ({
          id: e.id,
          mimeType: e.mime_type,
          fileSizeBytes: e.file_size_bytes,
          capturedAt: e.captured_at.toISOString(),
        }));

        return { violation, evidence };
      },
      { userId: citizenUserId, roleName: 'CITIZEN' }
    );
  }

  /**
   * 7. Driver: List inspections recorded by the driver.
   */
  public static async listDriverInspections(
    tenantId: string,
    driverUserId: string,
    roleOrFilters: string | { limit?: number; offset?: number } = 'COLLECTION_STAFF',
    filtersInput?: { limit?: number; offset?: number }
  ): Promise<ComplianceInspectionRecord[]> {
    let userRole = 'COLLECTION_STAFF';
    let filters = filtersInput;
    if (typeof roleOrFilters === 'string') {
      userRole = roleOrFilters;
    } else if (typeof roleOrFilters === 'object' && roleOrFilters !== null) {
      filters = roleOrFilters;
    }

    const driverRoles = ['COLLECTION_STAFF', 'DRIVER', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!driverRoles.includes(userRole)) {
      throw new ComplianceWorkflowError(
        'FORBIDDEN_DRIVER_ACTION',
        'Citizen accounts are not authorized to access driver inspection logs.',
        403
      );
    }

    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const limit = Math.min(filters?.limit || 50, 100);
        const offset = filters?.offset || 0;

        const { rows } = await client.query(
          `SELECT ci.*,
                  h.household_identifier,
                  h.unit_number,
                  vr.id AS violation_report_id,
                  vr.workflow_status,
                  vr.supervisor_decision,
                  vr.reviewed_at
           FROM compliance_inspections ci
           LEFT JOIN households h ON ci.household_id = h.id
           LEFT JOIN violation_reports vr ON ci.id = vr.inspection_id
           WHERE ci.driver_user_id = $1 AND ci.tenant_id = $2
           ORDER BY ci.inspection_timestamp DESC
           LIMIT $3 OFFSET $4`,
          [driverUserId, tenantId, limit, offset]
        );

        return rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          householdId: r.household_id,
          householdIdentifier: r.household_identifier || undefined,
          unitNumber: r.unit_number || undefined,
          propertyId: r.property_id,
          stopLogId: r.stop_log_id,
          driverUserId: r.driver_user_id,
          vehicleId: r.vehicle_id,
          inspectionTimestamp: r.inspection_timestamp.toISOString(),
          inspectionTimestampLocal: getAsiaKolkataTimestamp(new Date(r.inspection_timestamp)).localString,
          inspectionOutcome: r.inspection_outcome,
          safetyHazardCategory: r.safety_hazard_category,
          wasteCollected: r.inspection_outcome === 'COMPLIANT' || r.inspection_outcome === 'MIXED_WASTE',
          collectionReason: null,
          violationReportId: r.violation_report_id || null,
          workflowStatus: r.workflow_status || null,
          supervisorDecision: r.supervisor_decision || null,
          reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
          createdAt: r.created_at.toISOString(),
        }));
      },
      { userId: driverUserId, roleName: userRole }
    );
  }

  /**
   * 7b. Driver: List verified households registered for an assigned property stop.
   */
  public static async listHouseholdsForDriverProperty(
    tenantId: string,
    driverUserId: string,
    userRole: string,
    propertyId: string
  ): Promise<HouseholdRecord[]> {
    const allowedRoles = ['COLLECTION_STAFF', 'DRIVER', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(userRole)) {
      throw new ComplianceWorkflowError(
        'FORBIDDEN_DRIVER_ACTION',
        'Citizen accounts are not authorized to access driver property households.',
        403
      );
    }

    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows } = await client.query(
          `SELECT id, tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active, created_at, updated_at
           FROM households
           WHERE property_id = $1 AND tenant_id = $2 AND is_active = true
           ORDER BY unit_number ASC, household_identifier ASC`,
          [propertyId, tenantId]
        );

        return rows.map((r) => ({
          id: r.id,
          tenantId: r.tenant_id,
          propertyId: r.property_id,
          unitNumber: r.unit_number,
          householdIdentifier: r.household_identifier,
          qrCodeHash: null,
          occupancyType: r.occupancy_type,
          isActive: r.is_active,
          createdAt: r.created_at.toISOString(),
          updatedAt: r.updated_at.toISOString(),
        }));
      },
      { userId: driverUserId, roleName: userRole }
    );
  }

  /**
   * 8. Supervisor: List violation reports pending or reviewed in tenant scope.
   */
  public static async listSupervisorViolations(
    tenantId: string,
    supervisorUserId: string,
    filters?: {
      workflowStatus?: ViolationWorkflowStatus;
      householdId?: string;
      isRepeatOnly?: boolean;
      limit?: number;
      offset?: number;
    }
  ): Promise<ViolationReportRecord[]> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const limit = Math.min(filters?.limit || 50, 100);
        const offset = filters?.offset || 0;

        let query = `
          SELECT vr.*,
                 (SELECT count(*) FROM violation_evidence ve WHERE ve.violation_report_id = vr.id) AS evidence_count,
                 (SELECT count(*) FROM violation_reports vr_prev
                  WHERE vr_prev.household_id = vr.household_id
                    AND vr_prev.tenant_id = vr.tenant_id
                    AND vr_prev.workflow_status != 'DISMISSED'
                    AND vr_prev.created_at < vr.created_at
                    AND vr_prev.created_at >= (vr.created_at - INTERVAL '30 days')) AS prior_violations
          FROM violation_reports vr
          WHERE vr.tenant_id = $1
        `;
        const params: any[] = [tenantId];

        if (filters?.workflowStatus) {
          params.push(filters.workflowStatus);
          query += ` AND vr.workflow_status = $${params.length}`;
        }

        if (filters?.householdId) {
          params.push(filters.householdId);
          query += ` AND vr.household_id = $${params.length}`;
        }

        if (filters?.isRepeatOnly) {
          query += ` AND (SELECT count(*) FROM violation_reports vr_prev
                          WHERE vr_prev.household_id = vr.household_id
                            AND vr_prev.tenant_id = vr.tenant_id
                            AND vr_prev.workflow_status != 'DISMISSED'
                            AND vr_prev.created_at < vr.created_at
                            AND vr_prev.created_at >= (vr.created_at - INTERVAL '30 days')) > 0`;
        }

        query += ` ORDER BY vr.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
        params.push(limit, offset);

        const { rows } = await client.query(query, params);

        return rows.map((r) => {
          const priorCount = parseInt(r.prior_violations || '0', 10);
          return {
            id: r.id,
            tenantId: r.tenant_id,
            inspectionId: r.inspection_id,
            householdId: r.household_id,
            propertyId: r.property_id,
            reportedByDriverId: r.reported_by_driver_id,
            violationCategory: r.violation_category,
            severityLevel: r.severity_level,
            driverNotes: r.driver_notes,
            workflowStatus: r.workflow_status,
            supervisorReviewerId: r.supervisor_reviewer_id,
            reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
            supervisorNotes: r.supervisor_notes,
            supervisorDecision: r.supervisor_decision,
            isRepeatViolation: priorCount > 0,
            priorViolationsLast30Days: priorCount,
            evidenceCount: parseInt(r.evidence_count || '0', 10),
            createdAt: r.created_at.toISOString(),
            updatedAt: r.updated_at.toISOString(),
          };
        });
      },
      { userId: supervisorUserId, roleName: 'FIELD_SUPERVISOR' }
    );
  }

  /**
   * 9. Supervisor: Conduct review on a pending violation report.
   */
  public static async reviewViolation(
    input: ReviewViolationInput,
    userRole: string = 'FIELD_SUPERVISOR'
  ): Promise<ViolationReportRecord> {
    const { tenantId, supervisorUserId, violationReportId, supervisorDecision, supervisorNotes } = input;

    const validDecisions: SupervisorDecision[] = [
      'ISSUE_WARNING',
      'RECOMMEND_PENALTY',
      'DISMISS',
      'REINSPECT',
    ];
    if (!validDecisions.includes(supervisorDecision)) {
      throw new ComplianceWorkflowError(
        'INVALID_SUPERVISOR_DECISION',
        `Decision must be one of: ${validDecisions.join(', ')}`,
        400
      );
    }

    if (!supervisorNotes || supervisorNotes.trim().length === 0) {
      throw new ComplianceWorkflowError(
        'MISSING_SUPERVISOR_NOTES',
        'Supervisor notes are mandatory when reviewing a violation report.',
        400
      );
    }

    // Role check: Only supervisors and municipal admins can review
    const supervisorRoles = ['FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!supervisorRoles.includes(userRole)) {
      throw new ComplianceWorkflowError(
        'FORBIDDEN_REVIEW_ACTION',
        'Caller does not possess supervisor or municipal administrative permissions.',
        403
      );
    }

    return withComplianceTransaction(
      tenantId,
      async (client) => {
        // Fetch current violation record
        const { rows: currentRows } = await client.query(
          `SELECT * FROM violation_reports WHERE id = $1 AND tenant_id = $2`,
          [violationReportId, tenantId]
        );

        if (currentRows.length === 0) {
          throw new ComplianceWorkflowError('VIOLATION_NOT_FOUND', 'Violation report not found in tenant scope.', 404);
        }

        const existing = currentRows[0];

        // Map supervisor decision to workflow status
        let targetStatus: ViolationWorkflowStatus = 'ACTIONED';
        if (supervisorDecision === 'ISSUE_WARNING') {
          targetStatus = 'WARNING_ISSUED';
        } else if (supervisorDecision === 'RECOMMEND_PENALTY') {
          targetStatus = 'PENALTY_RECOMMENDED';
        } else if (supervisorDecision === 'DISMISS') {
          targetStatus = 'DISMISSED';
        } else if (supervisorDecision === 'REINSPECT') {
          targetStatus = 'PENDING_REVIEW';
        }

        const { rows: updatedRows } = await client.query(
          `UPDATE violation_reports
           SET workflow_status = $1,
               supervisor_reviewer_id = $2,
               reviewed_at = CURRENT_TIMESTAMP,
               supervisor_notes = $3,
               supervisor_decision = $4,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $5 AND tenant_id = $6
           RETURNING *`,
          [targetStatus, supervisorUserId, supervisorNotes, supervisorDecision, violationReportId, tenantId]
        );

        const r = updatedRows[0];

        logger.info(
          {
            audit: true,
            event: 'COMPLIANCE_VIOLATION_REVIEWED',
            violationReportId: r.id,
            tenantId,
            supervisorUserId,
            decision: supervisorDecision,
            targetStatus,
          },
          '[COMPLIANCE_WORKFLOW] Supervisor review action recorded.'
        );

        return {
          id: r.id,
          tenantId: r.tenant_id,
          inspectionId: r.inspection_id,
          householdId: r.household_id,
          propertyId: r.property_id,
          reportedByDriverId: r.reported_by_driver_id,
          violationCategory: r.violation_category,
          severityLevel: r.severity_level,
          driverNotes: r.driver_notes,
          workflowStatus: r.workflow_status,
          supervisorReviewerId: r.supervisor_reviewer_id,
          reviewedAt: r.reviewed_at.toISOString(),
          supervisorNotes: r.supervisor_notes,
          supervisorDecision: r.supervisor_decision,
          createdAt: r.created_at.toISOString(),
          updatedAt: r.updated_at.toISOString(),
        };
      },
      { userId: supervisorUserId, roleName: userRole }
    );
  }

  /**
   * 10. Municipal Admin: Overview compliance statistics across the tenant.
   */
  public static async getAdminOverview(
    tenantId: string,
    adminUserId: string,
    userRole: string = 'MUNICIPAL_ADMIN'
  ): Promise<ComplianceOverviewStats> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        // Aggregate inspection counts
        const { rows: outcomeRows } = await client.query(
          `SELECT inspection_outcome, count(*) AS count
           FROM compliance_inspections
           WHERE tenant_id = $1
           GROUP BY inspection_outcome`,
          [tenantId]
        );

        let totalInspections = 0;
        let compliantCount = 0;
        let mixedWasteCount = 0;
        let unsafeHazardousCount = 0;
        let inaccessibleCount = 0;

        for (const row of outcomeRows) {
          const c = parseInt(row.count, 10);
          totalInspections += c;
          if (row.inspection_outcome === 'COMPLIANT') compliantCount += c;
          if (row.inspection_outcome === 'MIXED_WASTE') mixedWasteCount += c;
          if (row.inspection_outcome === 'UNSAFE_HAZARDOUS') unsafeHazardousCount += c;
          if (row.inspection_outcome === 'INACCESSIBLE') inaccessibleCount += c;
        }

        const complianceRatePercent =
          totalInspections > 0 ? parseFloat(((compliantCount / totalInspections) * 100).toFixed(2)) : 100.0;

        // Aggregate violation status counts
        const { rows: statusRows } = await client.query(
          `SELECT workflow_status, count(*) AS count
           FROM violation_reports
           WHERE tenant_id = $1
           GROUP BY workflow_status`,
          [tenantId]
        );

        const workflowStatusBreakdown: Record<string, number> = {};
        let pendingViolationsCount = 0;
        let reviewedViolationsCount = 0;

        for (const row of statusRows) {
          const c = parseInt(row.count, 10);
          workflowStatusBreakdown[row.workflow_status] = c;
          if (row.workflow_status === 'PENDING_REVIEW') {
            pendingViolationsCount += c;
          } else {
            reviewedViolationsCount += c;
          }
        }

        // Aggregate category breakdown
        const { rows: categoryRows } = await client.query(
          `SELECT violation_category, count(*) AS count
           FROM violation_reports
           WHERE tenant_id = $1
           GROUP BY violation_category`,
          [tenantId]
        );

        const categoryBreakdown: Record<string, number> = {};
        for (const row of categoryRows) {
          categoryBreakdown[row.violation_category] = parseInt(row.count, 10);
        }

        // Count repeat offender households (>= 2 violations in last 30 days)
        const { rows: repeatRows } = await client.query(
          `SELECT count(*) AS repeat_households
           FROM (
             SELECT household_id
             FROM violation_reports
             WHERE tenant_id = $1 AND created_at >= (CURRENT_TIMESTAMP - INTERVAL '30 days')
             GROUP BY household_id
             HAVING count(*) >= 2
           ) sub`,
          [tenantId]
        );

        const repeatOffenderHouseholdsCount = parseInt(repeatRows[0]?.repeat_households || '0', 10);

        return {
          tenantId,
          totalInspections,
          compliantCount,
          complianceRatePercent,
          mixedWasteCount,
          unsafeHazardousCount,
          inaccessibleCount,
          pendingViolationsCount,
          reviewedViolationsCount,
          repeatOffenderHouseholdsCount,
          categoryBreakdown,
          workflowStatusBreakdown,
        };
      },
      { userId: adminUserId, roleName: userRole }
    );
  }
}

