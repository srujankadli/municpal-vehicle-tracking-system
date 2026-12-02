import React, { useState, useEffect } from 'react';
import { apiClient } from '../../api/client';
import type {
  ChartOfAccount,
  TrialBalanceReport,
  ReconciliationSummary,
  MonthlyCollectionSummary,
} from '../../types/api.types';
import { Modal } from '../../components/Modal';

import { getCurrentBillingPeriod } from '../../utils/billing-calendar';

type ActiveTab = 'coa' | 'trial_balance' | 'reconciliation' | 'monthly_summary' | 'audit_logs' | 'driver_accounts' | 'cash_audit';

export const AdminAccounting: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('coa');
  const [accounts, setAccounts] = useState<ChartOfAccount[]>([]);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceReport | null>(null);
  const [reconciliation, setReconciliation] = useState<ReconciliationSummary | null>(null);
  const [collectionSummary, setCollectionSummary] = useState<MonthlyCollectionSummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [driverAccounts, setDriverAccounts] = useState<any[]>([]);
  const [cashCollections, setCashCollections] = useState<any[]>([]);
  const [auditActionLoading, setAuditActionLoading] = useState<boolean>(false);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(getCurrentBillingPeriod());

  // Journal Drafting Modal State
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [postingDate, setPostingDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [businessEventType, setBusinessEventType] = useState<string>('MANUAL_ADJUSTMENT');
  const [description, setDescription] = useState<string>('');
  const [debitAccountId, setDebitAccountId] = useState<string>('');
  const [creditAccountId, setCreditAccountId] = useState<string>('');
  const [amountRupees, setAmountRupees] = useState<string>('500');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fetchTabContent = async (tab: ActiveTab) => {
    setIsLoading(true);
    setError(null);
    try {
      if (tab === 'coa') {
        const res = await apiClient.getChartOfAccounts();
        setAccounts(res.data);
        if (res.data.length >= 2 && !debitAccountId) {
          setDebitAccountId(res.data[0].id);
          setCreditAccountId(res.data[1].id);
        }
      } else if (tab === 'trial_balance') {
        const res = await apiClient.getTrialBalance();
        setTrialBalance(res.data);
      } else if (tab === 'reconciliation') {
        const res = await apiClient.getReconciliationReport();
        setReconciliation(res.data);
      } else if (tab === 'monthly_summary') {
        const res = await apiClient.getMonthlyCollectionSummary(selectedPeriod);
        setCollectionSummary(res.data);
      } else if (tab === 'audit_logs') {
        const res = await apiClient.getFinancialAuditLogs(50);
        setAuditLogs(res.data);
      } else if (tab === 'driver_accounts') {
        const res = await apiClient.listDriverAccountsForReview();
        setDriverAccounts(res.data);
      } else if (tab === 'cash_audit') {
        const res = await apiClient.listCashCollectionsForAudit();
        setCashCollections(res.data);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load accounting data.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTabContent(activeTab);
  }, [activeTab, selectedPeriod]);

  const handleVerifyDriver = async (id: string) => {
    setAuditActionLoading(true);
    setActionSuccessMsg(null);
    try {
      await apiClient.verifyDriverAccount(id, 'Admin approved receiving account for direct municipal collection');
      setActionSuccessMsg('Driver receiving account verified successfully!');
      fetchTabContent('driver_accounts');
    } catch (err: any) {
      setError(err.message || 'Failed to verify account.');
    } finally {
      setAuditActionLoading(false);
    }
  };

  const handleRejectDriver = async (id: string) => {
    const reason = window.prompt('Enter reason for rejecting this receiving account:');
    if (!reason || !reason.trim()) return;
    setAuditActionLoading(true);
    setActionSuccessMsg(null);
    try {
      await apiClient.rejectDriverAccount(id, reason.trim());
      setActionSuccessMsg('Driver receiving account rejected.');
      fetchTabContent('driver_accounts');
    } catch (err: any) {
      setError(err.message || 'Failed to reject account.');
    } finally {
      setAuditActionLoading(false);
    }
  };

  const handleRevokeDriver = async (id: string) => {
    const reason = window.prompt('Enter reason for revoking this verified account:');
    if (!reason || !reason.trim()) return;
    setAuditActionLoading(true);
    setActionSuccessMsg(null);
    try {
      await apiClient.revokeDriverAccount(id, reason.trim());
      setActionSuccessMsg('Driver receiving account revoked.');
      fetchTabContent('driver_accounts');
    } catch (err: any) {
      setError(err.message || 'Failed to revoke account.');
    } finally {
      setAuditActionLoading(false);
    }
  };

  const handleSupervisorVerify = async (ref: string) => {
    const notes = window.prompt('Enter supervisor physical receipt stub verification notes:');
    if (!notes || !notes.trim()) return;
    setAuditActionLoading(true);
    setActionSuccessMsg(null);
    try {
      await apiClient.supervisorVerifyCash(ref, notes.trim());
      setActionSuccessMsg('Cash collection ' + ref + ' verified by supervisor with physical stub.');
      fetchTabContent('cash_audit');
    } catch (err: any) {
      setError(err.message || 'Supervisor verification failed.');
    } finally {
      setAuditActionLoading(false);
    }
  };

  const handleReverseCash = async (ref: string) => {
    const reason = window.prompt('Enter compensating reversal audit memo:');
    if (!reason || !reason.trim()) return;
    setAuditActionLoading(true);
    setActionSuccessMsg(null);
    try {
      await apiClient.reverseCashCollection(ref, reason.trim());
      setActionSuccessMsg('Compensating reversal posted for collection ' + ref + '. Ledger balanced.');
      fetchTabContent('cash_audit');
    } catch (err: any) {
      setError(err.message || 'Compensating reversal failed.');
    } finally {
      setAuditActionLoading(false);
    }
  };

  const handleCreateJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const amountNum = parseFloat(amountRupees);
    if (isNaN(amountNum) || amountNum <= 0) {
      setModalError('Please specify a positive journal amount.');
      return;
    }

    if (!debitAccountId || !creditAccountId) {
      setModalError('Please select both debit and credit ledger accounts.');
      return;
    }

    if (debitAccountId === creditAccountId) {
      setModalError('Debit and credit accounts must be distinct accounts.');
      return;
    }

    const minorUnits = Math.round(amountNum * 100);

    setIsSubmitting(true);
    try {
      await apiClient.createJournalDraft({
        postingDate,
        businessEventType,
        businessEventId: `be_manual_${Date.now()}`,
        description: description.trim() || 'Manual municipal fee adjustment',
        lines: [
          {
            lineNumber: 1,
            accountId: debitAccountId,
            entryType: 'DEBIT',
            amountMinorUnits: minorUnits,
            memo: 'Debit adjustment',
          },
          {
            lineNumber: 2,
            accountId: creditAccountId,
            entryType: 'CREDIT',
            amountMinorUnits: minorUnits,
            memo: 'Credit adjustment',
          },
        ],
      });

      setSuccessMessage('Draft journal entry created successfully and validated for balance!');
      setIsModalOpen(false);
      setDescription('');
      fetchTabContent(activeTab);
    } catch (err: any) {
      setModalError(err.message || 'Failed to create draft journal.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatPaise = (paiseStr: string | number | undefined) => {
    if (paiseStr === undefined || paiseStr === null) return '₹0.00';
    const p = typeof paiseStr === 'string' ? BigInt(paiseStr) : BigInt(Math.round(paiseStr));
    const rupees = Number(p) / 100;
    return `₹${rupees.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2>📖 Municipal Double-Entry General Ledger & Reconciliation</h2>
          <p style={{ fontSize: '0.9rem' }}>
            Audited General Ledger, Trial Balance, Multi-Way Reconciliation, and Monthly Collection Tracking
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setModalError(null);
              setIsModalOpen(true);
            }}
          >
            + Draft Balanced Journal Entry
          </button>
        </div>
      </div>

      {successMessage && (
        <div className="alert alert-success" role="status">
          <span>✓</span>
          <div>{successMessage}</div>
        </div>
      )}

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {/* Navigation Sub-Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${activeTab === 'coa' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('coa')}
        >
          📂 Chart of Accounts
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'trial_balance' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('trial_balance')}
        >
          ⚖️ Trial Balance
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'reconciliation' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('reconciliation')}
        >
          🔍 Multi-Way Reconciliation
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'monthly_summary' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('monthly_summary')}
        >
          📊 Monthly Collections
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'audit_logs' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('audit_logs')}
        >
          📜 Financial Audit Logs
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'driver_accounts' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('driver_accounts')}
        >
          💳 Driver Accounts
        </button>
        <button
          type="button"
          className={`btn ${activeTab === 'cash_audit' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '0.45rem 0.9rem', fontSize: '0.85rem' }}
          onClick={() => setActiveTab('cash_audit')}
        >
          💵 Doorstep Cash Audit
        </button>
      </div>

      {actionSuccessMsg && (
        <div className="alert alert-success" role="status">
          <span>✓</span>
          <div>{actionSuccessMsg}</div>
        </div>
      )}
      {/* Invariants & Governance Notice */}
      <div className="card" style={{ background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(2, 132, 199, 0.06))' }}>
        <h3 style={{ fontSize: '1.05rem', marginBottom: '0.35rem' }}>
          ⚖️ Double-Entry System Invariants & Immutability Guarantee
        </h3>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          All journal entries strictly require <strong>Total Debits = Total Credits</strong> in integer minor units (paise). Once posted, records are rendered permanently immutable by database triggers. Corrections require compensating reversal entries. Direct citizen-to-driver payments route via Account 2050 (Due to Independent Drivers) in verified escrow mode, and cash collections require dual citizen acknowledgement or supervisor verification.
        </p>
      </div>

      {isLoading && (
        <div className="loading-container">
          <div className="spinner"></div>
          <div>Loading accounting records...</div>
        </div>
      )}

      {/* TAB 1: Chart of Accounts */}
      {!isLoading && activeTab === 'coa' && accounts.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Chart of Accounts ({accounts.length})</h3>
            <span className="badge badge-paid">Verified Standard</span>
          </div>

          <div className="table-container">
            <table className="table" aria-label="Chart of accounts table">
              <thead>
                <tr>
                  <th>Account Code</th>
                  <th>Account Name</th>
                  <th>Classification</th>
                  <th>Normal Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((acc) => (
                  <tr key={acc.id}>
                    <td>
                      <strong className="mono" style={{ color: 'var(--brand-primary)', fontSize: '1rem' }}>
                        {acc.account_code}
                      </strong>
                    </td>
                    <td>
                      <strong>{acc.account_name}</strong>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          acc.account_type === 'ASSET'
                            ? 'badge-paid'
                            : acc.account_type === 'LIABILITY'
                            ? 'badge-stale'
                            : acc.account_type === 'REVENUE'
                            ? 'badge-current'
                            : 'badge-partially-paid'
                        }`}
                      >
                        {acc.account_type}
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-secondary">{acc.normal_balance}</span>
                    </td>
                    <td>
                      <span className={`badge ${acc.is_active ? 'badge-paid' : 'badge-danger'}`}>
                        {acc.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Trial Balance */}
      {!isLoading && activeTab === 'trial_balance' && trialBalance && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">General Ledger Trial Balance</h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Generated at: {new Date(trialBalance.generatedAt).toLocaleString()}
              </p>
            </div>
            <span className={`badge ${trialBalance.isBalanced ? 'badge-paid' : 'badge-danger'}`}>
              {trialBalance.isBalanced ? '✓ Mathematically Balanced' : '⚠️ Imbalance Detected'}
            </span>
          </div>

          <div className="grid-cols-3" style={{ marginBottom: '1.25rem' }}>
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Total Posted Debits</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--brand-primary)' }}>
                {formatPaise(trialBalance.totalDebitsMinorUnits)}
              </div>
            </div>
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Total Posted Credits</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--brand-primary)' }}>
                {formatPaise(trialBalance.totalCreditsMinorUnits)}
              </div>
            </div>
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Trial Balance Variance</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 700, color: trialBalance.isBalanced ? '#10b981' : '#ef4444' }}>
                {formatPaise(trialBalance.differenceMinorUnits)}
              </div>
            </div>
          </div>

          <div className="table-container">
            <table className="table" aria-label="Trial balance table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Account Name</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Total Debits</th>
                  <th style={{ textAlign: 'right' }}>Total Credits</th>
                  <th style={{ textAlign: 'right' }}>Net Balance</th>
                </tr>
              </thead>
              <tbody>
                {trialBalance.accounts.map((acc) => (
                  <tr key={acc.accountId}>
                    <td className="mono"><strong>{acc.accountCode}</strong></td>
                    <td>{acc.accountName}</td>
                    <td><span className="badge badge-secondary">{acc.accountType}</span></td>
                    <td style={{ textAlign: 'right' }} className="mono">{formatPaise(acc.debitTotalMinorUnits)}</td>
                    <td style={{ textAlign: 'right' }} className="mono">{formatPaise(acc.creditTotalMinorUnits)}</td>
                    <td style={{ textAlign: 'right' }} className="mono">
                      <strong>{formatPaise(acc.netBalanceMinorUnits)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Multi-Way Reconciliation */}
      {!isLoading && activeTab === 'reconciliation' && reconciliation && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div className="grid-cols-4">
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Audited Bills</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{reconciliation.totalBillsAudited}</div>
              <div style={{ fontSize: '0.75rem', color: '#10b981' }}>{reconciliation.matchedBillsCount} fully matched</div>
            </div>
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Audited Payments</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{reconciliation.totalPaymentsAudited}</div>
              <div style={{ fontSize: '0.75rem', color: '#10b981' }}>{reconciliation.matchedPaymentsCount} posted to GL</div>
            </div>
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Quarantined Anomalies</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 700, color: reconciliation.quarantinedAnomaliesCount > 0 ? '#f59e0b' : '#10b981' }}>
                {reconciliation.quarantinedAnomaliesCount}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Pending human review</div>
            </div>
            <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>General Ledger Balance</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 700, color: reconciliation.ledgerBalanced ? '#10b981' : '#ef4444' }}>
                {reconciliation.ledgerBalanced ? 'BALANCED' : 'IMBALANCE'}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>0 paise variance</div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Reconciliation Discrepancies & Anomaly Audit</h3>
              <span className={`badge ${reconciliation.discrepancies.length === 0 ? 'badge-paid' : 'badge-partially-paid'}`}>
                {reconciliation.discrepancies.length} Items Flagged
              </span>
            </div>

            {reconciliation.discrepancies.length === 0 ? (
              <div className="alert alert-success">
                <span>✓</span>
                <div>All bills, payments, gateway events, and general ledger postings are 100% matched and reconciled. No anomalies detected.</div>
              </div>
            ) : (
              <div className="table-container">
                <table className="table" aria-label="Reconciliation discrepancies table">
                  <thead>
                    <tr>
                      <th>Discrepancy Type</th>
                      <th>Reference</th>
                      <th>Expected</th>
                      <th>Actual</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconciliation.discrepancies.map((d, idx) => (
                      <tr key={idx}>
                        <td>
                          <span className={`badge ${d.type === 'LEDGER_UNBALANCED' ? 'badge-danger' : 'badge-partially-paid'}`}>
                            {d.type}
                          </span>
                        </td>
                        <td className="mono">{d.referenceNumber || d.entityId}</td>
                        <td className="mono">{String(d.expected)}</td>
                        <td className="mono">{String(d.actual)}</td>
                        <td style={{ fontSize: '0.85rem' }}>{d.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Monthly Collection Summary */}
      {!isLoading && activeTab === 'monthly_summary' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <h3 style={{ fontSize: '1.05rem', margin: 0 }}>Billing Period Selector</h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
                Filter collections by assessment month
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input
                type="month"
                className="form-control"
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => fetchTabContent('monthly_summary')}
              >
                Refresh
              </button>
            </div>
          </div>

          {collectionSummary && (
            <>
              <div className="grid-cols-4">
                <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Total Assessed</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--brand-primary)' }}>
                    {formatPaise(collectionSummary.overall.totalAmountDueMinorUnits)}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{collectionSummary.overall.totalBills} bills issued</div>
                </div>
                <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Total Collected</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#10b981' }}>
                    {formatPaise(collectionSummary.overall.totalAmountPaidMinorUnits)}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#10b981' }}>{collectionSummary.overall.paidBillsCount} settled</div>
                </div>
                <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Outstanding Balance</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#ef4444' }}>
                    {formatPaise(collectionSummary.overall.totalOutstandingMinorUnits)}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#ef4444' }}>{collectionSummary.overall.unpaidBillsCount} unpaid</div>
                </div>
                <div className="card" style={{ padding: '1rem', textAlign: 'center' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Collection Efficiency</div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#0284c7' }}>
                    {Number(collectionSummary.overall.collectionRatePercentage || 0).toFixed(1)}%
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Recovery rate</div>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Operational Attribution Breakdown (Route & Assigned Driver)</h3>
                  <span className="badge badge-paid">Logistics Analytics Only</span>
                </div>

                <div className="alert alert-secondary" style={{ fontSize: '0.8rem', marginBottom: '1rem' }}>
                  ℹ️ {collectionSummary.operationalAttributionNotice}
                </div>

                <div className="table-container">
                  <table className="table" aria-label="Route and driver collection breakdown table">
                    <thead>
                      <tr>
                        <th>Assigned Route / Locality</th>
                        <th>Assigned Driver (Operational)</th>
                        <th>Bills</th>
                        <th style={{ textAlign: 'right' }}>Assessed</th>
                        <th style={{ textAlign: 'right' }}>Collected</th>
                        <th style={{ textAlign: 'right' }}>Outstanding</th>
                        <th style={{ textAlign: 'right' }}>Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {collectionSummary.breakdownByRouteAndDriver.map((item, idx) => (
                        <tr key={idx}>
                          <td><strong>{item.routeName}</strong></td>
                          <td>
                            <span className="badge badge-secondary">{item.driverName}</span>
                          </td>
                          <td>{item.totalBills}</td>
                          <td style={{ textAlign: 'right' }} className="mono">{formatPaise(item.totalAmountDueMinorUnits)}</td>
                          <td style={{ textAlign: 'right', color: '#10b981' }} className="mono">{formatPaise(item.totalAmountPaidMinorUnits)}</td>
                          <td style={{ textAlign: 'right', color: '#ef4444' }} className="mono">{formatPaise(item.totalOutstandingMinorUnits)}</td>
                          <td style={{ textAlign: 'right' }}><strong>{Number(item.collectionRatePercentage || 0).toFixed(1)}%</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: Financial Audit Logs */}
      {!isLoading && activeTab === 'audit_logs' && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Append-Only Financial Audit Trail ({auditLogs.length})</h3>
            <span className="badge badge-paid">Immutable PostgreSQL Log</span>
          </div>

          <div className="table-container">
            <table className="table" aria-label="Financial audit logs table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Reference</th>
                  <th>Actor</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="mono" style={{ fontSize: '0.8rem' }}>
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td>
                      <span className="badge badge-current">{log.action}</span>
                    </td>
                    <td className="mono">{log.entity_type}</td>
                    <td className="mono"><strong>{log.reference_number || log.entity_id}</strong></td>
                    <td>{log.actor_name || log.actor_role}</td>
                    <td>
                      <span className={`badge ${log.outcome === 'SUCCESS' ? 'badge-paid' : 'badge-danger'}`}>
                        {log.outcome}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: Driver Accounts */}
      {!isLoading && activeTab === 'driver_accounts' && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Driver Receiving Accounts ({driverAccounts.length})</h3>
            <span className="badge badge-paid">Direct-to-Driver Verification</span>
          </div>

          <div className="alert alert-info" style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>
            <span>ℹ️</span>
            <div>
              <strong>MUNICIPAL VERIFICATION WORKFLOW:</strong> Official administrative approval of driver receiving accounts (UPI/Bank). Only verified, active accounts can receive direct-fee digital payments from citizens.
            </div>
          </div>

          <div className="table-container">
            <table className="table" aria-label="Driver receiving accounts table">
              <thead>
                <tr>
                  <th>Driver Name</th>
                  <th>Contact</th>
                  <th>Account Type</th>
                  <th>Masked Identifier</th>
                  <th>Verification Status</th>
                  <th>Updated</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {driverAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>
                      No driver receiving accounts registered yet.
                    </td>
                  </tr>
                ) : (
                  driverAccounts.map((acct) => (
                    <tr key={acct.id}>
                      <td><strong>{acct.driver_name}</strong></td>
                      <td style={{ fontSize: '0.85rem' }}>{acct.driver_mobile}</td>
                      <td><span className="badge badge-stale">{acct.account_type}</span></td>
                      <td className="mono">{acct.account_identifier_masked}</td>
                      <td>
                        <span className={`badge ${
                          acct.verification_status === 'VERIFIED'
                            ? 'badge-paid'
                            : acct.verification_status === 'PENDING_VERIFICATION'
                            ? 'badge-partially-paid'
                            : 'badge-danger'
                        }`}>
                          {acct.verification_status}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.8rem' }}>{new Date(acct.updated_at).toLocaleDateString()}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          {acct.verification_status === 'PENDING_VERIFICATION' && (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem' }}
                                disabled={auditActionLoading}
                                onClick={() => handleVerifyDriver(acct.id)}
                              >
                                ✓ Approve
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', color: 'var(--status-danger-text)' }}
                                disabled={auditActionLoading}
                                onClick={() => handleRejectDriver(acct.id)}
                              >
                                ✕ Reject
                              </button>
                            </>
                          )}
                          {acct.verification_status === 'VERIFIED' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', color: 'var(--status-danger-text)' }}
                              disabled={auditActionLoading}
                              onClick={() => handleRevokeDriver(acct.id)}
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: Cash Audit & Disputes */}
      {!isLoading && activeTab === 'cash_audit' && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Doorstep Cash Collection Audit ({cashCollections.length})</h3>
            <span className="badge badge-paid">Dual-Acknowledgement Audit</span>
          </div>

          <div className="alert alert-warning" style={{ fontSize: '0.85rem', marginBottom: '1rem' }}>
            <span>⚠️</span>
            <div>
              <strong>SUPERVISOR AUDIT & DISPUTE QUEUE:</strong> Drivers record doorstep cash with salted OTP challenges. In case of citizen dispute or mobile unavailability, authorized supervisors verify physical serialized receipt stubs or issue compensating reversals.
            </div>
          </div>

          <div className="table-container">
            <table className="table" aria-label="Cash collection audit table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Bill #</th>
                  <th>Driver</th>
                  <th>Citizen</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {cashCollections.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>
                      No doorstep cash collections recorded.
                    </td>
                  </tr>
                ) : (
                  cashCollections.map((col) => (
                    <tr key={col.id}>
                      <td className="mono"><strong>{col.collection_reference}</strong></td>
                      <td className="mono">{col.bill_number}</td>
                      <td>{col.driver_name}</td>
                      <td>{col.citizen_name || col.citizen_mobile}</td>
                      <td><strong>₹{(parseInt(col.amount_minor_units, 10) / 100).toFixed(2)}</strong></td>
                      <td>
                        <span className={`badge ${
                          col.verification_status === 'SUPERVISOR_VERIFIED' || col.verification_status === 'ACKNOWLEDGED_BY_CITIZEN'
                            ? 'badge-paid'
                            : col.verification_status === 'REPORTED_PENDING_ACK'
                            ? 'badge-partially-paid'
                            : col.verification_status === 'CASH_DISPUTED'
                            ? 'badge-danger'
                            : 'badge-stale'
                        }`}>
                          {col.verification_status}
                        </span>
                        {col.dispute_reason && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--status-danger-text)', marginTop: '0.2rem' }}>
                            Dispute: "{col.dispute_reason}"
                          </div>
                        )}
                        {col.supervisor_notes && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--brand-primary)', marginTop: '0.2rem' }}>
                            Note: "{col.supervisor_notes}"
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '0.8rem' }}>{new Date(col.created_at).toLocaleString()}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                          {col.verification_status !== 'SUPERVISOR_VERIFIED' && col.verification_status !== 'REVERSED' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem' }}
                              disabled={auditActionLoading}
                              onClick={() => handleSupervisorVerify(col.collection_reference)}
                            >
                              🛡️ Supervisor Verify
                            </button>
                          )}
                          {col.verification_status !== 'REVERSED' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', color: 'var(--status-danger-text)' }}
                              disabled={auditActionLoading}
                              onClick={() => handleReverseCash(col.collection_reference)}
                            >
                              ↩ Reversal
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Draft Journal Modal */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Draft Balanced Journal Entry">
        {modalError && (
          <div className="alert alert-danger" role="alert">
            <span>⚠️</span>
            <div>{modalError}</div>
          </div>
        )}

        <form onSubmit={handleCreateJournal}>
          <div className="form-group">
            <label htmlFor="journal-date" className="form-label">
              Posting Date
            </label>
            <input
              id="journal-date"
              type="date"
              className="form-control"
              value={postingDate}
              onChange={(e) => setPostingDate(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="journal-event-type" className="form-label">
              Business Event Type
            </label>
            <select
              id="journal-event-type"
              className="form-control"
              value={businessEventType}
              onChange={(e) => setBusinessEventType(e.target.value)}
            >
              <option value="MANUAL_ADJUSTMENT">Manual Accounting Adjustment</option>
              <option value="PAYMENT_GATEWAY_SETTLEMENT">Payment Gateway Settlement Reclassification</option>
              <option value="BILL_ISSUANCE">Bill Issuance Accrual</option>
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="journal-desc" className="form-label">
              Description / Audit Memo
            </label>
            <input
              id="journal-desc"
              type="text"
              className="form-control"
              placeholder="e.g. Reclassification of clearing account balance"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>

          <div className="grid-cols-2">
            <div className="form-group">
              <label htmlFor="journal-debit-acc" className="form-label">
                Debit Account (Increase Asset / Expense)
              </label>
              <select
                id="journal-debit-acc"
                className="form-control"
                value={debitAccountId}
                onChange={(e) => setDebitAccountId(e.target.value)}
                required
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.account_code} — {a.account_name} ({a.account_type})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="journal-credit-acc" className="form-label">
                Credit Account (Decrease Asset / Increase Rev)
              </label>
              <select
                id="journal-credit-acc"
                className="form-control"
                value={creditAccountId}
                onChange={(e) => setCreditAccountId(e.target.value)}
                required
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.account_code} — {a.account_name} ({a.account_type})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="journal-amount" className="form-label">
              Transaction Amount (INR)
            </label>
            <input
              id="journal-amount"
              type="number"
              min="1"
              step="0.01"
              className="form-control"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              required
            />
          </div>

          <div className="alert alert-success" style={{ fontSize: '0.85rem' }}>
            <span>✓</span>
            <div>
              <strong>Balanced Entry Enforced:</strong> Debit ₹{amountRupees || '0'} = Credit ₹{amountRupees || '0'}. Net Variance = ₹0.00.
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIsModalOpen(false)}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
              {isSubmitting ? 'Creating Draft...' : 'Post Draft Journal'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
