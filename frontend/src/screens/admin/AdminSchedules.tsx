import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/client';
import type {
  CollectionScheduleRecord,
  CreateScheduleInput,
  DayOfWeek,
  Locality,
  ScheduleFrequency,
  UpdateScheduleInput,
  WasteCategory,
} from '../../types/api.types';
import { formatDate, formatDateTime } from '../../utils/formatters';

const DAYS_OF_WEEK: DayOfWeek[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];

const WASTE_CATEGORIES: WasteCategory[] = [
  'ORGANIC_WET',
  'RECYCLABLE_DRY',
  'HAZARDOUS',
  'BULK',
  'MIXED',
];

const FREQUENCIES: ScheduleFrequency[] = ['WEEKLY', 'BIWEEKLY', 'DAILY', 'MONTHLY'];

const WASTE_CATEGORY_META: Record<WasteCategory, { label: string; icon: string; badgeClass: string }> = {
  ORGANIC_WET: { label: 'Organic / Wet Waste', icon: '🟢', badgeClass: 'badge-paid' },
  RECYCLABLE_DRY: { label: 'Recyclable / Dry Waste', icon: '🔵', badgeClass: 'badge-status' },
  HAZARDOUS: { label: 'Hazardous / Sanitary', icon: '🔴', badgeClass: 'badge-overdue' },
  BULK: { label: 'Bulk / Debris Waste', icon: '🟠', badgeClass: 'badge-partial' },
  MIXED: { label: 'Mixed Solid Waste', icon: '🟣', badgeClass: 'badge-unpaid' },
};

function formatTimeWindow(startTime: string, endTime: string): string {
  const cleanStart = startTime.slice(0, 5);
  const cleanEnd = endTime.slice(0, 5);
  return `${cleanStart} – ${cleanEnd}`;
}

interface AdminSchedulesProps {
  onSelectDriver?: (driverUserId: string) => void;
}

