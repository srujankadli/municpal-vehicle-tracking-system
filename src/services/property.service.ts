import { withTenantTransaction } from '../db/pool';
import { config } from '../config';
import { AccountingService } from './accounting.service';

export interface CreatePropertyInput {
  localityId: string;
  citizenUserId?: string;
  propertyType: 'RESIDENTIAL' | 'COMMERCIAL' | 'INSTITUTIONAL';
  addressLine: string;
  customIdentifier?: string; // Used if strategy is MUNICIPAL_PIN or BIDIRECTIONAL_MAPPING
}

export class PropertyService {
  /**
   * Generates a unique property identifier based on configured strategy
   */
  public static async generatePropertyIdentifier(tenantId: string, customIdentifier?: string): Promise<string> {
    const strategy = config.policies.propertyIdStrategy;

    if (strategy === 'MUNICIPAL_PIN' && customIdentifier) {
      return customIdentifier.trim();
    }

    if (strategy === 'BIDIRECTIONAL_MAPPING' && customIdentifier) {
      return `MAP-${customIdentifier.trim()}`;
    }

    // Default: PLATFORM_GENERATED strategy
    const randomHex = Math.random().toString(36).substring(2, 8).toUpperCase();
    const year = new Date().getFullYear();
    return `PROP-${year}-${randomHex}`;
  }

  /**
   * Register a new service property within tenant context
   */
  public static async createProperty(tenantId: string, input: CreatePropertyInput): Promise<any> {
    const propertyIdentifier = await this.generatePropertyIdentifier(tenantId, input.customIdentifier);

    return withTenantTransaction(tenantId, async (client) => {
      // Verify locality belongs to this tenant
      const { rows: locRows } = await client.query(
        'SELECT id FROM localities WHERE id = $1 AND tenant_id = $2',
        [input.localityId, tenantId]
      );
      if (locRows.length === 0) {
        throw new Error('INVALID_LOCALITY: Specified locality does not exist within this municipality.');
      }

      const sql = `
        INSERT INTO properties (
          tenant_id,
          locality_id,
          citizen_user_id,
          property_identifier,
          property_type,
          address_line
        ) VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, tenant_id, locality_id, citizen_user_id, property_identifier, property_type, address_line, is_active, is_demo, created_at
      `;
      const { rows } = await client.query(sql, [
        tenantId,
        input.localityId,
        input.citizenUserId || null,
        propertyIdentifier,
        input.propertyType,
        input.addressLine,
      ]);

      return rows[0];
    });
  }

  /**
   * List properties for a tenant (with optional citizen filtering and bill aggregates)
   */
  public static async getProperties(tenantId: string, citizenUserId?: string): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      let sql = `
        SELECT 
          p.id,
          p.locality_id,
          p.citizen_user_id,
          p.property_identifier,
          p.property_type,
          p.address_line,
          p.is_active,
          p.is_demo,
          p.created_at,
          p.updated_at,
          l.locality_name,
          w.ward_number,
          w.ward_name,
          u.full_name AS citizen_name,
          u.mobile_number AS citizen_mobile,
          COALESCE(b_stat.bills_count, 0)::int AS bills_count,
          COALESCE(b_stat.unpaid_bills_count, 0)::int AS unpaid_bills_count,
          COALESCE(b_stat.outstanding_minor_units, 0)::text AS outstanding_minor_units
        FROM properties p
        JOIN localities l ON l.id = p.locality_id
        JOIN wards w ON w.id = l.ward_id
        LEFT JOIN users u ON u.id = p.citizen_user_id
        LEFT JOIN LATERAL (
          SELECT 
            COUNT(b.id) AS bills_count,
            COUNT(b.id) FILTER (WHERE b.status IN ('UNPAID', 'PARTIALLY_PAID')) AS unpaid_bills_count,
            SUM(b.amount_due_minor_units - b.amount_paid_minor_units) FILTER (WHERE b.status IN ('UNPAID', 'PARTIALLY_PAID')) AS outstanding_minor_units
          FROM bills b
          WHERE b.property_id = p.id AND b.tenant_id = p.tenant_id
        ) b_stat ON TRUE
        WHERE p.tenant_id = $1
      `;
      const params: any[] = [tenantId];
      if (citizenUserId) {
        sql += ' AND p.citizen_user_id = $2';
        params.push(citizenUserId);
      }
      sql += ' ORDER BY p.created_at DESC';

