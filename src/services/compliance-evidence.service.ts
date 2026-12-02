import crypto from 'crypto';
import { withComplianceTransaction } from '../db/pool';
import { ImageValidatorService, ImageValidationError } from './image-validator.service';
import { evidenceStorageAdapter, IEvidenceStorageAdapter } from './evidence-storage.adapter';
import { logger } from '../utils/logger';

export class ComplianceEvidenceError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number = 400) {
    super(message);
    this.name = 'ComplianceEvidenceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface UploadEvidenceInput {
  tenantId: string;
  userId: string;
  userRole: string;
  violationReportId: string;
  fileBuffer: Buffer;
  declaredMimeType: string;
  metadata?: {
    latitude?: number;
    longitude?: number;
    accuracyMeters?: number;
  };
}

export interface EvidenceRecord {
  id: string;
  tenantId: string;
  violationReportId: string;
  fileStorageUri: string;
  sha256Hash: string;
  mimeType: string;
  fileSizeBytes: number;
  capturedAt: string;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  createdAt: string;
}

export class ComplianceEvidenceService {
  private static storage: IEvidenceStorageAdapter = evidenceStorageAdapter;

  public static setStorageAdapter(adapter: IEvidenceStorageAdapter): void {
    this.storage = adapter;
  }

  public static getStorageAdapter(): IEvidenceStorageAdapter {
    return this.storage;
  }

