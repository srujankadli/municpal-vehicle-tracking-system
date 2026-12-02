import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  DriverProfileDetail,
  Locality,
} from '../../types/api.types';
import { formatDate, formatDateTime } from '../../utils/formatters';

interface AdminDriverDetailProps {
  driverUserId: string;
  onBack: () => void;
}

export const AdminDriverDetail: React.FC<AdminDriverDetailProps> = ({ driverUserId, onBack }) => {
  const { activeRole } = useAuth();

  const isAuthorized = [
    'MUNICIPAL_ADMIN',
    'FIELD_SUPERVISOR',
    'SUPERVISOR',
    'SUPER_ADMIN',
    'OFFICER',
  ].includes(activeRole || '');

  const [detail, setDetail] = useState<DriverProfileDetail | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'stops' | 'schedules' | 'shifts' | 'complaints' | 'accounts' | 'gaps'
  >('stops');

  // Reassignment Modal State
  const [isAssignModalOpen, setIsAssignModalOpen] = useState<boolean>(false);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [assignVehicleId, setAssignVehicleId] = useState<string>('');
  const [assignLocalityId, setAssignLocalityId] = useState<string>('');
  const [assignShiftDate, setAssignShiftDate] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [assignShiftStatus, setAssignShiftStatus] = useState<
    'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED'
  >('PLANNED');
  const [isSubmittingAssign, setIsSubmittingAssign] = useState<boolean>(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignSuccess, setAssignSuccess] = useState<string | null>(null);

  const fetchDriverDetail = useCallback(async () => {
    if (!driverUserId) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDriverDetail(driverUserId);
      setDetail(res.data);
    } catch (err: any) {
      setError(err?.message || 'Failed to load driver profile details.');
    } finally {
      setIsLoading(false);
    }
  }, [driverUserId]);

  useEffect(() => {
    fetchDriverDetail();
  }, [fetchDriverDetail]);

  // Load vehicles and localities for reassignment modal
  const openAssignModal = async () => {
    setIsAssignModalOpen(true);
    setAssignError(null);
    try {
      const [locRes, fleetRes] = await Promise.all([
        apiClient.getLocalities(),
        apiClient.getAuthorityFleetTracking(),
      ]);
      setLocalities(locRes.data || []);
      setVehicles(fleetRes.data || []);
      if (detail?.currentShift) {
        setAssignVehicleId(detail.currentShift.vehicleId);
        setAssignLocalityId(detail.currentShift.localityId);
      } else if (locRes.data?.length) {
        setAssignLocalityId(locRes.data[0].id);
      }
    } catch (err: any) {
      setAssignError(err?.message || 'Failed to load fleet reference data.');
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignVehicleId || !assignLocalityId || !assignShiftDate) {
      setAssignError('Vehicle, locality, and shift date are required.');
      return;
    }

    setIsSubmittingAssign(true);
    setAssignError(null);
    try {
      await apiClient.assignDriverShift(driverUserId, {
        driverUserId,
        vehicleId: assignVehicleId,
        localityId: assignLocalityId,
        shiftDate: assignShiftDate,
        shiftStatus: assignShiftStatus,
      });
      setAssignSuccess('Shift assignment successfully updated.');
      setIsAssignModalOpen(false);
      await fetchDriverDetail();
      setTimeout(() => setAssignSuccess(null), 4000);
    } catch (err: any) {
      setAssignError(err?.message || 'Failed to assign shift.');
    } finally {
      setIsSubmittingAssign(false);
    }
  };

  if (!isAuthorized) {
    return (
      <div className="card" style={{ borderLeft: '4px solid var(--status-danger-border)', margin: '2rem auto', maxWidth: '800px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
          <span style={{ fontSize: '2rem' }}>⛔</span>
          <div>
            <h3 style={{ color: 'var(--status-danger-text)', margin: 0 }}>Access Forbidden (HTTP 403)</h3>
            <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
              Only authorized municipal administrators and field supervisors are permitted to access detailed driver profiles and operational records.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-container" style={{ padding: '1.5rem', maxWidth: '1280px', margin: '0 auto' }}>
      {/* Top Breadcrumb & Actions */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onBack}
          style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
        >
          ← Back to Driver Directory
        </button>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={fetchDriverDetail}
            disabled={isLoading}
          >
            🔄 Refresh
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={openAssignModal}
          >
            📋 Assign / Change Shift
          </button>
        </div>
      </div>

      {assignSuccess && (
        <div className="badge badge-success" style={{ display: 'block', padding: '0.75rem 1rem', marginBottom: '1rem', fontSize: '0.9rem' }}>
          ✅ {assignSuccess}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="card"
          style={{
            borderColor: 'var(--status-danger-border)',
            background: 'var(--status-danger-bg)',
            padding: '1.25rem',
            marginBottom: '1.5rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '1rem',
          }}
        >
          <div>
            <h4 style={{ margin: 0, color: 'var(--status-danger-text)', fontSize: '1rem', fontWeight: 600 }}>
              ⚠️ Unable to Load Driver Profile
            </h4>
            <p style={{ margin: '0.35rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              {error}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={fetchDriverDetail}
            disabled={isLoading}
          >
            🔄 Retry Loading
          </button>
        </div>
      )}

      {isLoading && !detail && (
        <div className="card" style={{ padding: '3rem', textAlign: 'center' }}>
          <div className="spinner" style={{ margin: '0 auto 1rem auto' }} />
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>Loading driver profile and operational history...</p>
        </div>
      )}

      {detail && (
        <>
          {/* Driver Profile Header Card */}
          <div className="card" style={{ marginBottom: '1.5rem', padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'center' }}>
                <div
                  style={{
                    width: '64px',
                    height: '64px',
                    borderRadius: '50%',
                    backgroundColor: 'var(--brand-primary)',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '1.75rem',
                    fontWeight: 700,
                  }}
                >
                  {detail.profile.fullName.charAt(0).toUpperCase()}
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 600 }}>{detail.profile.fullName}</h2>
                  <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.35rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    <span><strong>Staff ID:</strong> {detail.profile.driverUserId.slice(0, 8)}</span>
                    <span>•</span>
                    <span><strong>Municipality:</strong> {detail.profile.municipalityName}</span>
                    <span>•</span>
                    <span><strong>Role:</strong> {detail.profile.roleName}</span>
                  </div>
                </div>
              </div>

              {/* Status Badges */}
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className={`badge ${detail.profile.isActive ? 'badge-paid' : 'badge-overdue'}`}>
                  {detail.profile.isActive ? 'Active Staff' : 'Inactive'}
                </span>
                <span className={`badge ${detail.currentShift?.shiftStatus === 'ACTIVE' ? 'badge-paid' : detail.currentShift?.shiftStatus === 'PLANNED' ? 'badge-partial' : 'badge-secondary'}`}>
                  Shift: {detail.currentShift?.shiftStatus || 'OFF DUTY'}
                </span>
                <span className={`badge ${detail.profile.hasVerifiedAccount ? 'badge-paid' : 'badge-secondary'}`}>
                  {detail.profile.hasVerifiedAccount ? '✅ Payout Account Verified' : '⚠️ No Verified Account'}
                </span>
              </div>
            </div>

            {/* Contact & Privacy Notice */}
            <div
              style={{
                marginTop: '1.25rem',
                paddingTop: '1rem',
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '1rem',
                fontSize: '0.875rem',
              }}
            >
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Mobile (Masked): </span>
                <strong style={{ fontFamily: 'monospace' }}>
                  {detail.unmaskedMobile || detail.profile.mobileMasked}
                </strong>
                {detail.profile.emailMasked && (
                  <>
                    <span style={{ margin: '0 0.5rem', color: 'var(--text-secondary)' }}>•</span>
                    <span style={{ color: 'var(--text-secondary)' }}>Email: </span>
                    <span>{detail.profile.emailMasked}</span>
                  </>
                )}
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.775rem' }}>
                🔒 Personal identifiers masked per Municipal Staff Data Protection Standards
              </div>
            </div>
          </div>

          {/* Operational Shift & Performance Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.5rem', marginBottom: '1.5rem' }}>
            {/* Current Operational Assignment Card */}
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>🚛 Current Operational Assignment</h3>
                <span className="badge badge-secondary" style={{ fontSize: '0.75rem' }}>
                  {detail.currentShift ? 'Assignment Found' : 'No Active Shift'}
                </span>
              </div>

              {detail.currentShift ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.875rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>Assigned Vehicle</span>
                    <strong>{detail.currentShift.vehicleRegistration} ({detail.currentShift.vehicleLabel})</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>Live GPS Telemetry</span>
                    <span>
                      {detail.currentShift.telemetryFreshness === 'CURRENT' ? (
                        <span className="badge badge-paid" style={{ fontSize: '0.75rem' }}>
                          🟢 Active Signal ({detail.currentShift.telemetryTimestamp ? formatDateTime(detail.currentShift.telemetryTimestamp).slice(11, 19) : 'Verified'})
                        </span>
                      ) : (
                        <span className="badge badge-secondary" style={{ fontSize: '0.75rem' }}>
                          ⚪ Telemetry Offline / Stale
                        </span>
                      )}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>Operating Locality</span>
                    <strong>{detail.currentShift.localityName} {detail.currentShift.wardNumber ? `(${detail.currentShift.wardNumber})` : ''}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>Shift Date & Status</span>
                    <span>
                      {formatDate(detail.currentShift.shiftDate)} •{' '}
                      <strong style={{ color: detail.currentShift.shiftStatus === 'ACTIVE' ? 'var(--status-success-text)' : 'var(--text-primary)' }}>
                        {detail.currentShift.shiftStatus}
                      </strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-secondary)' }}>Reporting Window</span>
                    <span>
                      {detail.currentShift.startTime ? formatDateTime(detail.currentShift.startTime).slice(11, 16) : 'Not started'}{' '}
                      →{' '}
                      {detail.currentShift.endTime ? formatDateTime(detail.currentShift.endTime).slice(11, 16) : 'Ongoing'}
                    </span>
                  </div>
                </div>
              ) : (
                <div style={{ padding: '1.5rem 1rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  <p style={{ margin: '0 0 0.5rem 0' }}>No vehicle shift currently assigned to this driver today.</p>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={openAssignModal}
                  >
                    + Assign Shift Now
                  </button>
                </div>
              )}
            </div>

            {/* Collection Performance & Stop Outcomes Card */}
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 600 }}>📊 Collection Stop Performance</h3>
                <span className="badge badge-paid" style={{ fontSize: '0.8rem' }}>
                  {detail.collectionSummary.completionRatePercentage !== null
                    ? `${detail.collectionSummary.completionRatePercentage}% Completion`
                    : 'No Recorded Stops'}
                </span>
              </div>

              <div style={{ fontSize: '0.775rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
                ℹ️ Factual count based on driver-submitted stop outcomes. Self-reported submissions are distinguished from automated GPS telemetry.
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', textAlign: 'center' }}>
                <div style={{ padding: '0.6rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px' }}>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{detail.collectionSummary.assignedStopsCount}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>Assigned Stops</div>
                </div>
                <div style={{ padding: '0.6rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px' }}>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--status-success-text)' }}>{detail.collectionSummary.collectedCount}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>Collected ✅</div>
                </div>
                <div style={{ padding: '0.6rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '6px' }}>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--status-danger-text)' }}>{detail.collectionSummary.exceptionsCount}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>Exceptions ⚠️</div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.75rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                <span>Inaccessible: <strong>{detail.collectionSummary.inaccessibleCount}</strong></span>
                <span>Skipped: <strong>{detail.collectionSummary.skippedCount}</strong></span>
                <span>Not Collected: <strong>{detail.collectionSummary.notCollectedCount}</strong></span>
                <span>Lifetime Logs: <strong>{detail.collectionSummary.recordedStopsCount}</strong></span>
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div style={{ borderBottom: '1px solid var(--border-subtle)', marginBottom: '1.25rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`nav-link ${activeTab === 'stops' ? 'active' : ''}`}
              onClick={() => setActiveTab('stops')}
              style={{ padding: '0.6rem 1rem', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 600 }}
            >
              📋 Stop Logs & Exceptions ({detail.recentStopLogs.length})
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'schedules' ? 'active' : ''}`}
              onClick={() => setActiveTab('schedules')}
              style={{ padding: '0.6rem 1rem', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 600 }}
            >
              📅 Recurring Schedules ({detail.recurringSchedules.length})
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'shifts' ? 'active' : ''}`}
              onClick={() => setActiveTab('shifts')}
              style={{ padding: '0.6rem 1rem', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 600 }}
            >
              🚛 Shift History ({detail.recentShifts.length})
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'complaints' ? 'active' : ''}`}
              onClick={() => setActiveTab('complaints')}
              style={{ padding: '0.6rem 1rem', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 600 }}
            >
              📢 Route Grievances ({detail.routeGrievances.length})
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'accounts' ? 'active' : ''}`}
              onClick={() => setActiveTab('accounts')}
              style={{ padding: '0.6rem 1rem', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 600 }}
            >
              💳 Payout Accounts ({detail.receivingAccounts.length})
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'gaps' ? 'active' : ''}`}
              onClick={() => setActiveTab('gaps')}
              style={{ padding: '0.6rem 1rem', border: 'none', background: 'none', cursor: 'pointer', fontWeight: 600 }}
            >
              ℹ️ Compliance & Gaps
            </button>
          </div>

          {/* Tab 1: Stop Logs & Exceptions */}
          {activeTab === 'stops' && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Recent Collection Stops Logged by Driver</h4>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Showing last 20 recorded stop logs</span>
              </div>

              {detail.recentStopLogs.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No collection stop logs recorded by this driver yet.
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table" style={{ width: '100%', fontSize: '0.875rem' }}>
                    <thead>
                      <tr>
                        <th>Date & Time</th>
                        <th>Property Identifier</th>
                        <th>Locality</th>
                        <th>Waste Stream</th>
                        <th>Driver Outcome</th>
                        <th>Exception Reason / Notes</th>
                        <th>Supervisor Review</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.recentStopLogs.map((log) => (
                        <tr key={log.id}>
                          <td>
                            <div>{formatDate(log.serviceDate)}</div>
                            <small style={{ color: 'var(--text-secondary)' }}>{formatDateTime(log.recordedAt).slice(11, 16)}</small>
                          </td>
                          <td>
                            <strong>{log.propertyIdentifier}</strong>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{log.addressLine}</div>
                          </td>
                          <td>{log.localityName}</td>
                          <td>
                            <span className="badge badge-secondary">{log.wasteCategory}</span>
                          </td>
                          <td>
                            <span className={`badge ${log.collectionOutcome === 'COLLECTED' ? 'badge-paid' : 'badge-danger'}`}>
                              {log.collectionOutcome}
                            </span>
                          </td>
                          <td>
                            {log.exceptionReason ? (
                              <div>
                                <span style={{ color: 'var(--status-danger-text)', fontWeight: 600 }}>{log.exceptionReason}</span>
                                {log.notes && <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>"{log.notes}"</div>}
                              </div>
                            ) : (
                              <span style={{ color: 'var(--text-secondary)' }}>{log.notes || '—'}</span>
                            )}
                          </td>
                          <td>
                            {log.supervisorReviewedAt ? (
                              <div>
                                <span className="badge badge-paid" style={{ fontSize: '0.7rem' }}>Reviewed</span>
                                {log.supervisorNotes && (
                                  <div style={{ fontSize: '0.75rem', marginTop: '0.2rem', color: 'var(--text-secondary)' }}>
                                    "{log.supervisorNotes}"
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Pending review</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Recurring Schedules */}
          {activeTab === 'schedules' && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Weekly Route & Collection Timetable</h4>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Active master schedule bindings</span>
              </div>

              {detail.recurringSchedules.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No recurring collection schedules assigned to this driver.
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table" style={{ width: '100%', fontSize: '0.875rem' }}>
                    <thead>
                      <tr>
                        <th>Day of Week</th>
                        <th>Route Name</th>
                        <th>Locality</th>
                        <th>Waste Stream</th>
                        <th>Collection Window</th>
                        <th>Assigned Vehicle</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.recurringSchedules.map((sc) => (
                        <tr key={sc.scheduleId}>
                          <td><strong>{sc.dayOfWeek}</strong></td>
                          <td>{sc.routeName || 'Standard Route'}</td>
                          <td>{sc.localityName}</td>
                          <td><span className="badge badge-secondary">{sc.wasteCategory}</span></td>
                          <td>{sc.startTime.slice(0, 5)} - {sc.endTime.slice(0, 5)}</td>
                          <td>{sc.vehicleRegistration || 'Unassigned'}</td>
                          <td>
                            <span className={`badge ${sc.isActive ? 'badge-paid' : 'badge-overdue'}`}>
                              {sc.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Shift History */}
          {activeTab === 'shifts' && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Operational Shift Records</h4>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Last 10 shifts</span>
              </div>

              {detail.recentShifts.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No shift history found for this driver.
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table" style={{ width: '100%', fontSize: '0.875rem' }}>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Vehicle</th>
                        <th>Locality / Ward</th>
                        <th>Start Time</th>
                        <th>End Time</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.recentShifts.map((sh) => (
                        <tr key={sh.shiftId}>
                          <td><strong>{formatDate(sh.shiftDate)}</strong></td>
                          <td>{sh.vehicleRegistration} ({sh.vehicleLabel})</td>
                          <td>{sh.localityName} {sh.wardNumber ? `(${sh.wardNumber})` : ''}</td>
                          <td>{sh.startTime ? formatDateTime(sh.startTime).slice(11, 16) : '—'}</td>
                          <td>{sh.endTime ? formatDateTime(sh.endTime).slice(11, 16) : '—'}</td>
                          <td>
                            <span className={`badge ${sh.shiftStatus === 'ACTIVE' ? 'badge-paid' : sh.shiftStatus === 'COMPLETED' ? 'badge-secondary' : 'badge-partial'}`}>
                              {sh.shiftStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 4: Route Grievances */}
          {activeTab === 'complaints' && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Citizen Grievances in Driver's Localities</h4>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Open complaints in operating service zones</span>
              </div>

              {detail.routeGrievances.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  ✅ No open grievances in driver's assigned localities.
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table" style={{ width: '100%', fontSize: '0.875rem' }}>
                    <thead>
                      <tr>
                        <th>Ticket Number</th>
                        <th>Category</th>
                        <th>Locality</th>
                        <th>Priority</th>
                        <th>Status</th>
                        <th>Reported Date</th>
                        <th>SLA Deadline</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.routeGrievances.map((c) => (
                        <tr key={c.complaintId}>
                          <td><strong>{c.ticketNumber}</strong></td>
                          <td>{c.category.replace('_', ' ')}</td>
                          <td>{c.localityName}</td>
                          <td>
                            <span className={`badge ${c.priority === 'URGENT' ? 'badge-danger' : c.priority === 'HIGH' ? 'badge-partial' : 'badge-secondary'}`}>
                              {c.priority}
                            </span>
                          </td>
                          <td><span className="badge badge-secondary">{c.status}</span></td>
                          <td>{formatDate(c.createdAt)}</td>
                          <td>{formatDate(c.slaDeadline)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 5: Receiving Accounts */}
          {activeTab === 'accounts' && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Direct Driver Receiving Accounts</h4>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Doorstep payment receiving accounts</span>
              </div>

              {detail.receivingAccounts.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No receiving accounts submitted by this driver.
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table" style={{ width: '100%', fontSize: '0.875rem' }}>
                    <thead>
                      <tr>
                        <th>Account Type</th>
                        <th>Masked Identifier</th>
                        <th>Account Holder</th>
                        <th>Verification Status</th>
                        <th>Verified At</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.receivingAccounts.map((ac) => (
                        <tr key={ac.id}>
                          <td><strong>{ac.accountType}</strong></td>
                          <td style={{ fontFamily: 'monospace' }}>{ac.accountIdentifierMasked}</td>
                          <td>{ac.accountHolderName}</td>
                          <td>
                            <span className={`badge ${ac.verificationStatus === 'VERIFIED' ? 'badge-paid' : ac.verificationStatus === 'REJECTED' ? 'badge-danger' : 'badge-partial'}`}>
                              {ac.verificationStatus}
                            </span>
                          </td>
                          <td>{ac.verifiedAt ? formatDate(ac.verifiedAt) : 'Pending'}</td>
                          <td>
                            <span className={`badge ${ac.isActive ? 'badge-paid' : 'badge-overdue'}`}>
                              {ac.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab 6: Compliance & Gaps */}
          {activeTab === 'gaps' && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '1rem', fontWeight: 600 }}>
                📋 Data Model Governance & Field Exclusions Notice
              </h4>
              <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {detail.dataGapsNotice.rationale}
              </p>
              <div style={{ marginTop: '1rem' }}>
                <strong style={{ fontSize: '0.875rem' }}>Explicitly Unpopulated Optional Fields:</strong>
                <ul style={{ marginTop: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  {detail.dataGapsNotice.missingFields.map((f) => (
                    <li key={f} style={{ marginBottom: '0.35rem' }}>
                      <code>{f}</code> — Excluded to prevent synthetic credential fabrication and maintain regulatory compliance with Transport Authority schemas.
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </>
      )}

      {/* Quick Shift Assignment Modal */}
      {isAssignModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
        >
          <div className="card" style={{ width: '100%', maxWidth: '520px', padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 600 }}>📋 Assign Operational Shift</h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIsAssignModalOpen(false)}
              >
                ✕
              </button>
            </div>

            {assignError && (
              <div className="badge badge-danger" style={{ display: 'block', padding: '0.6rem 0.8rem', marginBottom: '1rem' }}>
                ⚠️ {assignError}
              </div>
            )}

            <form onSubmit={handleAssignSubmit}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.35rem', fontWeight: 600 }}>
                  Assigned Vehicle *
                </label>
                <select
                  className="input-select"
                  style={{ width: '100%', padding: '0.5rem' }}
                  value={assignVehicleId}
                  onChange={(e) => setAssignVehicleId(e.target.value)}
                  required
                >
                  <option value="">Select an active vehicle...</option>
                  {vehicles.map((v) => (
                    <option key={v.vehicle_id} value={v.vehicle_id}>
                      {v.registration_number} — {v.vehicle_label} ({v.operational_status})
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.35rem', fontWeight: 600 }}>
                  Operating Locality *
                </label>
                <select
                  className="input-select"
                  style={{ width: '100%', padding: '0.5rem' }}
                  value={assignLocalityId}
                  onChange={(e) => setAssignLocalityId(e.target.value)}
                  required
                >
                  <option value="">Select a locality...</option>
                  {localities.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.locality_name} {loc.ward_number ? `(${loc.ward_number})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.35rem', fontWeight: 600 }}>
                    Shift Date *
                  </label>
                  <input
                    type="date"
                    className="input-text"
                    style={{ width: '100%', padding: '0.5rem' }}
                    value={assignShiftDate}
                    onChange={(e) => setAssignShiftDate(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.35rem', fontWeight: 600 }}>
                    Shift Status *
                  </label>
                  <select
                    className="input-select"
                    style={{ width: '100%', padding: '0.5rem' }}
                    value={assignShiftStatus}
                    onChange={(e) => setAssignShiftStatus(e.target.value as any)}
                    required
                  >
                    <option value="PLANNED">PLANNED</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="CANCELLED">CANCELLED</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setIsAssignModalOpen(false)}
                  disabled={isSubmittingAssign}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isSubmittingAssign}
                >
                  {isSubmittingAssign ? 'Assigning...' : 'Save Shift Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
