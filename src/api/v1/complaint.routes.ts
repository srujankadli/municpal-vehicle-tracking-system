import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { ComplaintService } from '../../services/complaint.service';
import { ComplaintCategory, ComplaintPriority, ComplaintStatus } from '../../types/complaint.types';

const router = Router();

// All complaint routes require authenticated user and verified tenant context
router.use(requireAuth);
router.use(requireVerifiedTenant);

const STAFF_ROLES = new Set([
  'MUNICIPAL_ADMIN',
  'FIELD_SUPERVISOR',
  'SUPERVISOR',
  'SUPER_ADMIN',
]);

/**
 * POST /api/v1/complaints
 * Citizen submits a new complaint.
 */
router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const citizenUserId = req.user!.userId;
    const role = req.tenant!.roleName;

    // Drivers are not permitted to submit citizen service complaints
    if (role === 'COLLECTION_STAFF' || role === 'DRIVER') {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_DRIVER_ACCESS',
          message: 'Drivers are not permitted to submit citizen complaints.',
        },
      });
      return;
    }

    const { localityId, propertyId, category, priority, description } = req.body || {};

    if (!localityId || !category || !description) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'localityId, category, and description are required.',
        },
      });
      return;
    }

    const complaint = await ComplaintService.submitComplaint(
      tenantId,
      citizenUserId,
      {
        localityId,
        propertyId,
        category: category as ComplaintCategory,
        priority: priority as ComplaintPriority,
        description,
      }
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: `Complaint ${complaint.ticketNumber} successfully submitted.`,
      data: complaint,
    });
  } catch (err: any) {
    handleComplaintError(err, res, next);
  }
});

/**
 * GET /api/v1/complaints/my
 * Citizen views their own submitted complaints history.
 */
router.get('/my', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const citizenUserId = req.user!.userId;

    const { page, limit, status, category } = req.query;

    const result = await ComplaintService.listCitizenComplaints(
      tenantId,
      citizenUserId,
      {
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        status: status as ComplaintStatus,
        category: category as ComplaintCategory,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err: any) {
    handleComplaintError(err, res, next);
  }
});

/**
 * GET /api/v1/complaints
 * Authorized municipal staff view complaint triage queue with filtering and pagination.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const callerUserId = req.user!.userId;
    const callerRole = req.tenant!.roleName;

    if (!STAFF_ROLES.has(callerRole)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_STAFF_ONLY',
          message: 'Only authorized municipal staff can access complaint triage.',
        },
      });
      return;
    }

    const { page, limit, status, category, localityId, assignedSupervisorId } = req.query;

    const result = await ComplaintService.listStaffComplaints(
      tenantId,
      callerUserId,
      callerRole,
      {
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        status: status as ComplaintStatus,
        category: category as ComplaintCategory,
        localityId: localityId as string,
        assignedSupervisorId: assignedSupervisorId as string,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err: any) {
    handleComplaintError(err, res, next);
  }
});

/**
 * GET /api/v1/complaints/:id
 * Retrieve single complaint details (citizen if owner, or municipal staff).
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const callerUserId = req.user!.userId;
    const callerRole = req.tenant!.roleName;
    const complaintId = Array.isArray(req.params.id) ? req.params.id[0] : (req.params.id as string);

    const complaint = await ComplaintService.getComplaintById(
      tenantId,
      callerUserId,
      callerRole,
      complaintId
    );

    res.status(200).json({
      status: 'SUCCESS',
      data: complaint,
    });
  } catch (err: any) {
    handleComplaintError(err, res, next);
  }
});

/**
 * PATCH /api/v1/complaints/:id/assign
 * Municipal staff assign or reassign complaint to a field supervisor.
 */
