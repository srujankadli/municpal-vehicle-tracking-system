import { PoolClient } from 'pg';
import { withTenantTransaction } from '../db/pool';
import {
  AssignDriverShiftInput,
  DriverCollectionMetrics,
  DriverDirectoryFilterParams,
  DriverDirectoryItem,
  DriverProfileDetail,
  DriverReceivingAccountSummary,
  DriverRouteGrievanceItem,
  DriverScheduleItem,
  DriverShiftSummary,
  PaginatedDriverDirectoryResult,
} from '../types/driver-workforce.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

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
 * Mask mobile number to preserve privacy while permitting staff identification.
 * E.g., "+919876543212" -> "+91 98*** **212"
 */
export function maskMobile(mobile?: string | null): string {
  if (!mobile) return '—';
  const clean = mobile.replace(/\s+/g, '');
  if (clean.length < 8) return '****';
  const prefix = clean.slice(0, 5);
  const suffix = clean.slice(-3);
  return `${prefix}*** **${suffix}`;
}

/**
 * Mask email address. E.g., "ramesh.demo@example.com" -> "r***h@example.com"
 */
export function maskEmail(email?: string | null): string | null {
  if (!email) return null;
  const atIdx = email.indexOf('@');
  if (atIdx <= 1) return '***' + email.slice(atIdx);
  const user = email.slice(0, atIdx);
  const domain = email.slice(atIdx);
  if (user.length <= 2) return `${user[0]}*${domain}`;
  return `${user[0]}***${user[user.length - 1]}${domain}`;
}

