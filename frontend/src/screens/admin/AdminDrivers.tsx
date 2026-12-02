import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  DriverDirectoryItem,
  Locality,
} from '../../types/api.types';
import { AdminDriverDetail } from './AdminDriverDetail';

interface AdminDriversProps {
  initialSelectedDriverId?: string;
}

interface WorkforceSummary {
  totalDrivers: number;
  activeDrivers: number;
  driversOnShift: number;
}

export const AdminDrivers: React.FC<AdminDriversProps> = ({ initialSelectedDriverId }) => {
  const { activeRole, activeTenant } = useAuth();

  const isAuthorized = [
    'MUNICIPAL_ADMIN',
    'FIELD_SUPERVISOR',
    'SUPERVISOR',
    'SUPER_ADMIN',
    'OFFICER',
  ].includes(activeRole || '');

  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(
    initialSelectedDriverId || null
  );

  // Reference data
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);

  // Filter state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedLocalityId, setSelectedLocalityId] = useState<string>('');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [selectedShiftStatus, setSelectedShiftStatus] = useState<string>('');
  const [selectedActiveStatus, setSelectedActiveStatus] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalMatching, setTotalMatching] = useState<number>(0);

  // List & Metrics state (summary is null initially and on error, preventing false zeros)
  const [drivers, setDrivers] = useState<DriverDirectoryItem[]>([]);
  const [summary, setSummary] = useState<WorkforceSummary | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Stale request cancellation ref
  const requestIdRef = useRef<number>(0);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
    selectedLocalityId ||
    selectedVehicleId ||
    selectedShiftStatus ||
    selectedActiveStatus !== ''
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedLocalityId('');
    setSelectedVehicleId('');
    setSelectedShiftStatus('');
    setSelectedActiveStatus('');
    setCurrentPage(1);
  };

  // Sync initialSelectedDriverId if parent changes it (e.g. from Stop Reviews or Schedules)
  useEffect(() => {
    if (initialSelectedDriverId !== undefined) {
      setSelectedDriverId(initialSelectedDriverId);
    }
  }, [initialSelectedDriverId]);

  // Reset filters and selection when active tenant switches
  useEffect(() => {
    setSelectedDriverId(null);
    setSearchQuery('');
    setSelectedLocalityId('');
    setSelectedVehicleId('');
    setSelectedShiftStatus('');
    setSelectedActiveStatus('');
    setCurrentPage(1);
  }, [activeTenant?.tenantId]);

  // Load Reference Data (localities & fleet vehicles for active tenant)
  useEffect(() => {
    let isMounted = true;
    const loadRefData = async () => {
      try {
        const [locRes, fleetRes] = await Promise.all([
          apiClient.getLocalities(),
          apiClient.getAuthorityFleetTracking(),
        ]);
        if (isMounted) {
          setLocalities(locRes.data || []);
          setVehicles(fleetRes.data || []);
        }
      } catch {
        // Non-fatal reference load failure
      }
    };
    if (isAuthorized) {
      loadRefData();
    }
    return () => {
      isMounted = false;
    };
  }, [isAuthorized, activeTenant?.tenantId]);

  // Fetch Drivers with race-condition guard
  const fetchDrivers = useCallback(async () => {
    if (!isAuthorized) return;
    const currentRequestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);

    try {
      const res = await apiClient.listDrivers({
        search: searchQuery.trim() || undefined,
        localityId: selectedLocalityId || undefined,
        vehicleId: selectedVehicleId || undefined,
        shiftStatus: selectedShiftStatus || undefined,
        isActive: selectedActiveStatus !== '' ? selectedActiveStatus === 'true' : undefined,
        page: currentPage,
        limit: 15,
      });

      // Ignore out-of-order stale responses
      if (currentRequestId !== requestIdRef.current) return;

      setDrivers(res.data.drivers || []);
      setSummary(res.data.summary || null);
      setTotalPages(res.data.pagination?.totalPages || 1);
      setTotalMatching(res.data.pagination?.totalCount || 0);
      setError(null);
    } catch (err: any) {
      if (currentRequestId !== requestIdRef.current) return;
      // Do not display zeros as if they were verified counts when the request fails
      setSummary(null);
      setError(err?.message || 'Failed to load driver directory from municipal server.');
    } finally {
      if (currentRequestId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [
    isAuthorized,
    activeTenant?.tenantId,
    searchQuery,
    selectedLocalityId,
    selectedVehicleId,
    selectedShiftStatus,
    selectedActiveStatus,
    currentPage,
  ]);

  useEffect(() => {
    fetchDrivers();
  }, [fetchDrivers]);

  // If a driver is selected, render Driver Detail View
  if (selectedDriverId) {
    return (
      <AdminDriverDetail
        driverUserId={selectedDriverId}
        onBack={() => setSelectedDriverId(null)}
      />
    );
  }

  if (!isAuthorized) {
    return (
      <div className="card" style={{ borderLeft: '4px solid var(--status-danger-border)', margin: '2rem auto', maxWidth: '800px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
          <span style={{ fontSize: '2rem' }}>⛔</span>
          <div>
            <h3 style={{ color: 'var(--status-danger-text)', margin: 0 }}>Access Forbidden (HTTP 403)</h3>
            <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
              Only authorized municipal administrators and field supervisors can access the Driver Workforce Directory.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const tenantName = activeTenant?.tenantName || 'Municipal Authority';

  return (
    <div className="admin-container" style={{ padding: '1.5rem', maxWidth: '1280px', margin: '0 auto' }}>
      {/* Title & Compact Header with Tenant Context */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700 }}>👷 Driver Workforce Management</h1>
            <span className="badge badge-secondary" style={{ fontSize: '0.78rem' }}>
              🏛️ {tenantName} ({activeRole || 'Staff'})
            </span>
          </div>
          <p style={{ margin: '0.25rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            Operational directory, current shifts, route assignments, and verified collection stop performance
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={fetchDrivers}
            disabled={isLoading}
            aria-label="Refresh driver directory"
          >
            {isLoading ? '⏳ Refreshing...' : '🔄 Refresh Directory'}
          </button>
        </div>
      </div>

      {/* Actionable Error Banner with Retry */}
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
              ⚠️ Unable to Load Driver Directory
            </h4>
            <p style={{ margin: '0.35rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              {error}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={fetchDrivers}
            disabled={isLoading}
          >
            🔄 Retry Request
          </button>
        </div>
      )}

      {/* Summary KPI Cards — Never displays zeros as verified counts during failed requests */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
        <div className="card" style={{ padding: '1.25rem', textAlign: 'center' }}>
          <div style={{ fontSize: '1.8rem', fontWeight: 700 }}>
            {error ? '—' : isLoading && !summary ? '...' : summary?.totalDrivers ?? '—'}
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Total Municipal Drivers
          </div>
        </div>
        <div className="card" style={{ padding: '1.25rem', textAlign: 'center' }}>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: error ? 'var(--text-muted)' : 'var(--status-success-text)' }}>
            {error ? '—' : isLoading && !summary ? '...' : summary?.activeDrivers ?? '—'}
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Active Staff Members
          </div>
        </div>
        <div className="card" style={{ padding: '1.25rem', textAlign: 'center' }}>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: error ? 'var(--text-muted)' : 'var(--brand-primary)' }}>
            {error ? '—' : isLoading && !summary ? '...' : summary?.driversOnShift ?? '—'}
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Drivers Currently on Shift 🚛
          </div>
        </div>
        <div className="card" style={{ padding: '1.25rem', textAlign: 'center' }}>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            {error ? '—' : isLoading && !summary ? '...' : totalMatching}
          </div>
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Matching Active Filters
          </div>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="card" style={{ padding: '1.25rem', marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Filter & Search Drivers
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleResetFilters}
              style={{ fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}
            >
              ✕ Reset All Filters
            </button>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
          {/* Search */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.25rem' }}>
              Search Name / Mobile
            </label>
            <input
              type="text"
              className="input-text"
              placeholder="Search driver name..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              style={{ width: '100%', padding: '0.45rem', fontSize: '0.85rem' }}
            />
          </div>

          {/* Locality Filter */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.25rem' }}>
              Operating Locality
            </label>
            <select
              className="input-select"
              value={selectedLocalityId}
              onChange={(e) => {
                setSelectedLocalityId(e.target.value);
                setCurrentPage(1);
              }}
              style={{ width: '100%', padding: '0.45rem', fontSize: '0.85rem' }}
            >
              <option value="">All Localities</option>
              {localities.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.locality_name}
                </option>
              ))}
            </select>
          </div>

          {/* Vehicle Filter */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.25rem' }}>
              Assigned Vehicle
            </label>
            <select
              className="input-select"
              value={selectedVehicleId}
              onChange={(e) => {
                setSelectedVehicleId(e.target.value);
                setCurrentPage(1);
              }}
              style={{ width: '100%', padding: '0.45rem', fontSize: '0.85rem' }}
            >
              <option value="">All Vehicles</option>
              {vehicles.map((v, idx) => (
                <option key={v.shift_id || `${v.vehicle_id}-${idx}`} value={v.vehicle_id}>
                  {v.registration_number} — {v.vehicle_label}
                </option>
              ))}
            </select>
          </div>

          {/* Shift Status Filter */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.25rem' }}>
              Shift Status
            </label>
            <select
              className="input-select"
              value={selectedShiftStatus}
              onChange={(e) => {
                setSelectedShiftStatus(e.target.value);
                setCurrentPage(1);
              }}
              style={{ width: '100%', padding: '0.45rem', fontSize: '0.85rem' }}
            >
              <option value="">All Shift Statuses</option>
              <option value="ACTIVE">ACTIVE (On Duty)</option>
              <option value="PLANNED">PLANNED (Upcoming)</option>
              <option value="COMPLETED">COMPLETED</option>
            </select>
          </div>

          {/* Active Status Filter */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, marginBottom: '0.25rem' }}>
              Staff Status
            </label>
            <select
              className="input-select"
              value={selectedActiveStatus}
              onChange={(e) => {
                setSelectedActiveStatus(e.target.value);
                setCurrentPage(1);
              }}
              style={{ width: '100%', padding: '0.45rem', fontSize: '0.85rem' }}
            >
              <option value="">All Statuses</option>
              <option value="true">Active Staff Only</option>
              <option value="false">Inactive Staff Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Driver Directory Table */}
      <div className="card" style={{ padding: '1.25rem' }}>
        {isLoading ? (
          <div style={{ padding: '3rem', textAlign: 'center' }}>
            <div className="spinner" style={{ margin: '0 auto 1rem auto' }} />
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>Loading driver workforce directory...</p>
          </div>
        ) : error ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            <p style={{ fontSize: '1rem', color: 'var(--status-danger-text)', margin: '0 0 0.5rem 0' }}>
              Directory could not be loaded due to a server connection failure.
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={fetchDrivers}
            >
              🔄 Retry Fetching Directory
            </button>
          </div>
        ) : drivers.length === 0 ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            {hasActiveFilters ? (
              <>
                <p style={{ fontSize: '1.1rem', margin: '0 0 0.5rem 0', fontWeight: 600 }}>
                  🔍 No drivers found matching your active filters.
                </p>
                <p style={{ fontSize: '0.85rem', margin: '0 0 1rem 0' }}>
                  Try adjusting your search query, or selecting different localities or shift statuses.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleResetFilters}
                >
                  Clear All Filters
                </button>
              </>
            ) : (
              <>
                <p style={{ fontSize: '1.1rem', margin: '0 0 0.5rem 0', fontWeight: 600 }}>
                  📋 No Drivers Registered for this Municipality
                </p>
                <p style={{ fontSize: '0.85rem', margin: '0 auto', maxWidth: '480px', lineHeight: 1.5 }}>
                  No user accounts with the <code>COLLECTION_STAFF</code> or <code>DRIVER</code> role have been assigned to {tenantName} yet.
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table" style={{ width: '100%', fontSize: '0.875rem' }}>
              <thead>
                <tr>
                  <th>Driver Details</th>
                  <th>Staff Status</th>
                  <th>Shift Status</th>
                  <th>Current Assignment</th>
                  <th>Today's Stop Progress</th>
                  <th>Payout Account</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {drivers.map((d) => (
                  <tr key={d.driverUserId}>
                    <td>
                      <div>
                        <strong>{d.fullName}</strong>
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                        ID: <code style={{ fontSize: '0.72rem' }}>{d.driverUserId.slice(0, 8)}</code> • {d.mobileMasked}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${d.isActive ? 'badge-paid' : 'badge-overdue'}`}>
                        {d.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          d.currentShift?.shiftStatus === 'ACTIVE'
                            ? 'badge-paid'
                            : d.currentShift?.shiftStatus === 'PLANNED'
                            ? 'badge-partial'
                            : 'badge-secondary'
                        }`}
                      >
                        {d.currentShift?.shiftStatus === 'ACTIVE' ? '🟢 ON DUTY' : d.currentShift?.shiftStatus || 'OFF DUTY'}
                      </span>
                    </td>
                    <td>
                      {d.currentShift ? (
                        <div>
                          <div>
                            <strong>{d.currentShift.vehicleRegistration}</strong>
                            {d.currentShift.telemetryFreshness === 'CURRENT' && (
                              <span
                                className="badge badge-paid"
                                style={{ fontSize: '0.65rem', marginLeft: '0.35rem' }}
                                title="Hardware telemetry actively recording"
                              >
                                📍 Live GPS
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                            {d.currentShift.localityName} {d.currentShift.wardNumber ? `(${d.currentShift.wardNumber})` : ''}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>No active assignment</span>
                      )}
                    </td>
                    <td>
                      <div>
                        <span>
                          <strong>{d.todayPerformance.collectedCount}</strong> / {d.todayPerformance.assignedStopsCount || d.todayPerformance.recordedStopsCount} stops
                        </span>
                        {d.todayPerformance.exceptionsCount > 0 && (
                          <span style={{ color: 'var(--status-danger-text)', marginLeft: '0.4rem', fontSize: '0.75rem' }}>
                            ({d.todayPerformance.exceptionsCount} exceptions)
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                        {d.todayPerformance.completionRatePercentage !== null ? (
                          <span className="badge badge-paid" style={{ fontSize: '0.7rem' }}>
                            {d.todayPerformance.completionRatePercentage}% Done
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>No stops logged today</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${d.hasVerifiedAccount ? 'badge-paid' : 'badge-secondary'}`} style={{ fontSize: '0.75rem' }}>
                        {d.hasVerifiedAccount ? '✅ Verified' : '⚠️ Pending / None'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSelectedDriverId(d.driverUserId)}
                      >
                        View Profile →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border-subtle)' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage <= 1 || isLoading}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              ← Previous
            </button>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Page {currentPage} of {totalPages} ({totalMatching} drivers matching)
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
    </div>
  );
};
