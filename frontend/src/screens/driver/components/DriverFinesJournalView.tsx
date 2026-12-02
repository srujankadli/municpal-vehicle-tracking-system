import React, { useState, useEffect } from 'react';
import { apiClient } from '../../../api/client';

interface DriverFinesJournalViewProps {
  refreshKey: number;
}

export const DriverFinesJournalView: React.FC<DriverFinesJournalViewProps> = ({ refreshKey }) => {
  const [fines, setFines] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedPhoto, setSelectedPhoto] = useState<{ url: string; title: string } | null>(null);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const res = await apiClient.getDriverFinesSummary();
      setFines(res.recent_fines || []);
      setStats(res.stats || null);
    } catch {
      // Non-fatal
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [refreshKey]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.25rem', margin: 0, color: 'var(--text-primary)' }}>
            ⚖️ ದಿನದ ದಂಡಗಳ ದಾಖಲಾತಿ (Driver Fines & Penalties Journal)
          </h2>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            Audit log of statutory penalties levied for waste non-segregation and illegal street dumping
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={loadData}
          disabled={isLoading}
        >
          {isLoading ? '⌛ Refreshing...' : '🔄 Refresh Journal'}
        </button>
      </div>

      {/* KPI Overview */}
      {stats && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '0.75rem',
          }}
        >
          <div className="card" style={{ padding: '1rem', borderLeft: '4px solid #ef4444' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
              Household Non-Segregation Fines
            </div>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#ef4444', marginTop: '0.25rem' }}>
              {stats.household_fines_today}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              ₹{(stats.household_fines_amount_paise / 100).toFixed(2)} levied
            </div>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '4px solid #f59e0b' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
              Roadside Dumping Penalties
            </div>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#f59e0b', marginTop: '0.25rem' }}>
              {stats.roadside_fines_today}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              ₹{(stats.roadside_fines_amount_paise / 100).toFixed(2)} levied
            </div>
          </div>

          <div className="card" style={{ padding: '1rem', borderLeft: '4px solid var(--brand-primary)' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
              Total Statutory Dues Active
            </div>
            <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--brand-primary)', marginTop: '0.25rem' }}>
              ₹{(stats.total_fines_amount_today_paise / 100).toFixed(2)}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Appended to municipal ledger
            </div>
          </div>
        </div>
      )}

      {/* Fines Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {fines.length === 0 ? (
          <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>⚖️</div>
            <h4 style={{ margin: 0, color: 'var(--text-primary)' }}>No Fines Issued Today</h4>
            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.85rem' }}>
              No statutory penalties have been levied by your vehicle shift today.
            </p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-subtle)', textAlign: 'left' }}>
                  <th style={{ padding: '0.75rem 1rem' }}>Fine Number</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Type</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Offender / Locality Details</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Amount</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Time</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Photo Proof</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {fines.map((f) => (
                  <tr key={f.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '0.75rem 1rem', fontFamily: 'monospace', fontWeight: 700 }}>
                      {f.fine_number}
                    </td>
                    <td style={{ padding: '0.75rem 1rem' }}>
                      <span
                        className={`badge ${f.type === 'HOUSEHOLD_SEGREGATION' ? 'badge-danger' : 'badge-warning'}`}
                        style={{ fontSize: '0.7rem', fontWeight: 700 }}
                      >
                        {f.type === 'HOUSEHOLD_SEGREGATION' ? '🏡 Segregation' : '🚨 Roadside Dump'}
                      </span>
                    </td>
                    <td style={{ padding: '0.75rem 1rem', maxWidth: '280px' }}>
                      <div style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{f.details}</div>
                    </td>
                    <td style={{ padding: '0.75rem 1rem', fontWeight: 700, color: '#ef4444' }}>
                      ₹{(f.fine_amount_paise / 100).toFixed(2)}
                    </td>
                    <td style={{ padding: '0.75rem 1rem', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                      {new Date(f.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td style={{ padding: '0.75rem 1rem' }}>
                      {f.photo_evidence_data ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ fontSize: '0.75rem', padding: '2px 8px' }}
                          onClick={() => setSelectedPhoto({ url: f.photo_evidence_data, title: `${f.fine_number} — Photo Evidence` })}
                        >
                          📷 View Proof
                        </button>
                      ) : (
                        <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>No Photo</span>
                      )}
                    </td>
                    <td style={{ padding: '0.75rem 1rem' }}>
                      <span className="badge badge-paid" style={{ fontSize: '0.7rem' }}>
                        {f.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Photo Modal */}
      {selectedPhoto && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '1rem',
          }}
          onClick={() => setSelectedPhoto(null)}
        >
          <div
            className="card"
            style={{ maxWidth: '600px', width: '100%', padding: '1rem', backgroundColor: 'var(--bg-surface)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h4 style={{ margin: 0, fontSize: '1rem' }}>{selectedPhoto.title}</h4>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedPhoto(null)}
                style={{ minWidth: '32px', height: '32px', padding: 0 }}
              >
                ✕
              </button>
            </div>
            <img
              src={selectedPhoto.url}
              alt="Violation Evidence"
              style={{ width: '100%', maxHeight: '420px', objectFit: 'contain', borderRadius: '4px', border: '1px solid var(--border-default)' }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
