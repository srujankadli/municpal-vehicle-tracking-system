import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { BillingService } from '../../services/billing.service';

const router = Router();

router.use(requireAuth);
router.use(requireVerifiedTenant);

/**
 * Middleware: Strictly block drivers from all financial and billing endpoints
 */
function denyDriverFinancialAccess(req: Request, res: Response, next: NextFunction): void {
  const role = req.tenant?.roleName;
  if (role === 'COLLECTION_STAFF' || role === 'DRIVER') {
    res.status(403).json({
      error: {
        code: 'AUTH_FINANCIAL_ACCESS_FORBIDDEN',
        message: 'Drivers are strictly prohibited from viewing citizen financial details, bills, or payment records.',
      },
    });
    return;
  }
  next();
}

router.use(denyDriverFinancialAccess);

/**
 * POST /api/v1/billing/generate
 * Municipal authorities generate a monthly municipal assessment bill for a property.
 * Enforces duplicate-bill prevention and posts balanced double-entry journal entry.
 */
router.post('/generate', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const role = req.tenant!.roleName;
    const allowedRoles = ['MUNICIPAL_ADMIN', 'SUPERVISOR', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(role)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_MUNICIPAL_ADMIN_ONLY',
          message: 'Only municipal authorities can generate assessment bills.',
        },
      });
      return;
    }

    const { propertyId, billingPeriod, dueDate, customAmountMinorUnits, notes } = req.body;
    if (!propertyId || !billingPeriod) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'propertyId and billingPeriod (YYYY-MM) are required.',
        },
      });
      return;
    }

    const bill = await BillingService.generateMonthlyBill(
      req.tenant!.tenantId,
      { propertyId, billingPeriod, dueDate, customAmountMinorUnits, notes },
      req.user!.userId,
      role
    );

    res.status(201).json({
      status: 'SUCCESS',
      message: `Monthly assessment bill ${bill.billNumber} successfully generated and posted to general ledger.`,
      data: bill,
    });
  } catch (err: any) {
    if (err.message && err.message.includes('DUPLICATE_BILL_PREVENTED')) {
      res.status(409).json({
        error: {
          code: 'DUPLICATE_BILL_PREVENTED',
          message: err.message,
        },
      });
      return;
    }
    next(err);
  }
});

/**
 * GET /api/v1/billing/bills
 * Lists monthly bills.
 * - Citizens: strictly view bills for their owned properties.
 * - Municipal authorities: view municipal bills with optional filters.
 * - Drivers: strictly forbidden (denied by denyDriverFinancialAccess).
 */
router.get('/bills', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const filters = {
      billingPeriod: req.query.billingPeriod as string | undefined,
      status: req.query.status as string | undefined,
      propertyId: req.query.propertyId as string | undefined,
      driverId: req.query.driverId as string | undefined,
      localityId: req.query.localityId as string | undefined,
      limit: req.query.limit ? parseInt(req.query.limit as string, 10) : 100,
    };

    const bills = await BillingService.listMonthlyBills(
      req.tenant!.tenantId,
      req.user!.userId,
      req.tenant!.roleName,
      filters
    );

    res.json({
      status: 'SUCCESS',
      count: bills.length,
      data: bills,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/billing/monthly-summary
 * Aggregates monthly collection report grouped by period, route, and driver.
 * Municipal authorities only. Citizens and drivers forbidden.
 */
router.get('/monthly-summary', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const role = req.tenant!.roleName;
    const allowedRoles = ['MUNICIPAL_ADMIN', 'SUPERVISOR', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(role)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN_MUNICIPAL_ADMIN_ONLY',
          message: 'Only municipal authorities can view collection summaries.',
        },
      });
      return;
    }

    const billingPeriod = (req.query.billingPeriod as string) || new Date().toISOString().slice(0, 7);
    const summary = await BillingService.getMonthlyCollectionSummary(
      req.tenant!.tenantId,
      billingPeriod,
      role
    );

    res.json({
      status: 'SUCCESS',
      data: summary,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/billing/receipts/:receiptNumber
 * Retrieve verified payment receipt.
 * - Issued only for confirmed payments.
 * - Citizens can only view their own receipts.
 */
router.get('/receipts/:receiptNumber', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const receiptNumber = Array.isArray(req.params.receiptNumber)
      ? req.params.receiptNumber[0]
      : (req.params.receiptNumber as string);

    const receipt = await BillingService.getReceipt(
      req.tenant!.tenantId,
      receiptNumber,
      req.user!.userId,
      req.tenant!.roleName
    );

    res.json({
      status: 'SUCCESS',
      data: receipt,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
