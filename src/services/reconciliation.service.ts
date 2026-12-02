import { withTenantTransaction } from '../db/pool';
import { AccountingService } from './accounting.service';
import {
  DiscrepancyType,
  QuarantinedAnomalyRecord,
  ReconciliationDiscrepancy,
  ReconciliationSummary,
} from '../types/reconciliation.types';

export class ReconciliationService {
  /**
   * Executes a read-only reconciliation audit for the verified tenant.
   * Compares bills, payments, gateway events, quarantined anomalies, and double-entry ledger postings.
   * Does NOT alter posted entries or automatically repair discrepancies.
   */
  public static async reconcileTenant(
    tenantId: string,
    actorUserId?: string,
    actorRole: string = 'MUNICIPAL_ADMIN'
  ): Promise<ReconciliationSummary> {
    const allowedRoles = ['MUNICIPAL_ADMIN', 'SUPERVISOR', 'ACCOUNTANT', 'SUPER_ADMIN'];
    if (!allowedRoles.includes(actorRole)) {
      throw new Error('AUTH_FINANCIAL_ACCESS_FORBIDDEN: Only municipal authorities can run financial reconciliation.');
    }

    return withTenantTransaction(tenantId, async (client) => {
      // 1. Fetch Municipality metadata
      const { rows: muniRows } = await client.query(
        `SELECT official_name FROM municipalities WHERE tenant_id = $1`,
        [tenantId]
      );
      const municipalityName = muniRows[0]?.official_name || 'Municipal Council';

      const discrepancies: ReconciliationDiscrepancy[] = [];

      // 2. Audit Double-Entry General Ledger Balance ($\sum Debits == \sum Credits$)
      const trialBalance = await AccountingService.getTrialBalance(tenantId);
      const ledgerBalanced = trialBalance.isBalanced;

      if (!ledgerBalanced) {
        discrepancies.push({
          type: 'LEDGER_UNBALANCED',
          entityId: tenantId,
          referenceNumber: 'GL-TRIAL-BALANCE',
          expected: '0',
          actual: trialBalance.differenceMinorUnits,
          details: `General ledger is out of balance by ${trialBalance.differenceMinorUnits} paise. Total debits: ${trialBalance.totalDebitsMinorUnits}, Total credits: ${trialBalance.totalCreditsMinorUnits}.`,
        });
      }

      // 3. Bill-to-Payment Reconciliation
      // Compare each bill's amount_paid_minor_units against the sum of successful payments
      const billAuditSql = `
        SELECT
          b.id AS bill_id,
          b.bill_number,
          b.amount_due_minor_units,
          b.amount_paid_minor_units,
          b.status AS bill_status,
          COALESCE(SUM(pt.amount_minor_units) FILTER (WHERE pt.status IN ('SUCCESSFUL', 'PAID')), 0) AS sum_successful_payments,
          COUNT(pt.id) FILTER (WHERE pt.status IN ('SUCCESSFUL', 'PAID')) AS successful_payment_count
        FROM bills b
        LEFT JOIN payment_transactions pt ON pt.bill_id = b.id AND pt.tenant_id = b.tenant_id
        WHERE b.tenant_id = $1
        GROUP BY b.id, b.bill_number, b.amount_due_minor_units, b.amount_paid_minor_units, b.status
      `;
      const { rows: billAuditRows } = await client.query(billAuditSql, [tenantId]);

      let matchedBillsCount = 0;
      let discrepantBillsCount = 0;

      for (const row of billAuditRows) {
        const recordedPaid = BigInt(row.amount_paid_minor_units);
        const actualPaid = BigInt(row.sum_successful_payments);

        if (recordedPaid !== actualPaid) {
          discrepantBillsCount++;
          discrepancies.push({
            type: 'BILL_PAYMENT_MISMATCH',
            entityId: row.bill_id,
            referenceNumber: row.bill_number,
            expected: actualPaid.toString(),
            actual: recordedPaid.toString(),
            details: `Bill ${row.bill_number} records paid amount ${recordedPaid} paise, but verified successful payments sum to ${actualPaid} paise.`,
          });
        } else {
          matchedBillsCount++;
        }
      }

      // 4. Payment-to-Ledger Reconciliation
      // Verify every SUCCESSFUL payment has a POSTED journal entry for PAYMENT_GATEWAY_SETTLEMENT
      // and every REFUNDED payment has a POSTED journal entry for PAYMENT_GATEWAY_REFUND or reversal
      const paymentAuditSql = `
        SELECT
          pt.id AS payment_id,
          pt.receipt_number,
          pt.amount_minor_units,
          pt.status AS payment_status,
          pt.gateway_order_id,
          pt.gateway_payment_id,
          je_settle.id AS settle_je_id,
          je_settle.status AS settle_je_status,
          je_refund.id AS refund_je_id,
          je_refund.status AS refund_je_status
        FROM payment_transactions pt
        LEFT JOIN journal_entries je_settle
          ON je_settle.business_event_type IN ('PAYMENT_GATEWAY_SETTLEMENT', 'DIRECT_DRIVER_DIGITAL_SETTLEMENT', 'DRIVER_CASH_COLLECTION_SETTLED')
          AND je_settle.business_event_id = pt.id::text
          AND je_settle.tenant_id = pt.tenant_id
        LEFT JOIN journal_entries je_refund
          ON je_refund.business_event_type IN ('PAYMENT_GATEWAY_REFUND', 'COMPENSATING_REVERSAL')
          AND je_refund.business_event_id = pt.id::text
          AND je_refund.tenant_id = pt.tenant_id
        WHERE pt.tenant_id = $1
      `;
      const { rows: paymentAuditRows } = await client.query(paymentAuditSql, [tenantId]);

      let matchedPaymentsCount = 0;
      let unpostedPaymentsCount = 0;

      for (const pt of paymentAuditRows) {
        if (pt.payment_status === 'SUCCESSFUL' || pt.payment_status === 'PAID') {
          if (!pt.settle_je_id || pt.settle_je_status !== 'POSTED') {
            unpostedPaymentsCount++;
            discrepancies.push({
              type: 'PAYMENT_UNPOSTED_LEDGER',
              entityId: pt.payment_id,
              referenceNumber: pt.receipt_number,
              expected: 'POSTED',
              actual: pt.settle_je_status || 'MISSING',
              details: `Successful payment ${pt.receipt_number} has no posted general ledger settlement entry.`,
            });
          } else {
            matchedPaymentsCount++;
          }
        } else if (pt.payment_status === 'REFUNDED') {
          if (!pt.refund_je_id || pt.refund_je_status !== 'POSTED') {
            unpostedPaymentsCount++;
            discrepancies.push({
              type: 'PAYMENT_UNPOSTED_LEDGER',
              entityId: pt.payment_id,
              referenceNumber: pt.receipt_number,
              expected: 'POSTED',
              actual: pt.refund_je_status || 'MISSING',
              details: `Refunded payment ${pt.receipt_number} has no posted general ledger compensating entry.`,
            });
          } else {
            matchedPaymentsCount++;
          }
        }
      }

      // 5. Payment Events vs Transaction State Reconciliation (for online gateway transactions)
      // Ensure online transactions marked SUCCESSFUL have an authorized PAYMENT_CAPTURED event
      const eventMismatchSql = `
        SELECT
          pt.id AS payment_id,
          pt.receipt_number,
          pt.status,
          COUNT(pe.id) FILTER (WHERE pe.event_type = 'PAYMENT_CAPTURED' AND pe.processing_status = 'PROCESSED') AS captured_events
        FROM payment_transactions pt
        LEFT JOIN payment_events pe ON pe.payment_transaction_id = pt.id AND pe.tenant_id = pt.tenant_id
        WHERE pt.tenant_id = $1 AND pt.payment_method = 'ONLINE_GATEWAY' AND pt.status IN ('SUCCESSFUL', 'PAID')
        GROUP BY pt.id, pt.receipt_number, pt.status
        HAVING COUNT(pe.id) FILTER (WHERE pe.event_type = 'PAYMENT_CAPTURED' AND pe.processing_status = 'PROCESSED') = 0
      `;
      const { rows: eventMismatchRows } = await client.query(eventMismatchSql, [tenantId]);

      for (const em of eventMismatchRows) {
        discrepancies.push({
          type: 'PAYMENT_EVENT_MISMATCH',
          entityId: em.payment_id,
          referenceNumber: em.receipt_number,
          expected: 'PAYMENT_CAPTURED event present',
          actual: '0 events',
          details: `Payment transaction ${em.receipt_number} is marked ${em.status} but lacks a corresponding processed PAYMENT_CAPTURED gateway event.`,
        });
      }

      // 6. Quarantined Anomalies Audit
      const anomalySql = `
        SELECT id, gateway_event_id, gateway_provider, event_type, processing_status, error_details, occurred_at, payment_transaction_id
        FROM payment_events
        WHERE tenant_id = $1 AND processing_status = 'ANOMALY_PENDING_REVIEW'
        ORDER BY occurred_at DESC
      `;
      const { rows: anomalyRows } = await client.query(anomalySql, [tenantId]);

      const quarantinedAnomalies: QuarantinedAnomalyRecord[] = anomalyRows.map((a) => ({
        id: a.id,
        gatewayEventId: a.gateway_event_id,
        gatewayProvider: a.gateway_provider,
        eventType: a.event_type,
        processingStatus: a.processing_status,
        errorDetails: a.error_details,
        occurredAt: a.occurred_at,
        paymentTransactionId: a.payment_transaction_id,
      }));

      for (const q of quarantinedAnomalies) {
        discrepancies.push({
          type: 'QUARANTINED_ANOMALY',
          entityId: q.id,
          referenceNumber: q.gatewayEventId,
          expected: 'PROCESSED',
          actual: 'ANOMALY_PENDING_REVIEW',
          details: `Quarantined event (${q.gatewayProvider}:${q.gatewayEventId}): ${q.errorDetails || 'Unspecified anomaly'}`,
        });
      }

      // 7. Record Reconciliation Run in Financial Audit Trail
      await AccountingService.recordFinancialAuditLog(client, tenantId, {
        actorUserId: actorUserId || null,
        actorRole,
        action: 'RECONCILIATION_RUN',
        entityType: 'RECONCILIATION',
        entityId: `REC-RUN-${Date.now()}`,
        referenceNumber: `REC-${tenantId.slice(0, 8)}`,
        outcome: discrepancies.length === 0 ? 'SUCCESS' : 'ANOMALY_DETECTED',
        metadata: {
          ledgerBalanced,
          totalBillsAudited: billAuditRows.length,
          discrepantBillsCount,
          totalPaymentsAudited: paymentAuditRows.length,
          unpostedPaymentsCount,
          quarantinedAnomaliesCount: quarantinedAnomalies.length,
          discrepancyCount: discrepancies.length,
        },
      });

      return {
        tenantId,
        municipalityName,
        generatedAt: new Date().toISOString(),
        ledgerBalanced,
        totalDebitsMinorUnits: trialBalance.totalDebitsMinorUnits,
        totalCreditsMinorUnits: trialBalance.totalCreditsMinorUnits,
        trialBalanceImbalanceMinorUnits: trialBalance.differenceMinorUnits,
        totalBillsAudited: billAuditRows.length,
        matchedBillsCount,
        discrepantBillsCount,
        totalPaymentsAudited: paymentAuditRows.length,
        matchedPaymentsCount,
        unpostedPaymentsCount,
        quarantinedAnomaliesCount: quarantinedAnomalies.length,
        discrepancies,
        quarantinedAnomalies,
        auditDisclaimer: 'READ-ONLY RECONCILIATION AUDIT — Financial discrepancies and anomalies are reported for human review. In-place mutation of posted ledger entries is prohibited by system design.',
      };
    });
  }
}
