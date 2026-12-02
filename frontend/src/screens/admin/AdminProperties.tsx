import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type { Property, AssessmentRate, Locality, Bill } from '../../types/api.types';
import { formatPaise, formatDate } from '../../utils/formatters';
import { Modal } from '../../components/Modal';

export const AdminProperties: React.FC = () => {
  const { activeTenant } = useAuth();
  const [properties, setProperties] = useState<Property[]>([]);
  const [rates, setRates] = useState<AssessmentRate[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterType, setFilterType] = useState<string>('ALL');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Detail Modal State
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [propertyBills, setPropertyBills] = useState<Bill[]>([]);
  const [isDetailLoading, setIsDetailLoading] = useState<boolean>(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState<boolean>(false);

  // Register Property Modal State
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState<boolean>(false);
  const [regLocalityId, setRegLocalityId] = useState<string>('');
  const [regPropertyType, setRegPropertyType] = useState<string>('RESIDENTIAL');
  const [regAddressLine, setRegAddressLine] = useState<string>('');
  const [regCustomId, setRegCustomId] = useState<string>('');
  const [regSubmitting, setRegSubmitting] = useState<boolean>(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regSuccess, setRegSuccess] = useState<string | null>(null);

  const fetchPropertiesAndRates = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [propsRes, ratesRes, locsRes] = await Promise.all([
        apiClient.listProperties(),
        apiClient.getAssessmentRates(),
        apiClient.getLocalities(),
      ]);
      setProperties(propsRes.data);
      setRates(ratesRes.data);
      setLocalities(locsRes.data);
      if (locsRes.data.length > 0 && !regLocalityId) {
        setRegLocalityId(locsRes.data[0].id);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load property register.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchPropertiesAndRates();
  }, [activeTenant]);

  const filteredProperties = useMemo(() => {
    return properties.filter((p) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        (p.address_line || '').toLowerCase().includes(q) ||
        (p.locality_name || '').toLowerCase().includes(q) ||
        (p.ward_name || '').toLowerCase().includes(q) ||
        (p.custom_identifier || '').toLowerCase().includes(q) ||
        (p.property_identifier || '').toLowerCase().includes(q) ||
        (p.citizen_name || '').toLowerCase().includes(q) ||
        (p.citizen_mobile || '').toLowerCase().includes(q);

      const matchesType = filterType === 'ALL' || p.property_type === filterType;
      return matchesSearch && matchesType;
    });
  }, [properties, searchQuery, filterType]);

  // Executive KPI calculations
  const kpis = useMemo(() => {
    const totalProps = properties.length;
    const activeTariffs = rates.filter((r) => r.is_active).length;
    const totalOutstandingPaise = properties.reduce(
      (acc, p) => acc + parseInt(p.outstanding_minor_units || '0', 10),
      0
    );
    const residentialCount = properties.filter((p) => p.property_type === 'RESIDENTIAL').length;
    const commercialCount = properties.filter((p) => p.property_type === 'COMMERCIAL').length;

    return {
      totalProps,
      activeTariffs,
      totalOutstandingPaise,
      residentialCount,
      commercialCount,
    };
  }, [properties, rates]);

  // Handle open property detail modal
  const handleViewDetail = async (p: Property) => {
    setSelectedProperty(p);
    setIsDetailModalOpen(true);
    setIsDetailLoading(true);
    try {
      const detailRes = await apiClient.getPropertyDetail(p.id);
      setPropertyBills(detailRes.data.bills || []);
    } catch {
      setPropertyBills([]);
    } finally {
      setIsDetailLoading(false);
    }
  };

  // Handle property registration
  const handleRegisterProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regLocalityId || !regAddressLine.trim()) {
      setRegError('Please provide locality and address line.');
      return;
    }
    setRegSubmitting(true);
    setRegError(null);
    setRegSuccess(null);
    try {
      await apiClient.createProperty({
        localityId: regLocalityId,
        propertyType: regPropertyType,
        addressLine: regAddressLine.trim(),
        customIdentifier: regCustomId.trim() || undefined,
      });
      setRegSuccess('Property successfully registered in municipal ledger!');
      setRegAddressLine('');
      setRegCustomId('');
      fetchPropertiesAndRates();
      setTimeout(() => {
        setIsRegisterModalOpen(false);
        setRegSuccess(null);
      }, 1200);
    } catch (err: any) {
      setRegError(err.message || 'Failed to register property.');
    } finally {
      setRegSubmitting(false);
    }
  };

  const getClassificationEmoji = (type: string) => {
    switch (type) {
      case 'RESIDENTIAL':
        return '🏠';
      case 'COMMERCIAL':
        return '🏬';
      case 'INSTITUTIONAL':
        return '🏫';
      case 'INDUSTRIAL':
        return '🏭';
      default:
        return '🏢';
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2>🏢 Municipal Property Register & Assessment Tariffs</h2>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
            Authoritative master register for assessed premises, citizen tax accounts, and gazetted solid waste tariffs
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setRegError(null);
              setRegSuccess(null);
              setIsRegisterModalOpen(true);
            }}
          >
            ➕ Register Assessed Premise
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={fetchPropertiesAndRates}>
            🔄 Refresh Register
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {/* KPI Performance Bar */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '1rem',
        }}
      >
        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid var(--brand-primary)' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Assessed Premises
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--brand-primary)', marginTop: '0.35rem' }}>
            {isLoading ? '—' : kpis.totalProps} Properties
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            {kpis.residentialCount} Residential • {kpis.commercialCount} Commercial
          </div>
        </div>

        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid #10b981' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Statutory Tariff Classes
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#10b981', marginTop: '0.35rem' }}>
            {isLoading ? '—' : kpis.activeTariffs} Active Tariffs
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            Gazetted under Greater Bengaluru Act
          </div>
        </div>

        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid #f59e0b' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Outstanding Municipal Arrears
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#f59e0b', marginTop: '0.35rem' }}>
            {isLoading ? '—' : formatPaise(kpis.totalOutstandingPaise)}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            Across all assessed premises
          </div>
        </div>

        <div className="card" style={{ padding: '1.25rem', borderLeft: '4px solid #3b82f6' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Statutory Jurisdiction
          </div>
          <div style={{ fontSize: '1.05rem', fontWeight: 700, marginTop: '0.35rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {activeTenant?.tenantName || 'Bengaluru Municipal Corporation'}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
            Code: {activeTenant?.tenantSlug?.toUpperCase() || 'BCCC'} • Direct Ledger
          </div>
        </div>
      </div>

      {/* Statutory Assessment Fee Tariffs (Consolidated Clean 4-Card Grid) */}
      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
          <h3 style={{ fontSize: '1.1rem', margin: 0, color: 'var(--text-primary)' }}>
            📋 Gazetted Solid Waste Fee Tariffs
          </h3>
          <span className="badge badge-paid" style={{ fontSize: '0.75rem' }}>
            ✓ 0% SWM Statutory Cess (Tax Exempt)
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '1rem',
          }}
        >
          {rates.map((r) => {
            const rateAmount = r.monthly_rate_minor_units || r.base_fee_minor_units || '0';
            return (
              <div
                key={r.id}
                className="card"
                style={{
                  padding: '1.25rem',
                  borderTop: '3px solid var(--brand-primary)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.4rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '1.2rem' }}>{getClassificationEmoji(r.property_type)}</span>
                  <span className="badge badge-partially-paid" style={{ fontSize: '0.7rem' }}>
                    {r.billing_frequency || 'MONTHLY'}
                  </span>
                </div>

                <div style={{ fontWeight: 700, fontSize: '1rem', marginTop: '0.25rem' }}>
                  {r.property_type}
                </div>

                <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--brand-primary)' }}>
                  {formatPaise(rateAmount)}
                  <span style={{ fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-muted)' }}>/mo</span>
                </div>

                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.4rem' }}>
                  Effective: {formatDate(r.effective_from)}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Property Search & Filter Controls */}
      <section className="card" style={{ padding: '1.25rem' }}>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
          <div style={{ flex: 1, minWidth: '260px' }}>
            <input
              type="search"
              className="input"
              placeholder="Search by PID, address, locality, ward, or citizen phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: '100%', padding: '0.55rem 0.85rem', fontSize: '0.9rem' }}
            />
          </div>
          <div>
            <select
              className="input"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              style={{ minWidth: '180px', padding: '0.55rem 0.85rem', fontSize: '0.9rem' }}
            >
              <option value="ALL">All Classifications</option>
              <option value="RESIDENTIAL">🏠 Residential</option>
              <option value="COMMERCIAL">🏬 Commercial</option>
              <option value="INSTITUTIONAL">🏫 Institutional</option>
              <option value="INDUSTRIAL">🏭 Industrial</option>
            </select>
          </div>
        </div>

        {isLoading && (
          <div className="loading-container">
            <div className="spinner"></div>
            <div>Loading municipal properties register...</div>
          </div>
        )}

        {!isLoading && filteredProperties.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-icon">🏢</div>
            <div className="empty-state-title">No Matching Properties</div>
            <div className="empty-state-desc">No property records matched your search filters.</div>
          </div>
        )}

        {!isLoading && filteredProperties.length > 0 && (
          <div className="table-container">
            <table className="table" aria-label="Municipal property register table">
              <thead>
                <tr>
                  <th>Custom PID / ID</th>
                  <th>Classification</th>
                  <th>Premises Address</th>
                  <th>Locality Beat</th>
                  <th>Ward</th>
                  <th>Taxpayer / Citizen</th>
                  <th>Assessment Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredProperties.map((p) => {
                  const outstandingPaise = parseInt(p.outstanding_minor_units || '0', 10);
                  const hasArrears = outstandingPaise > 0;

                  return (
                    <tr key={p.id}>
                      <td>
                        <strong className="mono" style={{ color: 'var(--brand-primary)' }}>
                          {p.property_identifier || p.custom_identifier || p.id.slice(0, 8)}
                        </strong>
                      </td>
                      <td>
                        <span className="badge badge-partially-paid" style={{ fontSize: '0.75rem' }}>
                          {getClassificationEmoji(p.property_type)} {p.property_type}
                        </span>
                      </td>
                      <td style={{ maxWidth: '240px' }}>
                        <div style={{ fontWeight: 600 }}>{p.address_line}</div>
                      </td>
                      <td>{p.locality_name || 'Designated Locality'}</td>
                      <td>
                        <span className="badge badge-current" style={{ fontSize: '0.75rem' }}>
                          {p.ward_number ? `${p.ward_number} - ${p.ward_name || ''}` : 'Ward 12'}
                        </span>
                      </td>
                      <td>
                        {p.citizen_name ? (
                          <div>
                            <div style={{ fontWeight: 600 }}>{p.citizen_name}</div>
                            {p.citizen_mobile && (
                              <div className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                                {p.citizen_mobile}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>— Unassigned —</span>
                        )}
                      </td>
                      <td>
                        {hasArrears ? (
                          <div>
                            <span className="badge badge-unpaid" style={{ fontSize: '0.75rem' }}>
                              ⚠️ {formatPaise(outstandingPaise)} Due
                            </span>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                              {p.unpaid_bills_count} unpaid cycle(s)
                            </div>
                          </div>
                        ) : (
                          <span className="badge badge-paid" style={{ fontSize: '0.75rem' }}>
                            ✓ 100% Settled
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleViewDetail(p)}
                        >
                          View Ledger
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Property Ledger & Detail Modal */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title="🏛️ Assessed Premise Account & Ledger History"
      >
        {selectedProperty && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div
              style={{
                border: '1px solid var(--border-default)',
                borderRadius: 'var(--radius-sm)',
                padding: '1.25rem',
                background: 'var(--bg-surface-elevated)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '1.1rem', fontWeight: 800 }} className="mono">
                  {selectedProperty.property_identifier || selectedProperty.custom_identifier || selectedProperty.id}
                </span>
                <span className="badge badge-partially-paid">
                  {getClassificationEmoji(selectedProperty.property_type)} {selectedProperty.property_type}
                </span>
              </div>

              <div style={{ fontSize: '0.9rem', color: 'var(--text-primary)', marginTop: '0.25rem' }}>
                📍 <strong>Premises Address:</strong> {selectedProperty.address_line}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                <span><strong>Locality:</strong> {selectedProperty.locality_name || 'Designated Beat'}</span>
                <span><strong>Ward:</strong> {selectedProperty.ward_number} ({selectedProperty.ward_name})</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-subtle)', paddingTop: '0.5rem' }}>
                <span><strong>Registered Citizen:</strong> {selectedProperty.citizen_name || 'Unassigned'}</span>
                <span><strong>Phone:</strong> {selectedProperty.citizen_mobile || '—'}</span>
              </div>
            </div>

            {/* Billing History for this Property */}
            <div>
              <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.95rem' }}>📑 Assessment Billing & Reconciliation Log</h4>
              {isDetailLoading ? (
                <div className="loading-container">
                  <div className="spinner"></div>
                  <div>Loading property ledger...</div>
                </div>
              ) : propertyBills.length === 0 ? (
                <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  No billing cycles recorded for this property.
                </div>
              ) : (
                <div className="table-container" style={{ maxHeight: '240px', overflowY: 'auto' }}>
                  <table className="table" style={{ fontSize: '0.85rem' }}>
                    <thead>
                      <tr>
                        <th>Bill Reference</th>
                        <th>Cycle</th>
                        <th>Amount Due</th>
                        <th>Amount Paid</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {propertyBills.map((b) => (
                        <tr key={b.id}>
                          <td className="mono">{b.bill_number}</td>
                          <td>{b.billing_period || '2026-11'}</td>
                          <td><strong>{formatPaise(b.amount_due_minor_units)}</strong></td>
                          <td>{formatPaise(b.amount_paid_minor_units)}</td>
                          <td>
                            <span className={`badge ${b.status === 'PAID' ? 'badge-paid' : 'badge-unpaid'}`} style={{ fontSize: '0.7rem' }}>
                              {b.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setIsDetailModalOpen(false)}
              >
                Close Ledger
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Register New Assessed Property Modal */}
      <Modal
        isOpen={isRegisterModalOpen}
        onClose={() => setIsRegisterModalOpen(false)}
        title="➕ Register New Municipal Assessed Premise"
      >
        <form onSubmit={handleRegisterProperty} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {regError && (
            <div className="alert alert-danger" role="alert">
              <span>⚠️</span>
              <div>{regError}</div>
            </div>
          )}

          {regSuccess && (
            <div className="alert alert-success" role="alert">
              <span>✓</span>
              <div>{regSuccess}</div>
            </div>
          )}

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Service Beat / Locality <span style={{ color: 'red' }}>*</span>
            </label>
            <select
              className="input"
              value={regLocalityId}
              onChange={(e) => setRegLocalityId(e.target.value)}
              required
              style={{ width: '100%', padding: '0.5rem' }}
            >
              {localities.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.locality_name} ({loc.ward_number || 'Ward 12'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Property Classification <span style={{ color: 'red' }}>*</span>
            </label>
            <select
              className="input"
              value={regPropertyType}
              onChange={(e) => setRegPropertyType(e.target.value)}
              required
              style={{ width: '100%', padding: '0.5rem' }}
            >
              <option value="RESIDENTIAL">🏠 Residential (₹150.00/mo)</option>
              <option value="COMMERCIAL">🏬 Commercial (₹500.00/mo)</option>
              <option value="INSTITUTIONAL">🏫 Institutional (₹750.00/mo)</option>
              <option value="INDUSTRIAL">🏭 Industrial (₹1,200.00/mo)</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Premises Address Line <span style={{ color: 'red' }}>*</span>
            </label>
            <input
              type="text"
              className="input"
              placeholder="e.g. No. 104, 2nd Cross, Doctors Colony"
              value={regAddressLine}
              onChange={(e) => setRegAddressLine(e.target.value)}
              required
              style={{ width: '100%', padding: '0.5rem' }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Custom Property ID / Assessment PIN (Optional)
            </label>
            <input
              type="text"
              className="input"
              placeholder="e.g. PROP-BCCC-2026-004 (auto-assigned if blank)"
              value={regCustomId}
              onChange={(e) => setRegCustomId(e.target.value)}
              style={{ width: '100%', padding: '0.5rem' }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIsRegisterModalOpen(false)}
              disabled={regSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={regSubmitting}
            >
              {regSubmitting ? 'Registering...' : 'Register Property'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
