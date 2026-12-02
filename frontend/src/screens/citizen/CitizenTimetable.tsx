import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  CitizenTimetableResult,
  DayOfWeek,
  Property,
  WasteCategory,
} from '../../types/api.types';
import { formatDate } from '../../utils/formatters';

const DAYS_OF_WEEK: DayOfWeek[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];

const WASTE_CATEGORY_META: Record<WasteCategory, { label: string; icon: string; badgeClass: string }> = {
  ORGANIC_WET: { label: 'Organic / Wet Waste', icon: '🟢', badgeClass: 'badge-paid' },
  RECYCLABLE_DRY: { label: 'Recyclable / Dry Waste', icon: '🔵', badgeClass: 'badge-status' },
  HAZARDOUS: { label: 'Domestic Hazardous / Sanitary', icon: '🔴', badgeClass: 'badge-overdue' },
  BULK: { label: 'Bulk / Garden / Debris', icon: '🟠', badgeClass: 'badge-partial' },
  MIXED: { label: 'General Mixed Solid Waste', icon: '🟣', badgeClass: 'badge-unpaid' },
};

function formatTimeWindow(startTime: string, endTime: string): string {
  // startTime, endTime format 'HH:MM:SS' or 'HH:MM'
  const cleanStart = startTime.slice(0, 5);
  const cleanEnd = endTime.slice(0, 5);
  return `${cleanStart} – ${cleanEnd}`;
}

function getTodayWeekday(): DayOfWeek {
  const dayIndex = new Date().getDay(); // 0 is Sunday, 1 is Monday
  const mapping: DayOfWeek[] = [
    'SUNDAY',
    'MONDAY',
    'TUESDAY',
    'WEDNESDAY',
    'THURSDAY',
    'FRIDAY',
    'SATURDAY',
  ];
  return mapping[dayIndex] || 'MONDAY';
}