router.patch('/:id/assign', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const callerUserId = req.user!.userId;
    const callerRole = req.tenant!.roleName;
    const complaintId = Array.isArray(req.params.id) ? req.params.id[0] : (req.params.id as string);

    if (!STAFF_ROLES.has(callerRole)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_STAFF_ONLY',
          message: 'Only authorized municipal staff can assign complaints.',
        },
      });
      return;
    }

    const { supervisorId } = req.body || {};
    if (!supervisorId) {
      res.status(400).json({
        error: {
          code: 'MISSING_SUPERVISOR_ID',
          message: 'supervisorId is required.',
        },
      });
      return;
    }

    const updated = await ComplaintService.assignSupervisor(
      tenantId,
      callerUserId,
      callerRole,
      complaintId,
      supervisorId
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: `Complaint ${updated.ticketNumber} successfully assigned.`,
      data: updated,
    });
  } catch (err: any) {
    handleComplaintError(err, res, next);
  }
});

/**
 * PATCH /api/v1/complaints/:id/status
 * Municipal staff update complaint status and resolution notes.
 */
router.patch('/:id/status', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const callerUserId = req.user!.userId;
    const callerRole = req.tenant!.roleName;
    const complaintId = Array.isArray(req.params.id) ? req.params.id[0] : (req.params.id as string);

    if (!STAFF_ROLES.has(callerRole)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_STAFF_ONLY',
          message: 'Only authorized municipal staff can update complaint status.',
        },
      });
      return;
    }

    const { status, resolutionNotes, priority } = req.body || {};
    if (!status) {
      res.status(400).json({
        error: {
          code: 'MISSING_STATUS',
          message: 'status is required.',
        },
      });
      return;
    }

    const updated = await ComplaintService.updateComplaintStatus(
      tenantId,
      callerUserId,
      callerRole,
      complaintId,
      {
        status: status as ComplaintStatus,
        resolutionNotes,
        priority: priority as ComplaintPriority,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: `Complaint ${updated.ticketNumber} status updated to ${updated.status}.`,
      data: updated,
    });
  } catch (err: any) {
    handleComplaintError(err, res, next);
  }
});

/**
 * Standardized domain error mapper for complaint routes
 */
function handleComplaintError(err: any, res: Response, next: NextFunction): void {
  const msg: string = err?.message || '';

  if (
    msg.includes('INVALID_') ||
    msg.includes('MISSING_') ||
    msg.includes('RESOLUTION_NOTES_REQUIRED') ||
    msg.includes('REJECTION_REASON_REQUIRED') ||
    msg.includes('PROPERTY_LOCALITY_MISMATCH')
  ) {
    const code = msg.split(':')[0].trim();
    res.status(400).json({
      error: {
        code: code.length < 50 ? code : 'BAD_REQUEST',
        message: msg,
      },
    });
    return;
  }

  if (
    msg.includes('AUTH_FORBIDDEN_OBJECT_ACCESS') ||
    msg.includes('AUTH_PROPERTY_ACCESS_FORBIDDEN') ||
    msg.includes('FORBIDDEN_STAFF_ONLY') ||
    msg.includes('FORBIDDEN')
  ) {
    const code = msg.split(':')[0].trim();
    res.status(403).json({
      error: {
        code: code.length < 50 ? code : 'FORBIDDEN_ACCESS',
        message: msg,
      },
    });
    return;
  }

  if (
    msg.includes('RESOURCE_NOT_FOUND') ||
    msg.includes('LOCALITY_NOT_FOUND') ||
    msg.includes('PROPERTY_NOT_FOUND') ||
    msg.includes('SUPERVISOR_NOT_FOUND')
  ) {
    const code = msg.split(':')[0].trim();
    res.status(404).json({
      error: {
        code: code.length < 50 ? code : 'RESOURCE_NOT_FOUND',
        message: msg,
      },
    });
    return;
  }

  if (msg.includes('TERMINAL_STATUS_CONFLICT')) {
    res.status(409).json({
      error: {
        code: 'TERMINAL_STATUS_CONFLICT',
        message: msg,
      },
    });
    return;
  }

  next(err);
}

export default router;
