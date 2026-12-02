import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type { Bill, Property, CitizenTrackingSnapshot } from '../../types/api.types';
import { formatPaise } from '../../utils/formatters';
import { getCurrentBillingPeriod, getBillingPeriodDates } from '../../utils/billing-calendar';

export interface NavigationParams {
  billingPeriod?: string;
  billIdToPay?: string;
}

interface CitizenDashboardProps {
  onNavigate: (tab: string, params?: NavigationParams) => void;
}

export const CitizenDashboard: React.FC<CitizenDashboardProps> = ({ onNavigate }) => {
  const { user, activeTenant } = useAuth();
  const [properties, setProperties] = useState<Property[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [trackingVehicles, setTrackingVehicles] = useState<CitizenTrackingSnapshot[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const currentPeriod = getCurrentBillingPeriod();
  const currentPeriodDates = getBillingPeriodDates(currentPeriod);

  useEffect(() => {
    const loadDashboardData = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const [propsRes, billsRes, trackingRes] = await Promise.allSettled([
          apiClient.listProperties(),
          apiClient.listCitizenBills({ billingPeriod: 'ALL' }),
          apiClient.getCitizenTracking(),
        ]);

        if (propsRes.status === 'fulfilled') {
          setProperties(propsRes.value.data);
        }
        if (billsRes.status === 'fulfilled') {
          setBills(billsRes.value.data.bills);
        }
        if (trackingRes.status === 'fulfilled') {
          setTrackingVehicles(trackingRes.value.data);
        }
      } catch (err: any) {
        setError(err.message || 'Failed to load dashboard data.');
      } finally {
        setIsLoading(false);
      }
    };

    loadDashboardData();
  }, [activeTenant]);

  // Categorize bills into active cycle vs prior period arrears
  const currentPeriodBills = bills.filter((b) => b.billing_period === currentPeriod);
  const currentPeriodUnpaid = currentPeriodBills.filter((b) => b.status === 'UNPAID' || b.status === 'PARTIALLY_PAID');
  const currentPeriodDuePaise = currentPeriodUnpaid.reduce((acc, b) => {
    const due = parseInt(b.amount_due_minor_units || '0', 10);
    const paid = parseInt(b.amount_paid_minor_units || '0', 10);
    return acc + Math.max(0, due - paid);
  }, 0);

  const priorArrearBills = bills.filter(
    (b) => b.billing_period !== currentPeriod && (b.status === 'UNPAID' || b.status === 'PARTIALLY_PAID')
  );
  const priorArrearPaise = priorArrearBills.reduce((acc, b) => {
    const due = parseInt(b.amount_due_minor_units || '0', 10);
    const paid = parseInt(b.amount_paid_minor_units || '0', 10);
    return acc + Math.max(0, due - paid);
  }, 0);

  const unpaidBills = bills.filter((b) => b.status === 'UNPAID' || b.status === 'PARTIALLY_PAID');
  const totalDuePaise = unpaidBills.reduce((acc, b) => {
    const due = parseInt(b.amount_due_minor_units || '0', 10);
    const paid = parseInt(b.amount_paid_minor_units || '0', 10);
    return acc + Math.max(0, due - paid);
  }, 0);

  const activeTruckCount = trackingVehicles.filter((v) => v.freshness === 'CURRENT').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Welcome & Municipal Jurisdiction Header */}
      <div className="card" style={{ background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(2, 132, 199, 0.08))' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.5rem' }}>
              <div className="badge badge-paid">Citizen Self-Service Portal</div>
              <div className="badge badge-partially-paid">
                Active Cycle: {currentPeriodDates.periodLabel} ({currentPeriod})
              </div>
            </div>
            <h2>Welcome back, {user?.fullName}</h2>
            <p style={{ marginTop: '0.25rem' }}>
              Jurisdiction: <strong>{activeTenant?.tenantName}</strong> • Registered Mobile: <span className="mono">{user?.mobileNumber}</span>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              const target = unpaidBills[0];
              onNavigate('citizen-bills', {
                billingPeriod: target ? target.billing_period : currentPeriod,
              });
            }}
          >
            💳 View & Pay Bills
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <span>⚠️</span>
          <div>{error}</div>
        </div>
      )}

      {/* KPI Tiles */}
      <div className="grid-cols-4">
        <div className="stat-tile">
          <div className="stat-label">🏠 Linked Properties</div>
          <div className="stat-value">{isLoading ? '—' : properties.length}</div>
          <div className="stat-sub">Registered service premises</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">💳 Outstanding Fee</div>
          <div className="stat-value" style={{ color: totalDuePaise > 0 ? 'var(--status-danger-text)' : 'var(--brand-primary)' }}>
            {isLoading ? '—' : formatPaise(totalDuePaise)}
          </div>
          <div className="stat-sub">
            {priorArrearBills.length > 0 && currentPeriodBills.length === 0
              ? `${priorArrearBills.length} prior arrear (${priorArrearBills[0].billing_period ? getBillingPeriodDates(priorArrearBills[0].billing_period).periodLabel : 'Prior Cycle'})`
              : `${unpaidBills.length} pending bill(s)`}
          </div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">🚛 Active Collection Trucks</div>
          <div className="stat-value" style={{ color: 'var(--brand-primary)' }}>
            {isLoading ? '—' : activeTruckCount}
          </div>
          <div className="stat-sub">Live in your neighborhood</div>
        </div>

        <div className="stat-tile">
          <div className="stat-label">📄 Sanitation Receipts</div>
          <div className="stat-value">{isLoading ? '—' : bills.filter((b) => b.status === 'PAID').length}</div>
          <div className="stat-sub">Settled municipal payments</div>
        </div>
      </div>

      {/* Quick Access Action Hub */}
      <div className="grid-cols-3">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🏠 Properties</h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('citizen-properties')}>
              Manage
            </button>
          </div>
          <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
            {properties.length > 0
              ? `You have ${properties.length} active registered property accounts in this municipality.`
              : 'No properties registered yet. Link your household to receive garbage collection services.'}
          </p>
          <button type="button" className="btn btn-secondary" style={{ width: '100%' }} onClick={() => onNavigate('citizen-properties')}>
            + Register New Property
          </button>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">💳 Sanitation Bills</h3>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('citizen-bills', { billingPeriod: 'ALL' })}
            >
              View All
            </button>
          </div>
          <div style={{ fontSize: '0.9rem', marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Active Cycle ({currentPeriodDates.periodLabel}): </span>
              <strong>
                {currentPeriodBills.length > 0
                  ? `${currentPeriodBills.length} bill(s) • ${formatPaise(currentPeriodDuePaise)} due`
                  : 'No bill invoiced yet (₹0.00)'}
              </strong>
            </div>

            {priorArrearBills.length > 0 && (
              <div style={{ color: 'var(--status-danger-text)' }}>
                <span>Prior Arrears: </span>
                <strong>
                  {formatPaise(priorArrearPaise)} ({priorArrearBills.length} bill from {priorArrearBills[0].billing_period ? getBillingPeriodDates(priorArrearBills[0].billing_period).periodLabel : 'Prior Cycle'})
                </strong>
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--border-default)', paddingTop: '0.4rem', marginTop: '0.2rem' }}>
              <span style={{ fontWeight: 600 }}>Total Account Outstanding: </span>
              <strong style={{ color: totalDuePaise > 0 ? 'var(--status-danger-text)' : 'var(--brand-primary)', fontSize: '1.05rem' }}>
                {formatPaise(totalDuePaise)}
              </strong>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            onClick={() => {
              const target = unpaidBills[0];
              onNavigate('citizen-bills', {
                billingPeriod: target ? target.billing_period : 'ALL',
                billIdToPay: target ? target.id : undefined,
              });
            }}
            disabled={unpaidBills.length === 0}
          >
            {unpaidBills.length > 0 ? `Pay Online • ${formatPaise(totalDuePaise)}` : 'Dues Cleared'}
          </button>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">📍 Vehicle Tracking</h3>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('citizen-tracking')}>
              Live Map
            </button>
          </div>
          <p style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
            {trackingVehicles.length > 0
              ? `${trackingVehicles.length} vehicle(s) on shifts across your registered localities.`
              : 'No collection trucks currently operating in your localities.'}
          </p>
          <button type="button" className="btn btn-secondary" style={{ width: '100%' }} onClick={() => onNavigate('citizen-tracking')}>
            View Truck Live Status →
          </button>
        </div>
      </div>
    </div>
  );
};
