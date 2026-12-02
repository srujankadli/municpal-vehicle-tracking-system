import React from 'react';
import { formatDate } from '../utils/formatters';

export interface CollectionDetailsProps {
  driverName?: string | null;
  assignedDriverName?: string | null;
  assigned_driver_name?: string | null;
  routeName?: string | null;
  assignedRouteName?: string | null;
  assigned_route_name?: string | null;
  locality_name?: string | null;
  localityName?: string | null;
  vehicleIdentifier?: string | null;
  assignedVehicleIdentifier?: string | null;
  assigned_vehicle_identifier?: string | null;
  collectionDate?: string | null;
  collection_date?: string | null;
  billingPeriod?: string | null;
  billing_period?: string | null;
  driverAccountMasked?: string | null;
  driver_account_masked?: string | null;
  driverAccountStatus?: string | null;
  driver_account_status?: string | null;
  compact?: boolean;
}

export const CollectionDetails: React.FC<CollectionDetailsProps> = ({
  driverName,
  assignedDriverName,
  assigned_driver_name,
  routeName,
  assignedRouteName,
  assigned_route_name,
  locality_name,
  localityName,
  vehicleIdentifier,
  assignedVehicleIdentifier,
  assigned_vehicle_identifier,
  collectionDate,
  collection_date,
  billingPeriod,
  billing_period,
  driverAccountMasked,
  driver_account_masked,
  driverAccountStatus,
  driver_account_status,
  compact = false,
}) => {
  const effectiveDriver = driverName || assignedDriverName || assigned_driver_name || null;
  const effectiveRoute = routeName || assignedRouteName || assigned_route_name || localityName || locality_name || null;
  const effectiveVehicle = vehicleIdentifier || assignedVehicleIdentifier || assigned_vehicle_identifier || null;
  const effectiveDate = collectionDate || collection_date || null;
  const effectivePeriod = billingPeriod || billing_period || null;
  const effectiveAcct = driverAccountMasked || driver_account_masked || null;
  const effectiveStatus = driverAccountStatus || driver_account_status || null;

  return (
    <div
      style={{
        marginTop: compact ? '0.35rem' : '0.75rem',
        padding: compact ? '0.5rem 0.75rem' : '0.85rem 1rem',
        borderRadius: 'var(--radius-md)',
        background: 'rgba(16, 185, 129, 0.05)',
        border: '1px solid rgba(16, 185, 129, 0.2)',
        fontSize: compact ? '0.8rem' : '0.85rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.4rem',
          fontWeight: 600,
          color: 'var(--brand-primary)',
          marginBottom: compact ? '0.25rem' : '0.5rem',
        }}
      >
        <span>🚛</span>
        <span>Collection Details</span>
      </div>

      {effectiveDriver ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: compact ? '1fr' : 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: compact ? '0.25rem' : '0.5rem',
            color: 'var(--text-secondary)',
          }}
        >
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Assigned Driver: </span>
            <strong style={{ color: 'var(--text-primary)' }}>{effectiveDriver}</strong>
          </div>
          {effectiveRoute && (
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Route: </span>
              <span>{effectiveRoute}</span>
            </div>
          )}
          {effectiveVehicle && (
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Vehicle: </span>
              <span className="mono">{effectiveVehicle}</span>
            </div>
          )}
          {effectiveAcct && effectiveStatus === 'VERIFIED' && (
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Receiving UPI: </span>
              <span className="mono" style={{ color: 'var(--status-success-text)', fontWeight: 600 }}>
                {effectiveAcct} ✅ (Verified)
              </span>
            </div>
          )}
          {(effectiveDate || effectivePeriod) && (
            <div>
              <span style={{ color: 'var(--text-muted)' }}>Collection / Period: </span>
              <span>{effectiveDate ? formatDate(effectiveDate) : effectivePeriod}</span>
            </div>
          )}
        </div>
      ) : (
        <div style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>
          Driver assignment not available
        </div>
      )}
    </div>
  );
};
