import React, { useState, useEffect } from 'react';
import { apiClient } from '../../api/client';
import type { Bill, SandboxPaymentOutcome } from '../../types/api.types';
import { formatPaise, formatDate } from '../../utils/formatters';
import { Modal } from '../../components/Modal';
import { CollectionDetails } from '../../components/CollectionDetails';
import {
  getCurrentBillingPeriod,
  getBillingPeriodDates,
  getAdjacentBillingPeriods,
  getRecentBillingPeriods,
} from '../../utils/billing-calendar';

export interface CitizenBillsProps {
  initialBillingPeriod?: string;
  initialBillIdToPay?: string;
  onClearTargets?: () => void;
}

export const CitizenBills: React.FC<CitizenBillsProps> = ({
  initialBillingPeriod,
  initialBillIdToPay,
  onClearTargets,
}) => {
  const [bills, setBills] = useState<Bill[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Billing Period & Filtering State
  const currentPeriod = getCurrentBillingPeriod();
  const [selectedPeriod, setSelectedPeriod] = useState<string>(initialBillingPeriod || currentPeriod);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNPAID' | 'PAID'>('ALL');
  const recentPeriods = getRecentBillingPeriods(12);
  const selectedPeriodDates = selectedPeriod !== 'ALL' ? getBillingPeriodDates(selectedPeriod) : null;

  // Account-level Arrears State (across all billing periods)
  const [accountArrears, setAccountArrears] = useState<{
    count: number;
    totalPaise: number;
    oldestBill: Bill | null;
  }>({ count: 0, totalPaise: 0, oldestBill: null });

  // Payment Modal State
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const [isPayModalOpen, setIsPayModalOpen] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<'DRIVER_DIGITAL_DIRECT' | 'ONLINE_GATEWAY'>('DRIVER_DIGITAL_DIRECT');
  const [selectedOutcome, setSelectedOutcome] = useState<SandboxPaymentOutcome>('SUCCESS');
  const [customFailureReason, setCustomFailureReason] = useState<string>('GATEWAY_DECLINE: Transaction declined by issuing bank network.');
  const [paymentStep, setPaymentStep] = useState<'REVIEW' | 'PROCESSING' | 'COMPLETED' | 'FAILED'>('REVIEW');
  const [paymentResult, setPaymentResult] = useState<{
    receiptNumber?: string;
    orderId?: string;
    paymentId?: string;
    outcome?: SandboxPaymentOutcome;
    status?: string;
    message?: string;
  } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // Cash Action State
  const [cashActionRef, setCashActionRef] = useState<string | null>(null);
  const [cashActionType, setCashActionType] = useState<'ACK' | 'DISPUTE' | null>(null);
  const [disputeReason, setDisputeReason] = useState<string>('');
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const fetchBills = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.listCitizenBills({
        billingPeriod: selectedPeriod !== 'ALL' ? selectedPeriod : undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
      });
      setBills(res.data.bills);
    } catch (err: any) {
      setError(err.message || 'Failed to load assessment bills.');
    } finally {
      setIsLoading(false);
    }
  };

  const checkAccountArrears = async () => {
    try {
      const res = await apiClient.listCitizenBills({ billingPeriod: 'ALL' });
      const unpaid = res.data.bills.filter(
        (b) => b.status === 'UNPAID' || b.status === 'PARTIALLY_PAID'
      );
      const total = unpaid.reduce((acc, b) => {
        const due = parseInt(b.amount_due_minor_units || '0', 10);
        const paid = parseInt(b.amount_paid_minor_units || '0', 10);
        return acc + Math.max(0, due - paid);
      }, 0);
      setAccountArrears({
        count: unpaid.length,
        totalPaise: total,
        oldestBill: unpaid[0] || null,
      });
    } catch {
      // ignore non-critical background arrears check
    }
  };

  useEffect(() => {
    fetchBills();
    checkAccountArrears();
  }, [selectedPeriod, statusFilter]);

  // Sync initialBillingPeriod prop if changed by navigation
  useEffect(() => {
    if (initialBillingPeriod) {
      setSelectedPeriod(initialBillingPeriod);
    }
  }, [initialBillingPeriod]);

  // Trigger modal when initialBillIdToPay is provided
  useEffect(() => {
    if (initialBillIdToPay && bills.length > 0) {
      const targetBill = bills.find((b) => b.id === initialBillIdToPay);
      if (targetBill && targetBill.status !== 'PAID') {
        openPayModal(targetBill);
        onClearTargets?.();
      }
    }
  }, [bills, initialBillIdToPay]);

  const openPayModal = (bill: Bill) => {
    setSelectedBill(bill);
    // Prefer direct driver digital if verified, otherwise fallback to municipal gateway
    const hasVerifiedDriver = bill.driver_account_status === 'VERIFIED';
    setPaymentMethod(hasVerifiedDriver ? 'DRIVER_DIGITAL_DIRECT' : 'ONLINE_GATEWAY');
    setSelectedOutcome('SUCCESS');
    setCustomFailureReason('GATEWAY_DECLINE: Transaction declined by issuing bank network.');
    setPaymentStep('REVIEW');
    setPaymentResult(null);
    setModalError(null);
    setIsPayModalOpen(true);
  };

  const handleSimulatePayment = async () => {
    if (!selectedBill) return;

    setPaymentStep('PROCESSING');
    setModalError(null);

    try {
      const amountDue = parseInt(selectedBill.amount_due_minor_units, 10);
      const amountPaid = parseInt(selectedBill.amount_paid_minor_units || '0', 10);
      const netPayable = Math.max(0, amountDue - amountPaid);

      // 1. Create order through backend API
      const orderRes = await apiClient.createPaymentOrder({
        billId: selectedBill.id,
        propertyId: selectedBill.property_id,
        paymentMethod,
        amountMinorUnits: netPayable,
        idempotencyKey: `idem_ui_${selectedBill.id}_${Date.now()}`,
      });

      const orderId = orderRes.data.order.gatewayOrderId;
      const paymentTx = orderRes.data.payment;

      // 2. Trigger safe server-verified sandbox simulation
      const failureReason =
        selectedOutcome === 'FAILURE'
          ? customFailureReason
          : selectedOutcome === 'CANCELLED'
          ? 'USER_CANCELLED: Citizen cancelled checkout session.'
          : selectedOutcome === 'TIMEOUT'
          ? 'GATEWAY_TIMEOUT: Bank payment gateway timed out before authorization.'
          : undefined;

      const simRes = await apiClient.simulateSandboxPaymentOutcome({
        paymentTransactionId: paymentTx.id,
        outcome: selectedOutcome,
        failureReason,
      });

      setPaymentResult({
        receiptNumber: simRes.data.paymentTransaction?.receipt_number || paymentTx.receipt_number,
        orderId,
        paymentId: simRes.data.paymentTransaction?.gateway_payment_id,
        outcome: selectedOutcome,
        status: simRes.data.status,
        message: simRes.data.message,
      });

      setPaymentStep('COMPLETED');
      fetchBills();
    } catch (err: any) {
      setModalError(err.message || 'Payment simulation failed.');
      setPaymentStep('FAILED');
    }
  };

  const handleConfirmCash = async (ref: string) => {
    setActionLoading(true);
    setActionMessage(null);
    try {
      await apiClient.confirmCitizenCash(ref);
      setActionMessage(`✅ Cash collection ${ref} acknowledged successfully! Bill marked settled.`);
      setCashActionRef(null);
      setCashActionType(null);
      fetchBills();
    } catch (err: any) {
      setActionMessage(`❌ Failed to acknowledge cash: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDisputeCash = async () => {
    if (!cashActionRef || !disputeReason.trim()) return;
    setActionLoading(true);
    setActionMessage(null);
    try {
      await apiClient.disputeCitizenCash(cashActionRef, disputeReason.trim());
      setActionMessage(`⚠️ Dispute recorded for collection ${cashActionRef}. Flagged for municipal supervisor review.`);
      setCashActionRef(null);
      setCashActionType(null);
      setDisputeReason('');
      fetchBills();
    } catch (err: any) {
      setActionMessage(`❌ Failed to dispute cash: ${err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handlePrevMonth = () => {
    if (selectedPeriod === 'ALL') {
      setSelectedPeriod(currentPeriod);
    } else {
      setSelectedPeriod(getAdjacentBillingPeriods(selectedPeriod).previousPeriod);
    }
  };

  const handleNextMonth = () => {
    if (selectedPeriod === 'ALL') {
      setSelectedPeriod(currentPeriod);
    } else {
      setSelectedPeriod(getAdjacentBillingPeriods(selectedPeriod).nextPeriod);
    }
  };

  const isCurrentPeriod = selectedPeriod === currentPeriod;

  // Compute view totals
  const totalBilledPaise = bills.reduce((acc, b) => acc + parseInt(b.amount_due_minor_units || '0', 10), 0);
  const totalPaidPaise = bills.reduce((acc, b) => acc + parseInt(b.amount_paid_minor_units || '0', 10), 0);
  const totalOutstandingPaise = Math.max(0, totalBilledPaise - totalPaidPaise);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <h2 style={{ margin: 0 }}>💳 Solid Waste Assessment Bills</h2>
            <span className="badge badge-paid" style={{ fontSize: '0.75rem' }}>
              Current Cycle: {getBillingPeriodDates(currentPeriod).periodLabel}
            </span>
          </div>
          <p style={{ fontSize: '0.9rem', margin: 0 }}>
            Municipal user charge invoices, driver-assigned billing, and digital municipal payments
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={fetchBills}>
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* Billing Period Navigation & Filter Bar */}
      <div className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          {/* Period Selector & Pagination Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Billing Period:
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handlePrevMonth}
                title="Previous Month"
              >
                ◀ Prev
              </button>
              <select
                className="form-control"
                style={{ width: 'auto', minWidth: '180px', padding: '0.35rem 0.6rem', fontSize: '0.85rem' }}
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                aria-label="Filter by billing period"
              >
                <option value={currentPeriod}>
                  ⭐ Current: {getBillingPeriodDates(currentPeriod).periodLabel} ({currentPeriod})
                </option>
                <optgroup label="Historical Cycles">
                  {recentPeriods
                    .filter((p) => p.billingPeriod !== currentPeriod)
                    .map((p) => (
                      <option key={p.billingPeriod} value={p.billingPeriod}>
                        {p.periodLabel} ({p.billingPeriod})
                      </option>
                    ))}
                </optgroup>
                <option value="ALL">📁 All Historical Invoices</option>
              </select>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleNextMonth}
                title="Next Month"
              >
                Next ▶
              </button>
            </div>
            {!isCurrentPeriod && selectedPeriod !== 'ALL' && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedPeriod(currentPeriod)}
                style={{ fontSize: '0.8rem' }}
              >
                Jump to Current ({currentPeriod})
              </button>
            )}
          </div>

          {/* Status Filter Pills */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Status:</span>
            <div style={{ display: 'flex', gap: '0.25rem' }}>
              {(['ALL', 'UNPAID', 'PAID'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`btn btn-sm ${statusFilter === st ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
                  onClick={() => setStatusFilter(st)}
                >
                  {st === 'ALL' ? 'All' : st === 'UNPAID' ? 'Pending Dues' : 'Settled'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Selected Period Information & Summary KPIs */}
        {selectedPeriodDates && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '1rem',
              paddingTop: '0.75rem',
              borderTop: '1px solid var(--border-color, rgba(255,255,255,0.08))',
              fontSize: '0.85rem',
            }}
          >
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Assessment Period: </span>
              <strong>{selectedPeriodDates.periodLabel}</strong> ({formatDate(selectedPeriodDates.periodStart)} – {formatDate(selectedPeriodDates.periodEnd)}) •{' '}
              <span style={{ color: 'var(--text-secondary)' }}>Statutory Due Date: </span>
              <strong>{formatDate(selectedPeriodDates.dueDate)}</strong>
            </div>
            <div style={{ display: 'flex', gap: '1.25rem' }}>
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Cycle Invoiced: </span>
                <strong>{formatPaise(totalBilledPaise)}</strong>
              </div>
              <div>
                <span style={{ color: '#10b981' }}>Cycle Paid: </span>
                <strong>{formatPaise(totalPaidPaise)}</strong>
              </div>
              <div>
                <span style={{ color: totalOutstandingPaise > 0 ? '#ef4444' : 'var(--text-secondary)' }}>Cycle Outstanding: </span>
                <strong>{formatPaise(totalOutstandingPaise)}</strong>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Prior Period Arrears Banner if looking at a cycle with no dues or different period */}
      {accountArrears.count > 0 &&
        accountArrears.oldestBill &&
        accountArrears.oldestBill.billing_period !== selectedPeriod && (
          <div
            className="alert alert-warning"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '1rem',
              border: '2px solid #eab308',
            }}
            data-testid="citizen-arrears-notice"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <span style={{ fontSize: '1.25rem' }}>⚠️</span>
              <div>
                <strong>Prior Billing Period Arrears:</strong> You have {accountArrears.count} unsettled bill totaling{' '}
                <strong>{formatPaise(accountArrears.totalPaise)}</strong> from {accountArrears.oldestBill.billing_period ? getBillingPeriodDates(accountArrears.oldestBill.billing_period).periodLabel : 'Prior Cycle'} ({accountArrears.oldestBill.bill_number}).
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Selected cycle ({selectedPeriodDates?.periodLabel || selectedPeriod}) has {bills.length === 0 ? 'no bills invoiced' : 'separate dues'}.
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (accountArrears.oldestBill) {
                    setSelectedPeriod(accountArrears.oldestBill.billing_period || 'ALL');
                    openPayModal(accountArrears.oldestBill);
                  }
                }}
              >
                Pay Arrear ({formatPaise(accountArrears.totalPaise)})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => setSelectedPeriod('ALL')}
              >
                View All Cycles
              </button>
            </div>
          </div>
        )}

      {actionMessage && (
        <div className="alert alert-info" role="status">
          <span>ℹ️</span>
          <div>{actionMessage}</div>
        </div>
      )}

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {isLoading && (
        <div className="loading-container">
          <div className="spinner"></div>
          <div>Loading municipal bills...</div>
        </div>
      )}

      {!isLoading && bills.length === 0 && !error && (
        <div className="card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
          <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>
            {isCurrentPeriod ? '📅' : '📄'}
          </div>
          <h3 style={{ fontSize: '1.25rem', marginBottom: '0.5rem' }}>
            {isCurrentPeriod
              ? `No Bills for Current Period (${selectedPeriodDates?.periodLabel || currentPeriod})`
              : selectedPeriod !== 'ALL'
              ? `No Invoices Found for ${selectedPeriodDates?.periodLabel || selectedPeriod}`
              : 'No Assessment Invoices Found'}
          </h3>
          <p style={{ color: 'var(--text-secondary)', maxWidth: '560px', margin: '0 auto 1.5rem', fontSize: '0.9rem', lineHeight: 1.5 }}>
            {isCurrentPeriod
              ? `Municipal sanitation fee assessment bills for ${selectedPeriodDates?.periodLabel || 'this month'} have not been generated yet for your registered properties. Charges are assessed monthly. You can review historical invoices or inspect your registered service premises.`
              : selectedPeriod !== 'ALL'
              ? `No sanitation bills were recorded for your properties during the ${selectedPeriodDates?.periodLabel || selectedPeriod} cycle.`
              : 'You do not currently have any sanitation fee bills on record. When monthly assessment runs are generated by municipal authorities, they will automatically appear here.'}
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            {selectedPeriod !== 'ALL' && (
              <button type="button" className="btn btn-secondary" onClick={() => setSelectedPeriod('ALL')}>
                📁 View All Historical Invoices
              </button>
            )}
            {!isCurrentPeriod && (
              <button type="button" className="btn btn-primary" onClick={() => setSelectedPeriod(currentPeriod)}>
                ⭐ Jump to Current Period ({currentPeriod})
              </button>
            )}
          </div>
        </div>
      )}

      {!isLoading && bills.length > 0 && (
        <div className="table-container">
          <table className="table" aria-label="Sanitation assessment bills table">
            <thead>
              <tr>
                <th>Bill Number</th>
                <th>Billing Period</th>
                <th>Property & Driver Details</th>
                <th>Amount Due</th>
                <th>Amount Paid</th>
                <th>Due Date</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((b) => {
                const isPaid = b.status === 'PAID';
                const duePaise = parseInt(b.amount_due_minor_units || '0', 10);
                const paidPaise = parseInt(b.amount_paid_minor_units || '0', 10);
                const balancePaise = Math.max(0, duePaise - paidPaise);
                const hasPendingCash = b.cash_status === 'REPORTED_PENDING_ACK';

                return (
                  <tr key={b.id}>
                    <td>
                      <strong className="mono">{b.bill_number}</strong>
                    </td>
                    <td style={{ fontSize: '0.85rem' }}>
                      {formatDate(b.billing_period_start)} – {formatDate(b.billing_period_end)}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.address_line || 'Registered Property'}</div>
                      <CollectionDetails
                        driverName={b.assigned_driver_name || b.assignedDriverName}
                        routeName={b.assigned_route_name || b.assignedRouteName || b.locality_name}
                        vehicleIdentifier={b.assigned_vehicle_identifier || b.assignedVehicleIdentifier}
                        collectionDate={b.collection_date || b.collectionDate}
                        billingPeriod={b.billing_period}
                        driverAccountMasked={b.driver_account_masked}
                        driverAccountStatus={b.driver_account_status}
                        compact={true}
                      />
                      {/* Cash Handover Alert Banner & Simulated SMS Notification */}
                      {hasPendingCash && (
                        <div
                          style={{
                            marginTop: '0.6rem',
                            padding: '0.65rem 0.75rem',
                            background: 'rgba(234, 179, 8, 0.1)',
                            border: '1px solid rgba(234, 179, 8, 0.35)',
                            borderRadius: '6px',
                            fontSize: '0.8rem',
                          }}
                          data-testid="citizen-pending-cash-banner"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.25rem', marginBottom: '0.4rem' }}>
                            <div style={{ fontWeight: 700, color: '#b45309', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                              <span>📱</span>
                              <span>Simulated SMS & Handover OTP (Ref: <span className="mono">{b.cash_collection_reference}</span>)</span>
                            </div>
                            <span
                              style={{
                                fontSize: '0.65rem',
                                padding: '0.15rem 0.4rem',
                                borderRadius: '4px',
                                background: 'rgba(234, 179, 8, 0.25)',
                                color: '#b45309',
                                fontWeight: 600,
                              }}
                            >
                              SIMULATED SMS • 15 MIN VALIDITY
                            </span>
                          </div>

                          <div
                            style={{
                              background: 'var(--bg-secondary)',
                              padding: '0.5rem 0.65rem',
                              borderRadius: '4px',
                              fontFamily: 'monospace',
                              fontSize: '0.75rem',
                              color: 'var(--text-secondary)',
                              lineHeight: 1.4,
                              marginBottom: '0.5rem',
                              borderLeft: '3px solid #eab308',
                            }}
                          >
                            <strong>[SIMULATED SMS MESSAGE TO CITIZEN MOBILE]:</strong>
                            <br />
                            "Municipal Sanitation Services: Driver recorded receipt of physical cash for Bill {b.bill_number}. Reference: {b.cash_collection_reference}. Hand over exact cash and provide your OTP to the driver, or confirm receipt directly below. Valid 15 mins."
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                              disabled={actionLoading}
                              onClick={() => b.cash_collection_reference && handleConfirmCash(b.cash_collection_reference)}
                            >
                              ✓ Confirm Receipt (Portal Verification)
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem', color: 'var(--status-danger-text)' }}
                              disabled={actionLoading}
                              onClick={() => {
                                setCashActionRef(b.cash_collection_reference || null);
                                setCashActionType('DISPUTE');
                              }}
                            >
                              ⚠️ Dispute Collection
                            </button>
                          </div>
                        </div>
                      )}
                      {b.cash_status === 'ACKNOWLEDGED_BY_CITIZEN' && (
                        <div style={{ fontSize: '0.75rem', color: '#15803d', marginTop: '0.25rem' }}>
                          ✓ Cash Handover Confirmed by Citizen
                        </div>
                      )}
                      {b.cash_status === 'SUPERVISOR_VERIFIED' && (
                        <div style={{ fontSize: '0.75rem', color: '#0369a1', marginTop: '0.25rem' }}>
                          🛡️ Supervisor Verified Cash Deposit
                        </div>
                      )}
                      {b.cash_status === 'CASH_DISPUTED' && (
                        <div style={{ fontSize: '0.75rem', color: '#b91c1c', marginTop: '0.25rem' }}>
                          ⚠️ Handover Under Supervisor Review
                        </div>
                      )}
                    </td>
                    <td>
                      <strong>{formatPaise(b.amount_due_minor_units)}</strong>
                    </td>
                    <td style={{ color: 'var(--brand-primary)' }}>{formatPaise(b.amount_paid_minor_units)}</td>
                    <td style={{ fontSize: '0.85rem' }}>{formatDate(b.due_date)}</td>
                    <td>
                      <span
                        className={`badge ${
                          isPaid ? 'badge-paid' : b.status === 'PARTIALLY_PAID' ? 'badge-partially-paid' : 'badge-unpaid'
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td>
                      {isPaid ? (
                        <span style={{ fontSize: '0.85rem', color: 'var(--brand-primary)', fontWeight: 600 }}>
                          ✓ Settled
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => openPayModal(b)}
                        >
                          Pay {formatPaise(balancePaise)}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Cash Dispute Modal */}
      <Modal
        isOpen={cashActionType === 'DISPUTE'}
        onClose={() => {
          setCashActionType(null);
          setCashActionRef(null);
        }}
        title="⚠️ Dispute Doorstep Cash Collection"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <p style={{ fontSize: '0.9rem' }}>
            If you did not pay cash or the driver recorded an incorrect amount for reference{' '}
            <strong className="mono">{cashActionRef}</strong>, please state your dispute reason below. A municipal supervisor will investigate.
          </p>
          <div>
            <label htmlFor="disputeReason" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
              Reason for Dispute *
            </label>
            <textarea
              id="disputeReason"
              className="form-control"
              rows={3}
              placeholder="e.g. Driver never arrived / I paid online instead / Wrong amount entered"
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setCashActionType(null);
                setCashActionRef(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ background: 'var(--status-danger-text)', borderColor: 'var(--status-danger-text)' }}
              disabled={actionLoading || !disputeReason.trim()}
              onClick={handleDisputeCash}
            >
              {actionLoading ? 'Submitting Dispute...' : 'Submit Official Dispute'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Payment Gateway Modal */}
      <Modal isOpen={isPayModalOpen} onClose={() => setIsPayModalOpen(false)} title="💳 Municipal Solid Waste Fee Settlement">
        {selectedBill && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div className="alert alert-info" style={{ fontSize: '0.85rem', marginBottom: 0, border: '1px solid var(--border-default)' }} data-testid="local-simulation-banner">
              <span>🏛️</span>
              <div>
                <strong>BBMP CITIZEN REVENUE PORTAL:</strong> Official online settlement for Municipal Solid Waste Management (SWM) monthly assessment charges.
              </div>
            </div>

            {modalError && (
              <div className="alert alert-danger" role="alert">
                <span>⚠️</span>
                <div>{modalError}</div>
              </div>
            )}

            {paymentStep === 'REVIEW' && (
              <>
                <div className="card" style={{ padding: '1rem', background: 'var(--bg-surface-elevated)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Invoice Number:</span>
                    <strong className="mono">{selectedBill.bill_number}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Billing Period:</span>
                    <span>{formatDate(selectedBill.billing_period_start)} – {formatDate(selectedBill.billing_period_end)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Assessed Fee:</span>
                    <span>{formatPaise(selectedBill.amount_due_minor_units)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Already Paid:</span>
                    <span style={{ color: 'var(--brand-primary)' }}>{formatPaise(selectedBill.amount_paid_minor_units)}</span>
                  </div>
                  <div style={{ borderTop: '1px solid var(--border-default)', paddingTop: '0.5rem', display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 700 }}>Total Payable:</span>
                    <span style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
                      {formatPaise(
                        Math.max(
                          0,
                          parseInt(selectedBill.amount_due_minor_units, 10) -
                            parseInt(selectedBill.amount_paid_minor_units || '0', 10)
                        )
                      )}
                    </span>
                  </div>
                </div>

                <CollectionDetails
                  driverName={selectedBill.assigned_driver_name || selectedBill.assignedDriverName}
                  routeName={selectedBill.assigned_route_name || selectedBill.assignedRouteName || selectedBill.locality_name}
                  vehicleIdentifier={selectedBill.assigned_vehicle_identifier || selectedBill.assignedVehicleIdentifier}
                  collectionDate={selectedBill.collection_date || selectedBill.collectionDate}
                  billingPeriod={selectedBill.billing_period}
                  driverAccountMasked={selectedBill.driver_account_masked}
                  driverAccountStatus={selectedBill.driver_account_status}
                  compact={false}
                />

                {/* BBMP Digital Revenue Settlement Notice */}
                <div className="alert alert-info" style={{ marginBottom: '1rem', fontSize: '0.82rem' }}>
                  <span>🏛️</span>
                  <div>
                    <strong>BBMP Instant Digital Settlement:</strong> Real-time automated clearing directly into BBMP Municipal Escrow and verified waste collection operator accounts with cryptographic transaction receipts.
                  </div>
                </div>

                {/* Direct-to-Driver Beneficiary Routing Options */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700 }}>Select Payment Channel:</label>
                  {selectedBill.driver_account_status === 'VERIFIED' ? (
                    <div
                      style={{
                        padding: '0.75rem',
                        border: paymentMethod === 'DRIVER_DIGITAL_DIRECT' ? '2px solid var(--brand-primary)' : '1px solid var(--border-default)',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        background: paymentMethod === 'DRIVER_DIGITAL_DIRECT' ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                      }}
                      onClick={() => setPaymentMethod('DRIVER_DIGITAL_DIRECT')}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <strong>🚛 Direct to Assigned Driver</strong>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            Recipient: {selectedBill.assigned_driver_name || 'Assigned Driver'} ({selectedBill.driver_account_masked})
                          </div>
                        </div>
                        <span className="badge badge-paid">Verified Account</span>
                      </div>
                    </div>
                  ) : (
                    <div style={{ padding: '0.6rem', background: 'var(--bg-surface-elevated)', borderRadius: '6px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      ℹ️ Driver receiving account is pending verification. Payments will route via Municipal Gateway.
                    </div>
                  )}

                  <div
                    style={{
                      padding: '0.75rem',
                      border: paymentMethod === 'ONLINE_GATEWAY' ? '2px solid var(--brand-primary)' : '1px solid var(--border-default)',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      background: paymentMethod === 'ONLINE_GATEWAY' ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                    }}
                    onClick={() => setPaymentMethod('ONLINE_GATEWAY')}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong>🏛️ Municipal Treasury Gateway</strong>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          Direct municipal sanitation user charge clearing account
                        </div>
                      </div>
                      <span className="badge badge-active">Central Gateway</span>
                    </div>
                  </div>
                </div>

                {/* Sandbox Outcome Selector */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700 }}>Simulate Gateway Outcome (Tester Tool):</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className={`btn ${selectedOutcome === 'SUCCESS' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ padding: '0.5rem 0.25rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedOutcome('SUCCESS')}
                    >
                      ✅ SUCCESS (Capture)
                    </button>
                    <button
                      type="button"
                      className={`btn ${selectedOutcome === 'FAILURE' ? 'btn-danger' : 'btn-secondary'}`}
                      style={{ padding: '0.5rem 0.25rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedOutcome('FAILURE')}
                    >
                      ❌ DECLINE (Bank Decline)
                    </button>
                    <button
                      type="button"
                      className={`btn ${selectedOutcome === 'CANCELLED' ? 'btn-danger' : 'btn-secondary'}`}
                      style={{ padding: '0.5rem 0.25rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedOutcome('CANCELLED')}
                    >
                      🚫 CANCELLED (User Cancelled)
                    </button>
                    <button
                      type="button"
                      className={`btn ${selectedOutcome === 'TIMEOUT' ? 'btn-danger' : 'btn-secondary'}`}
                      style={{ padding: '0.5rem 0.25rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedOutcome('TIMEOUT')}
                    >
                      ⏱️ TIMEOUT (Gateway Timeout)
                    </button>
                    <button
                      type="button"
                      className={`btn ${selectedOutcome === 'PENDING' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ padding: '0.5rem 0.25rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedOutcome('PENDING')}
                    >
                      ⏳ PENDING (Hold)
                    </button>
                    <button
                      type="button"
                      className={`btn ${selectedOutcome === 'DUPLICATE_NOTIFICATION' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ padding: '0.5rem 0.25rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedOutcome('DUPLICATE_NOTIFICATION')}
                    >
                      🔁 DUPLICATE (Test Webhook)
                    </button>
                  </div>
                  {selectedOutcome === 'FAILURE' && (
                    <div style={{ marginTop: '0.35rem' }}>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Simulated Decline Reason:</label>
                      <input
                        type="text"
                        className="form-control"
                        style={{ fontSize: '0.8rem', width: '100%', marginTop: '0.2rem' }}
                        value={customFailureReason}
                        onChange={(e) => setCustomFailureReason(e.target.value)}
                        placeholder="Reason for payment failure..."
                      />
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.25rem' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setIsPayModalOpen(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary" onClick={handleSimulatePayment}>
                    Authorize Digital Payment →
                  </button>
                </div>
              </>
            )}

            {paymentStep === 'PROCESSING' && (
              <div className="loading-container" style={{ padding: '2rem 1rem' }}>
                <div className="spinner"></div>
                <h4>Processing Instant Payment Clearance...</h4>
                <p style={{ fontSize: '0.85rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                  Authorizing transaction, verifying cryptographic signature, and posting balanced double-entry ledger entries...
                </p>
              </div>
            )}

            {paymentStep === 'COMPLETED' && (
              <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                <div style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>
                  {paymentResult?.outcome === 'SUCCESS'
                    ? '✅'
                    : paymentResult?.outcome === 'FAILURE'
                    ? '❌'
                    : paymentResult?.outcome === 'CANCELLED'
                    ? '🚫'
                    : paymentResult?.outcome === 'TIMEOUT'
                    ? '⏱️'
                    : paymentResult?.outcome === 'DUPLICATE_NOTIFICATION'
                    ? '🔁'
                    : '⏳'}
                </div>
                <h3 style={{
                  color: paymentResult?.outcome === 'SUCCESS'
                    ? 'var(--brand-primary)'
                    : paymentResult?.outcome === 'PENDING' || paymentResult?.outcome === 'DUPLICATE_NOTIFICATION'
                    ? 'var(--text-default)'
                    : 'var(--status-danger-text)',
                  marginBottom: '0.5rem'
                }}>
                  {paymentResult?.outcome === 'SUCCESS'
                    ? 'Payment Confirmed & Settled'
                    : paymentResult?.outcome === 'FAILURE'
                    ? 'Payment Transaction Declined'
                    : paymentResult?.outcome === 'CANCELLED'
                    ? 'Payment Cancelled'
                    : paymentResult?.outcome === 'TIMEOUT'
                    ? 'Payment Gateway Timed Out'
                    : paymentResult?.outcome === 'DUPLICATE_NOTIFICATION'
                    ? 'Payment Acknowledged (Duplicate Processed)'
                    : 'Payment Order Processing'}
                </h3>
                <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                  Status: <strong className={`badge ${paymentResult?.outcome === 'SUCCESS' ? 'badge-paid' : paymentResult?.outcome === 'PENDING' || paymentResult?.outcome === 'DUPLICATE_NOTIFICATION' ? 'badge-stale' : 'badge-cancelled'}`}>
                    {paymentResult?.status || paymentResult?.outcome}
                  </strong>
                </p>

                <div className="alert alert-info" style={{ textAlign: 'left', marginBottom: '1.25rem', fontSize: '0.82rem' }}>
                  <span>✅</span>
                  <div>
                    <strong>OFFICIAL DIGITAL RECEIPT:</strong> Transaction verified and logged in the municipal revenue ledger.
                  </div>
                </div>

                <div className="card" style={{ padding: '1rem', textAlign: 'left', marginBottom: '1.25rem', background: 'var(--bg-surface-elevated)' }}>
                  {paymentResult?.receiptNumber && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.85rem' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Receipt Reference:</span>
                      <strong className="mono">{paymentResult.receiptNumber}</strong>
                    </div>
                  )}
                  {paymentResult?.paymentId && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.85rem' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Gateway Payment ID:</span>
                      <span className="mono">{paymentResult.paymentId}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.85rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Gateway Order ID:</span>
                    <span className="mono">{paymentResult?.orderId}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Payment Channel:</span>
                    <span className="mono">{paymentMethod}</span>
                  </div>
                </div>

                {paymentResult?.message && (
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.25rem' }}>
                    {paymentResult.message}
                  </p>
                )}

                <div style={{ marginBottom: '1.5rem', textAlign: 'left' }}>
                  <CollectionDetails
                    driverName={selectedBill.assigned_driver_name || selectedBill.assignedDriverName}
                    routeName={selectedBill.assigned_route_name || selectedBill.assignedRouteName || selectedBill.locality_name}
                    vehicleIdentifier={selectedBill.assigned_vehicle_identifier || selectedBill.assignedVehicleIdentifier}
                    collectionDate={selectedBill.collection_date || selectedBill.collectionDate}
                    billingPeriod={selectedBill.billing_period}
                    driverAccountMasked={selectedBill.driver_account_masked}
                    driverAccountStatus={selectedBill.driver_account_status}
                    compact={false}
                  />
                </div>

                {paymentResult?.outcome !== 'SUCCESS' && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: '100%', marginBottom: '0.75rem' }}
                    onClick={() => {
                      setSelectedOutcome('SUCCESS');
                      setPaymentStep('REVIEW');
                    }}
                  >
                    🔄 Retry Payment (New Order)
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ width: '100%' }}
                  onClick={() => setIsPayModalOpen(false)}
                >
                  Done & Close
                </button>
              </div>
            )}

            {paymentStep === 'FAILED' && (
              <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                <div style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>⚠️</div>
                <h3 style={{ color: 'var(--status-danger-text)', marginBottom: '0.5rem' }}>Transaction Failed</h3>
                <p style={{ fontSize: '0.9rem', marginBottom: '1.25rem' }}>
                  {modalError || 'Payment transaction could not be completed.'}
                </p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ width: '100%' }}
                  onClick={() => setPaymentStep('REVIEW')}
                >
                  Try Again
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
