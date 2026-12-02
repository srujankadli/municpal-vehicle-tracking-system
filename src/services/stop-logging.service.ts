import { PoolClient } from 'pg';
import { runtimePool } from '../db/pool';
import {
  CollectionOutcome,
  CollectionStopRecord,
  DriverAssignedStop,
  RecordStopOutcomeInput,
  ReviewStopRecordInput,
  SupervisorStopReviewParams,
  SupervisorStopReviewResult,
} from '../types/stop-logging.types';
import { WasteCategory } from '../types/schedule.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const VALID_OUTCOMES: CollectionOutcome[] = [
  'COLLECTED',
  'PARTIALLY_COLLECTED',
  'INACCESSIBLE',
  'NOT_COLLECTED',
  'SKIPPED',
];

const VALID_WASTE_CATEGORIES: WasteCategory[] = [
  'ORGANIC_WET',
  'RECYCLABLE_DRY',
  'HAZARDOUS',
  'BULK',
  'MIXED',
];

const SUPERVISOR_ROLES = [
  'MUNICIPAL_ADMIN',
  'FIELD_SUPERVISOR',
  'SUPERVISOR',
  'OFFICER',
  'SUPER_ADMIN',
];

function isValidUuid(id: string): boolean {
  return typeof id === 'string' && UUID_REGEX.test(id);
}

function isValidDate(d: string): boolean {
  if (typeof d !== 'string' || !DATE_REGEX.test(d)) return false;
  const parsed = new Date(d);
  return !isNaN(parsed.getTime());
}

/**
 * Execute a query with tenant and user context inside a dedicated transaction.
 * Strictly sets transaction-local context (`set_config(..., true)`)
 * ensuring RLS compliance and connection pool isolation.
 */
async function withStopContext<T>(
  tenantId: string,
  userId: string,
  roleName: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await runtimePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
    await client.query(`SELECT set_config('app.current_user_role', $1, true)`, [roleName]);

    const result = await fn(client);

    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors on already closed transactions
    }
    throw err;
  } finally {
    client.release();
  }
}

function mapRowToStopRecord(row: any): CollectionStopRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    propertyId: row.property_id,
    propertyIdentifier: row.property_identifier,
    addressLine: row.address_line,
    propertyType: row.property_type,
    localityId: row.locality_id,
    localityName: row.locality_name,
    wardNumber: row.ward_number,
    wardName: row.ward_name,
    shiftId: row.shift_id,
    scheduleId: row.schedule_id,
    routeName: row.route_name,
    vehicleId: row.vehicle_id,
    vehicleRegistration: row.vehicle_registration,
    vehicleLabel: row.vehicle_label,
    driverUserId: row.driver_user_id,
    driverName: row.driver_name,
    serviceDate: typeof row.service_date === 'string' 
      ? row.service_date.slice(0, 10) 
      : row.service_date?.toISOString?.().slice(0, 10) || '',
    collectionOutcome: row.collection_outcome,
    wasteCategory: row.waste_category,
    exceptionReason: row.exception_reason,
    notes: row.notes,
    recordedAt: row.recorded_at instanceof Date ? row.recorded_at.toISOString() : row.recorded_at,
    supervisorReviewedByUserId: row.supervisor_reviewed_by_user_id,
    supervisorReviewedByName: row.supervisor_reviewed_by_name,
    supervisorReviewedAt: row.supervisor_reviewed_at instanceof Date 
      ? row.supervisor_reviewed_at.toISOString() 
      : row.supervisor_reviewed_at,
    supervisorNotes: row.supervisor_notes,
    supervisorOverrideOutcome: row.supervisor_override_outcome,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

