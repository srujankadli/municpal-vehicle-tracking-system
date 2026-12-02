import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  Complaint,
  ComplaintCategory,
  ComplaintStatus,
  Locality,
  Property,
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

export const CitizenComplaints: React.FC = () => {
  const { user, activeTenant } = useAuth();

  // Reference data
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);

  // Submission form state
  const [selectedLocalityId, setSelectedLocalityId] = useState<string>('');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<ComplaintCategory>('MISSED_PICKUP');
  const [description, setDescription] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submissionSuccess, setSubmissionSuccess] = useState<Complaint | null>(null);

  // Complaints list & filters state
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);

  // Load reference localities and properties
  useEffect(() => {
    let isMounted = true;
    const fetchReferences = async () => {
      try {
        const [locRes, propRes] = await Promise.allSettled([
          apiClient.listLocalities(),
          apiClient.listProperties(),
        ]);

        if (isMounted) {
          if (locRes.status === 'fulfilled' && locRes.value?.data) {
            setLocalities(locRes.value.data);
            if (locRes.value.data.length > 0 && !selectedLocalityId) {
              setSelectedLocalityId(locRes.value.data[0].id);
            }
          }
          if (propRes.status === 'fulfilled' && propRes.value?.data) {
            setProperties(propRes.value.data);
          }
        }
      } catch {
        // Fallback gracefully
      }
    };

    fetchReferences();
    return () => {
      isMounted = false;
    };
  }, [activeTenant]);

  // Load complaints history
  const loadComplaints = useCallback(async () => {
    setIsLoadingList(true);
    setListError(null);
    try {
      const res = await apiClient.listCitizenComplaints({
        page: currentPage,
        limit: 10,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
      });

      if (res.data) {
        setComplaints(res.data.complaints || []);
        setTotalPages(res.data.totalPages || 1);
        setTotalCount(res.data.total || 0);
      }
    } catch (err: any) {
      setListError(err.message || 'Failed to load complaints history.');
    } finally {
      setIsLoadingList(false);
    }
  }, [currentPage, statusFilter, categoryFilter, activeTenant]);

  useEffect(() => {
    loadComplaints();
  }, [loadComplaints]);

  // Handle form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmissionSuccess(null);

    // Frontend validation
    if (!selectedLocalityId) {
      setFormError('Please select a locality within your municipality.');
      return;
    }

    const trimmedDesc = description.trim();
    if (trimmedDesc.length < 5) {
      setFormError('Please provide a descriptive explanation (minimum 5 characters).');
      return;
    }
    if (trimmedDesc.length > 2000) {
      setFormError('Complaint description exceeds maximum allowed length of 2000 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiClient.submitComplaint({
        localityId: selectedLocalityId,
        propertyId: selectedPropertyId || undefined,
        category: selectedCategory,
        description: trimmedDesc,
      });

      setSubmissionSuccess(res.data);
      setDescription('');
      setSelectedPropertyId('');
      // Reload complaints list to show the new ticket at top
      setCurrentPage(1);
      loadComplaints();
    } catch (err: any) {
      setFormError(err.message || 'Failed to submit complaint. Please verify your inputs.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
      {/* Header Banner */}
      <div className="card" style={{ background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(2, 132, 199, 0.08))' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div className="badge badge-paid" style={{ marginBottom: '0.5rem' }}>
              Citizen Grievance Redressal
            </div>
            <h2>Public Sanitation Service Requests & Complaints</h2>
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
              Jurisdiction: <strong>{activeTenant?.tenantName}</strong> • Registered Citizen: <strong>{user?.fullName}</strong> ({user?.mobileNumber})
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Provisional SLA Standard</div>
            <div style={{ fontWeight: 600, color: 'var(--brand-primary)', fontSize: '0.95rem' }}>
              ⚡ 24h (Urgent/High) • ⏳ 48h (Medium/Low)
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
              *Subject to formal municipal council ratification
            </div>
          </div>
        </div>
      </div>

      {/* Submission Success Alert Banner */}
      {submissionSuccess && (
        <div className="card" style={{ borderLeft: '5px solid var(--brand-primary)', background: 'var(--brand-primary-light)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <span style={{ fontSize: '2rem' }}>🎉</span>
              <div>
                <h3 style={{ margin: 0, color: 'var(--brand-primary)', fontSize: '1.2rem' }}>
                  Complaint Successfully Registered!
                </h3>
                <p style={{ margin: '0.35rem 0', color: 'var(--text-primary)' }}>
                  Your official grievance ticket is: <strong className="mono" style={{ fontSize: '1.1rem', letterSpacing: '0.5px' }}>{submissionSuccess.ticketNumber}</strong>
                </p>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Category: <strong>{CATEGORY_LABELS[submissionSuccess.category]?.label}</strong> • Provisional SLA Deadline:{' '}
                  <strong>{formatDateTime(submissionSuccess.slaDeadlineTimestamp)}</strong>
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSubmissionSuccess(null)}
              aria-label="Dismiss banner"
            >
              ✕ Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Grid: Form on Left, History on Right */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 420px) 1fr', gap: '2rem', alignItems: 'start' }}>
        
        {/* SECTION 1: Submission Form */}
        <div className="card" style={{ position: 'sticky', top: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.25rem' }}>
            <span style={{ fontSize: '1.4rem' }}>📝</span>
            <h3 style={{ margin: 0 }}>Register New Grievance</h3>
          </div>

          {formError && (
            <div className="alert alert-danger" style={{ marginBottom: '1.25rem' }}>
              <span>⚠️</span>
              <div>{formError}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
            {/* Category Select */}
            <div className="form-group">
              <label htmlFor="complaint-category" style={{ fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Grievance Category <span style={{ color: 'var(--status-danger-text)' }}>*</span>
              </label>
              <select
                id="complaint-category"
                className="form-control"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value as ComplaintCategory)}
                disabled={isSubmitting}
                required
              >
                {(Object.keys(CATEGORY_LABELS) as ComplaintCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat].icon} {CATEGORY_LABELS[cat].label}
                  </option>
                ))}
              </select>
            </div>

            {/* Locality Select */}
            <div className="form-group">
              <label htmlFor="complaint-locality" style={{ fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Affected Locality / Ward <span style={{ color: 'var(--status-danger-text)' }}>*</span>
              </label>
              <select
                id="complaint-locality"
                className="form-control"
                value={selectedLocalityId}
                onChange={(e) => setSelectedLocalityId(e.target.value)}
                disabled={isSubmitting}
                required
              >
                {localities.length === 0 && <option value="">Loading localities...</option>}
                {localities.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    📍 {loc.locality_name} {loc.ward_number ? `(${loc.ward_number})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Optional Property Linkage */}
            <div className="form-group">
              <label htmlFor="complaint-property" style={{ fontWeight: 600, display: 'block', marginBottom: '0.35rem' }}>
                Link to Registered Property <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>(Optional)</span>
              </label>
              <select
                id="complaint-property"
                className="form-control"
                value={selectedPropertyId}
                onChange={(e) => setSelectedPropertyId(e.target.value)}
                disabled={isSubmitting}
              >
                <option value="">None (Communal / Public Area)</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    🏠 {p.property_identifier || p.custom_identifier || p.id.slice(0, 8)} — {p.address_line}
                  </option>
                ))}
              </select>
            </div>

            {/* Description Textarea */}
            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                <label htmlFor="complaint-desc" style={{ fontWeight: 600 }}>
                  Description & Landmark Details <span style={{ color: 'var(--status-danger-text)' }}>*</span>
                </label>
                <span style={{ fontSize: '0.78rem', color: description.length > 2000 ? 'var(--status-danger-text)' : 'var(--text-muted)' }}>
                  {description.length} / 2000
                </span>
              </div>
              <textarea
                id="complaint-desc"
                className="form-control"
                rows={4}
                placeholder="Describe the issue, exact street corner, nearest landmark, or bin identifier..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={isSubmitting}
                required
                style={{ resize: 'vertical' }}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting || description.trim().length < 5}
              style={{ width: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem' }}
            >
              {isSubmitting ? (
                <>
                  <span className="spinner" aria-hidden="true" style={{ width: '16px', height: '16px' }}></span>
                  <span>Registering Ticket...</span>
                </>
              ) : (
                <>
                  <span>📨</span>
                  <span>Submit Service Grievance</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* SECTION 2: Grievance History List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Filter Bar */}
          <div className="card" style={{ padding: '1rem 1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.15rem' }}>My Grievance History</h3>
                <span className="badge badge-paid" style={{ fontSize: '0.78rem' }}>
                  {totalCount} Total
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                {/* Status Filter */}
                <select
                  aria-label="Filter complaints by status"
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
                  aria-label="Filter complaints by category"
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

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => loadComplaints()}
                  disabled={isLoadingList}
                  title="Refresh list"
                >
                  🔄
                </button>
              </div>
            </div>
          </div>

          {/* Error State */}
          {listError && (
            <div className="alert alert-danger">
              <span>⚠️</span>
              <div>{listError}</div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadComplaints()} style={{ marginLeft: 'auto' }}>
                Retry
              </button>
            </div>
          )}

          {/* Loading State */}
          {isLoadingList && (
            <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
              <div className="spinner" style={{ width: '32px', height: '32px', margin: '0 auto 1rem' }}></div>
              <div style={{ color: 'var(--text-muted)' }}>Retrieving your complaint records...</div>
            </div>
          )}

          {/* Empty State */}
          {!isLoadingList && complaints.length === 0 && (
            <div className="card" style={{ textAlign: 'center', padding: '3.5rem 1.5rem' }}>
              <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }}>📭</div>
              <h3 style={{ margin: 0, color: 'var(--text-primary)' }}>No Grievances Found</h3>
              <p style={{ color: 'var(--text-secondary)', maxWidth: '400px', margin: '0.5rem auto 1.5rem' }}>
                {statusFilter || categoryFilter
                  ? 'No complaints match the selected filter criteria. Try resetting the filters.'
                  : "You haven't reported any public sanitation issues yet. Submit a grievance using the form if you notice uncollected waste or overflowing bins."}
              </p>
              {(statusFilter || categoryFilter) && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setStatusFilter('');
                    setCategoryFilter('');
                    setCurrentPage(1);
                  }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          )}

          {/* Complaints List Cards */}
          {!isLoadingList && complaints.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {complaints.map((item) => {
                const statusInfo = STATUS_CONFIG[item.status] || {
                  label: item.status,
                  badgeClass: 'badge-status',
                  icon: '📌',
                };
                const categoryInfo = CATEGORY_LABELS[item.category] || {
                  label: item.category,
                  icon: '📋',
                };

                return (
                  <div key={item.id} className="card" style={{ padding: '1.25rem', transition: 'border-color var(--transition-fast)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <span style={{ fontSize: '1.25rem' }}>{categoryInfo.icon}</span>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <strong className="mono" style={{ fontSize: '1rem', color: 'var(--brand-primary)' }}>
                              {item.ticketNumber}
                            </strong>
                            <span className={`badge ${statusInfo.badgeClass}`} style={{ fontSize: '0.75rem' }}>
                              {statusInfo.icon} {statusInfo.label}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                            {categoryInfo.label} • {item.localityName || 'Locality Area'}
                            {item.propertyIdentifier ? ` • Linked Property: ${item.propertyIdentifier}` : ''}
                          </div>
                        </div>
                      </div>

                      <div style={{ textAlign: 'right', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        <div>Reported: {formatDateTime(item.createdAt)}</div>
                        <div style={{ marginTop: '0.2rem' }}>
                          SLA Due:{' '}
                          <span style={{ color: item.status === 'RESOLVED' ? 'var(--brand-primary)' : 'var(--text-secondary)', fontWeight: 500 }}>
                            {formatDateTime(item.slaDeadlineTimestamp)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Complaint Description */}
                    <div
                      style={{
                        marginTop: '0.85rem',
                        padding: '0.75rem',
                        borderRadius: 'var(--radius-sm)',
                        backgroundColor: 'var(--bg-secondary)',
                        fontSize: '0.9rem',
                        lineHeight: 1.5,
                        color: 'var(--text-primary)',
                      }}
                    >
                      {item.description}
                    </div>

                    {/* Supervisor Assignment & Resolution Notes */}
                    {(item.assignedSupervisorName || item.resolutionNotes || item.resolutionTimestamp) && (
                      <div
                        style={{
                          marginTop: '0.75rem',
                          padding: '0.75rem',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: item.status === 'RESOLVED' ? 'rgba(16, 185, 129, 0.08)' : 'rgba(2, 132, 199, 0.08)',
                          borderLeft: `3px solid ${item.status === 'RESOLVED' ? 'var(--brand-primary)' : 'var(--brand-secondary)'}`,
                          fontSize: '0.85rem',
                        }}
                      >
                        {item.assignedSupervisorName && (
                          <div style={{ marginBottom: item.resolutionNotes ? '0.35rem' : 0 }}>
                            👮 Assigned Officer: <strong>{item.assignedSupervisorName}</strong>
                          </div>
                        )}
                        {item.resolutionNotes && (
                          <div>
                            💬 {item.status === 'REJECTED' ? 'Rejection Reason' : 'Resolution Action'}:{' '}
                            <strong>{item.resolutionNotes}</strong>
                            {item.resolutionTimestamp && (
                              <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginLeft: '0.5rem' }}>
                                (Completed on {formatDateTime(item.resolutionTimestamp)})
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={currentPage <= 1 || isLoadingList}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  >
                    ← Previous Page
                  </button>
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={currentPage >= totalPages || isLoadingList}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next Page →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