      const { rows } = await client.query(sql, params);
      return rows;
    });
  }

  /**
   * Retrieves single property detail along with associated bill history
   */
  public static async getPropertyDetail(
    tenantId: string,
    propertyId: string,
    requestingUserId: string,
    requestingRole: string
  ): Promise<any> {
    return withTenantTransaction(tenantId, async (client) => {
      const { rows: propRows } = await client.query(
        `SELECT 
           p.id,
           p.tenant_id,
           p.locality_id,
           p.citizen_user_id,
           p.property_identifier,
           p.property_type,
           p.address_line,
           p.is_active,
           p.is_demo,
           p.created_at,
           p.updated_at,
           l.locality_name,
           w.ward_number,
           w.ward_name,
           u.full_name AS citizen_name,
           u.mobile_number AS citizen_mobile
         FROM properties p
         JOIN localities l ON l.id = p.locality_id
         JOIN wards w ON w.id = l.ward_id
         LEFT JOIN users u ON u.id = p.citizen_user_id
         WHERE p.id = $1 AND p.tenant_id = $2`,
        [propertyId, tenantId]
      );

      if (propRows.length === 0) {
        throw new Error('PROPERTY_NOT_FOUND: Property does not exist in this municipality.');
      }

      const property = propRows[0];

      // Privacy / Authorization boundary: Citizen can only view own property
      if (requestingRole === 'CITIZEN' && property.citizen_user_id !== requestingUserId) {
        throw new Error('AUTH_FORBIDDEN_PROPERTY_OWNERSHIP: Citizens can only access their own registered properties.');
      }

      // Fetch associated bills for this property
      const { rows: bills } = await client.query(
        `SELECT b.id, b.bill_number, b.billing_period, b.billing_period_start, b.billing_period_end,
                b.amount_due_minor_units, b.amount_paid_minor_units, b.status, b.due_date,
                b.assigned_route_id, b.assigned_driver_user_id, b.notes, b.created_at,
                u_driver.full_name AS assigned_driver_name
         FROM bills b
         LEFT JOIN users u_driver ON b.assigned_driver_user_id = u_driver.id
         WHERE b.property_id = $1 AND b.tenant_id = $2
         ORDER BY b.due_date DESC`,
        [propertyId, tenantId]
      );

      return {
        property,
        bills,
        billsCount: bills.length,
      };
    });
  }

  /**
   * Updates property activation status (Audited Deactivation / Reactivation)
   * Prevents hard deletion; maintains all foreign keys, financial ledgers, and stop records.
   */
  public static async updatePropertyStatus(
    tenantId: string,
    propertyId: string,
    isActive: boolean,
    actorUserId: string,
    actorRole: string,
    reason?: string
  ): Promise<any> {
    return withTenantTransaction(tenantId, async (client) => {
      // 1. Fetch property and verify tenant
      const { rows: propRows } = await client.query(
        `SELECT id, tenant_id, locality_id, citizen_user_id, property_identifier, property_type, address_line, is_active
         FROM properties
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [propertyId, tenantId]
      );

      if (propRows.length === 0) {
        throw new Error('PROPERTY_NOT_FOUND: Property does not exist in this municipality.');
      }

      const property = propRows[0];

      // 2. Authorization check
      if (actorRole === 'CITIZEN') {
        if (property.citizen_user_id !== actorUserId) {
          throw new Error('AUTH_FORBIDDEN_PROPERTY_OWNERSHIP: Citizens can only manage their own registered properties.');
        }
      } else {
        const allowedStaffRoles = ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN', 'ACCOUNTANT'];
        if (!allowedStaffRoles.includes(actorRole)) {
          throw new Error('AUTH_FORBIDDEN_ROLE: Unauthorized to change property status.');
        }
      }

      // 3. Check for idempotent no-op
      if (property.is_active === isActive) {
        return {
          ...property,
          statusUnchanged: true,
        };
      }

      // 4. Update status
      const { rows: updatedRows } = await client.query(
        `UPDATE properties
         SET is_active = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND tenant_id = $3
         RETURNING id, tenant_id, locality_id, citizen_user_id, property_identifier, property_type, address_line, is_active, updated_at`,
        [isActive, propertyId, tenantId]
      );

      const updatedProperty = updatedRows[0];

      // 5. Immutable Audit Trail in financial_audit_logs
      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId,
        actorRole,
        action: isActive ? 'PROPERTY_REACTIVATED' : 'PROPERTY_DEACTIVATED',
        entityType: 'PROPERTY',
        entityId: propertyId,
        referenceNumber: property.property_identifier,
        outcome: 'SUCCESS',
        metadata: {
          propertyIdentifier: property.property_identifier,
          previousActiveStatus: property.is_active,
          newActiveStatus: isActive,
          reason: reason?.trim() || (isActive ? 'Reactivated by authorized user' : 'Deactivated by authorized user'),
        },
      });

      return updatedProperty;
    });
  }

  /**
   * Get active assessment rates (tariffs) for the tenant
   */
  public static async getAssessmentRates(tenantId: string): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      const sql = `
        SELECT 
          id,
          property_type,
          billing_frequency,
          base_fee_minor_units,
          tax_rate_basis_points,
          tax_status_note,
          effective_from,
          effective_to,
          is_active,
          is_demo
        FROM assessment_rates
        WHERE tenant_id = $1 AND is_active = TRUE
        ORDER BY property_type ASC
      `;
      const { rows } = await client.query(sql, [tenantId]);
      return rows.map((r) => ({
        ...r,
        base_fee_minor_units: r.base_fee_minor_units.toString(), // Convert BigInt to string for JSON serialization
        monthly_rate_minor_units: r.base_fee_minor_units.toString(), // Support camel/alt property names
      }));
    });
  }
}
