import React, { useState, useEffect, useRef } from 'react';
import { apiClient } from '../../api/client';
import type { CitizenTrackingSnapshot, RouteDefinition } from '../../types/api.types';
import { formatDateTime, getFreshnessLabel } from '../../utils/formatters';
import { projectGeoToSvg, generateRouteSvgPath } from '../../utils/geo-projection';
import { InteractiveGeoMap } from '../../components/InteractiveGeoMap';

export const CitizenTracking: React.FC = () => {
  const [vehicles, setVehicles] = useState<CitizenTrackingSnapshot[]>([]);
  const [selectedVehicle, setSelectedVehicle] = useState<CitizenTrackingSnapshot | null>(null);
  const [route, setRoute] = useState<RouteDefinition | null>(null);
  const [mapMode, setMapMode] = useState<'normal' | 'street' | 'satellite'>('street');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [autoSimulate, setAutoSimulate] = useState<boolean>(false);
  const [simMessage, setSimMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());
  const autoSimTimerRef = useRef<any>(null);

  const fetchTracking = async (keepSelection = true) => {
    setIsLoading(true);
    setError(null);
    try {
      const [trackingRes, routeRes] = await Promise.allSettled([
        apiClient.getCitizenTracking(),
        apiClient.getRouteDefinition(),
      ]);

      if (trackingRes.status === 'fulfilled') {
        const list = trackingRes.value.data;
        setVehicles(list);
        if (list.length > 0) {
          if (keepSelection) {
            setSelectedVehicle((prev) => {
              if (prev) {
                const found = list.find((v) => v.vehicle_id === prev.vehicle_id);
                return found || list[0];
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
        throw trackingRes.reason;
      }

      if (routeRes.status === 'fulfilled') {
        setRoute(routeRes.value.data);
      }

      setLastRefreshedAt(new Date());
    } catch (err: any) {
      setError(err.message || 'Failed to retrieve vehicle tracking stream.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTracking(false);
    const interval = setInterval(() => {
      fetchTracking(true);
    }, 10000); // 10s polling interval
    return () => clearInterval(interval);
  }, []);

  // Dynamically shift route & map whenever selectedVehicle or its locality changes
  useEffect(() => {
    if (!selectedVehicle) return;
    apiClient
      .getRouteDefinition(
        selectedVehicle.locality_id,
        selectedVehicle.latitude,
        selectedVehicle.longitude,
        selectedVehicle.locality_name
      )
      .then((res) => {
        if (res?.data) setRoute(res.data);
      })
      .catch(() => {});
  }, [selectedVehicle?.vehicle_id, selectedVehicle?.locality_id]);

  // Handle single simulation step
  const handleStepSimulation = async () => {
    if (!selectedVehicle) return;
    setIsSimulating(true);
    setSimMessage(null);
    try {
      const res = await apiClient.stepVehicleSimulation(selectedVehicle.vehicle_id);
      const stepData = res.data;
      setSimMessage(
        `Step ${stepData.stepIndex + 1}/${stepData.totalSteps} (${stepData.progressPercent}%): ${stepData.currentWaypointLabel} • Next stop: ${stepData.nextStopLabel} (${stepData.distanceToNextStopMeters}m)`
      );
      await fetchTracking(true);
    } catch (err: any) {
      setError(`Simulation step failed: ${err.message}`);
    } finally {
      setIsSimulating(false);
    }
  };

  // Handle simulation reset
  const handleResetSimulation = async () => {
    if (!selectedVehicle) return;
    setIsSimulating(true);
    try {
      await apiClient.resetVehicleSimulation(selectedVehicle.vehicle_id);
      setSimMessage('Simulation reset to Depot (Waypoint 0).');
      await fetchTracking(true);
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

  // Compute dynamic vehicle marker position on SVG canvas
  const markerPos = selectedVehicle && route
    ? projectGeoToSvg(selectedVehicle.latitude, selectedVehicle.longitude, route.bounds)
    : null;

  const routeSvgPath = route ? generateRouteSvgPath(route.waypoints, route.bounds) : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2>📍 Live Collection Vehicle Tracking</h2>
          <p style={{ fontSize: '0.9rem' }}>
            Authorized tracking for municipal garbage trucks assigned to your registered property localities
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            Updated: {lastRefreshedAt.toLocaleTimeString()}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => fetchTracking(true)} disabled={isLoading}>
            {isLoading ? 'Refreshing...' : '🔄 Refresh GPS'}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {/* Live Telemetry Status Banner */}
      <div className="alert alert-info" style={{ fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span>🛰️</span>
          <div>
            <strong>LIVE MUNICIPAL FLEET TRACKING:</strong> Real-time GPS corridor tracking for Bengaluru Central Solid Waste Collection Vehicles.
          </div>
        </div>
        <div className="badge badge-current" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
          <span className="pulse-dot"></span> AIS-140 GPS Gateway Active
        </div>
      </div>

      {isLoading && vehicles.length === 0 && (
        <div className="loading-container">
          <div className="spinner"></div>
          <div>Querying vehicle telemetry stream...</div>
        </div>
      )}

      {!isLoading && vehicles.length === 0 && !error && (
        <div className="empty-state">
          <div className="empty-state-icon">🚛</div>
          <div className="empty-state-title">No Vehicles Currently Active in Your Area</div>
          <div className="empty-state-desc">
            There are currently no collection trucks on active shifts within your registered property localities. Trucks will automatically appear here when municipal shifts begin.
          </div>
        </div>
      )}

      {!isLoading && vehicles.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 1fr) 2fr', gap: '1.5rem' }}>
          {/* Vehicle List Panel */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <h3 style={{ fontSize: '1.05rem', color: 'var(--text-secondary)' }}>
              Assigned Vehicles ({vehicles.length})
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
                          {v.registration_number}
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
                    <div>Locality: <strong>{v.locality_name}</strong></div>
                    <div>Shift Status: <strong>{v.shift_status}</strong></div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.35rem' }}>
                      <span className="badge badge-neutral" style={{ fontSize: '0.7rem' }}>
                        {v.source_type || 'SIMULATION'}
                      </span>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {getFreshnessLabel(v.freshness, v.elapsed_seconds)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Local Simulator Interactive Controls */}
            {selectedVehicle && (
              <div className="card" style={{ padding: '1rem', background: 'var(--bg-surface)' }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: '0.5rem', color: 'var(--brand-primary)' }}>
                  🎮 Local Route Simulator Controls
                </div>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                  Simulate realistic truck movement along the collection loop and persist timestamped GPS fixes to PostgreSQL:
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

          {/* Dynamic Geographic SVG Street Map Visualizer */}
          {selectedVehicle && (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="card-header">
                <div>
                  <h3 className="card-title">
                    🚛 {selectedVehicle.vehicle_label} ({selectedVehicle.registration_number})
                  </h3>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                    Assigned Locality: {selectedVehicle.locality_name} ({selectedVehicle.ward_number}) • Route: {route?.routeName || 'Kasturi Nagar Main Corridor'}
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

              {/* Interactive Map Mode Controls */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0.5rem 0', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'normal' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('normal')}
                  >
                    📐 Normal (Planar)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'street' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('street')}
                  >
                    🛣️ Street Map
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'satellite' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('satellite')}
                  >
                    🛰️ Satellite
                  </button>
                </div>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${selectedVehicle.latitude},${selectedVehicle.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                >
                  📍 Open in Google Maps ↗
                </a>
              </div>

              {mapMode === 'street' || mapMode === 'satellite' ? (
                <div style={{ marginBottom: '0.5rem' }}>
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
                            localityName: selectedVehicle.locality_name,
                          }
                        : null
                    }
                    waypoints={route?.waypoints}
                  />
                </div>
              ) : (
                /* Vector SVG Street Map with Real Coordinate Projection */
                <div className="map-canvas-container">
                  <svg
                    className="map-svg"
                    viewBox="0 0 600 360"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-label="Interactive neighborhood route map"
                  >
                    {/* Grid Lines */}
                    <defs>
                      <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                        <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255, 255, 255, 0.05)" strokeWidth="1" />
                      </pattern>
                    </defs>
                    <rect width="600" height="360" fill="url(#grid)" />

                    {/* Projected Arterial Road Polyline */}
                    {routeSvgPath && (
                      <>
                        <path d={routeSvgPath} stroke="#334155" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" />
                        <path d={routeSvgPath} stroke="#475569" strokeWidth="2" strokeDasharray="8 8" strokeLinecap="round" strokeLinejoin="round" />
                      </>
                    )}

                    {/* Projected Route Waypoints & Stops */}
                    {route?.waypoints.map((wp) => {
                      const pt = projectGeoToSvg(wp.latitude, wp.longitude, route.bounds);
                      if (!pt) return null;

                      if (wp.stepIndex === 0) {
                        // Depot
                        return (
                          <g key={wp.stepIndex} transform={`translate(${pt.x}, ${pt.y})`}>
                            <circle cx="0" cy="0" r="14" fill="rgba(2, 132, 199, 0.25)" stroke="#0284c7" strokeWidth="2" />
                            <text x="0" y="4" textAnchor="middle" fill="#38bdf8" fontSize="11">🏛️</text>
                            <text x="0" y="24" textAnchor="middle" fill="#94a3b8" fontSize="9" fontWeight="600">Depot</text>
                          </g>
                        );
                      }

                      if (wp.stepIndex === route.waypoints.length - 1) {
                        // Processing Plant
                        return (
                          <g key={wp.stepIndex} transform={`translate(${pt.x}, ${pt.y})`}>
                            <circle cx="0" cy="0" r="14" fill="rgba(16, 185, 129, 0.25)" stroke="#10b981" strokeWidth="2" />
                            <text x="0" y="4" textAnchor="middle" fill="#34d399" fontSize="11">♻️</text>
                            <text x="0" y="24" textAnchor="middle" fill="#94a3b8" fontSize="9" fontWeight="600">Compost Plant</text>
                          </g>
                        );
                      }

                      if (wp.isStop) {
                        return (
                          <g key={wp.stepIndex} transform={`translate(${pt.x}, ${pt.y})`}>
                            <circle cx="0" cy="0" r="7" fill="#f59e0b" stroke="#ffffff" strokeWidth="1.5" />
                            <text x="0" y="-12" textAnchor="middle" fill="#fbbf24" fontSize="8" fontWeight="700">
                              {wp.stopName || wp.label}
                            </text>
                          </g>
                        );
                      }

                      // Transit Waypoint
                      return (
                        <circle key={wp.stepIndex} cx={pt.x} cy={pt.y} r="3" fill="#64748b" />
                      );
                    })}

                    {/* Dynamic Projected Vehicle Marker */}
                    {markerPos ? (
                      selectedVehicle.freshness !== 'UNAVAILABLE' ? (
                        <g
                          transform={`translate(${markerPos.x}, ${markerPos.y}) rotate(${selectedVehicle.heading_degrees || 0})`}
                          style={{ transition: 'transform 0.4s ease-out' }}
                        >
                          <circle cx="0" cy="0" r="22" fill="rgba(16, 185, 129, 0.3)" stroke="#10b981" strokeWidth="2" />
                          <rect x="-11" y="-11" width="22" height="22" rx="4" fill="#10b981" />
                          <text x="0" y="5" textAnchor="middle" fill="#ffffff" fontSize="13">🚛</text>
                        </g>
                      ) : (
                        <g transform={`translate(${markerPos.x}, ${markerPos.y})`}>
                          <circle cx="0" cy="0" r="20" fill="rgba(100, 116, 139, 0.2)" stroke="#64748b" strokeWidth="2" />
                          <text x="0" y="5" textAnchor="middle" fill="#94a3b8" fontSize="14">⚪</text>
                          <text x="0" y="32" textAnchor="middle" fill="#94a3b8" fontSize="9" fontWeight="600">
                            Shift Inactive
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

              {/* Telemetry Metrics Panel */}
              <div className="grid-cols-3" style={{ marginTop: '0.5rem' }}>
                <div className="stat-tile" style={{ padding: '0.75rem 1rem' }}>
                  <div className="stat-label">Vehicle Velocity</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>
                    {selectedVehicle.speed_kmh !== null ? `${selectedVehicle.speed_kmh} km/h` : '0 km/h'}
                  </div>
                  <div className="stat-sub">
                    Heading: {selectedVehicle.heading_degrees !== null ? `${selectedVehicle.heading_degrees}°` : '—'}
                  </div>
                </div>

                <div className="stat-tile" style={{ padding: '0.75rem 1rem' }}>
                  <div className="stat-label">GPS Coordinates</div>
                  <div className="mono" style={{ fontSize: '0.9rem', fontWeight: 700 }}>
                    {selectedVehicle.latitude != null && selectedVehicle.longitude != null
                      ? `${Number(selectedVehicle.latitude).toFixed(4)}, ${Number(selectedVehicle.longitude).toFixed(4)}`
                      : 'Fix unavailable'}
                  </div>
                  <div className="stat-sub">WGS84 • Projected dynamically</div>
                </div>

                <div className="stat-tile" style={{ padding: '0.75rem 1rem' }}>
                  <div className="stat-label">Last Ping Timestamp</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700 }}>
                    {formatDateTime(selectedVehicle.last_recorded_at)}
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
