import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { parseMultipartFormData } from '../middleware/multipart.middleware';
import { ComplianceEvidenceService, ComplianceEvidenceError } from '../../services/compliance-evidence.service';
import { ImageValidationError } from '../../services/image-validator.service';
import { StorageSecurityError } from '../../services/evidence-storage.adapter';

const router = Router();

// All evidence endpoints require authentication and verified tenant context
router.use(requireAuth);
router.use(requireVerifiedTenant);

/**
 * POST /api/v1/compliance/evidence/upload
 * Secure multipart ingestion endpoint for driver violation evidence.
 */
router.post(
  '/upload',
  parseMultipartFormData,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.file) {
        res.status(400).json({
          error: {
            code: 'NO_FILE_UPLOADED',
            message: 'Multipart payload must include an evidence file.',
          },
        });
        return;
      }

      const violationReportId = req.body?.violationReportId;
      if (!violationReportId) {
        res.status(400).json({
          error: {
            code: 'MISSING_REQUIRED_FIELD',
            message: 'Field "violationReportId" is required for evidence upload.',
          },
        });
        return;
      }

      const latitude = req.body?.latitude ? parseFloat(req.body.latitude) : undefined;
      const longitude = req.body?.longitude ? parseFloat(req.body.longitude) : undefined;
      const accuracyMeters = req.body?.accuracyMeters ? parseFloat(req.body.accuracyMeters) : undefined;

      const evidence = await ComplianceEvidenceService.uploadEvidence({
        tenantId: req.tenant!.tenantId,
        userId: req.user!.userId,
        userRole: req.tenant!.roleName,
        violationReportId,
        fileBuffer: req.file.buffer,
        declaredMimeType: req.file.mimeType,
        metadata: {
          latitude: isNaN(latitude!) ? undefined : latitude,
          longitude: isNaN(longitude!) ? undefined : longitude,
          accuracyMeters: isNaN(accuracyMeters!) ? undefined : accuracyMeters,
        },
      });

      res.status(201).json({
        status: 'SUCCESS',
        data: evidence,
      });
    } catch (err: any) {
      if (
        err instanceof ComplianceEvidenceError ||
        err instanceof ImageValidationError ||
        err instanceof StorageSecurityError
      ) {
        res.status(err.statusCode || 400).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      next(err);
    }
  }
);

/**
 * GET /api/v1/compliance/evidence/:evidenceId
 * Retrieves sanitized image binary for authorized roles.
 */
router.get(
  '/:evidenceId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const evidenceId = Array.isArray(req.params.evidenceId) ? req.params.evidenceId[0] : req.params.evidenceId;
      const preferSanitized = req.query.original !== 'true';

      const { buffer, mimeType, sha256Hash } = await ComplianceEvidenceService.getEvidenceBinary(
        evidenceId,
        req.tenant!.tenantId,
        req.user!.userId,
        req.tenant!.roleName,
        { preferSanitized }
      );

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('ETag', `"${sha256Hash}"`);
      res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename="evidence-${evidenceId}"`);

      res.status(200).send(buffer);
    } catch (err: any) {
      if (
        err instanceof ComplianceEvidenceError ||
        err instanceof ImageValidationError ||
        err instanceof StorageSecurityError
      ) {
        res.status(err.statusCode || 404).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      next(err);
    }
  }
);

/**
 * GET /api/v1/compliance/evidence/:evidenceId/metadata
 * Retrieves evidence metadata for authorized roles.
 */
router.get(
  '/:evidenceId/metadata',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const evidenceId = Array.isArray(req.params.evidenceId) ? req.params.evidenceId[0] : req.params.evidenceId;

      const metadata = await ComplianceEvidenceService.getEvidenceMetadata(
        evidenceId,
        req.tenant!.tenantId,
        req.user!.userId,
        req.tenant!.roleName
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: metadata,
      });
    } catch (err: any) {
      if (
        err instanceof ComplianceEvidenceError ||
        err instanceof ImageValidationError ||
        err instanceof StorageSecurityError
      ) {
        res.status(err.statusCode || 404).json({
          error: {
            code: err.code,
            message: err.message,
          },
        });
        return;
      }
      next(err);
    }
  }
);

export default router;
