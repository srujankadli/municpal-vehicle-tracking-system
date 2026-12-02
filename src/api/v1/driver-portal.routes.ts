import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { DriverAccountService } from '../../services/driver-account.service';
import { CashPaymentService } from '../../services/cash-payment.service';
import { BillingService } from '../../services/billing.service';
import { DriverWorkforceService } from '../../services/driver-workforce.service';

const router = Router();

router.use(requireAuth);
router.use(requireVerifiedTenant);

/**
 * Middleware: Strictly restrict Driver Portal to COLLECTION_STAFF and DRIVER roles.
 */
function requireDriverRole(req: Request, res: Response, next: NextFunction): void {
  const role = req.tenant?.roleName;
  if (role !== 'COLLECTION_STAFF' && role !== 'DRIVER' && role !== 'MUNICIPAL_ADMIN' && role !== 'SUPER_ADMIN') {
    res.status(403).json({
      error: {
        code: 'AUTH_DRIVER_ONLY_ENDPOINT',
        message: 'Driver Portal endpoints are restricted to authenticated collection staff and drivers.',
      },
    });
    return;
  }
  next();
}

router.use(requireDriverRole);

/**
 * GET /api/v1/driver/me/profile or /api/v1/driver/profile
 * Driver views their own operational profile, current shift, route assignment, and stop statistics.
 */
router.get(['/me/profile', '/profile'], async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const roleName = req.tenant!.roleName;

    const profile = await DriverWorkforceService.getDriverDetail(
      tenantId,
      driverUserId,
      roleName,
      driverUserId
    );

    res.json({
      status: 'SUCCESS',
      data: profile,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/driver/assignments
 * Returns bills and properties on the driver's authorized route/shift.
 */
router.get('/assignments', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;

    const assignments = await BillingService.listDriverAssignedCollections(tenantId, driverUserId);

    res.json({
      status: 'SUCCESS',
      count: assignments.length,
      data: assignments,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/driver/collections
 * Driver views ONLY their own payment collections.
 */
router.get('/collections', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;

    const collections = await CashPaymentService.listCollectionsForDriver(tenantId, driverUserId);

    res.json({
      status: 'SUCCESS',
      count: collections.length,
      data: collections,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/driver/cash/record or /api/v1/driver/cash-collections
 * Driver records a physical cash collection at doorstep.
 */
router.post(['/cash/record', '/cash-collections'], async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const driverRole = req.tenant!.roleName;
    const { billId, amountMinorUnits, verificationMethod, notes } = req.body;

    if (!billId || amountMinorUnits === undefined || amountMinorUnits === null) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'billId and amountMinorUnits are required.',
        },
      });
      return;
    }

    const result = await CashPaymentService.recordCashCollection(
      tenantId,
      driverUserId,
      driverRole,
      { billId, amountMinorUnits, verificationMethod, notes }
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Cash collection recorded. Citizen OTP challenge issued.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/driver/cash/confirm-otp or /api/v1/driver/cash-collections/verify-otp
 * Driver enters the citizen's 6-digit OTP to confirm cash handover.
 */
router.post(['/cash/confirm-otp', '/cash-collections/verify-otp'], async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const { collectionReference, otp } = req.body;

    if (!collectionReference || !otp) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'collectionReference and otp are required.',
        },
      });
      return;
    }

    const result = await CashPaymentService.confirmCashWithOtp(
      tenantId,
      driverUserId,
      collectionReference,
      otp
    );

    res.json({
      status: 'SUCCESS',
      message: 'Cash collection verified and settled.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/driver/receiving-accounts
 * Driver views their own receiving accounts and verification statuses.
 */
router.get(['/receiving-accounts', '/receiving-account'], async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;

    const accounts = await DriverAccountService.listDriverAccounts(tenantId, driverUserId);

    res.json({
      status: 'SUCCESS',
      count: accounts.length,
      data: accounts,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/driver/receiving-accounts
 * Driver submits a new receiving account for municipal verification.
 */
router.post(['/receiving-accounts', '/receiving-account'], async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const tenantId = req.tenant!.tenantId;
    const driverUserId = req.user!.userId;
    const driverRole = req.tenant!.roleName;
    const { accountType, accountIdentifier, accountHolderName, bankIfsc } = req.body;

    if (!accountType || !accountIdentifier || !accountHolderName) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'accountType, accountIdentifier, and accountHolderName are required.',
        },
      });
      return;
    }

    const account = await DriverAccountService.submitAccount(
      tenantId,
      driverUserId,
      { accountType, accountIdentifier, accountHolderName, bankIfsc },
      driverUserId,
      driverRole
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Driver receiving account submitted for municipal verification.',
      data: account,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
