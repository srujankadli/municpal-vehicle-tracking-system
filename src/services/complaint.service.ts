import { PoolClient } from 'pg';
import { runtimePool } from '../db/pool';
import {
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
  ComplaintRecord,
  CreateComplaintInput,
  UpdateComplaintStatusInput,
  ComplaintFilterParams,
  PaginatedComplaintsResult,
} from '../types/complaint.types';

const VALID_CATEGORIES: Set<ComplaintCategory> = new Set([
  'MISSED_PICKUP',
  'OVERFLOWING_BIN',
  'ILLEGAL_DUMPING',
  'DAMAGED_BIN',
  'SPILLAGE',
]);

const VALID_PRIORITIES: Set<ComplaintPriority> = new Set([
  'LOW',
  'MEDIUM',
  'HIGH',
  'URGENT',
]);

const VALID_STATUSES: Set<ComplaintStatus> = new Set([
  'SUBMITTED',
  'IN_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'REJECTED',
]);

/**
 * Permitted status lifecycle transitions.
 * Terminal states (RESOLVED, REJECTED) cannot transition to any other status.
 */
const VALID_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
  SUBMITTED: ['IN_REVIEW', 'ASSIGNED', 'REJECTED'],
  IN_REVIEW: ['ASSIGNED', 'IN_PROGRESS', 'REJECTED'],
  ASSIGNED: ['IN_PROGRESS', 'ASSIGNED', 'REJECTED'],
  IN_PROGRESS: ['ASSIGNED', 'RESOLVED', 'REJECTED'],
  RESOLVED: [], // Terminal: resolved complaints cannot be altered or reopened
  REJECTED: [], // Terminal: rejected complaints cannot be altered or reopened
};

const AUTHORIZED_STAFF_ROLES = new Set([
  'MUNICIPAL_ADMIN',
  'FIELD_SUPERVISOR',
  'SUPERVISOR',
  'SUPER_ADMIN',
]);

// Postgres-compatible 8-4-4-4-12 hex UUID pattern
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(id: string): boolean {
  return typeof id === 'string' && UUID_REGEX.test(id);
}

/**
 * Execute a query with tenant and user context inside a dedicated transaction.
 * Strictly sets transaction-local context (`set_config(..., true)`)
 * ensuring RLS compliance and connection pool isolation.
 */
