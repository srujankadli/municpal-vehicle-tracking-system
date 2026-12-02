import React, { useState, useEffect } from 'react';
import { apiClient } from '../../../api/client';
import type { ComplianceInspectionRecord, InspectionOutcome } from '../../../types/api.types';
import { formatDate } from '../../../utils/formatters';

interface InspectionHistoryViewProps {
  onRefreshTrigger?: number;
}

export const InspectionHistoryView: React.FC<InspectionHistoryViewProps> = ({ onRefreshTrigger = 0 }) => {
  const [inspections, setInspections] = useState<ComplianceInspectionRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filterOutcome, setFilterOutcome] = useState<string>('ALL');
  const [selectedInspection, setSelectedInspection] = useState<ComplianceInspectionRecord | null>(null);

  const fetchHistory = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getDriverComplianceInspections({
        limit: 50,
      });
      setInspections(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load inspection history.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, [onRefreshTrigger]);

  const filteredInspections = inspections.filter((ins) => {
    if (filterOutcome === 'ALL') return true;
    return ins.inspectionOutcome === filterOutcome;
  });

  const getOutcomeBadge = (outcome: InspectionOutcome) => {
    switch (outcome) {
      case 'COMPLIANT':
        return <span className="badge badge-paid" style={{ backgroundColor: '#10b981', color: '#fff' }}>✅ Segregated (Compliant)</span>;
      case 'MIXED_WASTE':
        return <span className="badge badge-partial" style={{ backgroundColor: '#f59e0b', color: '#111827', fontWeight: 600 }}>⚠️ Option A: Mixed Waste Collected</span>;
      case 'UNSAFE_HAZARDOUS':
        return <span className="badge badge-secondary" style={{ backgroundColor: '#ef4444', color: '#fff', fontWeight: 600 }}>⛔ Refused: Safety Hazard</span>;
      case 'INACCESSIBLE':
        return <span className="badge badge-secondary" style={{ backgroundColor: '#6b7280', color: '#fff' }}>🔒 Inaccessible</span>;
      default:
        return <span className="badge badge-secondary">{outcome}</span>;
    }
  };

  const getWorkflowBadge = (status?: string | null, decision?: string | null) => {
    if (!status) return null;
    if (decision === 'ACCEPTED' || status === 'CONFIRMED' || decision === 'ISSUE_WARNING' || decision === 'RECOMMEND_PENALTY') {
      return <span className="badge badge-paid" style={{ fontSize: '0.75rem' }}>Supervisor Confirmed</span>;
    }
    if (decision === 'DISMISSED' || status === 'REJECTED' || decision === 'DISMISS') {
      return <span className="badge badge-secondary" style={{ fontSize: '0.75rem', backgroundColor: '#9ca3af' }}>Supervisor Dismissed</span>;
    }
    if (status === 'PENDING_REVIEW') {
      return <span className="badge badge-info" style={{ fontSize: '0.75rem' }}>Pending Supervisor Review</span>;
    }
    return <span className="badge badge-secondary" style={{ fontSize: '0.75rem' }}>{status}</span>;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Header & Refresh */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1.15rem' }}>
            Compliance Inspection Logs / ಪರಿಶೀಲನೆ ಇತಿಹಾಸ
          </h3>
          <p style={{ margin: '0.25rem 0 0', fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
            Immutable records of household waste segregation assessments conducted by your crew.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={fetchHistory}
          disabled={isLoading}
          style={{ padding: '0.4rem 0.85rem', fontSize: '0.85rem' }}
        >
          {isLoading ? 'Refreshing...' : '🔄 Refresh / ನವೀಕರಿಸಿ'}
        </button>
      </div>

      {/* Immutability Notice Banner */}
      <div
        style={{
          padding: '0.75rem 1rem',
          backgroundColor: 'rgba(59, 130, 246, 0.08)',
          borderRadius: '8px',
          border: '1px solid rgba(59, 130, 246, 0.25)',
          fontSize: '0.82rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.6rem',
        }}
      >
        <span>🛡️</span>
        <div>
          <strong>Immutable Evidence Engine:</strong> Submitted inspections cannot be modified or deleted by drivers.
          Municipal supervisors review all Option A reports and hazard refusals.
        </div>
      </div>

      {/* Filter Chips */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', marginRight: '0.25rem' }}>
          Filter / ಫಿಲ್ಟರ್:
        </span>
        {[
          { id: 'ALL', label: `All (${inspections.length})` },
          { id: 'COMPLIANT', label: `Compliant (${inspections.filter((i) => i.inspectionOutcome === 'COMPLIANT').length})` },
          { id: 'MIXED_WASTE', label: `Option A Mixed (${inspections.filter((i) => i.inspectionOutcome === 'MIXED_WASTE').length})` },
          { id: 'UNSAFE_HAZARDOUS', label: `Hazard Refusals (${inspections.filter((i) => i.inspectionOutcome === 'UNSAFE_HAZARDOUS').length})` },
          { id: 'INACCESSIBLE', label: `Inaccessible (${inspections.filter((i) => i.inspectionOutcome === 'INACCESSIBLE').length})` },
        ].map((chip) => (
          <button
            key={chip.id}
            type="button"
            className={`btn ${filterOutcome === chip.id ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '0.3rem 0.75rem', fontSize: '0.8rem', borderRadius: '16px' }}
            onClick={() => setFilterOutcome(chip.id)}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert alert-danger" style={{ margin: 0 }}>
          ⚠️ {error}
        </div>
      )}

      {/* Table or Empty State */}
      {isLoading ? (
        <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-secondary)' }}>
          Loading inspection records...
        </div>
      ) : filteredInspections.length === 0 ? (
        <div
          className="card"
          style={{
            padding: '2.5rem 1.5rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-subtle, #f9fafb)',
            border: '1px dashed var(--border-subtle)',
          }}
        >
          <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>📋</div>
          <h4 style={{ margin: '0 0 0.5rem' }}>No Inspection Records Found</h4>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)', maxWidth: '480px', marginInline: 'auto' }}>
            No compliance inspections have been recorded matching this filter.
            When you conduct segregation checks at assigned stops, the logs and receipts will appear here.
          </p>
          <p style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
            ಯಾವುದೇ ತಪಾಸಣೆ ದಾಖಲೆಗಳು ಕಂಡುಬಂದಿಲ್ಲ. ಸಂಗ್ರಹಣಾ ಸ್ಥಳಗಳಲ್ಲಿ ನೀವು ತಪಾಸಣೆ ನಡೆಸಿದ ನಂತರ ವಿವರಗಳು ಇಲ್ಲಿ ಕಾಣಿಸುತ್ತವೆ.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {filteredInspections.map((ins) => {
            const isRefusal = ins.inspectionOutcome === 'UNSAFE_HAZARDOUS';
            const isMixed = ins.inspectionOutcome === 'MIXED_WASTE';
            const wasWasteCollected = ins.wasteCollected;
            const obs = ins.driverNotes || ins.driverObservations;

            return (
              <div
                key={ins.id}
                className="card"
                style={{
                  padding: '1rem 1.25rem',
                  borderLeft: `4px solid ${
                    ins.inspectionOutcome === 'COMPLIANT'
                      ? '#10b981'
                      : isMixed
                      ? '#f59e0b'
                      : isRefusal
                      ? '#ef4444'
                      : '#6b7280'
                  }`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                        Household: {ins.householdIdentifier || ins.householdId.slice(0, 8)}
                      </span>
                      {ins.unitNumber && (
                        <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                          (Unit {ins.unitNumber})
                        </span>
                      )}
                      {getOutcomeBadge(ins.inspectionOutcome)}
                      {getWorkflowBadge(ins.workflowStatus, ins.supervisorDecision)}
                    </div>

                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                      🕒 {ins.inspectionTimestampLocal || formatDate(ins.inspectionTimestamp)}
                      {' • '}
                      <span>
                        Waste Collected:{' '}
                        <strong>
                          {wasWasteCollected ? '✅ YES (Cleared into truck)' : '⛔ NO (Left on site)'}
                        </strong>
                      </span>
                    </div>

                    {ins.safetyHazardCategory && ins.safetyHazardCategory !== 'NONE' && (
                      <div style={{ marginTop: '0.35rem', fontSize: '0.82rem', color: '#b91c1c', fontWeight: 600 }}>
                        ⚠️ Safety Hazard Category: {ins.safetyHazardCategory}
                      </div>
                    )}

                    {obs && (
                      <div
                        style={{
                          marginTop: '0.5rem',
                          padding: '0.4rem 0.6rem',
                          backgroundColor: 'var(--bg-subtle, #f3f4f6)',
                          borderRadius: '4px',
                          fontSize: '0.82rem',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <strong>Notes:</strong> {obs}
                      </div>
                    )}
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}
                      onClick={() => setSelectedInspection(ins)}
                    >
                      View Details 🔍
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inspection Detail Modal */}
      {selectedInspection && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedInspection(null);
          }}
        >
          <div
            className="card"
            style={{
              maxWidth: '540px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.5rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem' }}>
                Inspection Details / ತಪಾಸಣೆ ವಿವರಗಳು
              </h3>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: '0.25rem 0.6rem', fontSize: '0.85rem' }}
                onClick={() => setSelectedInspection(null)}
              >
                ✕ Close
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.875rem' }}>
              <div style={{ padding: '0.75rem', backgroundColor: 'var(--bg-subtle, #f3f4f6)', borderRadius: '6px' }}>
                <div><strong>Inspection ID:</strong> <code>{selectedInspection.id}</code></div>
                <div><strong>Household Reference:</strong> {selectedInspection.householdIdentifier || selectedInspection.householdId}</div>
                {selectedInspection.unitNumber && <div><strong>Unit Number:</strong> {selectedInspection.unitNumber}</div>}
                <div><strong>Timestamp (Kolkata):</strong> {selectedInspection.inspectionTimestampLocal || formatDate(selectedInspection.inspectionTimestamp)}</div>
              </div>

              <div>
                <strong>Outcome:</strong>
                <div style={{ marginTop: '0.25rem' }}>{getOutcomeBadge(selectedInspection.inspectionOutcome)}</div>
              </div>

              <div>
                <strong>Collection Action:</strong>
                <div style={{ marginTop: '0.25rem', fontWeight: 600 }}>
                  {selectedInspection.wasteCollected
                    ? '✅ Collected: Driver lifted and emptied household waste into vehicle compactor.'
                    : '⛔ Refused: Waste was not collected due to unsafe conditions or inaccessible premises.'}
                </div>
              </div>

              {selectedInspection.safetyHazardCategory && selectedInspection.safetyHazardCategory !== 'NONE' && (
                <div style={{ color: '#b91c1c' }}>
                  <strong>Hazard Classification:</strong> {selectedInspection.safetyHazardCategory}
                </div>
              )}

              {(selectedInspection.driverNotes || selectedInspection.driverObservations) && (
                <div>
                  <strong>Driver Observations:</strong>
                  <p style={{ margin: '0.25rem 0 0', whiteSpace: 'pre-wrap', backgroundColor: 'var(--bg-subtle, #f3f4f6)', padding: '0.5rem', borderRadius: '4px' }}>
                    {selectedInspection.driverNotes || selectedInspection.driverObservations}
                  </p>
                </div>
              )}

              {selectedInspection.violationReportId && (
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '0.75rem' }}>
                  <div style={{ fontWeight: 600, color: 'var(--brand-primary)', marginBottom: '0.25rem' }}>
                    Linked Violation Report
                  </div>
                  <div><strong>Report ID:</strong> <code>{selectedInspection.violationReportId}</code></div>
                  {selectedInspection.workflowStatus && (
                    <div style={{ marginTop: '0.25rem' }}>
                      <strong>Review Status:</strong> {getWorkflowBadge(selectedInspection.workflowStatus, selectedInspection.supervisorDecision)}
                    </div>
                  )}
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.4rem', marginBottom: 0 }}>
                    ℹ️ Municipal supervisors review violation reports. Fines are never determined or handled by drivers.
                  </p>
                </div>
              )}
            </div>

            <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setSelectedInspection(null)}
              >
                Close / ಮುಚ್ಚಿ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