  /**
   * Securely uploads, validates, sanitizes, and records violation evidence.
   */
  public static async uploadEvidence(input: UploadEvidenceInput): Promise<EvidenceRecord> {
    const { tenantId, userId, userRole, violationReportId, fileBuffer, declaredMimeType, metadata } = input;

    // 1. Role validation: Citizens cannot upload driver inspection evidence
    if (userRole === 'CITIZEN') {
      logger.warn(
        { audit: true, event: 'EVIDENCE_AUTH_FAILED', userId, tenantId, violationReportId, role: userRole },
        '[COMPLIANCE_EVIDENCE] Citizen attempted to upload driver compliance evidence.'
      );
      throw new ComplianceEvidenceError(
        'CITIZEN_UPLOAD_PROHIBITED',
        'Citizens are not authorized to upload driver inspection violation evidence.',
        403
      );
    }

    const authorizedRoles = ['COLLECTION_STAFF', 'DRIVER', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'];
    if (!authorizedRoles.includes(userRole)) {
      logger.warn(
        { audit: true, event: 'EVIDENCE_AUTH_FAILED', userId, tenantId, violationReportId, role: userRole },
        '[COMPLIANCE_EVIDENCE] Unauthorized role attempted evidence upload.'
      );
      throw new ComplianceEvidenceError('UNAUTHORIZED_ROLE', 'Unauthorized role for evidence upload.', 403);
    }

    // 2. Validate violation report existence and driver authorization in compliance DB
    await withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows: reportRows } = await client.query(
          `SELECT id, tenant_id, reported_by_driver_id, workflow_status, household_id
           FROM violation_reports
           WHERE id = $1 AND tenant_id = $2`,
          [violationReportId, tenantId]
        );

        if (reportRows.length === 0) {
          logger.warn(
            { audit: true, event: 'EVIDENCE_AUTH_FAILED', userId, tenantId, violationReportId },
            '[COMPLIANCE_EVIDENCE] Target violation report not found in tenant scope.'
          );
          throw new ComplianceEvidenceError(
            'VIOLATION_REPORT_NOT_FOUND',
            'Target violation report not found within authorized municipality.',
            404
          );
        }

        const report = reportRows[0];

        // Drivers may upload evidence only for reports they initiated
        if ((userRole === 'COLLECTION_STAFF' || userRole === 'DRIVER') && report.reported_by_driver_id !== userId) {
          logger.warn(
            { audit: true, event: 'EVIDENCE_AUTH_FAILED', userId, tenantId, violationReportId, reportedBy: report.reported_by_driver_id },
            '[COMPLIANCE_EVIDENCE] Driver attempted to upload evidence to report assigned to another driver.'
          );
          throw new ComplianceEvidenceError(
            'DRIVER_ASSIGNMENT_MISMATCH',
            'Drivers may upload evidence only for inspections they conducted.',
            403
          );
        }

        // Finalized violation reports cannot accept new evidence
        if (report.workflow_status === 'ACTIONED' || report.workflow_status === 'DISMISSED') {
          throw new ComplianceEvidenceError(
            'VIOLATION_REPORT_FINALIZED',
            'Evidence cannot be added to a finalized or dismissed violation report.',
            400
          );
        }
      },
      // Authenticate as MUNICIPAL_ADMIN within tenant scope to verify report existence and driver assignment
      { userId, roleName: 'MUNICIPAL_ADMIN' }
    );

    // 3. Validate image binary, signature, dimensions, and strip EXIF metadata
    let validated;
    try {
      validated = ImageValidatorService.validateAndSanitize(fileBuffer, declaredMimeType);
    } catch (err: any) {
      logger.warn(
        { audit: true, event: 'EVIDENCE_UPLOAD_REJECTED', userId, tenantId, violationReportId, reason: err.message, code: err.code },
        `[COMPLIANCE_EVIDENCE] Evidence upload rejected: ${err.message}`
      );
      if (err instanceof ImageValidationError) {
        throw new ComplianceEvidenceError(err.code, err.message, err.statusCode);
      }
      throw err;
    }

    // 4. Duplicate Check: Prevent duplicate image upload for the same violation report
    await withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows: dupRows } = await client.query(
          `SELECT id FROM violation_evidence
           WHERE tenant_id = $1 AND violation_report_id = $2 AND sha256_hash = $3`,
          [tenantId, violationReportId, validated.sha256Hash]
        );

        if (dupRows.length > 0) {
          logger.warn(
            { audit: true, event: 'EVIDENCE_UPLOAD_REJECTED', userId, tenantId, violationReportId, reason: 'DUPLICATE_EVIDENCE' },
            '[COMPLIANCE_EVIDENCE] Duplicate evidence rejected for violation report.'
          );
          throw new ComplianceEvidenceError(
            'DUPLICATE_EVIDENCE_FOR_REPORT',
            'This evidence image has already been submitted for this violation report.',
            409
          );
        }
      },
      // Authenticate as MUNICIPAL_ADMIN within tenant scope to verify report existence and driver assignment
      { userId, roleName: 'MUNICIPAL_ADMIN' }
    );

    // 5. Store files atomically on tenant-isolated storage
    const storageId = crypto.randomUUID();
    let storageResult;
    try {
      storageResult = await this.storage.storeEvidence({
        tenantId,
        storageId,
        extension: validated.extension,
        originalBuffer: validated.originalBuffer,
        sanitizedBuffer: validated.sanitizedBuffer,
      });
    } catch (err: any) {
      logger.error(
        { audit: true, event: 'EVIDENCE_STORAGE_FAILED', userId, tenantId, violationReportId, error: err.message },
        '[COMPLIANCE_EVIDENCE] Storage engine failure during evidence persist.'
      );
      throw new ComplianceEvidenceError('STORAGE_PERSIST_FAILED', 'Failed to persist evidence file to storage.', 500);
    }

    // 6. Persist metadata in database inside tenant context
    try {
      const evidence = await withComplianceTransaction(
        tenantId,
        async (client) => {
          const { rows } = await client.query(
            `INSERT INTO violation_evidence (
              tenant_id,
              violation_report_id,
              file_storage_uri,
              sha256_hash,
              mime_type,
              file_size_bytes,
              captured_at,
              latitude,
              longitude,
              accuracy_meters
            ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, $7, $8, $9)
            RETURNING id, tenant_id, violation_report_id, file_storage_uri, sha256_hash,
                      mime_type, file_size_bytes, captured_at, latitude, longitude,
                      accuracy_meters, created_at`,
            [
              tenantId,
              violationReportId,
              storageResult.storageUri,
              validated.sha256Hash,
              validated.mimeType,
              validated.fileSizeBytes,
              metadata?.latitude ?? null,
              metadata?.longitude ?? null,
              metadata?.accuracyMeters ?? null,
            ]
          );
          return rows[0];
        },
        { userId, roleName: userRole }
      );

      logger.info(
        {
          audit: true,
          event: 'EVIDENCE_UPLOAD_SUCCESS',
          evidenceId: evidence.id,
          violationReportId,
          tenantId,
          userId,
          mimeType: validated.mimeType,
          fileSizeBytes: validated.fileSizeBytes,
          sha256Hash: validated.sha256Hash,
          hasExifStripped: validated.hasExifStripped,
        },
        '[COMPLIANCE_EVIDENCE] Evidence successfully uploaded and recorded.'
      );

      return {
        id: evidence.id,
        tenantId: evidence.tenant_id,
        violationReportId: evidence.violation_report_id,
        fileStorageUri: evidence.file_storage_uri,
        sha256Hash: evidence.sha256_hash,
        mimeType: evidence.mime_type,
        fileSizeBytes: evidence.file_size_bytes,
        capturedAt: evidence.captured_at,
        latitude: evidence.latitude ? Number(evidence.latitude) : null,
        longitude: evidence.longitude ? Number(evidence.longitude) : null,
        accuracyMeters: evidence.accuracy_meters ? Number(evidence.accuracy_meters) : null,
        createdAt: evidence.created_at,
      };
    } catch (err: any) {
      // Rollback storage if DB insertion fails
      await this.storage.deleteEvidence(storageResult.storageUri, tenantId).catch(() => {});
      throw err;
    }
  }

  /**
   * Retrieves evidence metadata after verifying role and tenant authorization.
   */
  public static async getEvidenceMetadata(
    evidenceId: string,
    tenantId: string,
    userId: string,
    userRole: string
  ): Promise<EvidenceRecord> {
    return withComplianceTransaction(
      tenantId,
      async (client) => {
        const { rows } = await client.query(
          `SELECT ve.*, vr.reported_by_driver_id, vr.household_id
           FROM violation_evidence ve
           JOIN violation_reports vr ON ve.violation_report_id = vr.id
           WHERE ve.id = $1 AND ve.tenant_id = $2`,
          [evidenceId, tenantId]
        );

        if (rows.length === 0) {
          logger.warn(
            { audit: true, event: 'EVIDENCE_AUTH_FAILED', evidenceId, tenantId, userId, userRole },
            '[COMPLIANCE_EVIDENCE] Evidence record not found in tenant scope.'
          );
          throw new ComplianceEvidenceError('EVIDENCE_NOT_FOUND', 'Requested evidence record not found.', 404);
        }

        const row = rows[0];

        // Authorization checks by role
        if (userRole === 'CITIZEN') {
          // Verify citizen belongs to the household of this violation
          const { rows: occRows } = await client.query(
            `SELECT id FROM household_occupants
             WHERE tenant_id = $1 AND household_id = $2 AND citizen_user_id = $3
               AND (valid_to IS NULL OR valid_to >= CURRENT_DATE)`,
            [tenantId, row.household_id, userId]
          );

          if (occRows.length === 0) {
            logger.warn(
              { audit: true, event: 'EVIDENCE_AUTH_FAILED', evidenceId, tenantId, userId, role: userRole },
              '[COMPLIANCE_EVIDENCE] Citizen attempted to view evidence for household they do not occupy.'
            );
            throw new ComplianceEvidenceError('EVIDENCE_NOT_FOUND', 'Requested evidence record not found.', 404);
          }
        } else if (userRole === 'COLLECTION_STAFF' || userRole === 'DRIVER') {
          // Drivers can only view evidence for reports they filed
          if (row.reported_by_driver_id !== userId) {
            logger.warn(
              { audit: true, event: 'EVIDENCE_AUTH_FAILED', evidenceId, tenantId, userId, role: userRole },
              '[COMPLIANCE_EVIDENCE] Driver attempted to view evidence for report filed by another driver.'
            );
            throw new ComplianceEvidenceError('EVIDENCE_NOT_FOUND', 'Requested evidence record not found.', 404);
          }
        }
        // Supervisors and Admins have tenant-wide visibility (enforced by ve.tenant_id = $2)

        return {
          id: row.id,
          tenantId: row.tenant_id,
          violationReportId: row.violation_report_id,
          fileStorageUri: row.file_storage_uri,
          sha256Hash: row.sha256_hash,
          mimeType: row.mime_type,
          fileSizeBytes: row.file_size_bytes,
          capturedAt: row.captured_at,
          latitude: row.latitude ? Number(row.latitude) : null,
          longitude: row.longitude ? Number(row.longitude) : null,
          accuracyMeters: row.accuracy_meters ? Number(row.accuracy_meters) : null,
          createdAt: row.created_at,
        };
      },
      { userId, roleName: userRole }
    );
  }

  /**
   * Retrieves sanitized image binary after verifying authorization and storage integrity.
   */
  public static async getEvidenceBinary(
    evidenceId: string,
    tenantId: string,
    userId: string,
    userRole: string,
    options: { preferSanitized?: boolean } = { preferSanitized: true }
  ): Promise<{ buffer: Buffer; mimeType: string; sha256Hash: string }> {
    const metadata = await this.getEvidenceMetadata(evidenceId, tenantId, userId, userRole);

    const isOriginalRequested = options.preferSanitized === false;
    if (isOriginalRequested) {
      if (userRole !== 'MUNICIPAL_ADMIN' && userRole !== 'SUPER_ADMIN') {
        logger.warn(
          { audit: true, event: 'EVIDENCE_AUTH_FAILED', evidenceId, tenantId, userId, role: userRole },
          '[COMPLIANCE_EVIDENCE] Unauthorized attempt to access original unsanitized evidence with device metadata.'
        );
        throw new ComplianceEvidenceError(
          'FORBIDDEN_ORIGINAL_ACCESS',
          'Access to original unsanitized evidence with device metadata is restricted to authorized municipal administrators.',
          403
        );
      }
    }

    // 1. Verify storage integrity against original SHA-256 hash in database
    const isIntegrityValid = await this.storage.verifyIntegrity(
      metadata.fileStorageUri,
      tenantId,
      metadata.sha256Hash
    );

    if (!isIntegrityValid) {
      logger.error(
        { audit: true, event: 'EVIDENCE_INTEGRITY_FAILED', evidenceId, tenantId, userId, uri: metadata.fileStorageUri },
        '[COMPLIANCE_EVIDENCE] Storage integrity verification failed for evidence file.'
      );
      throw new ComplianceEvidenceError(
        'EVIDENCE_INTEGRITY_CORRUPTED',
        'Evidence file integrity verification failed. Storage payload corrupted or tampered.',
        500
      );
    }

    // 2. Read requested derivative
    const { buffer, sha256Hash: contentHash } = await this.storage.readEvidence(
      metadata.fileStorageUri,
      tenantId,
      { sanitized: !isOriginalRequested }
    );

    if (isOriginalRequested) {
      logger.info(
        { audit: true, event: 'EVIDENCE_ORIGINAL_RETRIEVED', evidenceId, tenantId, userId, role: userRole },
        '[COMPLIANCE_EVIDENCE] Original unsanitized evidence retrieved by authorized municipal administrator.'
      );
    } else {
      logger.info(
        { audit: true, event: 'EVIDENCE_RETRIEVED', evidenceId, tenantId, userId, role: userRole },
        '[COMPLIANCE_EVIDENCE] Evidence image retrieved successfully.'
      );
    }

    return {
      buffer,
      mimeType: metadata.mimeType,
      sha256Hash: contentHash,
    };
  }
}

