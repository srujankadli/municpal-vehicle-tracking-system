import crypto from 'crypto';
import { withTenantTransaction } from '../db/pool';
import { AccountingService } from './accounting.service';
import { config } from '../config';

export type CashVerificationStatus =
  | 'REPORTED_PENDING_ACK'
  | 'ACKNOWLEDGED_BY_CITIZEN'
  | 'SUPERVISOR_VERIFIED'
  | 'CASH_DISPUTED'
  | 'REVERSED';

export interface RecordCashCollectionInput {
  billId: string;
  amountMinorUnits: bigint | string | number;
  verificationMethod?: 'CITIZEN_OTP' | 'CITIZEN_PORTAL_CONFIRM' | 'SUPERVISOR_PHYSICAL_STUB';
  notes?: string;
}

export class CashPaymentService {
  /**
   * Hashes an OTP with a transaction-specific salt.
   */
  public static hashOtp(otp: string, salt: string): string {
    return crypto.createHash('sha256').update(`${salt}:${otp.trim()}`).digest('hex');
  }

  /**
   * 1. Assigned Driver records a doorstep physical cash collection against an authorized bill.
   * Generates a unique collection reference and a short-lived 6-digit challenge OTP for citizen verification.
   */
  public static async recordCashCollection(
    tenantId: string,
    driverUserId: string,
    driverRole: string,
    input: RecordCashCollectionInput
  ): Promise<{
    acknowledgementId: string;
    paymentTransactionId: string;
    collectionReference: string;
    challengeOtp?: string; // Plaintext OTP for delivery to citizen (simulated SMS / portal notification in mock mode only)
    expiresAt: string;
    status: CashVerificationStatus;
    demoNotice?: string;
  }> {
    const allowedDriverRoles = ['COLLECTION_STAFF', 'DRIVER', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!allowedDriverRoles.includes(driverRole)) {
      throw new Error('AUTH_FORBIDDEN: Only authorized collection drivers can record cash collections.');
    }

    // 0. Server-side feature flag enforcement
    if (!config.policies.doorstepCashEnabled) {
      throw new Error('FEATURE_DISABLED: Doorstep cash collection is deactivated in municipal policy configuration.');
    }

    const amountMinor = BigInt(input.amountMinorUnits);
    if (amountMinor <= BigInt(0)) {
      throw new Error('INVALID_AMOUNT: Cash collection amount must be strictly greater than zero.');
    }

    const verificationMethod = input.verificationMethod || 'CITIZEN_OTP';

    return withTenantTransaction(tenantId, async (client) => {
      // 1. Enforce driver-level rate-limiting and burst protection (serialized via driver user lock)
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [driverUserId]);

      const { rows: recentDriverAcks } = await client.query(
        `SELECT id, collection_reference, created_at
         FROM cash_collection_acknowledgements
         WHERE tenant_id = $1 AND driver_user_id = $2
         ORDER BY created_at DESC
         LIMIT 1`,
        [tenantId, driverUserId]
      );

      if (recentDriverAcks.length > 0) {
        const latestDriverAck = recentDriverAcks[0];
        const elapsedDriverSec = (Date.now() - new Date(latestDriverAck.created_at).getTime()) / 1000;
        if (elapsedDriverSec < 2) {
          throw new Error(
            `DRIVER_RATE_LIMIT_EXCEEDED: Driver rate limit reached. Please wait ${Math.ceil(2 - elapsedDriverSec)} seconds before recording another collection.`
          );
        }
      }

      // Cap active pending unacknowledged collections per driver to prevent unmonitored flood
      const { rows: pendingCountRows } = await client.query(
        `SELECT COUNT(*)::int AS pending_count
         FROM cash_collection_acknowledgements
         WHERE tenant_id = $1 AND driver_user_id = $2 AND verification_status = 'REPORTED_PENDING_ACK'
           AND otp_expires_at > CURRENT_TIMESTAMP`,
        [tenantId, driverUserId]
      );
      if ((pendingCountRows[0]?.pending_count || 0) >= 5) {
        throw new Error(
          'DRIVER_RATE_LIMIT_EXCEEDED: Maximum pending unacknowledged cash challenges reached (5). Await citizen confirmation before recording further cash collections.'
        );
      }

      // 2. Fetch bill and property with verification of driver assignment
      const { rows: billRows } = await client.query(
        `SELECT b.*, p.citizen_user_id AS property_owner_id, p.locality_id AS property_locality_id,
                p.property_identifier, p.address_line
         FROM bills b
         JOIN properties p ON b.property_id = p.id
         WHERE b.id = $1 AND b.tenant_id = $2
         FOR UPDATE`,
        [input.billId, tenantId]
      );

      if (billRows.length === 0) {
        throw new Error('BILL_NOT_FOUND: Requested bill does not exist within this municipality.');
      }

      const bill = billRows[0];

      if (bill.status === 'PAID') {
        throw new Error('BILL_ALREADY_PAID: This bill has already been fully settled.');
      }

      if (bill.status === 'CANCELLED') {
        throw new Error('BILL_CANCELLED: This bill has been cancelled and cannot accept payments.');
      }

      // Check outstanding balance
      const outstanding = BigInt(bill.amount_due_minor_units) - BigInt(bill.amount_paid_minor_units);
      if (amountMinor > outstanding) {
        throw new Error(`OVERPAYMENT_NOT_PERMITTED: Amount (${amountMinor} paise) exceeds outstanding balance (${outstanding} paise).`);
      }

      // 2. Concurrency-safe duplicate-challenge and rate-limiting protection
      const { rows: activeChallenges } = await client.query(
        `SELECT id, collection_reference, otp_expires_at, created_at, verification_status
         FROM cash_collection_acknowledgements
         WHERE tenant_id = $1 AND bill_id = $2
           AND (
             verification_status = 'REPORTED_PENDING_ACK'
             OR created_at > (CURRENT_TIMESTAMP - INTERVAL '30 seconds')
           )
         ORDER BY created_at DESC
         FOR UPDATE`,
        [tenantId, input.billId]
      );

      if (activeChallenges.length > 0) {
        const latest = activeChallenges[0];
        if (latest.verification_status === 'REPORTED_PENDING_ACK' && new Date(latest.otp_expires_at) > new Date()) {
          throw new Error(
            `DUPLICATE_CHALLENGE_ACTIVE: An active cash collection challenge (${latest.collection_reference}) is already pending citizen acknowledgement for this bill.`
          );
        }
        const elapsedSec = (Date.now() - new Date(latest.created_at).getTime()) / 1000;
        if (elapsedSec < 30) {
          throw new Error(
            `CASH_COLLECTION_RATE_LIMIT_EXCEEDED: Please wait ${Math.ceil(30 - elapsedSec)} seconds before creating another cash collection challenge for this bill.`
          );
        }
      }

      // 3. Enforce strict driver operational authorization
      // Driver must be assigned to this bill OR have an active shift in the property's locality
      const isDirectlyAssigned = bill.assigned_driver_user_id === driverUserId;
      let hasActiveShiftInLocality = false;

      if (!isDirectlyAssigned) {
        const { rows: shiftRows } = await client.query(
          `SELECT id FROM vehicle_shifts
           WHERE tenant_id = $1 AND driver_user_id = $2 AND locality_id = $3 AND shift_status IN ('ACTIVE', 'PLANNED')
           LIMIT 1`,
          [tenantId, driverUserId, bill.property_locality_id]
        );
        hasActiveShiftInLocality = shiftRows.length > 0;
      }

      const isPrivilegedAdmin = driverRole === 'MUNICIPAL_ADMIN' || driverRole === 'SUPER_ADMIN';
      if (!isDirectlyAssigned && !hasActiveShiftInLocality && !isPrivilegedAdmin) {
        throw new Error('AUTH_FORBIDDEN_COLLECTION: You are not authorized to collect cash for this property or route.');
      }

      // 3. Generate unique collection reference
      const { rows: tenantRows } = await client.query(`SELECT slug FROM tenants WHERE id = $1`, [tenantId]);
      const tenantSlug = tenantRows[0]?.slug?.toUpperCase().slice(0, 4) || 'MUNI';
      const year = new Date().getFullYear();
      const randomSuffix = crypto.randomBytes(4).toString('hex').toUpperCase();
      const collectionReference = `CASH-${tenantSlug}-${year}-${randomSuffix}`;

      // 4. Generate 6-digit OTP challenge (short-lived, 15 min expiry)
      const challengeOtp = Math.floor(100000 + Math.random() * 900000).toString();
      const salt = crypto.randomBytes(16).toString('hex');
      const otpHash = this.hashOtp(challengeOtp, salt);
      const expiresAtDate = new Date(Date.now() + 15 * 60 * 1000); // 15 mins

      // 5. Insert payment_transactions in PENDING status with cash tracking
      const citizenTargetUserId = bill.citizen_user_id || bill.property_owner_id;
      if (!citizenTargetUserId) {
        throw new Error('CITIZEN_NOT_LINKED: Bill must be linked to a registered citizen to accept cash verification.');
      }

      const { rows: txRows } = await client.query(
        `INSERT INTO payment_transactions (
          tenant_id, bill_id, property_id, citizen_user_id, beneficiary_driver_user_id,
          payment_method, payment_channel, cash_status, amount_minor_units, currency,
          status, receipt_number, is_demo
        ) VALUES ($1, $2, $3, $4, $5, 'DOORSTEP_CASH', 'DRIVER_DOORSTEP_CASH', 'REPORTED_PENDING_ACK', $6, 'INR', 'PENDING', $7, TRUE)
        RETURNING *`,
        [
          tenantId,
          bill.id,
          bill.property_id,
          citizenTargetUserId,
          driverUserId,
          amountMinor.toString(),
          collectionReference,
        ]
      );
      const tx = txRows[0];

      // 6. Insert cash_collection_acknowledgements
      const { rows: ackRows } = await client.query(
        `INSERT INTO cash_collection_acknowledgements (
          tenant_id, payment_transaction_id, bill_id, driver_user_id, citizen_user_id,
          amount_minor_units, collection_reference, verification_method,
          otp_hash, otp_expires_at, verification_status, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'REPORTED_PENDING_ACK', TRUE)
        RETURNING *`,
        [
          tenantId,
          tx.id,
          bill.id,
          driverUserId,
          citizenTargetUserId,
          amountMinor.toString(),
          collectionReference,
          verificationMethod,
          `${salt}:${otpHash}`,
          expiresAtDate.toISOString(),
        ]
      );
      const ack = ackRows[0];

      // 7. Audit log
      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: driverUserId,
        actorRole: driverRole,
        action: 'CASH_COLLECTION_REPORTED',
        entityType: 'CASH_COLLECTION',
        entityId: ack.id,
        referenceNumber: collectionReference,
        outcome: 'SUCCESS',
        metadata: {
          billId: bill.id,
          amountMinorUnits: amountMinor.toString(),
          driverUserId,
          citizenUserId: citizenTargetUserId,
          verificationMethod,
        },
      });

