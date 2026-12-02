import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { DriverWorkforceService } from '../../services/driver-workforce.service';

const router = Router();

router.use(requireAuth);
router.use(requireVerifiedTenant);

function handleDriverError(err: any, res: Response, next: NextFunction): void {
  if (err.statusCode && err.statusCode < 500) {
    res.status(err.statusCode).json({
      error: {
        code: err.code || 'BAD_REQUEST',
        message: err.message,
      },
    });
    return;
  }
  next(err);
}

/**
 * GET /api/v1/drivers
 * Searchable, paginated driver directory for authorized municipal staff.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const requesterUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;

    const {
      search,
      localityId,
      vehicleId,
      shiftStatus,
      isActive,
      serviceDate,
      page,
      limit,
    } = req.query;

    const result = await DriverWorkforceService.listDrivers(
      tenantId,
      requesterUserId,
      roleName,
      {
        search: search ? String(search) : undefined,
        localityId: localityId ? String(localityId) : undefined,
        vehicleId: vehicleId ? String(vehicleId) : undefined,
        shiftStatus: shiftStatus ? String(shiftStatus) : undefined,
        isActive: isActive !== undefined ? isActive === 'true' || isActive === '1' : undefined,
        serviceDate: serviceDate ? String(serviceDate) : undefined,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err: any) {
    handleDriverError(err, res, next);
  }
});

/**
 * GET /api/v1/drivers/:id
 * Detailed driver profile, current assignment, shift history, and collection metrics.
 * Authorized for Municipal Staff or the driver themself.
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const requesterUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const driverUserId = String(req.params.id);
    const { serviceDate } = req.query;

    const result = await DriverWorkforceService.getDriverDetail(
      tenantId,
      requesterUserId,
      roleName,
      driverUserId,
      serviceDate ? String(serviceDate) : undefined
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err: any) {
    handleDriverError(err, res, next);
  }
});

/**
 * POST /api/v1/drivers/shifts or /api/v1/drivers/:id/shifts
 * Reassignment / shift creation workflow by authorized supervisor.
 */
router.post(['/shifts', '/:id/shifts'], async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const supervisorUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const driverUserId = req.params.id ? String(req.params.id) : (req.body.driverUserId ? String(req.body.driverUserId) : undefined);

    const {
      vehicleId,
      localityId,
      shiftDate,
      shiftStatus,
      startTime,
      endTime,
    } = req.body;

    if (!driverUserId || !vehicleId || !localityId || !shiftDate) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'driverUserId, vehicleId, localityId, and shiftDate are required.',
        },
      });
      return;
    }

    const assigned = await DriverWorkforceService.assignDriverShift(
      tenantId,
      supervisorUserId,
      roleName,
      {
        driverUserId: String(driverUserId),
        vehicleId: String(vehicleId),
        localityId: String(localityId),
        shiftDate: String(shiftDate),
        shiftStatus,
        startTime,
        endTime,
      }
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Driver shift assigned successfully.',
      data: assigned,
    });
  } catch (err: any) {
    handleDriverError(err, res, next);
  }
});

export const driverWorkforceRoutes = router;
