import React, { useState, useEffect, useRef } from 'react';
import { apiClient } from '../../../api/client';
import type {
  DriverAssignedStop,
  HouseholdRecord,
  ProvisionalViolationCategory,
  InspectionOutcome,
  SafetyHazardCategory,
  CreateInspectionResponse,
} from '../../../types/api.types';

interface InspectionWorkflowModalProps {
  stop: DriverAssignedStop;
  categories: ProvisionalViolationCategory[];
  onClose: () => void;
  onSuccess: () => void;
}

export const InspectionWorkflowModal: React.FC<InspectionWorkflowModalProps> = ({
  stop,
  categories,
  onClose,
  onSuccess,
}) => {
  // Household Selection
  const [households, setHouseholds] = useState<HouseholdRecord[]>([]);
  const [selectedHouseholdId, setSelectedHouseholdId] = useState<string>('');
  const [isLoadingHouseholds, setIsLoadingHouseholds] = useState<boolean>(true);
  const [householdError, setHouseholdError] = useState<string | null>(null);

  // Inspection Form State
  const [outcome, setOutcome] = useState<InspectionOutcome>('COMPLIANT');
  const [violationCategory, setViolationCategory] = useState<string>('MIXED_DRY_WET');
  const [safetyHazard, setSafetyHazard] = useState<SafetyHazardCategory>('BIO_MEDICAL');
  const [driverNotes, setDriverNotes] = useState<string>('');

  // Photo Evidence State
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidencePreviewUrl, setEvidencePreviewUrl] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Submission & Network Status
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submissionProgress, setSubmissionProgress] = useState<string>('');
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [submissionSuccess, setSubmissionSuccess] = useState<CreateInspectionResponse['data'] | null>(null);

  // Fetch verified households for this stop's property
  useEffect(() => {
    let isMounted = true;
    async function loadHouseholds() {
      setIsLoadingHouseholds(true);
      setHouseholdError(null);
      try {
        const res = await apiClient.getDriverPropertyHouseholds(stop.propertyId);
        if (isMounted) {
          const list = res.data || [];
          setHouseholds(list);
          if (list.length === 1) {
            setSelectedHouseholdId(list[0].id);
          } else if (list.length > 1) {
            setSelectedHouseholdId(list[0].id);
          }
        }
      } catch (err: any) {
        if (isMounted) {
          setHouseholdError(err.message || 'Failed to load property households.');
        }
      } finally {
        if (isMounted) {
          setIsLoadingHouseholds(false);
        }
      }
    }

    loadHouseholds();
    return () => {
      isMounted = false;
    };
  }, [stop.propertyId]);

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (evidencePreviewUrl) {
        URL.revokeObjectURL(evidencePreviewUrl);
      }
    };
  }, [evidencePreviewUrl]);

  // Keyboard navigation: Escape key closes modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting, onClose]);

  // Handle Photo Evidence File Selection
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setEvidenceError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate size (max 5 MB)
    if (file.size > 5 * 1024 * 1024) {
      setEvidenceError('ಚಿತ್ರದ ಗಾತ್ರವು 5 MB ಗಿಂತ ಕಡಿಮೆಯಿರಬೇಕು (Image size must be less than 5 MB).');
      return;
    }

    // Validate type
    const validMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!validMimes.includes(file.type)) {
      setEvidenceError('ಕೇವಲ JPEG, PNG ಅಥವಾ WebP ಚಿತ್ರಗಳು ಮಾತ್ರ ಅನುಮತಿಸಲಾಗಿದೆ (Only JPEG, PNG, or WebP allowed).');
      return;
    }

    setEvidenceFile(file);
    if (evidencePreviewUrl) {
      URL.revokeObjectURL(evidencePreviewUrl);
    }
    setEvidencePreviewUrl(URL.createObjectURL(file));
  };

  const handleRemovePhoto = () => {
    setEvidenceFile(null);
    if (evidencePreviewUrl) {
      URL.revokeObjectURL(evidencePreviewUrl);
      setEvidencePreviewUrl(null);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Handle Submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    // Validation checks
    if (!selectedHouseholdId) {
      setSubmissionError('ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಬೇಕಾದ ಮನೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ (Please select a household to inspect).');
      return;
    }

    if (outcome === 'MIXED_WASTE') {
      if (!driverNotes.trim() || driverNotes.trim().length < 5) {
        setSubmissionError('ಮಿಶ್ರ ಕಸಕ್ಕಾಗಿ ಕನಿಷ್ಠ 5 ಅಕ್ಷರಗಳ ವಿವರಣೆ ಅಗತ್ಯವಿದೆ (Enter observation notes for mixed waste, min 5 chars).');
        return;
      }
    } else if (outcome === 'UNSAFE_HAZARDOUS') {
      if (!driverNotes.trim() || driverNotes.trim().length < 5) {
        setSubmissionError('ಅಪಾಯಕಾರಿ ತ್ಯಾಜ್ಯಕ್ಕೆ ಸುರಕ್ಷತಾ ವಿವರಣೆ ಕಡ್ಡಾಯವಾಗಿದೆ (Safety hazard explanation is mandatory).');
        return;
      }
    }

    setIsSubmitting(true);
    setSubmissionError(null);
    setSubmissionProgress('ಪರಿಶೀಲನೆ ದಾಖಲಾಗುತ್ತಿದೆ (Recording inspection)...');

    try {
      // 1. Submit compliance inspection
      const payload: any = {
        householdId: selectedHouseholdId,
        vehicleId: stop.vehicleId || undefined,
        inspectionOutcome: outcome,
        driverNotes: driverNotes.trim() || undefined,
      };

      if (outcome === 'MIXED_WASTE') {
        payload.violationCategory = violationCategory;
      } else if (outcome === 'UNSAFE_HAZARDOUS') {
        payload.safetyHazardCategory = safetyHazard;
      }

      const res = await apiClient.createComplianceInspection(payload);
      const resultData = res.data;

      // 2. If photo was selected and violation report was created, upload evidence
      if (evidenceFile && resultData.violationReport?.id) {
        setSubmissionProgress('ಛಾಯಾಚಿತ್ರ ಸಾಕ್ಷ್ಯ ಅಪ್‌ಲೋಡ್ ಆಗುತ್ತಿದೆ (Uploading photo evidence)...');
        const formData = new FormData();
        formData.append('violationReportId', resultData.violationReport.id);
        formData.append('file', evidenceFile);

        await apiClient.uploadComplianceEvidence(formData);
      }

      // Also mark stop outcome in stop logging service if needed
      try {
        await apiClient.recordStopOutcome({
          propertyId: stop.propertyId,
          collectionOutcome: outcome === 'COMPLIANT' || outcome === 'MIXED_WASTE' ? 'COLLECTED' : 'INACCESSIBLE',
          wasteCategory: stop.wasteCategory,
          notes: driverNotes.trim() || `Inspection: ${outcome}`,
        });
      } catch {
        // Non-fatal if stop logging already logged or secondary
      }

      setSubmissionSuccess(resultData);
    } catch (err: any) {
      setSubmissionError(err?.message || 'ಪರಿಶೀಲನೆ ಸಲ್ಲಿಕೆ ವಿಫಲವಾಗಿದೆ (Failed to submit inspection). Please retry.');
    } finally {
      setIsSubmitting(false);
      setSubmissionProgress('');
    }
  };

  return (
    <div
      className="modal-overlay"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(10, 15, 29, 0.85)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '1rem',
        zIndex: 1000,
        overflowY: 'auto',
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspection-modal-title"
    >
      <div
        className="modal-content card"
        style={{
          width: '100%',
          maxWidth: '560px',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '1.5rem',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
          borderRadius: 'var(--radius-lg)',
        }}
      >
        {/* Modal Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
          <div>
            <h3 id="inspection-modal-title" style={{ margin: 0, fontSize: '1.2rem', color: 'var(--text-primary)' }}>
              🔍 ಕಸ ವಿಂಗಡಣೆ ಪರಿಶೀಲನೆ (Waste Inspection)
            </h3>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
              ಆಸ್ತಿ / Property: <strong>{stop.propertyIdentifier}</strong> • {stop.addressLine}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={isSubmitting}
            style={{ minWidth: '36px', height: '36px', padding: 0 }}
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        {/* Success Confirmation View */}
        {submissionSuccess ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', textAlign: 'center', padding: '1rem 0' }}>
            <div style={{ fontSize: '3rem' }} aria-hidden="true">✅</div>
            <h3 style={{ margin: 0, color: 'var(--status-live-text)' }}>
              ಪರಿಶೀಲನೆ ಯಶಸ್ವಿಯಾಗಿ ದಾಖಲಾಗಿದೆ!
            </h3>
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              Inspection successfully recorded and verified.
            </p>

            <div
              style={{
                backgroundColor: 'var(--bg-secondary)',
                padding: '1rem',
                borderRadius: 'var(--radius-md)',
                textAlign: 'left',
                fontSize: '0.85rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <strong>ಫಲಿತಾಂಶ / Outcome:</strong>{' '}
                <span className="badge badge-paid">{submissionSuccess.inspection.inspectionOutcome}</span>
              </div>
              <div>
                <strong>ಕಸ ಸಂಗ್ರಹ / Waste Collected:</strong>{' '}
                {submissionSuccess.inspection.wasteCollected ? '✓ ಹೌದು (Collected)' : '✗ ಇಲ್ಲ (Refused)'}
              </div>
              <div>
                <strong>ಸಮಯ / Timestamp:</strong>{' '}
                {submissionSuccess.inspection.inspectionTimestampLocal}
              </div>
              {submissionSuccess.violationReport && (
                <div style={{ marginTop: '0.25rem', paddingTop: '0.5rem', borderTop: '1px solid var(--border-subtle)' }}>
                  <div><strong>ಉಲ್ಲಂಘನೆ ವರದಿ ID / Report ID:</strong> <code>{submissionSuccess.violationReport.id.slice(0, 13)}...</code></div>
                  <div><strong>ಸ್ಥಿತಿ / Status:</strong> <span className="badge badge-warning">{submissionSuccess.violationReport.workflowStatus}</span></div>
                  <div><strong>ತೀವ್ರತೆ / Severity:</strong> {submissionSuccess.violationReport.severityLevel}</div>
                  {evidenceFile && (
                    <div style={{ color: 'var(--status-live-text)', fontWeight: 600, marginTop: '0.25rem' }}>
                      📷 ಛಾಯಾಚಿತ್ರ ಸಾಕ್ಷ್ಯ ಯಶಸ್ವಿಯಾಗಿ ಜೋಡಿಸಲಾಗಿದೆ (Photo evidence attached)
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onSuccess();
                onClose();
              }}
              style={{ minHeight: '44px', fontWeight: 600, marginTop: '0.5rem' }}
            >
              ಮುಂದಿನ ನಿಲುಗಡೆಗೆ ಮುಂದುವರಿಯಿರಿ / Continue to Next Stop
            </button>
          </div>
        ) : (
          /* Form Content */
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {/* Error Banner */}
            {submissionError && (
              <div className="alert alert-danger" style={{ fontSize: '0.85rem', padding: '0.75rem' }} role="alert">
                ⚠️ {submissionError}
              </div>
            )}

            {/* Step 1: Confirm Target Household */}
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                1. ಮನೆ / ಘಟಕ ದೃಢೀಕರಿಸಿ (Select Household / Unit):
              </label>

              {isLoadingHouseholds ? (
                <div style={{ padding: '0.75rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                  ⏳ ಮನೆಗಳನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ (Loading households)...
                </div>
              ) : householdError ? (
                <div className="alert alert-danger" style={{ fontSize: '0.8rem', padding: '0.5rem' }}>
                  {householdError}
                </div>
              ) : households.length === 0 ? (
                <div
                  style={{
                    backgroundColor: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    padding: '0.75rem',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.85rem',
                    color: 'var(--status-stale-text)',
                  }}
                >
                  ℹ️ ಈ ಆಸ್ತಿಗೆ ಯಾವುದೇ ಮನೆಗಳು ನೋಂದಾಯಿತವಾಗಿಲ್ಲ. (No households registered for this property in compliance database.)
                </div>
              ) : (
                <select
                  className="input"
                  value={selectedHouseholdId}
                  onChange={(e) => setSelectedHouseholdId(e.target.value)}
                  style={{ width: '100%', minHeight: '42px', fontSize: '0.9rem' }}
                  required
                >
                  {households.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.unitNumber ? `ಘಟಕ ${h.unitNumber} (${h.householdIdentifier})` : h.householdIdentifier} • {h.occupancyType}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Step 2: Waste Segregation Outcome Selection */}
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.5rem' }}>
                2. ವಿಂಗಡಣೆ ಫಲಿತಾಂಶ (Inspection Outcome):
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                {/* 1. Compliant */}
                <button
                  type="button"
                  onClick={() => setOutcome('COMPLIANT')}
                  style={{
                    padding: '0.75rem 0.5rem',
                    borderRadius: 'var(--radius-md)',
                    border: outcome === 'COMPLIANT' ? '2px solid var(--status-live-border)' : '1px solid var(--border-default)',
                    backgroundColor: outcome === 'COMPLIANT' ? 'var(--status-live-bg)' : 'var(--bg-secondary)',
                    color: outcome === 'COMPLIANT' ? 'var(--status-live-text)' : 'var(--text-primary)',
                    textAlign: 'center',
                    cursor: 'pointer',
                    minHeight: '70px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: '1.25rem' }}>✓</span>
                  <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>ಸರಿಯಾದ ವಿಂಗಡಣೆ</span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Compliant Segregation</span>
                </button>

                {/* 2. Mixed Waste (Option A) */}
                <button
                  type="button"
                  onClick={() => setOutcome('MIXED_WASTE')}
                  style={{
                    padding: '0.75rem 0.5rem',
                    borderRadius: 'var(--radius-md)',
                    border: outcome === 'MIXED_WASTE' ? '2px solid #f59e0b' : '1px solid var(--border-default)',
                    backgroundColor: outcome === 'MIXED_WASTE' ? 'rgba(245, 158, 11, 0.15)' : 'var(--bg-secondary)',
                    color: outcome === 'MIXED_WASTE' ? '#fbbf24' : 'var(--text-primary)',
                    textAlign: 'center',
                    cursor: 'pointer',
                    minHeight: '70px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: '1.25rem' }}>⚠️</span>
                  <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>ಮಿಶ್ರ ಕಸ (Option A)</span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Collect & Report</span>
                </button>

                {/* 3. Unsafe Hazardous Waste */}
                <button
                  type="button"
                  onClick={() => setOutcome('UNSAFE_HAZARDOUS')}
                  style={{
                    padding: '0.75rem 0.5rem',
                    borderRadius: 'var(--radius-md)',
                    border: outcome === 'UNSAFE_HAZARDOUS' ? '2px solid var(--status-danger-border)' : '1px solid var(--border-default)',
                    backgroundColor: outcome === 'UNSAFE_HAZARDOUS' ? 'var(--status-danger-bg)' : 'var(--bg-secondary)',
                    color: outcome === 'UNSAFE_HAZARDOUS' ? 'var(--status-danger-text)' : 'var(--text-primary)',
                    textAlign: 'center',
                    cursor: 'pointer',
                    minHeight: '70px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: '1.25rem' }}>⛔</span>
                  <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>ಅಪಾಯಕಾರಿ ತ್ಯಾಜ್ಯ</span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Refuse for Safety</span>
                </button>

                {/* 4. Inaccessible */}
                <button
                  type="button"
                  onClick={() => setOutcome('INACCESSIBLE')}
                  style={{
                    padding: '0.75rem 0.5rem',
                    borderRadius: 'var(--radius-md)',
                    border: outcome === 'INACCESSIBLE' ? '2px solid var(--border-strong)' : '1px solid var(--border-default)',
                    backgroundColor: outcome === 'INACCESSIBLE' ? 'rgba(100, 116, 139, 0.2)' : 'var(--bg-secondary)',
                    color: outcome === 'INACCESSIBLE' ? 'var(--text-primary)' : 'var(--text-secondary)',
                    textAlign: 'center',
                    cursor: 'pointer',
                    minHeight: '70px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: '1.25rem' }}>🔒</span>
                  <span style={{ fontWeight: 700, fontSize: '0.85rem' }}>ತಲುಪಲಾಗಿಲ್ಲ</span>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Inaccessible Stop</span>
                </button>
              </div>
            </div>

            {/* Context Notice for Outcome */}
            {outcome === 'COMPLIANT' && (
              <div style={{ backgroundColor: 'var(--status-live-bg)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem', color: 'var(--status-live-text)' }}>
                ✓ ಸಾಮಾನ್ಯ ಸಂಗ್ರಹ: ಕಸವನ್ನು ಸರಿಯಾಗಿ ವಿಂಗಡಿಸಲಾಗಿದೆ. ಕಸವನ್ನು ವಾಹನಕ್ಕೆ ಸಂಗ್ರಹಿಸಲಾಗುತ್ತದೆ ಮತ್ತು ಯಾವುದೇ ಉಲ್ಲಂಘನೆ ದಾಖಲಾಗುವುದಿಲ್ಲ.
              </div>
            )}

            {outcome === 'MIXED_WASTE' && (
              <div style={{ backgroundColor: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.25)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem' }}>
                <div style={{ fontWeight: 700, color: '#fbbf24', marginBottom: '0.2rem' }}>
                  📢 Option A (ಸಂಗ್ರಹಿಸಿ ಮತ್ತು ವರದಿ ಮಾಡಿ):
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  ಸಾರ್ವಜನಿಕ ನೈರ್ಮಲ್ಯ ಮತ್ತು ಸ್ವಚ್ಛತೆ ಕಾಪಾಡಲು ಕಸವನ್ನು ಸಂಗ್ರಹಿಸಿ, ಉಲ್ಲಂಘನೆ ವರದಿಯನ್ನು ದಾಖಲಿಸಿ. ಚಾಲಕರು ದಂಡ ವಿಧಿಸುವಂತಿಲ್ಲ; ಆಡಳಿತಾತ್ಮಕ ಪರಿಶೀಲನೆ ಬಾಕಿ ಇರುತ್ತದೆ.
                </div>
              </div>
            )}

            {outcome === 'UNSAFE_HAZARDOUS' && (
              <div style={{ backgroundColor: 'var(--status-danger-bg)', border: '2px solid var(--status-danger-border)', padding: '0.85rem', borderRadius: 'var(--radius-sm)', fontSize: '0.85rem' }}>
                <div style={{ fontWeight: 800, color: 'var(--status-danger-text)', marginBottom: '0.25rem', fontSize: '0.95rem' }}>
                  ⛔ ಕ್ರಿಟಿಕಲ್ ಸುರಕ್ಷತಾ ಎಚ್ಚರಿಕೆ (MANDATORY REFUSAL):
                </div>
                <div style={{ color: 'var(--text-primary)', lineHeight: 1.4 }}>
                  ಆರೋಗ್ಯ ಮತ್ತು ನೈರ್ಮಲ್ಯ ಸುರಕ್ಷತೆಗಾಗಿ <strong>ಚಾಲಕರು ಈ ತ್ಯಾಜ್ಯವನ್ನು ಮುಟ್ಟಬಾರದು ಅಥವಾ ವಾಹನಕ್ಕೆ ತುಂಬಬಾರದು!</strong> ಸಂಗ್ರಹವನ್ನು ನಿರಾಕರಿಸಿ, ಘಟನೆಯನ್ನು ಸೂಪರ್‌ವೈಸರ್‌ಗೆ ರವಾನಿಸಲಾಗುತ್ತದೆ.
                </div>
              </div>
            )}

            {/* Step 3: Violation Category (When MIXED_WASTE) */}
            {outcome === 'MIXED_WASTE' && (
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  ಉಲ್ಲಂಘನೆಯ ಪ್ರಕಾರ (Provisional Violation Category):
                </label>
                <select
                  className="input"
                  value={violationCategory}
                  onChange={(e) => setViolationCategory(e.target.value)}
                  style={{ width: '100%', minHeight: '40px', fontSize: '0.85rem' }}
                >
                  {categories.map((c) => (
                    <option key={c.categoryCode} value={c.categoryCode}>
                      {c.displayNameKn} ({c.displayNameEn})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Step 3b: Safety Hazard Category (When UNSAFE_HAZARDOUS) */}
            {outcome === 'UNSAFE_HAZARDOUS' && (
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem', color: 'var(--status-danger-text)' }}>
                  ಅಪಾಯದ ವರ್ಗ (Safety Hazard Category)*:
                </label>
                <select
                  className="input"
                  value={safetyHazard}
                  onChange={(e) => setSafetyHazard(e.target.value as SafetyHazardCategory)}
                  style={{ width: '100%', minHeight: '40px', fontSize: '0.85rem' }}
                  required
                >
                  <option value="BIO_MEDICAL">ಜೈವಿಕ-ವೈದ್ಯಕೀಯ ತ್ಯಾಜ್ಯ / BIO_MEDICAL (ಸಿರಿಂಜ್, ಬ್ಯಾಂಡೇಜ್)</option>
                  <option value="CHEMICAL">ರಾಸಾಯನಿಕ ತ್ಯಾಜ್ಯ / CHEMICAL (ಆಮ್ಲ, ಬಣ್ಣದ ಡಬ್ಬಿ)</option>
                  <option value="SHARP">ಚೂಪಾದ ವಸ್ತುಗಳು / SHARP (ಬ್ಲೇಡ್, ಒಡೆದ ಗಾಜು)</option>
                  <option value="TOXIC">ವಿಷಕಾರಿ ವಸ್ತುಗಳು / TOXIC (ಕ್ರಿಮಿನಾಶಕ, ಬ್ಯಾಟರಿ)</option>
                  <option value="CORPSES">ಸತ್ತ ಪ್ರಾಣಿ / CORPSES (ಶವ ತ್ಯಾಜ್ಯ)</option>
                </select>
              </div>
            )}

            {/* Step 4: Driver Notes / Observation */}
            {(outcome === 'MIXED_WASTE' || outcome === 'UNSAFE_HAZARDOUS' || outcome === 'INACCESSIBLE') && (
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  ಚಾಲಕರ ವಿವರಣೆ / ವೀಕ್ಷಣೆ (Observation Notes)*:
                </label>
                <textarea
                  className="input"
                  rows={3}
                  value={driverNotes}
                  onChange={(e) => setDriverNotes(e.target.value)}
                  placeholder={
                    outcome === 'UNSAFE_HAZARDOUS'
                      ? 'ಅಪಾಯಕಾರಿ ತ್ಯಾಜ್ಯದ ವಿವರಣೆ ಮತ್ತು ನಿರಾಕರಣೆಯ ಕಾರಣ ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 5 ಅಕ್ಷರ)...'
                      : 'ಕಸ ವಿಂಗಡಣೆ ವೈಫಲ್ಯದ ವಿವರಣೆ ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 5 ಅಕ್ಷರ)...'
                  }
                  style={{ width: '100%', fontSize: '0.85rem', resize: 'vertical' }}
                  required
                />
              </div>
            )}

            {/* Step 5: Photo Evidence Upload (Available for violations / hazards) */}
            {(outcome === 'MIXED_WASTE' || outcome === 'UNSAFE_HAZARDOUS') && (
              <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  📷 ಛಾಯಾಚಿತ್ರ ಸಾಕ್ಷ್ಯ (Photo Evidence - JPEG, PNG, WebP &le; 5 MB):
                </label>

                {evidenceError && (
                  <div className="alert alert-danger" style={{ fontSize: '0.8rem', padding: '0.4rem', marginBottom: '0.5rem' }}>
                    {evidenceError}
                  </div>
                )}

                {evidencePreviewUrl ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.5rem' }}>
                    <img
                      src={evidencePreviewUrl}
                      alt="Selected evidence preview"
                      style={{ width: '64px', height: '64px', objectFit: 'cover', borderRadius: '6px', border: '1px solid var(--border-default)' }}
                    />
                    <div style={{ flex: 1, fontSize: '0.8rem' }}>
                      <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>{evidenceFile?.name}</div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        {evidenceFile ? `${Math.round(evidenceFile.size / 1024)} KB` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleRemovePhoto}
                      style={{ color: 'var(--status-danger-text)' }}
                    >
                      ❌ ತೆಗೆದುಹಾಕಿ
                    </button>
                  </div>
                ) : (
                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleFileChange}
                      style={{ display: 'none' }}
                      id="driver-evidence-input"
                    />
                    <label
                      htmlFor="driver-evidence-input"
                      className="btn btn-secondary btn-sm"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        cursor: 'pointer',
                        minHeight: '38px',
                      }}
                    >
                      <span>📸</span>
                      <span>ಫೋಟೋ ಸೆರೆಹಿಡಿಯಿರಿ / ಆಯ್ಕೆಮಾಡಿ (Capture Photo)</span>
                    </label>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginLeft: '0.5rem' }}>
                      ಐಚ್ಛಿಕ (Optional, ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಮಾತ್ರ)
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Submission Status Message */}
            {submissionProgress && (
              <div style={{ fontSize: '0.85rem', color: 'var(--brand-primary)', textAlign: 'center', fontWeight: 600 }}>
                ⏳ {submissionProgress}
              </div>
            )}

            {/* Modal Actions */}
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onClose}
                disabled={isSubmitting}
                style={{ minHeight: '44px', minWidth: '100px' }}
              >
                ರದ್ದುಮಾಡಿ / Cancel
              </button>

              <button
                type="submit"
                className={`btn ${outcome === 'UNSAFE_HAZARDOUS' ? 'btn-danger' : 'btn-primary'}`}
                disabled={isSubmitting || households.length === 0}
                style={{
                  minHeight: '44px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}
              >
                {isSubmitting ? (
                  <>
                    <span className="spinner" style={{ width: '16px', height: '16px' }} aria-hidden="true" />
                    <span>ಸಲ್ಲಿಸಲಾಗುತ್ತಿದೆ...</span>
                  </>
                ) : (
                  <span>
                    {outcome === 'COMPLIANT'
                      ? 'ಸಂಗ್ರಹಿಸಿ ಮತ್ತು ದೃಢೀಕರಿಸಿ / Record Collection'
                      : outcome === 'MIXED_WASTE'
                      ? 'ಆಯ್ಕೆ ಎ ವರದಿ ಸಲ್ಲಿಸಿ / Submit Option A'
                      : outcome === 'UNSAFE_HAZARDOUS'
                      ? 'ಅಪಾಯಕಾರಿ ನಿರಾಕರಣೆ ಸಲ್ಲಿಸಿ / Refuse Collection'
                      : 'ದಾಖಲಿಸಿ / Submit'}
                  </span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

