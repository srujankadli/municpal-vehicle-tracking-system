import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  Complaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
  Locality,
} from '../../types/api.types';
import { formatDateTime } from '../../utils/formatters';

const CATEGORY_LABELS: Record<ComplaintCategory, { label: string; icon: string }> = {
  MISSED_PICKUP: { label: 'Missed Waste Pickup', icon: '🚛' },
  OVERFLOWING_BIN: { label: 'Overflowing Communal Bin', icon: '🗑️' },
  ILLEGAL_DUMPING: { label: 'Illegal Dumping / Debris', icon: '⚠️' },
  DAMAGED_BIN: { label: 'Damaged Municipal Bin', icon: '🔨' },
  SPILLAGE: { label: 'Waste Spillage on Road', icon: '☣️' },
};

const STATUS_CONFIG: Record<ComplaintStatus, { label: string; badgeClass: string; icon: string }> = {
  SUBMITTED: { label: 'Submitted', badgeClass: 'badge-unpaid', icon: '📥' },
  IN_REVIEW: { label: 'In Review', badgeClass: 'badge-partial', icon: '🔍' },
  ASSIGNED: { label: 'Assigned', badgeClass: 'badge-status', icon: '👤' },
  IN_PROGRESS: { label: 'In Progress', badgeClass: 'badge-status', icon: '⏳' },
  RESOLVED: { label: 'Resolved', badgeClass: 'badge-paid', icon: '✅' },
  REJECTED: { label: 'Rejected', badgeClass: 'badge-overdue', icon: '❌' },
};

const PRIORITY_BADGES: Record<ComplaintPriority, { label: string; badgeClass: string }> = {
  URGENT: { label: 'URGENT', badgeClass: 'badge-danger' },
  HIGH: { label: 'HIGH', badgeClass: 'badge-overdue' },
  MEDIUM: { label: 'MEDIUM', badgeClass: 'badge-partial' },
  LOW: { label: 'LOW', badgeClass: 'badge-status' },
};

/**
 * Valid state transitions matching backend finite state machine
 */
const ALLOWED_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
  SUBMITTED: ['IN_REVIEW', 'ASSIGNED', 'REJECTED'],
  IN_REVIEW: ['ASSIGNED', 'IN_PROGRESS', 'REJECTED'],
  ASSIGNED: ['IN_PROGRESS', 'ASSIGNED', 'REJECTED'],
  IN_PROGRESS: ['ASSIGNED', 'RESOLVED', 'REJECTED'],
  RESOLVED: [],
  REJECTED: [],
};

