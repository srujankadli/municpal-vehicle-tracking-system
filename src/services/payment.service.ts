import crypto from 'crypto';
import { runtimePool, withTenantTransaction } from '../db/pool';
import { config } from '../config';
import { AccountingService } from './accounting.service';
import { IPaymentGatewayAdapter, MockPaymentGatewayAdapter } from './payment-gateway.adapter';
import {
  BillRecord,
  CreatePaymentOrderInput,
  GatewayOrderResult,
  PaymentTransactionRecord,
  SandboxPaymentOutcome,
  SimulateSandboxOutcomeInput,
  SimulateSandboxOutcomeResult,
} from '../types/payment.types';

export class PaymentService {
  private static defaultAdapter: IPaymentGatewayAdapter = new MockPaymentGatewayAdapter();

  /**
   * Inject or override the gateway adapter (for tests and different providers).
   */
  public static setGatewayAdapter(adapter: IPaymentGatewayAdapter): void {
    this.defaultAdapter = adapter;
  }

  public static getGatewayAdapter(): IPaymentGatewayAdapter {
    return this.defaultAdapter;
  }

  /**
   * Initiates a payment order for a citizen.
   */
  public static async createPaymentOrder(
    citizenUserId: string,
    tenantId: string,
    input: CreatePaymentOrderInput
  ): Promise<{ paymentTransaction: PaymentTransactionRecord; gatewayOrder: GatewayOrderResult }> {
    // 1. Enforce strict doorstep cash deactivation guard
    if ((input.paymentMethod as string) === 'DOORSTEP_CASH' || !config.policies.doorstepCashEnabled) {
      if ((input.paymentMethod as string) === 'DOORSTEP_CASH') {
        throw new Error('DOORSTEP_CASH_DISABLED: Doorstep cash collection is strictly deactivated for the municipal pilot.');
      }
    }

    if (input.paymentMethod !== 'ONLINE_GATEWAY' && input.paymentMethod !== 'DRIVER_DIGITAL_DIRECT') {
      throw new Error(`UNSUPPORTED_PAYMENT_METHOD: Payment method ${input.paymentMethod} is not enabled.`);
    }

    const amountMinor = BigInt(input.amountMinorUnits);
    if (amountMinor <= BigInt(0)) {
      throw new Error('INVALID_AMOUNT: Payment amount must be strictly greater than zero.');
    }

    const currency = input.currency || 'INR';

    return withTenantTransaction(tenantId, async (client) => {
      // 2. Check idempotency key if supplied
      if (input.idempotencyKey) {
        const { rows: existingRows } = await client.query(
          `SELECT * FROM payment_transactions WHERE tenant_id = $1 AND idempotency_key = $2`,
          [tenantId, input.idempotencyKey]
        );
        if (existingRows.length > 0) {
          const existing = existingRows[0];
          return {
            paymentTransaction: existing,
            gatewayOrder: {
              gatewayOrderId: existing.gateway_order_id,
              gatewayProvider: existing.gateway_provider,
              amountMinorUnits: existing.amount_minor_units.toString(),
              currency: existing.currency,
              status: 'CREATED',
            },
          };
        }
      }

      // 3. Bill & Property Verification if billId is provided
      let propertyId: string | null = input.propertyId || null;
      if (input.billId) {
        const { rows: billRows } = await client.query(
          `SELECT b.*, p.citizen_user_id AS property_owner_id
           FROM bills b
           JOIN properties p ON b.property_id = p.id
           WHERE b.id = $1 AND b.tenant_id = $2`,
          [input.billId, tenantId]
        );

        if (billRows.length === 0) {
          throw new Error('BILL_NOT_FOUND: Requested bill does not exist within this municipality.');
        }

        const bill = billRows[0];
        propertyId = bill.property_id;

        // Verify citizen authorization: citizen must own the bill or the linked property
        if (bill.citizen_user_id !== citizenUserId && bill.property_owner_id !== citizenUserId) {
          throw new Error('AUTH_FORBIDDEN_BILL_ACCESS: You are not authorized to pay this bill.');
        }

        if (bill.status === 'PAID') {
          throw new Error('BILL_ALREADY_PAID: This bill has already been fully settled.');
        }

        if (bill.status === 'CANCELLED') {
          throw new Error('BILL_CANCELLED: This bill has been cancelled and cannot accept payments.');
        }

        const outstanding = BigInt(bill.amount_due_minor_units) - BigInt(bill.amount_paid_minor_units);
        if (amountMinor > outstanding) {
          throw new Error(`OVERPAYMENT_NOT_PERMITTED: Amount (${amountMinor} paise) exceeds outstanding balance (${outstanding} paise).`);
        }
      }

      // Resolve driver beneficiary if assigned
      let beneficiaryDriverUserId: string | null = null;
      let driverReceivingAccountId: string | null = null;
      let paymentChannel = 'MUNICIPAL_ONLINE';

      let assignedDriverId: string | null = null;
      if (input.billId) {
        const { rows: billDriverRows } = await client.query(
          `SELECT assigned_driver_user_id FROM bills WHERE id = $1 AND tenant_id = $2`,
          [input.billId, tenantId]
        );
        assignedDriverId = billDriverRows[0]?.assigned_driver_user_id || null;
      }

      // Hardening: Enforce explicit driver receiving account verification on DRIVER_DIGITAL_DIRECT
      if (input.paymentMethod === 'DRIVER_DIGITAL_DIRECT') {
        if (!input.billId) {
          throw new Error('DRIVER_ACCOUNT_NOT_VERIFIED: Direct driver payments require a specific bill assignment.');
        }
        if (!assignedDriverId) {
          throw new Error('DRIVER_ACCOUNT_NOT_VERIFIED: No collection driver is assigned to this bill.');
        }

        const { rows: recAccts } = await client.query(
          `SELECT id FROM driver_receiving_accounts
           WHERE tenant_id = $1 AND driver_user_id = $2 AND verification_status = 'VERIFIED' AND is_active = TRUE
           ORDER BY updated_at DESC LIMIT 1`,
          [tenantId, assignedDriverId]
        );

        if (recAccts.length === 0) {
          throw new Error('DRIVER_ACCOUNT_NOT_VERIFIED: Assigned driver does not have an active, verified receiving account.');
        }

        beneficiaryDriverUserId = assignedDriverId;
        driverReceivingAccountId = recAccts[0].id;
        paymentChannel = 'DRIVER_DIGITAL_DIRECT';
      } else if (assignedDriverId) {
        // Informational driver reference on central municipal payment
        const { rows: recAccts } = await client.query(
          `SELECT id FROM driver_receiving_accounts
           WHERE tenant_id = $1 AND driver_user_id = $2 AND verification_status = 'VERIFIED' AND is_active = TRUE
           ORDER BY updated_at DESC LIMIT 1`,
          [tenantId, assignedDriverId]
        );
        if (recAccts.length > 0) {
          beneficiaryDriverUserId = assignedDriverId;
          driverReceivingAccountId = recAccts[0].id;
        }
      }

      // 4. Generate formal tenant-scoped receipt reference
      const { rows: tenantRows } = await client.query(`SELECT slug FROM tenants WHERE id = $1`, [tenantId]);
      const tenantSlug = tenantRows[0]?.slug?.toUpperCase().slice(0, 4) || 'MUNI';
      const year = new Date().getFullYear();
      const randomReceiptId = crypto.randomBytes(4).toString('hex').toUpperCase();
      const receiptNumber = `REC-${tenantSlug}-${year}-${randomReceiptId}`;

      // 5. Call Gateway Adapter to create order
      const gatewayOrder = await this.defaultAdapter.createOrder({
        amountMinorUnits: amountMinor.toString(),
        currency,
        receiptNumber,
        notes: {
          billId: input.billId || '',
          citizenUserId,
          beneficiaryDriverUserId: beneficiaryDriverUserId || '',
          paymentChannel,
        },
      });

      // 6. Insert payment_transactions record in PENDING status
      const { rows: txRows } = await client.query(
        `INSERT INTO payment_transactions (
          tenant_id, bill_id, property_id, citizen_user_id, payment_method,
          amount_minor_units, currency, status, gateway_provider, gateway_order_id,
          receipt_number, idempotency_key, beneficiary_driver_user_id,
          driver_receiving_account_id, payment_channel, cash_status, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', $8, $9, $10, $11, $12, $13, $14, 'NOT_APPLICABLE', TRUE)
        RETURNING *`,
        [
          tenantId,
          input.billId || null,
          propertyId,
          citizenUserId,
          input.paymentMethod,
          amountMinor.toString(),
          currency,
          gatewayOrder.gatewayProvider,
          gatewayOrder.gatewayOrderId,
          receiptNumber,
          input.idempotencyKey || null,
          beneficiaryDriverUserId,
          driverReceivingAccountId,
          paymentChannel,
        ]
      );

      // Record financial audit trail
      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: citizenUserId,
        actorRole: 'CITIZEN',
        action: 'PAYMENT_ORDER_CREATED',
        entityType: 'PAYMENT_TRANSACTION',
        entityId: txRows[0].id,
        referenceNumber: receiptNumber,
        outcome: 'SUCCESS',
        metadata: {
          amountMinorUnits: amountMinor.toString(),
          currency,
          billId: input.billId || null,
          propertyId,
          gatewayOrderId: gatewayOrder.gatewayOrderId,
        },
      });

      // Fetch enriched transaction with collection and driver details
      const { rows: enrichedTxRows } = await client.query(
        `SELECT pt.*,
                b.bill_number,
                b.billing_period,
                b.amount_due_minor_units AS bill_amount_due,
                b.amount_paid_minor_units AS bill_amount_paid,
                p.property_identifier,
                p.address_line AS property_address,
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
         WHERE pt.id = $1 AND pt.tenant_id = $2`,
        [txRows[0].id, tenantId]
      );

      const enrichedTx = enrichedTxRows[0] || txRows[0];
      const resultTx = {
        ...enrichedTx,
        assignedDriverName: enrichedTx.assigned_driver_name || null,
        assignedRouteName: enrichedTx.assigned_route_name || null,
        assignedVehicleIdentifier: enrichedTx.assigned_vehicle_identifier || null,
        collectionDate: enrichedTx.collection_date || null,
      };

      return {
        paymentTransaction: resultTx,
        gatewayOrder,
      };
    });
  }

  /**
   * Processes incoming webhook from payment gateway.
   */
  public static async handleWebhook(
    gatewayName: string,
    rawBody: string,
    headers: Record<string, string>,
    secretOverride?: string
  ): Promise<{ received: boolean; status: string; eventId: string; paymentStatus?: string; error?: string }> {
    const adapter = this.defaultAdapter;
    const webhookSecret = secretOverride || config.payments.mockWebhookSecret;

    // 1. Parse and verify signature
    const event = adapter.parseWebhookEvent(rawBody, headers, webhookSecret);
    if (!event.signatureValid) {
      throw new Error('AUTH_INVALID_WEBHOOK_SIGNATURE: Webhook signature verification failed.');
    }

    const client = await runtimePool.connect();
    let paymentTx: any = null;

    try {
      // 2. Provider-scoped deduplication check
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.payment_webhook_lookup', 'true', true)");

      const { rows: existingEvent } = await client.query(
        `SELECT id, processing_status FROM payment_events WHERE gateway_provider = $1 AND gateway_event_id = $2`,
        [event.gatewayProvider, event.gatewayEventId]
      );

      if (existingEvent.length > 0) {
        await client.query('COMMIT');
        return {
          received: true,
          status: 'DUPLICATE_IGNORED',
          eventId: event.gatewayEventId,
        };
      }

      // 3. Resolve matching payment transaction
      if (event.gatewayOrderId || event.gatewayPaymentId) {
        const { rows: matchedTx } = await client.query(
          `SELECT * FROM payment_transactions
           WHERE gateway_provider = $1 AND (gateway_order_id = $2 OR gateway_payment_id = $3)
           LIMIT 1`,
          [event.gatewayProvider, event.gatewayOrderId || null, event.gatewayPaymentId || null]
        );
        if (matchedTx.length > 0) {
          paymentTx = matchedTx[0];
        }
      }

      // If no matching transaction found, record ANOMALY_PENDING_REVIEW without corrupting state
      if (!paymentTx) {
        // Query demo tenant fallback for unassigned events if needed
        const { rows: anyTenant } = await client.query(`SELECT id FROM tenants LIMIT 1`);
        const fallbackTenantId = anyTenant[0]?.id;

        if (fallbackTenantId) {
          await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [fallbackTenantId]);
          await client.query(
            `INSERT INTO payment_events (
              tenant_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
            ) VALUES ($1, $2, $3, $4, 'ANOMALY_PENDING_REVIEW', 'No matching payment transaction found for gateway order/payment ID.', $5)`,
            [fallbackTenantId, event.gatewayProvider, event.gatewayEventId, event.eventType, JSON.stringify(event.rawPayload)]
          );
        }
        await client.query('COMMIT');
        return {
          received: true,
          status: 'ANOMALY_PENDING_REVIEW',
          eventId: event.gatewayEventId,
          error: 'No matching payment transaction found.',
        };
      }

      await client.query('COMMIT');
    } catch (err: any) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // 4. Execute state transition and accounting coordination inside tenant context
    const tenantId = paymentTx.tenant_id;

    return withTenantTransaction(tenantId, async (txClient) => {
      // Row-level lock on payment transaction to prevent race conditions
      const { rows: lockedRows } = await txClient.query(
        `SELECT * FROM payment_transactions WHERE id = $1 FOR UPDATE`,
        [paymentTx.id]
      );
      const currentTx = lockedRows[0];

      // Handle PAYMENT_CAPTURED event
      if (event.eventType === 'PAYMENT_CAPTURED') {
        if (currentTx.status === 'SUCCESSFUL') {
          // Already successful, record event as duplicate
          await txClient.query(
            `INSERT INTO payment_events (
              tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, event_payload
            ) VALUES ($1, $2, $3, $4, $5, 'DUPLICATE_IGNORED', $6)`,
            [tenantId, currentTx.id, event.gatewayProvider, event.gatewayEventId, event.eventType, JSON.stringify(event.rawPayload)]
          );
          return { received: true, status: 'DUPLICATE_IGNORED', eventId: event.gatewayEventId };
        }

        if (currentTx.status === 'REFUNDED' || currentTx.status === 'FAILED') {
          // Anomaly: capture event received after transaction in terminal status
          await txClient.query(
            `INSERT INTO payment_events (
              tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
            ) VALUES ($1, $2, $3, $4, $5, 'ANOMALY_PENDING_REVIEW', $6, $7)`,
            [
              tenantId,
              currentTx.id,
              event.gatewayProvider,
              event.gatewayEventId,
              event.eventType,
              `Received PAYMENT_CAPTURED for transaction already in terminal status ${currentTx.status}`,
              JSON.stringify(event.rawPayload),
            ]
          );
          return { received: true, status: 'ANOMALY_PENDING_REVIEW', eventId: event.gatewayEventId };
        }

        // Currency integrity check: payload currency must match transaction currency
        if (event.currency && event.currency !== currentTx.currency) {
          await txClient.query(
            `INSERT INTO payment_events (
              tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
            ) VALUES ($1, $2, $3, $4, $5, 'ANOMALY_PENDING_REVIEW', $6, $7)`,
            [
              tenantId,
              currentTx.id,
              event.gatewayProvider,
              event.gatewayEventId,
              event.eventType,
              `Currency mismatch: Webhook currency ${event.currency} does not match transaction currency ${currentTx.currency}`,
              JSON.stringify(event.rawPayload),
            ]
          );
          return { received: true, status: 'ANOMALY_PENDING_REVIEW', eventId: event.gatewayEventId };
        }

        // Amount integrity check: payload amount must match recorded amount
        if (event.amountMinorUnits && event.amountMinorUnits !== BigInt(currentTx.amount_minor_units)) {
          await txClient.query(
            `INSERT INTO payment_events (
              tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
            ) VALUES ($1, $2, $3, $4, $5, 'ANOMALY_PENDING_REVIEW', $6, $7)`,
            [
              tenantId,
              currentTx.id,
              event.gatewayProvider,
              event.gatewayEventId,
              event.eventType,
              `Amount mismatch: Webhook amount ${event.amountMinorUnits} does not equal transaction amount ${currentTx.amount_minor_units}`,
              JSON.stringify(event.rawPayload),
            ]
          );
          return { received: true, status: 'ANOMALY_PENDING_REVIEW', eventId: event.gatewayEventId };
        }

        // Overpayment anomaly check if linked to a bill
        if (currentTx.bill_id) {
          const { rows: billCheckRows } = await txClient.query(
            `SELECT amount_due_minor_units, amount_paid_minor_units FROM bills WHERE id = $1 FOR UPDATE`,
            [currentTx.bill_id]
          );
          if (billCheckRows.length > 0) {
            const bCheck = billCheckRows[0];
            const prospectivePaid = BigInt(bCheck.amount_paid_minor_units) + BigInt(currentTx.amount_minor_units);
            if (prospectivePaid > BigInt(bCheck.amount_due_minor_units)) {
              await txClient.query(
                `INSERT INTO payment_events (
                  tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
                ) VALUES ($1, $2, $3, $4, $5, 'ANOMALY_PENDING_REVIEW', $6, $7)`,
                [
                  tenantId,
                  currentTx.id,
                  event.gatewayProvider,
                  event.gatewayEventId,
                  event.eventType,
                  `Overpayment anomaly: prospective payment (${prospectivePaid} paise) exceeds bill amount due (${bCheck.amount_due_minor_units} paise)`,
                  JSON.stringify(event.rawPayload),
                ]
              );
              return { received: true, status: 'ANOMALY_PENDING_REVIEW', eventId: event.gatewayEventId };
            }
          }
        }

        // Update payment transaction status to SUCCESSFUL
        await txClient.query(
          `UPDATE payment_transactions
           SET status = 'SUCCESSFUL',
               gateway_payment_id = COALESCE($1, gateway_payment_id),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [event.gatewayPaymentId || null, currentTx.id]
        );

        // Update associated Bill if present
        if (currentTx.bill_id) {
          const { rows: billRows } = await txClient.query(
            `SELECT * FROM bills WHERE id = $1 FOR UPDATE`,
            [currentTx.bill_id]
          );
          if (billRows.length > 0) {
            const b = billRows[0];
            const newPaid = BigInt(b.amount_paid_minor_units) + BigInt(currentTx.amount_minor_units);
            const isFull = newPaid >= BigInt(b.amount_due_minor_units);
            await txClient.query(
              `UPDATE bills
               SET amount_paid_minor_units = $1,
                   status = $2,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $3`,
              [newPaid.toString(), isFull ? 'PAID' : 'PARTIALLY_PAID', b.id]
            );
          }
        }

        // Coordinate with Double-Entry General Ledger: Post Balanced Journal Entry
        if (currentTx.payment_channel === 'DRIVER_DIGITAL_DIRECT') {
          // Direct-Fee Model: Debit 2050 (Due to Independent Collection Drivers), Credit 1040 (Accounts Receivable)
          const { rows: coaRows } = await txClient.query(
            `SELECT id, account_code FROM chart_of_accounts WHERE tenant_id = $1 AND account_code IN ('2050', '1040') AND is_active = TRUE`,
            [tenantId]
          );
          const coaMap = new Map<string, string>();
          coaRows.forEach((r) => coaMap.set(r.account_code, r.id));

          const driverPayableAccountId = coaMap.get('2050');
          const arAccountId = coaMap.get('1040');

          if (driverPayableAccountId && arAccountId) {
            const draft = await AccountingService.createJournalDraft(tenantId, {
              postingDate: new Date().toISOString().split('T')[0],
              businessEventType: 'DIRECT_DRIVER_DIGITAL_SETTLEMENT',
              businessEventId: currentTx.id,
              currency: currentTx.currency || 'INR',
              description: `Direct digital settlement to Driver for Receipt ${currentTx.receipt_number} [SIMULATED - NO MONEY TRANSFERRED]`,
              lines: [
                {
                  lineNumber: 1,
                  accountId: driverPayableAccountId,
                  entryType: 'DEBIT',
                  amountMinorUnits: currentTx.amount_minor_units,
                  currency: currentTx.currency || 'INR',
                  memo: `Direct driver settlement fee cleared (${currentTx.receipt_number})`,
                },
                {
                  lineNumber: 2,
                  accountId: arAccountId,
                  entryType: 'CREDIT',
                  amountMinorUnits: currentTx.amount_minor_units,
                  currency: currentTx.currency || 'INR',
                  memo: `Extinguish citizen AR for direct driver settlement (${currentTx.receipt_number})`,
                },
              ],
            });
            await AccountingService.postJournalEntry(tenantId, draft.id);
          }
        } else {
          // Scenario 2: Debit 1030 (Gateway Clearing), Credit 1040 (Accounts Receivable)
          const { rows: coaRows } = await txClient.query(
            `SELECT id, account_code FROM chart_of_accounts WHERE tenant_id = $1 AND account_code IN ('1030', '1040') AND is_active = TRUE`,
            [tenantId]
          );
          const coaMap = new Map<string, string>();
          coaRows.forEach((r) => coaMap.set(r.account_code, r.id));

          const clearingAccountId = coaMap.get('1030');
          const arAccountId = coaMap.get('1040');

          if (clearingAccountId && arAccountId) {
            const draft = await AccountingService.createJournalDraft(tenantId, {
              postingDate: new Date().toISOString().split('T')[0],
              businessEventType: 'PAYMENT_GATEWAY_SETTLEMENT',
              businessEventId: currentTx.id,
              currency: currentTx.currency || 'INR',
              description: `Online payment capture for Receipt ${currentTx.receipt_number}`,
              lines: [
                {
                  lineNumber: 1,
                  accountId: clearingAccountId,
                  entryType: 'DEBIT',
                  amountMinorUnits: currentTx.amount_minor_units,
                  currency: currentTx.currency || 'INR',
                  memo: `Gateway captured funds for Receipt ${currentTx.receipt_number}`,
                },
                {
                  lineNumber: 2,
                  accountId: arAccountId,
                  entryType: 'CREDIT',
                  amountMinorUnits: currentTx.amount_minor_units,
                  currency: currentTx.currency || 'INR',
                  memo: `Extinguish citizen AR for Receipt ${currentTx.receipt_number}`,
                },
              ],
            });
            await AccountingService.postJournalEntry(tenantId, draft.id);
          }
        }

        // Insert payment_events with PROCESSED status
        await txClient.query(
          `INSERT INTO payment_events (
            tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, event_payload
          ) VALUES ($1, $2, $3, $4, $5, 'PROCESSED', $6)`,
          [tenantId, currentTx.id, event.gatewayProvider, event.gatewayEventId, event.eventType, JSON.stringify(event.rawPayload)]
        );

        // Record immutable financial audit log
        await AccountingService.recordFinancialAuditLog(txClient, tenantId, {
          actorUserId: currentTx.citizen_user_id,
          actorRole: 'CITIZEN',
          action: 'PAYMENT_SETTLED',
          entityType: 'PAYMENT_TRANSACTION',
          entityId: currentTx.id,
          referenceNumber: currentTx.receipt_number,
          outcome: 'SUCCESS',
          metadata: {
            amountMinorUnits: currentTx.amount_minor_units,
            billId: currentTx.bill_id,
            gatewayPaymentId: event.gatewayPaymentId || null,
          },
        });

        return { received: true, status: 'PROCESSED', eventId: event.gatewayEventId, paymentStatus: 'SUCCESSFUL' };
      }

      // Handle PAYMENT_FAILED event
      if (event.eventType === 'PAYMENT_FAILED') {
        if (currentTx.status === 'SUCCESSFUL' || currentTx.status === 'REFUNDED') {
          // Anomaly: Failure received for already settled transaction
          await txClient.query(
            `INSERT INTO payment_events (
              tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
            ) VALUES ($1, $2, $3, $4, $5, 'ANOMALY_PENDING_REVIEW', $6, $7)`,
            [
              tenantId,
              currentTx.id,
              event.gatewayProvider,
              event.gatewayEventId,
              event.eventType,
              `Received PAYMENT_FAILED for transaction in status ${currentTx.status}`,
              JSON.stringify(event.rawPayload),
            ]
          );
          return { received: true, status: 'ANOMALY_PENDING_REVIEW', eventId: event.gatewayEventId };
        }

        await txClient.query(
          `UPDATE payment_transactions
           SET status = 'FAILED',
               failure_reason = $1,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [event.failureReason || 'Payment authorization failed at gateway.', currentTx.id]
        );

        await txClient.query(
          `INSERT INTO payment_events (
            tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, event_payload
          ) VALUES ($1, $2, $3, $4, $5, 'PROCESSED', $6)`,
          [tenantId, currentTx.id, event.gatewayProvider, event.gatewayEventId, event.eventType, JSON.stringify(event.rawPayload)]
        );

        return { received: true, status: 'PROCESSED', eventId: event.gatewayEventId, paymentStatus: 'FAILED' };
      }

      // Handle REFUND_PROCESSED event
      if (event.eventType === 'REFUND_PROCESSED') {
        if (currentTx.status !== 'SUCCESSFUL') {
          // Anomaly: Cannot refund non-successful payment
          await txClient.query(
            `INSERT INTO payment_events (
              tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, error_details, event_payload
            ) VALUES ($1, $2, $3, $4, $5, 'ANOMALY_PENDING_REVIEW', $6, $7)`,
            [
              tenantId,
              currentTx.id,
              event.gatewayProvider,
              event.gatewayEventId,
              event.eventType,
              `Received REFUND_PROCESSED for transaction in non-successful status ${currentTx.status}`,
              JSON.stringify(event.rawPayload),
            ]
          );
          return { received: true, status: 'ANOMALY_PENDING_REVIEW', eventId: event.gatewayEventId };
        }

        // Update transaction status to REFUNDED
        await txClient.query(
          `UPDATE payment_transactions
           SET status = 'REFUNDED',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [currentTx.id]
        );

        // Reopen Bill balance if associated
        if (currentTx.bill_id) {
          const { rows: billRows } = await txClient.query(`SELECT * FROM bills WHERE id = $1 FOR UPDATE`, [currentTx.bill_id]);
          if (billRows.length > 0) {
            const b = billRows[0];
            const diff = BigInt(b.amount_paid_minor_units) - BigInt(currentTx.amount_minor_units);
            const newPaid = diff < BigInt(0) ? BigInt(0) : diff;
            await txClient.query(
              `UPDATE bills
               SET amount_paid_minor_units = $1,
                   status = $2,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $3`,
              [newPaid.toString(), newPaid > BigInt(0) ? 'PARTIALLY_PAID' : 'UNPAID', b.id]
            );
          }
        }

        // Coordinate with Double-Entry Ledger: Compensating Entry
        // Scenario 4: Debit 1040 (AR), Credit 1030 (Gateway Clearing)
        const { rows: coaRows } = await txClient.query(
          `SELECT id, account_code FROM chart_of_accounts WHERE tenant_id = $1 AND account_code IN ('1030', '1040') AND is_active = TRUE`,
          [tenantId]
        );
        const coaMap = new Map<string, string>();
        coaRows.forEach((r) => coaMap.set(r.account_code, r.id));

        const clearingAccountId = coaMap.get('1030');
        const arAccountId = coaMap.get('1040');

        if (clearingAccountId && arAccountId) {
          const draft = await AccountingService.createJournalDraft(tenantId, {
            postingDate: new Date().toISOString().split('T')[0],
            businessEventType: 'PAYMENT_GATEWAY_REFUND',
            businessEventId: currentTx.id,
            currency: currentTx.currency || 'INR',
            description: `Compensating refund entry for Receipt ${currentTx.receipt_number}`,
            lines: [
              {
                lineNumber: 1,
                accountId: arAccountId,
                entryType: 'DEBIT',
                amountMinorUnits: currentTx.amount_minor_units,
                currency: currentTx.currency || 'INR',
                memo: `Reopen citizen AR for refund on Receipt ${currentTx.receipt_number}`,
              },
              {
                lineNumber: 2,
                accountId: clearingAccountId,
                entryType: 'CREDIT',
                amountMinorUnits: currentTx.amount_minor_units,
                currency: currentTx.currency || 'INR',
                memo: `Gateway refund remittance for Receipt ${currentTx.receipt_number}`,
              },
            ],
          });
          await AccountingService.postJournalEntry(tenantId, draft.id);
        }

        await txClient.query(
          `INSERT INTO payment_events (
            tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, event_payload
          ) VALUES ($1, $2, $3, $4, $5, 'PROCESSED', $6)`,
          [tenantId, currentTx.id, event.gatewayProvider, event.gatewayEventId, event.eventType, JSON.stringify(event.rawPayload)]
        );

        // Record financial audit trail
        await AccountingService.recordFinancialAuditLog(txClient, tenantId, {
          actorUserId: currentTx.citizen_user_id,
          actorRole: 'SYSTEM_GATEWAY_WEBHOOK',
          action: 'REFUND_PROCESSED',
          entityType: 'PAYMENT_TRANSACTION',
          entityId: currentTx.id,
          referenceNumber: currentTx.receipt_number,
          outcome: 'SUCCESS',
          metadata: {
            amountMinorUnits: currentTx.amount_minor_units,
            billId: currentTx.bill_id,
            gatewayEventId: event.gatewayEventId,
          },
        });

        return { received: true, status: 'PROCESSED', eventId: event.gatewayEventId, paymentStatus: 'REFUNDED' };
      }

      // Default fallback for other event types (e.g. PAYMENT_AUTHORIZED)
      await txClient.query(
        `INSERT INTO payment_events (
          tenant_id, payment_transaction_id, gateway_provider, gateway_event_id, event_type, processing_status, event_payload
        ) VALUES ($1, $2, $3, $4, $5, 'PROCESSED', $6)`,
        [tenantId, currentTx.id, event.gatewayProvider, event.gatewayEventId, event.eventType, JSON.stringify(event.rawPayload)]
      );

      return { received: true, status: 'PROCESSED', eventId: event.gatewayEventId };
    });
  }

  /**
   * Retrieves a single payment transaction by ID with object-level authorization and collection details.
   */
  public static async getPayment(
    tenantId: string,
    paymentId: string,
    requestingUserId: string,
    requestingRole: string
  ): Promise<any> {
    return withTenantTransaction(tenantId, async (client) => {
      const sql = `
        SELECT pt.*,
               b.bill_number,
               b.billing_period,
               b.amount_due_minor_units AS bill_amount_due,
               b.amount_paid_minor_units AS bill_amount_paid,
               p.property_identifier,
               p.address_line AS property_address,
               COALESCE(l.locality_name, l_prop.locality_name) AS assigned_route_name,
               COALESCE(u_driver.full_name, shift_info.driver_name) AS assigned_driver_name,
               COALESCE(shift_info.vehicle_label, shift_info.vehicle_registration) AS assigned_vehicle_identifier,
               COALESCE(shift_info.shift_date::text, b.billing_period_start::text) AS collection_date,
               dra.account_type AS driver_account_type,
               dra.account_identifier_masked AS driver_account_masked,
               dra.verification_status AS driver_account_status
        FROM payment_transactions pt
        LEFT JOIN bills b ON pt.bill_id = b.id
        LEFT JOIN properties p ON COALESCE(pt.property_id, b.property_id) = p.id
        LEFT JOIN localities l ON b.assigned_route_id = l.id
        LEFT JOIN localities l_prop ON p.locality_id = l_prop.id
        LEFT JOIN users u_driver ON COALESCE(pt.beneficiary_driver_user_id, b.assigned_driver_user_id) = u_driver.id
        LEFT JOIN driver_receiving_accounts dra ON pt.driver_receiving_account_id = dra.id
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
        WHERE pt.id = $1 AND pt.tenant_id = $2
      `;
      const { rows } = await client.query(sql, [paymentId, tenantId]);

      if (rows.length === 0) {
        throw new Error('PAYMENT_NOT_FOUND: Payment transaction does not exist.');
      }

      const payment = rows[0];

      // Scoped role authorization:
      // Drivers may access ONLY records where they are the assigned beneficiary
      if (requestingRole === 'COLLECTION_STAFF' || requestingRole === 'DRIVER') {
        if (payment.beneficiary_driver_user_id !== requestingUserId) {
          throw new Error('AUTH_FINANCIAL_ACCESS_FORBIDDEN: Drivers may only access their own authorized collection records.');
        }
      } else if (requestingRole === 'CITIZEN' && payment.citizen_user_id !== requestingUserId) {
        throw new Error('AUTH_FORBIDDEN_OBJECT_ACCESS: You are not authorized to view this payment transaction.');
      }

      return {
        ...payment,
        assignedDriverName: payment.assigned_driver_name || null,
        assignedRouteName: payment.assigned_route_name || null,
        assignedVehicleIdentifier: payment.assigned_vehicle_identifier || null,
        collectionDate: payment.collection_date || null,
      };
    });
  }

  /**
   * Lists bills eligible for a citizen with collection and driver assignment details.
   */
  public static async listCitizenBills(
    tenantId: string,
    citizenUserId: string,
    filters?: {
      billingPeriod?: string;
      status?: string;
      propertyId?: string;
    }
  ): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      let sql = `
        SELECT b.id, b.tenant_id, b.property_id, COALESCE(b.citizen_user_id, p.citizen_user_id) AS citizen_user_id,
               b.bill_number, b.billing_period, b.billing_period_start, b.billing_period_end, b.amount_due_minor_units,
               b.amount_paid_minor_units, b.status, b.due_date, b.assigned_route_id, b.assigned_driver_user_id,
               b.notes, b.is_demo, b.created_at, b.updated_at,
               p.property_identifier, p.address_line, p.property_type, p.is_active AS property_is_active,
               COALESCE(l.locality_name, l_prop.locality_name) AS assigned_route_name,
               COALESCE(u_driver.full_name, shift_info.driver_name) AS assigned_driver_name,
               COALESCE(shift_info.vehicle_label, shift_info.vehicle_registration) AS assigned_vehicle_identifier,
               COALESCE(shift_info.shift_date::text, b.billing_period_start::text) AS collection_date
        FROM bills b
        JOIN properties p ON b.property_id = p.id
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
        WHERE b.tenant_id = $1 AND (b.citizen_user_id = $2 OR p.citizen_user_id = $2)
      `;

      const params: any[] = [tenantId, citizenUserId];

      if (filters?.billingPeriod && filters.billingPeriod !== 'ALL') {
        params.push(filters.billingPeriod);
        sql += ` AND b.billing_period = $${params.length}`;
      }

      if (filters?.status && filters.status !== 'ALL') {
        params.push(filters.status);
        sql += ` AND b.status = $${params.length}`;
      }

      if (filters?.propertyId) {
        params.push(filters.propertyId);
        sql += ` AND b.property_id = $${params.length}`;
      }

      sql += ` ORDER BY b.due_date ASC`;

      const { rows } = await client.query(sql, params);

      return rows.map((b) => ({
        ...b,
        assignedDriverName: b.assigned_driver_name || null,
        assignedRouteName: b.assigned_route_name || null,
        assignedVehicleIdentifier: b.assigned_vehicle_identifier || null,
        collectionDate: b.collection_date || null,
      }));
    });
  }

  /**
   * Lists payment transactions for a citizen with collection and driver assignment details.
   */
  public static async listCitizenPayments(
    tenantId: string,
    citizenUserId: string
  ): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      const sql = `
        SELECT pt.*,
               b.bill_number,
               b.billing_period,
               b.amount_due_minor_units AS bill_amount_due,
               b.amount_paid_minor_units AS bill_amount_paid,
               p.property_identifier,
               p.address_line AS property_address,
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
        WHERE pt.tenant_id = $1 AND pt.citizen_user_id = $2
        ORDER BY pt.created_at DESC
      `;
      const { rows } = await client.query(sql, [tenantId, citizenUserId]);

      return rows.map((p) => ({
        ...p,
        assignedDriverName: p.assigned_driver_name || null,
        assignedRouteName: p.assigned_route_name || null,
        assignedVehicleIdentifier: p.assigned_vehicle_identifier || null,
        collectionDate: p.collection_date || null,
      }));
    });
  }

  /**
   * Simulates a payment outcome (SUCCESS, FAILURE, PENDING) in the local sandbox.
   * Strictly verifies MOCK_GATEWAY configuration, tenant isolation, and user authorization.
   * Dispatches authentic HMAC-signed mock webhooks through handleWebhook so that
   * the full production verification, deduplication, row-locking, and ledger posting occur.
   */
  public static async simulateSandboxOutcome(
    citizenUserId: string,
    tenantId: string,
    userRole: string,
    input: SimulateSandboxOutcomeInput
  ): Promise<SimulateSandboxOutcomeResult> {
    // 1. Safety invariant: Simulation is strictly prohibited outside MOCK_GATEWAY provider
    if (config.payments.defaultGatewayProvider !== 'MOCK_GATEWAY') {
      throw new Error('FORBIDDEN_SANDBOX: Payment simulation is strictly restricted to MOCK_GATEWAY provider in local development.');
    }

    // 2. Fetch transaction and verify within tenant context
    const tx = await withTenantTransaction(tenantId, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM payment_transactions WHERE id = $1 AND tenant_id = $2`,
        [input.paymentTransactionId, tenantId]
      );
      if (rows.length === 0) {
        throw new Error('PAYMENT_NOT_FOUND: Payment transaction does not exist.');
      }
      return rows[0];
    });

    // 3. User authorization check
    if (userRole === 'CITIZEN' && tx.citizen_user_id !== citizenUserId) {
      throw new Error('AUTH_FORBIDDEN_SIMULATION: You are not authorized to simulate payment for this transaction.');
    }
    if ((userRole === 'DRIVER' || userRole === 'COLLECTION_STAFF') && tx.beneficiary_driver_user_id !== citizenUserId) {
      throw new Error('AUTH_FORBIDDEN_SIMULATION: Drivers may only simulate payments for their own assigned collections.');
    }

    // 4. Pre-condition and idempotency checks
    if (tx.status === 'SUCCESSFUL') {
      if (input.outcome === 'SUCCESS' || input.outcome === 'DUPLICATE_NOTIFICATION') {
        const enriched = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);
        return {
          paymentTransaction: enriched,
          simulationOutcome: input.outcome,
          status: input.outcome === 'DUPLICATE_NOTIFICATION' ? 'SUCCESSFUL' : 'ALREADY_COMPLETED',
          message:
            input.outcome === 'DUPLICATE_NOTIFICATION'
              ? 'Duplicate webhook callback ignored: payment already settled and verified.'
              : 'Payment was already verified and completed. Ledger entries are already posted.',
          isSimulated: true,
        };
      }
      throw new Error(`PAYMENT_ALREADY_COMPLETED: Cannot simulate ${input.outcome} on a successfully settled payment.`);
    }

    if (tx.status === 'FAILED') {
      if (input.outcome === 'FAILURE') {
        const enriched = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);
        return {
          paymentTransaction: enriched,
          simulationOutcome: 'FAILURE',
          status: 'ALREADY_FAILED',
          message: 'Payment has already failed.',
          isSimulated: true,
        };
      }
      throw new Error(`PAYMENT_ALREADY_FAILED: Cannot simulate ${input.outcome} on a transaction that has already failed.`);
    }

    // 5. Execute simulation by outcome
    if (input.outcome === 'PENDING') {
      const enriched = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);
      return {
        paymentTransaction: enriched,
        simulationOutcome: 'PENDING',
        status: 'PENDING',
        message: 'Payment is currently pending gateway authorization/processing.',
        isSimulated: true,
      };
    }

    if (input.outcome === 'SUCCESS') {
      const gatewayPaymentId = `mock_pay_${crypto.randomBytes(8).toString('hex')}`;
      const payload = {
        event: 'payment.captured',
        event_id: `evt_sim_${crypto.randomBytes(8).toString('hex')}`,
        order_id: tx.gateway_order_id,
        payment_id: gatewayPaymentId,
        amount: tx.amount_minor_units.toString(),
        currency: tx.currency || 'INR',
        payload: {
          payment: {
            entity: {
              id: gatewayPaymentId,
              order_id: tx.gateway_order_id,
              amount: tx.amount_minor_units.toString(),
              currency: tx.currency || 'INR',
              status: 'captured',
              method: tx.payment_method || 'card',
              notes: {
                billId: tx.bill_id || '',
                isSimulated: 'true',
              },
            },
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = MockPaymentGatewayAdapter.generateWebhookSignature(
        rawBody,
        config.payments.mockWebhookSecret
      );

      const headers: Record<string, string> = {
        'x-mock-signature': signature,
        'x-gateway-event-id': payload.event_id,
        'content-type': 'application/json',
      };

      const webhookResult = await this.handleWebhook('MOCK_GATEWAY', rawBody, headers);
      const updatedTx = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);

      return {
        paymentTransaction: updatedTx,
        webhookResult,
        simulationOutcome: 'SUCCESS',
        status: webhookResult.status,
        message: 'Mock payment captured successfully. Bill marked PAID and double-entry ledger entries recorded.',
        isSimulated: true,
      };
    }

    if (input.outcome === 'FAILURE') {
      const failureReason = input.failureReason || 'SIMULATED_DECLINE: Simulated payment declined by mock sandbox bank.';
      const gatewayPaymentId = `mock_pay_fail_${crypto.randomBytes(8).toString('hex')}`;
      const payload = {
        event: 'payment.failed',
        event_id: `evt_sim_fail_${crypto.randomBytes(8).toString('hex')}`,
        order_id: tx.gateway_order_id,
        payment_id: gatewayPaymentId,
        amount: tx.amount_minor_units.toString(),
        currency: tx.currency || 'INR',
        failure_reason: failureReason,
        payload: {
          payment: {
            entity: {
              id: gatewayPaymentId,
              order_id: tx.gateway_order_id,
              amount: tx.amount_minor_units.toString(),
              currency: tx.currency || 'INR',
              status: 'failed',
              error_description: failureReason,
              failure_reason: failureReason,
            },
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = MockPaymentGatewayAdapter.generateWebhookSignature(
        rawBody,
        config.payments.mockWebhookSecret
      );

      const headers: Record<string, string> = {
        'x-mock-signature': signature,
        'x-gateway-event-id': payload.event_id,
        'content-type': 'application/json',
      };

      const webhookResult = await this.handleWebhook('MOCK_GATEWAY', rawBody, headers);
      const updatedTx = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);

      return {
        paymentTransaction: updatedTx,
        webhookResult,
        simulationOutcome: 'FAILURE',
        status: webhookResult.status,
        message: `Mock payment failed as simulated: ${failureReason}. Bill remains unpaid.`,
        isSimulated: true,
      };
    }

    if (input.outcome === 'CANCELLED') {
      const failureReason = input.failureReason || 'USER_CANCELLED: Citizen cancelled checkout session.';
      const gatewayPaymentId = `mock_pay_cancel_${crypto.randomBytes(8).toString('hex')}`;
      const payload = {
        event: 'payment.failed',
        event_id: `evt_sim_cancel_${crypto.randomBytes(8).toString('hex')}`,
        order_id: tx.gateway_order_id,
        payment_id: gatewayPaymentId,
        amount: tx.amount_minor_units.toString(),
        currency: tx.currency || 'INR',
        failure_reason: failureReason,
        payload: {
          payment: {
            entity: {
              id: gatewayPaymentId,
              order_id: tx.gateway_order_id,
              amount: tx.amount_minor_units.toString(),
              currency: tx.currency || 'INR',
              status: 'failed',
              error_description: failureReason,
              failure_reason: failureReason,
            },
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = MockPaymentGatewayAdapter.generateWebhookSignature(
        rawBody,
        config.payments.mockWebhookSecret
      );

      const headers: Record<string, string> = {
        'x-mock-signature': signature,
        'x-gateway-event-id': payload.event_id,
        'content-type': 'application/json',
      };

      const webhookResult = await this.handleWebhook('MOCK_GATEWAY', rawBody, headers);
      const updatedTx = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);

      return {
        paymentTransaction: updatedTx,
        webhookResult,
        simulationOutcome: 'CANCELLED',
        status: 'CANCELLED',
        message: 'Payment was cancelled by citizen. Bill remains unpaid and can be retried safely.',
        isSimulated: true,
      };
    }

    if (input.outcome === 'TIMEOUT') {
      const failureReason = input.failureReason || 'GATEWAY_TIMEOUT: Bank payment gateway timed out before authorization.';
      const gatewayPaymentId = `mock_pay_timeout_${crypto.randomBytes(8).toString('hex')}`;
      const payload = {
        event: 'payment.failed',
        event_id: `evt_sim_timeout_${crypto.randomBytes(8).toString('hex')}`,
        order_id: tx.gateway_order_id,
        payment_id: gatewayPaymentId,
        amount: tx.amount_minor_units.toString(),
        currency: tx.currency || 'INR',
        failure_reason: failureReason,
        payload: {
          payment: {
            entity: {
              id: gatewayPaymentId,
              order_id: tx.gateway_order_id,
              amount: tx.amount_minor_units.toString(),
              currency: tx.currency || 'INR',
              status: 'failed',
              error_description: failureReason,
              failure_reason: failureReason,
            },
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = MockPaymentGatewayAdapter.generateWebhookSignature(
        rawBody,
        config.payments.mockWebhookSecret
      );

      const headers: Record<string, string> = {
        'x-mock-signature': signature,
        'x-gateway-event-id': payload.event_id,
        'content-type': 'application/json',
      };

      const webhookResult = await this.handleWebhook('MOCK_GATEWAY', rawBody, headers);
      const updatedTx = await this.getPayment(tenantId, tx.id, citizenUserId, userRole);

      return {
        paymentTransaction: updatedTx,
        webhookResult,
        simulationOutcome: 'TIMEOUT',
        status: 'TIMEOUT',
        message: 'Payment timed out at gateway. Bill remains unpaid and can be retried safely.',
        isSimulated: true,
      };
    }

    if (input.outcome === 'DUPLICATE_NOTIFICATION') {
      let activeTx = tx;
      if (activeTx.status !== 'SUCCESSFUL') {
        const settleRes = await this.simulateSandboxOutcome(citizenUserId, tenantId, userRole, {
          paymentTransactionId: input.paymentTransactionId,
          outcome: 'SUCCESS',
        });
        activeTx = settleRes.paymentTransaction;
      }

      const gatewayPaymentId = activeTx.gateway_payment_id || `mock_pay_${crypto.randomBytes(8).toString('hex')}`;
      const duplicateEventId = `evt_dup_${crypto.randomBytes(8).toString('hex')}`;
      const payload = {
        event: 'payment.captured',
        event_id: duplicateEventId,
        order_id: activeTx.gateway_order_id,
        payment_id: gatewayPaymentId,
        amount: activeTx.amount_minor_units.toString(),
        currency: activeTx.currency || 'INR',
        payload: {
          payment: {
            entity: {
              id: gatewayPaymentId,
              order_id: activeTx.gateway_order_id,
              amount: activeTx.amount_minor_units.toString(),
              currency: activeTx.currency || 'INR',
              status: 'captured',
            },
          },
        },
      };

      const rawBody = JSON.stringify(payload);
      const signature = MockPaymentGatewayAdapter.generateWebhookSignature(
        rawBody,
        config.payments.mockWebhookSecret
      );

      const headers: Record<string, string> = {
        'x-mock-signature': signature,
        'x-gateway-event-id': payload.event_id,
        'content-type': 'application/json',
      };

      await this.handleWebhook('MOCK_GATEWAY', rawBody, headers);
      const dupResult = await this.handleWebhook('MOCK_GATEWAY', rawBody, headers);
      const updatedTx = await this.getPayment(tenantId, activeTx.id, citizenUserId, userRole);

      return {
        paymentTransaction: updatedTx,
        webhookResult: dupResult,
        simulationOutcome: 'DUPLICATE_NOTIFICATION',
        status: dupResult.status,
        message: 'Duplicate webhook notification processed safely: duplicate ignored and bill was not double-credited.',
        isSimulated: true,
      };
    }

    throw new Error(`UNSUPPORTED_SIMULATION_OUTCOME: Unsupported sandbox outcome ${input.outcome}`);
  }
}