async function withComplaintContext<T>(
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

function mapRowToComplaintRecord(row: any): ComplaintRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    ticketNumber: row.ticket_number,
    citizenUserId: row.citizen_user_id,
    citizenName: row.citizen_name || undefined,
    citizenMobile: row.citizen_mobile || undefined,
    localityId: row.locality_id,
    localityName: row.locality_name || undefined,
    propertyId: row.property_id || null,
    propertyIdentifier: row.property_identifier || null,
    category: row.category as ComplaintCategory,
    priority: row.priority as ComplaintPriority,
    status: row.status as ComplaintStatus,
    description: row.description,
    assignedSupervisorId: row.assigned_supervisor_user_id || null,
    assignedSupervisorName: row.assigned_supervisor_name || null,
    resolutionNotes: row.resolution_notes || null,
    slaDeadlineTimestamp: new Date(row.sla_deadline_timestamp).toISOString(),
    resolutionTimestamp: row.resolution_timestamp ? new Date(row.resolution_timestamp).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export class ComplaintService {
  /**
   * Submit a new complaint on behalf of the authenticated citizen.
   */
  public static async submitComplaint(
    tenantId: string,
    citizenUserId: string,
    input: CreateComplaintInput
  ): Promise<ComplaintRecord> {
    // 1. Validate category
    if (!input.category || !VALID_CATEGORIES.has(input.category)) {
      throw new Error(
        `INVALID_CATEGORY: Invalid complaint category. Must be one of: ${Array.from(VALID_CATEGORIES).join(', ')}.`
      );
    }

    // 2. Validate priority (defaults to MEDIUM)
    const priority = input.priority || 'MEDIUM';
    if (!VALID_PRIORITIES.has(priority)) {
      throw new Error(
        `INVALID_PRIORITY: Invalid complaint priority. Must be one of: ${Array.from(VALID_PRIORITIES).join(', ')}.`
      );
    }

    // 3. Validate description
    const description = (input.description || '').trim();
    if (description.length < 5 || description.length > 2000) {
      throw new Error('INVALID_DESCRIPTION: Complaint description must be between 5 and 2000 characters.');
    }

    // 4. Validate localityId format
    if (!isValidUuid(input.localityId)) {
      throw new Error('INVALID_LOCALITY_ID: localityId must be a valid UUID.');
    }

    // 5. Validate propertyId format if provided
    if (input.propertyId && !isValidUuid(input.propertyId)) {
      throw new Error('INVALID_PROPERTY_ID: propertyId must be a valid UUID.');
    }

    return withComplaintContext(tenantId, citizenUserId, 'CITIZEN', async (client) => {
      // Verify locality exists and belongs to tenant
      const { rows: locRows } = await client.query(
        'SELECT id, locality_name FROM localities WHERE id = $1 AND tenant_id = $2',
        [input.localityId, tenantId]
      );
      if (locRows.length === 0) {
        throw new Error('LOCALITY_NOT_FOUND: The specified locality does not exist in this municipality.');
      }
      const localityName = locRows[0].locality_name;

      // Verify property if supplied
      let propertyIdentifier: string | null = null;
      if (input.propertyId) {
        const { rows: propRows } = await client.query(
          'SELECT id, locality_id, citizen_user_id, property_identifier FROM properties WHERE id = $1 AND tenant_id = $2',
          [input.propertyId, tenantId]
        );
        if (propRows.length === 0) {
          throw new Error('PROPERTY_NOT_FOUND: The specified property does not exist in this municipality.');
        }
        const prop = propRows[0];
        if (prop.locality_id !== input.localityId) {
          throw new Error('PROPERTY_LOCALITY_MISMATCH: The specified property does not belong to the selected locality.');
        }
        if (prop.citizen_user_id && prop.citizen_user_id !== citizenUserId) {
          throw new Error('AUTH_PROPERTY_ACCESS_FORBIDDEN: You cannot link complaints to a property assigned to another citizen.');
        }
        propertyIdentifier = prop.property_identifier;
      }

      // Insert complaint (ticket_number and provisional SLA calculated by DB trigger)
      const { rows: inserted } = await client.query(`
        INSERT INTO complaints (
          tenant_id,
          citizen_user_id,
          locality_id,
          property_id,
          category,
          priority,
          status,
          description
        ) VALUES ($1, $2, $3, $4, $5, $6, 'SUBMITTED', $7)
        RETURNING *
      `, [
        tenantId,
        citizenUserId,
        input.localityId,
        input.propertyId || null,
        input.category,
        priority,
        description,
      ]);

      const record = inserted[0];
      record.locality_name = localityName;
      record.property_identifier = propertyIdentifier;

      return mapRowToComplaintRecord(record);
    });
  }

  /**
   * List complaints for the authenticated citizen with pagination and optional filters.
   */
  public static async listCitizenComplaints(
    tenantId: string,
    citizenUserId: string,
    params: ComplaintFilterParams = {}
  ): Promise<PaginatedComplaintsResult> {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(params.limit) || 20));
    const offset = (page - 1) * limit;

    if (params.status && !VALID_STATUSES.has(params.status)) {
      throw new Error(`INVALID_STATUS_FILTER: Status must be one of: ${Array.from(VALID_STATUSES).join(', ')}.`);
    }
    if (params.category && !VALID_CATEGORIES.has(params.category)) {
      throw new Error(`INVALID_CATEGORY_FILTER: Category must be one of: ${Array.from(VALID_CATEGORIES).join(', ')}.`);
    }

    return withComplaintContext(tenantId, citizenUserId, 'CITIZEN', async (client) => {
      const whereClauses: string[] = ['c.tenant_id = $1', 'c.citizen_user_id = $2'];
      const values: any[] = [tenantId, citizenUserId];

      if (params.status) {
        values.push(params.status);
        whereClauses.push(`c.status = $${values.length}`);
      }

      if (params.category) {
        values.push(params.category);
        whereClauses.push(`c.category = $${values.length}`);
      }

      const whereSql = whereClauses.join(' AND ');

      // Total count query
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS total FROM complaints c WHERE ${whereSql}`,
        values
      );
      const total = countRows[0].total;

      // Query paginated items
      values.push(limit, offset);
      const { rows: complaintRows } = await client.query(`
        SELECT c.*,
               l.locality_name,
               p.property_identifier,
               u_sup.full_name AS assigned_supervisor_name
        FROM complaints c
        JOIN localities l ON c.locality_id = l.id
        LEFT JOIN properties p ON c.property_id = p.id
        LEFT JOIN users u_sup ON c.assigned_supervisor_user_id = u_sup.id
        WHERE ${whereSql}
        ORDER BY c.created_at DESC
        LIMIT $${values.length - 1} OFFSET $${values.length}
      `, values);

      const complaints = complaintRows.map(mapRowToComplaintRecord);

      return {
        complaints,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      };
    });
  }

  /**
   * Retrieve a single complaint by ID with authorization check.
   * Citizens may only view complaints they own; staff can view any complaint in their tenant.
   */
  public static async getComplaintById(
    tenantId: string,
    callerUserId: string,
    callerRole: string,
    complaintId: string
  ): Promise<ComplaintRecord> {
    if (!isValidUuid(complaintId)) {
      throw new Error('INVALID_COMPLAINT_ID: complaintId must be a valid UUID.');
    }

    return withComplaintContext(tenantId, callerUserId, callerRole, async (client) => {
      const { rows } = await client.query(`
        SELECT c.*,
               l.locality_name,
               p.property_identifier,
               u_cit.full_name AS citizen_name,
               u_cit.mobile_number AS citizen_mobile,
               u_sup.full_name AS assigned_supervisor_name
        FROM complaints c
        JOIN localities l ON c.locality_id = l.id
        LEFT JOIN properties p ON c.property_id = p.id
        JOIN users u_cit ON c.citizen_user_id = u_cit.id
        LEFT JOIN users u_sup ON c.assigned_supervisor_user_id = u_sup.id
        WHERE c.id = $1 AND c.tenant_id = $2
      `, [complaintId, tenantId]);

      if (rows.length === 0) {
        throw new Error('RESOURCE_NOT_FOUND: Complaint not found in this municipality.');
      }

      const complaint = rows[0];

      // Privacy boundary check: Citizens cannot read other citizens' complaints
      if (callerRole === 'CITIZEN' && complaint.citizen_user_id !== callerUserId) {
        throw new Error('AUTH_FORBIDDEN_OBJECT_ACCESS: You do not have permission to view this complaint.');
      }

      return mapRowToComplaintRecord(complaint);
    });
  }

  /**
   * List complaints for authorized municipal staff with filtering and pagination.
   */
  public static async listStaffComplaints(
    tenantId: string,
    callerUserId: string,
    callerRole: string,
    params: ComplaintFilterParams = {}
  ): Promise<PaginatedComplaintsResult> {
    if (!AUTHORIZED_STAFF_ROLES.has(callerRole)) {
      throw new Error('FORBIDDEN_STAFF_ONLY: Only authorized municipal staff can access complaint triage.');
    }

    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const offset = (page - 1) * limit;

    if (params.status && !VALID_STATUSES.has(params.status)) {
      throw new Error(`INVALID_STATUS_FILTER: Status must be one of: ${Array.from(VALID_STATUSES).join(', ')}.`);
    }
    if (params.category && !VALID_CATEGORIES.has(params.category)) {
      throw new Error(`INVALID_CATEGORY_FILTER: Category must be one of: ${Array.from(VALID_CATEGORIES).join(', ')}.`);
    }
    if (params.localityId && !isValidUuid(params.localityId)) {
      throw new Error('INVALID_LOCALITY_FILTER: localityId must be a valid UUID.');
    }
    if (params.assignedSupervisorId && !isValidUuid(params.assignedSupervisorId)) {
      throw new Error('INVALID_SUPERVISOR_FILTER: assignedSupervisorId must be a valid UUID.');
    }

    return withComplaintContext(tenantId, callerUserId, callerRole, async (client) => {
      const whereClauses: string[] = ['c.tenant_id = $1'];
      const values: any[] = [tenantId];

      if (params.status) {
        values.push(params.status);
        whereClauses.push(`c.status = $${values.length}`);
      }

      if (params.category) {
        values.push(params.category);
        whereClauses.push(`c.category = $${values.length}`);
      }

      if (params.localityId) {
        values.push(params.localityId);
        whereClauses.push(`c.locality_id = $${values.length}`);
      }

      if (params.assignedSupervisorId) {
        values.push(params.assignedSupervisorId);
        whereClauses.push(`c.assigned_supervisor_user_id = $${values.length}`);
      }

      const whereSql = whereClauses.join(' AND ');

      // Total count query
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS total FROM complaints c WHERE ${whereSql}`,
        values
      );
      const total = countRows[0].total;

      // Query paginated items
      values.push(limit, offset);
      const { rows: complaintRows } = await client.query(`
        SELECT c.*,
               l.locality_name,
               p.property_identifier,
               u_cit.full_name AS citizen_name,
               u_cit.mobile_number AS citizen_mobile,
               u_sup.full_name AS assigned_supervisor_name
        FROM complaints c
        JOIN localities l ON c.locality_id = l.id
        LEFT JOIN properties p ON c.property_id = p.id
        JOIN users u_cit ON c.citizen_user_id = u_cit.id
        LEFT JOIN users u_sup ON c.assigned_supervisor_user_id = u_sup.id
        WHERE ${whereSql}
        ORDER BY 
          CASE c.priority 
            WHEN 'URGENT' THEN 1 
            WHEN 'HIGH' THEN 2 
            WHEN 'MEDIUM' THEN 3 
            WHEN 'LOW' THEN 4 
          END ASC,
          c.created_at ASC
        LIMIT $${values.length - 1} OFFSET $${values.length}
      `, values);

      const complaints = complaintRows.map(mapRowToComplaintRecord);

      return {
        complaints,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      };
    });
  }

  /**
   * Assign or reassign a complaint to an authorized field supervisor within the tenant.
   */
  public static async assignSupervisor(
    tenantId: string,
    callerUserId: string,
    callerRole: string,
    complaintId: string,
    supervisorId: string
  ): Promise<ComplaintRecord> {
    if (!AUTHORIZED_STAFF_ROLES.has(callerRole)) {
      throw new Error('FORBIDDEN_STAFF_ONLY: Only authorized municipal staff can assign complaints.');
    }

    if (!isValidUuid(complaintId)) {
      throw new Error('INVALID_COMPLAINT_ID: complaintId must be a valid UUID.');
    }
    if (!isValidUuid(supervisorId)) {
      throw new Error('INVALID_SUPERVISOR_ID: supervisorId must be a valid UUID.');
    }

    return withComplaintContext(tenantId, callerUserId, callerRole, async (client) => {
      // 1. Verify complaint exists in this tenant
      const { rows: complaintRows } = await client.query(
        'SELECT id, status, locality_id FROM complaints WHERE id = $1 AND tenant_id = $2',
        [complaintId, tenantId]
      );
      if (complaintRows.length === 0) {
        throw new Error('RESOURCE_NOT_FOUND: Complaint not found in this municipality.');
      }
      const currentComplaint = complaintRows[0];

      // Terminal states cannot be reassigned
      if (currentComplaint.status === 'RESOLVED' || currentComplaint.status === 'REJECTED') {
        throw new Error(
          `TERMINAL_STATUS_CONFLICT: Cannot assign supervisor to a complaint with terminal status '${currentComplaint.status}'.`
        );
      }

      // 2. Verify supervisor user: must be active user, active member in tenant, with supervisor/admin role
      const { rows: supervisorRows } = await client.query(`
        SELECT u.id, u.full_name, r.role_name
        FROM users u
        JOIN user_tenant_memberships m ON u.id = m.user_id
        JOIN user_roles r ON m.role_id = r.id
        WHERE u.id = $1 AND m.tenant_id = $2 AND m.is_active = TRUE AND u.is_active = TRUE
      `, [supervisorId, tenantId]);

      if (supervisorRows.length === 0) {
        throw new Error(
          'SUPERVISOR_NOT_FOUND: Designated supervisor does not exist or has no active membership in this municipality.'
        );
      }

      const supervisor = supervisorRows[0];
      const eligibleSupervisorRoles = ['FIELD_SUPERVISOR', 'SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
      if (!eligibleSupervisorRoles.includes(supervisor.role_name)) {
        throw new Error(
          `INVALID_SUPERVISOR_ROLE: User role '${supervisor.role_name}' is not eligible for complaint supervisor assignment.`
        );
      }

      // If status was SUBMITTED or IN_REVIEW, advance to ASSIGNED automatically
      const nextStatus = (currentComplaint.status === 'SUBMITTED' || currentComplaint.status === 'IN_REVIEW')
        ? 'ASSIGNED'
        : currentComplaint.status;

      const { rows: updatedRows } = await client.query(`
        UPDATE complaints
        SET assigned_supervisor_user_id = $1,
            status = $2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $3 AND tenant_id = $4
        RETURNING *
      `, [supervisorId, nextStatus, complaintId, tenantId]);

      const updated = updatedRows[0];
      updated.assigned_supervisor_name = supervisor.full_name;

      // Populate locality name
      const { rows: locRows } = await client.query(
        'SELECT locality_name FROM localities WHERE id = $1',
        [updated.locality_id]
      );
      if (locRows.length > 0) {
        updated.locality_name = locRows[0].locality_name;
      }

      return mapRowToComplaintRecord(updated);
    });
  }

  /**
   * Update complaint status and resolution notes with explicit lifecycle validation.
   */
  public static async updateComplaintStatus(
    tenantId: string,
    callerUserId: string,
    callerRole: string,
    complaintId: string,
    input: UpdateComplaintStatusInput
  ): Promise<ComplaintRecord> {
    if (!AUTHORIZED_STAFF_ROLES.has(callerRole)) {
      throw new Error('FORBIDDEN_STAFF_ONLY: Only authorized municipal staff can update complaint status.');
    }

    if (!isValidUuid(complaintId)) {
      throw new Error('INVALID_COMPLAINT_ID: complaintId must be a valid UUID.');
    }

    if (!input.status || !VALID_STATUSES.has(input.status)) {
      throw new Error(
        `INVALID_STATUS: Invalid status. Must be one of: ${Array.from(VALID_STATUSES).join(', ')}.`
      );
    }

    if (input.priority && !VALID_PRIORITIES.has(input.priority)) {
      throw new Error(
        `INVALID_PRIORITY: Invalid priority. Must be one of: ${Array.from(VALID_PRIORITIES).join(', ')}.`
      );
    }

    return withComplaintContext(tenantId, callerUserId, callerRole, async (client) => {
      // 1. Fetch current complaint
      const { rows: existingRows } = await client.query(
        'SELECT id, status, category, priority, resolution_notes, assigned_supervisor_user_id FROM complaints WHERE id = $1 AND tenant_id = $2',
        [complaintId, tenantId]
      );

      if (existingRows.length === 0) {
        throw new Error('RESOURCE_NOT_FOUND: Complaint not found in this municipality.');
      }

      const current = existingRows[0];
      const currentStatus: ComplaintStatus = current.status;
      const targetStatus: ComplaintStatus = input.status;

      // 2. Validate terminal state
      if (currentStatus === 'RESOLVED' || currentStatus === 'REJECTED') {
        throw new Error(
          `TERMINAL_STATUS_CONFLICT: Complaint is in terminal status '${currentStatus}' and cannot be altered or reopened.`
        );
      }

      // 3. Validate lifecycle transition
      if (currentStatus !== targetStatus) {
        const allowedTransitions = VALID_TRANSITIONS[currentStatus];
        if (!allowedTransitions.includes(targetStatus)) {
          throw new Error(
            `INVALID_STATUS_TRANSITION: Cannot transition complaint from '${currentStatus}' to '${targetStatus}'. Permitted transitions: ${allowedTransitions.join(', ') || 'none'}.`
          );
        }
      }

      // 4. Validate resolution notes for terminal target statuses
      const notes = (input.resolutionNotes || '').trim();
      if (targetStatus === 'RESOLVED') {
        if (notes.length < 5) {
          throw new Error('RESOLUTION_NOTES_REQUIRED: Resolution notes (minimum 5 characters) are required when resolving a complaint.');
        }
      }

      if (targetStatus === 'REJECTED') {
        if (notes.length < 5) {
          throw new Error('REJECTION_REASON_REQUIRED: A rejection reason (minimum 5 characters in resolutionNotes) is required when rejecting a complaint.');
        }
      }

      // 5. Update complaint
      const updateFields: string[] = ['status = $1', 'updated_at = CURRENT_TIMESTAMP'];
      const values: any[] = [targetStatus];

      if (notes.length > 0) {
        values.push(notes);
        updateFields.push(`resolution_notes = $${values.length}`);
      }

      if (input.priority) {
        values.push(input.priority);
        updateFields.push(`priority = $${values.length}`);
      }

      values.push(complaintId, tenantId);
      const updateSql = `
        UPDATE complaints
        SET ${updateFields.join(', ')}
        WHERE id = $${values.length - 1} AND tenant_id = $${values.length}
        RETURNING *
      `;

      const { rows: updatedRows } = await client.query(updateSql, values);
      const updated = updatedRows[0];

      // Join locality and supervisor names for response
      const { rows: locRows } = await client.query(
        'SELECT locality_name FROM localities WHERE id = $1',
        [updated.locality_id]
      );
      if (locRows.length > 0) {
        updated.locality_name = locRows[0].locality_name;
      }

      if (updated.assigned_supervisor_user_id) {
        const { rows: supRows } = await client.query(
          'SELECT full_name FROM users WHERE id = $1',
          [updated.assigned_supervisor_user_id]
        );
        if (supRows.length > 0) {
          updated.assigned_supervisor_name = supRows[0].full_name;
        }
      }

      return mapRowToComplaintRecord(updated);
    });
  }
}
