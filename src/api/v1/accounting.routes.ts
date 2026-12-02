import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireVerifiedTenant } from '../middleware/tenant.middleware';
import { AccountingService } from '../../services/accounting.service';
import { ReconciliationService } from '../../services/reconciliation.service';
import { DriverAccountService } from '../../services/driver-account.service';
import { CashPaymentService } from '../../services/cash-payment.service';

const router = Router();

router.use(requireAuth);
router.use(requireVerifiedTenant);

function requireAccountingRole(req: Request, res: Response, next: NextFunction): void {
  const allowedRoles = ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'];
  if (!req.tenant || !allowedRoles.includes(req.tenant.roleName)) {
    res.status(403).json({
      error: {
        code: 'FORBIDDEN_MUNICIPAL_ADMIN_ONLY',
        message: 'Accounting and financial operations are restricted to municipal administrative roles.',
      },
    });
    return;
  }
  next();
}

router.use(requireAccountingRole);

/**
 * GET /api/v1/accounting/accounts
 * List Chart of Accounts for current verified tenant
 */
router.get('/accounts', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const accounts = await AccountingService.getChartOfAccounts(req.tenant!.tenantId);
    res.json({
      count: accounts.length,
      data: accounts,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/accounting/journals
 * Create a new DRAFT journal entry with balanced lines
 */
router.post('/journals', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { postingDate, businessEventType, businessEventId, currency, description, lines } = req.body;

    if (!postingDate || !businessEventType || !businessEventId || !description || !lines) {
      res.status(400).json({
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'postingDate, businessEventType, businessEventId, description, and lines are required.',
        },
      });
      return;
    }

    const draft = await AccountingService.createJournalDraft(
      req.tenant!.tenantId,
      {
        postingDate,
        businessEventType,
        businessEventId,
        currency,
        description,
        lines,
      },
      req.user!.userId
    );

    res.status(201).json({
      data: draft,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/accounting/journals/:id/post
 * Post a draft journal entry atomically with row locking and invariant verification
 */
router.post('/journals/:id/post', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const journalEntryId = Array.isArray(req.params.id) ? req.params.id[0] : (req.params.id as string);
    const posted = await AccountingService.postJournalEntry(
      req.tenant!.tenantId,
      journalEntryId,
      req.user!.userId
    );

    res.json({
      message: 'Journal entry successfully posted.',
      data: posted,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/accounting/journals/:id/reverse
 * Create a separate, balanced compensating reversal entry.
 * STRICT IMMUTABILITY: The original entry remains in POSTED status.
 */
router.post('/journals/:id/reverse', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const journalEntryId = Array.isArray(req.params.id) ? req.params.id[0] : (req.params.id as string);
    const { reason } = req.body;

    const result = await AccountingService.createCompensatingReversal(
      req.tenant!.tenantId,
      journalEntryId,
      req.user!.userId,
      reason
    );

    res.status(201).json({
      message: 'Compensating reversal successfully created and posted. Original entry remains immutable.',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/accounting/journals
 * List journal entries with balanced lines for the verified tenant
 */
router.get('/journals', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
    const journals = await AccountingService.getJournalEntries(req.tenant!.tenantId, limit);
    res.json({
      count: journals.length,
      data: journals,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/accounting/trial-balance
 * Computes per-account debit/credit totals and verifies double-entry mathematical balance
 */
router.get('/trial-balance', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const report = await AccountingService.getTrialBalance(req.tenant!.tenantId);
    res.json({
      status: 'SUCCESS',
      data: report,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/accounting/reconciliation
 * Comprehensive multi-way reconciliation comparing bills, payments, gateway events, and posted ledger entries
 */
router.get('/reconciliation', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const summary = await ReconciliationService.reconcileTenant(
      req.tenant!.tenantId,
      req.user!.userId,
      req.tenant!.roleName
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
 * GET /api/v1/accounting/audit-logs
 * List immutable append-only financial audit logs
 */
router.get('/audit-logs', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
    const logs = await AccountingService.getFinancialAuditLogs(req.tenant!.tenantId, limit);
    res.json({
      status: 'SUCCESS',
      count: logs.length,
      data: logs,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/accounting/driver-accounts
 * Review driver receiving accounts within the tenant
 */
router.get('/driver-accounts', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const statusFilter = req.query.status as any;
    const accounts = await DriverAccountService.listAccountsForReview(req.tenant!.tenantId, statusFilter);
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
 * POST /api/v1/accounting/driver-accounts/:id/verify
 * Municipal authority approves and verifies a driver's receiving account
 */
router.post('/driver-accounts/:id/verify', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const account = await DriverAccountService.verifyAccount(
      req.tenant!.tenantId,
      req.params.id as string,
      req.user!.userId,
      req.tenant!.roleName,
      req.body.notes
    );
    res.json({
      status: 'SUCCESS',
      data: account,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/accounting/driver-accounts/:id/reject
 * Municipal authority rejects a driver's receiving account
 */
router.post('/driver-accounts/:id/reject', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const account = await DriverAccountService.rejectAccount(
      req.tenant!.tenantId,
      req.params.id as string,
      req.user!.userId,
      req.tenant!.roleName,
      req.body.reason
    );
    res.json({
      status: 'SUCCESS',
      data: account,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/accounting/driver-accounts/:id/revoke
 * Municipal authority revokes a previously verified receiving account
 */
router.post('/driver-accounts/:id/revoke', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const account = await DriverAccountService.revokeAccount(
      req.tenant!.tenantId,
      req.params.id as string,
      req.user!.userId,
      req.tenant!.roleName,
      req.body.reason
    );
    res.json({
      status: 'SUCCESS',
      data: account,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/accounting/cash-collections
 * List doorstep cash collections across the municipality with verification status
 */
router.get('/cash-collections', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const collections = await CashPaymentService.listCollectionsForAudit(req.tenant!.tenantId, {
      status: req.query.status as any,
      driverUserId: req.query.driverUserId as string,
    });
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
 * POST /api/v1/accounting/cash/supervisor-verify
 * Supervisor physically verifies doorstep cash collection using physical stub fallback
 */
router.post('/cash/supervisor-verify', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { collectionReference, supervisorNotes } = req.body;
    if (!collectionReference) {
      res.status(400).json({
        error: { code: 'COLLECTION_REFERENCE_REQUIRED', message: 'collectionReference is required.' },
      });
      return;
    }
    const result = await CashPaymentService.supervisorVerifyCash(
      req.tenant!.tenantId,
      req.user!.userId,
      req.tenant!.roleName,
      collectionReference,
      supervisorNotes
    );
    res.json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/accounting/cash/reverse
 * Municipal administrator executes compensating reversal on erroneous or disputed cash collection
 */
router.post('/cash/reverse', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { collectionReference, reversalReason } = req.body;
    if (!collectionReference || !reversalReason) {
      res.status(400).json({
        error: { code: 'MISSING_FIELDS', message: 'collectionReference and reversalReason are required.' },
      });
      return;
    }
    const result = await CashPaymentService.reverseCashCollection(
      req.tenant!.tenantId,
      req.user!.userId,
      req.tenant!.roleName,
      collectionReference,
      reversalReason
    );
    res.json({
      status: 'SUCCESS',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
