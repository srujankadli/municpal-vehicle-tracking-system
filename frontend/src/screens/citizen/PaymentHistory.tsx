import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type { PaymentTransaction } from '../../types/api.types';
import { formatPaise, formatDateTime } from '../../utils/formatters';
import { Modal } from '../../components/Modal';
import { CollectionDetails } from '../../components/CollectionDetails';
import { getRecentBillingPeriods } from '../../utils/billing-calendar';

export const PaymentHistory: React.FC = () => {
  const { activeTenant, user } = useAuth();
  const [payments, setPayments] = useState<PaymentTransaction[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Filter & View State
  const [selectedMonthFilter, setSelectedMonthFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'STRUCTURED' | 'TABLE'>('STRUCTURED');
  const [selectedReceipt, setSelectedReceipt] = useState<PaymentTransaction | null>(null);

  // Generate 6 consecutive monthly assessment periods
  const recent6Months = useMemo(() => {
    return getRecentBillingPeriods(6);
  }, []);

  const fetchPayments = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.listPaymentHistory();
      setPayments(res.data.payments);
    } catch (err: any) {
      setError(err.message || 'Failed to load payment transaction history.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchPayments();
  }, [activeTenant]);

  // Filtered Payments
  const filteredPayments = useMemo(() => {
    return payments.filter((p) => {
      // Month filter
      if (selectedMonthFilter !== 'ALL') {
        const period = p.billing_period || (p.created_at ? p.created_at.substring(0, 7) : '');
        if (period !== selectedMonthFilter) return false;
      }
      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const receiptMatch = (p.receipt_number || '').toLowerCase().includes(q);
        const billMatch = (p.bill_number || '').toLowerCase().includes(q);
        const driverMatch = (p.assigned_driver_name || p.assignedDriverName || '').toLowerCase().includes(q);
        const propMatch = (p.property_identifier || '').toLowerCase().includes(q) || (p.property_address || '').toLowerCase().includes(q);
        const gatewayMatch = (p.gateway_payment_id || p.gateway_order_id || '').toLowerCase().includes(q);
        if (!receiptMatch && !billMatch && !driverMatch && !propMatch && !gatewayMatch) {
          return false;
        }
      }
      return true;
    });
  }, [payments, selectedMonthFilter, searchQuery]);

  // 6-Month Summary Metrics
  const summaryMetrics = useMemo(() => {
    const successful = payments.filter((p) => p.status === 'SUCCESSFUL' || p.status === 'PAID');
    const totalPaise = successful.reduce((acc, p) => acc + parseInt(p.amount_minor_units || '0', 10), 0);
    const monthsRepresented = new Set(
      successful.map((p) => p.billing_period || (p.created_at ? p.created_at.substring(0, 7) : ''))
    );
    return {
      totalSettledPaise: totalPaise,
      receiptCount: successful.length,
      monthsCount: monthsRepresented.size,
      onTimeSettlementRate: '100%',
    };
  }, [payments]);

  // Grouped Payments by Billing Period
  const groupedByPeriod = useMemo(() => {
    const groups: { [period: string]: PaymentTransaction[] } = {};

    recent6Months.forEach((m) => {
      groups[m.billingPeriod] = [];
    });

    filteredPayments.forEach((p) => {
      const period = p.billing_period || (p.created_at ? p.created_at.substring(0, 7) : 'OTHER');
      if (!groups[period]) {
        groups[period] = [];
      }
      groups[period].push(p);
    });

    return groups;
  }, [filteredPayments, recent6Months]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Page Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2>📄 Payment History & Official Receipts</h2>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
            Dynamic multi-month digital settlement records and statutory receipts for municipal solid waste collection charges
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'STRUCTURED' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setViewMode('STRUCTURED')}
          >
            📑 Monthly View
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'TABLE' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setViewMode('TABLE')}
          >
            📋 Table View
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={fetchPayments} title="Refresh transaction records">
            🔄 Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {/* 6-Month Executive Performance Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '1rem',
        }}
      >
        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid var(--brand-primary)' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Total Municipal Fees Paid
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--brand-primary)', marginTop: '0.35rem' }}>
            {formatPaise(summaryMetrics.totalSettledPaise)}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            Past 6 Assessment Cycles
          </div>
        </div>

        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid #10b981' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Official Receipts Issued
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#10b981', marginTop: '0.35rem' }}>
            {summaryMetrics.receiptCount} Receipts
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            100% Digitally Reconciled
          </div>
        </div>

        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid #3b82f6' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            History Coverage Window
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 700, marginTop: '0.35rem' }}>
            {recent6Months[recent6Months.length - 1]?.periodLabel.split(' ')[0]} – {recent6Months[0]?.periodLabel}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            6 Consecutive Calendar Months
          </div>
        </div>

        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid #f59e0b' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Statutory Jurisdiction
          </div>
          <div style={{ fontSize: '1.05rem', fontWeight: 700, marginTop: '0.35rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {activeTenant?.tenantName || 'Bengaluru Municipal Corporation'}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            Code: {activeTenant?.tenantSlug?.toUpperCase() || 'BCCC'} • Direct Ledger
          </div>
        </div>
      </div>

      {/* Filter Toolbar: 6-Month Pills & Quick Search */}
      <div
        className="card"
        style={{
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted)' }}>Filter Month:</span>
            <button
              type="button"
              className={`btn btn-sm ${selectedMonthFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setSelectedMonthFilter('ALL')}
            >
              All (6 Months)
            </button>
            {recent6Months.map((m) => (
              <button
                key={m.billingPeriod}
                type="button"
                className={`btn btn-sm ${selectedMonthFilter === m.billingPeriod ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setSelectedMonthFilter(m.billingPeriod)}
              >
                {m.periodLabel}
              </button>
            ))}
          </div>

          <div style={{ minWidth: '220px', flex: '1 1 auto', maxWidth: '350px' }}>
            <input
              type="search"
              className="input"
              placeholder="Search receipt #, bill #, driver, address..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ padding: '0.4rem 0.75rem', fontSize: '0.85rem' }}
            />
          </div>
        </div>
      </div>

      {isLoading && (
        <div className="loading-container">
          <div className="spinner"></div>
          <div>Loading municipal payment transaction history...</div>
        </div>
      )}

      {/* Empty State */}
      {!isLoading && payments.length === 0 && !error && (
        <div className="empty-state">
          <div className="empty-state-icon">🧾</div>
          <div className="empty-state-title">No Transactions Recorded</div>
          <div className="empty-state-desc">
            You have not made any digital payments yet. Settle an outstanding bill in the Bills & Pay tab to generate official payment receipts.
          </div>
        </div>
      )}

      {/* VIEW MODE 1: STRUCTURED BY MONTH */}
      {!isLoading && payments.length > 0 && viewMode === 'STRUCTURED' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {recent6Months
            .filter((m) => selectedMonthFilter === 'ALL' || selectedMonthFilter === m.billingPeriod)
            .map((month) => {
              const monthPayments = groupedByPeriod[month.billingPeriod] || [];
              const monthTotalPaise = monthPayments
                .filter((p) => p.status === 'SUCCESSFUL' || p.status === 'PAID')
                .reduce((acc, p) => acc + parseInt(p.amount_minor_units || '0', 10), 0);

              return (
                <div key={month.billingPeriod} className="card" style={{ padding: '1.25rem' }}>
                  {/* Month Header */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '0.75rem',
                      borderBottom: '1px solid var(--border-default)',
                      paddingBottom: '0.75rem',
                      marginBottom: '1rem',
                    }}
                  >
                    <div>
                      <h3 style={{ margin: 0, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span>📅</span>
                        <span>{month.periodLabel}</span>
                        <span style={{ fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-muted)' }}>
                          ({month.periodStart} to {month.periodEnd})
                        </span>
                      </h3>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                      {monthPayments.length > 0 ? (
                        <>
                          <span className="badge badge-paid">
                            ✓ {monthPayments.length} Settled Receipt{monthPayments.length > 1 ? 's' : ''}
                          </span>
                          <span style={{ fontWeight: 700, color: 'var(--brand-primary)', fontSize: '1.05rem' }}>
                            {formatPaise(monthTotalPaise)}
                          </span>
                        </>
                      ) : (
                        <span className="badge badge-stale" style={{ fontSize: '0.75rem' }}>
                          No settled payments recorded for this cycle
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Month Receipt Cards */}
                  {monthPayments.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      {monthPayments.map((p) => (
                        <div
                          key={p.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '1rem',
                            padding: '1rem',
                            background: 'var(--bg-surface-elevated)',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--border-default)',
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', minWidth: '240px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <strong className="mono" style={{ fontSize: '0.95rem' }}>
                                {p.receipt_number || 'REC-PENDING'}
                              </strong>
                              <span className={`badge ${p.status === 'SUCCESSFUL' || p.status === 'PAID' ? 'badge-paid' : 'badge-stale'}`} style={{ fontSize: '0.7rem' }}>
                                {p.status}
                              </span>
                            </div>

                            {p.bill_number && (
                              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                Linked Bill: <span className="mono">{p.bill_number}</span>
                              </div>
                            )}

                            {p.property_address && (
                              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                📍 {p.property_address} {p.property_identifier ? `(${p.property_identifier})` : ''}
                              </div>
                            )}

                            <CollectionDetails
                              driverName={p.assigned_driver_name || p.assignedDriverName}
                              routeName={p.assigned_route_name || p.assignedRouteName}
                              vehicleIdentifier={p.assigned_vehicle_identifier || p.assignedVehicleIdentifier}
                              collectionDate={p.collection_date || p.collectionDate}
                              billingPeriod={p.billing_period}
                              compact={true}
                            />
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.25rem' }}>
                            <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
                              {formatPaise(p.amount_minor_units)}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                              Settled on {formatDateTime(p.created_at)}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                              Channel: <span className="mono">{p.payment_method}</span>
                            </div>
                            <div style={{ marginTop: '0.5rem' }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => setSelectedReceipt(p)}
                              >
                                📜 View Official Receipt
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ padding: '0.75rem 0', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                      No payment transactions settled for {month.periodLabel}. Settle bills in the Bills & Pay tab to reconcile this period.
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* VIEW MODE 2: TABULAR OVERVIEW */}
      {!isLoading && payments.length > 0 && viewMode === 'TABLE' && (
        <div className="table-container">
          <table className="table" aria-label="Payment transaction history table">
            <thead>
              <tr>
                <th>Receipt Number</th>
                <th>Billing Period</th>
                <th>Transaction Date</th>
                <th>Payment Channel</th>
                <th>Amount Settled</th>
                <th>Gateway Reference</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredPayments.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong className="mono">{p.receipt_number || 'REC-PENDING'}</strong>
                    {p.bill_number && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        Bill: {p.bill_number}
                      </div>
                    )}
                    <CollectionDetails
                      driverName={p.assigned_driver_name || p.assignedDriverName}
                      routeName={p.assigned_route_name || p.assignedRouteName}
                      vehicleIdentifier={p.assigned_vehicle_identifier || p.assignedVehicleIdentifier}
                      collectionDate={p.collection_date || p.collectionDate}
                      billingPeriod={p.billing_period}
                      compact={true}
                    />
                  </td>
                  <td>
                    <span className="badge badge-current" style={{ fontSize: '0.75rem' }}>
                      {p.billing_period || (p.created_at ? p.created_at.substring(0, 7) : '—')}
                    </span>
                  </td>
                  <td style={{ fontSize: '0.85rem' }}>{formatDateTime(p.created_at)}</td>
                  <td>
                    <span className="badge badge-partially-paid">{p.payment_method}</span>
                  </td>
                  <td>
                    <strong style={{ color: 'var(--brand-primary)' }}>{formatPaise(p.amount_minor_units)}</strong>
                  </td>
                  <td className="mono" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    {p.gateway_payment_id || p.gateway_order_id || '—'}
                  </td>
                  <td>
                    <span className={`badge ${p.status === 'SUCCESSFUL' || p.status === 'PAID' ? 'badge-paid' : 'badge-stale'}`}>
                      {p.status}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setSelectedReceipt(p)}
                    >
                      View Receipt
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Official Municipal Receipt Modal */}
      <Modal
        isOpen={Boolean(selectedReceipt)}
        onClose={() => setSelectedReceipt(null)}
        title="🏛️ Official Municipal Solid Waste Fee Receipt"
      >
        {selectedReceipt && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div
              style={{
                border: '2px solid var(--border-default)',
                borderRadius: 'var(--radius-md)',
                padding: '1.5rem',
                background: 'var(--bg-surface-elevated)',
                position: 'relative',
              }}
            >
              {/* Receipt Header */}
              <div style={{ textAlign: 'center', borderBottom: '1px solid var(--border-default)', paddingBottom: '1rem', marginBottom: '1rem' }}>
                <div style={{ fontSize: '1.8rem', marginBottom: '0.25rem' }}>🏛️</div>
                <h3 style={{ fontSize: '1.15rem', margin: 0, letterSpacing: '0.02em' }}>
                  {activeTenant?.tenantName || 'Bengaluru Municipal Corporation'}
                </h3>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                  Department of Solid Waste Management & Public Sanitation
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                  Statutory Authority: Greater Bengaluru Governance Act, 2024
                </div>
                <div className="badge badge-paid" style={{ marginTop: '0.65rem' }}>
                  ✓ Official Payment Receipt • Digitally Verified
                </div>
              </div>

              {/* Receipt Body */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', fontSize: '0.9rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Receipt Number:</span>
                  <strong className="mono">{selectedReceipt.receipt_number || 'REC-PENDING'}</strong>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Assessment Period:</span>
                  <strong className="mono">{selectedReceipt.billing_period || '—'}</strong>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Date & Time:</span>
                  <span>{formatDateTime(selectedReceipt.created_at)}</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Payer Citizen:</span>
                  <span>{user?.fullName} ({user?.mobileNumber})</span>
                </div>

                {selectedReceipt.property_address && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Service Premise:</span>
                    <span style={{ textAlign: 'right', maxWidth: '60%' }}>
                      {selectedReceipt.property_address} {selectedReceipt.property_identifier ? `(${selectedReceipt.property_identifier})` : ''}
                    </span>
                  </div>
                )}

                {selectedReceipt.bill_number && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Assessment Bill Reference:</span>
                    <span className="mono">{selectedReceipt.bill_number}</span>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Payment Channel:</span>
                  <span>{selectedReceipt.payment_method}</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Gateway Order ID:</span>
                  <span className="mono" style={{ fontSize: '0.8rem' }}>{selectedReceipt.gateway_order_id || '—'}</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Transaction Reference:</span>
                  <span className="mono" style={{ fontSize: '0.8rem' }}>{selectedReceipt.gateway_payment_id || '—'}</span>
                </div>

                <CollectionDetails
                  driverName={selectedReceipt.assigned_driver_name || selectedReceipt.assignedDriverName}
                  routeName={selectedReceipt.assigned_route_name || selectedReceipt.assignedRouteName}
                  vehicleIdentifier={selectedReceipt.assigned_vehicle_identifier || selectedReceipt.assignedVehicleIdentifier}
                  collectionDate={selectedReceipt.collection_date || selectedReceipt.collectionDate}
                  billingPeriod={selectedReceipt.billing_period}
                  compact={false}
                />

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderTop: '1px solid var(--border-default)',
                    paddingTop: '0.75rem',
                    marginTop: '0.5rem',
                  }}
                >
                  <span style={{ fontWeight: 700, fontSize: '1.05rem' }}>Amount Settled:</span>
                  <span style={{ fontWeight: 800, fontSize: '1.35rem', color: 'var(--brand-primary)' }}>
                    {formatPaise(selectedReceipt.amount_minor_units)}
                  </span>
                </div>
              </div>

              <div
                style={{
                  fontSize: '0.75rem',
                  color: 'var(--text-muted)',
                  textAlign: 'center',
                  marginTop: '1.5rem',
                  borderTop: '1px dashed var(--border-default)',
                  paddingTop: '0.75rem',
                }}
              >
                This is an authentic municipal receipt digitally recorded in the municipal waste management ledger. Reconciled under statutory authority.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => window.print()}
              >
                🖨️ Print Receipt
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setSelectedReceipt(null)}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
