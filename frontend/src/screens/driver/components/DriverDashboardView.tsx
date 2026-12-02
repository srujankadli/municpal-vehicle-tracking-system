import React from 'react';
import type {
  DriverProfileDetail,
  DriverAssignedStop,
  ComplianceInspectionRecord,
} from '../../../types/api.types';

interface DriverDashboardViewProps {
  driverProfile: DriverProfileDetail | null;
  stops: DriverAssignedStop[];
  inspections: ComplianceInspectionRecord[];
  isOnline: boolean;
  lastSyncTime: string | null;
  onRefresh: () => void;
  onNavigateToStops: () => void;
  onNavigateToHistory: () => void;
}

export const DriverDashboardView: React.FC<DriverDashboardViewProps> = ({
  driverProfile,
  stops,
  inspections,
  isOnline,
  lastSyncTime,
  onRefresh,
  onNavigateToStops,
  onNavigateToHistory,
}) => {
  const currentShift = driverProfile?.currentShift;
  const completedStops = stops.filter((s) => s.status === 'RECORDED').length;
  const remainingStops = Math.max(0, stops.length - completedStops);

  // Compliance metrics from verified records
  const pendingViolations = inspections.filter(
    (i) => i.workflowStatus === 'PENDING_REVIEW' || i.inspectionOutcome === 'MIXED_WASTE'
  ).length;

  const safetyIncidents = inspections.filter(
    (i) => i.inspectionOutcome === 'UNSAFE_HAZARDOUS'
  ).length;

  return (
    <div className="driver-dashboard-view" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Network & Sync Status Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          padding: '0.75rem 1rem',
          backgroundColor: 'var(--bg-secondary)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-default)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>
          <span
            style={{
              display: 'inline-block',
              width: '10px',
              height: '10px',
              borderRadius: '50%',
              backgroundColor: isOnline ? 'var(--status-live-text)' : 'var(--status-danger-text)',
              boxShadow: isOnline ? '0 0 8px var(--status-live-text)' : 'none',
            }}
            aria-hidden="true"
          />
          <span style={{ fontWeight: 600, color: isOnline ? 'var(--status-live-text)' : 'var(--status-danger-text)' }}>
            {isOnline ? 'ಆನ್‌ಲೈನ್ / Online (ಕ್ಷೇತ್ರ ಸಂಪರ್ಕ ಸಕ್ರಿಯ)' : 'ಆಫ್‌ಲೈನ್ / Offline (ಸಂಪರ್ಕ ಕಡಿತಗೊಂಡಿದೆ)'}
          </span>
          {lastSyncTime && (
            <span style={{ color: 'var(--text-muted)' }}>
              • ಕೊನೆಯ ನವೀಕರಣ / Last Sync: {lastSyncTime}
            </span>
          )}
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onRefresh}
          style={{ minHeight: '36px', padding: '0.25rem 0.75rem' }}
          aria-label="Refresh dashboard data"
        >
          🔄 ನವೀಕರಿಸಿ / Refresh
        </button>
      </div>

      {/* Driver Operational Shift Banner */}
      {currentShift ? (
        <div
          className="card"
          style={{
            padding: '1.25rem',
            borderLeft: '4px solid var(--brand-primary)',
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(2, 132, 199, 0.05))',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <span style={{ fontSize: '1.5rem' }} aria-hidden="true">🚛</span>
                <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text-primary)' }}>
                  ಇಂದಿನ ನಿಯೋಜಿತ ವಾಹನ ಮತ್ತು ಮಾರ್ಗ (Today's Assigned Route)
                </h3>
                <span className={`badge ${currentShift.shiftStatus === 'ACTIVE' ? 'badge-paid' : 'badge-unpaid'}`}>
                  {currentShift.shiftStatus === 'ACTIVE' ? 'ಸಕ್ರಿಯ ಪಾಳಿ / ACTIVE SHIFT' : currentShift.shiftStatus}
                </span>
              </div>
              <p style={{ margin: '0.25rem 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                ವಾಹನ / Vehicle: <strong>{currentShift.vehicleRegistration}</strong> ({currentShift.vehicleLabel || 'Tipper Auto'}) • 
                ವಲಯ / Locality: <strong>{currentShift.localityName}</strong>
              </p>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>ಸಂಗ್ರಹ ಪ್ರಗತಿ / Collection Progress</div>
              <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
                {completedStops} / {stops.length} <span style={{ fontSize: '0.9rem', fontWeight: 500 }}>ನಿಲುಗಡೆಗಳು (stops)</span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div
          className="card"
          style={{
            padding: '1.25rem',
            borderLeft: '4px solid var(--border-default)',
            background: 'var(--bg-secondary)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <span style={{ fontSize: '1.5rem' }} aria-hidden="true">ℹ️</span>
            <div>
              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                ಯಾವುದೇ ಸಕ್ರಿಯ ವಾಹನ ಪಾಳಿ ನಿಯೋಜಿತವಾಗಿಲ್ಲ (No Active Vehicle Shift Assigned)
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                ಇಂದಿನ ಸಂಗ್ರಹ ಪಾಳಿಗಾಗಿ ನಿಮ್ಮ ಫೀಲ್ಡ್ ಸೂಪರ್‌ವೈಸರ್ ಅವರನ್ನು ಸಂಪರ್ಕಿಸಿ. (Contact your field supervisor for today's vehicle dispatch.)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* KPI Overview Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: '1rem',
        }}
      >
        {/* Total Assigned Stops */}
        <div
          className="card"
          style={{
            padding: '1rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-surface)',
            borderTop: '3px solid var(--brand-secondary)',
          }}
        >
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
            ಒಟ್ಟು ನಿಲುಗಡೆಗಳು / Total Stops
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--brand-secondary)' }}>
            {stops.length}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>ನಿಯೋಜಿತ ಮನೆಗಳು/ಆಸ್ತಿಗಳು</div>
        </div>

        {/* Completed Stops */}
        <div
          className="card"
          style={{
            padding: '1rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-surface)',
            borderTop: '3px solid var(--brand-primary)',
          }}
        >
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
            ಪೂರ್ಣಗೊಂಡಿದೆ / Completed
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
            {completedStops}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--status-live-text)' }}>
            {stops.length > 0 ? `${Math.round((completedStops / stops.length) * 100)}% ಪ್ರಗತಿ` : '0%'}
          </div>
        </div>

        {/* Remaining Stops */}
        <div
          className="card"
          style={{
            padding: '1rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-surface)',
            borderTop: '3px solid var(--status-stale-border)',
          }}
        >
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
            ಬಾಕಿ ನಿಲುಗಡೆಗಳು / Remaining
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--status-stale-text)' }}>
            {remainingStops}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>ಸಂಗ್ರಹ ಬಾಕಿ ಇದೆ</div>
        </div>

        {/* Inspections Recorded */}
        <div
          className="card"
          style={{
            padding: '1rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-surface)',
            borderTop: '3px solid #8b5cf6',
          }}
        >
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
            ದಾಖಲಾದ ಪರಿಶೀಲನೆಗಳು / Inspections
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#a78bfa' }}>
            {inspections.length}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>ವಿಂಗಡಣೆ ತಪಾಸಣೆಗಳು</div>
        </div>

        {/* Pending Violation Reports */}
        <div
          className="card"
          style={{
            padding: '1rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-surface)',
            borderTop: '3px solid #f59e0b',
          }}
        >
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
            ಮಿಶ್ರ ಕಸ ವರದಿಗಳು / Option A Reports
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#fbbf24' }}>
            {pendingViolations}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>ಕಸ ಸಂಗ್ರಹಿಸಿ ವರದಿ ಮಾಡಲಾಗಿದೆ</div>
        </div>

        {/* Safety Incidents */}
        <div
          className="card"
          style={{
            padding: '1rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-surface)',
            borderTop: '3px solid var(--status-danger-border)',
          }}
        >
          <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
            ಅಪಾಯಕಾರಿ ನಿರಾಕರಣೆ / Safety Refusals
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--status-danger-text)' }}>
            {safetyIncidents}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--status-danger-text)' }}>ಮುಟ್ಟದೆ ನಿರಾಕರಿಸಲಾಗಿದೆ</div>
        </div>
      </div>

      {/* Action Banner for Field Workflow */}
      <div
        className="card"
        style={{
          padding: '1.25rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1rem',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
        }}
      >
        <div>
          <h4 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>
            ಮಾರ್ಗ ಸಂಗ್ರಹ ಮತ್ತು ಕಸ ವಿಂಗಡಣೆ ಪರಿಶೀಲನೆ (Route Collection & Compliance)
          </h4>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            ಪ್ರತಿಯೊಂದು ಮನೆಯ ಕಸ ವಿಂಗಡಣೆಯನ್ನು ಪರಿಶೀಲಿಸಿ. ಮಿಶ್ರ ಕಸವನ್ನು ಸಂಗ್ರಹಿಸಿ ವರದಿ ಮಾಡಿ (Option A). ಅಪಾಯಕಾರಿ ಕಸವನ್ನು ನಿರಾಕರಿಸಿ.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onNavigateToStops}
            style={{ minHeight: '44px', padding: '0.5rem 1.25rem', fontWeight: 600 }}
          >
            🚛 ನಿಲುಗಡೆಗಳ ಪಟ್ಟಿ / View Route Stops
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onNavigateToHistory}
            style={{ minHeight: '44px', padding: '0.5rem 1.25rem' }}
          >
            📜 ಪರಿಶೀಲನೆ ಇತಿಹಾಸ / Inspection History
          </button>
        </div>
      </div>
    </div>
  );
};

