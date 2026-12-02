import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { query, withTenantTransaction } from '../../db/pool';
import {
  ComplianceWorkflowService,
  ComplianceWorkflowError,
} from '../../services/compliance-workflow.service';
import {
  PROVISIONAL_VIOLATION_CATEGORIES,
} from '../../types/compliance.types';

const router = Router();

// All compliance workflow endpoints require authentication and verified tenant context
router.use(requireAuth);
router.use(requireVerifiedTenant);

/**
 * GET /api/v1/compliance/categories
 * Returns controlled provisional violation categories for waste segregation.
 */
router.get('/categories', (req: Request, res: Response): void => {
  res.status(200).json({
    status: 'SUCCESS',
    data: Object.values(PROVISIONAL_VIOLATION_CATEGORIES),
  });
});

/**
 * POST /api/v1/compliance/driver/inspections
 * Driver records an inspection for an assigned household stop.
 * Implements Option A (Collect and Report) and Safety Exceptions (Refuse Unsafe Waste).
 */
router.post(
  '/driver/inspections',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const {
        householdId,
        stopLogId,
        vehicleId,
        inspectionOutcome,
        safetyHazardCategory,
        violationCategory,
        driverNotes,
      } = req.body;

      if (!householdId) {
        res.status(400).json({
          error: {
            code: 'MISSING_HOUSEHOLD_ID',
            message: 'Field "householdId" is required to record a household compliance inspection.',
          },
        });
        return;
      }

      if (!inspectionOutcome) {
        res.status(400).json({
          error: {
            code: 'MISSING_INSPECTION_OUTCOME',
            message: 'Field "inspectionOutcome" is required.',
          },
        });
        return;
      }

      const result = await ComplianceWorkflowService.createInspection(
        {
          tenantId: req.tenant!.tenantId,
          driverUserId: req.user!.userId,
          householdId,
          stopLogId,
          vehicleId,
          inspectionOutcome,
          safetyHazardCategory,
          violationCategory,
          driverNotes,
        },
        req.tenant!.roleName
      );

      res.status(201).json({
        status: 'SUCCESS',
        data: result,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/driver/inspections
 * Retrieves inspections recorded by the authenticated driver.
 */
router.get(
  '/driver/inspections',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

      const inspections = await ComplianceWorkflowService.listDriverInspections(
        req.tenant!.tenantId,
        req.user!.userId,
        req.tenant!.roleName,
        { limit, offset }
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: inspections,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/driver/properties/:propertyId/households
 * Driver: Lists verified households for an assigned property stop.
 */
router.get(
  '/driver/properties/:propertyId/households',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const propertyId = Array.isArray(req.params.propertyId) ? req.params.propertyId[0] : req.params.propertyId;
      const households = await ComplianceWorkflowService.listHouseholdsForDriverProperty(
        req.tenant!.tenantId,
        req.user!.userId,
        req.tenant!.roleName,
        propertyId
      );

      res.status(200).json({
        status: 'SUCCESS',
        count: households.length,
        data: households,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/citizen/households
 * Citizen: Lists verified households the citizen is registered as an occupant of.
 */
router.get(
  '/citizen/households',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const households = await ComplianceWorkflowService.listCitizenHouseholds(
        req.tenant!.tenantId,
        req.user!.userId
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: households,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/citizen/inspections
 * Citizen: Lists compliance inspections for citizen's households only.
 */
router.get(
  '/citizen/inspections',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const householdId = req.query.householdId as string | undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

      const inspections = await ComplianceWorkflowService.listCitizenInspections(
        req.tenant!.tenantId,
        req.user!.userId,
        { householdId, limit, offset }
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: inspections,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/citizen/violations
 * Citizen: Lists violation reports for citizen's households only.
 */
router.get(
  '/citizen/violations',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const householdId = req.query.householdId as string | undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

      const violations = await ComplianceWorkflowService.listCitizenViolations(
        req.tenant!.tenantId,
        req.user!.userId,
        { householdId, limit, offset }
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: violations,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/citizen/violations/:id
 * Citizen: Retrieves specific violation details, strictly verifying household ownership.
 */
router.get(
  '/citizen/violations/:id',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const violationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

      const result = await ComplianceWorkflowService.getCitizenViolationById(
        violationId,
        req.tenant!.tenantId,
        req.user!.userId
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: result,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/supervisor/violations
 * Supervisor: Lists pending and historical violation reports in tenant scope.
 */
router.get(
  '/supervisor/violations',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!['FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN'].includes(req.tenant!.roleName)) {
        res.status(403).json({
          error: {
            code: 'FORBIDDEN_SUPERVISOR_ACTION',
            message: 'Driver or citizen accounts cannot access supervisor violations.',
          },
        });
        return;
      }

      const workflowStatus = req.query.workflowStatus as any;
      const householdId = req.query.householdId as string | undefined;
      const isRepeatOnly = req.query.isRepeatOnly === 'true';
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

      const violations = await ComplianceWorkflowService.listSupervisorViolations(
        req.tenant!.tenantId,
        req.user!.userId,
        { workflowStatus, householdId, isRepeatOnly, limit, offset }
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: violations,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * POST /api/v1/compliance/supervisor/violations/:id/review
 * Supervisor: Submits a review decision (ISSUE_WARNING, RECOMMEND_PENALTY, DISMISS, REINSPECT).
 */
router.post(
  '/supervisor/violations/:id/review',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const violationReportId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const { supervisorDecision, supervisorNotes } = req.body;

      if (!supervisorDecision) {
        res.status(400).json({
          error: {
            code: 'MISSING_SUPERVISOR_DECISION',
            message: 'Field "supervisorDecision" is required.',
          },
        });
        return;
      }

      const updatedViolation = await ComplianceWorkflowService.reviewViolation(
        {
          tenantId: req.tenant!.tenantId,
          supervisorUserId: req.user!.userId,
          violationReportId,
          supervisorDecision,
          supervisorNotes,
        },
        req.tenant!.roleName
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: updatedViolation,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/admin/overview
 * Municipal Admin: Aggregated tenant compliance KPIs and statistics.
 */
router.get(
  '/admin/overview',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!['MUNICIPAL_ADMIN', 'SUPER_ADMIN'].includes(req.tenant!.roleName)) {
        res.status(403).json({
          error: {
            code: 'FORBIDDEN_ADMIN_ACTION',
            message: 'Only municipal administrators can access the compliance overview.',
          },
        });
        return;
      }

      const stats = await ComplianceWorkflowService.getAdminOverview(
        req.tenant!.tenantId,
        req.user!.userId,
        req.tenant!.roleName
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: stats,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/inspections/:id
 * Retrieves full inspection details by ID (with role and ownership enforcement).
 */
router.get(
  '/inspections/:id',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const inspectionId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

      const result = await ComplianceWorkflowService.getInspectionById(
        inspectionId,
        req.tenant!.tenantId,
        req.user!.userId,
        req.tenant!.roleName
      );

      res.status(200).json({
        status: 'SUCCESS',
        data: result,
      });
    } catch (err: any) {
      if (err instanceof ComplianceWorkflowError) {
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
 * GET /api/v1/compliance/today-schedule
 * Returns today's statutory waste stream schedule according to the municipal timetable.
 */
router.get('/today-schedule', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'] as const;
    const todayIndex = new Date().getDay();
    const dayOfWeek = DAYS[todayIndex];

    const SCHEDULE_RULES: Record<string, { category: string; categoryLabel: string; binColor: string; standardFinePaise: number }> = {
      MONDAY: { category: 'WET_WASTE', categoryLabel: 'Wet / Organic Waste (Kitchen & Food Residuals)', binColor: 'Green', standardFinePaise: 20000 },
      TUESDAY: { category: 'DRY_RECYCLABLE', categoryLabel: 'Dry Recyclable Waste (Paper, Cardboard, Plastic)', binColor: 'Blue', standardFinePaise: 20000 },
      WEDNESDAY: { category: 'WET_WASTE', categoryLabel: 'Wet / Organic Waste (Kitchen & Food Residuals)', binColor: 'Green', standardFinePaise: 20000 },
      THURSDAY: { category: 'DRY_RECYCLABLE', categoryLabel: 'Dry Recyclable Waste (Paper, Metal, Dry Plastics)', binColor: 'Blue', standardFinePaise: 20000 },
      FRIDAY: { category: 'WET_WASTE', categoryLabel: 'Wet / Organic Waste (Kitchen & Food Residuals)', binColor: 'Green', standardFinePaise: 20000 },
      SATURDAY: { category: 'DOMESTIC_HAZARDOUS', categoryLabel: 'Sanitary, E-Waste & Domestic Hazardous', binColor: 'Red', standardFinePaise: 50000 },
      SUNDAY: { category: 'MIXED_BULK_SWEEP', categoryLabel: 'Bulk Garden Waste & Comprehensive Sweep', binColor: 'Black', standardFinePaise: 20000 },
    };

    const rule = SCHEDULE_RULES[dayOfWeek] || SCHEDULE_RULES.MONDAY;

    res.status(200).json({
      status: 'SUCCESS',
      schedule: {
        dayOfWeek,
        ...rule,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/compliance/driver/fines/household
 * Driver levies an on-the-spot statutory segregation fine with photo proof.
 */
router.post('/driver/fines/household', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const {
      householdId,
      propertyId,
      scheduledWasteCategory,
      wasteCategoryPresented,
      violationReason,
      fineAmountPaise,
      photoEvidence,
      notes,
    } = req.body;

    if (!violationReason || !wasteCategoryPresented) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Violation reason and waste category presented are required.',
        },
      });
      return;
    }

    if (!photoEvidence) {
      res.status(400).json({
        error: {
          code: 'PHOTO_REQUIRED',
          message: 'Photographic proof of unsegregated waste is mandatory under municipal audit rules.',
        },
      });
      return;
    }

    let targetPropertyId = propertyId;
    let targetHouseholdId = householdId || null;
    if (householdId && !targetPropertyId) {
      const hRes = await query('SELECT property_id FROM households WHERE id = $1', [householdId]);
      targetPropertyId = hRes.rows[0]?.property_id;
    }

    if (!targetPropertyId) {
      const stopRes = await query(
        `SELECT property_id FROM properties WHERE tenant_id = $1 LIMIT 1`,
        [tenantId]
      );
      targetPropertyId = stopRes.rows[0]?.property_id || stopRes.rows[0]?.id;
    }

    const fineNumber = 'FINE-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);
    const amount = fineAmountPaise ? parseInt(fineAmountPaise, 10) : 20000;

    const insertRes = await withTenantTransaction(tenantId, async (client) => {
      let propId = targetPropertyId;
      if (!propId) {
        const stopRes = await client.query(
          `SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1`,
          [tenantId]
        );
        propId = stopRes.rows[0]?.id;
      }

      return client.query(
        `INSERT INTO compliance_fines (
           tenant_id, fine_number, household_id, property_id, driver_user_id,
           scheduled_waste_category, waste_category_presented, violation_reason,
           fine_amount_paise, photo_evidence_data, notes, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'ISSUED')
         RETURNING *`,
        [
          tenantId,
          fineNumber,
          targetHouseholdId,
          propId,
          driverUserId,
          scheduledWasteCategory || 'WET_WASTE',
          wasteCategoryPresented,
          violationReason,
          amount,
          photoEvidence,
          notes || null,
        ]
      );
    });

    res.status(201).json({
      status: 'SUCCESS',
      fine: insertRes.rows[0],
      message: `Statutory fine ${fineNumber} of ₹${(amount / 100).toFixed(2)} levied with photo evidence.`,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/compliance/driver/fines/roadside
 * Driver records illegal roadside dumping penalty with photo proof.
 */
router.post('/driver/fines/roadside', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const {
      locationStreet,
      offenderDescription,
      violationType,
      fineAmountPaise,
      photoEvidence,
      notes,
    } = req.body;

    if (!locationStreet || !locationStreet.trim()) {
      res.status(400).json({
        error: {
          code: 'LOCATION_REQUIRED',
          message: 'Street or road location is required.',
        },
      });
      return;
    }

    if (!photoEvidence) {
      res.status(400).json({
        error: {
          code: 'PHOTO_REQUIRED',
          message: 'Photographic proof of roadside littering/dumping is mandatory.',
        },
      });
      return;
    }

    const fineNumber = 'ROAD-FINE-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);
    const amount = fineAmountPaise ? parseInt(fineAmountPaise, 10) : 100000;

    const insertRes = await withTenantTransaction(tenantId, async (client) => {
      return client.query(
        `INSERT INTO roadside_littering_fines (
           tenant_id, fine_number, driver_user_id, location_street,
           offender_description, violation_type, fine_amount_paise,
           photo_evidence_data, driver_notes, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ISSUED')
         RETURNING *`,
        [
          tenantId,
          fineNumber,
          driverUserId,
          locationStreet.trim(),
          offenderDescription || 'Unidentified Roadside Violator / Illegal Dump Spot',
          violationType || 'ILLEGAL_ROADSIDE_DUMPING',
          amount,
          photoEvidence,
          notes || null,
        ]
      );
    });

    res.status(201).json({
      status: 'SUCCESS',
      fine: insertRes.rows[0],
      message: `Roadside littering penalty ${fineNumber} of ₹${(amount / 100).toFixed(2)} recorded with photo evidence.`,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/compliance/driver/fines/summary
 * Retrieves driver's enforcement KPIs and shift fines log.
 */
router.get('/driver/fines/summary', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;

    const { hhFinesRes, roadFinesRes, recentFinesRes } = await withTenantTransaction(tenantId, async (client) => {
      const hh = await client.query(
        `SELECT count(*)::int as count, COALESCE(sum(fine_amount_paise), 0)::bigint as sum
         FROM compliance_fines
         WHERE tenant_id = $1 AND driver_user_id = $2 AND violation_date = CURRENT_DATE`,
        [tenantId, driverUserId]
      );

      const road = await client.query(
        `SELECT count(*)::int as count, COALESCE(sum(fine_amount_paise), 0)::bigint as sum
         FROM roadside_littering_fines
         WHERE tenant_id = $1 AND driver_user_id = $2 AND created_at >= CURRENT_DATE`,
        [tenantId, driverUserId]
      );

      const recent = await client.query(
        `SELECT id, fine_number, 'HOUSEHOLD_SEGREGATION' as type, fine_amount_paise,
                violation_reason as details, photo_evidence_data, created_at, status
         FROM compliance_fines
         WHERE tenant_id = $1 AND driver_user_id = $2
         UNION ALL
         SELECT id, fine_number, 'ROADSIDE_LITTERING' as type, fine_amount_paise,
                location_street || ' — ' || offender_description as details, photo_evidence_data, created_at, status
         FROM roadside_littering_fines
         WHERE tenant_id = $1 AND driver_user_id = $2
         ORDER BY created_at DESC
         LIMIT 10`,
        [tenantId, driverUserId]
      );

      return { hhFinesRes: hh, roadFinesRes: road, recentFinesRes: recent };
    });

    const hhCount = hhFinesRes.rows[0]?.count || 0;
    const hhSum = parseInt(hhFinesRes.rows[0]?.sum || '0', 10);
    const roadCount = roadFinesRes.rows[0]?.count || 0;
    const roadSum = parseInt(roadFinesRes.rows[0]?.sum || '0', 10);

    res.status(200).json({
      status: 'SUCCESS',
      stats: {
        household_fines_today: hhCount,
        household_fines_amount_paise: hhSum,
        roadside_fines_today: roadCount,
        roadside_fines_amount_paise: roadSum,
        total_fines_amount_today_paise: hhSum + roadSum,
      },
      recent_fines: recentFinesRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

export default router;

