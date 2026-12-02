import crypto from 'crypto';
import { withTenantTransaction } from '../db/pool';

export type DriverAccountType = 'UPI_VPA' | 'BANK_ACCOUNT';
export type DriverVerificationStatus = 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED' | 'REVOKED';

export interface SubmitDriverAccountInput {
  accountType: DriverAccountType;
  accountIdentifier: string;
  accountHolderName: string;
  bankIfsc?: string;
}

export interface DriverReceivingAccountRecord {
  id: string;
  tenant_id: string;
  driver_user_id: string;
  driver_name?: string;
  driver_mobile?: string;
  account_type: DriverAccountType;
  account_identifier_masked: string;
  account_identifier_hash: string;
  account_holder_name: string;
  bank_ifsc: string | null;
  verification_status: DriverVerificationStatus;
  verified_by_user_id: string | null;
  verified_by_name?: string | null;
  verified_at: string | null;
  rejection_reason: string | null;
  revoked_by_user_id: string | null;
  revoked_at: string | null;
  revocation_reason: string | null;
  is_active: boolean;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export class DriverAccountService {
  /**
   * Masks sensitive account identifiers.
   * UPI: first letter and domain preserved, local part obfuscated (e.g. r****h@okhdfcbank)
   * Bank account: shows only last 4 digits (e.g. •••• •••• 4812)
   */
  public static maskIdentifier(accountType: DriverAccountType, identifier: string): string {
    const trimmed = identifier.trim();
    if (accountType === 'UPI_VPA') {
      const parts = trimmed.split('@');
      if (parts.length === 2) {
        const local = parts[0];
        const domain = parts[1];
        if (local.length <= 2) {
          return `${local[0]}*@${domain}`;
        }
        return `${local[0]}${'*'.repeat(Math.max(local.length - 2, 3))}${local[local.length - 1]}@${domain}`;
      }
      return '••••@vpa';
    } else {
      const cleanDigits = trimmed.replace(/\D/g, '');
      const last4 = cleanDigits.slice(-4) || '0000';
      return `•••• •••• ${last4}`;
    }
  }

  /**
   * Hashes account identifier for duplicate and fraud prevention.
   */
  public static hashIdentifier(identifier: string): string {
    return crypto.createHash('sha256').update(identifier.trim().toLowerCase()).digest('hex');
  }

  /**
   * Driver submits receiving account details for municipal verification.
   */
  public static async submitAccount(
    tenantId: string,
    driverUserId: string,
    input: SubmitDriverAccountInput,
    actorUserId: string,
    actorRole: string
  ): Promise<DriverReceivingAccountRecord> {
    // 1. Authorization: Only the driver themselves or municipal admin can submit on driver's behalf
    const allowedRoles = ['COLLECTION_STAFF', 'DRIVER', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(actorRole)) {
      throw new Error('AUTH_FORBIDDEN: You do not have permission to register a driver receiving account.');
    }

    if ((actorRole === 'COLLECTION_STAFF' || actorRole === 'DRIVER') && actorUserId !== driverUserId) {
      throw new Error('AUTH_FORBIDDEN_DRIVER_MISMATCH: Drivers may only register receiving accounts for themselves.');
    }

    // 2. Validate format
    if (!input.accountHolderName || input.accountHolderName.trim().length < 2) {
      throw new Error('INVALID_ACCOUNT_HOLDER_NAME: Account holder name must be at least 2 characters.');
    }

    if (input.accountType === 'UPI_VPA') {
      const vpaRegex = /^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/;
      if (!vpaRegex.test(input.accountIdentifier.trim())) {
        throw new Error('INVALID_UPI_VPA: Provide a valid UPI Virtual Payment Address (e.g., driver.name@okaxis).');
      }
    } else if (input.accountType === 'BANK_ACCOUNT') {
      const digits = input.accountIdentifier.replace(/\D/g, '');
      if (digits.length < 9 || digits.length > 18) {
        throw new Error('INVALID_BANK_ACCOUNT: Bank account number must be between 9 and 18 digits.');
      }
      if (!input.bankIfsc || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(input.bankIfsc.trim().toUpperCase())) {
        throw new Error('INVALID_IFSC_CODE: Valid 11-character Indian Financial System Code (IFSC) is required for bank accounts.');
      }
    } else {
      throw new Error(`UNSUPPORTED_ACCOUNT_TYPE: Account type ${input.accountType} is not supported.`);
    }

    const masked = this.maskIdentifier(input.accountType, input.accountIdentifier);
    const hash = this.hashIdentifier(input.accountIdentifier);

    return withTenantTransaction(tenantId, async (client) => {
      // 3. Deactivate any existing active account of the same type for this driver
      await client.query(
        `UPDATE driver_receiving_accounts
         SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
         WHERE tenant_id = $1 AND driver_user_id = $2 AND account_type = $3 AND is_active = TRUE`,
        [tenantId, driverUserId, input.accountType]
      );

      // 4. Insert new account in PENDING_VERIFICATION status
      const { rows } = await client.query(
        `INSERT INTO driver_receiving_accounts (
          tenant_id, driver_user_id, account_type, account_identifier_masked, account_identifier_hash,
          account_holder_name, bank_ifsc, verification_status, is_active, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING_VERIFICATION', TRUE, TRUE)
        RETURNING *`,
        [
          tenantId,
          driverUserId,
          input.accountType,
          masked,
          hash,
          input.accountHolderName.trim(),
          input.bankIfsc ? input.bankIfsc.trim().toUpperCase() : null,
        ]
      );

      const newAccount = rows[0];

      // 5. Append-only audit trail
      await client.query(
        `INSERT INTO driver_receiving_account_audits (
          tenant_id, account_id, driver_user_id, action, actor_user_id, actor_role,
          previous_status, new_status, notes, is_demo
        ) VALUES ($1, $2, $3, 'SUBMITTED', $4, $5, NULL, 'PENDING_VERIFICATION', 'Driver receiving account submitted for municipal verification', TRUE)`,
        [tenantId, newAccount.id, driverUserId, actorUserId, actorRole]
      );

      return newAccount;
    });
  }

  /**
   * Municipal authority approves and verifies a driver's receiving account.
   */
  public static async verifyAccount(
    tenantId: string,
    accountId: string,
    reviewerUserId: string,
    reviewerRole: string,
    notes?: string
  ): Promise<DriverReceivingAccountRecord> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(reviewerRole)) {
      throw new Error('AUTH_FORBIDDEN: Only municipal administrative or accounting authorities can verify driver receiving accounts.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: existingRows } = await client.query(
        `SELECT * FROM driver_receiving_accounts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [accountId, tenantId]
      );

      if (existingRows.length === 0) {
        throw new Error('ACCOUNT_NOT_FOUND: Driver receiving account not found in this municipality.');
      }

      const existing = existingRows[0];
      if (existing.verification_status === 'VERIFIED') {
        throw new Error('ALREADY_VERIFIED: This receiving account has already been verified.');
      }

      const { rows: updatedRows } = await client.query(
        `UPDATE driver_receiving_accounts
         SET verification_status = 'VERIFIED',
             verified_by_user_id = $1,
             verified_at = CURRENT_TIMESTAMP,
             rejection_reason = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING *`,
        [reviewerUserId, accountId]
      );

      await client.query(
        `INSERT INTO driver_receiving_account_audits (
          tenant_id, account_id, driver_user_id, action, actor_user_id, actor_role,
          previous_status, new_status, notes, is_demo
        ) VALUES ($1, $2, $3, 'VERIFIED', $4, $5, $6, 'VERIFIED', $7, TRUE)`,
        [
          tenantId,
          accountId,
          existing.driver_user_id,
          reviewerUserId,
          reviewerRole,
          existing.verification_status,
          notes || 'Simulated demo verification approved by municipal authority.',
        ]
      );

      return updatedRows[0];
    });
  }

  /**
   * Municipal authority rejects a driver's receiving account.
   */
  public static async rejectAccount(
    tenantId: string,
    accountId: string,
    reviewerUserId: string,
    reviewerRole: string,
    reason: string
  ): Promise<DriverReceivingAccountRecord> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(reviewerRole)) {
      throw new Error('AUTH_FORBIDDEN: Only municipal administrative authorities can reject driver receiving accounts.');
    }

    if (!reason || reason.trim().length < 5) {
      throw new Error('REJECTION_REASON_REQUIRED: A descriptive rejection reason of at least 5 characters is required.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: existingRows } = await client.query(
        `SELECT * FROM driver_receiving_accounts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [accountId, tenantId]
      );

      if (existingRows.length === 0) {
        throw new Error('ACCOUNT_NOT_FOUND: Driver receiving account not found in this municipality.');
      }

      const existing = existingRows[0];

      const { rows: updatedRows } = await client.query(
        `UPDATE driver_receiving_accounts
         SET verification_status = 'REJECTED',
             rejection_reason = $1,
             is_active = FALSE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2
         RETURNING *`,
        [reason.trim(), accountId]
      );

      await client.query(
        `INSERT INTO driver_receiving_account_audits (
          tenant_id, account_id, driver_user_id, action, actor_user_id, actor_role,
          previous_status, new_status, notes, is_demo
        ) VALUES ($1, $2, $3, 'REJECTED', $4, $5, $6, 'REJECTED', $7, TRUE)`,
        [tenantId, accountId, existing.driver_user_id, reviewerUserId, reviewerRole, existing.verification_status, reason.trim()]
      );

      return updatedRows[0];
    });
  }

  /**
   * Revokes a previously verified driver receiving account.
   */
  public static async revokeAccount(
    tenantId: string,
    accountId: string,
    revokerUserId: string,
    revokerRole: string,
    reason: string
  ): Promise<DriverReceivingAccountRecord> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(revokerRole)) {
      throw new Error('AUTH_FORBIDDEN: Only municipal administrative authorities can revoke driver receiving accounts.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      const { rows: existingRows } = await client.query(
        `SELECT * FROM driver_receiving_accounts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [accountId, tenantId]
      );

      if (existingRows.length === 0) {
        throw new Error('ACCOUNT_NOT_FOUND: Driver receiving account not found in this municipality.');
      }

      const existing = existingRows[0];

      const { rows: updatedRows } = await client.query(
        `UPDATE driver_receiving_accounts
         SET verification_status = 'REVOKED',
             revoked_by_user_id = $1,
             revoked_at = CURRENT_TIMESTAMP,
             revocation_reason = $2,
             is_active = FALSE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING *`,
        [revokerUserId, reason.trim(), accountId]
      );

      await client.query(
        `INSERT INTO driver_receiving_account_audits (
          tenant_id, account_id, driver_user_id, action, actor_user_id, actor_role,
          previous_status, new_status, notes, is_demo
        ) VALUES ($1, $2, $3, 'REVOKED', $4, $5, $6, 'REVOKED', $7, TRUE)`,
        [tenantId, accountId, existing.driver_user_id, revokerUserId, revokerRole, existing.verification_status, reason.trim()]
      );

      return updatedRows[0];
    });
  }

  /**
   * Retrieves the active verified receiving account for a driver.
   * If none exists or if account is pending/revoked, returns null.
   */
  public static async getActiveVerifiedAccount(
    tenantId: string,
    driverUserId: string,
    accountType?: DriverAccountType
  ): Promise<DriverReceivingAccountRecord | null> {
    return withTenantTransaction(tenantId, async (client) => {
      let sql = `
        SELECT dra.*, u.full_name AS driver_name, u.mobile_number AS driver_mobile
        FROM driver_receiving_accounts dra
        JOIN users u ON dra.driver_user_id = u.id
        WHERE dra.tenant_id = $1
          AND dra.driver_user_id = $2
          AND dra.verification_status = 'VERIFIED'
          AND dra.is_active = TRUE
      `;
      const params: any[] = [tenantId, driverUserId];

      if (accountType) {
        sql += ` AND dra.account_type = $3`;
        params.push(accountType);
      }

      sql += ` ORDER BY dra.updated_at DESC LIMIT 1`;

      const { rows } = await client.query(sql, params);
      return rows[0] || null;
    });
  }

  /**
   * List receiving accounts belonging to a driver.
   */
  public static async listDriverAccounts(
    tenantId: string,
    driverUserId: string
  ): Promise<DriverReceivingAccountRecord[]> {
    return withTenantTransaction(tenantId, async (client) => {
      const { rows } = await client.query(
        `SELECT dra.*,
                u_ver.full_name AS verified_by_name
         FROM driver_receiving_accounts dra
         LEFT JOIN users u_ver ON dra.verified_by_user_id = u_ver.id
         WHERE dra.tenant_id = $1 AND dra.driver_user_id = $2
         ORDER BY dra.created_at DESC`,
        [tenantId, driverUserId]
      );
      return rows;
    });
  }

  /**
   * List driver receiving accounts in municipality for administrative review.
   */
  public static async listAccountsForReview(
    tenantId: string,
    statusFilter?: DriverVerificationStatus
  ): Promise<DriverReceivingAccountRecord[]> {
    return withTenantTransaction(tenantId, async (client) => {
      let sql = `
        SELECT dra.*,
               u.full_name AS driver_name,
               u.mobile_number AS driver_mobile,
               u_ver.full_name AS verified_by_name
        FROM driver_receiving_accounts dra
        JOIN users u ON dra.driver_user_id = u.id
        LEFT JOIN users u_ver ON dra.verified_by_user_id = u_ver.id
        WHERE dra.tenant_id = $1
      `;
      const params: any[] = [tenantId];

      if (statusFilter) {
        sql += ` AND dra.verification_status = $2`;
        params.push(statusFilter);
      }

      sql += ` ORDER BY CASE WHEN dra.verification_status = 'PENDING_VERIFICATION' THEN 1 ELSE 2 END, dra.created_at DESC`;

      const { rows } = await client.query(sql, params);
      return rows;
    });
  }
}
