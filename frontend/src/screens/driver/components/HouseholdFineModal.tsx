import React, { useState, useEffect } from 'react';
import { apiClient } from '../../../api/client';
import type { DriverAssignedStop } from '../../../types/api.types';

interface HouseholdFineModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  stops: DriverAssignedStop[];
  initialStop?: DriverAssignedStop | null;
}

export const HouseholdFineModal: React.FC<HouseholdFineModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  stops,
  initialStop,
}) => {
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
  const [wastePresented, setWastePresented] = useState<string>('MIXED_UNSEGREGATED');
  const [violationReason, setViolationReason] = useState<string>(
    'Citizen presented unsegregated wet and dry waste contrary to today statutory timetable.'
  );
  const [fineAmountPaise, setFineAmountPaise] = useState<number>(20000); // ₹200.00
  const [photoEvidence, setPhotoEvidence] = useState<string>('');
  const [driverNotes, setDriverNotes] = useState<string>('');
  const [todaySchedule, setTodaySchedule] = useState<{ dayOfWeek: string; categoryLabel: string; binColor: string } | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    if (initialStop) {
      setSelectedPropertyId(initialStop.propertyId);
    } else if (stops.length > 0 && !selectedPropertyId) {
      setSelectedPropertyId(stops[0].propertyId);
    }

    apiClient.getTodaySchedule().then((res) => {
      if (res?.schedule) {
        setTodaySchedule(res.schedule);
      }
    }).catch(() => {});
  }, [isOpen, initialStop, stops]);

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

  const handleViolationChange = (type: string) => {
    setWastePresented(type);
    if (type === 'HAZARDOUS_MIXED') {
      setFineAmountPaise(50000); // ₹500
      setViolationReason('Bio-medical, sharp, or hazardous waste mixed with domestic solid waste.');
    } else if (type === 'DRY_ON_WET_DAY') {
      setFineAmountPaise(20000); // ₹200
      setViolationReason('Dry recyclables presented on mandatory organic/wet waste collection day.');
    } else {
      setFineAmountPaise(20000); // ₹200
      setViolationReason('Citizen presented unsegregated mixed solid waste contrary to municipal timetable.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPropertyId) {
      setError('Please select the violator property stop.');
      return;
    }
    if (!photoEvidence) {
      setError('Photo evidence of non-segregated waste is mandatory under municipal audit rules.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await apiClient.issueHouseholdFine({
        propertyId: selectedPropertyId,
        scheduledWasteCategory: todaySchedule?.categoryLabel || 'WET_WASTE',
        wasteCategoryPresented: wastePresented,
        violationReason,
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
      setError(err?.message || 'Failed to issue household segregation fine.');
    } finally {
      setIsLoading(false);
    }
  };

  const selectedStopObj = stops.find((s) => s.propertyId === selectedPropertyId);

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
          border: '2px solid #ef4444',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.6)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', backgroundColor: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.35rem', textTransform: 'uppercase' }}>
              <span>🛡️</span> Statutory Fine Authority
            </div>
            <h3 style={{ margin: 0, fontSize: '1.25rem', color: 'var(--text-primary)' }}>
              🏡 Issue Waste Segregation Fine
            </h3>
            <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Matched against today's timetable ({todaySchedule?.dayOfWeek || 'Today'}: {todaySchedule?.categoryLabel || 'Wet Waste'})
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
          {/* Target Property Selection */}
          <div className="form-group">
            <label className="form-label">Select Violator Property Stop *</label>
            <select
              className="form-control"
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              required
            >
              <option value="">-- Choose Assigned Property Stop --</option>
              {stops.map((s) => (
                <option key={s.propertyId} value={s.propertyId}>
                  {s.propertyIdentifier} — {s.addressLine} ({s.localityName})
                </option>
              ))}
            </select>
            {selectedStopObj && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                📍 Locality: <strong>{selectedStopObj.localityName}</strong> • Stream: <strong>{selectedStopObj.wasteCategory}</strong>
              </div>
            )}
          </div>

          {/* Violation Type */}
          <div className="form-group">
            <label className="form-label">Nature of Waste Segregation Non-Compliance *</label>
            <select
              className="form-control"
              value={wastePresented}
              onChange={(e) => handleViolationChange(e.target.value)}
            >
              <option value="MIXED_UNSEGREGATED">Unsegregated Mixed Waste (Wet + Dry Combined)</option>
              <option value="DRY_ON_WET_DAY">Dry / Recyclable waste presented on Mandatory Wet Waste day</option>
              <option value="HAZARDOUS_MIXED">Sanitary / Bio-Medical / Sharp Contaminants Mixed In</option>
              <option value="REPEATED_REFUSAL">Repeated refusal to segregate into prescribed bins</option>
            </select>
          </div>

          {/* Statutory Penalty Amount */}
          <div className="form-group">
            <label className="form-label">Statutory Penalty Amount (Paise / INR)</label>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input
                type="text"
                className="form-control"
                value={`₹ ${(fineAmountPaise / 100).toFixed(2)}`}
                readOnly
                style={{ fontWeight: 700, color: '#ef4444', backgroundColor: 'var(--bg-secondary)', flex: 1 }}
              />
              <span className="badge badge-danger">Statutory Rate</span>
            </div>
          </div>

          {/* Mandatory Photo Proof Upload */}
          <div className="form-group">
            <label className="form-label">
              📸 Photographic Proof of Unsegregated Waste * (Mandatory)
            </label>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="form-control"
              onChange={handlePhotoUpload}
              required={!photoEvidence}
            />
            <div className="form-hint">Capture or upload clear photo of contaminated/unsegregated waste container</div>

            {photoEvidence && (
              <div style={{ marginTop: '0.75rem', position: 'relative', borderRadius: '6px', overflow: 'hidden', border: '1px solid #10b981' }}>
                <img
                  src={photoEvidence}
                  alt="Waste Violation Evidence Preview"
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

          {/* Driver Notes */}
          <div className="form-group">
            <label className="form-label">Driver Enforcement Notes / Remarks</label>
            <textarea
              className="form-control"
              rows={2}
              placeholder="e.g. Resident mixed plastic bottles into kitchen wet bin. Citizen informed of fine."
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
              backgroundColor: '#ef4444',
              borderColor: '#ef4444',
              marginTop: '0.5rem',
            }}
          >
            {isLoading ? 'Levying Statutory Penalty...' : '⚖️ Issue Fine & Append to Property Obligation'}
          </button>
        </form>
      </div>
    </div>
  );
};
