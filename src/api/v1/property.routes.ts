import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { PropertyService } from '../../services/property.service';

const router = Router();

router.use(requireAuth);
router.use(requireVerifiedTenant);

/**
 * POST /api/v1/properties
 * Register a new property service account within the verified tenant
 */
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { localityId, citizenUserId, propertyType, addressLine, customIdentifier } = req.body;

    if (!localityId || !propertyType || !addressLine) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'localityId, propertyType, and addressLine are required.',
        },
      });
      return;
    }

    // Role-based authorization: Citizens can ONLY register properties for themselves
    const effectiveCitizenId =
      req.tenant!.roleName === 'CITIZEN' ? req.user!.userId : citizenUserId || req.user!.userId;

    const property = await PropertyService.createProperty(req.tenant!.tenantId, {
      localityId,
      citizenUserId: effectiveCitizenId,
      propertyType,
      addressLine,
      customIdentifier,
    });

    res.status(201).json({
      data: property,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/properties
 * List properties registered in the verified municipality.
 * For CITIZEN roles, strictly restricted to their own registered properties.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // Privacy boundary: Citizens strictly see only their own properties
    const effectiveCitizenId =
      req.tenant!.roleName === 'CITIZEN' ? req.user!.userId : (req.query.citizenUserId as string);

    const properties = await PropertyService.getProperties(req.tenant!.tenantId, effectiveCitizenId);
    res.json({
      count: properties.length,
      data: properties,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/properties/rates
 * Returns active fee assessment tariffs with integer minor units and provisional tax note
 */
router.get('/rates', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const rates = await PropertyService.getAssessmentRates(req.tenant!.tenantId);
    res.json({
      count: rates.length,
      data: rates,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/properties/:id
 * Retrieve detailed property information with associated billing history.
 * - Citizens: strictly limited to properties they own.
 * - Staff: authorized within their tenant scope.
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const propertyId = String(req.params.id);
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(propertyId)) {
      res.status(400).json({
        error: {
          code: 'INVALID_PROPERTY_ID',
          message: 'Property ID must be a valid UUID.',
        },
      });
      return;
    }

    const detail = await PropertyService.getPropertyDetail(
      req.tenant!.tenantId,
      propertyId,
      req.user!.userId,
      req.tenant!.roleName
    );

    res.json({
      status: 'SUCCESS',
      data: detail,
    });
  } catch (err: any) {
    if (err.message && err.message.startsWith('AUTH_FORBIDDEN_PROPERTY_OWNERSHIP')) {
      res.status(403).json({
        error: {
          code: 'AUTH_FORBIDDEN_PROPERTY_OWNERSHIP',
          message: err.message,
        },
      });
      return;
    }
    if (err.message && err.message.startsWith('PROPERTY_NOT_FOUND')) {
      res.status(404).json({
        error: {
          code: 'PROPERTY_NOT_FOUND',
          message: err.message,
        },
      });
      return;
    }
    next(err);
  }
});

/**
 * PATCH /api/v1/properties/:id/status
 * Updates property activation status (Audited deactivation or reactivation).
 * - Citizens: can only deactivate/reactivate their own properties.
 * - Municipal staff: authorized to manage properties within their tenant.
 * - Never deletes historical records, bills, payments, or complaints.
 */
router.patch('/:id/status', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const propertyId = String(req.params.id);
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(propertyId)) {
      res.status(400).json({
        error: {
          code: 'INVALID_PROPERTY_ID',
          message: 'Property ID must be a valid UUID.',
        },
      });
      return;
    }

    const { isActive, reason } = req.body;
    if (typeof isActive !== 'boolean') {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'isActive must be a boolean (true or false).',
        },
      });
      return;
    }

    const updated = await PropertyService.updatePropertyStatus(
      req.tenant!.tenantId,
      propertyId,
      isActive,
      req.user!.userId,
      req.tenant!.roleName,
      reason
    );

    res.json({
      status: 'SUCCESS',
      message: isActive
        ? `Property ${updated.property_identifier} reactivated successfully.`
        : `Property ${updated.property_identifier} deactivated successfully. Historical bills and records are preserved.`,
      data: updated,
    });
  } catch (err: any) {
    if (err.message && err.message.startsWith('AUTH_FORBIDDEN_PROPERTY_OWNERSHIP')) {
      res.status(403).json({
        error: {
          code: 'AUTH_FORBIDDEN_PROPERTY_OWNERSHIP',
          message: err.message,
        },
      });
      return;
    }
    if (err.message && err.message.startsWith('AUTH_FORBIDDEN_ROLE')) {
      res.status(403).json({
        error: {
          code: 'AUTH_FORBIDDEN_ROLE',
          message: err.message,
        },
      });
      return;
    }
    if (err.message && err.message.startsWith('PROPERTY_NOT_FOUND')) {
      res.status(404).json({
        error: {
          code: 'PROPERTY_NOT_FOUND',
          message: err.message,
        },
      });
      return;
    }
    next(err);
  }
});

export default router;
