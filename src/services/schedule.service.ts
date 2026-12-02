import { PoolClient } from 'pg';
import { runtimePool } from '../db/pool';
import {
  DayOfWeek,
  ScheduleFrequency,
  WasteCategory,
  CollectionScheduleRecord,
  CreateScheduleInput,
  UpdateScheduleInput,
  ScheduleFilterParams,
  PaginatedSchedulesResult,
  CitizenTimetableResult,
} from '../types/schedule.types';

const VALID_DAYS: Set<DayOfWeek> = new Set([
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
]);

const VALID_FREQUENCIES: Set<ScheduleFrequency> = new Set([
  'WEEKLY',
  'BIWEEKLY',
  'DAILY',
  'MONTHLY',
]);

const VALID_WASTE_CATEGORIES: Set<WasteCategory> = new Set([
  'ORGANIC_WET',
  'RECYCLABLE_DRY',
  'HAZARDOUS',
  'BULK',
  'MIXED',
]);

const AUTHORIZED_STAFF_ROLES = new Set([
  'MUNICIPAL_ADMIN',
  'FIELD_SUPERVISOR',
  'SUPERVISOR',
  'OFFICER',
  'SUPER_ADMIN',
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(:([0-5]\d))?$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidUuid(id: string): boolean {
  return typeof id === 'string' && UUID_REGEX.test(id);
}

function isValidTime(t: string): boolean {
  return typeof t === 'string' && TIME_REGEX.test(t);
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
async function withScheduleContext<T>(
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
      // Ignore rollback errors on broken connection
    }
    throw err;
  } finally {
    client.release();
  }
}

function mapRowToScheduleRecord(row: any): CollectionScheduleRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    localityId: row.locality_id,
    localityName: row.locality_name || undefined,
    wardNumber: row.ward_number || undefined,
    wardName: row.ward_name || undefined,
    routeName: row.route_name || null,
    vehicleId: row.vehicle_id || null,
    vehicleRegistration: row.vehicle_registration || null,
    vehicleLabel: row.vehicle_label || null,
    driverUserId: row.driver_user_id || null,
    driverName: row.driver_name || null,
    dayOfWeek: row.day_of_week as DayOfWeek,
    frequency: row.frequency as ScheduleFrequency,
    wasteCategory: row.waste_category as WasteCategory,
    startTime: row.start_time,
    endTime: row.end_time,
    effectiveFrom: row.effective_from instanceof Date ? row.effective_from.toISOString().slice(0, 10) : String(row.effective_from).slice(0, 10),
    effectiveTo: row.effective_to ? (row.effective_to instanceof Date ? row.effective_to.toISOString().slice(0, 10) : String(row.effective_to).slice(0, 10)) : null,
    isActive: Boolean(row.is_active),
    createdByUserId: row.created_by_user_id || null,
    updatedByUserId: row.updated_by_user_id || null,
    isDemo: Boolean(row.is_demo),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export class ScheduleService {
  /**
   * Create a new collection schedule (Municipal Staff only).
   */
  public static async createSchedule(
    tenantId: string,
    staffUserId: string,
    roleName: string,
    input: CreateScheduleInput
  ): Promise<CollectionScheduleRecord> {
    if (!AUTHORIZED_STAFF_ROLES.has(roleName)) {
      const err: any = new Error('FORBIDDEN_STAFF_ONLY: Only authorized municipal staff can configure collection schedules.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_STAFF_ONLY';
      throw err;
    }

    if (!isValidUuid(input.localityId)) {
      const err: any = new Error('INVALID_LOCALITY: Valid locality UUID is required.');
      err.statusCode = 400;
      err.code = 'INVALID_LOCALITY';
      throw err;
    }

    if (!VALID_DAYS.has(input.dayOfWeek)) {
      const err: any = new Error(`INVALID_DAY_OF_WEEK: dayOfWeek must be one of: ${Array.from(VALID_DAYS).join(', ')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_DAY_OF_WEEK';
      throw err;
    }

    if (!VALID_WASTE_CATEGORIES.has(input.wasteCategory)) {
      const err: any = new Error(`INVALID_WASTE_CATEGORY: wasteCategory must be one of: ${Array.from(VALID_WASTE_CATEGORIES).join(', ')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_WASTE_CATEGORY';
      throw err;
    }

    if (input.frequency && !VALID_FREQUENCIES.has(input.frequency)) {
      const err: any = new Error(`INVALID_FREQUENCY: frequency must be one of: ${Array.from(VALID_FREQUENCIES).join(', ')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_FREQUENCY';
      throw err;
    }

    if (!isValidTime(input.startTime) || !isValidTime(input.endTime)) {
      const err: any = new Error('INVALID_TIME_FORMAT: startTime and endTime must be valid HH:MM or HH:MM:SS format.');
      err.statusCode = 400;
      err.code = 'INVALID_TIME_FORMAT';
      throw err;
    }

    if (input.startTime >= input.endTime) {
      const err: any = new Error('INVALID_TIME_WINDOW: endTime must follow startTime.');
      err.statusCode = 400;
      err.code = 'INVALID_TIME_WINDOW';
      throw err;
    }

    if (input.effectiveFrom && !isValidDate(input.effectiveFrom)) {
      const err: any = new Error('INVALID_DATE: effectiveFrom must be a valid YYYY-MM-DD date.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    if (input.effectiveTo && !isValidDate(input.effectiveTo)) {
      const err: any = new Error('INVALID_DATE: effectiveTo must be a valid YYYY-MM-DD date.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    if (input.effectiveFrom && input.effectiveTo && input.effectiveFrom > input.effectiveTo) {
      const err: any = new Error('INVALID_DATE_RANGE: effectiveTo cannot precede effectiveFrom.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE_RANGE';
      throw err;
    }

    if (input.vehicleId && !isValidUuid(input.vehicleId)) {
      const err: any = new Error('INVALID_VEHICLE: vehicleId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_VEHICLE';
      throw err;
    }

    if (input.driverUserId && !isValidUuid(input.driverUserId)) {
      const err: any = new Error('INVALID_DRIVER: driverUserId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_DRIVER';
      throw err;
    }

    return withScheduleContext(tenantId, staffUserId, roleName, async (client) => {
      // 1. Check locality exists in tenant
      const { rows: locRows } = await client.query(
        'SELECT id FROM localities WHERE id = $1 AND tenant_id = $2',
        [input.localityId, tenantId]
      );
      if (locRows.length === 0) {
        const err: any = new Error(`INVALID_LOCALITY: Locality ${input.localityId} does not belong to municipality.`);
        err.statusCode = 400;
        err.code = 'INVALID_LOCALITY';
        throw err;
      }

      // 2. Check vehicle if provided
      if (input.vehicleId) {
        const { rows: vehRows } = await client.query(
          'SELECT id FROM vehicles WHERE id = $1 AND tenant_id = $2',
          [input.vehicleId, tenantId]
        );
        if (vehRows.length === 0) {
          const err: any = new Error(`INVALID_VEHICLE: Vehicle ${input.vehicleId} does not belong to municipality.`);
          err.statusCode = 400;
          err.code = 'INVALID_VEHICLE';
          throw err;
        }
      }

      // 3. Check driver membership if provided
      if (input.driverUserId) {
        const { rows: dRows } = await client.query(
          'SELECT id FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2 AND is_active = TRUE',
          [input.driverUserId, tenantId]
        );
        if (dRows.length === 0) {
          const err: any = new Error(`INVALID_DRIVER: Driver user ${input.driverUserId} is not an active staff member in municipality.`);
          err.statusCode = 400;
          err.code = 'INVALID_DRIVER';
          throw err;
        }
      }

      try {
        const { rows } = await client.query(
          `INSERT INTO collection_schedules (
            tenant_id,
            locality_id,
            route_name,
            vehicle_id,
            driver_user_id,
            day_of_week,
            frequency,
            waste_category,
            start_time,
            end_time,
            effective_from,
            effective_to,
            is_active,
            created_by_user_id,
            updated_by_user_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, CURRENT_DATE), $12, $13, $14, $14)
          RETURNING *`,
          [
            tenantId,
            input.localityId,
            input.routeName?.trim() || null,
            input.vehicleId || null,
            input.driverUserId || null,
            input.dayOfWeek,
            input.frequency || 'WEEKLY',
            input.wasteCategory,
            input.startTime,
            input.endTime,
            input.effectiveFrom || null,
            input.effectiveTo || null,
            input.isActive !== undefined ? input.isActive : true,
            staffUserId,
          ]
        );

        const enriched = await ScheduleService.fetchEnrichedSchedule(client, rows[0].id);
        if (!enriched) {
          throw new Error('Failed to fetch newly created schedule.');
        }
        return enriched;
      } catch (err: any) {
        if (err.message && err.message.includes('SCHEDULE_OVERLAP_CONFLICT')) {
          const conflictErr: any = new Error(err.message);
          conflictErr.statusCode = 409;
          conflictErr.code = 'SCHEDULE_OVERLAP_CONFLICT';
          throw conflictErr;
        }
        if (err.message && err.message.includes('TENANT_MISMATCH')) {
          const mismatchErr: any = new Error(err.message);
          mismatchErr.statusCode = 400;
          mismatchErr.code = 'TENANT_MISMATCH';
          throw mismatchErr;
        }
        throw err;
      }
    });
  }

  /**
   * List schedules for municipal staff triage and planning with multi-criteria filtering.
   */
  public static async listStaffSchedules(
    tenantId: string,
    staffUserId: string,
    roleName: string,
    filters: ScheduleFilterParams = {}
  ): Promise<PaginatedSchedulesResult> {
    if (!AUTHORIZED_STAFF_ROLES.has(roleName)) {
      const err: any = new Error('FORBIDDEN_STAFF_ONLY: Only authorized staff may inspect municipal schedule registers.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_STAFF_ONLY';
      throw err;
    }

    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    const offset = (page - 1) * limit;

    return withScheduleContext(tenantId, staffUserId, roleName, async (client) => {
      const conditions: string[] = ['cs.tenant_id = $1'];
      const params: any[] = [tenantId];
      let paramIdx = 2;

      if (filters.localityId && isValidUuid(filters.localityId)) {
        conditions.push(`cs.locality_id = $${paramIdx++}`);
        params.push(filters.localityId);
      }

      if (filters.dayOfWeek && VALID_DAYS.has(filters.dayOfWeek)) {
        conditions.push(`cs.day_of_week = $${paramIdx++}`);
        params.push(filters.dayOfWeek);
      }

      if (filters.wasteCategory && VALID_WASTE_CATEGORIES.has(filters.wasteCategory)) {
        conditions.push(`cs.waste_category = $${paramIdx++}`);
        params.push(filters.wasteCategory);
      }

      if (filters.isActive !== undefined) {
        conditions.push(`cs.is_active = $${paramIdx++}`);
        params.push(Boolean(filters.isActive));
      }

      if (filters.effectiveDate && isValidDate(filters.effectiveDate)) {
        conditions.push(`cs.effective_from <= $${paramIdx} AND (cs.effective_to IS NULL OR cs.effective_to >= $${paramIdx})`);
        paramIdx++;
        params.push(filters.effectiveDate);
      }

      const whereClause = conditions.join(' AND ');

      // Count query
      const countSql = `SELECT COUNT(*)::int AS total FROM collection_schedules cs WHERE ${whereClause}`;
      const { rows: countRows } = await client.query(countSql, params);
      const totalCount = countRows[0]?.total || 0;
      const totalPages = Math.max(1, Math.ceil(totalCount / limit));

      // Data query with rich relational joins
      const dataSql = `
        SELECT 
          cs.*,
          loc.locality_name,
          w.ward_number,
          w.ward_name,
          v.registration_number AS vehicle_registration,
          v.vehicle_label,
          u.full_name AS driver_name
        FROM collection_schedules cs
        JOIN localities loc ON cs.locality_id = loc.id
        JOIN wards w ON loc.ward_id = w.id
        LEFT JOIN vehicles v ON cs.vehicle_id = v.id
        LEFT JOIN users u ON cs.driver_user_id = u.id
        WHERE ${whereClause}
        ORDER BY 
          CASE cs.day_of_week
            WHEN 'MONDAY' THEN 1
            WHEN 'TUESDAY' THEN 2
            WHEN 'WEDNESDAY' THEN 3
            WHEN 'THURSDAY' THEN 4
            WHEN 'FRIDAY' THEN 5
            WHEN 'SATURDAY' THEN 6
            WHEN 'SUNDAY' THEN 7
          END ASC,
          cs.start_time ASC
        LIMIT $${paramIdx++} OFFSET $${paramIdx++}
      `;

      params.push(limit, offset);
      const { rows } = await client.query(dataSql, params);

      return {
        schedules: rows.map(mapRowToScheduleRecord),
        pagination: {
          page,
          limit,
          totalCount,
          totalPages,
        },
      };
    });
  }

  /**
   * Get single schedule by ID.
   */
  public static async getScheduleById(
    tenantId: string,
    userId: string,
    roleName: string,
    scheduleId: string
  ): Promise<CollectionScheduleRecord> {
    if (!isValidUuid(scheduleId)) {
      const err: any = new Error('INVALID_SCHEDULE_ID: Schedule ID must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_SCHEDULE_ID';
      throw err;
    }

    return withScheduleContext(tenantId, userId, roleName, async (client) => {
      const schedule = await ScheduleService.fetchEnrichedSchedule(client, scheduleId);
      if (!schedule) {
        const err: any = new Error(`SCHEDULE_NOT_FOUND: Schedule ${scheduleId} not found in this municipality.`);
        err.statusCode = 404;
        err.code = 'SCHEDULE_NOT_FOUND';
        throw err;
      }
      return schedule;
    });
  }

  /**
   * Update an existing collection schedule (Municipal Staff only).
   */
  public static async updateSchedule(
    tenantId: string,
    staffUserId: string,
    roleName: string,
    scheduleId: string,
    input: UpdateScheduleInput
  ): Promise<CollectionScheduleRecord> {
    if (!AUTHORIZED_STAFF_ROLES.has(roleName)) {
      const err: any = new Error('FORBIDDEN_STAFF_ONLY: Only authorized staff can update collection schedules.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_STAFF_ONLY';
      throw err;
    }

    if (!isValidUuid(scheduleId)) {
      const err: any = new Error('INVALID_SCHEDULE_ID: Schedule ID must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_SCHEDULE_ID';
      throw err;
    }

    if (input.localityId && !isValidUuid(input.localityId)) {
      const err: any = new Error('INVALID_LOCALITY: localityId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_LOCALITY';
      throw err;
    }

    if (input.dayOfWeek && !VALID_DAYS.has(input.dayOfWeek)) {
      const err: any = new Error(`INVALID_DAY_OF_WEEK: dayOfWeek must be one of: ${Array.from(VALID_DAYS).join(', ')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_DAY_OF_WEEK';
      throw err;
    }

    if (input.wasteCategory && !VALID_WASTE_CATEGORIES.has(input.wasteCategory)) {
      const err: any = new Error(`INVALID_WASTE_CATEGORY: wasteCategory must be one of: ${Array.from(VALID_WASTE_CATEGORIES).join(', ')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_WASTE_CATEGORY';
      throw err;
    }

    if (input.frequency && !VALID_FREQUENCIES.has(input.frequency)) {
      const err: any = new Error(`INVALID_FREQUENCY: frequency must be one of: ${Array.from(VALID_FREQUENCIES).join(', ')}.`);
      err.statusCode = 400;
      err.code = 'INVALID_FREQUENCY';
      throw err;
    }

    if (input.startTime && !isValidTime(input.startTime)) {
      const err: any = new Error('INVALID_TIME_FORMAT: startTime must be valid HH:MM or HH:MM:SS format.');
      err.statusCode = 400;
      err.code = 'INVALID_TIME_FORMAT';
      throw err;
    }

    if (input.endTime && !isValidTime(input.endTime)) {
      const err: any = new Error('INVALID_TIME_FORMAT: endTime must be valid HH:MM or HH:MM:SS format.');
      err.statusCode = 400;
      err.code = 'INVALID_TIME_FORMAT';
      throw err;
    }

    if (input.effectiveFrom && !isValidDate(input.effectiveFrom)) {
      const err: any = new Error('INVALID_DATE: effectiveFrom must be a valid YYYY-MM-DD date.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    if (input.effectiveTo && !isValidDate(input.effectiveTo)) {
      const err: any = new Error('INVALID_DATE: effectiveTo must be a valid YYYY-MM-DD date.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    return withScheduleContext(tenantId, staffUserId, roleName, async (client) => {
      // 1. Fetch current schedule to check existence
      const { rows: currentRows } = await client.query(
        'SELECT * FROM collection_schedules WHERE id = $1 AND tenant_id = $2',
        [scheduleId, tenantId]
      );
      if (currentRows.length === 0) {
        const err: any = new Error(`SCHEDULE_NOT_FOUND: Schedule ${scheduleId} not found in this municipality.`);
        err.statusCode = 404;
        err.code = 'SCHEDULE_NOT_FOUND';
        throw err;
      }
      const existing = currentRows[0];

      // Time window validation against either updated or existing value
      const targetStart = input.startTime || existing.start_time;
      const targetEnd = input.endTime || existing.end_time;
      if (targetStart >= targetEnd) {
        const err: any = new Error('INVALID_TIME_WINDOW: endTime must follow startTime.');
        err.statusCode = 400;
        err.code = 'INVALID_TIME_WINDOW';
        throw err;
      }

      // Date range validation
      const targetFrom = input.effectiveFrom || existing.effective_from;
      const targetTo = input.effectiveTo !== undefined ? input.effectiveTo : existing.effective_to;
      if (targetFrom && targetTo && targetFrom > targetTo) {
        const err: any = new Error('INVALID_DATE_RANGE: effectiveTo cannot precede effectiveFrom.');
        err.statusCode = 400;
        err.code = 'INVALID_DATE_RANGE';
        throw err;
      }

      try {
        await client.query(
          `UPDATE collection_schedules SET
            locality_id = COALESCE($1, locality_id),
            route_name = CASE WHEN $2::text IS NOT NULL THEN $2 ELSE route_name END,
            vehicle_id = CASE WHEN $3::text = '__CLEAR__' THEN NULL WHEN $3::uuid IS NOT NULL THEN $3::uuid ELSE vehicle_id END,
            driver_user_id = CASE WHEN $4::text = '__CLEAR__' THEN NULL WHEN $4::uuid IS NOT NULL THEN $4::uuid ELSE driver_user_id END,
            day_of_week = COALESCE($5, day_of_week),
            frequency = COALESCE($6, frequency),
            waste_category = COALESCE($7, waste_category),
            start_time = COALESCE($8, start_time),
            end_time = COALESCE($9, end_time),
            effective_from = COALESCE($10, effective_from),
            effective_to = CASE WHEN $11::text = '__CLEAR__' THEN NULL WHEN $11::date IS NOT NULL THEN $11::date ELSE effective_to END,
            is_active = COALESCE($12, is_active),
            updated_by_user_id = $13,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = $14 AND tenant_id = $15`,
          [
            input.localityId || null,
            input.routeName !== undefined ? input.routeName : null,
            input.vehicleId === null ? '__CLEAR__' : input.vehicleId || null,
            input.driverUserId === null ? '__CLEAR__' : input.driverUserId || null,
            input.dayOfWeek || null,
            input.frequency || null,
            input.wasteCategory || null,
            input.startTime || null,
            input.endTime || null,
            input.effectiveFrom || null,
            input.effectiveTo === null ? '__CLEAR__' : input.effectiveTo || null,
            input.isActive !== undefined ? input.isActive : null,
            staffUserId,
            scheduleId,
            tenantId,
          ]
        );

        return (await ScheduleService.fetchEnrichedSchedule(client, scheduleId))!;
      } catch (err: any) {
        if (err.message && err.message.includes('SCHEDULE_OVERLAP_CONFLICT')) {
          const conflictErr: any = new Error(err.message);
          conflictErr.statusCode = 409;
          conflictErr.code = 'SCHEDULE_OVERLAP_CONFLICT';
          throw conflictErr;
        }
        if (err.message && err.message.includes('TENANT_MISMATCH')) {
          const mismatchErr: any = new Error(err.message);
          mismatchErr.statusCode = 400;
          mismatchErr.code = 'TENANT_MISMATCH';
          throw mismatchErr;
        }
        throw err;
      }
    });
  }

  /**
   * Delete or deactivate schedule.
   */
  public static async deleteSchedule(
    tenantId: string,
    staffUserId: string,
    roleName: string,
    scheduleId: string
  ): Promise<void> {
    if (!AUTHORIZED_STAFF_ROLES.has(roleName)) {
      const err: any = new Error('FORBIDDEN_STAFF_ONLY: Only authorized staff can delete collection schedules.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN_STAFF_ONLY';
      throw err;
    }

    if (!isValidUuid(scheduleId)) {
      const err: any = new Error('INVALID_SCHEDULE_ID: Schedule ID must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_SCHEDULE_ID';
      throw err;
    }

    return withScheduleContext(tenantId, staffUserId, roleName, async (client) => {
      const { rows } = await client.query(
        'SELECT id FROM collection_schedules WHERE id = $1 AND tenant_id = $2',
        [scheduleId, tenantId]
      );
      if (rows.length === 0) {
        const err: any = new Error(`SCHEDULE_NOT_FOUND: Schedule ${scheduleId} not found in this municipality.`);
        err.statusCode = 404;
        err.code = 'SCHEDULE_NOT_FOUND';
        throw err;
      }

      // Senior admin can hard delete; others soft-deactivate
      if (roleName === 'MUNICIPAL_ADMIN' || roleName === 'SUPER_ADMIN') {
        await client.query('DELETE FROM collection_schedules WHERE id = $1 AND tenant_id = $2', [scheduleId, tenantId]);
      } else {
        await client.query(
          'UPDATE collection_schedules SET is_active = FALSE, updated_by_user_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND tenant_id = $3',
          [staffUserId, scheduleId, tenantId]
        );
      }
    });
  }

  /**
   * Citizen Timetable Retrieval.
   * Retrieves active, effective collection schedules applicable to the citizen's locality or property.
   */
  public static async getCitizenTimetable(
    tenantId: string,
    citizenUserId: string,
    roleName: string,
    query: { localityId?: string; propertyId?: string }
  ): Promise<CitizenTimetableResult[]> {
    return withScheduleContext(tenantId, citizenUserId, roleName, async (client) => {
      const resolvedLocalityIds: string[] = [];

      // 1. If propertyId is specified, verify ownership and extract its locality
      if (query.propertyId) {
        if (!isValidUuid(query.propertyId)) {
          const err: any = new Error('INVALID_PROPERTY_ID: propertyId must be a valid UUID.');
          err.statusCode = 400;
          err.code = 'INVALID_PROPERTY_ID';
          throw err;
        }

        const { rows: propRows } = await client.query(
          `SELECT locality_id FROM properties 
           WHERE id = $1 AND tenant_id = $2 
             AND (citizen_user_id = $3 OR $4 IN ('MUNICIPAL_ADMIN', 'SUPER_ADMIN'))`,
          [query.propertyId, tenantId, citizenUserId, roleName]
        );

        if (propRows.length === 0) {
          const err: any = new Error('FORBIDDEN_PROPERTY_ACCESS: Property not found or not owned by citizen.');
          err.statusCode = 403;
          err.code = 'FORBIDDEN_PROPERTY_ACCESS';
          throw err;
        }

        resolvedLocalityIds.push(propRows[0].locality_id);
      } else if (query.localityId) {
        // 2. If localityId is specified, verify it exists within this tenant
        if (!isValidUuid(query.localityId)) {
          const err: any = new Error('INVALID_LOCALITY_ID: localityId must be a valid UUID.');
          err.statusCode = 400;
          err.code = 'INVALID_LOCALITY_ID';
          throw err;
        }

        const { rows: locRows } = await client.query(
          'SELECT id FROM localities WHERE id = $1 AND tenant_id = $2',
          [query.localityId, tenantId]
        );

        if (locRows.length === 0) {
          const err: any = new Error('LOCALITY_NOT_FOUND: Locality not found in this municipality.');
          err.statusCode = 404;
          err.code = 'LOCALITY_NOT_FOUND';
          throw err;
        }

        resolvedLocalityIds.push(locRows[0].id);
      } else {
        // 3. Fallback: discover localities from all registered properties of this citizen
        const { rows: userProps } = await client.query(
          'SELECT DISTINCT locality_id FROM properties WHERE citizen_user_id = $1 AND tenant_id = $2 AND is_active = TRUE',
          [citizenUserId, tenantId]
        );

        if (userProps.length > 0) {
          resolvedLocalityIds.push(...userProps.map((p) => p.locality_id));
        } else {
          // If citizen has no registered property, default to the municipality's first active locality
          const { rows: defaultLocs } = await client.query(
            'SELECT id FROM localities WHERE tenant_id = $1 ORDER BY locality_name ASC LIMIT 1',
            [tenantId]
          );
          if (defaultLocs.length > 0) {
            resolvedLocalityIds.push(defaultLocs[0].id);
          }
        }
      }

      if (resolvedLocalityIds.length === 0) {
        return [];
      }

      const results: CitizenTimetableResult[] = [];

      for (const locId of resolvedLocalityIds) {
        // Fetch locality and ward details
        const { rows: metaRows } = await client.query(
          `SELECT loc.id, loc.locality_name, w.ward_number, w.ward_name
           FROM localities loc
           JOIN wards w ON loc.ward_id = w.id
           WHERE loc.id = $1 AND loc.tenant_id = $2`,
          [locId, tenantId]
        );

        if (metaRows.length === 0) continue;
        const meta = metaRows[0];

        // Fetch active, currently effective schedules
        const { rows: schedRows } = await client.query(
          `SELECT 
            cs.*,
            loc.locality_name,
            w.ward_number,
            w.ward_name,
            v.registration_number AS vehicle_registration,
            v.vehicle_label,
            u.full_name AS driver_name
          FROM collection_schedules cs
          JOIN localities loc ON cs.locality_id = loc.id
          JOIN wards w ON loc.ward_id = w.id
          LEFT JOIN vehicles v ON cs.vehicle_id = v.id
          LEFT JOIN users u ON cs.driver_user_id = u.id
          WHERE cs.tenant_id = $1
            AND cs.locality_id = $2
            AND cs.is_active = TRUE
            AND cs.effective_from <= CURRENT_DATE
            AND (cs.effective_to IS NULL OR cs.effective_to >= CURRENT_DATE)
          ORDER BY 
            cs.start_time ASC`,
          [tenantId, locId]
        );

        const timetable: Record<DayOfWeek, CollectionScheduleRecord[]> = {
          MONDAY: [],
          TUESDAY: [],
          WEDNESDAY: [],
          THURSDAY: [],
          FRIDAY: [],
          SATURDAY: [],
          SUNDAY: [],
        };

        let activeCount = 0;
        for (const r of schedRows) {
          const rec = mapRowToScheduleRecord(r);
          timetable[rec.dayOfWeek].push(rec);
          activeCount++;
        }

        results.push({
          locality: {
            id: meta.id,
            localityName: meta.locality_name,
            wardNumber: meta.ward_number,
            wardName: meta.ward_name,
          },
          timetable,
          activeCount,
        });
      }

      return results;
    });
  }

  /**
   * Helper to fetch an enriched schedule record with related names.
   */
  private static async fetchEnrichedSchedule(
    client: PoolClient,
    scheduleId: string
  ): Promise<CollectionScheduleRecord | null> {
    const { rows } = await client.query(
      `SELECT 
        cs.*,
        loc.locality_name,
        w.ward_number,
        w.ward_name,
        v.registration_number AS vehicle_registration,
        v.vehicle_label,
        u.full_name AS driver_name
      FROM collection_schedules cs
      JOIN localities loc ON cs.locality_id = loc.id
      JOIN wards w ON loc.ward_id = w.id
      LEFT JOIN vehicles v ON cs.vehicle_id = v.id
      LEFT JOIN users u ON cs.driver_user_id = u.id
      WHERE cs.id = $1`,
      [scheduleId]
    );

    return rows.length > 0 ? mapRowToScheduleRecord(rows[0]) : null;
  }
}
