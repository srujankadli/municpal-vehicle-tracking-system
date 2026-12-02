import React, { useState, useMemo } from 'react';
import type { DriverAssignedStop } from '../../../types/api.types';
import { formatDate } from '../../../utils/formatters';

interface AssignedStopsViewProps {
  stops: DriverAssignedStop[];
  isLoading: boolean;
  onRefresh: () => void;
  onInspectStop: (stop: DriverAssignedStop) => void;
}

export const AssignedStopsView: React.FC<AssignedStopsViewProps> = ({
  stops,
  isLoading,
  onRefresh,
  onInspectStop,
}) => {
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'PENDING' | 'COMPLETED'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredStops = useMemo(() => {
    return stops.filter((stop) => {
      // Status filter
      if (filterStatus === 'PENDING' && stop.status === 'RECORDED') return false;
      if (filterStatus === 'COMPLETED' && stop.status !== 'RECORDED') return false;

      // Search query filter
      if (searchQuery.trim().length > 0) {
        const q = searchQuery.toLowerCase();
        const matchesIdentifier = stop.propertyIdentifier?.toLowerCase().includes(q);
        const matchesAddress = stop.addressLine?.toLowerCase().includes(q);
        const matchesLocality = stop.localityName?.toLowerCase().includes(q);
        const matchesWard = stop.wardNumber?.toLowerCase().includes(q) || stop.wardName?.toLowerCase().includes(q);
        return Boolean(matchesIdentifier || matchesAddress || matchesLocality || matchesWard);
      }

      return true;
    });
  }, [stops, filterStatus, searchQuery]);

  return (
    <div className="assigned-stops-view" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Header & Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.25rem', margin: 0, color: 'var(--text-primary)' }}>
            ನಿಯೋಜಿತ ಮಾರ್ಗ ನಿಲುಗಡೆಗಳು (Assigned Route Stops)
          </h2>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            ದಿನಾಂಕ / Date: <strong>{formatDate(new Date().toISOString().slice(0, 10))}</strong> • ಒಟ್ಟು / Total: {stops.length} ನಿಲುಗಡೆಗಳು
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onRefresh}
          disabled={isLoading}
          style={{ minHeight: '38px', padding: '0.35rem 0.85rem' }}
        >
          {isLoading ? '⌛ ನವೀಕರಿಸಲಾಗುತ್ತಿದೆ...' : '🔄 ನವೀಕರಿಸಿ / Refresh'}
        </button>
      </div>

      {/* Filter and Search Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          padding: '0.75rem',
          backgroundColor: 'var(--bg-secondary)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-default)',
        }}
      >
        {/* Status Filters */}
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }} role="group" aria-label="Filter stops by status">
          <button
            type="button"
            className={`btn btn-sm ${filterStatus === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilterStatus('ALL')}
            style={{ minHeight: '36px' }}
          >
            ಎಲ್ಲಾ / All ({stops.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${filterStatus === 'PENDING' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilterStatus('PENDING')}
            style={{ minHeight: '36px' }}
          >
            ಬಾಕಿ / Pending ({stops.filter((s) => s.status !== 'RECORDED').length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${filterStatus === 'COMPLETED' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilterStatus('COMPLETED')}
            style={{ minHeight: '36px' }}
          >
            ಪೂರ್ಣ / Completed ({stops.filter((s) => s.status === 'RECORDED').length})
          </button>
        </div>

        {/* Search Input */}
        <div style={{ flex: '1 1 240px', minWidth: '200px' }}>
          <input
            type="text"
            className="input"
            placeholder="🔍 ಆಸ್ತಿ ಸಂಖ್ಯೆ, ವಿಳಾಸ ಹುಡುಕಿ (Search property, address)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ width: '100%', minHeight: '36px', fontSize: '0.875rem' }}
            aria-label="Search assigned stops"
          />
        </div>
      </div>

      {/* Stops Grid / List */}
      {stops.length === 0 ? (
        <div className="card text-center" style={{ padding: '3.5rem 1rem' }}>
          <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }} aria-hidden="true">🚛</div>
          <h3 style={{ margin: 0, color: 'var(--text-primary)', fontSize: '1.2rem' }}>
            ಇಂದು ಯಾವುದೇ ಸಂಗ್ರಹ ನಿಲುಗಡೆಗಳು ನಿಯೋಜಿತವಾಗಿಲ್ಲ
          </h3>
          <p style={{ color: 'var(--text-secondary)', maxWidth: '440px', margin: '0.5rem auto 0 auto', fontSize: '0.9rem' }}>
            No assigned collection stops today. You do not have an active collection route or vehicle shift assigned in this municipality.
          </p>
        </div>
      ) : filteredStops.length === 0 ? (
        <div className="card text-center" style={{ padding: '2.5rem 1rem' }}>
          <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }} aria-hidden="true">🔍</div>
          <h4 style={{ margin: 0, color: 'var(--text-primary)' }}>ಯಾವುದೇ ನಿಲುಗಡೆಗಳು ಕಂಡುಬಂದಿಲ್ಲ</h4>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
            No stops match the current filter or search criteria.
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setFilterStatus('ALL');
              setSearchQuery('');
            }}
            style={{ marginTop: '0.5rem' }}
          >
            ಫಿಲ್ಟರ್ ತೆರವುಗೊಳಿಸಿ / Clear Filters
          </button>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
            gap: '1rem',
          }}
        >
          {filteredStops.map((stop) => {
            const isCompleted = stop.status === 'RECORDED';

            return (
              <div
                key={stop.propertyId}
                className="card"
                style={{
                  padding: '1.25rem',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '0.85rem',
                  borderLeft: isCompleted
                    ? stop.lastOutcome === 'COLLECTED'
                      ? '5px solid var(--status-live-text)'
                      : stop.lastOutcome === 'INACCESSIBLE'
                      ? '5px solid var(--status-stale-border)'
                      : '5px solid var(--status-danger-border)'
                    : '5px solid var(--brand-primary)',
                  backgroundColor: isCompleted ? 'rgba(0, 0, 0, 0.03)' : 'var(--bg-surface)',
                }}
              >
                <div>
                  {/* Top Bar: Identifier & Status Badge */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                    <div>
                      <div className="mono" style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                        {stop.propertyIdentifier}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        {stop.propertyType || 'RESIDENTIAL'}
                      </div>
                    </div>

                    {isCompleted ? (
                      <span
                        className={`badge ${
                          stop.lastOutcome === 'COLLECTED'
                            ? 'badge-paid'
                            : stop.lastOutcome === 'INACCESSIBLE'
                            ? 'badge-warning'
                            : 'badge-danger'
                        }`}
                        style={{ fontSize: '0.75rem', fontWeight: 700 }}
                      >
                        {stop.lastOutcome === 'COLLECTED'
                          ? '✓ ಸಂಗ್ರಹಿಸಲಾಗಿದೆ / COLLECTED'
                          : stop.lastOutcome === 'INACCESSIBLE'
                          ? '🔒 ತಲುಪಲಾಗಿಲ್ಲ / INACCESSIBLE'
                          : stop.lastOutcome}
                      </span>
                    ) : (
                      <span className="badge badge-unpaid" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                        ⏳ ಬಾಕಿ / PENDING
                      </span>
                    )}
                  </div>

                  {/* Address and Ward */}
                  <div style={{ marginTop: '0.5rem', fontSize: '0.9rem', color: 'var(--text-primary)', fontWeight: 500 }}>
                    📍 {stop.addressLine}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                    ವಲಯ / Locality: <strong>{stop.localityName}</strong>
                    {stop.wardNumber && ` • ವಾರ್ಡ್ / Ward ${stop.wardNumber} ${stop.wardName || ''}`}
                  </div>

                  {/* Operational Stream & Route Info */}
                  <div
                    style={{
                      background: 'var(--bg-secondary)',
                      padding: '0.6rem 0.75rem',
                      borderRadius: 'var(--radius-sm)',
                      marginTop: '0.75rem',
                      fontSize: '0.8rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.25rem',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      🗑️ ಕಸದ ಪ್ರಕಾರ (Stream): <strong>{stop.wasteCategory || 'MIXED'}</strong>
                    </div>
                    <div>
                      🛣️ ಮಾರ್ಗ (Route): <strong>{stop.routeName || 'Standard Locality Route'}</strong>
                    </div>
                    {stop.vehicleRegistration && (
                      <div>
                        🚛 ವಾಹನ (Vehicle): <strong>{stop.vehicleRegistration}</strong>
                      </div>
                    )}
                    {stop.lastExceptionReason && (
                      <div style={{ color: 'var(--status-danger-text)', fontWeight: 600, marginTop: '0.25rem' }}>
                        ⚠️ Exception: {stop.lastExceptionReason.replace(/_/g, ' ')}
                      </div>
                    )}
                    {stop.notes && (
                      <div style={{ fontStyle: 'italic', color: 'var(--text-muted)' }}>
                        "{stop.notes}"
                      </div>
                    )}
                  </div>
                </div>

                {/* Primary Field Action Button */}
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '0.75rem', textAlign: 'right' }}>
                  <button
                    type="button"
                    className={`btn ${isCompleted ? 'btn-secondary' : 'btn-primary'}`}
                    onClick={() => onInspectStop(stop)}
                    style={{
                      width: '100%',
                      minHeight: '44px',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      gap: '0.5rem',
                      fontWeight: 600,
                      fontSize: '0.9rem',
                    }}
                  >
                    <span>🔍</span>
                    <span>
                      {isCompleted
                        ? 'ಮರುಪರಿಶೀಲನೆ / Re-inspect Stop'
                        : 'ಕಸ ಪರಿಶೀಲನೆ ಮತ್ತು ಸಂಗ್ರಹ / Inspect & Collect'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

