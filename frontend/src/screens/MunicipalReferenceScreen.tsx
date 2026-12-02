import React, { useState, useEffect, useMemo } from 'react';
import { apiClient } from '../api/client';
import type {
  MunicipalCorporationReference,
  MunicipalProvenance,
  WardBoundaryReference,
} from '../types/api.types';
import {
  BENGALURU_CENTRAL_BOUNDS,
  generateMultiPolygonSvgPath,
  projectGeoToSvg,
} from '../utils/geo-projection';
import { InteractiveGeoMap } from '../components/InteractiveGeoMap';

interface MunicipalReferenceScreenProps {
  onBackToDiscovery?: () => void;
}

export const MunicipalReferenceScreen: React.FC<MunicipalReferenceScreenProps> = ({
  onBackToDiscovery,
}) => {
  const [corporation, setCorporation] = useState<MunicipalCorporationReference | null>(null);
  const [provenance, setProvenance] = useState<MunicipalProvenance | null>(null);
  const [wards, setWards] = useState<WardBoundaryReference[]>([]);
  const [selectedWardNumber, setSelectedWardNumber] = useState<number | null>(null);
  const [hoveredWardNumber, setHoveredWardNumber] = useState<number | null>(null);
  const [mapMode, setMapMode] = useState<'normal' | 'street' | 'satellite'>('street');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterQuality, setFilterQuality] = useState<'ALL' | 'VERIFIED' | 'WARNING'>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('filter');
      if (q === 'WARNING' || q === 'VERIFIED') return q;
    }
    return 'ALL';
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<{ code?: string; message: string; remediation?: string } | null>(
    null
  );

  const fetchReferenceData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      // Fetch both corporation and full 63 wards with boundaries in parallel
      const [corpRes, wardsRes] = await Promise.all([
        apiClient.getBengaluruCorporation(),
        apiClient.getBengaluruWards(false), // full polygons for SVG map
      ]);

      setCorporation(corpRes.corporation);
      setProvenance(corpRes.provenance);
      setWards(wardsRes.data || []);
      if (wardsRes.data && wardsRes.data.length > 0) {
        const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const initialWard = urlParams ? parseInt(urlParams.get('ward') || '', 10) : NaN;
        const targetWard =
          !isNaN(initialWard) && wardsRes.data.some((w) => w.source_ward_number === initialWard)
            ? initialWard
            : wardsRes.data[0].source_ward_number;
        setSelectedWardNumber(targetWard);
      }
    } catch (err: any) {
      setError({
        code: err.code || 'API_ERROR',
        message: err.message || 'Failed to load Bengaluru Central municipal reference boundaries.',
        remediation: err.remediation,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchReferenceData();
  }, []);

  // Filtered wards for table and search
  const filteredWards = useMemo(() => {
    return wards.filter((w) => {
      // Quality filter
      if (filterQuality === 'VERIFIED' && w.data_quality_status !== 'VERIFIED') return false;
      if (filterQuality === 'WARNING' && w.data_quality_status !== 'WARNING_ARITHMETIC_MISMATCH')
        return false;

      // Search filter
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      const numMatch = String(w.source_ward_number).includes(q);
      const enMatch = w.ward_name_en?.toLowerCase().includes(q);
      const knMatch = w.ward_name_kn?.toLowerCase().includes(q);
      const acMatch = w.assembly_constituency_name_en?.toLowerCase().includes(q);
      const codeMatch = w.ward_code?.toLowerCase().includes(q);
      return numMatch || enMatch || knMatch || acMatch || codeMatch;
    });
  }, [wards, searchQuery, filterQuality]);

  const selectedWard = useMemo(() => {
    if (selectedWardNumber === null) return null;
    return wards.find((w) => w.source_ward_number === selectedWardNumber) || null;
  }, [wards, selectedWardNumber]);

  const hoveredWard = useMemo(() => {
    if (hoveredWardNumber === null) return null;
    return wards.find((w) => w.source_ward_number === hoveredWardNumber) || null;
  }, [wards, hoveredWardNumber]);

  // SVG Canvas dimensions
  const SVG_WIDTH = 760;
  const SVG_HEIGHT = 580;
  const SVG_PADDING = 24;

  // Precompute ward SVG paths
  const wardSvgPaths = useMemo(() => {
    return wards.map((w) => ({
      wardNumber: w.source_ward_number,
      path: generateMultiPolygonSvgPath(
        w.boundary_geometry,
        BENGALURU_CENTRAL_BOUNDS,
        SVG_WIDTH,
        SVG_HEIGHT,
        SVG_PADDING
      ),
      centerPt: projectGeoToSvg(
        w.center_latitude,
        w.center_longitude,
        BENGALURU_CENTRAL_BOUNDS,
        SVG_WIDTH,
        SVG_HEIGHT,
        SVG_PADDING
      ),
      isWarning: w.data_quality_status === 'WARNING_ARITHMETIC_MISMATCH',
      ward: w,
    }));
  }, [wards]);

  // Precompute Leaflet GeoJSON ward items
  const wardGeoItems = useMemo(() => {
    return wards
      .filter((w) => w.boundary_geometry)
      .map((w) => ({
        wardNumber: w.source_ward_number,
        wardName: w.ward_name_en,
        wardNameKannada: w.ward_name_kn,
        geometry: w.boundary_geometry!,
        isWarning: w.data_quality_status === 'WARNING_ARITHMETIC_MISMATCH',
      }));
  }, [wards]);

  // Corporation boundary path
  const corpSvgPath = useMemo(() => {
    if (!corporation || !corporation.boundary_geometry) return '';
    return generateMultiPolygonSvgPath(
      corporation.boundary_geometry,
      BENGALURU_CENTRAL_BOUNDS,
      SVG_WIDTH,
      SVG_HEIGHT,
      SVG_PADDING
    );
  }, [corporation]);

  const verifiedCount = useMemo(
    () => wards.filter((w) => w.data_quality_status === 'VERIFIED').length,
    [wards]
  );
  const mismatchCount = useMemo(
    () => wards.filter((w) => w.data_quality_status === 'WARNING_ARITHMETIC_MISMATCH').length,
    [wards]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', width: '100%' }}>
      {/* Navigation breadcrumb / Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {onBackToDiscovery && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onBackToDiscovery}
              aria-label="Back to discovery"
            >
              ← Back
            </button>
          )}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '1.75rem' }}>🏛️</span>
              <h1 style={{ margin: 0, fontSize: '1.85rem' }}>
                Bengaluru Central Municipal Reference
              </h1>
            </div>
            <div style={{ fontSize: '1.1rem', color: 'var(--brand-primary)', fontWeight: 600, marginTop: '0.2rem' }}>
              ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ • Statutory Reference Directory & Boundary Viewer
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="badge badge-current" title="Isolated read-only reference schema">
            <span className="pulse-dot"></span> Official Municipal Reference
          </span>
          <span className="badge badge-partially-paid" title="Statutory Corporation Code">
            Code: BCCC
          </span>
          <span className="badge badge-unavailable" title="Dual-database topology">
            DB: waste_management_utf8
          </span>
        </div>
      </div>

      {/* Database Connection Outage / Error State */}
      {error && (
        <div
          className="card"
          style={{
            borderColor: 'var(--status-danger-border)',
            background: 'var(--status-danger-bg)',
            color: 'var(--status-danger-text)',
          }}
          role="alert"
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem' }}>
            <span style={{ fontSize: '2rem' }}>⚠️</span>
            <div style={{ flex: 1 }}>
              <h3 style={{ margin: '0 0 0.5rem 0', color: 'var(--status-danger-text)' }}>
                {error.code === 'REFERENCE_DATA_UNAVAILABLE'
                  ? 'Municipal Reference Database Temporarily Unavailable'
                  : 'Municipal Reference Retrieval Error'}
              </h3>
              <p style={{ margin: '0 0 0.5rem 0', color: 'var(--text-primary)' }}>{error.message}</p>
              {error.remediation && (
                <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  <strong>Remediation:</strong> {error.remediation}
                </p>
              )}
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={fetchReferenceData}>
                  🔄 Retry Connection
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Loading State */}
      {isLoading && (
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <div className="spinner" style={{ margin: '0 auto 1rem auto' }}></div>
          <h3 style={{ margin: 0 }}>Loading Bengaluru Central Official Reference Data...</h3>
          <p style={{ color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
            Retrieving official corporation boundary and 63 statutory ward polygons from reference database.
          </p>
        </div>
      )}

      {/* Main Content when loaded */}
      {!isLoading && !error && corporation && (
        <>
          {/* Metadata & Provenance Bar */}
          <div
            className="card"
            style={{
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(2, 132, 199, 0.08))',
              padding: '1rem 1.25rem',
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: '1rem',
                fontSize: '0.875rem',
              }}
            >
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Statutory Act:</span>
                <div style={{ fontWeight: 600 }}>{corporation.statutory_act}</div>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Parent Authority:</span>
                <div style={{ fontWeight: 600 }}>{corporation.parent_authority}</div>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Source Authority:</span>
                <div style={{ fontWeight: 600 }}>{provenance?.authority || corporation.source_authority}</div>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Boundary Version:</span>
                <div style={{ fontWeight: 600, fontFamily: 'var(--font-mono)' }}>
                  {corporation.boundary_version}
                </div>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Gazetted Statutory Wards:</span>
                <div style={{ fontWeight: 700, color: 'var(--brand-primary)', fontSize: '1rem' }}>
                  {corporation.total_gazetted_wards} Wards (100% Validated)
                </div>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Data Quality Status:</span>
                <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.2rem' }}>
                  <span className="badge badge-current" style={{ fontSize: '0.72rem' }}>
                    {verifiedCount} Verified
                  </span>
                  <span className="badge badge-stale" style={{ fontSize: '0.72rem' }}>
                    {mismatchCount} Warnings
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Dual Panel Layout: Map on Left / Detail + Directory on Right */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(420px, 1.2fr) minmax(360px, 1fr)',
              gap: '1.5rem',
              alignItems: 'start',
            }}
          >
            {/* Left Panel: 2D Interactive SVG Map */}
            <div className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 className="card-title" style={{ margin: 0, fontSize: '1.1rem' }}>
                  🗺️ Bengaluru City & Statutory Wards Map (63 Central Wards)
                </h2>
                <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'normal' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('normal')}
                    style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                  >
                    📐 Normal
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'street' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('street')}
                    style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                  >
                    🛣️ Street Map
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapMode === 'satellite' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setMapMode('satellite')}
                    style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                  >
                    🛰️ Satellite
                  </button>
                  {selectedWardNumber && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setSelectedWardNumber(null)}
                      style={{ fontSize: '0.75rem', padding: '0.25rem 0.55rem' }}
                    >
                      Clear Selection
                    </button>
                  )}
                </div>
              </div>

              {mapMode === 'street' || mapMode === 'satellite' ? (
                <InteractiveGeoMap
                  mode={mapMode}
                  height="520px"
                  centerLat={12.9716}
                  centerLon={77.5946}
                  zoom={12}
                  wardPolygons={wardGeoItems}
                  selectedWardNumber={selectedWardNumber}
                  onSelectWard={(wn) => setSelectedWardNumber(wn)}
                />
              ) : (
              /* Interactive SVG Canvas */
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  background: 'var(--bg-primary)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-default)',
                  overflow: 'hidden',
                }}
              >
                <svg
                  viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                  style={{ width: '100%', height: 'auto', display: 'block' }}
                  role="img"
                  aria-label="Bengaluru Central City Corporation Ward Boundaries Map"
                >
                  <defs>
                    <linearGradient id="corpBorderGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.8" />
                      <stop offset="100%" stopColor="#0284c7" stopOpacity="0.8" />
                    </linearGradient>
                    <filter id="glowEffect" x="-20%" y="-20%" width="140%" height="140%">
                      <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#10b981" floodOpacity="0.6" />
                    </filter>
                  </defs>

                  {/* Grid Lines for Planar Spatial Reference */}
                  <g opacity="0.12" stroke="var(--text-muted)" strokeWidth="0.5">
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                      <line
                        key={`grid-x-${i}`}
                        x1={(SVG_WIDTH / 7) * i}
                        y1="0"
                        x2={(SVG_WIDTH / 7) * i}
                        y2={SVG_HEIGHT}
                        strokeDasharray="3 3"
                      />
                    ))}
                    {[1, 2, 3, 4, 5].map((i) => (
                      <line
                        key={`grid-y-${i}`}
                        x1="0"
                        y1={(SVG_HEIGHT / 6) * i}
                        x2={SVG_WIDTH}
                        y2={(SVG_HEIGHT / 6) * i}
                        strokeDasharray="3 3"
                      />
                    ))}
                  </g>

                  {/* Outer Corporation Boundary */}
                  {corpSvgPath && (
                    <path
                      d={corpSvgPath}
                      fill="none"
                      stroke="url(#corpBorderGrad)"
                      strokeWidth="2.5"
                      strokeDasharray="6 3"
                      opacity="0.9"
                      pointerEvents="none"
                    />
                  )}

                  {/* All 63 Wards */}
                  {wardSvgPaths.map(({ wardNumber, path, isWarning, ward }) => {
                    const isSelected = selectedWardNumber === wardNumber;
                    const isHovered = hoveredWardNumber === wardNumber;

                    // Fill styles
                    let fill = 'rgba(16, 185, 129, 0.12)';
                    if (isWarning) fill = 'rgba(245, 158, 11, 0.18)';
                    if (isHovered) fill = 'rgba(56, 189, 248, 0.35)';
                    if (isSelected) fill = 'rgba(16, 185, 129, 0.48)';

                    // Stroke styles
                    let stroke = isWarning ? 'rgba(245, 158, 11, 0.65)' : 'rgba(51, 65, 85, 0.7)';
                    let strokeWidth = 1;
                    if (isHovered) {
                      stroke = '#38bdf8';
                      strokeWidth = 2;
                    }
                    if (isSelected) {
                      stroke = '#10b981';
                      strokeWidth = 2.5;
                    }

                    return (
                      <path
                        key={`ward-poly-${wardNumber}`}
                        d={path}
                        fill={fill}
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        fillRule="evenodd"
                        tabIndex={0}
                        role="button"
                        aria-label={`Ward ${wardNumber}: ${ward.ward_name_en} (${ward.ward_name_kn})`}
                        filter={isSelected ? 'url(#glowEffect)' : undefined}
                        style={{
                          cursor: 'pointer',
                          transition: 'fill 150ms ease, stroke 150ms ease',
                          outline: 'none',
                        }}
                        onClick={() => setSelectedWardNumber(wardNumber)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedWardNumber(wardNumber);
                          }
                        }}
                        onMouseEnter={() => setHoveredWardNumber(wardNumber)}
                        onMouseLeave={() => setHoveredWardNumber(null)}
                      />
                    );
                  })}

                  {/* Ward Centroid Labels / Numbers */}
                  {wardSvgPaths.map(({ wardNumber, centerPt, isWarning }) => {
                    if (!centerPt) return null;
                    const isSelected = selectedWardNumber === wardNumber;
                    const isHovered = hoveredWardNumber === wardNumber;

                    return (
                      <g
                        key={`ward-lbl-${wardNumber}`}
                        transform={`translate(${centerPt.x}, ${centerPt.y})`}
                        pointerEvents="none"
                      >
                        <circle
                          r={isSelected || isHovered ? 11 : 8}
                          fill={
                            isSelected
                              ? '#10b981'
                              : isHovered
                              ? '#0284c7'
                              : isWarning
                              ? 'rgba(245, 158, 11, 0.85)'
                              : 'rgba(30, 41, 59, 0.85)'
                          }
                          stroke="#ffffff"
                          strokeWidth={isSelected || isHovered ? 1.5 : 0.75}
                        />
                        <text
                          y="3"
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize={isSelected || isHovered ? '9.5' : '8'}
                          fontWeight="700"
                          fontFamily="var(--font-mono)"
                        >
                          {wardNumber}
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {/* Floating Ward Quick-Info Bar */}
                <div
                  style={{
                    position: 'absolute',
                    bottom: '8px',
                    left: '8px',
                    right: '8px',
                    background: 'rgba(15, 23, 42, 0.92)',
                    backdropFilter: 'blur(8px)',
                    border: '1px solid var(--border-default)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '0.4rem 0.75rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Focus:</span>
                    {hoveredWard ? (
                      <span style={{ fontWeight: 600, color: 'var(--brand-primary)' }}>
                        Ward {hoveredWard.source_ward_number} — {hoveredWard.ward_name_en} ({hoveredWard.ward_name_kn})
                      </span>
                    ) : selectedWard ? (
                      <span style={{ fontWeight: 600 }}>
                        Ward {selectedWard.source_ward_number} — {selectedWard.ward_name_en} ({selectedWard.ward_name_kn})
                      </span>
                    ) : (
                      <span style={{ color: 'var(--text-secondary)' }}>Hover or click any ward polygon</span>
                    )}
                  </div>
                  <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
                    WGS84 EPSG:4326 Planar View
                  </div>
                </div>
              </div>
              )}

              {/* Map Legend & Projection Details */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  fontSize: '0.75rem',
                  color: 'var(--text-secondary)',
                  paddingTop: '0.25rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: '12px',
                        height: '12px',
                        background: 'rgba(16, 185, 129, 0.2)',
                        border: '1px solid #10b981',
                        borderRadius: '2px',
                      }}
                    ></span>
                    <span>Verified Ward</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: '12px',
                        height: '12px',
                        background: 'rgba(245, 158, 11, 0.25)',
                        border: '1px solid #f59e0b',
                        borderRadius: '2px',
                      }}
                    ></span>
                    <span>Arithmetic Mismatch (10 Wards)</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: '12px',
                        height: '12px',
                        background: 'rgba(16, 185, 129, 0.6)',
                        border: '2px solid #10b981',
                        borderRadius: '2px',
                      }}
                    ></span>
                    <span>Selected</span>
                  </div>
                </div>

                <div style={{ fontFamily: 'var(--font-mono)' }}>
                  Lat [12.9163..13.0124] • Lon [77.5438..77.6804]
                </div>
              </div>
            </div>

            {/* Right Panel: Selected Ward Detail & Searchable Directory */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* Selected Ward Detail Card */}
              {selectedWard ? (
                <div
                  className="card"
                  style={{
                    border: '1px solid var(--border-strong)',
                    boxShadow: 'var(--shadow-lg)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem',
                  }}
                >
                  <div className="card-header" style={{ marginBottom: 0 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span className="badge badge-partially-paid" style={{ fontSize: '0.85rem' }}>
                          Ward {selectedWard.source_ward_number}
                        </span>
                        <h2 className="card-title" style={{ margin: 0, fontSize: '1.25rem' }}>
                          {selectedWard.ward_name_en}
                        </h2>
                      </div>
                      <div
                        style={{
                          fontSize: '1.15rem',
                          color: 'var(--brand-primary)',
                          fontWeight: 700,
                          marginTop: '0.2rem',
                        }}
                      >
                        {selectedWard.ward_name_kn}
                      </div>
                    </div>

                    <div style={{ textAlign: 'right' }}>
                      {selectedWard.data_quality_status === 'VERIFIED' ? (
                        <span className="badge badge-current">✅ Verified Data</span>
                      ) : (
                        <span className="badge badge-stale">⚠️ Demographic Warning</span>
                      )}
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                        Code: {selectedWard.ward_code}
                      </div>
                    </div>
                  </div>

                  {/* Non-dismissible Demographic Mismatch Warning Banner */}
                  {selectedWard.data_quality_status === 'WARNING_ARITHMETIC_MISMATCH' && (
                    <div
                      style={{
                        background: 'var(--status-stale-bg)',
                        border: '1px solid var(--status-stale-border)',
                        borderRadius: 'var(--radius-md)',
                        padding: '0.75rem 1rem',
                        color: 'var(--status-stale-text)',
                        fontSize: '0.825rem',
                      }}
                      role="alert"
                    >
                      <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span>⚠️</span> Official BBMP GIS Demographic Arithmetic Mismatch
                      </div>
                      <div style={{ marginTop: '0.35rem', color: 'var(--text-primary)' }}>
                        In the official source feature attributes, Male ({selectedWard.census_population_male.toLocaleString()}) +
                        Female ({selectedWard.census_population_female.toLocaleString()}) = {(
                          selectedWard.census_population_male + selectedWard.census_population_female
                        ).toLocaleString()}, which differs from Total Population (
                        {selectedWard.census_population_total.toLocaleString()}) by Δ ={' '}
                        {selectedWard.census_population_male +
                          selectedWard.census_population_female -
                          selectedWard.census_population_total}
                        .
                      </div>
                      <div style={{ marginTop: '0.3rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Flag: <code>WARN_DEMOGRAPHIC_SUM_MISMATCH</code> • Preserved verbatim per statutory data governance rules.
                      </div>
                    </div>
                  )}

                  {/* Ward Demographics Grid */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, 1fr)',
                      gap: '0.75rem',
                      background: 'var(--bg-primary)',
                      padding: '0.75rem',
                      borderRadius: 'var(--radius-md)',
                      textAlign: 'center',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Total Population</div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                        {selectedWard.census_population_total.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Male Population</div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 700, color: '#38bdf8' }}>
                        {selectedWard.census_population_male.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Female Population</div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 700, color: '#f472b6' }}>
                        {selectedWard.census_population_female.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Administrative & Geographic Metadata */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: '0.75rem',
                      fontSize: '0.825rem',
                    }}
                  >
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Assembly Constituency:</span>
                      <div style={{ fontWeight: 600 }}>
                        AC {selectedWard.assembly_constituency_number} — {selectedWard.assembly_constituency_name_en}
                      </div>
                      <div style={{ color: 'var(--brand-primary)', fontSize: '0.8rem' }}>
                        {selectedWard.assembly_constituency_name_kn}
                      </div>
                    </div>

                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Zone & Division:</span>
                      <div style={{ fontWeight: 600 }}>
                        {selectedWard.zone_name || 'Central Zone'} ({selectedWard.zone_code || 'NZ'})
                      </div>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                        Div: {selectedWard.returning_officer_division || 'RO-Central'}
                      </div>
                    </div>

                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Centroid Coordinates:</span>
                      <div style={{ fontFamily: 'var(--font-mono)' }}>
                        {Number(selectedWard.center_latitude).toFixed(5)}° N, {Number(selectedWard.center_longitude).toFixed(5)}° E
                      </div>
                    </div>

                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Feature Provenance:</span>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        ID: {selectedWard.source_feature_id}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="card" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                  <span style={{ fontSize: '2rem' }}>👈</span>
                  <p style={{ marginTop: '0.5rem' }}>Select a ward from the map or directory to inspect official statutory details.</p>
                </div>
              )}

              {/* Ward Search & Directory Filter */}
              <div className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 className="card-title" style={{ margin: 0, fontSize: '1rem' }}>
                    📋 Statutory Ward Directory (63 Wards)
                  </h3>
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    Showing {filteredWards.length} of {wards.length}
                  </span>
                </div>

                {/* Filter and Search controls */}
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <input
                    type="search"
                    placeholder="Search by #, English, ಕನ್ನಡ, or AC..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    style={{
                      flex: 1,
                      minWidth: '180px',
                      padding: '0.45rem 0.75rem',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.85rem',
                    }}
                    aria-label="Filter wards by number, name, or constituency"
                  />

                  <select
                    value={filterQuality}
                    onChange={(e) => setFilterQuality(e.target.value as any)}
                    style={{
                      padding: '0.45rem 0.75rem',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.85rem',
                    }}
                    aria-label="Filter by data quality status"
                  >
                    <option value="ALL">All Quality (63)</option>
                    <option value="VERIFIED">Verified Only (53)</option>
                    <option value="WARNING">Warnings Only (10)</option>
                  </select>
                </div>

                {/* Scrollable Ward List Table */}
                <div
                  style={{
                    maxHeight: '280px',
                    overflowY: 'auto',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                  }}
                >
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr
                        style={{
                          background: 'var(--bg-surface-elevated)',
                          textAlign: 'left',
                          borderBottom: '1px solid var(--border-default)',
                          position: 'sticky',
                          top: 0,
                          zIndex: 1,
                        }}
                      >
                        <th style={{ padding: '0.5rem 0.6rem', width: '45px' }}>Ward</th>
                        <th style={{ padding: '0.5rem 0.6rem' }}>Official Name (EN / KN)</th>
                        <th style={{ padding: '0.5rem 0.6rem', textAlign: 'right' }}>Population</th>
                        <th style={{ padding: '0.5rem 0.6rem', textAlign: 'center', width: '90px' }}>Quality</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredWards.map((w) => {
                        const isSelected = selectedWardNumber === w.source_ward_number;
                        const isWarning = w.data_quality_status === 'WARNING_ARITHMETIC_MISMATCH';

                        return (
                          <tr
                            key={`ward-row-${w.source_ward_number}`}
                            onClick={() => setSelectedWardNumber(w.source_ward_number)}
                            onMouseEnter={() => setHoveredWardNumber(w.source_ward_number)}
                            onMouseLeave={() => setHoveredWardNumber(null)}
                            style={{
                              borderBottom: '1px solid var(--border-subtle)',
                              cursor: 'pointer',
                              background: isSelected
                                ? 'var(--brand-primary-light)'
                                : undefined,
                              transition: 'background 100ms ease',
                            }}
                          >
                            <td style={{ padding: '0.45rem 0.6rem', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                              #{w.source_ward_number}
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem' }}>
                              <div style={{ fontWeight: 600 }}>{w.ward_name_en}</div>
                              <div style={{ color: 'var(--brand-primary)', fontSize: '0.75rem' }}>{w.ward_name_kn}</div>
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem', textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                              {w.census_population_total.toLocaleString()}
                            </td>
                            <td style={{ padding: '0.45rem 0.6rem', textAlign: 'center' }}>
                              {isWarning ? (
                                <span className="badge badge-stale" style={{ fontSize: '0.65rem', padding: '0.15rem 0.35rem' }}>
                                  Mismatch
                                </span>
                              ) : (
                                <span className="badge badge-current" style={{ fontSize: '0.65rem', padding: '0.15rem 0.35rem' }}>
                                  Verified
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredWards.length === 0 && (
                        <tr>
                          <td colSpan={4} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                            No wards found matching &quot;{searchQuery}&quot;
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default MunicipalReferenceScreen;

