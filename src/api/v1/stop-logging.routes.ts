import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { StopLoggingService } from '../../services/stop-logging.service';
import {
  CollectionOutcome,
  RecordStopOutcomeInput,
  ReviewStopRecordInput,
  StopExceptionReason,
} from '../../types/stop-logging.types';
import { WasteCategory } from '../../types/schedule.types';

const router = Router();

router.use(requireAuth);
router.use(requireVerifiedTenant);

function handleStopError(err: any, res: Response, next: NextFunction): void {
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
 * GET /api/v1/driver-stops
 * Driver lists their assigned collection stops for a given service date (defaults to today).
 */
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const { serviceDate } = req.query;

    if (roleName === 'CITIZEN' || roleName === 'ACCOUNTANT') {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_ROLE',
          message: 'Citizens and non-operational staff cannot access driver collection stop logs.',
        },
      });
      return;
    }

    const stops = await StopLoggingService.listDriverAssignedStops(
      tenantId,
      driverUserId,
      roleName,
      serviceDate ? String(serviceDate) : undefined
    );

    res.status(200).json({
      status: 'SUCCESS',
      count: stops.length,
      data: stops,
    });
  } catch (err: any) {
    handleStopError(err, res, next);
  }
});

/**
 * POST /api/v1/driver-stops
 * Driver records a collection outcome (e.g. COLLECTED, INACCESSIBLE, NOT_COLLECTED).
 */
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;

    if (roleName === 'CITIZEN' || roleName === 'ACCOUNTANT') {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_ROLE',
          message: 'Citizens and non-operational staff cannot record collection stop outcomes.',
        },
      });
      return;
    }

    const {
      propertyId,
      collectionOutcome,
      wasteCategory,
      exceptionReason,
      notes,
      serviceDate,
    } = req.body || {};

    if (!propertyId || !collectionOutcome) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'propertyId and collectionOutcome are required.',
        },
      });
      return;
    }

    const payload: RecordStopOutcomeInput = {
      propertyId: String(propertyId),
      collectionOutcome: String(collectionOutcome) as CollectionOutcome,
      wasteCategory: wasteCategory ? (String(wasteCategory) as WasteCategory) : undefined,
      exceptionReason: exceptionReason ? (String(exceptionReason) as StopExceptionReason) : undefined,
      notes: notes ? String(notes) : undefined,
      serviceDate: serviceDate ? String(serviceDate) : undefined,
    };

    const recorded = await StopLoggingService.recordStopOutcome(
      tenantId,
      driverUserId,
      roleName,
      payload
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Collection stop outcome recorded successfully.',
      data: recorded,
    });
  } catch (err: any) {
    handleStopError(err, res, next);
  }
});

/**
 * GET /api/v1/driver-stops/supervisor/review
 * Authorized municipal staff reviews recorded stops, completion rates, and exception logs.
 */
router.get('/supervisor/review', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const supervisorUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;

    const {
      serviceDate,
      localityId,
      driverUserId,
      outcome,
      exceptionsOnly,
      page,
      limit,
    } = req.query;

    const result = await StopLoggingService.listSupervisorStopReviews(
      tenantId,
      supervisorUserId,
      roleName,
      {
        serviceDate: serviceDate ? String(serviceDate) : undefined,
        localityId: localityId ? String(localityId) : undefined,
        driverUserId: driverUserId ? String(driverUserId) : undefined,
        outcome: outcome ? (String(outcome) as CollectionOutcome) : undefined,
        exceptionsOnly: exceptionsOnly !== undefined ? exceptionsOnly === 'true' || exceptionsOnly === '1' : undefined,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err: any) {
    handleStopError(err, res, next);
  }
});

/**
 * PATCH /api/v1/driver-stops/supervisor/review/:id
 * Authorized supervisor records review audit notes or an override outcome.
 */
router.patch('/supervisor/review/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const supervisorUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const stopLogId = String(req.params.id);

    const { supervisorNotes, reviewNotes, supervisorOverrideOutcome } = req.body || {};

    const payload: ReviewStopRecordInput = {
      supervisorNotes: (supervisorNotes || reviewNotes) ? String(supervisorNotes || reviewNotes) : undefined,
      supervisorOverrideOutcome: supervisorOverrideOutcome
        ? (String(supervisorOverrideOutcome) as CollectionOutcome)
        : undefined,
    };

    const updated = await StopLoggingService.reviewStopRecord(
      tenantId,
      supervisorUserId,
      roleName,
      stopLogId,
      payload
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Stop review notes recorded successfully.',
      data: updated,
    });
  } catch (err: any) {
    handleStopError(err, res, next);
  }
});

export const stopLoggingRoutes = router;
