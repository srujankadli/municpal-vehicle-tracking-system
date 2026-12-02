import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  CollectionOutcome,
  CollectionStopRecord,
  Locality,
} from '../../types/api.types';
import { formatDate, formatDateTime } from '../../utils/formatters';

const OUTCOME_CONFIG: Record<CollectionOutcome, { label: string; badgeClass: string; icon: string }> = {
  COLLECTED: { label: 'Collected', badgeClass: 'badge-paid', icon: '✅' },
  PARTIALLY_COLLECTED: { label: 'Partially Collected', badgeClass: 'badge-partial', icon: '⚠️' },
  INACCESSIBLE: { label: 'Inaccessible', badgeClass: 'badge-danger', icon: '⛔' },
  NOT_COLLECTED: { label: 'Not Collected', badgeClass: 'badge-overdue', icon: '❌' },
  SKIPPED: { label: 'Skipped', badgeClass: 'badge-secondary', icon: '⏭️' },
};

const ALL_OUTCOMES: CollectionOutcome[] = [
  'COLLECTED',
  'PARTIALLY_COLLECTED',
  'INACCESSIBLE',
  'NOT_COLLECTED',
  'SKIPPED',
];

interface AdminStopReviewsProps {
  onSelectDriver?: (driverUserId: string) => void;
}