export const AdminSchedules: React.FC<AdminSchedulesProps> = ({ onSelectDriver }) => {
  const { user, activeTenant, activeRole } = useAuth();

  // Role Security Guard: Municipal Authority roles only
  const isAuthorizedStaff = [
    'MUNICIPAL_ADMIN',
    'FIELD_SUPERVISOR',
    'SUPERVISOR',
    'SUPER_ADMIN',
    'OFFICER',
  ].includes(activeRole || '');

  // Reference data
  const [localities, setLocalities] = useState<Locality[]>([]);

  // Filters & List state
  const [schedules, setSchedules] = useState<CollectionScheduleRecord[]>([]);
  const [localityFilter, setLocalityFilter] = useState<string>('');
  const [dayFilter, setDayFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [activeFilter, setActiveFilter] = useState<string>(''); // '', 'true', 'false'
  const [effectiveDateFilter, setEffectiveDateFilter] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);

  // Inspector modal state
  const [inspectedSchedule, setInspectedSchedule] = useState<CollectionScheduleRecord | null>(null);

  // Form modal state (Create / Edit)
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [formLocalityId, setFormLocalityId] = useState<string>('');
  const [formRouteName, setFormRouteName] = useState<string>('');
  const [formDayOfWeek, setFormDayOfWeek] = useState<DayOfWeek>('MONDAY');
  const [formFrequency, setFormFrequency] = useState<ScheduleFrequency>('WEEKLY');
  const [formWasteCategory, setFormWasteCategory] = useState<WasteCategory>('ORGANIC_WET');
  const [formStartTime, setFormStartTime] = useState<string>('07:00');
  const [formEndTime, setFormEndTime] = useState<string>('09:30');
  const [formEffectiveFrom, setFormEffectiveFrom] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [formEffectiveTo, setFormEffectiveTo] = useState<string>('');
  const [formIsActive, setFormIsActive] = useState<boolean>(true);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Delete confirmation modal state
  const [deletingSchedule, setDeletingSchedule] = useState<CollectionScheduleRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Load localities for filtering and form selection
  useEffect(() => {
    let isMounted = true;
    const fetchLocalities = async () => {
      try {
        const res = await apiClient.listLocalities();
        if (isMounted && res?.data) {
          setLocalities(res.data);
          if (res.data.length > 0 && !formLocalityId) {
            setFormLocalityId(res.data[0].id);
          }
        }
      } catch {
        // Fallback
      }
    };
    if (isAuthorizedStaff) {
      fetchLocalities();
    }
    return () => {
      isMounted = false;
    };
  }, [activeTenant, isAuthorizedStaff]);

  // Load schedules list
  const loadSchedules = useCallback(async () => {
    if (!isAuthorizedStaff) return;
    setIsLoading(true);
    setListError(null);
    try {
      const res = await apiClient.listStaffSchedules({
        page: currentPage,
        limit: 12,
        localityId: localityFilter || undefined,
        dayOfWeek: (dayFilter as DayOfWeek) || undefined,
        wasteCategory: (categoryFilter as WasteCategory) || undefined,
        isActive: activeFilter === '' ? undefined : activeFilter === 'true',
        effectiveDate: effectiveDateFilter || undefined,
      });

      if (res?.data) {
        setSchedules(res.data.schedules || []);
        setTotalCount(res.data.pagination.totalCount || 0);
        setTotalPages(res.data.pagination.totalPages || 1);
      }
    } catch (err: any) {
      setListError(err?.message || 'Failed to load waste collection schedules.');
    } finally {
      setIsLoading(false);
    }
  }, [
    isAuthorizedStaff,
    currentPage,
    localityFilter,
    dayFilter,
    categoryFilter,
    activeFilter,
    effectiveDateFilter,
  ]);

  useEffect(() => {
    loadSchedules();
  }, [loadSchedules]);

  // Open Create Form
  const handleOpenCreate = () => {
    setEditingScheduleId(null);
    setFormLocalityId(localities[0]?.id || '');
    setFormRouteName('');
    setFormDayOfWeek('MONDAY');
    setFormFrequency('WEEKLY');
    setFormWasteCategory('ORGANIC_WET');
    setFormStartTime('07:00');
    setFormEndTime('09:30');
    setFormEffectiveFrom(new Date().toISOString().slice(0, 10));
    setFormEffectiveTo('');
    setFormIsActive(true);
    setFormError(null);
    setIsFormOpen(true);
  };

  // Open Edit Form
  const handleOpenEdit = (schedule: CollectionScheduleRecord) => {
    setEditingScheduleId(schedule.id);
    setFormLocalityId(schedule.localityId);
    setFormRouteName(schedule.routeName || '');
    setFormDayOfWeek(schedule.dayOfWeek);
    setFormFrequency(schedule.frequency || 'WEEKLY');
    setFormWasteCategory(schedule.wasteCategory);
    setFormStartTime(schedule.startTime.slice(0, 5));
    setFormEndTime(schedule.endTime.slice(0, 5));
    setFormEffectiveFrom(schedule.effectiveFrom ? schedule.effectiveFrom.slice(0, 10) : '');
    setFormEffectiveTo(schedule.effectiveTo ? schedule.effectiveTo.slice(0, 10) : '');
    setFormIsActive(schedule.isActive);
    setFormError(null);
    setIsFormOpen(true);
  };

  // Client-side validation before submission
  const validateForm = (): string | null => {
    if (!formLocalityId) {
      return 'Locality is required.';
    }
    if (!formDayOfWeek) {
      return 'Day of week is required.';
    }
    if (!formWasteCategory) {
      return 'Waste category is required.';
    }
    if (!formStartTime || !formEndTime) {
      return 'Start time and end time are required.';
    }
    if (formEndTime <= formStartTime) {
      return 'Time window error: End time must be strictly after start time.';
    }
    if (formEffectiveTo && formEffectiveFrom && formEffectiveTo < formEffectiveFrom) {
      return 'Date range error: Effective To date cannot precede Effective From date.';
    }
    return null;
  };

  // Submit Create or Edit Form
  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const validationError = validateForm();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingScheduleId) {
        // Update
        const payload: UpdateScheduleInput = {
          localityId: formLocalityId,
          routeName: formRouteName.trim() || null,
          dayOfWeek: formDayOfWeek,
          frequency: formFrequency,
          wasteCategory: formWasteCategory,
          startTime: formStartTime,
          endTime: formEndTime,
          effectiveFrom: formEffectiveFrom || undefined,
          effectiveTo: formEffectiveTo ? formEffectiveTo : null,
          isActive: formIsActive,
        };

        const res = await apiClient.updateSchedule(editingScheduleId, payload);
        setActionSuccess(`Schedule updated successfully: ${res.data.dayOfWeek} (${res.data.wasteCategory})`);
      } else {
        // Create
        const payload: CreateScheduleInput = {
          localityId: formLocalityId,
          routeName: formRouteName.trim() || undefined,
          dayOfWeek: formDayOfWeek,
          frequency: formFrequency,
          wasteCategory: formWasteCategory,
          startTime: formStartTime,
          endTime: formEndTime,
          effectiveFrom: formEffectiveFrom || undefined,
          effectiveTo: formEffectiveTo || undefined,
          isActive: formIsActive,
        };

        const res = await apiClient.createSchedule(payload);
        setActionSuccess(`New collection schedule created: ${res.data.dayOfWeek} (${res.data.wasteCategory})`);
      }

      setIsFormOpen(false);
      loadSchedules();
    } catch (err: any) {
      // Preserve form data on error; display server error
      const code = err.code || err.status || '';
      const msg = err.message || 'Operation failed.';
      setFormError(`[${code}] ${msg}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle Schedule Active Status directly from table
  const handleToggleActive = async (schedule: CollectionScheduleRecord) => {
    try {
      await apiClient.updateSchedule(schedule.id, {
        isActive: !schedule.isActive,
      });
      setActionSuccess(`Schedule ${schedule.isActive ? 'deactivated' : 'activated'} successfully.`);
      loadSchedules();
    } catch (err: any) {
      setListError(err.message || 'Failed to update schedule status.');
    }
  };

  // Confirm and Execute Deletion
  const handleConfirmDelete = async () => {
    if (!deletingSchedule) return;
    setIsDeleting(true);
    try {
      await apiClient.deleteSchedule(deletingSchedule.id);
      setActionSuccess('Schedule removed / deactivated successfully.');
      setDeletingSchedule(null);
      loadSchedules();
    } catch (err: any) {
      setListError(err.message || 'Failed to remove schedule.');
    } finally {
      setIsDeleting(false);
    }
  };

  // Access Forbidden Screen for Unauthorized Roles
  if (!isAuthorizedStaff) {
    return (
      <div className="card" style={{ borderLeft: '4px solid var(--status-danger-border)', margin: '2rem auto', maxWidth: '800px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', padding: '1.25rem' }}>
          <span style={{ fontSize: '2.5rem' }}>⛔</span>
          <div>
            <h3 style={{ color: 'var(--status-danger-text)', margin: 0, fontSize: '1.25rem' }}>
              Access Forbidden (HTTP 403) — Schedule Management Prohibited
            </h3>
            <p style={{ marginTop: '0.5rem', color: 'var(--text-secondary)' }}>
              Only authorized municipal sanitation administrators and field supervisors are permitted to create,
              modify, or deactivate waste collection schedules. Citizens and vehicle drivers must use their designated portals.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Header Banner */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.12), rgba(99, 102, 241, 0.08))',
          borderLeft: '4px solid var(--brand-primary)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <div className="badge badge-status" style={{ marginBottom: '0.5rem' }}>
              Municipal Operations Console
            </div>
            <h2>Waste Collection Schedules & Route Planning</h2>
            <p style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
              Municipality: <strong>{activeTenant?.tenantName}</strong> • Supervisor: <strong>{user?.fullName}</strong> ({activeRole})
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadSchedules} disabled={isLoading}>
              🔄 Refresh List
            </button>
            <button type="button" className="btn btn-primary" onClick={handleOpenCreate}>
              ➕ New Collection Schedule
            </button>
          </div>
        </div>
      </div>

      {/* Action Notification Messages */}
      {actionSuccess && (
        <div className="alert alert-success" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span>✅</span>
            <div>{actionSuccess}</div>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setActionSuccess(null)}>
            Dismiss
          </button>
        </div>
      )}

      {listError && (
        <div className="alert alert-danger" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span>⚠️</span>
            <div>{listError}</div>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setListError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Filter and Query Toolbar */}
      <div className="card" style={{ padding: '1.25rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.875rem' }}>
          {/* Locality Filter */}
          <div>
            <label htmlFor="filter-locality" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Locality / Micro-Zone
            </label>
            <select
              id="filter-locality"
              value={localityFilter}
              onChange={(e) => {
                setLocalityFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            >
              <option value="">All Localities</option>
              {localities.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.locality_name}
                </option>
              ))}
            </select>
          </div>

          {/* Weekday Filter */}
          <div>
            <label htmlFor="filter-day" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Weekday
            </label>
            <select
              id="filter-day"
              value={dayFilter}
              onChange={(e) => {
                setDayFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            >
              <option value="">All Days</option>
              {DAYS_OF_WEEK.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          {/* Waste Category Filter */}
          <div>
            <label htmlFor="filter-category" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Waste Category
            </label>
            <select
              id="filter-category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            >
              <option value="">All Waste Streams</option>
              {WASTE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {WASTE_CATEGORY_META[cat].label}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div>
            <label htmlFor="filter-active" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Active State
            </label>
            <select
              id="filter-active"
              value={activeFilter}
              onChange={(e) => {
                setActiveFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            >
              <option value="">All Statuses</option>
              <option value="true">Active Only</option>
              <option value="false">Inactive Only</option>
            </select>
          </div>

          {/* Effective Date Filter */}
          <div>
            <label htmlFor="filter-date" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Effective On Date
            </label>
            <input
              id="filter-date"
              type="date"
              value={effectiveDateFilter}
              onChange={(e) => {
                setEffectiveDateFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="form-control"
              style={{ marginTop: '0.25rem', fontSize: '0.875rem' }}
            />
          </div>
        </div>

        {/* Filter Reset Button */}
        {(localityFilter || dayFilter || categoryFilter || activeFilter || effectiveDateFilter) && (
          <div style={{ marginTop: '0.75rem', textAlign: 'right' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setLocalityFilter('');
                setDayFilter('');
                setCategoryFilter('');
                setActiveFilter('');
                setEffectiveDateFilter('');
                setCurrentPage(1);
              }}
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>

      {/* Schedules Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--text-primary)' }}>
            Configured Schedules ({totalCount})
          </h3>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            Page {currentPage} of {totalPages}
          </span>
        </div>

        {isLoading ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>⏳</div>
            Loading schedules...
          </div>
        ) : schedules.length === 0 ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📅</div>
            No schedules match the selected criteria.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: 'var(--bg-secondary)', textAlign: 'left', borderBottom: '1px solid var(--border-subtle)' }}>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Status</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Day & Time</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Waste Stream</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Locality & Ward</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Route & Fleet</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Effective Range</th>
                  <th style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {schedules.map((schedule) => {
                  const meta = WASTE_CATEGORY_META[schedule.wasteCategory] || {
                    label: schedule.wasteCategory,
                    icon: '🗑️',
                    badgeClass: 'badge-secondary',
                  };

                  return (
                    <tr
                      key={schedule.id}
                      style={{
                        borderBottom: '1px solid var(--border-subtle)',
                        opacity: schedule.isActive ? 1 : 0.65,
                      }}
                    >
                      {/* Active Status Badge */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <span
                          className={`badge ${schedule.isActive ? 'badge-paid' : 'badge-overdue'}`}
                          style={{ fontSize: '0.75rem', cursor: 'pointer' }}
                          onClick={() => handleToggleActive(schedule)}
                          title="Click to toggle active status"
                        >
                          {schedule.isActive ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                      </td>

                      {/* Day & Time Window */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{schedule.dayOfWeek}</div>
                        <div style={{ fontSize: '0.85rem', color: 'var(--brand-primary)', fontFamily: 'monospace' }}>
                          ⏱️ {formatTimeWindow(schedule.startTime, schedule.endTime)}
                        </div>
                      </td>

                      {/* Waste Stream */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <span>{meta.icon}</span>
                          <span className={`badge ${meta.badgeClass}`} style={{ fontSize: '0.75rem' }}>
                            {meta.label}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                          Freq: {schedule.frequency || 'WEEKLY'}
                        </div>
                      </td>

                      {/* Locality & Ward */}
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ fontWeight: 600 }}>{schedule.localityName || 'Locality'}</div>
                        {schedule.wardNumber && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            Ward {schedule.wardNumber} ({schedule.wardName || 'Area'})
                          </div>
                        )}
                      </td>

                      {/* Route & Fleet Assignment */}
                      <td style={{ padding: '0.75rem 1rem', fontSize: '0.825rem' }}>
                        <div>{schedule.routeName ? `🛣️ ${schedule.routeName}` : <span style={{ color: 'var(--text-muted)' }}>Standard</span>}</div>
                        {schedule.vehicleRegistration && (
                          <div style={{ color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                            🚛 {schedule.vehicleRegistration}
                          </div>
                        )}
                        {schedule.driverName && (
                          <div style={{ color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {onSelectDriver && schedule.driverUserId ? (
                              <button
                                type="button"
                                onClick={() => onSelectDriver(schedule.driverUserId!)}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  color: 'var(--brand-primary)',
                                  cursor: 'pointer',
                                  textDecoration: 'underline',
                                  fontSize: 'inherit',
                                }}
                                title="View Driver Workforce Profile"
                              >
                                👤 {schedule.driverName}
                              </button>
                            ) : (
                              <span>👤 {schedule.driverName}</span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Effective Range */}
                      <td style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                        <div>From: {formatDate(schedule.effectiveFrom)}</div>
                        <div>To: {schedule.effectiveTo ? formatDate(schedule.effectiveTo) : 'Ongoing'}</div>
                      </td>

                      {/* Actions */}
                      <td style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.35rem' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setInspectedSchedule(schedule)}
                            title="Inspect complete metadata"
                          >
                            👁️
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleOpenEdit(schedule)}
                            title="Edit schedule"
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ color: 'var(--status-danger-text)' }}
                            onClick={() => setDeletingSchedule(schedule)}
                            title="Deactivate / Delete schedule"
                          >
                            🗑️
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <div
            style={{
              padding: '0.75rem 1.25rem',
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage <= 1 || isLoading}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={currentPage >= totalPages || isLoading}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* Schedule Detail Inspection Modal */}
      {/* ======================================================== */}
      {inspectedSchedule && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-title"
        >
          <div
            className="card"
            style={{
              maxWidth: '600px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.75rem',
              position: 'relative',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
              <div>
                <span className="badge badge-status" style={{ marginBottom: '0.4rem' }}>
                  Schedule Inspection
                </span>
                <h3 id="inspect-title" style={{ margin: 0, fontSize: '1.3rem' }}>
                  {inspectedSchedule.dayOfWeek} — {inspectedSchedule.wasteCategory}
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setInspectedSchedule(null)}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', fontSize: '0.9rem' }}>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Schedule ID</div>
                <div className="mono" style={{ fontSize: '0.8rem' }}>{inspectedSchedule.id}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Active Status</div>
                <span className={`badge ${inspectedSchedule.isActive ? 'badge-paid' : 'badge-overdue'}`}>
                  {inspectedSchedule.isActive ? 'ACTIVE' : 'INACTIVE'}
                </span>
              </div>

              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Locality</div>
                <div style={{ fontWeight: 600 }}>{inspectedSchedule.localityName}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Ward</div>
                <div>{inspectedSchedule.wardNumber ? `Ward ${inspectedSchedule.wardNumber}: ${inspectedSchedule.wardName}` : '—'}</div>
              </div>

              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Collection Hours</div>
                <div style={{ fontWeight: 700, color: 'var(--brand-primary)', fontFamily: 'monospace' }}>
                  {formatTimeWindow(inspectedSchedule.startTime, inspectedSchedule.endTime)}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Frequency</div>
                <div>{inspectedSchedule.frequency || 'WEEKLY'}</div>
              </div>

              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Route Path</div>
                <div>{inspectedSchedule.routeName || 'Standard Locality Route'}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Assigned Truck</div>
                <div>{inspectedSchedule.vehicleRegistration || 'None / Dynamic'}</div>
              </div>

              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Effective From</div>
                <div>{formatDate(inspectedSchedule.effectiveFrom)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Effective To</div>
                <div>{inspectedSchedule.effectiveTo ? formatDate(inspectedSchedule.effectiveTo) : 'Indefinite (Ongoing)'}</div>
              </div>

              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Created At</div>
                <div>{formatDateTime(inspectedSchedule.createdAt)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Last Updated</div>
                <div>{formatDateTime(inspectedSchedule.updatedAt)}</div>
              </div>

              <div style={{ gridColumn: 'span 2' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>Staff Attribution</div>
                <div style={{ fontSize: '0.85rem' }}>
                  Created By User: <span className="mono">{inspectedSchedule.createdByUserId || 'System'}</span>
                  {inspectedSchedule.updatedByUserId && (
                    <div>Updated By User: <span className="mono">{inspectedSchedule.updatedByUserId}</span></div>
                  )}
                </div>
              </div>
            </div>

            <div style={{ marginTop: '1.5rem', textAlign: 'right' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setInspectedSchedule(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* Schedule Create / Edit Form Modal */}
      {/* ======================================================== */}
      {isFormOpen && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="form-modal-title"
        >
          <div
            className="card"
            style={{
              maxWidth: '640px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 id="form-modal-title" style={{ margin: 0, fontSize: '1.25rem' }}>
                {editingScheduleId ? '✏️ Edit Waste Collection Schedule' : '➕ Create Collection Schedule'}
              </h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIsFormOpen(false)}
                disabled={isSubmitting}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="alert alert-danger" role="alert" style={{ marginBottom: '1.25rem' }}>
                <span>⚠️</span>
                <div>{formError}</div>
              </div>
            )}

            <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Locality Selector */}
              <div>
                <label htmlFor="form-locality" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Target Locality / Zone *
                </label>
                <select
                  id="form-locality"
                  value={formLocalityId}
                  onChange={(e) => setFormLocalityId(e.target.value)}
                  className="form-control"
                  required
                  disabled={isSubmitting}
                >
                  {localities.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.locality_name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Day of Week and Frequency */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div>
                  <label htmlFor="form-day" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Collection Weekday *
                  </label>
                  <select
                    id="form-day"
                    value={formDayOfWeek}
                    onChange={(e) => setFormDayOfWeek(e.target.value as DayOfWeek)}
                    className="form-control"
                    required
                    disabled={isSubmitting}
                  >
                    {DAYS_OF_WEEK.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="form-frequency" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Recurrence Frequency *
                  </label>
                  <select
                    id="form-frequency"
                    value={formFrequency}
                    onChange={(e) => setFormFrequency(e.target.value as ScheduleFrequency)}
                    className="form-control"
                    required
                    disabled={isSubmitting}
                  >
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Waste Category */}
              <div>
                <label htmlFor="form-category" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Waste Stream Segregation Category *
                </label>
                <select
                  id="form-category"
                  value={formWasteCategory}
                  onChange={(e) => setFormWasteCategory(e.target.value as WasteCategory)}
                  className="form-control"
                  required
                  disabled={isSubmitting}
                >
                  {WASTE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {WASTE_CATEGORY_META[c].icon} {WASTE_CATEGORY_META[c].label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Timing Window (Start Time & End Time) */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div>
                  <label htmlFor="form-start-time" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Window Start Time (Local) *
                  </label>
                  <input
                    id="form-start-time"
                    type="time"
                    value={formStartTime}
                    onChange={(e) => setFormStartTime(e.target.value)}
                    className="form-control"
                    required
                    disabled={isSubmitting}
                  />
                </div>

                <div>
                  <label htmlFor="form-end-time" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Window End Time (Local) *
                  </label>
                  <input
                    id="form-end-time"
                    type="time"
                    value={formEndTime}
                    onChange={(e) => setFormEndTime(e.target.value)}
                    className="form-control"
                    required
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              {/* Route Name (Optional) */}
              <div>
                <label htmlFor="form-route" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Route Path Description (Optional)
                </label>
                <input
                  id="form-route"
                  type="text"
                  placeholder="e.g. Route 2B - East Sector Main Loop"
                  value={formRouteName}
                  onChange={(e) => setFormRouteName(e.target.value)}
                  className="form-control"
                  maxLength={128}
                  disabled={isSubmitting}
                />
              </div>

              {/* Effective Dates */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                <div>
                  <label htmlFor="form-from-date" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Effective From *
                  </label>
                  <input
                    id="form-from-date"
                    type="date"
                    value={formEffectiveFrom}
                    onChange={(e) => setFormEffectiveFrom(e.target.value)}
                    className="form-control"
                    required
                    disabled={isSubmitting}
                  />
                </div>

                <div>
                  <label htmlFor="form-to-date" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                    Effective To (Leave blank if ongoing)
                  </label>
                  <input
                    id="form-to-date"
                    type="date"
                    value={formEffectiveTo}
                    onChange={(e) => setFormEffectiveTo(e.target.value)}
                    className="form-control"
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              {/* Active Toggle Checkbox */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.25rem' }}>
                <input
                  id="form-active"
                  type="checkbox"
                  checked={formIsActive}
                  onChange={(e) => setFormIsActive(e.target.checked)}
                  disabled={isSubmitting}
                  style={{ width: '1.1rem', height: '1.1rem' }}
                />
                <label htmlFor="form-active" style={{ fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer' }}>
                  Schedule is actively operational
                </label>
              </div>

              {/* Modal Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setIsFormOpen(false)}
                  disabled={isSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Saving...' : editingScheduleId ? 'Save Changes' : 'Create Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* Delete / Deactivate Confirmation Dialog */}
      {/* ======================================================== */}
      {deletingSchedule && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '1rem',
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
        >
          <div className="card" style={{ maxWidth: '480px', width: '100%', padding: '1.75rem' }}>
            <h3 id="delete-dialog-title" style={{ color: 'var(--status-danger-text)', margin: '0 0 0.75rem 0' }}>
              Confirm Schedule Removal
            </h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>
              Are you sure you want to deactivate/delete the collection schedule for{' '}
              <strong>{deletingSchedule.localityName}</strong> on <strong>{deletingSchedule.dayOfWeek}</strong> (
              {deletingSchedule.wasteCategory})?
            </p>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: '0.5rem' }}>
              Senior administrators will permanently delete the record under audited authorization. Field supervisors will
              soft-deactivate the schedule.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '1.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDeletingSchedule(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ background: 'var(--status-danger-text)', borderColor: 'var(--status-danger-text)' }}
                onClick={handleConfirmDelete}
                disabled={isDeleting}
              >
                {isDeleting ? 'Removing...' : 'Confirm Removal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default AdminSchedules;