export class DriverWorkforceService {
  /**
   * List drivers in the municipality with current operational assignments and performance metrics.
   * Strictly restricted to authorized municipal supervisory staff.
   */
  public static async listDrivers(
    tenantId: string,
    requesterUserId: string,
    roleName: string,
    params: DriverDirectoryFilterParams
  ): Promise<PaginatedDriverDirectoryResult> {
    if (!isValidUuid(tenantId)) {
      const err: any = new Error('INVALID_TENANT_ID: tenantId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_TENANT_ID';
      throw err;
    }

    if (!SUPERVISOR_ROLES.includes(roleName)) {
      const err: any = new Error(
        'FORBIDDEN_STAFF_DIRECTORY: Only authorized municipal administrators and supervisors can view the driver workforce directory.'
      );
      err.statusCode = 403;
      err.code = 'FORBIDDEN_STAFF_DIRECTORY';
      throw err;
    }

    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const offset = (page - 1) * limit;
    const targetDate = params.serviceDate || new Date().toISOString().slice(0, 10);

    if (params.serviceDate && !isValidDate(params.serviceDate)) {
      const err: any = new Error('INVALID_DATE: serviceDate must be in YYYY-MM-DD format.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    return withTenantTransaction(tenantId, async (client) => {
      // 1. Resolve municipality name
      const { rows: muniRows } = await client.query(
        'SELECT official_name FROM municipalities WHERE tenant_id = $1 LIMIT 1',
        [tenantId]
      );
      const municipalityName = muniRows[0]?.official_name || 'Municipal Council';

      // 2. Build driver query
      const conditions: string[] = [
        'utm.tenant_id = $1',
        "ur.role_name IN ('COLLECTION_STAFF', 'DRIVER')",
      ];
      const values: any[] = [tenantId];
      let paramIdx = 2;

      if (params.isActive !== undefined) {
        conditions.push(`utm.is_active = $${paramIdx++}`);
        values.push(params.isActive);
      }

      if (params.search) {
        conditions.push(`(u.full_name ILIKE $${paramIdx} OR u.mobile_number ILIKE $${paramIdx})`);
        values.push(`%${params.search.trim()}%`);
        paramIdx++;
      }

      if (params.localityId) {
        if (!isValidUuid(params.localityId)) {
          const err: any = new Error('INVALID_LOCALITY: localityId must be a valid UUID.');
          err.statusCode = 400;
          err.code = 'INVALID_LOCALITY';
          throw err;
        }
        conditions.push(`(
          EXISTS (
            SELECT 1 FROM vehicle_shifts vs 
            WHERE vs.tenant_id = $1 AND vs.driver_user_id = u.id AND vs.locality_id = $${paramIdx}
          )
          OR EXISTS (
            SELECT 1 FROM collection_schedules cs
            WHERE cs.tenant_id = $1 AND cs.driver_user_id = u.id AND cs.locality_id = $${paramIdx}
          )
        )`);
        values.push(params.localityId);
        paramIdx++;
      }

      if (params.vehicleId) {
        if (!isValidUuid(params.vehicleId)) {
          const err: any = new Error('INVALID_VEHICLE: vehicleId must be a valid UUID.');
          err.statusCode = 400;
          err.code = 'INVALID_VEHICLE';
          throw err;
        }
        conditions.push(`(
          EXISTS (
            SELECT 1 FROM vehicle_shifts vs 
            WHERE vs.tenant_id = $1 AND vs.driver_user_id = u.id AND vs.vehicle_id = $${paramIdx}
          )
          OR EXISTS (
            SELECT 1 FROM collection_schedules cs
            WHERE cs.tenant_id = $1 AND cs.driver_user_id = u.id AND cs.vehicle_id = $${paramIdx}
          )
        )`);
        values.push(params.vehicleId);
        paramIdx++;
      }

      if (params.shiftStatus) {
        const allowedStatuses = ['ACTIVE', 'PLANNED', 'COMPLETED', 'CANCELLED'];
        if (!allowedStatuses.includes(params.shiftStatus)) {
          const err: any = new Error(`INVALID_STATUS: shiftStatus must be one of: ${allowedStatuses.join(', ')}`);
          err.statusCode = 400;
          err.code = 'INVALID_STATUS';
          throw err;
        }
        conditions.push(`EXISTS (
          SELECT 1 FROM vehicle_shifts vs 
          WHERE vs.tenant_id = $1 AND vs.driver_user_id = u.id AND vs.shift_status = $${paramIdx}
            AND (vs.shift_date = CURRENT_DATE OR vs.shift_status = 'ACTIVE')
        )`);
        values.push(params.shiftStatus);
        paramIdx++;
      }

      const whereClause = conditions.join(' AND ');

      // 1. Tenant-wide summary metrics for top cards (consistent municipal context)
      const { rows: tenantSummaryRows } = await client.query(
        `SELECT 
          COUNT(*)::int AS total_drivers,
          COUNT(*) FILTER (WHERE utm.is_active = TRUE)::int AS active_drivers
        FROM user_tenant_memberships utm
        JOIN user_roles ur ON utm.role_id = ur.id
        WHERE utm.tenant_id = $1 AND ur.role_name IN ('COLLECTION_STAFF', 'DRIVER')`,
        [tenantId]
      );
      const totalDrivers = tenantSummaryRows[0]?.total_drivers || 0;
      const activeDrivers = tenantSummaryRows[0]?.active_drivers || 0;

      // Drivers currently on active shift in this tenant
      const { rows: onShiftRows } = await client.query(
        `SELECT COUNT(DISTINCT vs.driver_user_id)::int AS count 
         FROM vehicle_shifts vs 
         JOIN user_tenant_memberships utm ON vs.driver_user_id = utm.user_id AND vs.tenant_id = utm.tenant_id
         JOIN user_roles ur ON utm.role_id = ur.id
         WHERE vs.tenant_id = $1 
           AND vs.shift_status = 'ACTIVE' 
           AND ur.role_name IN ('COLLECTION_STAFF', 'DRIVER')`,
        [tenantId]
      );
      const driversOnShift = onShiftRows[0]?.count || 0;

      // 2. Filtered count query for pagination
      const filterCountSql = `
        SELECT COUNT(*)::int AS filtered_count
        FROM user_tenant_memberships utm
        JOIN users u ON utm.user_id = u.id
        JOIN user_roles ur ON utm.role_id = ur.id
        WHERE ${whereClause}
      `;
      const { rows: filterCountRows } = await client.query(filterCountSql, values);
      const filteredCount = filterCountRows[0]?.filtered_count || 0;

      // Paginated list query
      const listSql = `
        SELECT 
          u.id AS driver_user_id,
          u.full_name,
          u.mobile_number,
          u.email,
          utm.is_active,
          ur.role_name,
          utm.created_at AS joined_at
        FROM user_tenant_memberships utm
        JOIN users u ON utm.user_id = u.id
        JOIN user_roles ur ON utm.role_id = ur.id
        WHERE ${whereClause}
        ORDER BY u.full_name ASC
        LIMIT $${paramIdx++} OFFSET $${paramIdx++}
      `;
      const { rows: driverRows } = await client.query(listSql, [...values, limit, offset]);

      // Enrich drivers with current shift, today's performance, accounts, and grievances
      const drivers: DriverDirectoryItem[] = [];

      for (const d of driverRows) {
        const item = await DriverWorkforceService.enrichDriverDirectoryItem(
          client,
          tenantId,
          municipalityName,
          d,
          targetDate
        );
        drivers.push(item);
      }

      return {
        drivers,
        pagination: {
          page,
          limit,
          totalCount: filteredCount,
          totalPages: Math.ceil(filteredCount / limit) || 1,
        },
        summary: {
          totalDrivers,
          activeDrivers,
          driversOnShift,
        },
      };
    });
  }

  /**
   * Retrieve full operational profile and history for a specific driver.
   * Authorized for Municipal Supervisors or the Driver themself.
   */
  public static async getDriverDetail(
    tenantId: string,
    requesterUserId: string,
    roleName: string,
    driverUserId: string,
    serviceDateStr?: string
  ): Promise<DriverProfileDetail> {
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

    const isSelf = requesterUserId === driverUserId;
    const isStaff = SUPERVISOR_ROLES.includes(roleName);

    if (!isSelf && !isStaff) {
      const err: any = new Error(
        'FORBIDDEN_PROFILE_ACCESS: You do not have authorization to view this driver profile.'
      );
      err.statusCode = 403;
      err.code = 'FORBIDDEN_PROFILE_ACCESS';
      throw err;
    }

    const targetDate = serviceDateStr || new Date().toISOString().slice(0, 10);
    if (serviceDateStr && !isValidDate(serviceDateStr)) {
      const err: any = new Error('INVALID_DATE: serviceDate must be in YYYY-MM-DD format.');
      err.statusCode = 400;
      err.code = 'INVALID_DATE';
      throw err;
    }

    return withTenantTransaction(tenantId, async (client) => {
      // 1. Verify driver belongs to this tenant and has driver/collection role
      const { rows: driverRows } = await client.query(
        `SELECT 
          u.id AS driver_user_id,
          u.full_name,
          u.mobile_number,
          u.email,
          utm.is_active,
          ur.role_name,
          utm.created_at AS joined_at
         FROM user_tenant_memberships utm
         JOIN users u ON utm.user_id = u.id
         JOIN user_roles ur ON utm.role_id = ur.id
         WHERE utm.tenant_id = $1 AND u.id = $2`,
        [tenantId, driverUserId]
      );

      if (driverRows.length === 0) {
        const err: any = new Error(`DRIVER_NOT_FOUND: Driver ${driverUserId} not found in this municipality.`);
        err.statusCode = 404;
        err.code = 'DRIVER_NOT_FOUND';
        throw err;
      }

      const driverRaw = driverRows[0];

      // 2. Resolve municipality name
      const { rows: muniRows } = await client.query(
        'SELECT official_name FROM municipalities WHERE tenant_id = $1 LIMIT 1',
        [tenantId]
      );
      const municipalityName = muniRows[0]?.official_name || 'Municipal Council';

      // 3. Build base directory item
      const profileItem = await DriverWorkforceService.enrichDriverDirectoryItem(
        client,
        tenantId,
        municipalityName,
        driverRaw,
        targetDate
      );

      // Unmask mobile only if self or MUNICIPAL_ADMIN / SUPER_ADMIN
      const unmaskedMobile = (isSelf || roleName === 'MUNICIPAL_ADMIN' || roleName === 'SUPER_ADMIN')
        ? driverRaw.mobile_number
        : undefined;

      // 4. Fetch recent shifts (last 10)
      const { rows: shiftRows } = await client.query(
        `SELECT 
          vs.id AS shift_id,
          vs.shift_date::text AS shift_date,
          vs.shift_status,
          vs.start_time,
          vs.end_time,
          vs.vehicle_id,
          v.registration_number AS vehicle_registration,
          v.vehicle_label,
          vs.locality_id,
          loc.locality_name,
          w.ward_number,
          w.ward_name,
          lvp.freshness_status AS telemetry_freshness,
          lvp.last_recorded_at AS telemetry_timestamp
         FROM vehicle_shifts vs
         JOIN vehicles v ON vs.vehicle_id = v.id
         JOIN localities loc ON vs.locality_id = loc.id
         JOIN wards w ON loc.ward_id = w.id
         LEFT JOIN latest_vehicle_positions lvp ON vs.vehicle_id = lvp.vehicle_id AND vs.tenant_id = lvp.tenant_id
         WHERE vs.tenant_id = $1 AND vs.driver_user_id = $2
         ORDER BY vs.shift_date DESC, vs.created_at DESC
         LIMIT 10`,
        [tenantId, driverUserId]
      );

      const recentShifts: DriverShiftSummary[] = shiftRows.map((s) => ({
        shiftId: s.shift_id,
        shiftDate: typeof s.shift_date === 'string' ? s.shift_date.slice(0, 10) : s.shift_date,
        shiftStatus: s.shift_status,
        startTime: s.start_time ? new Date(s.start_time).toISOString() : null,
        endTime: s.end_time ? new Date(s.end_time).toISOString() : null,
        vehicleId: s.vehicle_id,
        vehicleRegistration: s.vehicle_registration,
        vehicleLabel: s.vehicle_label,
        localityId: s.locality_id,
        localityName: s.locality_name,
        wardNumber: s.ward_number,
        wardName: s.ward_name,
        telemetryFreshness: s.telemetry_freshness || null,
        telemetryTimestamp: s.telemetry_timestamp ? new Date(s.telemetry_timestamp).toISOString() : null,
      }));

      // 5. Fetch recurring collection schedules assigned to this driver
      const { rows: schedRows } = await client.query(
        `SELECT 
          cs.id AS schedule_id,
          cs.day_of_week,
          cs.frequency,
          cs.waste_category,
          cs.route_name,
          cs.start_time::text AS start_time,
          cs.end_time::text AS end_time,
          cs.vehicle_id,
          v.registration_number AS vehicle_registration,
          v.vehicle_label,
          cs.locality_id,
          loc.locality_name,
          cs.is_active
         FROM collection_schedules cs
         JOIN localities loc ON cs.locality_id = loc.id
         LEFT JOIN vehicles v ON cs.vehicle_id = v.id
         WHERE cs.tenant_id = $1 AND cs.driver_user_id = $2
         ORDER BY cs.day_of_week ASC, cs.start_time ASC`,
        [tenantId, driverUserId]
      );

      const recurringSchedules: DriverScheduleItem[] = schedRows.map((sc) => ({
        scheduleId: sc.schedule_id,
        dayOfWeek: sc.day_of_week,
        frequency: sc.frequency,
        wasteCategory: sc.waste_category,
        routeName: sc.route_name,
        startTime: sc.start_time,
        endTime: sc.end_time,
        vehicleId: sc.vehicle_id,
        vehicleRegistration: sc.vehicle_registration,
        vehicleLabel: sc.vehicle_label,
        localityId: sc.locality_id,
        localityName: sc.locality_name,
        isActive: Boolean(sc.is_active),
      }));

      // 6. Detailed collection stop metrics and recent logs (last 20)
      const { rows: stopLogRows } = await client.query(
        `SELECT 
          csl.id,
          csl.service_date::text AS service_date,
          csl.collection_outcome,
          csl.waste_category,
          csl.exception_reason,
          csl.notes,
          csl.recorded_at,
          csl.supervisor_reviewed_at,
          csl.supervisor_notes,
          csl.supervisor_override_outcome,
          p.property_identifier,
          p.address_line,
          loc.locality_name,
          v.registration_number AS vehicle_registration
         FROM collection_stop_logs csl
         JOIN properties p ON csl.property_id = p.id
         JOIN localities loc ON csl.locality_id = loc.id
         LEFT JOIN vehicles v ON csl.vehicle_id = v.id
         WHERE csl.tenant_id = $1 AND csl.driver_user_id = $2
         ORDER BY csl.recorded_at DESC
         LIMIT 20`,
        [tenantId, driverUserId]
      );

      const recentStopLogs = stopLogRows.map((sl) => ({
        id: sl.id,
        serviceDate: sl.service_date?.slice(0, 10),
        collectionOutcome: sl.collection_outcome,
        wasteCategory: sl.waste_category,
        exceptionReason: sl.exception_reason,
        notes: sl.notes,
        recordedAt: sl.recorded_at ? new Date(sl.recorded_at).toISOString() : null,
        supervisorReviewedAt: sl.supervisor_reviewed_at ? new Date(sl.supervisor_reviewed_at).toISOString() : null,
        supervisorNotes: sl.supervisor_notes,
        supervisorOverrideOutcome: sl.supervisor_override_outcome,
        propertyIdentifier: sl.property_identifier,
        addressLine: sl.address_line,
        localityName: sl.locality_name,
        vehicleRegistration: sl.vehicle_registration,
      }));

      // Total lifetime stop outcomes
      const { rows: outcomeCountRows } = await client.query(
        `SELECT 
          COUNT(*)::int AS total_recorded,
          COUNT(*) FILTER (WHERE collection_outcome = 'COLLECTED')::int AS collected_count,
          COUNT(*) FILTER (WHERE collection_outcome = 'PARTIALLY_COLLECTED')::int AS partially_collected_count,
          COUNT(*) FILTER (WHERE collection_outcome = 'INACCESSIBLE')::int AS inaccessible_count,
          COUNT(*) FILTER (WHERE collection_outcome = 'NOT_COLLECTED')::int AS not_collected_count,
          COUNT(*) FILTER (WHERE collection_outcome = 'SKIPPED')::int AS skipped_count
         FROM collection_stop_logs
         WHERE tenant_id = $1 AND driver_user_id = $2`,
        [tenantId, driverUserId]
      );

      const oc = outcomeCountRows[0] || {};
      const totalRec = oc.total_recorded || 0;
      const coll = oc.collected_count || 0;
      const partColl = oc.partially_collected_count || 0;
      const inacc = oc.inaccessible_count || 0;
      const notColl = oc.not_collected_count || 0;
      const skip = oc.skipped_count || 0;
      const exceptions = inacc + notColl + skip + partColl;

      const collectionSummary: DriverCollectionMetrics = {
        assignedStopsCount: profileItem.todayPerformance.assignedStopsCount,
        recordedStopsCount: totalRec,
        collectedCount: coll,
        partiallyCollectedCount: partColl,
        inaccessibleCount: inacc,
        notCollectedCount: notColl,
        skippedCount: skip,
        exceptionsCount: exceptions,
        completionRatePercentage: totalRec > 0 ? Math.round((coll / totalRec) * 1000) / 10 : null,
      };

      // 7. Route grievances: Fetch open complaints in driver's active or recent localities
      const driverLocalityIds = new Set<string>();
      if (profileItem.currentShift?.localityId) {
        driverLocalityIds.add(profileItem.currentShift.localityId);
      }
      for (const s of recentShifts) {
        if (s.localityId) driverLocalityIds.add(s.localityId);
      }

      let routeGrievances: DriverRouteGrievanceItem[] = [];
      if (driverLocalityIds.size > 0) {
        const { rows: compRows } = await client.query(
          `SELECT 
            c.id AS complaint_id,
            c.ticket_number,
            c.category,
            c.priority,
            c.status,
            loc.locality_name,
            c.created_at,
            c.sla_deadline_timestamp AS sla_deadline
           FROM complaints c
           JOIN localities loc ON c.locality_id = loc.id
           WHERE c.tenant_id = $1 
             AND c.locality_id = ANY($2::uuid[])
             AND c.status NOT IN ('RESOLVED', 'REJECTED')
           ORDER BY c.created_at DESC
           LIMIT 10`,
          [tenantId, Array.from(driverLocalityIds)]
        );

        routeGrievances = compRows.map((c) => ({
          complaintId: c.complaint_id,
          ticketNumber: c.ticket_number,
          category: c.category,
          priority: c.priority,
          status: c.status,
          localityName: c.locality_name,
          createdAt: c.created_at ? new Date(c.created_at).toISOString() : '',
          slaDeadline: c.sla_deadline ? new Date(c.sla_deadline).toISOString() : '',
        }));
      }

      // 8. Receiving accounts
      const { rows: acctRows } = await client.query(
        `SELECT 
          id, account_type, account_identifier_masked, account_holder_name,
          verification_status, verified_at, is_active
         FROM driver_receiving_accounts
         WHERE tenant_id = $1 AND driver_user_id = $2
         ORDER BY created_at DESC`,
        [tenantId, driverUserId]
      );

      const receivingAccounts: DriverReceivingAccountSummary[] = acctRows.map((a) => ({
        id: a.id,
        accountType: a.account_type,
        accountIdentifierMasked: a.account_identifier_masked,
        accountHolderName: a.account_holder_name,
        verificationStatus: a.verification_status,
        verifiedAt: a.verified_at ? new Date(a.verified_at).toISOString() : null,
        isActive: Boolean(a.is_active),
      }));

      return {
        profile: profileItem,
        unmaskedMobile,
        currentShift: profileItem.currentShift,
        recentShifts,
        recurringSchedules,
        collectionSummary,
        recentStopLogs,
        routeGrievances,
        receivingAccounts,
        dataGapsNotice: {
          missingFields: [
            'COMMERCIAL_DRIVING_LICENCE_NUMBER',
            'LICENCE_EXPIRY_DATE',
            'BIOMETRIC_ATTENDANCE_PUNCH_LOGS',
            'MEDICAL_FITNESS_CERTIFICATION_DATE',
            'VEHICLE_MAINTENANCE_VIOLATION_HISTORY',
          ],
          rationale:
            'These fields are intentionally not populated because the platform database schema represents operational assignments, vehicle bookings, and stop logs rather than physical HR/transport authority credential repositories. No mock or synthetic licence credentials are fabricated in production/staging.',
        },
      };
    });
  }

  /**
   * Helper: Enrich a raw user row into a DriverDirectoryItem.
   */
  private static async enrichDriverDirectoryItem(
    client: PoolClient,
    tenantId: string,
    municipalityName: string,
    driverRaw: any,
    targetDate: string
  ): Promise<DriverDirectoryItem> {
    const driverUserId = driverRaw.driver_user_id;

    // Current shift: Active first, then planned/active for target date
    const { rows: curShiftRows } = await client.query(
      `SELECT 
        vs.id AS shift_id,
        vs.shift_date::text AS shift_date,
        vs.shift_status,
        vs.start_time,
        vs.end_time,
        vs.vehicle_id,
        v.registration_number AS vehicle_registration,
        v.vehicle_label,
        vs.locality_id,
        loc.locality_name,
        w.ward_number,
        w.ward_name,
        lvp.freshness_status AS telemetry_freshness,
        lvp.last_recorded_at AS telemetry_timestamp
       FROM vehicle_shifts vs
       JOIN vehicles v ON vs.vehicle_id = v.id
       JOIN localities loc ON vs.locality_id = loc.id
       JOIN wards w ON loc.ward_id = w.id
       LEFT JOIN latest_vehicle_positions lvp ON vs.vehicle_id = lvp.vehicle_id AND vs.tenant_id = lvp.tenant_id
       WHERE vs.tenant_id = $1 AND vs.driver_user_id = $2
         AND (vs.shift_status = 'ACTIVE' OR vs.shift_date = $3::date)
       ORDER BY 
         CASE WHEN vs.shift_status = 'ACTIVE' THEN 1 
              WHEN vs.shift_status = 'PLANNED' THEN 2 
              ELSE 3 END,
         vs.start_time DESC NULLS LAST,
         vs.created_at DESC
       LIMIT 1`,
      [tenantId, driverUserId, targetDate]
    );

    let currentShift: DriverShiftSummary | null = null;
    if (curShiftRows.length > 0) {
      const s = curShiftRows[0];
      currentShift = {
        shiftId: s.shift_id,
        shiftDate: typeof s.shift_date === 'string' ? s.shift_date.slice(0, 10) : s.shift_date,
        shiftStatus: s.shift_status,
        startTime: s.start_time ? new Date(s.start_time).toISOString() : null,
        endTime: s.end_time ? new Date(s.end_time).toISOString() : null,
        vehicleId: s.vehicle_id,
        vehicleRegistration: s.vehicle_registration,
        vehicleLabel: s.vehicle_label,
        localityId: s.locality_id,
        localityName: s.locality_name,
        wardNumber: s.ward_number,
        wardName: s.ward_name,
        telemetryFreshness: s.telemetry_freshness || null,
        telemetryTimestamp: s.telemetry_timestamp ? new Date(s.telemetry_timestamp).toISOString() : null,
      };
    }

    // Stop performance for target date
    const { rows: stopStatsRows } = await client.query(
      `SELECT 
        COUNT(*)::int AS recorded_count,
        COUNT(*) FILTER (WHERE collection_outcome = 'COLLECTED')::int AS collected_count,
        COUNT(*) FILTER (WHERE collection_outcome = 'PARTIALLY_COLLECTED')::int AS partially_collected_count,
        COUNT(*) FILTER (WHERE collection_outcome = 'INACCESSIBLE')::int AS inaccessible_count,
        COUNT(*) FILTER (WHERE collection_outcome = 'NOT_COLLECTED')::int AS not_collected_count,
        COUNT(*) FILTER (WHERE collection_outcome = 'SKIPPED')::int AS skipped_count
       FROM collection_stop_logs
       WHERE tenant_id = $1 AND driver_user_id = $2 AND service_date = $3`,
      [tenantId, driverUserId, targetDate]
    );

    const st = stopStatsRows[0] || {};
    const recorded = st.recorded_count || 0;
    const collected = st.collected_count || 0;
    const partiallyCollected = st.partially_collected_count || 0;
    const inaccessible = st.inaccessible_count || 0;
    const notCollected = st.not_collected_count || 0;
    const skipped = st.skipped_count || 0;
    const exceptions = inaccessible + notCollected + skipped + partiallyCollected;

    // Assigned stops discovery: Count properties in localities assigned to this driver
    let assignedStopsCount = 0;
    const { rows: assignedPropRows } = await client.query(
      `SELECT COUNT(DISTINCT p.id)::int AS count
       FROM properties p
       WHERE p.tenant_id = $1 AND p.is_active = TRUE
         AND (
           EXISTS (
             SELECT 1 FROM vehicle_shifts vs 
             WHERE vs.tenant_id = $1 AND vs.driver_user_id = $2 AND vs.locality_id = p.locality_id
               AND (vs.shift_date = $3 OR vs.shift_status = 'ACTIVE')
           )
           OR
           EXISTS (
             SELECT 1 FROM collection_schedules cs
             WHERE cs.tenant_id = $1 AND cs.driver_user_id = $2 AND cs.locality_id = p.locality_id
               AND cs.is_active = TRUE
           )
           OR
           EXISTS (
             SELECT 1 FROM bills b
             WHERE b.tenant_id = $1 AND b.assigned_driver_user_id = $2 AND b.property_id = p.id
           )
         )`,
      [tenantId, driverUserId, targetDate]
    );
    assignedStopsCount = assignedPropRows[0]?.count || 0;

    // Factual completion rate: If 0 stops assigned & recorded, completion rate is null
    const completionRatePercentage = (assignedStopsCount > 0 && recorded > 0)
      ? Math.round((collected / assignedStopsCount) * 1000) / 10
      : (recorded > 0 ? Math.round((collected / recorded) * 1000) / 10 : null);

    // Accounts count & verification status
    const { rows: acctInfo } = await client.query(
      `SELECT 
        COUNT(*)::int AS total_accounts,
        BOOL_OR(verification_status = 'VERIFIED') AS has_verified
       FROM driver_receiving_accounts
       WHERE tenant_id = $1 AND driver_user_id = $2 AND is_active = TRUE`,
      [tenantId, driverUserId]
    );
    const activeAccountsCount = acctInfo[0]?.total_accounts || 0;
    const hasVerifiedAccount = Boolean(acctInfo[0]?.has_verified);

    // Open complaints count in driver's assigned locality
    let openComplaintsInLocalityCount = 0;
    if (currentShift?.localityId) {
      const { rows: compRows } = await client.query(
        `SELECT COUNT(*)::int AS count 
         FROM complaints 
         WHERE tenant_id = $1 AND locality_id = $2 AND status NOT IN ('RESOLVED', 'REJECTED')`,
        [tenantId, currentShift.localityId]
      );
      openComplaintsInLocalityCount = compRows[0]?.count || 0;
    }

    return {
      driverUserId,
      fullName: driverRaw.full_name,
      mobileMasked: maskMobile(driverRaw.mobile_number),
      emailMasked: maskEmail(driverRaw.email),
      isActive: Boolean(driverRaw.is_active),
      roleName: driverRaw.role_name,
      tenantId,
      municipalityName,
      joinedAt: driverRaw.joined_at ? new Date(driverRaw.joined_at).toISOString() : '',
      currentShift,
      todayPerformance: {
        assignedStopsCount,
        recordedStopsCount: recorded,
        collectedCount: collected,
        partiallyCollectedCount: partiallyCollected,
        inaccessibleCount: inaccessible,
        notCollectedCount: notCollected,
        skippedCount: skipped,
        exceptionsCount: exceptions,
        completionRatePercentage,
      },
      activeAccountsCount,
      hasVerifiedAccount,
      openComplaintsInLocalityCount,
    };
  }

  /**
   * Secure assignment / reassignment of driver to a vehicle and locality shift.
   * Server-authorized, tenant-scoped, resource validated, and auditable.
   */
  public static async assignDriverShift(
    tenantId: string,
    supervisorUserId: string,
    roleName: string,
    input: AssignDriverShiftInput
  ): Promise<DriverShiftSummary> {
    if (!isValidUuid(tenantId)) {
      const err: any = new Error('INVALID_TENANT_ID: tenantId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_TENANT_ID';
      throw err;
    }

    if (!SUPERVISOR_ROLES.includes(roleName)) {
      const err: any = new Error(
        'FORBIDDEN_SHIFT_ASSIGNMENT: Only municipal supervisors and administrators can assign driver shifts.'
      );
      err.statusCode = 403;
      err.code = 'FORBIDDEN_SHIFT_ASSIGNMENT';
      throw err;
    }

    if (!isValidUuid(input.driverUserId)) {
      const err: any = new Error('INVALID_DRIVER_ID: driverUserId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_DRIVER_ID';
      throw err;
    }

    if (!isValidUuid(input.vehicleId)) {
      const err: any = new Error('INVALID_VEHICLE_ID: vehicleId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_VEHICLE_ID';
      throw err;
    }

    if (!isValidUuid(input.localityId)) {
      const err: any = new Error('INVALID_LOCALITY_ID: localityId must be a valid UUID.');
      err.statusCode = 400;
      err.code = 'INVALID_LOCALITY_ID';
      throw err;
    }

    if (!isValidDate(input.shiftDate)) {
      const err: any = new Error('INVALID_SHIFT_DATE: shiftDate must be in YYYY-MM-DD format.');
      err.statusCode = 400;
      err.code = 'INVALID_SHIFT_DATE';
      throw err;
    }

    const validStatuses = ['PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'];
    const shiftStatus = input.shiftStatus || 'PLANNED';
    if (!validStatuses.includes(shiftStatus)) {
      const err: any = new Error(`INVALID_SHIFT_STATUS: Must be one of: ${validStatuses.join(', ')}`);
      err.statusCode = 400;
      err.code = 'INVALID_SHIFT_STATUS';
      throw err;
    }

    return withTenantTransaction(tenantId, async (client) => {
      // 1. Validate driver exists in this tenant
      const { rows: driverCheck } = await client.query(
        `SELECT u.id, u.full_name 
         FROM user_tenant_memberships utm
         JOIN users u ON utm.user_id = u.id
         WHERE utm.tenant_id = $1 AND u.id = $2 AND utm.is_active = TRUE`,
        [tenantId, input.driverUserId]
      );

      if (driverCheck.length === 0) {
        const err: any = new Error(
          'DRIVER_MEMBERSHIP_REQUIRED: Driver must be an active registered member of this municipality.'
        );
        err.statusCode = 400;
        err.code = 'DRIVER_MEMBERSHIP_REQUIRED';
        throw err;
      }

      // 2. Validate vehicle exists in this tenant and is active
      const { rows: vehicleCheck } = await client.query(
        `SELECT id, registration_number, vehicle_label, operational_status, is_active 
         FROM vehicles 
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, input.vehicleId]
      );

      if (vehicleCheck.length === 0) {
        const err: any = new Error(
          `VEHICLE_NOT_FOUND: Vehicle ${input.vehicleId} does not exist in this municipality.`
        );
        err.statusCode = 404;
        err.code = 'VEHICLE_NOT_FOUND';
        throw err;
      }

      const vehicle = vehicleCheck[0];
      if (!vehicle.is_active || vehicle.operational_status === 'DECOMMISSIONED') {
        const err: any = new Error(
          `VEHICLE_INACTIVE: Vehicle ${vehicle.registration_number} is inactive or decommissioned.`
        );
        err.statusCode = 400;
        err.code = 'VEHICLE_INACTIVE';
        throw err;
      }

      // 3. Validate locality exists in this tenant
      const { rows: locCheck } = await client.query(
        `SELECT loc.id, loc.locality_name, w.ward_number, w.ward_name
         FROM localities loc
         JOIN wards w ON loc.ward_id = w.id
         WHERE loc.tenant_id = $1 AND loc.id = $2`,
        [tenantId, input.localityId]
      );

      if (locCheck.length === 0) {
        const err: any = new Error(
          `LOCALITY_NOT_FOUND: Locality ${input.localityId} does not exist in this municipality.`
        );
        err.statusCode = 404;
        err.code = 'LOCALITY_NOT_FOUND';
        throw err;
      }

      const locality = locCheck[0];

      // 4. Create or update shift assignment
      const startTime = input.startTime ? new Date(input.startTime) : (shiftStatus === 'ACTIVE' ? new Date() : null);
      const endTime = input.endTime ? new Date(input.endTime) : null;

      const { rows: shiftRows } = await client.query(
        `INSERT INTO vehicle_shifts (
          tenant_id, vehicle_id, driver_user_id, locality_id, shift_date, shift_status, start_time, end_time, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
        RETURNING id`,
        [
          tenantId,
          input.vehicleId,
          input.driverUserId,
          input.localityId,
          input.shiftDate,
          shiftStatus,
          startTime,
          endTime,
        ]
      );

      const shiftId = shiftRows[0].id;

      return {
        shiftId,
        shiftDate: input.shiftDate,
        shiftStatus,
        startTime: startTime ? startTime.toISOString() : null,
        endTime: endTime ? endTime.toISOString() : null,
        vehicleId: input.vehicleId,
        vehicleRegistration: vehicle.registration_number,
        vehicleLabel: vehicle.vehicle_label,
        localityId: input.localityId,
        localityName: locality.locality_name,
        wardNumber: locality.ward_number,
        wardName: locality.ward_name,
      };
    });
  }
}