export const CitizenTimetable: React.FC = () => {
  const { user, activeTenant } = useAuth();

  // State
  const [properties, setProperties] = useState<Property[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
  const [timetables, setTimetables] = useState<CitizenTimetableResult[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeDayFilter, setActiveDayFilter] = useState<DayOfWeek | 'ALL'>('ALL');

  const todayWeekday = getTodayWeekday();

  // Load registered properties for the authenticated citizen
  useEffect(() => {
    let isMounted = true;
    const fetchProperties = async () => {
      try {
        const res = await apiClient.listProperties();
        if (isMounted && res?.data) {
          setProperties(res.data);
        }
      } catch {
        // Fallback gracefully; citizen might not have linked properties yet
      }
    };
    fetchProperties();
    return () => {
      isMounted = false;
    };
  }, [activeTenant]);

  // Load timetable data for the authenticated citizen
  const loadTimetable = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getCitizenTimetable(
        selectedPropertyId ? { propertyId: selectedPropertyId } : undefined
      );
      if (res?.data) {
        setTimetables(res.data);
      } else {
        setTimetables([]);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load municipal collection timetable. Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, [selectedPropertyId]);

  useEffect(() => {
    loadTimetable();
  }, [loadTimetable]);

  const totalSchedulesCount = timetables.reduce((acc, t) => acc + (t.activeCount || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Header Banner */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.12), rgba(16, 185, 129, 0.08))',
          borderLeft: '4px solid var(--brand-primary)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <span className="badge badge-status">Citizen Sanitation Timetable</span>
              {!isLoading && (
                <span className="badge badge-paid">
                  {totalSchedulesCount} Active Route Slot(s)
                </span>
              )}
            </div>
            <h2>Waste Collection Schedules & Timetables</h2>
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
              Jurisdiction: <strong>{activeTenant?.tenantName || 'Municipal Authority'}</strong> • Registered Citizen:{' '}
              <strong>{user?.fullName}</strong>
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={loadTimetable}
              disabled={isLoading}
              aria-label="Refresh collection timetable"
            >
              🔄 Refresh
            </button>
          </div>
        </div>

        {/* Operational Timezone & Policy Notice */}
        <div
          style={{
            marginTop: '1rem',
            padding: '0.75rem 1rem',
            background: 'var(--bg-secondary)',
            borderRadius: '6px',
            fontSize: '0.85rem',
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <span>🕒</span>
          <div>
            <strong>Municipal Standard Local Time (IST):</strong> All collection windows reflect municipal local wall-clock
            operating hours. Only verified, active collection commitments applicable for your authorized premises are listed.
          </div>
        </div>
      </div>

      {/* Property Context Selector & Day Filter Bar */}
      <div className="card" style={{ padding: '1rem 1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          {/* Registered Premises Dropdown */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: '280px' }}>
            <label htmlFor="property-select" style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              🏠 Service Premises:
            </label>
            <select
              id="property-select"
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              className="form-control"
              style={{ width: 'auto', flex: 1, padding: '0.4rem 0.75rem', fontSize: '0.875rem' }}
              aria-label="Select registered property"
            >
              <option value="">All Registered Properties ({properties.length})</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.property_identifier} — {p.address_line} ({p.locality_name})
                </option>
              ))}
            </select>
          </div>

          {/* Weekday Quick Filter Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${activeDayFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveDayFilter('ALL')}
              aria-pressed={activeDayFilter === 'ALL'}
            >
              All Days
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeDayFilter === todayWeekday ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveDayFilter(todayWeekday)}
              style={{ border: todayWeekday === activeDayFilter ? undefined : '1px solid var(--brand-primary)' }}
              aria-pressed={activeDayFilter === todayWeekday}
            >
              ⭐ Today ({todayWeekday.slice(0, 3)})
            </button>
            {DAYS_OF_WEEK.map((day) => (
              <button
                key={day}
                type="button"
                className={`btn btn-sm ${activeDayFilter === day ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setActiveDayFilter(day)}
                aria-pressed={activeDayFilter === day}
              >
                {day.slice(0, 3)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Error Banner with Retry */}
      {error && (
        <div className="alert alert-danger" role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <span>⚠️</span>
            <div>
              <strong>Error Loading Timetable:</strong> {error}
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadTimetable}>
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {isLoading && (
        <div className="card" style={{ textAlign: 'center', padding: '3rem 1rem' }}>
          <div style={{ fontSize: '2.5rem', marginBottom: '1rem', animation: 'spin 1.5s linear infinite' }}>⏳</div>
          <h3 style={{ margin: 0, color: 'var(--text-primary)' }}>Loading Municipal Collection Schedules...</h3>
          <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
            Retrieving verified active collection streams for your micro-zone.
          </p>
        </div>
      )}

      {/* Timetable Results */}
      {!isLoading && !error && timetables.length === 0 && (
        <div className="card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
          <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📅</div>
          <h3 style={{ margin: 0, color: 'var(--text-primary)' }}>No Active Collection Schedules Found</h3>
          <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)', maxWidth: '540px', margin: '0.5rem auto 0' }}>
            There are currently no active waste collection schedules published for this locality context.
            If you recently linked a property, please allow the municipality to assign route timetables.
          </p>
        </div>
      )}

      {!isLoading && !error && timetables.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {timetables.map((item) => {
            // Determine days to display
            const daysToDisplay = activeDayFilter === 'ALL' ? DAYS_OF_WEEK : [activeDayFilter];

            // Count schedules in this locality under current filter
            const visibleSchedulesCount = daysToDisplay.reduce(
              (acc, day) => acc + (item.timetable[day]?.length || 0),
              0
            );

            return (
              <div key={item.locality.id} className="card" style={{ padding: '1.5rem' }}>
                {/* Locality Header */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    paddingBottom: '1rem',
                    borderBottom: '1px solid var(--border-subtle)',
                    marginBottom: '1.25rem',
                    gap: '0.75rem',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '1.25rem' }}>📍</span>
                      <h3 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--text-primary)' }}>
                        {item.locality.localityName}
                      </h3>
                      {item.locality.wardNumber && (
                        <span className="badge badge-secondary" style={{ fontSize: '0.75rem' }}>
                          Ward {item.locality.wardNumber}: {item.locality.wardName || 'Ward Area'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    <strong>{item.activeCount}</strong> active weekly slot(s)
                  </div>
                </div>

                {/* Day-by-day Timetable Grid */}
                {visibleSchedulesCount === 0 ? (
                  <div
                    style={{
                      padding: '1.5rem',
                      textAlign: 'center',
                      background: 'var(--bg-secondary)',
                      borderRadius: '8px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    No collection scheduled for <strong>{activeDayFilter}</strong> in this locality.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {daysToDisplay.map((day) => {
                      const daySchedules = item.timetable[day] || [];
                      if (daySchedules.length === 0) {
                        if (activeDayFilter !== 'ALL') {
                          return null;
                        }
                        return null; // Skip empty days in 'ALL' view to keep interface concise
                      }

                      const isToday = day === todayWeekday;

                      return (
                        <div
                          key={day}
                          style={{
                            border: isToday ? '2px solid var(--brand-primary)' : '1px solid var(--border-subtle)',
                            borderRadius: '8px',
                            background: isToday ? 'rgba(2, 132, 199, 0.04)' : 'var(--bg-secondary)',
                            padding: '1rem 1.25rem',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              marginBottom: '0.75rem',
                              flexWrap: 'wrap',
                              gap: '0.5rem',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <h4 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>
                                {day}
                              </h4>
                              {isToday && (
                                <span className="badge badge-paid" style={{ fontSize: '0.7rem' }}>
                                  TODAY'S COLLECTION
                                </span>
                              )}
                            </div>
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                              {daySchedules.length} stream(s) scheduled
                            </span>
                          </div>

                          {/* Collection Slots for this Day */}
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                              gap: '0.875rem',
                            }}
                          >
                            {daySchedules.map((schedule) => {
                              const meta = WASTE_CATEGORY_META[schedule.wasteCategory] || {
                                label: schedule.wasteCategory,
                                icon: '🗑️',
                                badgeClass: 'badge-secondary',
                              };

                              return (
                                <div
                                  key={schedule.id}
                                  style={{
                                    border: '1px solid var(--border-subtle)',
                                    borderRadius: '6px',
                                    background: 'var(--bg-primary)',
                                    padding: '0.875rem 1rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.5rem',
                                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                                  }}
                                >
                                  {/* Waste Category and Timing Window */}
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                      <span>{meta.icon}</span>
                                      <span className={`badge ${meta.badgeClass}`} style={{ fontSize: '0.75rem' }}>
                                        {meta.label}
                                      </span>
                                    </div>
                                    <div
                                      style={{
                                        fontSize: '0.9rem',
                                        fontWeight: 700,
                                        color: 'var(--brand-primary)',
                                        fontFamily: 'monospace',
                                      }}
                                    >
                                      ⏱️ {formatTimeWindow(schedule.startTime, schedule.endTime)}
                                    </div>
                                  </div>

                                  {/* Route Path & Vehicle/Driver Info */}
                                  <div style={{ fontSize: '0.825rem', color: 'var(--text-secondary)' }}>
                                    {schedule.routeName ? (
                                      <div>
                                        🛣️ <strong>Route:</strong> {schedule.routeName}
                                      </div>
                                    ) : (
                                      <div style={{ color: 'var(--text-muted)' }}>🛣️ Standard Locality Route</div>
                                    )}

                                    {schedule.vehicleRegistration && (
                                      <div style={{ marginTop: '0.2rem' }}>
                                        🚛 <strong>Truck:</strong> {schedule.vehicleRegistration}
                                        {schedule.vehicleLabel ? ` (${schedule.vehicleLabel})` : ''}
                                      </div>
                                    )}

                                    {schedule.driverName && (
                                      <div style={{ marginTop: '0.2rem' }}>
                                        👤 <strong>Driver/Lead:</strong> {schedule.driverName}
                                      </div>
                                    )}
                                  </div>

                                  {/* Effective Range and Recurrence */}
                                  <div
                                    style={{
                                      borderTop: '1px solid var(--border-subtle)',
                                      paddingTop: '0.4rem',
                                      marginTop: '0.25rem',
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      fontSize: '0.75rem',
                                      color: 'var(--text-muted)',
                                    }}
                                  >
                                    <span>🔁 {schedule.frequency || 'WEEKLY'}</span>
                                    <span>
                                      Effective: {formatDate(schedule.effectiveFrom)}
                                      {schedule.effectiveTo ? ` to ${formatDate(schedule.effectiveTo)}` : ' (Ongoing)'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
export default CitizenTimetable;
