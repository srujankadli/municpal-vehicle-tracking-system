import React, { useState, useEffect } from 'react';
import { apiClient } from '../api/client';
import type { Municipality } from '../types/api.types';

interface DiscoveryScreenProps {
  onGoToLogin: (mode?: 'LOGIN' | 'REGISTER') => void;
  onGoToBengaluruReference?: () => void;
}

export const DiscoveryScreen: React.FC<DiscoveryScreenProps> = ({
  onGoToLogin,
  onGoToBengaluruReference,
}) => {
  const [municipalities, setMunicipalities] = useState<Municipality[]>([]);
  const [selectedMunicipality, setSelectedMunicipality] = useState<Municipality | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchMunicipalities = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await apiClient.getMunicipalities();
        setMunicipalities(res.data);
        if (res.data.length > 0) {
          setSelectedMunicipality(res.data[0]);
        }
      } catch (err: any) {
        setError(err.message || 'Failed to load municipalities list.');
      } finally {
        setIsLoading(false);
      }
    };
    fetchMunicipalities();
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      {/* Statutory Compulsory Citizen Registration Banner */}
      <section
        className="card"
        style={{
          background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(2, 132, 199, 0.12))',
          border: '2px solid #10b981',
          borderRadius: '12px',
          padding: '1.5rem',
          boxShadow: '0 4px 20px rgba(16, 185, 129, 0.15)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.5rem' }}>
          <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'flex-start', flex: 1, minWidth: '320px' }}>
            <span style={{ fontSize: '2.75rem', lineHeight: 1 }}>🛡️</span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
                <span className="badge badge-paid" style={{ fontWeight: 800, fontSize: '0.8rem', letterSpacing: '0.04em' }}>
                  STATUTORY MANDATE • ಶಾಸನಬದ್ಧ ಆದೇಶ
                </span>
                <span className="badge badge-partial" style={{ fontWeight: 700, fontSize: '0.8rem' }}>
                  COMPULSORY CITIZEN REGISTRATION
                </span>
              </div>
              <h2 style={{ margin: '0.2rem 0 0.5rem 0', fontSize: '1.35rem', color: 'var(--text-primary)' }}>
                Citizen Property Registration is Mandatory Across All Municipal Wards
              </h2>
              <p style={{ margin: 0, fontSize: '0.925rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Under Greater Bengaluru Municipal Solid Waste Management Bylaws, registration of every residential and commercial premises is <strong>compulsory</strong>. Door-to-door garbage collection is strictly regulated per the municipal weekly timetable. Collection drivers are empowered with statutory authority to issue on-the-spot financial penalties with photo proof for non-segregation and illegal street dumping.
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => onGoToLogin('REGISTER')}
              style={{
                backgroundColor: '#10b981',
                borderColor: '#10b981',
                fontWeight: 700,
                fontSize: '1.05rem',
                padding: '0.85rem 1.75rem',
                boxShadow: '0 4px 14px rgba(16, 185, 129, 0.4)',
                whiteSpace: 'nowrap',
              }}
            >
              📝 Register Property Now (Compulsory) →
            </button>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textAlign: 'center' }}>
              Instant Property ID & Door-to-door Waste Schedule
            </span>
          </div>
        </div>
      </section>

      {/* Hero Welcome Section */}
      <section className="card" style={{ background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(2, 132, 199, 0.12))' }}>
        <div style={{ maxWidth: '750px' }}>
          <div className="badge badge-current" style={{ marginBottom: '0.75rem' }}>
            <span className="pulse-dot"></span> Civic Solid Waste Operations
          </div>
          <h1 style={{ marginBottom: '0.75rem', fontSize: '2.25rem' }}>
            Smart Municipal Solid Waste Management
          </h1>
          <p style={{ fontSize: '1.05rem', marginBottom: '1.5rem', color: 'var(--text-secondary)' }}>
            Transparent fee billing, live garbage collection vehicle tracking, and multi-tenant civic operations across participating Urban Local Bodies.
          </p>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => onGoToLogin('REGISTER')}
              style={{ backgroundColor: '#10b981', borderColor: '#10b981', fontWeight: 700 }}
            >
              📝 Register Property (Compulsory)
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={() => onGoToLogin('LOGIN')}>
              🔐 Citizen / Staff Sign In
            </button>
            {onGoToBengaluruReference && (
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={onGoToBengaluruReference}
                style={{ borderColor: 'var(--brand-primary)', color: 'var(--brand-primary)' }}
              >
                🏛️ Bengaluru Central Reference Wards (63)
              </button>
            )}
            <a href="#schedule-section" className="btn btn-secondary btn-lg">
              📅 View Collection Schedules
            </a>
          </div>
        </div>
      </section>

      {/* Official Municipal Reference Highlight Banner */}
      {onGoToBengaluruReference && (
        <section
          className="card"
          style={{
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(2, 132, 199, 0.1))',
            borderColor: 'rgba(16, 185, 129, 0.3)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <span className="badge badge-current">Official Municipal Reference Data</span>
                <span className="badge badge-partially-paid">GBA / BBMP WFS</span>
              </div>
              <h2 style={{ margin: '0.25rem 0', fontSize: '1.35rem' }}>
                Bengaluru Central City Corporation • ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ
              </h2>
              <p style={{ color: 'var(--text-secondary)', margin: '0.25rem 0 0 0', fontSize: '0.9rem' }}>
                Explore all 63 gazetted statutory wards, official bilingual nomenclature, demographics, and interactive 2D planar boundary maps.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onGoToBengaluruReference}
            >
              Explore 63 Wards Directory & Map →
            </button>
          </div>
        </section>
      )}

      {/* Municipality Directory */}
      <section id="schedule-section">
        <div className="card-header">
          <h2 className="card-title">🏛️ Participating Municipalities & Collection Timetables</h2>
          <span className="badge badge-current">Gazetted Municipal Corporations</span>
        </div>

        {isLoading && (
          <div className="loading-container">
            <div className="spinner"></div>
            <div>Loading registered municipalities...</div>
          </div>
        )}

        {error && (
          <div className="alert alert-danger" role="alert">
            <span>⚠️</span>
            <div>{error}</div>
          </div>
        )}

        {!isLoading && municipalities.length === 0 && !error && (
          <div className="empty-state">
            <div className="empty-state-icon">🏛️</div>
            <div className="empty-state-title">No Municipalities Available</div>
            <div className="empty-state-desc">No active municipal corporations were found in the platform database.</div>
          </div>
        )}

        {!isLoading && municipalities.length > 0 && (
          <div className="grid-cols-3" style={{ marginBottom: '2rem' }}>
            {municipalities.map((m) => (
              <div
                key={m.id}
                className="card"
                style={{
                  cursor: 'pointer',
                  borderColor: selectedMunicipality?.id === m.id ? 'var(--brand-primary)' : 'var(--border-default)',
                  background: selectedMunicipality?.id === m.id ? 'var(--brand-primary-light)' : 'var(--bg-surface)',
                }}
                onClick={() => setSelectedMunicipality(m)}
                tabIndex={0}
                role="button"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectedMunicipality(m);
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                  <h3 style={{ fontSize: '1.15rem' }}>{m.name}</h3>
                  <span className="badge badge-paid" style={{ fontSize: '0.65rem' }}>Gazetted</span>
                </div>
                <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
                  Region: {m.stateOrUt || 'Karnataka'}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--brand-primary)', fontWeight: 600 }}>
                  {m.wards?.length || 2} Wards Active • View Timetable →
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Selected Municipality Timetable */}
        {selectedMunicipality && (
          <div className="card">
            <div className="card-header">
              <div>
                <h3>{selectedMunicipality.name} — Waste Segregation & Pickup Timetable</h3>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                  Door-to-door solid waste segregation norms pursuant to SWM Rules 2016
                </p>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onGoToLogin('LOGIN')}>
                Sign In to Track My Truck
              </button>
            </div>

            <div className="grid-cols-3">
              <div className="stat-tile" style={{ borderLeft: '4px solid #10b981' }}>
                <div className="stat-label">🟢 Wet Waste (Biodegradable)</div>
                <div style={{ fontWeight: 700, margin: '0.25rem 0' }}>Daily • 06:30 AM – 09:30 AM</div>
                <p style={{ fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
                  Kitchen food scraps, vegetable peels, fruit rinds, tea leaves, fallen garden leaves. Keep in green bin.
                </p>
              </div>

              <div className="stat-tile" style={{ borderLeft: '4px solid #0284c7' }}>
                <div className="stat-label">🔵 Dry Waste (Recyclable)</div>
                <div style={{ fontWeight: 700, margin: '0.25rem 0' }}>Tue, Thu, Sat • 07:00 AM – 10:00 AM</div>
                <p style={{ fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
                  Clean paper, cardboard boxes, plastic packaging, milk pouches, tins, metal scraps. Keep in blue bin.
                </p>
              </div>

              <div className="stat-tile" style={{ borderLeft: '4px solid #ef4444' }}>
                <div className="stat-label">🔴 Domestic Hazardous Waste</div>
                <div style={{ fontWeight: 700, margin: '0.25rem 0' }}>Every Sunday • 08:00 AM – 11:00 AM</div>
                <p style={{ fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
                  Expired medicines, used batteries, fluorescent tube lights, aerosol cans, sanitary napkins in marked bag.
                </p>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
