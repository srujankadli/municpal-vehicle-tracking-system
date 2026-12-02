import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type { AuthorityVehicleSnapshot, Ward, RouteDefinition } from '../../types/api.types';
import { formatDateTime, getFreshnessLabel } from '../../utils/formatters';
import { projectGeoToSvg, generateRouteSvgPath } from '../../utils/geo-projection';
import { InteractiveGeoMap } from '../../components/InteractiveGeoMap';

export const AdminTracking: React.FC = () => {
  const { activeTenant, activeRole } = useAuth();
  const [vehicles, setVehicles] = useState<AuthorityVehicleSnapshot[]>([]);
  const [wards, setWards] = useState<Ward[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<AuthorityVehicleSnapshot | null>(null);
  const [route, setRoute] = useState<RouteDefinition | null>(null);
  const [selectedWardId, setSelectedWardId] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [selectedFreshness, setSelectedFreshness] = useState<string>('');
  const [mapMode, setMapMode] = useState<'normal' | 'street' | 'satellite'>('street');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [autoSimulate, setAutoSimulate] = useState<boolean>(false);
  const [simMessage, setSimMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());
  const autoSimTimerRef = useRef<any>(null);

  // Role Security Guard: Municipal authorities only (Drivers & Collection Staff strictly prohibited)
  const isAuthorityRole = ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'].includes(
    activeRole || ''
  );
  const isDriverRole = ['COLLECTION_STAFF', 'DRIVER'].includes(activeRole || '');

  const fetchFleet = async (keepSelection = true) => {
    if (!isAuthorityRole) return;
    setIsLoading(true);
    setError(null);
    try {
      const filters: any = {};
      if (selectedWardId) filters.wardId = selectedWardId;
      if (selectedStatus) filters.operationalStatus = selectedStatus;

      const [fleetRes, wardsRes, routeRes] = await Promise.allSettled([
        apiClient.getAuthorityFleetTracking(filters),
        apiClient.getWards(),
        apiClient.getRouteDefinition(),
      ]);

      if (fleetRes.status === 'fulfilled') {
        let list = fleetRes.value.data;
        if (selectedFreshness) {
          list = list.filter((v) => v.freshness === selectedFreshness);
        }
        setVehicles(list);
        if (list.length > 0) {
          if (keepSelection) {
            setSelectedVehicle((prev) => {
              if (prev) {
                const matched = list.find((v) => v.vehicle_id === prev.vehicle_id);
                return matched || list[0];
              }
              return list[0];
            });
          } else {
            setSelectedVehicle(list[0]);
          }
        } else {
          setSelectedVehicle(null);
        }
      } else {
        throw fleetRes.reason;
      }

      if (wardsRes.status === 'fulfilled') {
        setWards(wardsRes.value.data);
      }

      if (routeRes.status === 'fulfilled') {
        setRoute(routeRes.value.data);
      }

      setLastRefreshedAt(new Date());
    } catch (err: any) {
      setError(err.message || 'Failed to retrieve municipal fleet tracking telemetry.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchFleet(false);
    const interval = setInterval(() => {
      fetchFleet(true);
    }, 12000); // 12s refresh
    return () => clearInterval(interval);
  }, [activeTenant, selectedWardId, selectedStatus, selectedFreshness]);

  // Dynamically shift route & map whenever selectedVehicle changes
  useEffect(() => {
    if (!selectedVehicle) return;
    apiClient
      .getRouteDefinition(
        selectedVehicle.locality_id || undefined,
        selectedVehicle.latitude,
        selectedVehicle.longitude,
        selectedVehicle.locality_name
      )
      .then((res) => {
        if (res?.data) setRoute(res.data);
      })
      .catch(() => {});
  }, [selectedVehicle?.vehicle_id, selectedVehicle?.locality_id]);

  // Handle single simulation step for selected vehicle
  const handleStepSimulation = async () => {
    if (!selectedVehicle) return;
    setIsSimulating(true);
    setSimMessage(null);
    try {
      const res = await apiClient.stepVehicleSimulation(selectedVehicle.vehicle_id);
      const stepData = res.data;
      setSimMessage(
        `Step ${stepData.stepIndex + 1}/${stepData.totalSteps} (${stepData.progressPercent}%): ${stepData.currentWaypointLabel} • Next Stop: ${stepData.nextStopLabel} (${stepData.distanceToNextStopMeters}m)`
      );
      await fetchFleet(true);
    } catch (err: any) {
      setError(`Simulation step failed: ${err.message}`);
    } finally {
      setIsSimulating(false);
    }
  };

  // Handle reset
  const handleResetSimulation = async () => {
    if (!selectedVehicle) return;
    setIsSimulating(true);
    try {
      await apiClient.resetVehicleSimulation(selectedVehicle.vehicle_id);
      setSimMessage('Simulation reset to Depot (Waypoint 0).');
      await fetchFleet(true);
    } catch (err: any) {
      setError(`Simulation reset failed: ${err.message}`);
    } finally {
      setIsSimulating(false);
    }
  };

  // Auto-simulation timer loop
  useEffect(() => {
    if (autoSimulate && selectedVehicle) {
      autoSimTimerRef.current = setInterval(() => {
        handleStepSimulation();
      }, 3500);
    } else {
      if (autoSimTimerRef.current) {
        clearInterval(autoSimTimerRef.current);
        autoSimTimerRef.current = null;
      }
    }
    return () => {
      if (autoSimTimerRef.current) {
        clearInterval(autoSimTimerRef.current);
        autoSimTimerRef.current = null;
      }
    };
  }, [autoSimulate, selectedVehicle?.vehicle_id]);

  // Access Denied Screen for Drivers & Unauthorized Roles
  if (isDriverRole || !isAuthorityRole) {
    return (
      <div className="card" style={{ borderColor: 'var(--status-danger-border)', background: 'var(--status-danger-bg)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1rem' }}>
          <span style={{ fontSize: '2rem' }}>⛔</span>
          <div>
            <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.2rem' }}>
              Access Forbidden (HTTP 403) — Fleet Tracking Dashboard Prohibited
            </h3>
            <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
              <strong>Drivers and collection staff are strictly prohibited</strong> from accessing municipal fleet
              monitoring dashboards, authority tracking APIs, and live telemetry feeds of other vehicles.
            </p>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              To report or transmit GPS coordinates for your vehicle, drivers must use the authorized in-vehicle
              hardware/device token ingestion mechanism (<span className="mono">POST /api/v1/telemetry/ingest</span>).
            </p>
          </div>
        </div>
      </div>
    );
  }

  const liveCount = vehicles.filter((v) => v.freshness === 'CURRENT').length;
  const delayedCount = vehicles.filter((v) => v.freshness === 'STALE').length;
  const activeShiftCount = vehicles.filter((v) => v.shift_status === 'ACTIVE').length;

  // Compute dynamic vehicle marker position on SVG canvas
  const markerPos = selectedVehicle && route
    ? projectGeoToSvg(selectedVehicle.latitude, selectedVehicle.longitude, route.bounds)
    : null;

  const routeSvgPath = route ? generateRouteSvgPath(route.waypoints, route.bounds) : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Header Banner */}
      <div className="card" style={{ background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.12), rgba(16, 185, 129, 0.08))' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div className="badge badge-partially-paid" style={{ marginBottom: '0.5rem' }}>
              Verified Municipal Authority Fleet Console
            </div>
            <h2>🚛 Municipal Fleet Vehicle Tracking & Operations</h2>
            <p style={{ marginTop: '0.25rem' }}>
              {activeTenant?.tenantName} • Authority Role: <strong>{activeRole}</strong>
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Updated: {lastRefreshedAt.toLocaleTimeString()}
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fetchFleet(true)} disabled={isLoading}>
              {isLoading ? 'Updating...' : '🔄 Refresh Fleet'}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {/* Fleet Telemetry Live Stream Notice */}
      <div className="alert alert-info" style={{ fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span>🛰️</span>
          <div>
            <strong>MUNICIPAL FLEET TRACKING SYSTEM:</strong> Live GPS corridor tracking across Bengaluru Central City Corporation municipal wards.
          </div>
        </div>
        <div className="badge badge-current" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
          <span className="pulse-dot"></span> AIS-140 Fleet Telemetry Active
        </div>
      </div>

      {/* KPI Stats */}
      <div className="grid-cols-4">
        <div className="stat-tile">
          <div className="stat-label">🚛 Total Fleet Vehicles</div>
          <div className="stat-value">{isLoading && vehicles.length === 0 ? '—' : vehicles.length}</div>
          <div className="stat-sub">Registered municipal fleet</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">📋 Active On Shift</div>
          <div className="stat-value" style={{ color: 'var(--brand-primary)' }}>
            {isLoading && vehicles.length === 0 ? '—' : activeShiftCount}
          </div>
          <div className="stat-sub">Vehicles currently on route</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">🟢 Live Fresh Signals</div>
          <div className="stat-value" style={{ color: 'var(--status-success-text)' }}>
            {isLoading && vehicles.length === 0 ? '—' : liveCount}
          </div>
          <div className="stat-sub">Updated &le; 60s ago</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">🟡 Delayed / Offline</div>
          <div className="stat-value" style={{ color: 'var(--status-warning-text)' }}>
            {isLoading && vehicles.length === 0 ? '—' : delayedCount + (vehicles.length - liveCount - delayedCount)}
          </div>
          <div className="stat-sub">{delayedCount} delayed, {vehicles.length - liveCount - delayedCount} off-shift</div>
        </div>
      </div>

      {/* Operational Filter Controls */}
      <div className="card" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: '1 1 200px' }}>
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.25rem' }}>
              Filter by Ward
            </label>
            <select
              className="form-control"
              value={selectedWardId}
              onChange={(e) => setSelectedWardId(e.target.value)}
            >
              <option value="">All Municipal Wards</option>
              {wards.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.ward_number} — {w.ward_name}
                </option>
              ))}
            </select>
          </div>

          <div style={{ flex: '1 1 180px' }}>
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.25rem' }}>
              Operational Status
            </label>
            <select
              className="form-control"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
            >
              <option value="">All Operational Statuses</option>
              <option value="ACTIVE">ACTIVE (In Service)</option>
              <option value="MAINTENANCE">MAINTENANCE</option>
              <option value="DECOMMISSIONED">DECOMMISSIONED</option>
            </select>
          </div>

          <div style={{ flex: '1 1 180px' }}>
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block', marginBottom: '0.25rem' }}>
              Signal Freshness
            </label>
            <select
              className="form-control"
              value={selectedFreshness}
              onChange={(e) => setSelectedFreshness(e.target.value)}
            >
              <option value="">All Signal States</option>
              <option value="CURRENT">CURRENT (Live &le; 60s)</option>
              <option value="STALE">STALE (Delayed 61-300s)</option>
              <option value="UNAVAILABLE">UNAVAILABLE (Off-Shift)</option>
            </select>
          </div>

          {(selectedWardId || selectedStatus || selectedFreshness) && (
            <div style={{ alignSelf: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSelectedWardId('');
                  setSelectedStatus('');
                  setSelectedFreshness('');
                }}
              >
                Clear Filters
              </button>
            </div>
          )}
        </div>
      </div>

      {isLoading && vehicles.length === 0 && (
        <div className="loading-container">
          <div className="spinner"></div>
          <div>Querying authorized municipal fleet telemetry...</div>
        </div>
      )}

      {!isLoading && vehicles.length === 0 && !error && (
        <div className="empty-state">
          <div className="empty-state-icon">🚛</div>
          <div className="empty-state-title">No Municipal Fleet Vehicles Match Filter</div>
          <div className="empty-state-desc">
            No vehicles were found in {activeTenant?.tenantName} matching the selected operational filters.
          </div>
        </div>
      )}

      {!isLoading && vehicles.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1fr) 2fr', gap: '1.5rem' }}>
          {/* Fleet Roster Panel */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <h3 style={{ fontSize: '1.05rem', color: 'var(--text-secondary)' }}>
              Municipal Vehicles ({vehicles.length})
            </h3>
            {vehicles.map((v, idx) => {
              const isSelected = selectedVehicle?.vehicle_id === v.vehicle_id && selectedVehicle?.shift_id === v.shift_id;
              const isCurrent = v.freshness === 'CURRENT';
              const isStale = v.freshness === 'STALE';

              return (
                <div
                  key={v.shift_id || `${v.vehicle_id}-${idx}`}
                  className="card"
                  style={{
                    cursor: 'pointer',
                    padding: '1rem',
                    borderColor: isSelected ? 'var(--brand-primary)' : 'var(--border-default)',
                    background: isSelected ? 'var(--brand-primary-light)' : 'var(--bg-surface)',
                  }}
                  onClick={() => {
                    setSelectedVehicle(v);
                    setSimMessage(null);
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '1.25rem' }}>🚛</span>
                      <div>
                        <strong>{v.vehicle_label}</strong>
                        <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {v.registration_number} • {v.vehicle_type} ({v.capacity_metric_tonnes} MT)
                        </div>
                      </div>
                    </div>
                    <span
                      className={`badge ${
                        isCurrent ? 'badge-current' : isStale ? 'badge-stale' : 'badge-unavailable'
                      }`}
                    >
                      {isCurrent && <span className="pulse-dot"></span>}
                      {v.freshness}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
                    <div>
                      Assigned Ward: <strong>{v.ward_number || 'Unassigned'}</strong>
                      {v.locality_name ? ` (${v.locality_name})` : ''}
                    </div>
                    <div>
                      Driver: <strong>{v.driver_name || 'No driver assigned'}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.35rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      <span>Shift: <strong>{v.shift_status || 'None'}</strong></span>
                      <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>
                        {v.source_type || 'SIMULATION'}
                      </span>
                      <span>{getFreshnessLabel(v.freshness, v.elapsed_seconds)}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Authority Simulator Controls */}
            {selectedVehicle && (
              <div className="card" style={{ padding: '1rem', background: 'var(--bg-surface)' }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: '0.5rem', color: 'var(--brand-primary)' }}>
                  🎮 Fleet Route Simulator Controls
                </div>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                  Step this truck along its assigned municipal route and generate verified telemetry in PostgreSQL:
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleStepSimulation}
                    disabled={isSimulating}
                  >
                    {isSimulating ? 'Ingesting Fix...' : '▶ Step Simulation'}
                  </button>
                  <button
                    type="button"
                    className={`btn ${autoSimulate ? 'btn-danger' : 'btn-secondary'} btn-sm`}
                    onClick={() => setAutoSimulate((prev) => !prev)}
                  >
                    {autoSimulate ? '⏹ Stop Auto-Run' : '⏯ Auto-Run (3.5s)'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleResetSimulation}
                    disabled={isSimulating}
                  >
                    ⏮ Reset Route
                  </button>
                </div>
                {simMessage && (
                  <div style={{ marginTop: '0.75rem', fontSize: '0.75rem', color: 'var(--brand-primary)', fontWeight: 600 }}>
                    {simMessage}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Interactive Vehicle Telemetry & SVG Map Inspector */}
          {selectedVehicle && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="card-header">
                <div>
                  <h3 className="card-title">
                    🚛 {selectedVehicle.vehicle_label} ({selectedVehicle.registration_number})
                  </h3>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    Type: <strong>{selectedVehicle.vehicle_type}</strong> • Capacity: <strong>{selectedVehicle.capacity_metric_tonnes} MT</strong> • Status: <strong>{selectedVehicle.operational_status}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span className="badge badge-neutral" style={{ fontSize: '0.75rem' }}>
                    {selectedVehicle.source_type || 'SIMULATION'}
                  </span>
                  <span
                    className={`badge ${
                      selectedVehicle.freshness === 'CURRENT'
                        ? 'badge-current'
                        : selectedVehicle.freshness === 'STALE'
                        ? 'badge-stale'
                        : 'badge-unavailable'
                    }`}
                  >
                    {selectedVehicle.freshness === 'CURRENT' && <span className="pulse-dot"></span>}
                    {getFreshnessLabel(selectedVehicle.freshness, selectedVehicle.elapsed_seconds)}
                  </span>
                </div>
              </div>

              {/* Map View Mode Controls */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'normal' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('normal')}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.75rem' }}
                  >
                    📐 Normal (Planar)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'street' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('street')}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.75rem' }}
                  >
                    🛣️ Street Map
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'satellite' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('satellite')}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.75rem' }}
                  >
                    🛰️ Satellite
                  </button>
                </div>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${selectedVehicle.latitude || 13.0035},${selectedVehicle.longitude || 77.6622}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{ textDecoration: 'none', fontSize: '0.75rem' }}
                >
                  📍 Open in Google Maps ↗
                </a>
              </div>

              {mapMode === 'street' || mapMode === 'satellite' ? (
                <InteractiveGeoMap
                  mode={mapMode}
                  height="380px"
                  centerLat={selectedVehicle.latitude ?? 13.0035}
                  centerLon={selectedVehicle.longitude ?? 77.6622}
                  vehicleMarker={
                    selectedVehicle.latitude != null && selectedVehicle.longitude != null
                      ? {
                          lat: selectedVehicle.latitude,
                          lon: selectedVehicle.longitude,
                          label: selectedVehicle.vehicle_label,
                          registrationNumber: selectedVehicle.registration_number,
                          freshness: selectedVehicle.freshness,
                          localityName: selectedVehicle.locality_name ?? undefined,
                        }
                      : null
                  }
                  waypoints={route?.waypoints}
                />
              ) : (
                /* Vector SVG Authority Map with Real Coordinate Projection */
                <div className="map-canvas-container">
                  <svg
                    className="map-svg"
                    viewBox="0 0 600 360"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-label="Municipal Fleet Tracking Map"
                  >
                    <defs>
                      <pattern id="authority-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                        <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255, 255, 255, 0.05)" strokeWidth="1" />
                      </pattern>
                    </defs>
                    <rect width="600" height="360" fill="url(#authority-grid)" />

                    {/* Projected Arterial Municipal Routes */}
                    {routeSvgPath && (
                      <>
                        <path d={routeSvgPath} stroke="#334155" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" />
                        <path d={routeSvgPath} stroke="#475569" strokeWidth="2" strokeDasharray="8 8" strokeLinecap="round" strokeLinejoin="round" />
                      </>
                    )}

                    {/* Projected Municipal Waypoints & Route Stops */}
                    {route?.waypoints.map((wp) => {
                      const pt = projectGeoToSvg(wp.latitude, wp.longitude, route.bounds);
                      if (!pt) return null;

                      if (wp.stepIndex === 0) {
                        // Municipal Depot
                        return (
                          <g key={wp.stepIndex} transform={`translate(${pt.x}, ${pt.y})`}>
                            <circle cx="0" cy="0" r="16" fill="rgba(2, 132, 199, 0.2)" stroke="#0284c7" strokeWidth="2" />
                            <text x="0" y="5" textAnchor="middle" fill="#38bdf8" fontSize="12">🏛️</text>
                            <text x="0" y="26" textAnchor="middle" fill="#94a3b8" fontSize="10">Depot</text>
                          </g>
                        );
                      }

                      if (wp.stepIndex === route.waypoints.length - 1) {
                        // Processing Plant
                        return (
                          <g key={wp.stepIndex} transform={`translate(${pt.x}, ${pt.y})`}>
                            <circle cx="0" cy="0" r="16" fill="rgba(16, 185, 129, 0.2)" stroke="#10b981" strokeWidth="2" />
                            <text x="0" y="5" textAnchor="middle" fill="#34d399" fontSize="12">♻️</text>
                            <text x="0" y="26" textAnchor="middle" fill="#94a3b8" fontSize="10">Processing Plant</text>
                          </g>
                        );
                      }

                      if (wp.isStop) {
                        return (
                          <g key={wp.stepIndex} transform={`translate(${pt.x}, ${pt.y})`}>
                            <circle cx="0" cy="0" r="7" fill="#10b981" stroke="#ffffff" strokeWidth="1.5" />
                            <text x="0" y="-12" textAnchor="middle" fill="#64748b" fontSize="9" fontWeight="600">
                              {wp.stopName || wp.label}
                            </text>
                          </g>
                        );
                      }

                      return (
                        <circle key={wp.stepIndex} cx={pt.x} cy={pt.y} r="3" fill="#64748b" />
                      );
                    })}

                    {/* Dynamic Projected Vehicle Marker */}
                    {markerPos ? (
                      selectedVehicle.freshness !== 'UNAVAILABLE' ? (
                        <g
                          transform={`translate(${markerPos.x}, ${markerPos.y}) rotate(${selectedVehicle.heading_degrees || 90})`}
                          style={{ transition: 'transform 0.4s ease-out' }}
                        >
                          <circle cx="0" cy="0" r="26" fill="rgba(16, 185, 129, 0.25)" stroke="#10b981" strokeWidth="2" />
                          <rect x="-14" y="-14" width="28" height="28" rx="6" fill="#10b981" />
                          <text x="0" y="5" textAnchor="middle" fill="#ffffff" fontSize="16">🚛</text>
                        </g>
                      ) : (
                        <g transform={`translate(${markerPos.x}, ${markerPos.y})`}>
                          <circle cx="0" cy="0" r="22" fill="rgba(100, 116, 139, 0.2)" stroke="#64748b" strokeWidth="2" />
                          <text x="0" y="6" textAnchor="middle" fill="#94a3b8" fontSize="16">⚪</text>
                          <text x="0" y="38" textAnchor="middle" fill="#94a3b8" fontSize="10" fontWeight="600">
                            Shift Inactive / Stored in Depot
                          </text>
                        </g>
                      )
                    ) : (
                      <text x="300" y="180" textAnchor="middle" fill="#94a3b8" fontSize="14">
                        GPS Fix Unavailable
                      </text>
                    )}
                  </svg>
                </div>
              )}

              {/* Operational Assignment & Device Security Info */}
              <div className="grid-cols-2" style={{ gap: '1rem', fontSize: '0.875rem' }}>
                <div className="card" style={{ padding: '0.75rem 1rem' }}>
                  <div style={{ fontWeight: 700, marginBottom: '0.5rem', color: 'var(--brand-primary)' }}>
                    📋 Route & Operational Shift
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    <div>Assigned Ward: <strong>{selectedVehicle.ward_number || 'None'} {selectedVehicle.ward_name ? `— ${selectedVehicle.ward_name}` : ''}</strong></div>
                    <div>Assigned Locality: <strong>{selectedVehicle.locality_name || 'None'}</strong></div>
                    <div>Assigned Driver: <strong>{selectedVehicle.driver_name || 'None'}</strong></div>
                    <div>Shift Status: <strong>{selectedVehicle.shift_status || 'INACTIVE'}</strong> ({selectedVehicle.shift_date || 'No active date'})</div>
                  </div>
                </div>

                <div className="card" style={{ padding: '0.75rem 1rem' }}>
                  <div style={{ fontWeight: 700, marginBottom: '0.5rem', color: 'var(--brand-secondary)' }}>
                    🔒 In-Vehicle Telemetry Hardware Binding
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    <div>Authentication: <strong>SHA-256 Token Bound (Key Prefix Protected)</strong></div>
                    <div>Spoofing Protection: <strong>Monotonic Timestamp & Strict 1:1 Vehicle Binding</strong></div>
                    <div>Ingestion Endpoint: <span className="mono">POST /api/v1/telemetry/ingest</span></div>
                    <div>Source Attribution: <strong>{selectedVehicle.source_type || 'SIMULATION'}</strong></div>
                  </div>
                </div>
              </div>

              {/* Telemetry Metrics Panel */}
              <div className="grid-cols-3">
                <div className="stat-tile" style={{ padding: '0.75rem 1rem' }}>
                  <div className="stat-label">Velocity</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>
                    {selectedVehicle.speed_kmh !== null ? `${selectedVehicle.speed_kmh} km/h` : '0 km/h'}
                  </div>
                  <div className="stat-sub">Heading: {selectedVehicle.heading_degrees !== null ? `${selectedVehicle.heading_degrees}°` : '—'}</div>
                </div>

                <div className="stat-tile" style={{ padding: '0.75rem 1rem' }}>
                  <div className="stat-label">Coordinates</div>
                  <div className="mono" style={{ fontSize: '0.9rem', fontWeight: 700 }}>
                    {selectedVehicle.latitude !== null && selectedVehicle.longitude !== null
                      ? `${Number(selectedVehicle.latitude).toFixed(4)}, ${Number(selectedVehicle.longitude).toFixed(4)}`
                      : 'Unavailable'}
                  </div>
                  <div className="stat-sub">WGS84 Datum • Projected dynamically</div>
                </div>

                <div className="stat-tile" style={{ padding: '0.75rem 1rem' }}>
                  <div className="stat-label">Last Transmission</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700 }}>
                    {selectedVehicle.last_recorded_at ? formatDateTime(selectedVehicle.last_recorded_at) : 'No telemetry received'}
                  </div>
                  <div className="stat-sub">{selectedVehicle.elapsed_seconds}s elapsed</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
