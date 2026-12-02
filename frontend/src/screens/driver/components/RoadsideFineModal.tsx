import React, { useState } from 'react';
import { apiClient } from '../../../api/client';

interface RoadsideFineModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const RoadsideFineModal: React.FC<RoadsideFineModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const [locationStreet, setLocationStreet] = useState<string>('');
  const [offenderDescription, setOffenderDescription] = useState<string>('');
  const [violationType, setViolationType] = useState<string>('ILLEGAL_ROADSIDE_DUMPING');
  const [fineAmountPaise, setFineAmountPaise] = useState<number>(100000); // ₹1,000.00
  const [photoEvidence, setPhotoEvidence] = useState<string>('');
  const [driverNotes, setDriverNotes] = useState<string>('');

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setError('Photo size exceeds 5MB limit. Please upload a compressed photo.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      setPhotoEvidence(base64);
      setError(null);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationStreet.trim()) {
      setError('Please specify the road/street location of the roadside dumping.');
      return;
    }
    if (!photoEvidence) {
      setError('Photo evidence of the roadside garbage dump is mandatory.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await apiClient.issueRoadsideFine({
        locationStreet: locationStreet.trim(),
        offenderDescription: offenderDescription.trim() || 'Unidentified Roadside Blackspot Violator',
        violationType,
        fineAmountPaise,
        photoEvidence,
        notes: driverNotes.trim() || undefined,
      });

      setSuccessMsg(res.message);
      setTimeout(() => {
        onSuccess();
        onClose();
      }, 1400);
    } catch (err: any) {
      setError(err?.message || 'Failed to submit roadside fine.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(10, 15, 29, 0.85)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '1rem',
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: '560px',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '1.5rem',
          backgroundColor: 'var(--bg-surface)',
          border: '2px solid #f59e0b',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.6)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.35rem', textTransform: 'uppercase' }}>
              <span>🚨</span> Public Cleanliness Enforcement
            </div>
            <h3 style={{ margin: 0, fontSize: '1.25rem', color: 'var(--text-primary)' }}>
              🚨 Issue Roadside Littering Fine
            </h3>
            <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Penalize throwing garbage on public roads, footpaths, or blackspots
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={isLoading}
            style={{ minWidth: '32px', height: '32px', padding: 0 }}
          >
            ✕
          </button>
        </div>

        {error && (
          <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>
            ⚠️ {error}
          </div>
        )}

        {successMsg && (
          <div className="alert alert-success" style={{ marginBottom: '1rem' }}>
            ✅ {successMsg}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Street / Location */}
          <div className="form-group">
            <label className="form-label">Location / Street / Junction *</label>
            <input
              type="text"
              className="form-control"
              placeholder="e.g. 1st Main Road, opposite Kasturi Nagar Park"
              value={locationStreet}
              onChange={(e) => setLocationStreet(e.target.value)}
              required
            />
          </div>

          {/* Offender Description / Vehicle */}
          <div className="form-group">
            <label className="form-label">Offender Description / Vehicle Registration (if known)</label>
            <input
              type="text"
              className="form-control"
              placeholder="e.g. Commercial pickup truck KA-04-AB-1234 or resident dumping black bags"
              value={offenderDescription}
              onChange={(e) => setOffenderDescription(e.target.value)}
            />
          </div>

          {/* Violation Type */}
          <div className="form-group">
            <label className="form-label">Violation Category</label>
            <select
              className="form-control"
              value={violationType}
              onChange={(e) => {
                setViolationType(e.target.value);
                if (e.target.value === 'COMMERCIAL_DUMPING') {
                  setFineAmountPaise(250000); // ₹2,500
                } else {
                  setFineAmountPaise(100000); // ₹1,000
                }
              }}
            >
              <option value="ILLEGAL_ROADSIDE_DUMPING">Illegal Roadside Dumping / Street Blackspot</option>
              <option value="COMMERCIAL_DUMPING">Commercial Waste Dumping on Public Roadway</option>
              <option value="DRAIN_CLOGGING">Dumping Plastic/Solid Waste into Stormwater Drain</option>
            </select>
          </div>

          {/* Statutory Penalty Amount */}
          <div className="form-group">
            <label className="form-label">Statutory Penalty Amount</label>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input
                type="text"
                className="form-control"
                value={`₹ ${(fineAmountPaise / 100).toFixed(2)}`}
                readOnly
                style={{ fontWeight: 700, color: '#f59e0b', backgroundColor: 'var(--bg-secondary)', flex: 1 }}
              />
              <span className="badge badge-warning">Statutory Mandate</span>
            </div>
          </div>

          {/* Mandatory Photo Proof Upload */}
          <div className="form-group">
            <label className="form-label">
              📸 Photographic Evidence of Dumping * (Mandatory)
            </label>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="form-control"
              onChange={handlePhotoUpload}
              required={!photoEvidence}
            />
            <div className="form-hint">Mandatory geo-tagged photo proof of the roadside garbage dump / blackspot</div>

            {photoEvidence && (
              <div style={{ marginTop: '0.75rem', position: 'relative', borderRadius: '6px', overflow: 'hidden', border: '1px solid #10b981' }}>
                <img
                  src={photoEvidence}
                  alt="Roadside Dumping Evidence Preview"
                  style={{ width: '100%', maxHeight: '180px', objectFit: 'cover' }}
                />
                <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, padding: '4px 8px', background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: '0.75rem', display: 'flex', justifyContent: 'space-between' }}>
                  <span>✓ Photo Evidence Verified</span>
                  <button
                    type="button"
                    onClick={() => setPhotoEvidence('')}
                    style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: 0, fontWeight: 700 }}
                  >
                    Retake
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Notes */}
          <div className="form-group">
            <label className="form-label">Driver Incident Notes</label>
            <textarea
              className="form-control"
              rows={2}
              placeholder="e.g. Unattended heap spotted during morning route run. Photo captured."
              value={driverNotes}
              onChange={(e) => setDriverNotes(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={isLoading || !photoEvidence}
            style={{
              width: '100%',
              minHeight: '44px',
              fontWeight: 700,
              backgroundColor: '#f59e0b',
              borderColor: '#f59e0b',
              color: '#000',
              marginTop: '0.5rem',
            }}
          >
            {isLoading ? 'Recording Roadside Penalty...' : '🚨 Issue Roadside Fine & Upload Evidence'}
          </button>
        </form>
      </div>
    </div>
  );
};
