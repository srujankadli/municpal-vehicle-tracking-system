import React, { useState, useEffect } from 'react';
import { apiClient } from '../../api/client';
import type { Property, Locality, Bill } from '../../types/api.types';
import { Modal } from '../../components/Modal';
import { formatPaise, formatDate } from '../../utils/formatters';

export const CitizenProperties: React.FC = () => {
  const [properties, setProperties] = useState<Property[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Registration Modal State
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [localityId, setLocalityId] = useState<string>('');
  const [propertyType, setPropertyType] = useState<string>('RESIDENTIAL');
  const [addressLine, setAddressLine] = useState<string>('');
  const [customIdentifier, setCustomIdentifier] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Status Change (Deactivation / Reactivation) Modal State
  const [statusProperty, setStatusProperty] = useState<Property | null>(null);
  const [statusAction, setStatusAction] = useState<'DEACTIVATE' | 'REACTIVATE' | null>(null);
  const [statusReason, setStatusReason] = useState<string>('');
  const [confirmedAcknowledged, setConfirmedAcknowledged] = useState<boolean>(false);
  const [isStatusSubmitting, setIsStatusSubmitting] = useState<boolean>(false);
  const [statusModalError, setStatusModalError] = useState<string | null>(null);

  // Property Bills History Modal State
  const [billsProperty, setBillsProperty] = useState<Property | null>(null);
  const [propertyBills, setPropertyBills] = useState<Bill[]>([]);
  const [isBillsLoading, setIsBillsLoading] = useState<boolean>(false);
  const [billsModalError, setBillsModalError] = useState<string | null>(null);

  const fetchPropertiesAndLocalities = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [propsRes, locsRes] = await Promise.all([
        apiClient.listProperties(),
        apiClient.getLocalities(),
      ]);
      setProperties(propsRes.data);
      setLocalities(locsRes.data);
      if (locsRes.data.length > 0 && !localityId) {
        setLocalityId(locsRes.data[0].id);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load property service accounts.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchPropertiesAndLocalities();
  }, []);

  const handleRegisterProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    if (!localityId || !addressLine.trim()) {
      setModalError('Please choose a locality and provide a complete address.');
      return;
    }

    setIsSubmitting(true);
    try {
      await apiClient.createProperty({
        localityId,
        propertyType,
        addressLine: addressLine.trim(),
        customIdentifier: customIdentifier.trim() || undefined,
      });

      setSuccessMessage('Property registered successfully! Linked to your citizen account.');
      setIsModalOpen(false);
      setAddressLine('');
      setCustomIdentifier('');
      fetchPropertiesAndLocalities();
    } catch (err: any) {
      setModalError(err.message || 'Property registration failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openStatusModal = (property: Property, action: 'DEACTIVATE' | 'REACTIVATE') => {
    setStatusProperty(property);
    setStatusAction(action);
    setStatusReason('');
    setConfirmedAcknowledged(false);
    setStatusModalError(null);
  };

  const handleConfirmStatusChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusProperty || !statusAction) return;

    if (!confirmedAcknowledged) {
      setStatusModalError('Please acknowledge the municipal record preservation condition.');
      return;
    }

    setIsStatusSubmitting(true);
    setStatusModalError(null);

    try {
      const newActiveStatus = statusAction === 'REACTIVATE';
      const res = await apiClient.updatePropertyStatus(
        statusProperty.id,
        newActiveStatus,
        statusReason.trim() || undefined
      );

      setSuccessMessage(res.message);
      setStatusProperty(null);
      setStatusAction(null);
      fetchPropertiesAndLocalities();
    } catch (err: any) {
      setStatusModalError(err.message || 'Failed to update property registration status.');
    } finally {
      setIsStatusSubmitting(false);
    }
  };

  const openBillsModal = async (property: Property) => {
    setBillsProperty(property);
    setIsBillsLoading(true);
    setBillsModalError(null);
    setPropertyBills([]);

    try {
      const res = await apiClient.getPropertyDetail(property.id);
      setPropertyBills(res.data.bills || []);
    } catch (err: any) {
      setBillsModalError(err.message || 'Failed to load property invoices.');
    } finally {
      setIsBillsLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2>🏠 My Registered Properties</h2>
          <p style={{ fontSize: '0.9rem' }}>
            Service premises linked to your account for solid waste pickup, vehicle tracking, and fee assessment
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={fetchPropertiesAndLocalities}>
            🔄 Refresh
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setModalError(null);
              setIsModalOpen(true);
            }}
          >
            + Register New Property
          </button>
        </div>
      </div>

      {successMessage && (
        <div className="alert alert-success" role="status">
          <span>✓</span>
          <div>{successMessage}</div>
        </div>
      )}

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {isLoading && (
        <div className="loading-container">
          <div className="spinner"></div>
          <div>Loading your properties...</div>
        </div>
      )}

      {!isLoading && properties.length === 0 && !error && (
        <div className="empty-state">
          <div className="empty-state-icon">🏠</div>
          <div className="empty-state-title">No Registered Properties Found</div>
          <div className="empty-state-desc">
            You do not currently have any properties linked to your account in this municipality. Register your residence or commercial establishment to view collection schedules and track assigned trucks.
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setIsModalOpen(true)}>
            Register First Property
          </button>
        </div>
      )}

      {!isLoading && properties.length > 0 && (
        <div className="grid-cols-2">
          {properties.map((p) => {
            const hasUnpaid = (p.unpaid_bills_count || 0) > 0;
            const outstandingPaise = parseInt(p.outstanding_minor_units || '0', 10);

            return (
              <div
                key={p.id}
                className="card"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  opacity: p.is_active ? 1 : 0.78,
                  borderLeft: p.is_active ? '4px solid var(--brand-primary)' : '4px solid #6b7280',
                }}
              >
                <div>
                  <div className="card-header" style={{ marginBottom: '0.75rem' }}>
                    <div>
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <span className="badge badge-partially-paid">{p.property_type}</span>
                        {p.is_active ? (
                          <span className="badge badge-paid">Active Registration</span>
                        ) : (
                          <span className="badge" style={{ background: 'rgba(107, 114, 128, 0.2)', color: '#9ca3af' }}>
                            Deactivated Premise
                          </span>
                        )}
                      </div>
                      <h3 style={{ fontSize: '1.1rem', margin: 0 }}>
                        {p.property_identifier || p.custom_identifier || 'Service Account'}
                      </h3>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.9rem' }}>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Address: </span>
                      <strong>{p.address_line}</strong>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Locality: </span>
                      {p.locality_name || 'Designated Locality'}
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>Ward: </span>
                      {p.ward_number ? `${p.ward_number} (${p.ward_name || ''})` : 'Assigned Ward'}
                    </div>

                    {/* Operational & Financial Snapshot */}
                    <div
                      style={{
                        marginTop: '0.5rem',
                        padding: '0.6rem 0.75rem',
                        background: 'rgba(0,0,0,0.15)',
                        borderRadius: '6px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '0.85rem',
                      }}
                    >
                      <div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>Invoiced Bills</div>
                        <strong>{p.bills_count || 0} bills</strong>
                      </div>
                      <div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>Pending Balance</div>
                        <strong style={{ color: hasUnpaid ? '#ef4444' : '#10b981' }}>
                          {formatPaise(outstandingPaise)}
                        </strong>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ fontSize: '0.75rem', padding: '0.2rem 0.5rem' }}
                        onClick={() => openBillsModal(p)}
                      >
                        📜 History
                      </button>
                    </div>

                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                      Property UUID: <span className="mono">{p.id}</span>
                    </div>
                  </div>
                </div>

                {/* Property Registration Management Actions */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: '1.25rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid var(--border-color, rgba(255,255,255,0.08))',
                  }}
                >
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    {p.is_active ? 'Eligible for collection' : 'Service suspended'}
                  </div>
                  <div>
                    {p.is_active ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                        onClick={() => openStatusModal(p, 'DEACTIVATE')}
                      >
                        Deactivate Property
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => openStatusModal(p, 'REACTIVATE')}
                      >
                        Reactivate Property
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Property Registration Modal */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Register New Property Service Account">
        {modalError && (
          <div className="alert alert-danger" role="alert">
            <span>⚠️</span>
            <div>{modalError}</div>
          </div>
        )}

        <form onSubmit={handleRegisterProperty}>
          <div className="form-group">
            <label htmlFor="modal-locality" className="form-label">
              Locality / Neighborhood <span style={{ color: 'var(--status-danger-text)' }}>*</span>
            </label>
            <select
              id="modal-locality"
              className="form-control"
              value={localityId}
              onChange={(e) => setLocalityId(e.target.value)}
              required
            >
              {localities.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.locality_name} {loc.ward_number ? `(${loc.ward_number})` : ''}
                </option>
              ))}
            </select>
            <div className="form-hint">Vehicle tracking is granted for vehicles active in your locality.</div>
          </div>

          <div className="form-group">
            <label htmlFor="modal-prop-type" className="form-label">
              Property Classification <span style={{ color: 'var(--status-danger-text)' }}>*</span>
            </label>
            <select
              id="modal-prop-type"
              className="form-control"
              value={propertyType}
              onChange={(e) => setPropertyType(e.target.value)}
              required
            >
              <option value="RESIDENTIAL">Residential Household (Flat / Individual House)</option>
              <option value="COMMERCIAL">Commercial (Shop / Restaurant / Office)</option>
              <option value="INSTITUTIONAL">Institutional (School / Clinic / Public Office)</option>
              <option value="INDUSTRIAL">Industrial (Workshop / Warehouse)</option>
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="modal-address" className="form-label">
              Premises Address <span style={{ color: 'var(--status-danger-text)' }}>*</span>
            </label>
            <textarea
              id="modal-address"
              className="form-control"
              rows={3}
              placeholder="e.g. Flat 302, Palm Heights, Main Cross Road"
              value={addressLine}
              onChange={(e) => setAddressLine(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="modal-custom-id" className="form-label">
              Custom Property Identifier / PIN (Optional)
            </label>
            <input
              id="modal-custom-id"
              type="text"
              className="form-control"
              placeholder="e.g. VH-PROP-2026-089"
              value={customIdentifier}
              onChange={(e) => setCustomIdentifier(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIsModalOpen(false)}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
              {isSubmitting ? 'Registering...' : 'Confirm Registration'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Property Status Change (Deactivation / Reactivation) Confirmation Modal */}
      {statusProperty && statusAction && (
        <Modal
          isOpen={true}
          onClose={() => {
            if (!isStatusSubmitting) {
              setStatusProperty(null);
              setStatusAction(null);
            }
          }}
          title={statusAction === 'DEACTIVATE' ? 'Confirm Property Service Deactivation' : 'Confirm Property Reactivation'}
        >
          {statusModalError && (
            <div className="alert alert-danger" role="alert">
              <span>⚠️</span>
              <div>{statusModalError}</div>
            </div>
          )}

          <form onSubmit={handleConfirmStatusChange}>
            {/* Property Identification Summary */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(0,0,0,0.2)',
                borderRadius: '6px',
                marginBottom: '1rem',
                fontSize: '0.9rem',
              }}
            >
              <div style={{ fontWeight: 600, fontSize: '1rem', marginBottom: '0.25rem' }}>
                {statusProperty.property_identifier || statusProperty.custom_identifier}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>{statusProperty.address_line}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                Locality: {statusProperty.locality_name} • Type: {statusProperty.property_type}
              </div>
            </div>

            {/* Explanation of Operational & Record Impact */}
            {statusAction === 'DEACTIVATE' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.9rem', lineHeight: 1.5 }}>
                <div className="alert alert-info" style={{ margin: 0 }}>
                  <span>ℹ️</span>
                  <div>
                    <strong>Audited Deactivation Policy:</strong> Deactivating this property will pause future sanitation fee assessment runs and remove live collection tracking permissions for this address.
                  </div>
                </div>

                <div style={{ padding: '0.75rem', background: 'rgba(239, 68, 68, 0.08)', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.2)' }}>
                  <div style={{ fontWeight: 600, color: '#ef4444', marginBottom: '0.25rem' }}>
                    🛡️ Permanent Record Preservation:
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    <li>All past municipal bills and payment transaction receipts are preserved intact.</li>
                    <li>Historical collection stop records and citizen complaints remain permanently logged.</li>
                    <li>This action is recorded in the municipal audit trail. Hard deletion is prevented.</li>
                  </ul>
                </div>

                {(statusProperty.unpaid_bills_count || 0) > 0 && (
                  <div className="alert alert-danger" style={{ margin: 0, fontSize: '0.85rem' }}>
                    <span>⚠️</span>
                    <div>
                      <strong>Outstanding Financial Obligation:</strong> This property has{' '}
                      <strong>{statusProperty.unpaid_bills_count} unpaid bill(s)</strong> totaling{' '}
                      <strong>{formatPaise(statusProperty.outstanding_minor_units || '0')}</strong>. Deactivation does not forgive prior assessment liabilities.
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="alert alert-info" style={{ margin: 0 }}>
                <span>ℹ️</span>
                <div>
                  <strong>Reactivation:</strong> Reactivating this property service account will restore scheduled garbage collection services and include this address in future municipal assessment billing cycles.
                </div>
              </div>
            )}

            {/* Reason Input */}
            <div className="form-group" style={{ marginTop: '1rem' }}>
              <label htmlFor="status-reason" className="form-label">
                Operational Reason / Note (Optional)
              </label>
              <input
                id="status-reason"
                type="text"
                className="form-control"
                placeholder={
                  statusAction === 'DEACTIVATE'
                    ? 'e.g. Vacated premises / sold property / temporary closure'
                    : 'e.g. Reoccupied premises / service restarted'
                }
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
              />
            </div>

            {/* Explicit Acknowledgment Checkbox */}
            <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '6px' }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', cursor: 'pointer', fontSize: '0.85rem' }}>
                <input
                  type="checkbox"
                  style={{ marginTop: '0.2rem' }}
                  checked={confirmedAcknowledged}
                  onChange={(e) => setConfirmedAcknowledged(e.target.checked)}
                  required
                />
                <span>
                  I confirm that I want to {statusAction.toLowerCase()} this property registration, and acknowledge that all historical financial and operational records remain permanently preserved.
                </span>
              </label>
            </div>

            {/* Modal Actions */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setStatusProperty(null);
                  setStatusAction(null);
                }}
                disabled={isStatusSubmitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={`btn ${statusAction === 'DEACTIVATE' ? 'btn-danger' : 'btn-primary'}`}
                disabled={isStatusSubmitting || !confirmedAcknowledged}
              >
                {isStatusSubmitting
                  ? 'Processing...'
                  : statusAction === 'DEACTIVATE'
                  ? 'Confirm Deactivation'
                  : 'Confirm Reactivation'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Property Bills & Invoices History Modal */}
      {billsProperty && (
        <Modal
          isOpen={true}
          onClose={() => setBillsProperty(null)}
          title={`Billing History: ${billsProperty.property_identifier || billsProperty.custom_identifier}`}
        >
          {billsModalError && (
            <div className="alert alert-danger" role="alert">
              <span>⚠️</span>
              <div>{billsModalError}</div>
            </div>
          )}

          <div style={{ fontSize: '0.9rem', marginBottom: '1rem', color: 'var(--text-secondary)' }}>
            Premises: <strong>{billsProperty.address_line}</strong> ({billsProperty.locality_name})
          </div>

          {isBillsLoading ? (
            <div className="loading-container" style={{ padding: '2rem' }}>
              <div className="spinner"></div>
              <div>Loading assessment invoices...</div>
            </div>
          ) : propertyBills.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: '2rem' }}>
              <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📄</div>
              <div style={{ fontWeight: 600 }}>No Bills Issued</div>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0' }}>
                No municipal waste assessment invoices have been generated for this property yet.
              </p>
            </div>
          ) : (
            <div className="table-container">
              <table className="table" aria-label="Property bills history table">
                <thead>
                  <tr>
                    <th>Bill Number</th>
                    <th>Period</th>
                    <th>Amount Due</th>
                    <th>Status</th>
                    <th>Due Date</th>
                  </tr>
                </thead>
                <tbody>
                  {propertyBills.map((b) => (
                    <tr key={b.id}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {b.bill_number}
                      </td>
                      <td style={{ fontSize: '0.85rem' }}>{b.billing_period || formatDate(b.billing_period_start)}</td>
                      <td>{formatPaise(b.amount_due_minor_units)}</td>
                      <td>
                        <span
                          className={`badge ${
                            b.status === 'PAID'
                              ? 'badge-paid'
                              : b.status === 'PARTIALLY_PAID'
                              ? 'badge-partially-paid'
                              : 'badge-unpaid'
                          }`}
                        >
                          {b.status}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.85rem' }}>{formatDate(b.due_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setBillsProperty(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
};