export const AdminStopReviews: React.FC<AdminStopReviewsProps> = ({ onSelectDriver }) => {
  const { user, activeTenant, activeRole } = useAuth();

  // Role Security Guard: Municipal Authority / Supervisors only
  const isAuthorizedSupervisor = [
    'MUNICIPAL_ADMIN',
    'FIELD_SUPERVISOR',
    'SUPERVISOR',
    'SUPER_ADMIN',
    'OFFICER',
  ].includes(activeRole || '');

  // Reference data
  const [localities, setLocalities] = useState<Locality[]>([]);

  // Filters state
  const [serviceDate, setServiceDate] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [selectedLocalityId, setSelectedLocalityId] = useState<string>('');
  const [selectedOutcome, setSelectedOutcome] = useState<CollectionOutcome | ''>('');
  const [exceptionsOnly, setExceptionsOnly] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);

  // List & Metrics state
  const [stops, setStops] = useState<CollectionStopRecord[]>([]);
  const [metrics, setMetrics] = useState<{
    totalStopsLogged: number;
    collectedCount: number;
    exceptionsCount: number;
    completionRatePercentage: number;
  }>({
    totalStopsLogged: 0,
    collectedCount: 0,
    exceptionsCount: 0,
    completionRatePercentage: 100,
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Review / Audit Modal state
  const [reviewingStop, setReviewingStop] = useState<CollectionStopRecord | null>(null);
  const [supervisorNotes, setSupervisorNotes] = useState<string>('');
  const [overrideOutcome, setOverrideOutcome] = useState<CollectionOutcome | ''>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Load localities
  useEffect(() => {
    let isMounted = true;
    const fetchLocalities = async () => {
      try {
        const res = await apiClient.listLocalities();
        if (isMounted && res?.data) {
          setLocalities(res.data);
        }
      } catch {
        // Fallback
      }
    };
    if (isAuthorizedSupervisor) {
      fetchLocalities();
    }
    return () => {
      isMounted = false;
    };
  }, [activeTenant, isAuthorizedSupervisor]);

  // Load stop reviews from backend
  const loadReviews = useCallback(async () => {
    if (!isAuthorizedSupervisor) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getSupervisorStopReviews({
        serviceDate: serviceDate || undefined,
        localityId: selectedLocalityId || undefined,
        outcome: selectedOutcome || undefined,
        exceptionsOnly: exceptionsOnly ? true : undefined,
        page: currentPage,
        limit: 15,
      });

      if (res?.data) {
        setStops(res.data.stops || []);
        setMetrics(res.data.metrics || {
          totalStopsLogged: 0,
          collectedCount: 0,
          exceptionsCount: 0,
          completionRatePercentage: 100,
        });
        setTotalPages(res.data.pagination?.totalPages || 1);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load collection stop reviews.');
    } finally {
      setIsLoading(false);
    }
  }, [
    isAuthorizedSupervisor,
    serviceDate,
    selectedLocalityId,
    selectedOutcome,
    exceptionsOnly,
    currentPage,
  ]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  // Open Review Modal
  const handleOpenReview = (stop: CollectionStopRecord) => {
    setReviewingStop(stop);
    setSupervisorNotes(stop.supervisorNotes || '');
    setOverrideOutcome(stop.supervisorOverrideOutcome || '');
    setReviewError(null);
  };

  // Submit Supervisor Review
  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingStop) return;
    setIsSubmittingReview(true);
    setReviewError(null);

    try {
      await apiClient.reviewStopRecord(reviewingStop.id, {
        supervisorNotes: supervisorNotes.trim() || undefined,
        supervisorOverrideOutcome: overrideOutcome || undefined,
      });

      setActionSuccess(`Supervisor audit recorded for ${reviewingStop.propertyIdentifier || 'property stop'}.`);
      setReviewingStop(null);
      loadReviews();
    } catch (err: any) {
      setReviewError(err.message || 'Failed to submit supervisor review.');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  // Access Forbidden Card for Unauthorized Roles
  if (!isAuthorizedSupervisor) {
    return (
      <div className="card" style={{ borderLeft: '4px solid var(--status-danger-border)', margin: '2rem auto', maxWidth: '800px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1.25rem' }}>
          <span style={{ fontSize: '2.5rem' }}>⛔</span>
          <div>
            <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.25rem' }}>
              Access Forbidden (HTTP 403) — Stop Review Audit Prohibited
            </h3>
            <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
              Only authorized municipal sanitation supervisors and administrators can inspect driver collection stops,
              review service exceptions, or record operational overrides.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Header Banner */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.12), rgba(16, 185, 129, 0.08))',
          borderLeft: '4px solid var(--brand-primary)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div className="badge badge-status" style={{ marginBottom: '0.5rem' }}>
              Field Operations & Route Adherence
            </div>
            <h2>Driver Collection Stop Review & Exception Audit</h2>
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
              Municipality: <strong>{activeTenant?.tenantName}</strong> • Supervisor: <strong>{user?.fullName}</strong> ({activeRole})
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadReviews} disabled={isLoading}>
            🔄 Refresh Logs
          </button>
        </div>

        {/* Operational Disclaimer */}
        <div
          style={{
            marginTop: '1rem',
            padding: '0.75rem 1rem',
            background: 'var(--bg-secondary)',
            borderRadius: '6px',
            fontSize: '0.85rem',
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <span>📋</span>
          <div>
            <strong>Driver Field Attestation Records:</strong> Stops logged reflect driver-submitted operational outcomes.
            Audit reviews and overrides recorded here are permanently attributed to your supervisor account.
          </div>
        </div>
      </div>

      {/* Metric Tiles */}
      <div className="grid-cols-4">
        <div className="stat-tile">
          <div className="stat-label">📋 Total Stops Logged</div>
          <div className="stat-value">{isLoading ? '—' : metrics.totalStopsLogged}</div>
          <div className="stat-sub">Recorded on {formatDate(serviceDate)}</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">✅ Successful Pickups</div>
          <div className="stat-value" style={{ color: 'var(--status-paid-text)' }}>
            {isLoading ? '—' : metrics.collectedCount}
          </div>
          <div className="stat-sub">Complete waste clearance</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">⚠️ Service Exceptions</div>
          <div className="stat-value" style={{ color: metrics.exceptionsCount > 0 ? 'var(--status-danger-text)' : 'var(--text-primary)' }}>
            {isLoading ? '—' : metrics.exceptionsCount}
          </div>
          <div className="stat-sub">Inaccessible or uncollected</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">🎯 Route Adherence</div>
          <div className="stat-value" style={{ color: 'var(--brand-primary)' }}>
            {isLoading ? '—' : `${metrics.completionRatePercentage}%`}
          </div>
          <div className="stat-sub">Collection efficiency rate</div>
        </div>
      </div>

      {/* Notifications */}
      {actionSuccess && (
        <div className="alert alert-success" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span>✅</span>
            <div>{actionSuccess}</div>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setActionSuccess(null)}>
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="alert alert-danger" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span>⚠️</span>
            <div>{error}</div>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="card" style={{ padding: '1.25rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', alignItems: 'flex-end' }}>
          {/* Service Date */}
          <div>
            <label htmlFor="filter-stop-date" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Service Date
            </label>
            <input
              id="filter-stop-date"
              type="date"
              value={serviceDate}
              onChange={(e) => {
                setServiceDate(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            />
          </div>

          {/* Locality */}
          <div>
            <label htmlFor="filter-stop-locality" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Locality / Micro-Zone
            </label>
            <select
              id="filter-stop-locality"
              value={selectedLocalityId}
              onChange={(e) => {
                setSelectedLocalityId(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            >
              <option value="">All Localities</option>
              {localities.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.locality_name}
                </option>
              ))}
            </select>
          </div>

          {/* Outcome Filter */}
          <div>
            <label htmlFor="filter-stop-outcome" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Outcome
            </label>
            <select
              id="filter-stop-outcome"
              value={selectedOutcome}
              onChange={(e) => {
                setSelectedOutcome(e.target.value as CollectionOutcome | '');
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            >
              <option value="">All Outcomes</option>
              {ALL_OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {OUTCOME_CONFIG[o].icon} {OUTCOME_CONFIG[o].label}
                </option>
              ))}
            </select>
          </div>

          {/* Exceptions Only Toggle */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', paddingBottom: '0.5rem' }}>
            <input
              id="filter-exceptions-only"
              type="checkbox"
              checked={exceptionsOnly}
              onChange={(e) => {
                setExceptionsOnly(e.target.checked);
                setCurrentPage(1);
              }}
              style={{ width: '1.15rem', height: '1.15rem', cursor: 'pointer' }}
            />
            <label htmlFor="filter-exceptions-only" style={{ fontSize: '0.875rem', fontWeight: 600, cursor: 'pointer' }}>
              Exceptions Only (Excl. Collected)
            </label>
          </div>
        </div>
      </div>

      {/* Stop Review Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--text-primary)' }}>
            Recorded Stop Logs ({metrics.totalStopsLogged})
          </h3>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            Page {currentPage} of {totalPages}
          </span>
        </div>

        {isLoading ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>⏳</div>
            Loading stop records...
          </div>
        ) : stops.length === 0 ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📋</div>
            No collection stops recorded for the selected date and filters.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: 'var(--bg-secondary)', textAlign: 'left', borderBottom: '1px solid var(--border-subtle)' }}>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Outcome</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Property / Premises</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Locality</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Route & Fleet</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Driver & Recorded Time</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Notes & Audit</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {stops.map((stop) => {
                  const outcomeMeta = OUTCOME_CONFIG[stop.collectionOutcome] || {
                    label: stop.collectionOutcome,
                    badgeClass: 'badge-secondary',
                    icon: '📋',
                  };

                  return (
                    <tr key={stop.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      {/* Outcome Badge */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span>{outcomeMeta.icon}</span>
                          <span className={`badge ${outcomeMeta.badgeClass}`} style={{ fontSize: '0.75rem' }}>
                            {outcomeMeta.label}
                          </span>
                        </div>
                        {stop.exceptionReason && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--status-danger-text)', marginTop: '0.2rem', fontWeight: 600 }}>
                            {stop.exceptionReason.replace(/_/g, ' ')}
                          </div>
                        )}
                        {stop.supervisorOverrideOutcome && (
                          <div style={{ fontSize: '0.7rem', color: 'var(--brand-primary)', marginTop: '0.2rem' }}>
                            Override: <strong>{stop.supervisorOverrideOutcome}</strong>
                          </div>
                        )}
                      </td>

                      {/* Property */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                          {stop.propertyIdentifier || 'Premises'}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {stop.addressLine}
                        </div>
                      </td>

                      {/* Locality */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ fontWeight: 600 }}>{stop.localityName}</div>
                        {stop.wardNumber && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            Ward {stop.wardNumber}
                          </div>
                        )}
                      </td>

                      {/* Route & Vehicle */}
                      <td style={{ padding: '0.75rem 1rem', fontSize: '0.825rem' }}>
                        <div>{stop.routeName || 'Standard Route'}</div>
                        {stop.vehicleRegistration && (
                          <div style={{ color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                            🚛 {stop.vehicleRegistration}
                          </div>
                        )}
                      </td>

                      {/* Driver & Recorded Time */}
                      <td style={{ padding: '0.75rem 1rem', fontSize: '0.825rem' }}>
                        <div>
                          {onSelectDriver ? (
                            <button
                              type="button"
                              onClick={() => onSelectDriver(stop.driverUserId)}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                color: 'var(--brand-primary)',
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                fontWeight: 600,
                                fontSize: 'inherit',
                              }}
                              title="View Driver Workforce Profile"
                            >
                              👤 {stop.driverName || 'Driver'}
                            </button>
                          ) : (
                            <span>👤 <strong>{stop.driverName || 'Driver'}</strong></span>
                          )}
                        </div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: '0.2rem' }}>
                          🕒 {formatDateTime(stop.recordedAt)}
                        </div>
                      </td>

                      {/* Notes & Audit */}
                      <td style={{ padding: '0.75rem 1rem', fontSize: '0.8rem' }}>
                        {stop.notes ? (
                          <div style={{ fontStyle: 'italic', color: 'var(--text-secondary)' }}>"{stop.notes}"</div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>—</span>
                        )}
                        {stop.supervisorReviewedByUserId && (
                          <div style={{ marginTop: '0.3rem', fontSize: '0.72rem', color: 'var(--brand-primary)' }}>
                            Reviewed by: {stop.supervisorReviewedByName || 'Supervisor'}
                          </div>
                        )}
                      </td>

                      {/* Action */}
                      <td style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleOpenReview(stop)}
                          title="Review / Audit Stop"
                        >
                          📝 Audit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div
            style={{
              padding: '0.75rem 1.25rem',
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage <= 1 || isLoading}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage >= totalPages || isLoading}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* Supervisor Review / Audit Modal */}
      {/* ======================================================== */}
      {reviewingStop && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="audit-modal-title"
        >
          <div
            className="card"
            style={{
              maxWidth: '560px',
              width: '100%',
              padding: '1.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 id="audit-modal-title" style={{ margin: 0, fontSize: '1.2rem' }}>
                📝 Supervisor Stop Review & Override
              </h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setReviewingStop(null)}
                disabled={isSubmittingReview}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            {/* Stop Context Details */}
            <div style={{ background: 'var(--bg-secondary)', padding: '0.875rem 1rem', borderRadius: '6px', marginBottom: '1.25rem', fontSize: '0.85rem' }}>
              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                {reviewingStop.propertyIdentifier} — {reviewingStop.addressLine}
              </div>
              <div style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
                Locality: <strong>{reviewingStop.localityName}</strong> • Driver: <strong>{reviewingStop.driverName}</strong>
              </div>
              <div style={{ marginTop: '0.25rem' }}>
                Driver Outcome: <span className="badge badge-status" style={{ fontSize: '0.75rem' }}>{reviewingStop.collectionOutcome}</span>
                {reviewingStop.notes && ` — "${reviewingStop.notes}"`}
              </div>
            </div>

            {reviewError && (
              <div className="alert alert-danger" role="alert" style={{ marginBottom: '1rem' }}>
                <span>⚠️</span>
                <div>{reviewError}</div>
              </div>
            )}

            <form onSubmit={handleSubmitReview} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Supervisor Override Outcome (Optional) */}
              <div>
                <label htmlFor="audit-override" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Supervisor Outcome Override (Optional)
                </label>
                <select
                  id="audit-override"
                  value={overrideOutcome}
                  onChange={(e) => setOverrideOutcome(e.target.value as CollectionOutcome | '')}
                  className="form-control"
                  disabled={isSubmittingReview}
                >
                  <option value="">No Override (Preserve Driver Outcome)</option>
                  {ALL_OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {OUTCOME_CONFIG[o].icon} Override to {OUTCOME_CONFIG[o].label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Supervisor Notes */}
              <div>
                <label htmlFor="audit-notes" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Supervisor Audit Notes (Max 500 chars)
                </label>
                <textarea
                  id="audit-notes"
                  rows={3}
                  value={supervisorNotes}
                  onChange={(e) => setSupervisorNotes(e.target.value)}
                  placeholder="e.g. Field verified: Road blockage cleared by afternoon; manual collection dispatched."
                  maxLength={500}
                  className="form-control"
                  disabled={isSubmittingReview}
                />
              </div>

              {/* Modal Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setReviewingStop(null)}
                  disabled={isSubmittingReview}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isSubmittingReview}
                >
                  {isSubmittingReview ? 'Submitting...' : 'Record Audit Review'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
export default AdminStopReviews;
