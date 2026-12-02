import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { ScheduleService } from '../../services/schedule.service';
import {
  DayOfWeek,
  ScheduleFrequency,
  WasteCategory,
  CreateScheduleInput,
  UpdateScheduleInput,
} from '../../types/schedule.types';

const router = Router();

// All schedule routes require authenticated user and verified tenant context
router.use(requireAuth);
router.use(requireVerifiedTenant);

function handleScheduleError(err: any, res: Response, next: NextFunction): void {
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
 * GET /api/v1/schedules/timetable
 * Citizen timetable lookup for authenticated citizen's relevant locality/property.
 */
router.get('/timetable', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const userId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const { localityId, propertyId } = req.query;

    const timetables = await ScheduleService.getCitizenTimetable(
      tenantId,
      userId,
      roleName,
      {
        localityId: localityId ? String(localityId) : undefined,
        propertyId: propertyId ? String(propertyId) : undefined,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: timetables,
    });
  } catch (err: any) {
    handleScheduleError(err, res, next);
  }
});

/**
 * GET /api/v1/schedules
 * Municipal staff schedule listing and multi-attribute filtering.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const staffUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;

    const { page, limit, localityId, dayOfWeek, wasteCategory, isActive, effectiveDate } = req.query;

    const result = await ScheduleService.listStaffSchedules(
      tenantId,
      staffUserId,
      roleName,
      {
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        localityId: localityId ? String(localityId) : undefined,
        dayOfWeek: dayOfWeek ? (String(dayOfWeek) as DayOfWeek) : undefined,
        wasteCategory: wasteCategory ? (String(wasteCategory) as WasteCategory) : undefined,
        isActive: isActive !== undefined ? isActive === 'true' || isActive === '1' : undefined,
        effectiveDate: effectiveDate ? String(effectiveDate) : undefined,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err: any) {
    handleScheduleError(err, res, next);
  }
});

/**
 * POST /api/v1/schedules
 * Municipal staff creates a new collection schedule.
 */
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const staffUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;

    const {
      localityId,
      routeName,
      vehicleId,
      driverUserId,
      dayOfWeek,
      frequency,
      wasteCategory,
      startTime,
      endTime,
      effectiveFrom,
      effectiveTo,
      isActive,
    } = req.body || {};

    if (!localityId || !dayOfWeek || !wasteCategory || !startTime || !endTime) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'localityId, dayOfWeek, wasteCategory, startTime, and endTime are required.',
        },
      });
      return;
    }

    const payload: CreateScheduleInput = {
      localityId: String(localityId),
      routeName: routeName ? String(routeName) : undefined,
      vehicleId: vehicleId ? String(vehicleId) : undefined,
      driverUserId: driverUserId ? String(driverUserId) : undefined,
      dayOfWeek: String(dayOfWeek) as DayOfWeek,
      frequency: frequency ? (String(frequency) as ScheduleFrequency) : undefined,
      wasteCategory: String(wasteCategory) as WasteCategory,
      startTime: String(startTime),
      endTime: String(endTime),
      effectiveFrom: effectiveFrom ? String(effectiveFrom) : undefined,
      effectiveTo: effectiveTo ? String(effectiveTo) : undefined,
      isActive: isActive !== undefined ? Boolean(isActive) : true,
    };

    const created = await ScheduleService.createSchedule(
      tenantId,
      staffUserId,
      roleName,
      payload
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Waste collection schedule created successfully.',
      data: created,
    });
  } catch (err: any) {
    handleScheduleError(err, res, next);
  }
});

/**
 * GET /api/v1/schedules/:id
 * Get single schedule details.
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const userId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const scheduleId = String(req.params.id);

    const schedule = await ScheduleService.getScheduleById(
      tenantId,
      userId,
      roleName,
      scheduleId
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: schedule,
    });
  } catch (err: any) {
    handleScheduleError(err, res, next);
  }
});

/**
 * PATCH /api/v1/schedules/:id
 * Municipal staff updates an existing collection schedule.
 */
router.patch('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const staffUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const scheduleId = String(req.params.id);

    const {
      localityId,
      routeName,
      vehicleId,
      driverUserId,
      dayOfWeek,
      frequency,
      wasteCategory,
      startTime,
      endTime,
      effectiveFrom,
      effectiveTo,
      isActive,
    } = req.body || {};

    const payload: UpdateScheduleInput = {
      localityId: localityId !== undefined ? String(localityId) : undefined,
      routeName: routeName !== undefined ? (routeName ? String(routeName) : null) : undefined,
      vehicleId: vehicleId !== undefined ? (vehicleId ? String(vehicleId) : null) : undefined,
      driverUserId: driverUserId !== undefined ? (driverUserId ? String(driverUserId) : null) : undefined,
      dayOfWeek: dayOfWeek !== undefined ? (String(dayOfWeek) as DayOfWeek) : undefined,
      frequency: frequency !== undefined ? (String(frequency) as ScheduleFrequency) : undefined,
      wasteCategory: wasteCategory !== undefined ? (String(wasteCategory) as WasteCategory) : undefined,
      startTime: startTime !== undefined ? String(startTime) : undefined,
      endTime: endTime !== undefined ? String(endTime) : undefined,
      effectiveFrom: effectiveFrom !== undefined ? String(effectiveFrom) : undefined,
      effectiveTo: effectiveTo !== undefined ? (effectiveTo ? String(effectiveTo) : null) : undefined,
      isActive: isActive !== undefined ? Boolean(isActive) : undefined,
    };

    const updated = await ScheduleService.updateSchedule(
      tenantId,
      staffUserId,
      roleName,
      scheduleId,
      payload
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Waste collection schedule updated successfully.',
      data: updated,
    });
  } catch (err: any) {
    handleScheduleError(err, res, next);
  }
});

/**
 * DELETE /api/v1/schedules/:id
 * Municipal staff deactivates or removes a schedule.
 */
router.delete('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const staffUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;
    const scheduleId = String(req.params.id);

    await ScheduleService.deleteSchedule(
      tenantId,
      staffUserId,
      roleName,
      scheduleId
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Waste collection schedule deleted or deactivated successfully.',
    });
  } catch (err: any) {
    handleScheduleError(err, res, next);
  }
});

export const scheduleRoutes = router;