export class StopLoggingService {
  /**
   * Discovers and lists all stops assigned to the authenticated driver for a specific service date.
   */
  public static async listDriverAssignedStops(
    tenantId: string,
    driverUserId: string,
    roleName: string,
    serviceDateStr?: string
  ): Promise<DriverAssignedStop[]> {
    if (!isValidUuid(tenantId)) {
      const err: any = new Error('INVALID_TENANT_ID: tenantId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_TENANT_ID';
      throw err;
    }

    if (!isValidUuid(driverUserId)) {
      const err: any = new Error('INVALID_DRIVER_ID: driverUserId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_DRIVER_ID';
      throw err;
    }

    const targetDate = serviceDateStr || new Date().toISOString().slice(0, 10);
    if (!isValidDate(targetDate)) {
      const err: any = new Error('INVALID_DATE: serviceDate must be in YYYY-MM-DD format.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    const dateObj = new Date(targetDate);
    const dayNames = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
    const dayOfWeek = dayNames[dateObj.getDay()];

    return withStopContext(tenantId, driverUserId, roleName, async (client) => {
      // 1. Discover assigned localities from vehicle_shifts
      const { rows: shiftRows } = await client.query(
        `SELECT vs.id AS shift_id, vs.vehicle_id, vs.locality_id,
                v.registration_number AS vehicle_registration, v.vehicle_label
         FROM vehicle_shifts vs
         LEFT JOIN vehicles v ON vs.vehicle_id = v.id
         WHERE vs.tenant_id = $1 
           AND vs.driver_user_id = $2 
           AND (vs.shift_date = $3 OR vs.shift_status IN ('ACTIVE', 'PLANNED'))`,
        [tenantId, driverUserId, targetDate]
      );

      // 2. Discover assigned localities from collection_schedules
      const { rows: schedRows } = await client.query(
        `SELECT cs.id AS schedule_id, cs.vehicle_id, cs.locality_id, cs.route_name, cs.waste_category,
                v.registration_number AS vehicle_registration, v.vehicle_label
         FROM collection_schedules cs
         LEFT JOIN vehicles v ON cs.vehicle_id = v.id
         WHERE cs.tenant_id = $1 
           AND cs.driver_user_id = $2 
           AND cs.day_of_week = $3 
           AND cs.is_active = TRUE
           AND cs.effective_from <= $4
           AND (cs.effective_to IS NULL OR cs.effective_to >= $4)`,
        [tenantId, driverUserId, dayOfWeek, targetDate]
      );

      // 3. Discover assigned localities from direct bill assignments
      const { rows: billRows } = await client.query(
        `SELECT DISTINCT p.locality_id
         FROM bills b
         JOIN properties p ON b.property_id = p.id
         WHERE b.tenant_id = $1 AND b.assigned_driver_user_id = $2`,
        [tenantId, driverUserId]
      );

      // Aggregate all assigned locality IDs
      const assignedLocalityMap = new Map<string, {
        shiftId?: string;
        scheduleId?: string;
        vehicleId?: string;
        vehicleRegistration?: string;
        vehicleLabel?: string;
        routeName?: string;
        wasteCategory?: WasteCategory;
      }>();

      for (const s of shiftRows) {
        if (s.locality_id) {
          assignedLocalityMap.set(s.locality_id, {
            shiftId: s.shift_id,
            vehicleId: s.vehicle_id,
            vehicleRegistration: s.vehicle_registration,
            vehicleLabel: s.vehicle_label,
            routeName: 'Active Operational Shift Route',
            wasteCategory: 'MIXED',
          });
        }
      }

      for (const sc of schedRows) {
        if (sc.locality_id) {
          const existing = assignedLocalityMap.get(sc.locality_id);
          assignedLocalityMap.set(sc.locality_id, {
            shiftId: existing?.shiftId,
            scheduleId: sc.schedule_id,
            vehicleId: existing?.vehicleId || sc.vehicle_id,
            vehicleRegistration: existing?.vehicleRegistration || sc.vehicle_registration,
            vehicleLabel: existing?.vehicleLabel || sc.vehicle_label,
            routeName: sc.route_name || existing?.routeName || 'Scheduled Waste Route',
            wasteCategory: sc.waste_category as WasteCategory,
          });
        }
      }

      for (const b of billRows) {
        if (b.locality_id && !assignedLocalityMap.has(b.locality_id)) {
          assignedLocalityMap.set(b.locality_id, {
            routeName: 'Assigned Direct Route',
            wasteCategory: 'MIXED',
          });
        }
      }

      const assignedLocalityIds = Array.from(assignedLocalityMap.keys());
      if (assignedLocalityIds.length === 0) {
        return [];
      }

      // Fetch all active properties in the assigned localities along with stop log status for today
      const { rows: propRows } = await client.query(
        `SELECT 
          p.id AS property_id,
          p.property_identifier,
          p.address_line,
          p.property_type,
          p.locality_id,
          loc.locality_name,
          w.ward_number,
          w.ward_name,
          csl.id AS stop_log_id,
          csl.collection_outcome,
          csl.exception_reason,
          csl.notes AS stop_notes,
          csl.recorded_at,
          csl.waste_category AS logged_waste_category
        FROM properties p
        JOIN localities loc ON p.locality_id = loc.id
        JOIN wards w ON loc.ward_id = w.id
        LEFT JOIN collection_stop_logs csl 
          ON p.id = csl.property_id 
          AND csl.tenant_id = $1 
          AND csl.service_date = $2
        WHERE p.tenant_id = $1 
          AND p.locality_id = ANY($3::UUID[])
          AND p.is_active = TRUE
        ORDER BY loc.locality_name ASC, p.property_identifier ASC`,
        [tenantId, targetDate, assignedLocalityIds]
      );

      const stops: DriverAssignedStop[] = propRows.map((r) => {
        const assignmentMeta = assignedLocalityMap.get(r.locality_id);
        const isRecorded = Boolean(r.stop_log_id);

        return {
          propertyId: r.property_id,
          propertyIdentifier: r.property_identifier,
          addressLine: r.address_line,
          propertyType: r.property_type,
          localityId: r.locality_id,
          localityName: r.locality_name,
          wardNumber: r.ward_number,
          wardName: r.ward_name,
          routeName: assignmentMeta?.routeName || 'Standard Locality Route',
          scheduleId: assignmentMeta?.scheduleId,
          wasteCategory: (r.logged_waste_category || assignmentMeta?.wasteCategory || 'MIXED') as WasteCategory,
          shiftId: assignmentMeta?.shiftId,
          vehicleId: assignmentMeta?.vehicleId,
          vehicleRegistration: assignmentMeta?.vehicleRegistration,
          vehicleLabel: assignmentMeta?.vehicleLabel,
          status: isRecorded ? 'RECORDED' : 'PENDING',
          lastOutcome: r.collection_outcome || undefined,
          lastExceptionReason: r.exception_reason || undefined,
          recordedAt: r.recorded_at ? (r.recorded_at instanceof Date ? r.recorded_at.toISOString() : r.recorded_at) : undefined,
          notes: r.stop_notes || undefined,
        };
      });

      return stops;
    });
  }

  /**
   * Driver records a collection outcome for an authorized assigned property stop.
   */
  public static async recordStopOutcome(
    tenantId: string,
    driverUserId: string,
    roleName: string,
    input: RecordStopOutcomeInput
  ): Promise<CollectionStopRecord> {
    if (!isValidUuid(tenantId)) {
      const err: any = new Error('INVALID_TENANT_ID: tenantId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_TENANT_ID';
      throw err;
    }

    if (!isValidUuid(driverUserId)) {
      const err: any = new Error('INVALID_DRIVER_ID: driverUserId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_DRIVER_ID';
      throw err;
    }

    if (!input.propertyId || !isValidUuid(input.propertyId)) {
      const err: any = new Error('INVALID_PROPERTY_ID: propertyId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_PROPERTY_ID';
      throw err;
    }

    if (!input.collectionOutcome || !VALID_OUTCOMES.includes(input.collectionOutcome)) {
      const err: any = new Error(
        `INVALID_OUTCOME: collectionOutcome must be one of: ${VALID_OUTCOMES.join(', ')}`
      );
      err.statusCode = 400;
      err.code = 'INVALID_OUTCOME';
      throw err;
    }

    if (input.wasteCategory && !VALID_WASTE_CATEGORIES.includes(input.wasteCategory)) {
      const err: any = new Error(
        `INVALID_WASTE_CATEGORY: wasteCategory must be one of: ${VALID_WASTE_CATEGORIES.join(', ')}`
      );
      err.statusCode = 400;
      err.code = 'INVALID_WASTE_CATEGORY';
      throw err;
    }

    if (input.notes && input.notes.length > 500) {
      const err: any = new Error('NOTES_TOO_LONG: notes cannot exceed 500 characters.');
      err.statusCode = 400;
      err.code = 'NOTES_TOO_LONG';
      throw err;
    }

    const serviceDate = input.serviceDate || new Date().toISOString().slice(0, 10);
    if (!isValidDate(serviceDate)) {
      const err: any = new Error('INVALID_DATE: serviceDate must be in YYYY-MM-DD format.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    return withStopContext(tenantId, driverUserId, roleName, async (client) => {
      // 1. Verify property exists in tenant
      const { rows: propRows } = await client.query(
        'SELECT id, locality_id, citizen_user_id FROM properties WHERE id = $1 AND tenant_id = $2',
        [input.propertyId, tenantId]
      );

      if (propRows.length === 0) {
        const err: any = new Error(`PROPERTY_NOT_FOUND: Property ${input.propertyId} not found in this municipality.`);
        err.statusCode = 404;
        err.code = 'PROPERTY_NOT_FOUND';
        throw err;
      }

      const localityId = propRows[0].locality_id;

      // 2. Server-side assignment verification: Ensure driver is assigned to this property's locality
      const isStaffOrAdmin = SUPERVISOR_ROLES.includes(roleName);

      if (!isStaffOrAdmin) {
        const { rows: assignCheck } = await client.query(
          `SELECT 1 FROM localities loc
           WHERE loc.id = $1 AND loc.tenant_id = $2
             AND (
               -- Active or planned shift in this locality
               EXISTS (
                 SELECT 1 FROM vehicle_shifts vs
                 WHERE vs.tenant_id = $2 
                   AND vs.driver_user_id = $3 
                   AND vs.locality_id = $1
                   AND (vs.shift_date = $4 OR vs.shift_status IN ('ACTIVE', 'PLANNED'))
               )
               OR
               -- Active recurring schedule in this locality
               EXISTS (
                 SELECT 1 FROM collection_schedules cs
                 WHERE cs.tenant_id = $2 
                   AND cs.driver_user_id = $3 
                   AND cs.locality_id = $1
                   AND cs.is_active = TRUE
               )
               OR
               -- Direct bill assignment for this property
               EXISTS (
                 SELECT 1 FROM bills b
                 WHERE b.tenant_id = $2
                   AND b.assigned_driver_user_id = $3
                   AND b.property_id = $5
               )
             )`,
          [localityId, tenantId, driverUserId, serviceDate, input.propertyId]
        );

        if (assignCheck.length === 0) {
          const err: any = new Error(
            'FORBIDDEN_STOP_ASSIGNMENT: Property does not belong to driver\'s authorized route or assigned shift.'
          );
          err.statusCode = 403;
          err.code = 'FORBIDDEN_STOP_ASSIGNMENT';
          throw err;
        }
      }

      // 3. Resolve context links (vehicle_id, shift_id, schedule_id)
      const { rows: shiftInfo } = await client.query(
        `SELECT id AS shift_id, vehicle_id 
         FROM vehicle_shifts 
         WHERE tenant_id = $1 AND locality_id = $2 AND driver_user_id = $3 
         ORDER BY CASE WHEN shift_status = 'ACTIVE' THEN 1 ELSE 2 END, shift_date DESC 
         LIMIT 1`,
        [tenantId, localityId, driverUserId]
      );

      const { rows: schedInfo } = await client.query(
        `SELECT id AS schedule_id, vehicle_id, waste_category 
         FROM collection_schedules 
         WHERE tenant_id = $1 AND locality_id = $2 AND (driver_user_id = $3 OR driver_user_id IS NULL)
         LIMIT 1`,
        [tenantId, localityId, driverUserId]
      );

      const resolvedShiftId = shiftInfo[0]?.shift_id || null;
      const resolvedScheduleId = schedInfo[0]?.schedule_id || null;
      const resolvedVehicleId = shiftInfo[0]?.vehicle_id || schedInfo[0]?.vehicle_id || null;
      const resolvedCategory = input.wasteCategory || schedInfo[0]?.waste_category || 'MIXED';

      // 4. Duplicate prevention check
      const { rows: existingLog } = await client.query(
        `SELECT id FROM collection_stop_logs 
         WHERE tenant_id = $1 AND property_id = $2 AND service_date = $3 AND waste_category = $4`,
        [tenantId, input.propertyId, serviceDate, resolvedCategory]
      );

      if (existingLog.length > 0) {
        const err: any = new Error(
          `STOP_ALREADY_RECORDED: Collection outcome for this property and waste stream has already been recorded on ${serviceDate}.`
        );
        err.statusCode = 409;
        err.code = 'STOP_ALREADY_RECORDED';
        throw err;
      }

      // 5. Insert stop record
      const cleanNotes = input.notes ? input.notes.trim() : null;
      const cleanReason = input.exceptionReason ? String(input.exceptionReason).trim() : null;

      const { rows: inserted } = await client.query(
        `INSERT INTO collection_stop_logs (
          tenant_id,
          property_id,
          locality_id,
          shift_id,
          schedule_id,
          vehicle_id,
          driver_user_id,
          service_date,
          collection_outcome,
          waste_category,
          exception_reason,
          notes,
          recorded_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CURRENT_TIMESTAMP)
        RETURNING id`,
        [
          tenantId,
          input.propertyId,
          localityId,
          resolvedShiftId,
          resolvedScheduleId,
          resolvedVehicleId,
          driverUserId,
          serviceDate,
          input.collectionOutcome,
          resolvedCategory,
          cleanReason,
          cleanNotes,
        ]
      );

      const stopRecordId = inserted[0].id;

      // 6. Return enriched record
      return await StopLoggingService.fetchEnrichedStopRecord(client, stopRecordId);
    });
  }

  /**
   * Supervisor review of stop logs and route adherence exceptions.
   */
  public static async listSupervisorStopReviews(
    tenantId: string,
    supervisorUserId: string,
    roleName: string,
    params: SupervisorStopReviewParams
  ): Promise<SupervisorStopReviewResult> {
    if (!SUPERVISOR_ROLES.includes(roleName)) {
      const err: any = new Error('FORBIDDEN_SUPERVISOR_ACCESS: Only municipal supervisors can access stop review.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_SUPERVISOR_ACCESS';
      throw err;
    }

    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const offset = (page - 1) * limit;

    return withStopContext(tenantId, supervisorUserId, roleName, async (client) => {
      const conditions: string[] = ['csl.tenant_id = $1'];
      const values: any[] = [tenantId];
      let paramIndex = 2;

      if (params.serviceDate) {
        if (!isValidDate(params.serviceDate)) {
          const err: any = new Error('INVALID_DATE: serviceDate must be in YYYY-MM-DD format.');
          err.statusCode = 400;
          err.code = 'INVALID_DATE';
          throw err;
        }
        conditions.push(`csl.service_date = $${paramIndex++}`);
        values.push(params.serviceDate);
      }

      if (params.localityId) {
        if (!isValidUuid(params.localityId)) {
          const err: any = new Error('INVALID_LOCALITY: localityId must be a valid UUID.');
          err.statusCode = 400;
          err.code = 'INVALID_LOCALITY';
          throw err;
        }
        conditions.push(`csl.locality_id = $${paramIndex++}`);
        values.push(params.localityId);
      }

      if (params.driverUserId) {
        if (!isValidUuid(params.driverUserId)) {
          const err: any = new Error('INVALID_DRIVER: driverUserId must be a valid UUID.');
          err.statusCode = 400;
          err.code = 'INVALID_DRIVER';
          throw err;
        }
        conditions.push(`csl.driver_user_id = $${paramIndex++}`);
        values.push(params.driverUserId);
      }

      if (params.outcome) {
        conditions.push(`csl.collection_outcome = $${paramIndex++}`);
        values.push(params.outcome);
      }

      if (params.exceptionsOnly) {
        conditions.push(`csl.collection_outcome != 'COLLECTED'`);
      }

      const whereClause = conditions.join(' AND ');

      // 1. Fetch paginated records
      const selectSql = `
        SELECT 
          csl.*,
          p.property_identifier,
          p.address_line,
          p.property_type,
          loc.locality_name,
          w.ward_number,
          w.ward_name,
          cs.route_name,
          v.registration_number AS vehicle_registration,
          v.vehicle_label,
          u_driver.full_name AS driver_name,
          u_sup.full_name AS supervisor_reviewed_by_name
        FROM collection_stop_logs csl
        JOIN properties p ON csl.property_id = p.id
        JOIN localities loc ON csl.locality_id = loc.id
        JOIN wards w ON loc.ward_id = w.id
        LEFT JOIN collection_schedules cs ON csl.schedule_id = cs.id
        LEFT JOIN vehicles v ON csl.vehicle_id = v.id
        JOIN users u_driver ON csl.driver_user_id = u_driver.id
        LEFT JOIN users u_sup ON csl.supervisor_reviewed_by_user_id = u_sup.id
        WHERE ${whereClause}
        ORDER BY csl.recorded_at DESC
        LIMIT $${paramIndex++} OFFSET $${paramIndex++}
      `;

      const listValues = [...values, limit, offset];
      const { rows: stopRows } = await client.query(selectSql, listValues);

      // 2. Fetch count and metrics
      const countSql = `
        SELECT 
          COUNT(*)::int AS total_logged,
          COUNT(*) FILTER (WHERE csl.collection_outcome = 'COLLECTED')::int AS collected_count,
          COUNT(*) FILTER (WHERE csl.collection_outcome != 'COLLECTED')::int AS exceptions_count
        FROM collection_stop_logs csl
        WHERE ${whereClause}
      `;

      const { rows: metricRows } = await client.query(countSql, values);
      const metricsData = metricRows[0] || { total_logged: 0, collected_count: 0, exceptions_count: 0 };
      const totalLogged = metricsData.total_logged || 0;
      const collectedCount = metricsData.collected_count || 0;
      const exceptionsCount = metricsData.exceptions_count || 0;
      const completionRatePercentage = totalLogged > 0 
        ? Math.round((collectedCount / totalLogged) * 1000) / 10 
        : 0.0;

      const stops = stopRows.map(mapRowToStopRecord);

      return {
        stops,
        metrics: {
          totalStopsLogged: totalLogged,
          collectedCount,
          exceptionsCount,
          completionRatePercentage,
        },
        pagination: {
          page,
          limit,
          totalCount: totalLogged,
          totalPages: Math.ceil(totalLogged / limit) || 1,
        },
      };
    });
  }

  /**
   * Supervisor records audit review notes or an override outcome.
   */
  public static async reviewStopRecord(
    tenantId: string,
    supervisorUserId: string,
    roleName: string,
    stopLogId: string,
    input: ReviewStopRecordInput
  ): Promise<CollectionStopRecord> {
    if (!SUPERVISOR_ROLES.includes(roleName)) {
      const err: any = new Error('FORBIDDEN_SUPERVISOR_ACCESS: Only municipal supervisors can review stop records.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_SUPERVISOR_ACCESS';
      throw err;
    }

    if (!isValidUuid(stopLogId)) {
      const err: any = new Error('INVALID_STOP_ID: stopLogId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_STOP_ID';
      throw err;
    }

    if (input.supervisorOverrideOutcome && !VALID_OUTCOMES.includes(input.supervisorOverrideOutcome)) {
      const err: any = new Error(`INVALID_OVERRIDE_OUTCOME: Must be one of: ${VALID_OUTCOMES.join(', ')}`);
      err.statusCode = 400;
      err.code = 'INVALID_OVERRIDE_OUTCOME';
      throw err;
    }

    if (input.supervisorNotes && input.supervisorNotes.length > 500) {
      const err: any = new Error('NOTES_TOO_LONG: supervisorNotes cannot exceed 500 characters.');
      err.statusCode = 400;
      err.code = 'NOTES_TOO_LONG';
      throw err;
    }

    return withStopContext(tenantId, supervisorUserId, roleName, async (client) => {
      const { rows: checkRows } = await client.query(
        'SELECT id FROM collection_stop_logs WHERE id = $1 AND tenant_id = $2',
        [stopLogId, tenantId]
      );

      if (checkRows.length === 0) {
        const err: any = new Error(`STOP_RECORD_NOT_FOUND: Stop log ${stopLogId} does not exist in this municipality.`);
        err.statusCode = 404;
        err.code = 'STOP_RECORD_NOT_FOUND';
        throw err;
      }

      await client.query(
        `UPDATE collection_stop_logs
         SET supervisor_reviewed_by_user_id = $1,
             supervisor_reviewed_at = CURRENT_TIMESTAMP,
             supervisor_notes = COALESCE($2, supervisor_notes),
             supervisor_override_outcome = COALESCE($3, supervisor_override_outcome),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $4 AND tenant_id = $5`,
        [
          supervisorUserId,
          input.supervisorNotes ? input.supervisorNotes.trim() : null,
          input.supervisorOverrideOutcome || null,
          stopLogId,
          tenantId,
        ]
      );

      return await StopLoggingService.fetchEnrichedStopRecord(client, stopLogId);
    });
  }

  /**
   * Helper to fetch an enriched stop record with joined names.
   */
  private static async fetchEnrichedStopRecord(
    client: PoolClient,
    stopLogId: string
  ): Promise<CollectionStopRecord> {
    const { rows } = await client.query(
      `SELECT 
        csl.*,
        p.property_identifier,
        p.address_line,
        p.property_type,
        loc.locality_name,
        w.ward_number,
        w.ward_name,
        cs.route_name,
        v.registration_number AS vehicle_registration,
        v.vehicle_label,
        u_driver.full_name AS driver_name,
        u_sup.full_name AS supervisor_reviewed_by_name
      FROM collection_stop_logs csl
      JOIN properties p ON csl.property_id = p.id
      JOIN localities loc ON csl.locality_id = loc.id
      JOIN wards w ON loc.ward_id = w.id
      LEFT JOIN collection_schedules cs ON csl.schedule_id = cs.id
      LEFT JOIN vehicles v ON csl.vehicle_id = v.id
      JOIN users u_driver ON csl.driver_user_id = u_driver.id
      LEFT JOIN users u_sup ON csl.supervisor_reviewed_by_user_id = u_sup.id
      WHERE csl.id = $1`,
      [stopLogId]
    );

    if (rows.length === 0) {
      throw new Error(`STOP_RECORD_NOT_FOUND: Stop record ${stopLogId} not found.`);
    }

    return mapRowToStopRecord(rows[0]);
  }
}
