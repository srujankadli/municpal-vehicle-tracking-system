import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { TrackingService } from '../../services/tracking.service';

const router = Router();

/**
 * Strict role-based authorization middleware for municipal authority tracking.
 * - Enforces that drivers (COLLECTION_STAFF / DRIVER) are strictly denied access with HTTP 403.
 * - Enforces that citizens are denied access with HTTP 403.
 * - Only verified municipal authorities (MUNICIPAL_ADMIN, FIELD_SUPERVISOR, SUPERVISOR, SUPER_ADMIN)
 *   with active membership in the target municipality are permitted.
 */
export function requireAuthorityTrackingRole(req: Request, res: Response, next: NextFunction): void {
  if (!req.tenant) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Tenant context required for authority fleet tracking.',
      },
    });
    return;
  }

  const role = req.tenant.roleName;

  // 1. Explicit Driver Prohibition
  if (role === 'COLLECTION_STAFF' || role === 'DRIVER') {
    res.status(403).json({
      error: {
        code: 'AUTH_AUTHORITY_TRACKING_FORBIDDEN',
        message:
          'Access denied: Drivers and collection staff are strictly prohibited from accessing municipal tracking dashboards or fleet monitoring APIs.',
      },
    });
    return;
  }

  // 2. Explicit Citizen Prohibition
  if (role === 'CITIZEN') {
    res.status(403).json({
      error: {
        code: 'AUTH_AUTHORITY_TRACKING_FORBIDDEN',
        message:
          'Access denied: Citizen role cannot access authority fleet monitoring. Use /api/v1/citizen/tracking instead.',
      },
    });
    return;
  }

  // 3. Authorized Authority Whitelist
  const allowedAuthorityRoles = ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'];
  if (!allowedAuthorityRoles.includes(role)) {
    res.status(403).json({
      error: {
        code: 'AUTH_AUTHORITY_TRACKING_FORBIDDEN',
        message: `Role ${role} is not authorized to access municipal fleet tracking.`,
      },
    });
    return;
  }

  next();
}

router.use(requireAuth);
router.use(requireVerifiedTenant);
router.use(requireAuthorityTrackingRole);

/**
 * GET /api/v1/authority/tracking
 * Allows authorized municipal administrators and field supervisors to monitor all
 * waste collection vehicles belonging to their verified municipality.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const wardId = req.query.wardId as string | undefined;
    const localityId = req.query.localityId as string | undefined;
    const operationalStatus = req.query.operationalStatus as string | undefined;
    const vehicleId = req.query.vehicleId as string | undefined;

    const vehicles = await TrackingService.getAuthorityFleetTracking(
      req.tenant!.tenantId,
      req.tenant!.roleName,
      { wardId, localityId, operationalStatus, vehicleId }
    );

    res.json({
      count: vehicles.length,
      data: vehicles,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/authority/tracking/:vehicleId
 * Returns tracking details for a specific authorized vehicle in the verified municipality.
 */
router.get('/:vehicleId', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const vehicleId = Array.isArray(req.params.vehicleId) ? req.params.vehicleId[0] : req.params.vehicleId;
    const vehicles = await TrackingService.getAuthorityFleetTracking(
      req.tenant!.tenantId,
      req.tenant!.roleName,
      { vehicleId }
    );

    if (vehicles.length === 0) {
      res.status(404).json({
        error: {
          code: 'RESOURCE_NOT_FOUND',
          message: `Vehicle ${vehicleId} not found within verified municipality.`,
        },
      });
      return;
    }

    res.json({
      data: vehicles[0],
    });
  } catch (err) {
    next(err);
  }
});

export default router;