export const AdminComplaints: React.FC = () => {
  const { user, activeTenant, activeRole } = useAuth();

  // Queue state
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [localityFilter, setLocalityFilter] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [queueError, setQueueError] = useState<string | null>(null);

  // Selected complaint modal / details state
  const [selectedComplaint, setSelectedComplaint] = useState<Complaint | null>(null);
  const [supervisorInput, setSupervisorInput] = useState<string>('');
  const [targetStatus, setTargetStatus] = useState<ComplaintStatus | ''>('');
  const [resolutionNotes, setResolutionNotes] = useState<string>('');
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Fetch localities for filtering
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
    fetchLocalities();
    return () => {
      isMounted = false;
    };
  }, [activeTenant]);

  // Load staff triage queue
  const loadQueue = useCallback(async () => {
    setIsLoading(true);
    setQueueError(null);
    try {
      const res = await apiClient.listStaffComplaints({
        page: currentPage,
        limit: 15,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        localityId: localityFilter || undefined,
      });

      if (res.data) {
        setComplaints(res.data.complaints || []);
        setTotalPages(res.data.totalPages || 1);
        setTotalCount(res.data.total || 0);
      }
    } catch (err: any) {
      setQueueError(err.message || 'Failed to load triage queue.');
    } finally {
      setIsLoading(false);
    }
  }, [currentPage, statusFilter, categoryFilter, localityFilter, activeTenant]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  // Open details modal
  const openComplaintDetails = (c: Complaint) => {
    setSelectedComplaint(c);
    setSupervisorInput(c.assignedSupervisorId || '');
    setTargetStatus('');
    setResolutionNotes('');
    setActionError(null);
    setActionSuccess(null);
  };

  // Close details modal
  const closeDetails = () => {
    setSelectedComplaint(null);
    setActionError(null);
    setActionSuccess(null);
  };

  // Assign supervisor
  const handleAssignSupervisor = async () => {
    if (!selectedComplaint) return;
    if (!supervisorInput.trim()) {
      setActionError('Please specify or select a valid Supervisor User ID.');
      return;
    }

    setIsUpdating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await apiClient.assignComplaintSupervisor(selectedComplaint.id, supervisorInput.trim());
      setSelectedComplaint(res.data);
      setActionSuccess(`Assigned successfully to supervisor! Status updated to ${res.data.status}.`);
      loadQueue();
    } catch (err: any) {
      setActionError(err.message || 'Failed to assign supervisor.');
    } finally {
      setIsUpdating(false);
    }
  };

  // Update status lifecycle
  const handleUpdateStatus = async () => {
    if (!selectedComplaint || !targetStatus) return;

    if (targetStatus === 'RESOLVED' && resolutionNotes.trim().length < 5) {
      setActionError('Resolution notes (minimum 5 characters) are required when resolving a grievance.');
      return;
    }

    if (targetStatus === 'REJECTED' && resolutionNotes.trim().length < 5) {
      setActionError('Rejection reason (minimum 5 characters) is required when rejecting a grievance.');
      return;
    }

    setIsUpdating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await apiClient.updateComplaintStatus(selectedComplaint.id, {
        status: targetStatus,
        resolutionNotes: resolutionNotes.trim() || undefined,
      });

      setSelectedComplaint(res.data);
      setTargetStatus('');
      setResolutionNotes('');
      setActionSuccess(`Status successfully transitioned to ${res.data.status}!`);
      loadQueue();
    } catch (err: any) {
      setActionError(err.message || 'Failed to update complaint status.');
    } finally {
      setIsUpdating(false);
    }
  };

  // Quick select helper for demo supervisor IDs
  const setDemoSupervisor = (id: string) => {
    setSupervisorInput(id);
  };

  const allowedTransitions = selectedComplaint
    ? ALLOWED_TRANSITIONS[selectedComplaint.status] || []
    : [];
  const isTerminal = selectedComplaint
    ? selectedComplaint.status === 'RESOLVED' || selectedComplaint.status === 'REJECTED'
    : false;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Header Banner */}
      <div className="card" style={{ background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.12), rgba(16, 185, 129, 0.08))' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div className="badge badge-paid" style={{ marginBottom: '0.5rem' }}>
              Municipal Staff Console • {activeRole}
            </div>
            <h2>Citizen Grievance Triage & Resolution Queue</h2>
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
              Jurisdiction: <strong>{activeTenant?.tenantName}</strong> • Logged Officer: <strong>{user?.fullName}</strong>
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <div className="card" style={{ padding: '0.5rem 1rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-default)', textAlign: 'center' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Active Queue Count</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--brand-primary)' }}>{totalCount}</div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => loadQueue()}
              disabled={isLoading}
              title="Refresh queue"
            >
              🔄 Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="card" style={{ padding: '1rem 1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Filters:</span>

            {/* Status Filter */}
            <select
              aria-label="Filter queue by status"
              className="form-control"
              style={{ width: 'auto', fontSize: '0.85rem', padding: '0.35rem 0.75rem' }}
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">All Statuses</option>
              {(Object.keys(STATUS_CONFIG) as ComplaintStatus[]).map((st) => (
                <option key={st} value={st}>
                  {STATUS_CONFIG[st].label}
                </option>
              ))}
            </select>

            {/* Category Filter */}
            <select
              aria-label="Filter queue by category"
              className="form-control"
              style={{ width: 'auto', fontSize: '0.85rem', padding: '0.35rem 0.75rem' }}
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">All Categories</option>
              {(Object.keys(CATEGORY_LABELS) as ComplaintCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat].label}
                </option>
              ))}
            </select>

            {/* Locality Filter */}
            <select
              aria-label="Filter queue by locality"
              className="form-control"
              style={{ width: 'auto', fontSize: '0.85rem', padding: '0.35rem 0.75rem' }}
              value={localityFilter}
              onChange={(e) => {
                setLocalityFilter(e.target.value);
                setCurrentPage(1);
              }}
            >
              <option value="">All Localities</option>
              {localities.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.locality_name}
                </option>
              ))}
            </select>

            {(statusFilter || categoryFilter || localityFilter) && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setStatusFilter('');
                  setCategoryFilter('');
                  setLocalityFilter('');
                  setCurrentPage(1);
                }}
              >
                Clear Filters
              </button>
            )}
          </div>

          <div style={{ fontSize: '0.825rem', color: 'var(--text-muted)' }}>
            Sorted by: <strong>Urgency (Priority) & Oldest First</strong>
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {queueError && (
        <div className="alert alert-danger">
          <span>⚠️</span>
          <div>{queueError}</div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadQueue()} style={{ marginLeft: 'auto' }}>
            Retry
          </button>
        </div>
      )}

      {/* Queue Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {isLoading ? (
          <div style={{ textAlign: 'center', padding: '4rem' }}>
            <div className="spinner" style={{ width: '36px', height: '36px', margin: '0 auto 1rem' }}></div>
            <div style={{ color: 'var(--text-muted)' }}>Loading municipal grievance queue...</div>
          </div>
        ) : complaints.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '4rem 2rem' }}>
            <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }}>🎉</div>
            <h3 style={{ margin: 0, color: 'var(--text-primary)' }}>No Grievances in Queue</h3>
            <p style={{ color: 'var(--text-secondary)', maxWidth: '420px', margin: '0.5rem auto' }}>
              All citizen service requests have been serviced or no grievances match the current filter criteria.
            </p>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Priority</th>
                  <th>Category</th>
                  <th>Citizen Contact</th>
                  <th>Locality</th>
                  <th>Status</th>
                  <th>Supervisor</th>
                  <th>SLA Deadline</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((item) => {
                  const statusInfo = STATUS_CONFIG[item.status] || {
                    label: item.status,
                    badgeClass: 'badge-status',
                    icon: '📌',
                  };
                  const prioInfo = PRIORITY_BADGES[item.priority] || {
                    label: item.priority,
                    badgeClass: 'badge-status',
                  };
                  const isSlaBreached =
                    item.status !== 'RESOLVED' &&
                    new Date(item.slaDeadlineTimestamp).getTime() < Date.now();

                  return (
                    <tr key={item.id} style={{ backgroundColor: isSlaBreached ? 'rgba(239, 68, 68, 0.04)' : undefined }}>
                      <td>
                        <strong className="mono" style={{ color: 'var(--brand-primary)', fontSize: '0.9rem' }}>
                          {item.ticketNumber}
                        </strong>
                      </td>
                      <td>
                        <span className={`badge ${prioInfo.badgeClass}`} style={{ fontSize: '0.72rem' }}>
                          {prioInfo.label}
                        </span>
                      </td>
                      <td>
                        <span style={{ fontSize: '0.85rem' }}>
                          {CATEGORY_LABELS[item.category]?.icon} {CATEGORY_LABELS[item.category]?.label}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>{item.citizenName || 'Citizen'}</div>
                        <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {item.citizenMobile || '—'}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.85rem' }}>{item.localityName || '—'}</div>
                        {item.propertyIdentifier && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            PIN: {item.propertyIdentifier}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${statusInfo.badgeClass}`} style={{ fontSize: '0.75rem' }}>
                          {statusInfo.icon} {statusInfo.label}
                        </span>
                      </td>
                      <td>
                        <span style={{ fontSize: '0.85rem', color: item.assignedSupervisorName ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                          {item.assignedSupervisorName ? `👮 ${item.assignedSupervisorName}` : 'Unassigned'}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.82rem', color: isSlaBreached ? 'var(--status-danger-text)' : 'var(--text-secondary)' }}>
                          {formatDateTime(item.slaDeadlineTimestamp)}
                        </div>
                        {isSlaBreached && (
                          <span className="badge badge-overdue" style={{ fontSize: '0.68rem', marginTop: '0.2rem' }}>
                            ⚠️ SLA OVERDUE
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openComplaintDetails(item)}
                        >
                          🔍 Triage
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div
            style={{
              padding: '1rem 1.25rem',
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
              ← Previous
            </button>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong> ({totalCount} total grievances)
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage >= totalPages || isLoading}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            >
              Next →
            </button>
          </div>
        )}
      </div>

      {/* DETAILS & TRIAGE MODAL */}
      {selectedComplaint && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.5rem',
            zIndex: 1000,
          }}
        >
          <div
            className="card"
            style={{
              maxWidth: '750px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.75rem',
              boxShadow: 'var(--shadow-lg)',
            }}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                  <h3 style={{ margin: 0 }}>Grievance Ticket: {selectedComplaint.ticketNumber}</h3>
                  <span className={`badge ${STATUS_CONFIG[selectedComplaint.status]?.badgeClass}`}>
                    {STATUS_CONFIG[selectedComplaint.status]?.label}
                  </span>
                  <span className={`badge ${PRIORITY_BADGES[selectedComplaint.priority]?.badgeClass}`}>
                    {PRIORITY_BADGES[selectedComplaint.priority]?.label}
                  </span>
                </div>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Category: <strong>{CATEGORY_LABELS[selectedComplaint.category]?.label}</strong> • Locality: <strong>{selectedComplaint.localityName}</strong>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={closeDetails}
                aria-label="Close modal"
              >
                ✕ Close
              </button>
            </div>

            {/* Action Feedback Alerts */}
            {actionError && (
              <div className="alert alert-danger" style={{ marginBottom: '1.25rem' }}>
                <span>⚠️</span>
                <div>{actionError}</div>
              </div>
            )}
            {actionSuccess && (
              <div className="alert alert-success" style={{ marginBottom: '1.25rem' }}>
                <span>✅</span>
                <div>{actionSuccess}</div>
              </div>
            )}

            {/* Citizen Report Details */}
            <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '1rem', borderRadius: 'var(--radius-sm)', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '0.5rem' }}>
                Citizen Description & Location
              </div>
              <p style={{ margin: 0, fontSize: '0.95rem', lineHeight: 1.5, color: 'var(--text-primary)' }}>
                {selectedComplaint.description}
              </p>
              <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--text-muted)', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>Citizen: <strong>{selectedComplaint.citizenName || 'Citizen'}</strong> ({selectedComplaint.citizenMobile || '—'})</div>
                <div>Submitted: {formatDateTime(selectedComplaint.createdAt)}</div>
                <div>SLA Deadline: {formatDateTime(selectedComplaint.slaDeadlineTimestamp)}</div>
              </div>
            </div>

            {/* Existing Resolution / Rejection Notes if set */}
            {(selectedComplaint.resolutionNotes || selectedComplaint.resolutionTimestamp) && (
              <div style={{ padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid var(--brand-primary-light)', marginBottom: '1.5rem' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--brand-primary)', fontWeight: 600 }}>
                  Recorded Resolution Notes
                </div>
                <div style={{ fontSize: '0.9rem', marginTop: '0.25rem' }}>
                  {selectedComplaint.resolutionNotes}
                </div>
                {selectedComplaint.resolutionTimestamp && (
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                    Resolution Time: {formatDateTime(selectedComplaint.resolutionTimestamp)}
                  </div>
                )}
              </div>
            )}

            {/* SECTION: Supervisor Assignment */}
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '1.25rem', marginBottom: '1.5rem' }}>
              <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '1rem' }}>👮 Supervisor Assignment</h4>
              {isTerminal ? (
                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                  This complaint is in terminal status <strong>{selectedComplaint.status}</strong> and cannot be reassigned.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Supervisor User UUID (e.g. 11111111-1111-1111-1111-111111111111)"
                      value={supervisorInput}
                      onChange={(e) => setSupervisorInput(e.target.value)}
                      disabled={isUpdating}
                      style={{ flex: 1, fontSize: '0.85rem' }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleAssignSupervisor}
                      disabled={isUpdating || !supervisorInput.trim()}
                    >
                      {isUpdating ? 'Assigning...' : 'Assign'}
                    </button>
                  </div>

                  {/* Quick Select Buttons for demo ease */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.78rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Quick Select:</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem' }}
                      onClick={() => setDemoSupervisor('11111111-1111-1111-1111-111111111111')}
                    >
                      👮 Vikram Gowda (Ward 12 Field Supervisor)
                    </button>
                    {user?.id && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem' }}
                        onClick={() => setDemoSupervisor(user.id)}
                      >
                        👤 Assign Myself ({user.fullName})
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* SECTION: Lifecycle Status Update */}
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '1.25rem' }}>
              <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '1rem' }}>🔄 Status Lifecycle Management</h4>
              {isTerminal ? (
                <div className="alert alert-danger" style={{ margin: 0 }}>
                  <span>🔒</span>
                  <div>
                    This complaint is in terminal status <strong>{selectedComplaint.status}</strong>. In accordance with
                    municipal audit rules, resolved and rejected tickets are immutable and cannot be altered or reopened.
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: '200px' }}>
                      <label htmlFor="next-status-select" style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>
                        Advance to Status:
                      </label>
                      <select
                        id="next-status-select"
                        className="form-control"
                        value={targetStatus}
                        onChange={(e) => setTargetStatus(e.target.value as ComplaintStatus)}
                        disabled={isUpdating}
                      >
                        <option value="">-- Choose Next Status --</option>
                        {allowedTransitions.map((st) => (
                          <option key={st} value={st}>
                            {STATUS_CONFIG[st]?.icon} {STATUS_CONFIG[st]?.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', flex: 1 }}>
                      Current: <strong>{selectedComplaint.status}</strong> &bull; Allowed: {allowedTransitions.join(', ') || 'None'}
                    </div>
                  </div>

                  {/* Resolution Notes field */}
                  <div>
                    <label htmlFor="status-notes-input" style={{ fontSize: '0.8rem', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>
                      Resolution Notes / Rejection Reason{' '}
                      {(targetStatus === 'RESOLVED' || targetStatus === 'REJECTED') && (
                        <span style={{ color: 'var(--status-danger-text)' }}>*(Required &ge; 5 chars)</span>
                      )}
                    </label>
                    <textarea
                      id="status-notes-input"
                      className="form-control"
                      rows={2}
                      placeholder={
                        targetStatus === 'RESOLVED'
                          ? 'Describe the clean-up action taken, crew dispatched, or bin replacement details...'
                          : targetStatus === 'REJECTED'
                          ? 'State clear reason for rejection (e.g. active municipal construction permit, private property)...'
                          : 'Optional status transition notes...'
                      }
                      value={resolutionNotes}
                      onChange={(e) => setResolutionNotes(e.target.value)}
                      disabled={isUpdating}
                    />
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={closeDetails}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleUpdateStatus}
                      disabled={
                        isUpdating ||
                        !targetStatus ||
                        ((targetStatus === 'RESOLVED' || targetStatus === 'REJECTED') &&
                          resolutionNotes.trim().length < 5)
                      }
                    >
                      {isUpdating ? 'Updating Status...' : 'Apply Lifecycle Transition'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
