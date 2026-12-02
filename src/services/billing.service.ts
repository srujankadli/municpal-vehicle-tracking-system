import crypto from 'crypto';
import { withTenantTransaction } from '../db/pool';
import { AccountingService } from './accounting.service';
import { BillRecord } from '../types/payment.types';
import { MonthlyCollectionReportItem } from '../types/reconciliation.types';

export interface GenerateMonthlyBillInput {
  propertyId: string;
  billingPeriod: string; // YYYY-MM e.g. '2026-10'
  dueDate?: string; // YYYY-MM-DD
  customAmountMinorUnits?: string;
  notes?: string;
}

export class BillingService {
  /**
   * Generates a monthly municipal assessment bill for a property.
   * Enforces strict duplicate-bill prevention and posts a balanced double-entry journal entry.
   */
  public static async generateMonthlyBill(
    tenantId: string,
    input: GenerateMonthlyBillInput,
    actorUserId?: string,
    actorRole: string = 'MUNICIPAL_ADMIN'
  ): Promise<BillRecord> {
    // 1. Role validation: Drivers and citizens are prohibited from generating bills
    const allowedRoles = ['MUNICIPAL_ADMIN', 'SUPERVISOR', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(actorRole)) {
      throw new Error('AUTH_FINANCIAL_ACCESS_FORBIDDEN: Only authorized municipal authorities can generate bills.');
    }

    // 2. Validate billing period format (YYYY-MM)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.billingPeriod)) {
      throw new Error('INVALID_BILLING_PERIOD: billingPeriod must be in YYYY-MM format.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      // 3. Fetch property details and verify tenant ownership
      const { rows: propRows } = await client.query(
        `SELECT p.id, p.tenant_id, p.locality_id, p.citizen_user_id, p.property_identifier, p.property_type, p.is_active,
                l.locality_name, l.ward_id
         FROM properties p
         JOIN localities l ON p.locality_id = l.id
         WHERE p.id = $1 AND p.tenant_id = $2`,
        [input.propertyId, tenantId]
      );

      if (propRows.length === 0) {
        throw new Error('PROPERTY_NOT_FOUND: Property does not exist in this municipality.');
      }

      const property = propRows[0];
      if (!property.is_active) {
        throw new Error('INACTIVE_PROPERTY: Cannot generate bill for an inactive property.');
      }

      // 4. Duplicate Bill Prevention: Check if bill already exists for this property and month
      const { rows: existingBills } = await client.query(
        `SELECT id, bill_number, status, amount_due_minor_units
         FROM bills
         WHERE tenant_id = $1 AND property_id = $2 AND billing_period = $3`,
        [tenantId, input.propertyId, input.billingPeriod]
      );

      if (existingBills.length > 0) {
        throw new Error(
          `DUPLICATE_BILL_PREVENTED: A bill (${existingBills[0].bill_number}) has already been generated for this property for period ${input.billingPeriod}.`
        );
      }

      // 5. Determine fee amount in integer paise
      let amountMinor: bigint;
      if (input.customAmountMinorUnits) {
        amountMinor = BigInt(input.customAmountMinorUnits);
        if (amountMinor <= BigInt(0)) {
          throw new Error('INVALID_AMOUNT: Bill amount must be strictly positive.');
        }
      } else {
        // Look up standard rate from assessment_rates
        const { rows: rateRows } = await client.query(
          `SELECT base_fee_minor_units
           FROM assessment_rates
           WHERE tenant_id = $1 AND property_type = $2 AND is_active = TRUE
           ORDER BY effective_from DESC
           LIMIT 1`,
          [tenantId, property.property_type]
        );

        if (rateRows.length === 0 || !rateRows[0].base_fee_minor_units) {
          throw new Error(
            `NO_ACTIVE_TARIFF: No active assessment rate found for property type ${property.property_type}.`
          );
        }

        amountMinor = BigInt(rateRows[0].base_fee_minor_units);
      }

      // 6. Compute period dates
      const [yearStr, monthStr] = input.billingPeriod.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      const periodStart = `${yearStr}-${monthStr}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const periodEnd = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;

      // Default due date: 15th of the following month
      let dueDate = input.dueDate;
      if (!dueDate) {
        const nextMonthYear = month === 12 ? year + 1 : year;
        const nextMonth = month === 12 ? 1 : month + 1;
        dueDate = `${nextMonthYear}-${String(nextMonth).padStart(2, '0')}-15`;
      }

      // 7. Operational attribution: Find assigned driver and route from vehicle_shifts if available
      let assignedDriverUserId: string | null = null;
      let assignedRouteId: string | null = property.locality_id;

      const { rows: shiftRows } = await client.query(
        `SELECT driver_user_id
         FROM vehicle_shifts
         WHERE tenant_id = $1 AND locality_id = $2 AND driver_user_id IS NOT NULL
         ORDER BY shift_date DESC, created_at DESC
         LIMIT 1`,
        [tenantId, property.locality_id]
      );

      if (shiftRows.length > 0) {
        assignedDriverUserId = shiftRows[0].driver_user_id;
      }

      // 8. Generate formal tenant-scoped bill number
      const { rows: tenantRows } = await client.query(`SELECT slug FROM tenants WHERE id = $1`, [tenantId]);
      const tenantSlug = tenantRows[0]?.slug?.toUpperCase().slice(0, 4) || 'MUNI';
      const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
      const billNumber = `BILL-${tenantSlug}-${input.billingPeriod.replace('-', '')}-${randomSuffix}`;

      // 9. Insert bill record
      const insertSql = `
        INSERT INTO bills (
          tenant_id, property_id, citizen_user_id, bill_number, billing_period,
          billing_period_start, billing_period_end, amount_due_minor_units,
          amount_paid_minor_units, status, due_date, assigned_route_id,
          assigned_driver_user_id, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 'UNPAID', $9, $10, $11, $12)
        RETURNING *
      `;

      const { rows: billRows } = await client.query(insertSql, [
        tenantId,
        input.propertyId,
        property.citizen_user_id || null,
        billNumber,
        input.billingPeriod,
        periodStart,
        periodEnd,
        amountMinor.toString(),
        dueDate,
        assignedRouteId,
        assignedDriverUserId,
        input.notes || `Monthly waste collection assessment for ${input.billingPeriod}`,
      ]);

      const bill = billRows[0];

      // 10. Coordinate with Double-Entry Ledger: Post Balanced Journal Entry (Scenario 1)
      // Line 1: Debit 1040 (Accounts Receivable - Citizen)
      // Line 2: Credit 4010 (Residential Revenue) or 4020 (Commercial Revenue)
      const revenueAccountCode = property.property_type === 'COMMERCIAL' ? '4020' : '4010';
      const { rows: coaRows } = await client.query(
        `SELECT id, account_code FROM chart_of_accounts WHERE tenant_id = $1 AND account_code IN ('1040', $2) AND is_active = TRUE`,
        [tenantId, revenueAccountCode]
      );

      const coaMap = new Map<string, string>();
      coaRows.forEach((r) => coaMap.set(r.account_code, r.id));
      const arAccountId = coaMap.get('1040');
      const revAccountId = coaMap.get(revenueAccountCode);

      if (arAccountId && revAccountId) {
        const draft = await AccountingService.createJournalDraft(
          tenantId,
          {
            postingDate: periodStart,
            businessEventType: 'BILL_ISSUANCE',
            businessEventId: bill.id,
            currency: 'INR',
            description: `Monthly sanitation assessment for ${input.billingPeriod} - Bill ${bill.bill_number}`,
            lines: [
              {
                lineNumber: 1,
                accountId: arAccountId,
                entryType: 'DEBIT',
                amountMinorUnits: amountMinor.toString(),
                currency: 'INR',
                memo: `AR assessment for property ${property.property_identifier} (${bill.bill_number})`,
              },
              {
                lineNumber: 2,
                accountId: revAccountId,
                entryType: 'CREDIT',
                amountMinorUnits: amountMinor.toString(),
                currency: 'INR',
                memo: `Recognized waste collection revenue for ${input.billingPeriod}`,
              },
            ],
          },
          actorUserId
        );

        await AccountingService.postJournalEntry(tenantId, draft.id, actorUserId);
      }

      // 11. Record Financial Audit Trail
      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: actorUserId || null,
        actorRole,
        action: 'BILL_GENERATED',
        entityType: 'BILL',
        entityId: bill.id,
        referenceNumber: bill.bill_number,
        outcome: 'SUCCESS',
        metadata: {
          billingPeriod: input.billingPeriod,
          propertyId: input.propertyId,
          amountDueMinorUnits: amountMinor.toString(),
          assignedDriverUserId,
          assignedRouteId,
        },
      });

      return {
        id: bill.id,
        tenantId: bill.tenant_id,
        propertyId: bill.property_id,
        citizenUserId: bill.citizen_user_id,
        billNumber: bill.bill_number,
        billingPeriod: bill.billing_period,
        billingPeriodStart: bill.billing_period_start,
        billingPeriodEnd: bill.billing_period_end,
        amountDueMinorUnits: bill.amount_due_minor_units.toString(),
        amountPaidMinorUnits: bill.amount_paid_minor_units.toString(),
        status: bill.status,
        dueDate: bill.due_date,
        assignedRouteId: bill.assigned_route_id,
        assignedDriverUserId: bill.assigned_driver_user_id,
        notes: bill.notes,
        isDemo: bill.is_demo,
        createdAt: bill.created_at,
        updatedAt: bill.updated_at,
      };
    });
  }

  /**
   * Lists monthly bills with role-based scoping:
   * - CITIZEN: views only their owned property bills.
   * - COLLECTION_STAFF / DRIVER: strictly prohibited (throws 403).
   * - MUNICIPAL_ADMIN / SUPERVISOR / ACCOUNTANT: views municipal fleet/bills with optional filters.
   */
  public static async listMonthlyBills(
    tenantId: string,
    requestingUserId: string,
    requestingRole: string,
    filters: {
      billingPeriod?: string;
      status?: string;
      propertyId?: string;
      driverId?: string;
      localityId?: string;
      limit?: number;
    } = {}
  ): Promise<BillRecord[]> {
    if (requestingRole === 'COLLECTION_STAFF' || requestingRole === 'DRIVER') {
      throw new Error(
        'AUTH_FINANCIAL_ACCESS_FORBIDDEN: Drivers are strictly prohibited from viewing citizen financial details or billing records.'
      );
    }

    return withTenantTransaction(tenantId, async (client) => {
      let sql = `
        SELECT b.id, b.tenant_id, b.property_id, b.citizen_user_id, b.bill_number,
               b.billing_period, b.billing_period_start, b.billing_period_end,
               b.amount_due_minor_units, b.amount_paid_minor_units, b.status, b.due_date,
               b.assigned_route_id, b.assigned_driver_user_id, b.notes, b.is_demo,
               b.created_at, b.updated_at,
               p.property_identifier, p.address_line, p.property_type,
               COALESCE(l.locality_name, l_prop.locality_name) AS locality_name,
               COALESCE(l.locality_name, l_prop.locality_name) AS assigned_route_name,
               COALESCE(u_driver.full_name, shift_info.driver_name) AS assigned_driver_name,
               COALESCE(shift_info.vehicle_label, shift_info.vehicle_registration) AS assigned_vehicle_identifier,
               COALESCE(shift_info.shift_date::text, b.billing_period_start::text) AS collection_date,
               u_citizen.full_name AS citizen_name,
               driver_acct.account_type AS driver_account_type,
               driver_acct.account_identifier_masked AS driver_account_masked,
               driver_acct.verification_status AS driver_account_status,
                latest_cash.collection_reference AS cash_collection_reference,
                latest_cash.verification_status AS cash_status,
                latest_cash.amount_minor_units AS cash_amount_minor_units
        FROM bills b
        JOIN properties p ON b.property_id = p.id
        LEFT JOIN localities l ON b.assigned_route_id = l.id
        LEFT JOIN localities l_prop ON p.locality_id = l_prop.id
        LEFT JOIN users u_driver ON b.assigned_driver_user_id = u_driver.id
        LEFT JOIN users u_citizen ON b.citizen_user_id = u_citizen.id
        LEFT JOIN LATERAL (
          SELECT
            vs.id AS shift_id,
            vs.shift_date,
            vs.shift_status,
            vs.driver_user_id,
            u.full_name AS driver_name,
            v.registration_number AS vehicle_registration,
            v.vehicle_label AS vehicle_label
          FROM vehicle_shifts vs
          JOIN users u ON vs.driver_user_id = u.id
          JOIN vehicles v ON vs.vehicle_id = v.id
          WHERE vs.tenant_id = b.tenant_id
            AND (
              (b.assigned_driver_user_id IS NOT NULL AND vs.driver_user_id = b.assigned_driver_user_id)
              OR
              (b.assigned_driver_user_id IS NULL AND vs.locality_id = p.locality_id)
            )
          ORDER BY
            CASE WHEN vs.shift_status = 'ACTIVE' THEN 1 WHEN vs.shift_status = 'PLANNED' THEN 2 ELSE 3 END,
            vs.shift_date DESC,
            vs.created_at DESC
          LIMIT 1
        ) shift_info ON TRUE
        LEFT JOIN LATERAL (
          SELECT dra.account_type, dra.account_identifier_masked, dra.verification_status
          FROM driver_receiving_accounts dra
          WHERE dra.tenant_id = b.tenant_id
            AND dra.driver_user_id = COALESCE(b.assigned_driver_user_id, shift_info.driver_user_id)
            AND dra.verification_status = 'VERIFIED'
            AND dra.is_active = TRUE
          ORDER BY dra.updated_at DESC
          LIMIT 1
        ) driver_acct ON TRUE
        LEFT JOIN LATERAL (
          SELECT cca.collection_reference, cca.verification_status, cca.amount_minor_units
          FROM cash_collection_acknowledgements cca
          WHERE cca.tenant_id = b.tenant_id AND cca.bill_id = b.id
          ORDER BY cca.created_at DESC
          LIMIT 1
        ) latest_cash ON TRUE
        WHERE b.tenant_id = $1
      `;
      const params: any[] = [tenantId];
      let paramIdx = 2;

      // Scoping for Citizens: strictly owned properties
      if (requestingRole === 'CITIZEN') {
        sql += ` AND (b.citizen_user_id = $${paramIdx} OR p.citizen_user_id = $${paramIdx})`;
        params.push(requestingUserId);
        paramIdx++;
      }

      if (filters.billingPeriod) {
        sql += ` AND b.billing_period = $${paramIdx}`;
        params.push(filters.billingPeriod);
        paramIdx++;
      }

      if (filters.status) {
        sql += ` AND b.status = $${paramIdx}`;
        params.push(filters.status);
        paramIdx++;
      }

      if (filters.propertyId) {
        sql += ` AND b.property_id = $${paramIdx}`;
        params.push(filters.propertyId);
        paramIdx++;
      }

      if (filters.driverId) {
        sql += ` AND b.assigned_driver_user_id = $${paramIdx}`;
        params.push(filters.driverId);
        paramIdx++;
      }

      if (filters.localityId) {
        sql += ` AND b.assigned_route_id = $${paramIdx}`;
        params.push(filters.localityId);
        paramIdx++;
      }

      sql += ` ORDER BY b.due_date ASC, b.created_at DESC LIMIT $${paramIdx}`;
      params.push(filters.limit || 100);

      const { rows } = await client.query(sql, params);

      return rows.map((b) => ({
        id: b.id,
        tenantId: b.tenant_id,
        propertyId: b.property_id,
        citizenUserId: b.citizen_user_id,
        billNumber: b.bill_number,
        billingPeriod: b.billing_period,
        billingPeriodStart: b.billing_period_start,
        billingPeriodEnd: b.billing_period_end,
        amountDueMinorUnits: b.amount_due_minor_units.toString(),
        amountPaidMinorUnits: b.amount_paid_minor_units.toString(),
        status: b.status,
        dueDate: b.due_date,
        assignedRouteId: b.assigned_route_id,
        assignedDriverUserId: b.assigned_driver_user_id,
        notes: b.notes,
        isDemo: b.is_demo,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
        // Enriched collection & property fields
        property_identifier: b.property_identifier,
        propertyIdentifier: b.property_identifier,
        address_line: b.address_line,
        addressLine: b.address_line,
        property_type: b.property_type,
        propertyType: b.property_type,
        locality_name: b.locality_name,
        localityName: b.locality_name,
        assigned_route_name: b.assigned_route_name || b.locality_name || null,
        assignedRouteName: b.assigned_route_name || b.locality_name || null,
        assigned_driver_name: b.assigned_driver_name || null,
        assignedDriverName: b.assigned_driver_name || null,
        assigned_vehicle_identifier: b.assigned_vehicle_identifier || null,
        assignedVehicleIdentifier: b.assigned_vehicle_identifier || null,
        collection_date: b.collection_date || null,
        collectionDate: b.collection_date || null,
        citizen_name: b.citizen_name,
        citizenName: b.citizen_name,
        driverReceivingAccountType: b.driver_account_type || null,
        driverReceivingAccountMasked: b.driver_account_masked || null,
        driverReceivingAccountStatus: b.driver_account_status || null,
        cashCollectionReference: b.cash_collection_reference || null,
        cashStatus: b.cash_status || null,
        cashAmountMinorUnits: b.cash_amount_minor_units ? b.cash_amount_minor_units.toString() : null,
        cash_collection_reference: b.cash_collection_reference || null,
        cash_status: b.cash_status || null,
      }));
    });
  }

  /**
   * Driver views their authorized assigned properties and collection statuses.
   */
  public static async listDriverAssignedCollections(
    tenantId: string,
    driverUserId: string
  ): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      const sql = `
        SELECT b.id AS bill_id,
               b.bill_number,
               b.billing_period,
               b.amount_due_minor_units,
               b.amount_paid_minor_units,
               b.status AS bill_status,
               b.due_date,
               p.id AS property_id,
               p.property_identifier,
               p.address_line,
               p.property_type,
               l.locality_name,
               u_cit.full_name AS citizen_name,
               u_cit.mobile_number AS citizen_mobile,
               latest_ack.collection_reference AS last_collection_reference,
               latest_ack.verification_status AS last_cash_status
        FROM bills b
        JOIN properties p ON b.property_id = p.id
        JOIN localities l ON p.locality_id = l.id
        LEFT JOIN users u_cit ON b.citizen_user_id = u_cit.id
        LEFT JOIN LATERAL (
          SELECT a.collection_reference, a.verification_status
          FROM cash_collection_acknowledgements a
          WHERE a.bill_id = b.id AND a.driver_user_id = $2
          ORDER BY a.created_at DESC LIMIT 1
        ) latest_ack ON TRUE
        WHERE b.tenant_id = $1
          AND (
            b.assigned_driver_user_id = $2
            OR EXISTS (
              SELECT 1 FROM vehicle_shifts vs
              WHERE vs.tenant_id = b.tenant_id
                AND vs.driver_user_id = $2
                AND vs.locality_id = p.locality_id
                AND vs.shift_status IN ('ACTIVE', 'PLANNED')
            )
          )
        ORDER BY CASE WHEN b.status = 'UNPAID' THEN 1 WHEN b.status = 'PARTIALLY_PAID' THEN 2 ELSE 3 END,
                 p.property_identifier ASC
      `;
      const { rows } = await client.query(sql, [tenantId, driverUserId]);
      return rows;
    });
  }

  /**
   * Generates a monthly municipal fee collection summary grouped by billing period,
   * municipality, route, and assigned driver.
   * Strictly restricted to municipal administrative roles.
   */
  public static async getMonthlyCollectionSummary(
    tenantId: string,
    billingPeriod: string,
    requestingRole: string
  ): Promise<{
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
    breakdownByRouteAndDriver: MonthlyCollectionReportItem[];
    operationalAttributionNotice: string;
  }> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'SUPERVISOR', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(requestingRole)) {
      throw new Error('AUTH_FINANCIAL_ACCESS_FORBIDDEN: Only municipal authorities can view collection summaries.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: tRows } = await client.query(`SELECT official_name FROM municipalities WHERE tenant_id = $1`, [tenantId]);
      const municipalityName = tRows[0]?.official_name || 'Municipal Council';

      // 1. Overall Aggregates
      const overallSql = `
        SELECT
          COUNT(*) AS total_bills,
          COALESCE(SUM(amount_due_minor_units), 0) AS total_due,
          COALESCE(SUM(amount_paid_minor_units), 0) AS total_paid,
          COUNT(*) FILTER (WHERE status = 'PAID') AS paid_count,
          COUNT(*) FILTER (WHERE status = 'PARTIALLY_PAID') AS partially_paid_count,
          COUNT(*) FILTER (WHERE status = 'UNPAID') AS unpaid_count
        FROM bills
        WHERE tenant_id = $1 AND billing_period = $2
      `;
      const { rows: overallRows } = await client.query(overallSql, [tenantId, billingPeriod]);
      const ov = overallRows[0];

      const totalDue = BigInt(ov.total_due);
      const totalPaid = BigInt(ov.total_paid);
      const totalOutstanding = totalDue - totalPaid;
      const collectionRate = totalDue > BigInt(0) ? Number((totalPaid * BigInt(10000)) / totalDue) / 100 : 0;

      // 2. Breakdown grouped by Route and Driver
      const breakdownSql = `
        SELECT
          b.assigned_route_id,
          l.locality_name AS route_name,
          b.assigned_driver_user_id,
          u.full_name AS driver_name,
          COUNT(*) AS total_bills,
          COALESCE(SUM(b.amount_due_minor_units), 0) AS total_due,
          COALESCE(SUM(b.amount_paid_minor_units), 0) AS total_paid,
          COUNT(*) FILTER (WHERE b.status = 'PAID') AS paid_count,
          COUNT(*) FILTER (WHERE b.status = 'PARTIALLY_PAID') AS partially_paid_count,
          COUNT(*) FILTER (WHERE b.status = 'UNPAID') AS unpaid_count
        FROM bills b
        LEFT JOIN localities l ON b.assigned_route_id = l.id
        LEFT JOIN users u ON b.assigned_driver_user_id = u.id
        WHERE b.tenant_id = $1 AND b.billing_period = $2
        GROUP BY b.assigned_route_id, l.locality_name, b.assigned_driver_user_id, u.full_name
        ORDER BY l.locality_name ASC NULLS LAST, u.full_name ASC NULLS LAST
      `;
      const { rows: breakdownRows } = await client.query(breakdownSql, [tenantId, billingPeriod]);

      const notice = 'Operational route and driver attribution is provided strictly for logistics and performance analytics. The municipal council is the sole financial recipient. Doorstep cash collection is strictly deactivated.';

      const breakdown: MonthlyCollectionReportItem[] = breakdownRows.map((r) => {
        const itemDue = BigInt(r.total_due);
        const itemPaid = BigInt(r.total_paid);
        const itemOutstanding = itemDue - itemPaid;
        const rate = itemDue > BigInt(0) ? Number((itemPaid * BigInt(10000)) / itemDue) / 100 : 0;

        return {
          billingPeriod,
          municipalityName,
          routeId: r.assigned_route_id,
          routeName: r.route_name || 'Unassigned Route',
          driverUserId: r.assigned_driver_user_id,
          driverName: r.driver_name || 'Unassigned Driver',
          totalBills: parseInt(r.total_bills, 10),
          totalAmountDueMinorUnits: itemDue.toString(),
          totalAmountPaidMinorUnits: itemPaid.toString(),
          totalOutstandingMinorUnits: itemOutstanding.toString(),
          collectionRatePercentage: rate,
          paidBillsCount: parseInt(r.paid_count, 10),
          partiallyPaidBillsCount: parseInt(r.partially_paid_count, 10),
          unpaidBillsCount: parseInt(r.unpaid_count, 10),
          operationalAttributionNotice: notice,
        };
      });

      return {
        billingPeriod,
        municipalityName,
        overall: {
          totalBills: parseInt(ov.total_bills, 10),
          totalAmountDueMinorUnits: totalDue.toString(),
          totalAmountPaidMinorUnits: totalPaid.toString(),
          totalOutstandingMinorUnits: totalOutstanding.toString(),
          collectionRatePercentage: collectionRate,
          paidBillsCount: parseInt(ov.paid_count, 10),
          partiallyPaidBillsCount: parseInt(ov.partially_paid_count, 10),
          unpaidBillsCount: parseInt(ov.unpaid_count, 10),
        },
        breakdownByRouteAndDriver: breakdown,
        operationalAttributionNotice: notice,
      };
    });
  }

  /**
   * Retrieves an authentic receipt reference for a confirmed payment.
   * Enforces that receipts are only issued for confirmed payments.
   */
  public static async getReceipt(
    tenantId: string,
    receiptNumber: string,
    requestingUserId: string,
    requestingRole: string
  ): Promise<any> {
    if (requestingRole === 'COLLECTION_STAFF' || requestingRole === 'DRIVER') {
      throw new Error('AUTH_FINANCIAL_ACCESS_FORBIDDEN: Drivers are prohibited from accessing payment receipts.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const sql = `
        SELECT pt.*,
               b.bill_number, b.billing_period, b.amount_due_minor_units,
               p.property_identifier, p.address_line,
               m.official_name AS municipality_name,
               u.full_name AS citizen_name,
               COALESCE(l.locality_name, l_prop.locality_name) AS assigned_route_name,
               COALESCE(u_driver.full_name, shift_info.driver_name) AS assigned_driver_name,
               COALESCE(shift_info.vehicle_label, shift_info.vehicle_registration) AS assigned_vehicle_identifier,
               COALESCE(shift_info.shift_date::text, b.billing_period_start::text) AS collection_date
        FROM payment_transactions pt
        LEFT JOIN bills b ON pt.bill_id = b.id
        LEFT JOIN properties p ON COALESCE(pt.property_id, b.property_id) = p.id
        LEFT JOIN localities l ON b.assigned_route_id = l.id
        LEFT JOIN localities l_prop ON p.locality_id = l_prop.id
        LEFT JOIN users u_driver ON b.assigned_driver_user_id = u_driver.id
        LEFT JOIN LATERAL (
          SELECT
            vs.id AS shift_id,
            vs.shift_date,
            vs.shift_status,
            vs.driver_user_id,
            u.full_name AS driver_name,
            v.registration_number AS vehicle_registration,
            v.vehicle_label AS vehicle_label
          FROM vehicle_shifts vs
          JOIN users u ON vs.driver_user_id = u.id
          JOIN vehicles v ON vs.vehicle_id = v.id
          WHERE vs.tenant_id = pt.tenant_id
            AND (
              (b.assigned_driver_user_id IS NOT NULL AND vs.driver_user_id = b.assigned_driver_user_id)
              OR
              (b.assigned_driver_user_id IS NULL AND vs.locality_id = p.locality_id)
            )
          ORDER BY
            CASE WHEN vs.shift_status = 'ACTIVE' THEN 1 WHEN vs.shift_status = 'PLANNED' THEN 2 ELSE 3 END,
            vs.shift_date DESC,
            vs.created_at DESC
          LIMIT 1
        ) shift_info ON TRUE
        JOIN municipalities m ON pt.tenant_id = m.tenant_id
        JOIN users u ON pt.citizen_user_id = u.id
        WHERE pt.tenant_id = $1 AND pt.receipt_number = $2
      `;

      const { rows } = await client.query(sql, [tenantId, receiptNumber]);

      if (rows.length === 0) {
        throw new Error('RECEIPT_NOT_FOUND: Receipt does not exist in this municipality.');
      }

      const tx = rows[0];

      // Authorization: Citizens can only view their own receipts
      if (requestingRole === 'CITIZEN' && tx.citizen_user_id !== requestingUserId) {
        throw new Error('AUTH_FORBIDDEN_OBJECT_ACCESS: You are not authorized to view this receipt.');
      }

      // Check whether payment is confirmed
      const isConfirmed = tx.status === 'SUCCESSFUL' || tx.status === 'PAID';

      return {
        receiptNumber: tx.receipt_number,
        status: isConfirmed ? 'CONFIRMED' : tx.status,
        isIssued: isConfirmed,
        paymentDate: tx.updated_at,
        amountMinorUnits: tx.amount_minor_units.toString(),
        currency: tx.currency,
        paymentMethod: tx.payment_method,
        gatewayTransactionId: tx.gateway_payment_id || tx.gateway_order_id,
        citizenName: tx.citizen_name,
        propertyIdentifier: tx.property_identifier,
        propertyAddress: tx.address_line,
        billNumber: tx.bill_number,
        billingPeriod: tx.billing_period,
        municipalityName: tx.municipality_name,
        assigned_driver_name: tx.assigned_driver_name || null,
        assignedDriverName: tx.assigned_driver_name || null,
        assigned_route_name: tx.assigned_route_name || null,
        assignedRouteName: tx.assigned_route_name || null,
        assigned_vehicle_identifier: tx.assigned_vehicle_identifier || null,
        assignedVehicleIdentifier: tx.assigned_vehicle_identifier || null,
        collection_date: tx.collection_date || null,
        collectionDate: tx.collection_date || null,
        statusNotice: isConfirmed
          ? 'OFFICIAL PAYMENT RECEIPT — RETAIN FOR MUNICIPAL RECORDS'
          : `PAYMENT UNCONFIRMED — Current status: ${tx.status}`,
      };
    });
  }
}