      const isProduction = config.env === 'production';
      return {
        acknowledgementId: ack.id,
        paymentTransactionId: tx.id,
        collectionReference,
        ...(isProduction
          ? {}
          : {
              challengeOtp,
              demoNotice:
                'DEMO_ONLY_MOCK_OTP: In live production, raw challengeOtp must be dispatched via SMS/WhatsApp and NEVER returned in HTTP responses.',
            }),
        expiresAt: expiresAtDate.toISOString(),
        status: 'REPORTED_PENDING_ACK',
      };
    });
  }

  /**
   * 2. Driver submits the citizen's OTP to confirm cash collection handover.
   * Atomically verifies OTP, settles bill, and posts balanced double-entry ledger entry.
   */
  public static async confirmCashWithOtp(
    tenantId: string,
    driverUserId: string,
    collectionReference: string,
    submittedOtp: string
  ): Promise<{ status: CashVerificationStatus; receiptNumber: string; amountMinorUnits: string }> {
    return withTenantTransaction(tenantId, async (client) => {
      // 1. Lock acknowledgement record
      const { rows: ackRows } = await client.query(
        `SELECT a.*, pt.id AS tx_id, pt.amount_minor_units, pt.status AS tx_status,
                b.amount_due_minor_units, b.amount_paid_minor_units, b.bill_number
         FROM cash_collection_acknowledgements a
         JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
         JOIN bills b ON a.bill_id = b.id
         WHERE a.collection_reference = $1 AND a.tenant_id = $2
         FOR UPDATE`,
        [collectionReference, tenantId]
      );

      if (ackRows.length === 0) {
        throw new Error('COLLECTION_NOT_FOUND: Cash collection reference not found.');
      }

      const ack = ackRows[0];

      if (ack.driver_user_id !== driverUserId) {
        throw new Error('AUTH_FORBIDDEN_DRIVER_MISMATCH: Only the recording driver can submit the verification OTP.');
      }

      if (ack.verification_status !== 'REPORTED_PENDING_ACK') {
        throw new Error(`INVALID_COLLECTION_STATUS: Cannot verify cash collection in status ${ack.verification_status}.`);
      }

      // 2. Check rate limit / brute-force attempts
      if (ack.otp_attempts >= ack.max_attempts) {
        throw new Error('OTP_MAX_ATTEMPTS_EXCEEDED: Maximum verification attempts exceeded. Re-initiate collection or request supervisor audit.');
      }

      // Check expiration
      if (new Date(ack.otp_expires_at) < new Date()) {
        throw new Error('OTP_EXPIRED: The verification code has expired. Request a new collection entry.');
      }

      // Check OTP match
      const [salt, expectedHash] = (ack.otp_hash || '').split(':');
      const computedHash = this.hashOtp(submittedOtp, salt);

      if (computedHash !== expectedHash) {
        // Increment attempts
        await client.query(
          `UPDATE cash_collection_acknowledgements
           SET otp_attempts = otp_attempts + 1, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [ack.id]
        );
        const remaining = ack.max_attempts - (ack.otp_attempts + 1);
        throw new Error(`INVALID_OTP: Incorrect verification code. ${remaining} attempts remaining.`);
      }

      // 3. OTP Validated — Execute Atomic Settlement
      const amount = BigInt(ack.amount_minor_units);

      // Transition acknowledgement
      await client.query(
        `UPDATE cash_collection_acknowledgements
         SET verification_status = 'ACKNOWLEDGED_BY_CITIZEN',
             acknowledged_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [ack.id]
      );

      // Transition payment transaction
      await client.query(
        `UPDATE payment_transactions
         SET status = 'SUCCESSFUL',
             cash_status = 'ACKNOWLEDGED_BY_CITIZEN',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [ack.tx_id]
      );

      // Update bill
      const newPaid = BigInt(ack.amount_paid_minor_units) + amount;
      const isFull = newPaid >= BigInt(ack.amount_due_minor_units);
      await client.query(
        `UPDATE bills
         SET amount_paid_minor_units = $1,
             status = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [newPaid.toString(), isFull ? 'PAID' : 'PARTIALLY_PAID', ack.bill_id]
      );

      // 4. Coordinate with Double-Entry Ledger under Approved Direct-Fee Model
      // Line 1: Debit 2050 (Due to Independent Collection Drivers)
      // Line 2: Credit 1040 (Citizen Accounts Receivable)
      const { rows: coaRows } = await client.query(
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
          businessEventType: 'DRIVER_CASH_COLLECTION_SETTLED',
          businessEventId: ack.tx_id,
          currency: 'INR',
          description: `Direct driver cash collection acknowledged for Bill ${ack.bill_number} (Ref ${ack.collection_reference}) [SIMULATED - NO MONEY TRANSFERRED]`,
          lines: [
            {
              lineNumber: 1,
              accountId: driverPayableAccountId,
              entryType: 'DEBIT',
              amountMinorUnits: amount.toString(),
              currency: 'INR',
              memo: `Direct cash settlement clear driver fee payable (${ack.collection_reference})`,
            },
            {
              lineNumber: 2,
              accountId: arAccountId,
              entryType: 'CREDIT',
              amountMinorUnits: amount.toString(),
              currency: 'INR',
              memo: `Extinguish citizen AR for direct cash collection (${ack.collection_reference})`,
            },
          ],
        });
        await AccountingService.postJournalEntry(tenantId, draft.id, driverUserId);
      }

      // Record audit log
      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: driverUserId,
        actorRole: 'COLLECTION_STAFF',
        action: 'CASH_PAYMENT_ACKNOWLEDGED',
        entityType: 'PAYMENT_TRANSACTION',
        entityId: ack.tx_id,
        referenceNumber: ack.collection_reference,
        outcome: 'SUCCESS',
        metadata: {
          billId: ack.bill_id,
          amountMinorUnits: amount.toString(),
          verificationMethod: 'CITIZEN_OTP',
        },
      });

      return {
        status: 'ACKNOWLEDGED_BY_CITIZEN',
        receiptNumber: ack.collection_reference,
        amountMinorUnits: amount.toString(),
      };
    });
  }

  /**
   * 3. Citizen acknowledges physical cash payment directly from the Citizen Portal.
   */
  public static async confirmCashByCitizen(
    tenantId: string,
    citizenUserId: string,
    collectionReference: string
  ): Promise<{ status: CashVerificationStatus; receiptNumber: string }> {
    return withTenantTransaction(tenantId, async (client) => {
      const { rows: ackRows } = await client.query(
        `SELECT a.*, pt.id AS tx_id, pt.amount_minor_units,
                b.amount_due_minor_units, b.amount_paid_minor_units, b.bill_number
         FROM cash_collection_acknowledgements a
         JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
         JOIN bills b ON a.bill_id = b.id
         WHERE a.collection_reference = $1 AND a.tenant_id = $2
         FOR UPDATE`,
        [collectionReference, tenantId]
      );

      if (ackRows.length === 0) {
        throw new Error('COLLECTION_NOT_FOUND: Cash collection reference not found.');
      }

      const ack = ackRows[0];
      if (ack.citizen_user_id !== citizenUserId) {
        throw new Error('AUTH_FORBIDDEN_CITIZEN_MISMATCH: You are not authorized to confirm this cash collection.');
      }

      if (ack.verification_status !== 'REPORTED_PENDING_ACK') {
        throw new Error(`INVALID_COLLECTION_STATUS: Cannot acknowledge collection in status ${ack.verification_status}.`);
      }

      const amount = BigInt(ack.amount_minor_units);

      // Transition acknowledgement
      await client.query(
        `UPDATE cash_collection_acknowledgements
         SET verification_status = 'ACKNOWLEDGED_BY_CITIZEN',
             verification_method = 'CITIZEN_PORTAL_CONFIRM',
             acknowledged_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [ack.id]
      );

      // Transition payment transaction
      await client.query(
        `UPDATE payment_transactions
         SET status = 'SUCCESSFUL',
             cash_status = 'ACKNOWLEDGED_BY_CITIZEN',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [ack.tx_id]
      );

      // Update bill
      const newPaid = BigInt(ack.amount_paid_minor_units) + amount;
      const isFull = newPaid >= BigInt(ack.amount_due_minor_units);
      await client.query(
        `UPDATE bills
         SET amount_paid_minor_units = $1,
             status = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [newPaid.toString(), isFull ? 'PAID' : 'PARTIALLY_PAID', ack.bill_id]
      );

      // Post Balanced Journal Entry (Direct-Fee Model)
      const { rows: coaRows } = await client.query(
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
          businessEventType: 'DRIVER_CASH_COLLECTION_SETTLED',
          businessEventId: ack.tx_id,
          currency: 'INR',
          description: `Direct driver cash payment confirmed by citizen on portal for Bill ${ack.bill_number} (${ack.collection_reference})`,
          lines: [
            {
              lineNumber: 1,
              accountId: driverPayableAccountId,
              entryType: 'DEBIT',
              amountMinorUnits: amount.toString(),
              currency: 'INR',
              memo: `Citizen portal confirmed direct driver cash payment (${ack.collection_reference})`,
            },
            {
              lineNumber: 2,
              accountId: arAccountId,
              entryType: 'CREDIT',
              amountMinorUnits: amount.toString(),
              currency: 'INR',
              memo: `Extinguish citizen AR for direct cash payment (${ack.collection_reference})`,
            },
          ],
        });
        await AccountingService.postJournalEntry(tenantId, draft.id, citizenUserId);
      }

      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: citizenUserId,
        actorRole: 'CITIZEN',
        action: 'CASH_PAYMENT_ACKNOWLEDGED_BY_CITIZEN',
        entityType: 'PAYMENT_TRANSACTION',
        entityId: ack.tx_id,
        referenceNumber: ack.collection_reference,
        outcome: 'SUCCESS',
        metadata: {
          billId: ack.bill_id,
          amountMinorUnits: amount.toString(),
        },
      });

      return {
        status: 'ACKNOWLEDGED_BY_CITIZEN',
        receiptNumber: ack.collection_reference,
      };
    });
  }

  /**
   * 4. Citizen disputes a reported cash collection.
   */
  public static async disputeCashByCitizen(
    tenantId: string,
    citizenUserId: string,
    collectionReference: string,
    disputeReason: string
  ): Promise<{ status: CashVerificationStatus }> {
    if (!disputeReason || disputeReason.trim().length < 5) {
      throw new Error('DISPUTE_REASON_REQUIRED: A descriptive dispute reason of at least 5 characters is required.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: ackRows } = await client.query(
        `SELECT a.*, pt.id AS tx_id
         FROM cash_collection_acknowledgements a
         JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
         WHERE a.collection_reference = $1 AND a.tenant_id = $2
         FOR UPDATE`,
        [collectionReference, tenantId]
      );

      if (ackRows.length === 0) {
        throw new Error('COLLECTION_NOT_FOUND: Cash collection reference not found.');
      }

      const ack = ackRows[0];
      if (ack.citizen_user_id !== citizenUserId) {
        throw new Error('AUTH_FORBIDDEN_CITIZEN_MISMATCH: You are not authorized to dispute this collection.');
      }

      if (ack.verification_status === 'REVERSED') {
        throw new Error('ALREADY_REVERSED: This collection has already been reversed.');
      }

      // Mark as CASH_DISPUTED
      await client.query(
        `UPDATE cash_collection_acknowledgements
         SET verification_status = 'CASH_DISPUTED',
             dispute_reason = $1,
             disputed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [disputeReason.trim(), ack.id]
      );

      await client.query(
        `UPDATE payment_transactions
         SET cash_status = 'CASH_DISPUTED',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [ack.tx_id]
      );

      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: citizenUserId,
        actorRole: 'CITIZEN',
        action: 'CASH_COLLECTION_DISPUTED',
        entityType: 'CASH_COLLECTION',
        entityId: ack.id,
        referenceNumber: ack.collection_reference,
        outcome: 'ANOMALY_DETECTED',
        metadata: {
          disputeReason: disputeReason.trim(),
        },
      });

      return { status: 'CASH_DISPUTED' };
    });
  }

  /**
   * 5. Municipal Supervisor verifies physical cash collection stub (accessible fallback).
   */
  public static async supervisorVerifyCash(
    tenantId: string,
    supervisorUserId: string,
    supervisorRole: string,
    collectionReference: string,
    supervisorNotes: string
  ): Promise<{ status: CashVerificationStatus; receiptNumber: string }> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(supervisorRole)) {
      throw new Error('AUTH_FORBIDDEN: Only municipal supervisors or admins can verify physical cash stubs.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: ackRows } = await client.query(
        `SELECT a.*, pt.id AS tx_id, pt.amount_minor_units,
                b.amount_due_minor_units, b.amount_paid_minor_units, b.bill_number
         FROM cash_collection_acknowledgements a
         JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
         JOIN bills b ON a.bill_id = b.id
         WHERE a.collection_reference = $1 AND a.tenant_id = $2
         FOR UPDATE`,
        [collectionReference, tenantId]
      );

      if (ackRows.length === 0) {
        throw new Error('COLLECTION_NOT_FOUND: Cash collection reference not found.');
      }

      const ack = ackRows[0];
      const amount = BigInt(ack.amount_minor_units);

      await client.query(
        `UPDATE cash_collection_acknowledgements
         SET verification_status = 'SUPERVISOR_VERIFIED',
             verification_method = 'SUPERVISOR_PHYSICAL_STUB',
             supervisor_user_id = $1,
             supervisor_verified_at = CURRENT_TIMESTAMP,
             supervisor_notes = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [supervisorUserId, supervisorNotes || 'Supervisor physical stub audit verified.', ack.id]
      );

      await client.query(
        `UPDATE payment_transactions
         SET status = 'SUCCESSFUL',
             cash_status = 'SUPERVISOR_VERIFIED',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [ack.tx_id]
      );

      // Settle bill
      const newPaid = BigInt(ack.amount_paid_minor_units) + amount;
      const isFull = newPaid >= BigInt(ack.amount_due_minor_units);
      await client.query(
        `UPDATE bills
         SET amount_paid_minor_units = $1,
             status = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [newPaid.toString(), isFull ? 'PAID' : 'PARTIALLY_PAID', ack.bill_id]
      );

      // Ledger posting (Direct-Fee Model)
      const { rows: coaRows } = await client.query(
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
          businessEventType: 'DRIVER_CASH_COLLECTION_SETTLED',
          businessEventId: ack.tx_id,
          currency: 'INR',
          description: `Supervisor physical stub verified cash payment for Bill ${ack.bill_number} (${ack.collection_reference})`,
          lines: [
            {
              lineNumber: 1,
              accountId: driverPayableAccountId,
              entryType: 'DEBIT',
              amountMinorUnits: amount.toString(),
              currency: 'INR',
              memo: `Supervisor verified direct cash collection (${ack.collection_reference})`,
            },
            {
              lineNumber: 2,
              accountId: arAccountId,
              entryType: 'CREDIT',
              amountMinorUnits: amount.toString(),
              currency: 'INR',
              memo: `Extinguish citizen AR via supervisor physical verification (${ack.collection_reference})`,
            },
          ],
        });
        await AccountingService.postJournalEntry(tenantId, draft.id, supervisorUserId);
      }

      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: supervisorUserId,
        actorRole: supervisorRole,
        action: 'CASH_PAYMENT_SUPERVISOR_VERIFIED',
        entityType: 'PAYMENT_TRANSACTION',
        entityId: ack.tx_id,
        referenceNumber: ack.collection_reference,
        outcome: 'SUCCESS',
        metadata: {
          billId: ack.bill_id,
          amountMinorUnits: amount.toString(),
          supervisorNotes,
        },
      });

      return {
        status: 'SUPERVISOR_VERIFIED',
        receiptNumber: ack.collection_reference,
      };
    });
  }

  /**
   * 6. Authorized administrative compensating reversal of erroneous or disputed cash collection.
   */
  public static async reverseCashCollection(
    tenantId: string,
    adminUserId: string,
    adminRole: string,
    collectionReference: string,
    reversalReason: string
  ): Promise<{ status: CashVerificationStatus }> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(adminRole)) {
      throw new Error('AUTH_FORBIDDEN: Only municipal administrative or accounting authorities can reverse cash collections.');
    }

    if (!reversalReason || reversalReason.trim().length < 5) {
      throw new Error('REVERSAL_REASON_REQUIRED: A descriptive reversal reason of at least 5 characters is required.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: ackRows } = await client.query(
        `SELECT a.*, pt.id AS tx_id, pt.amount_minor_units, pt.status AS tx_status,
                b.amount_due_minor_units, b.amount_paid_minor_units, b.bill_number
         FROM cash_collection_acknowledgements a
         JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
         JOIN bills b ON a.bill_id = b.id
         WHERE a.collection_reference = $1 AND a.tenant_id = $2
         FOR UPDATE`,
        [collectionReference, tenantId]
      );

      if (ackRows.length === 0) {
        throw new Error('COLLECTION_NOT_FOUND: Cash collection reference not found.');
      }

      const ack = ackRows[0];
      if (ack.verification_status === 'REVERSED') {
        throw new Error('ALREADY_REVERSED: This cash collection was already reversed.');
      }

      const amount = BigInt(ack.amount_minor_units);

      // If it was already settled, issue compensating reversal entry
      if (ack.tx_status === 'SUCCESSFUL') {
        // Find posted journal entry
        const { rows: jeRows } = await client.query(
          `SELECT id FROM journal_entries
           WHERE business_event_type = 'DRIVER_CASH_COLLECTION_SETTLED'
             AND business_event_id = $1
             AND tenant_id = $2
             AND status = 'POSTED'`,
          [ack.tx_id, tenantId]
        );

        if (jeRows.length > 0) {
          await AccountingService.createCompensatingReversal(
            tenantId,
            jeRows[0].id,
            adminUserId,
            `Cash collection reversal: ${reversalReason.trim()}`
          );
        }

        // Decrement bill amount_paid_minor_units
        const currentPaid = BigInt(ack.amount_paid_minor_units);
        const newPaid = currentPaid > amount ? currentPaid - amount : BigInt(0);
        await client.query(
          `UPDATE bills
           SET amount_paid_minor_units = $1,
               status = CASE WHEN $1::bigint = 0 THEN 'UNPAID' ELSE 'PARTIALLY_PAID' END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [newPaid.toString(), ack.bill_id]
        );
      }

      // Mark transaction and acknowledgement as REVERSED
      await client.query(
        `UPDATE cash_collection_acknowledgements
         SET verification_status = 'REVERSED',
             reversal_reason = $1,
             reversed_at = CURRENT_TIMESTAMP,
             reversed_by_user_id = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [reversalReason.trim(), adminUserId, ack.id]
      );

      await client.query(
        `UPDATE payment_transactions
         SET status = 'FAILED',
             cash_status = 'REVERSED',
             failure_reason = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [`Cash collection reversed by municipal authority: ${reversalReason.trim()}`, ack.tx_id]
      );

      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: adminUserId,
        actorRole: adminRole,
        action: 'CASH_COLLECTION_REVERSED',
        entityType: 'PAYMENT_TRANSACTION',
        entityId: ack.tx_id,
        referenceNumber: ack.collection_reference,
        outcome: 'SUCCESS',
        metadata: {
          reversalReason: reversalReason.trim(),
          amountMinorUnits: amount.toString(),
        },
      });

      return { status: 'REVERSED' };
    });
  }

  /**
   * Driver lists their own cash collection history.
   */
  public static async listCollectionsForDriver(
    tenantId: string,
    driverUserId: string
  ): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      const sql = `
        SELECT a.id AS acknowledgement_id,
               a.collection_reference,
               a.verification_status,
               a.verification_method,
               a.amount_minor_units,
               a.created_at,
               a.acknowledged_at,
               a.dispute_reason,
               pt.id AS payment_transaction_id,
               pt.status AS payment_status,
               b.bill_number,
               b.billing_period,
               p.property_identifier,
               p.address_line,
               u_cit.full_name AS citizen_name,
               u_cit.mobile_number AS citizen_mobile
        FROM cash_collection_acknowledgements a
        JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
        JOIN bills b ON a.bill_id = b.id
        JOIN properties p ON b.property_id = p.id
        JOIN users u_cit ON a.citizen_user_id = u_cit.id
        WHERE a.tenant_id = $1 AND a.driver_user_id = $2
        ORDER BY a.created_at DESC
      `;
      const { rows } = await client.query(sql, [tenantId, driverUserId]);
      return rows;
    });
  }

  /**
   * Municipal authorities list cash collections with audit filters.
   */
  public static async listCollectionsForAudit(
    tenantId: string,
    filters: {
      status?: CashVerificationStatus;
      driverUserId?: string;
      startDate?: string;
      endDate?: string;
    } = {}
  ): Promise<any[]> {
    return withTenantTransaction(tenantId, async (client) => {
      let sql = `
        SELECT a.*,
               pt.status AS payment_status,
               pt.payment_channel,
               b.bill_number,
               b.billing_period,
               p.property_identifier,
               p.address_line,
               u_drv.full_name AS driver_name,
               u_cit.full_name AS citizen_name,
               u_sup.full_name AS supervisor_name
        FROM cash_collection_acknowledgements a
        JOIN payment_transactions pt ON a.payment_transaction_id = pt.id
        JOIN bills b ON a.bill_id = b.id
        JOIN properties p ON b.property_id = p.id
        JOIN users u_drv ON a.driver_user_id = u_drv.id
        JOIN users u_cit ON a.citizen_user_id = u_cit.id
        LEFT JOIN users u_sup ON a.supervisor_user_id = u_sup.id
        WHERE a.tenant_id = $1
      `;
      const params: any[] = [tenantId];

      if (filters.status) {
        sql += ` AND a.verification_status = $${params.length + 1}`;
        params.push(filters.status);
      }

      if (filters.driverUserId) {
        sql += ` AND a.driver_user_id = $${params.length + 1}`;
        params.push(filters.driverUserId);
      }

      sql += ` ORDER BY a.created_at DESC`;
      const { rows } = await client.query(sql, params);
      return rows;
    });
  }
}
