/**
 * Domain types for Phase 9A Ledger Reconciliation, Monthly Reporting & Financial Audit
 */

export type DiscrepancyType =
  | 'BILL_PAYMENT_MISMATCH'
  | 'PAYMENT_UNPOSTED_LEDGER'
  | 'PAYMENT_EVENT_MISMATCH'
  | 'LEDGER_UNBALANCED'
  | 'QUARANTINED_ANOMALY';

export interface ReconciliationDiscrepancy {
  type: DiscrepancyType;
  entityId: string;
  referenceNumber?: string;
  expected: any;
  actual: any;
  details: string;
}

export interface QuarantinedAnomalyRecord {
  id: string;
  gatewayEventId: string;
  gatewayProvider: string;
  eventType: string;
  processingStatus: string;
  errorDetails: string | null;
  occurredAt: string;
  paymentTransactionId: string | null;
}

export interface MonthlyCollectionReportItem {
  billingPeriod: string;
  municipalityName: string;
  routeId: string | null;
  routeName: string | null;
  driverUserId: string | null;
  driverName: string | null;
  totalBills: number;
  totalAmountDueMinorUnits: string;
  totalAmountPaidMinorUnits: string;
  totalOutstandingMinorUnits: string;
  collectionRatePercentage: number;
  paidBillsCount: number;
  partiallyPaidBillsCount: number;
  unpaidBillsCount: number;
  operationalAttributionNotice: string;
}

export interface ReconciliationSummary {
  tenantId: string;
  municipalityName: string;
  generatedAt: string;
  ledgerBalanced: boolean;
  totalDebitsMinorUnits: string;
  totalCreditsMinorUnits: string;
  trialBalanceImbalanceMinorUnits: string;
  totalBillsAudited: number;
  matchedBillsCount: number;
  discrepantBillsCount: number;
  totalPaymentsAudited: number;
  matchedPaymentsCount: number;
  unpostedPaymentsCount: number;
  quarantinedAnomaliesCount: number;
  discrepancies: ReconciliationDiscrepancy[];
  quarantinedAnomalies: QuarantinedAnomalyRecord[];
  auditDisclaimer: string;
}

export interface TrialBalanceAccount {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  normalBalance: string;
  debitTotalMinorUnits: string;
  creditTotalMinorUnits: string;
  netBalanceMinorUnits: string;
}

export interface TrialBalanceReport {
  tenantId: string;
  generatedAt: string;
  isBalanced: boolean;
  totalDebitsMinorUnits: string;
  totalCreditsMinorUnits: string;
  differenceMinorUnits: string;
  accounts: TrialBalanceAccount[];
}
