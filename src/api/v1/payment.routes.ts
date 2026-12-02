import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { paymentPreAuthIpRateLimiter, paymentUserRateLimiter } from '../middleware/rate-limit.middleware';
import { PaymentService } from '../../services/payment.service';
import { CashPaymentService } from '../../services/cash-payment.service';
import { getCurrentBillingPeriod } from '../../utils/billing-calendar';

const router = Router();

export function requireCitizenRole(req: Request, res: Response, next: NextFunction): void {
  if (!req.tenant) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Tenant context required for payment operations.',
      },
    });
    return;
  }

  if (req.tenant.roleName !== 'CITIZEN') {
    res.status(403).json({
      error: {
        code: 'AUTH_CITIZEN_ONLY_ENDPOINT',
        message: 'Payment portal endpoints are restricted to authenticated citizens.',
      },
    });
    return;
  }

  next();
}

/**
 * POST /api/v1/payments/create-order
 * Authenticated Citizen initiates an online payment order for municipal services.
 * Protected by dual-layer rate limiting:
 * 1. paymentPreAuthIpRateLimiter (pre-auth IP flood defense)
 * 2. paymentUserRateLimiter (post-auth verified user & tenant quota)
 */
router.post(
  '/create-order',
  paymentPreAuthIpRateLimiter,
  requireAuth,
  requireVerifiedTenant,
  requireCitizenRole,
  paymentUserRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const citizenUserId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;

      const { billId, propertyId, paymentMethod, amountMinorUnits, currency, idempotencyKey } = req.body;

      if (!paymentMethod) {
        return res.status(400).json({
          error: {
            code: 'MISSING_PAYMENT_METHOD',
            message: 'paymentMethod is required.',
          },
        });
      }

      if (amountMinorUnits === undefined || amountMinorUnits === null) {
        return res.status(400).json({
          error: {
            code: 'MISSING_AMOUNT',
            message: 'amountMinorUnits in integer minor units (paise) is required.',
          },
        });
      }

      const result = await PaymentService.createPaymentOrder(citizenUserId, tenantId, {
        billId,
        propertyId,
        paymentMethod,
        amountMinorUnits,
        currency,
        idempotencyKey,
      });

      return res.status(201).json({
        status: 'SUCCESS',
        data: {
          payment: result.paymentTransaction,
          order: result.gatewayOrder,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/payments/sandbox/simulate-outcome
 * Local-only sandbox payment simulator endpoint.
 * Protected by rate limiting, authentication, and verified tenant context.
 * Server verifies outcome by invoking handleWebhook with authentic HMAC signature,
 * ensuring complete production-grade double-entry ledger posting and event deduplication.
 */
router.post(
  '/sandbox/simulate-outcome',
  paymentPreAuthIpRateLimiter,
  requireAuth,
  requireVerifiedTenant,
  paymentUserRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;
      const userRole = req.tenant!.roleName;

      const { paymentTransactionId, outcome, failureReason } = req.body;

      if (!paymentTransactionId) {
        return res.status(400).json({
          error: {
            code: 'MISSING_PAYMENT_TRANSACTION_ID',
            message: 'paymentTransactionId is required for sandbox outcome simulation.',
          },
        });
      }

      if (!outcome || !['SUCCESS', 'FAILURE', 'PENDING', 'CANCELLED', 'TIMEOUT', 'DUPLICATE_NOTIFICATION'].includes(outcome)) {
        return res.status(400).json({
          error: {
            code: 'INVALID_SIMULATION_OUTCOME',
            message: 'outcome must be one of SUCCESS, FAILURE, PENDING, CANCELLED, TIMEOUT, or DUPLICATE_NOTIFICATION.',
          },
        });
      }

      const result = await PaymentService.simulateSandboxOutcome(
        userId,
        tenantId,
        userRole,
        {
          paymentTransactionId,
          outcome,
          failureReason,
        }
      );

      return res.status(200).json({
        status: 'SUCCESS',
        data: result,
      });
    } catch (err: any) {
      if (err.message && err.message.startsWith('AUTH_FORBIDDEN_SIMULATION')) {
        return res.status(403).json({
          error: {
            code: 'AUTH_FORBIDDEN_SIMULATION',
            message: err.message,
          },
        });
      }
      if (err.message && err.message.startsWith('PAYMENT_NOT_FOUND')) {
        return res.status(404).json({
          error: {
            code: 'PAYMENT_NOT_FOUND',
            message: err.message,
          },
        });
      }
      if (err.message && (err.message.startsWith('PAYMENT_ALREADY_COMPLETED') || err.message.startsWith('PAYMENT_ALREADY_FAILED'))) {
        return res.status(409).json({
          error: {
            code: 'PAYMENT_STATUS_CONFLICT',
            message: err.message,
          },
        });
      }
      if (err.message && err.message.startsWith('FORBIDDEN_SANDBOX')) {
        return res.status(403).json({
          error: {
            code: 'FORBIDDEN_SANDBOX',
            message: err.message,
          },
        });
      }
      next(err);
    }
  }
);


/**
 * GET /api/v1/payments/bills
 * Lists municipal assessment bills for the authenticated citizen with optional period and status filtering.
 */
router.get(
  '/bills',
  requireAuth,
  requireVerifiedTenant,
  requireCitizenRole,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const citizenUserId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;

      const filters = {
        billingPeriod: req.query.billingPeriod as string | undefined,
        status: req.query.status as string | undefined,
        propertyId: req.query.propertyId as string | undefined,
      };

      const bills = await PaymentService.listCitizenBills(tenantId, citizenUserId, filters);
      const currentBillingPeriod = getCurrentBillingPeriod();

      return res.json({
        status: 'SUCCESS',
        data: {
          bills,
          count: bills.length,
          currentBillingPeriod,
          selectedBillingPeriod: filters.billingPeriod || 'ALL',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/payments/history
 * Lists payment transactions for the authenticated citizen.
 */
router.get(
  '/history',
  requireAuth,
  requireVerifiedTenant,
  requireCitizenRole,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const citizenUserId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;

      const payments = await PaymentService.listCitizenPayments(tenantId, citizenUserId);

      return res.json({
        status: 'SUCCESS',
        data: {
          payments,
          count: payments.length,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/payments/:id
 * Retrieve details of a specific payment transaction with object-level authorization.
 */
router.get(
  '/:id',
  requireAuth,
  requireVerifiedTenant,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;
      const role = req.tenant!.roleName;
      const paymentId = req.params.id as string;

      const payment = await PaymentService.getPayment(tenantId, paymentId, userId, role);

      return res.json({
        status: 'SUCCESS',
        data: {
          payment,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/payments/cash/acknowledge or /api/v1/payments/cash/:ref/confirm
 * Authenticated Citizen confirms cash handover recorded by their driver.
 */
router.post(
  ['/cash/acknowledge', '/cash/:ref/confirm', '/cash/:ref/acknowledge'],
  requireAuth,
  requireVerifiedTenant,
  requireCitizenRole,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const citizenUserId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;
      const collectionReference = (req.body.collectionReference || req.params.ref) as string;

      if (!collectionReference) {
        return res.status(400).json({
          error: {
            code: 'MISSING_COLLECTION_REFERENCE',
            message: 'collectionReference is required.',
          },
        });
      }

      const result = await CashPaymentService.confirmCashByCitizen(
        tenantId,
        citizenUserId,
        collectionReference
      );

      return res.json({
        status: 'SUCCESS',
        message: 'Cash payment confirmed and bill settled.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/payments/cash/dispute or /api/v1/payments/cash/:ref/dispute
 * Authenticated Citizen disputes an erroneous or uncollected cash claim.
 */
router.post(
  ['/cash/dispute', '/cash/:ref/dispute'],
  requireAuth,
  requireVerifiedTenant,
  requireCitizenRole,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const citizenUserId = req.user!.userId;
      const tenantId = req.tenant!.tenantId;
      const collectionReference = (req.body.collectionReference || req.params.ref) as string;
      const disputeReason = (req.body.disputeReason || req.body.reason) as string;

      if (!collectionReference || !disputeReason) {
        return res.status(400).json({
          error: {
            code: 'MISSING_REQUIRED_FIELDS',
            message: 'collectionReference and disputeReason are required.',
          },
        });
      }

      const result = await CashPaymentService.disputeCashByCitizen(
        tenantId,
        citizenUserId,
        collectionReference,
        disputeReason
      );

      return res.json({
        status: 'SUCCESS',
        message: 'Cash payment dispute recorded and queued for municipal review.',
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
