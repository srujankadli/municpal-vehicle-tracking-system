import React, { useState, useEffect } from 'react';
import { apiClient } from '../../../api/client';
import type { DriverAssignedStop } from '../../../types/api.types';
import { HouseholdFineModal } from './HouseholdFineModal';
import { RoadsideFineModal } from './RoadsideFineModal';

interface DriverEnforcementCenterProps {
  stops: DriverAssignedStop[];
  onFineIssued: () => void;
}

export const DriverEnforcementCenter: React.FC<DriverEnforcementCenterProps> = ({
  stops,
  onFineIssued,
}) => {
  const [householdModalOpen, setHouseholdModalOpen] = useState<boolean>(false);
  const [roadsideModalOpen, setRoadsideModalOpen] = useState<boolean>(false);
  const [todaySchedule, setTodaySchedule] = useState<{
    dayOfWeek: string;
    categoryLabel: string;
    binColor: string;
    standardFinePaise: number;
  } | null>(null);

  const [finesSummary, setFinesSummary] = useState<{
    household_fines_today: number;
    household_fines_amount_paise: number;
    roadside_fines_today: number;
    roadside_fines_amount_paise: number;
    total_fines_amount_today_paise: number;
  }>({
    household_fines_today: 0,
    household_fines_amount_paise: 0,
    roadside_fines_today: 0,
    roadside_fines_amount_paise: 0,
    total_fines_amount_today_paise: 0,
  });

  const loadEnforcementData = async () => {
    try {
      const [schedRes, sumRes] = await Promise.all([
        apiClient.getTodaySchedule(),
        apiClient.getDriverFinesSummary(),
      ]);
      if (schedRes?.schedule) {
        setTodaySchedule(schedRes.schedule);
      }
      if (sumRes?.stats) {
        setFinesSummary(sumRes.stats);
      }
    } catch {
      // Non-fatal
    }
  };

  useEffect(() => {
    loadEnforcementData();
  }, []);

  const handleFineSuccess = () => {
    loadEnforcementData();
    onFineIssued();
  };

  return (
    <>
      <div
        style={{
          background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.95), rgba(15, 23, 42, 0.98))',
          border: '2px solid var(--brand-primary)',
          borderRadius: '12px',
          padding: '1.25rem',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
          marginBottom: '1.5rem',
          color: '#ffffff',
        }}
      >
        {/* Authority Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem', flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  backgroundColor: 'rgba(16, 185, 129, 0.2)',
                  color: '#10b981',
                  border: '1px solid #10b981',
                  borderRadius: '9999px',
                  padding: '3px 10px',
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                <span>🛡️</span> Statutory Municipal Enforcement Authority Active
              </span>
              <span
                style={{
                  backgroundColor: 'rgba(59, 130, 246, 0.2)',
                  color: '#60a5fa',
                  border: '1px solid rgba(59, 130, 246, 0.4)',
                  borderRadius: '9999px',
                  padding: '3px 10px',
                  fontSize: '0.7rem',
                  fontWeight: 600,
                }}
              >
                Doorstep & Roadside Penalties Empowered
              </span>
            </div>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 800, margin: '0.25rem 0', color: '#ffffff' }}>
              Driver Waste Segregation & Cleanliness Enforcement Center
            </h3>
            <p style={{ fontSize: '0.8125rem', color: '#94a3b8', margin: 0, lineHeight: 1.45 }}>
              Under Greater Bengaluru Municipal Solid Waste Bylaws, collection drivers visiting premises have legal authority to levy on-the-spot financial penalties with mandatory photographic evidence for non-segregation and illegal street dumping.
            </p>
          </div>
        </div>

        {/* Dynamic Timetable Match Callout */}
        <div
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            borderRadius: '8px',
            padding: '0.875rem 1rem',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '8px',
                backgroundColor: todaySchedule?.binColor === 'Green' ? '#10b981' : todaySchedule?.binColor === 'Blue' ? '#3b82f6' : '#ef4444',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.25rem',
                flexShrink: 0,
              }}
            >
              {todaySchedule?.binColor === 'Green' ? '🥬' : todaySchedule?.binColor === 'Blue' ? '📦' : '☣️'}
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: '#94a3b8', fontWeight: 600 }}>
                📅 Today's Statutory Waste Mandate ({todaySchedule?.dayOfWeek || 'Today'})
              </div>
              <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#f8fafc' }}>
                {todaySchedule?.categoryLabel || 'Wet / Organic Waste (Kitchen & Food Residuals)'}{' '}
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#10b981' }}>
                  [{todaySchedule?.binColor || 'Green'} Bin Only]
                </span>
              </div>
              <div style={{ fontSize: '0.7rem', color: '#cbd5e1', marginTop: '2px' }}>
                Rule: If resident presents Dry or Mixed waste today, driver must issue fine of ₹{((todaySchedule?.standardFinePaise || 20000) / 100).toFixed(2)}.
              </div>
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f59e0b' }}>
              Standard Penalty: ₹{((todaySchedule?.standardFinePaise || 20000) / 100).toFixed(2)}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
              Mandatory Photo Proof Required
            </div>
          </div>
        </div>

        {/* PRIMARY ACTION BUTTONS */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setHouseholdModalOpen(true)}
            style={{
              padding: '0.85rem 1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              backgroundColor: '#dc2626',
              borderColor: '#dc2626',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '0.875rem',
              boxShadow: '0 2px 10px rgba(220, 38, 38, 0.4)',
              cursor: 'pointer',
            }}
          >
            <span>🏡</span>
            <span>Issue Household Waste Segregation Fine</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRoadsideModalOpen(true)}
            style={{
              padding: '0.85rem 1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              borderColor: '#f59e0b',
              color: '#f59e0b',
              backgroundColor: 'rgba(245, 158, 11, 0.1)',
              fontWeight: 700,
              fontSize: '0.875rem',
              cursor: 'pointer',
            }}
          >
            <span>🚨</span>
            <span>Issue Roadside Littering / Street Dump Fine</span>
          </button>
        </div>

        {/* Real-Time Shift Enforcement KPI Counters */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '0.5rem',
            paddingTop: '0.75rem',
            borderTop: '1px solid rgba(255, 255, 255, 0.1)',
          }}
        >
          <div style={{ textAlign: 'center', backgroundColor: 'rgba(255, 255, 255, 0.03)', padding: '0.5rem', borderRadius: '6px' }}>
            <div style={{ fontSize: '0.6875rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Household Fines Today</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#f87171', marginTop: '2px' }}>
              {finesSummary.household_fines_today}
            </div>
            <div style={{ fontSize: '0.65rem', color: '#cbd5e1' }}>
              ₹{(finesSummary.household_fines_amount_paise / 100).toFixed(2)} levied
            </div>
          </div>

          <div style={{ textAlign: 'center', backgroundColor: 'rgba(255, 255, 255, 0.03)', padding: '0.5rem', borderRadius: '6px' }}>
            <div style={{ fontSize: '0.6875rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Roadside Penalties</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#fbbf24', marginTop: '2px' }}>
              {finesSummary.roadside_fines_today}
            </div>
            <div style={{ fontSize: '0.65rem', color: '#cbd5e1' }}>
              ₹{(finesSummary.roadside_fines_amount_paise / 100).toFixed(2)} levied
            </div>
          </div>

          <div style={{ textAlign: 'center', backgroundColor: 'rgba(255, 255, 255, 0.03)', padding: '0.5rem', borderRadius: '6px' }}>
            <div style={{ fontSize: '0.6875rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Total Statutory Dues</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#38bdf8', marginTop: '2px' }}>
              ₹{(finesSummary.total_fines_amount_today_paise / 100).toFixed(2)}
            </div>
            <div style={{ fontSize: '0.65rem', color: '#cbd5e1' }}>Active in Ledger</div>
          </div>
        </div>
      </div>

      {/* Household Segregation Fine Modal */}
      <HouseholdFineModal
        isOpen={householdModalOpen}
        onClose={() => setHouseholdModalOpen(false)}
        onSuccess={handleFineSuccess}
        stops={stops}
      />

      {/* Roadside Littering Fine Modal */}
      <RoadsideFineModal
        isOpen={roadsideModalOpen}
        onClose={() => setRoadsideModalOpen(false)}
        onSuccess={handleFineSuccess}
      />
    </>
  );
};
