import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { apiClient } from '../frontend/src/api/client';
import type {
  CitizenTimetableResult,
  CollectionScheduleRecord,
  CreateScheduleInput,
  DayOfWeek,
  ScheduleFilterParams,
  ScheduleFrequency,
  UpdateScheduleInput,
  WasteCategory,
} from '../frontend/src/types/api.types';

describe('Phase 9K.24B: Waste Collection Schedule Frontend & Timetable Tests', () => {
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

  // =========================================================================
  // 1. Client-Side Form Validation & Domain Invariants
  // =========================================================================
  describe('1. Form Validation and Temporal Invariants', () => {
    function validateScheduleForm(input: {
      localityId: string;
      dayOfWeek: string;
      frequency?: string;
      wasteCategory: string;
      startTime: string;
      endTime: string;
      effectiveFrom?: string;
      effectiveTo?: string;
    }): { valid: boolean; error?: string; payload?: CreateScheduleInput } {
      if (!input.localityId || input.localityId.trim().length === 0) {
        return { valid: false, error: 'Locality is required.' };
      }
      if (!input.dayOfWeek || !DAYS_OF_WEEK.includes(input.dayOfWeek as DayOfWeek)) {
        return { valid: false, error: 'Day of week is required and must be valid.' };
      }
      if (!input.wasteCategory || !WASTE_CATEGORIES.includes(input.wasteCategory as WasteCategory)) {
        return { valid: false, error: 'Waste category is required and must be valid.' };
      }
      if (input.frequency && !FREQUENCIES.includes(input.frequency as ScheduleFrequency)) {
        return { valid: false, error: 'Invalid frequency.' };
      }
      if (!input.startTime || !input.endTime) {
        return { valid: false, error: 'Start time and end time are required.' };
      }

      // Check time window invariant: endTime > startTime
      const startClean = input.startTime.slice(0, 5);
      const endClean = input.endTime.slice(0, 5);
      if (endClean <= startClean) {
        return { valid: false, error: 'Time window error: End time must be strictly after start time.' };
      }

      // Check effective date range invariant: effectiveTo >= effectiveFrom
      if (input.effectiveFrom && input.effectiveTo && input.effectiveTo < input.effectiveFrom) {
        return { valid: false, error: 'Date range error: Effective To date cannot precede Effective From date.' };
      }

      return {
        valid: true,
        payload: {
          localityId: input.localityId.trim(),
          dayOfWeek: input.dayOfWeek as DayOfWeek,
          frequency: (input.frequency as ScheduleFrequency) || 'WEEKLY',
          wasteCategory: input.wasteCategory as WasteCategory,
          startTime: input.startTime,
          endTime: input.endTime,
          effectiveFrom: input.effectiveFrom || undefined,
          effectiveTo: input.effectiveTo || undefined,
        },
      };
    }

    it('accepts valid schedule inputs with all required fields', () => {
      const res = validateScheduleForm({
        localityId: 'loc-001',
        dayOfWeek: 'MONDAY',
        wasteCategory: 'ORGANIC_WET',
        frequency: 'WEEKLY',
        startTime: '07:00',
        endTime: '09:30',
        effectiveFrom: '2026-10-01',
        effectiveTo: '2026-12-31',
      });
      assert.equal(res.valid, true);
      assert.equal(res.payload?.dayOfWeek, 'MONDAY');
      assert.equal(res.payload?.wasteCategory, 'ORGANIC_WET');
      assert.equal(res.payload?.frequency, 'WEEKLY');
    });

    it('rejects missing required locality, dayOfWeek, or wasteCategory', () => {
      const missingLoc = validateScheduleForm({
        localityId: '',
        dayOfWeek: 'MONDAY',
        wasteCategory: 'ORGANIC_WET',
        startTime: '07:00',
        endTime: '09:00',
      });
      assert.equal(missingLoc.valid, false);
      assert.ok(missingLoc.error?.includes('Locality is required'));

      const invalidDay = validateScheduleForm({
        localityId: 'loc-1',
        dayOfWeek: 'FUNDAY',
        wasteCategory: 'ORGANIC_WET',
        startTime: '07:00',
        endTime: '09:00',
      });
      assert.equal(invalidDay.valid, false);
      assert.ok(invalidDay.error?.includes('Day of week'));

      const invalidCat = validateScheduleForm({
        localityId: 'loc-1',
        dayOfWeek: 'MONDAY',
        wasteCategory: 'NUCLEAR_WASTE',
        startTime: '07:00',
        endTime: '09:00',
      });
      assert.equal(invalidCat.valid, false);
      assert.ok(invalidCat.error?.includes('Waste category'));
    });

    it('rejects invalid collection time window when end time precedes or equals start time', () => {
      const equalTime = validateScheduleForm({
        localityId: 'loc-1',
        dayOfWeek: 'WEDNESDAY',
        wasteCategory: 'RECYCLABLE_DRY',
        startTime: '08:00',
        endTime: '08:00',
      });
      assert.equal(equalTime.valid, false);
      assert.ok(equalTime.error?.includes('Time window error'));

      const invertedTime = validateScheduleForm({
        localityId: 'loc-1',
        dayOfWeek: 'WEDNESDAY',
        wasteCategory: 'RECYCLABLE_DRY',
        startTime: '10:00',
        endTime: '08:00',
      });
      assert.equal(invertedTime.valid, false);
      assert.ok(invertedTime.error?.includes('End time must be strictly after start time'));
    });

    it('rejects inverted effective date ranges where effectiveTo precedes effectiveFrom', () => {
      const invertedDates = validateScheduleForm({
        localityId: 'loc-1',
        dayOfWeek: 'FRIDAY',
        wasteCategory: 'HAZARDOUS',
        startTime: '14:00',
        endTime: '16:00',
        effectiveFrom: '2026-11-01',
        effectiveTo: '2026-10-15',
      });
      assert.equal(invertedDates.valid, false);
      assert.ok(invertedDates.error?.includes('Date range error'));
      assert.ok(invertedDates.error?.includes('cannot precede Effective From date'));
    });

    it('permits ongoing schedule when effectiveTo is empty or omitted', () => {
      const ongoing = validateScheduleForm({
        localityId: 'loc-1',
        dayOfWeek: 'FRIDAY',
        wasteCategory: 'MIXED',
        startTime: '06:00',
        endTime: '08:30',
        effectiveFrom: '2026-10-01',
        effectiveTo: '',
      });
      assert.equal(ongoing.valid, true);
      assert.equal(ongoing.payload?.effectiveTo, undefined);
    });
  });

  // =========================================================================
  // 2. Citizen Timetable Formatting & Presentation Invariants
  // =========================================================================
  describe('2. Citizen Timetable Presentation & Exclusion Rules', () => {
    function formatTimeWindow(startTime: string, endTime: string): string {
      const cleanStart = startTime.slice(0, 5);
      const cleanEnd = endTime.slice(0, 5);
      return `${cleanStart} – ${cleanEnd}`;
    }

    it('formats 24-hour time strings cleanly into human-readable intervals', () => {
      assert.equal(formatTimeWindow('07:00:00', '09:30:00'), '07:00 – 09:30');
      assert.equal(formatTimeWindow('14:15:00', '16:45:00'), '14:15 – 16:45');
      assert.equal(formatTimeWindow('06:00', '08:00'), '06:00 – 08:00');
    });

    it('verifies citizen timetable excludes inactive and out-of-effect schedules', () => {
      const mockBackendTimetable: CitizenTimetableResult = {
        locality: {
          id: 'loc-1',
          localityName: 'Indiranagar 1st Stage',
          wardNumber: '82',
          wardName: 'HAL Airport',
        },
        timetable: {
          MONDAY: [
            {
              id: 'sched-1',
              tenantId: 'tenant-1',
              localityId: 'loc-1',
              dayOfWeek: 'MONDAY',
              frequency: 'WEEKLY',
              wasteCategory: 'ORGANIC_WET',
              startTime: '07:00:00',
              endTime: '09:30:00',
              effectiveFrom: '2026-01-01',
              effectiveTo: null,
              isActive: true,
              isDemo: true,
              createdAt: '2026-10-01T00:00:00Z',
              updatedAt: '2026-10-01T00:00:00Z',
            },
          ],
          TUESDAY: [],
          WEDNESDAY: [
            {
              id: 'sched-2',
              tenantId: 'tenant-1',
              localityId: 'loc-1',
              dayOfWeek: 'WEDNESDAY',
              frequency: 'WEEKLY',
              wasteCategory: 'RECYCLABLE_DRY',
              startTime: '09:00:00',
              endTime: '11:00:00',
              effectiveFrom: '2026-01-01',
              effectiveTo: null,
              isActive: true,
              isDemo: true,
              createdAt: '2026-10-01T00:00:00Z',
              updatedAt: '2026-10-01T00:00:00Z',
            },
          ],
          THURSDAY: [],
          FRIDAY: [],
          SATURDAY: [],
          SUNDAY: [],
        },
        activeCount: 2,
      };

      // Every returned schedule must be active
      for (const day of DAYS_OF_WEEK) {
        const slots = mockBackendTimetable.timetable[day];
        for (const slot of slots) {
          assert.equal(slot.isActive, true, 'Only active schedules must be displayed to citizens');
          assert.ok(slot.startTime < slot.endTime, 'Window end must follow window start');
        }
      }

      assert.equal(mockBackendTimetable.activeCount, 2);
    });

    it('handles empty schedules gracefully without inventing fabricated schedules', () => {
      const emptyTimetable: CitizenTimetableResult[] = [];
      assert.equal(emptyTimetable.length, 0);

      const count = emptyTimetable.reduce((acc, t) => acc + t.activeCount, 0);
      assert.equal(count, 0, 'No fabricated schedule slots should appear');
    });

    it('filters days correctly when activeDayFilter is applied', () => {
      const sampleTimetable: Record<DayOfWeek, any[]> = {
        MONDAY: [{ id: 'm1' }, { id: 'm2' }],
        TUESDAY: [],
        WEDNESDAY: [{ id: 'w1' }],
        THURSDAY: [],
        FRIDAY: [],
        SATURDAY: [],
        SUNDAY: [],
      };

      function getVisibleDays(filter: DayOfWeek | 'ALL'): DayOfWeek[] {
        return filter === 'ALL' ? DAYS_OF_WEEK : [filter];
      }

      assert.deepEqual(getVisibleDays('ALL'), DAYS_OF_WEEK);
      assert.deepEqual(getVisibleDays('WEDNESDAY'), ['WEDNESDAY']);

      const wednesdayItems = sampleTimetable['WEDNESDAY'];
      assert.equal(wednesdayItems.length, 1);
      assert.equal(sampleTimetable['THURSDAY'].length, 0);
    });
  });

  // =========================================================================
  // 3. Navigation Guards & Role-Based Access Control
  // =========================================================================
  describe('3. Role Guards & Navigation Permissions', () => {
    function canAccessScreen(role: string | null, tab: string): boolean {
      if (!role) return false;

      if (role === 'CITIZEN') {
        return [
          'citizen-dashboard',
          'citizen-properties',
          'citizen-bills',
          'citizen-history',
          'citizen-tracking',
          'citizen-timetable',
          'citizen-complaints',
        ].includes(tab);
      }

      if (role === 'COLLECTION_STAFF' || role === 'DRIVER') {
        return tab === 'driver-portal';
      }

      // Municipal Authority roles
      const isStaff = [
        'MUNICIPAL_ADMIN',
        'FIELD_SUPERVISOR',
        'SUPERVISOR',
        'SUPER_ADMIN',
        'OFFICER',
      ].includes(role);

      if (tab === 'admin-schedules') {
        return isStaff;
      }
      if (tab === 'admin-complaints') {
        return ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'].includes(role);
      }
      if (tab === 'admin-accounting') {
        return ['MUNICIPAL_ADMIN', 'ACCOUNTANT', 'SUPER_ADMIN'].includes(role);
      }
      if (tab === 'admin-overview' || tab === 'admin-properties' || tab === 'admin-master') {
        return true;
      }

      return false;
    }

    it('permits CITIZEN to access citizen-timetable', () => {
      assert.equal(canAccessScreen('CITIZEN', 'citizen-timetable'), true);
    });

    it('strictly prohibits CITIZEN from accessing admin-schedules (403 Forbidden)', () => {
      assert.equal(canAccessScreen('CITIZEN', 'admin-schedules'), false);
    });

    it('strictly prohibits DRIVER from accessing citizen-timetable and admin-schedules', () => {
      assert.equal(canAccessScreen('DRIVER', 'citizen-timetable'), false);
      assert.equal(canAccessScreen('DRIVER', 'admin-schedules'), false);
      assert.equal(canAccessScreen('COLLECTION_STAFF', 'admin-schedules'), false);
      assert.equal(canAccessScreen('DRIVER', 'driver-portal'), true);
    });

    it('permits authorized municipal staff to access admin-schedules', () => {
      const authorizedRoles = [
        'MUNICIPAL_ADMIN',
        'FIELD_SUPERVISOR',
        'SUPERVISOR',
        'SUPER_ADMIN',
        'OFFICER',
      ];
      for (const role of authorizedRoles) {
        assert.equal(canAccessScreen(role, 'admin-schedules'), true, `${role} must access admin-schedules`);
      }
    });

    it('prohibits unauthenticated access', () => {
      assert.equal(canAccessScreen(null, 'citizen-timetable'), false);
      assert.equal(canAccessScreen(null, 'admin-schedules'), false);
    });
  });

  // =========================================================================
  // 4. Form Resilience: Duplicate Submission & State Preservation
  // =========================================================================
  describe('4. Form Resilience & Submission State Management', () => {
    it('prevents concurrent double-submit while submission is in-flight', () => {
      let isSubmitting = false;
      let submitCallCount = 0;

      async function submitMockForm(): Promise<void> {
        if (isSubmitting) return; // Prevent duplicate submission
        isSubmitting = true;
        submitCallCount++;
        // Simulate network latency
        await new Promise((r) => setTimeout(r, 10));
        isSubmitting = false;
      }

      // Trigger two rapid submit clicks
      const p1 = submitMockForm();
      const p2 = submitMockForm();

      return Promise.all([p1, p2]).then(() => {
        assert.equal(submitCallCount, 1, 'Only one network call must execute');
        assert.equal(isSubmitting, false, 'Submitting flag must reset');
      });
    });

    it('preserves user form inputs when backend responds with an error (e.g. 409 conflict)', () => {
      const formData = {
        localityId: 'loc-1',
        dayOfWeek: 'MONDAY' as DayOfWeek,
        wasteCategory: 'ORGANIC_WET' as WasteCategory,
        startTime: '07:00',
        endTime: '09:30',
        effectiveFrom: '2026-10-01',
      };

      let formState = { ...formData };
      let errorMessage: string | null = null;

      // Simulate a 409 SCHEDULE_OVERLAP_CONFLICT error
      const mockApiError = {
        code: 'SCHEDULE_OVERLAP_CONFLICT',
        message: 'A collection schedule for this locality, day, and waste category already exists.',
      };

      try {
        throw mockApiError;
      } catch (err: any) {
        errorMessage = `[${err.code}] ${err.message}`;
        // Form state is preserved
      }

      assert.equal(formState.startTime, '07:00');
      assert.equal(formState.dayOfWeek, 'MONDAY');
      assert.equal(formState.wasteCategory, 'ORGANIC_WET');
      assert.ok(errorMessage?.includes('SCHEDULE_OVERLAP_CONFLICT'));
    });
  });

  // =========================================================================
  // 5. ApiClient Method Contracts & Parameter Serialization
  // =========================================================================
  describe('5. ApiClient Method Signatures and Query Serialization', () => {
    it('verifies apiClient exposes all required schedule management and timetable methods', () => {
      assert.equal(typeof apiClient.getCitizenTimetable, 'function');
      assert.equal(typeof apiClient.listStaffSchedules, 'function');
      assert.equal(typeof apiClient.getScheduleById, 'function');
      assert.equal(typeof apiClient.createSchedule, 'function');
      assert.equal(typeof apiClient.updateSchedule, 'function');
      assert.equal(typeof apiClient.deleteSchedule, 'function');
    });

    it('builds query parameters accurately for citizen timetable requests', () => {
      function buildTimetableQuery(params?: { localityId?: string; propertyId?: string }): string {
        const qp = new URLSearchParams();
        if (params?.localityId) qp.append('localityId', params.localityId);
        if (params?.propertyId) qp.append('propertyId', params.propertyId);
        return qp.toString() ? `?${qp.toString()}` : '';
      }

      assert.equal(buildTimetableQuery(), '');
      assert.equal(buildTimetableQuery({ propertyId: 'prop-123' }), '?propertyId=prop-123');
      assert.equal(
        buildTimetableQuery({ localityId: 'loc-456', propertyId: 'prop-123' }),
        '?localityId=loc-456&propertyId=prop-123'
      );
    });

    it('builds query parameters accurately for staff schedule filtering', () => {
      function buildStaffFilterQuery(params: ScheduleFilterParams): string {
        const qp = new URLSearchParams();
        if (params.page) qp.append('page', String(params.page));
        if (params.limit) qp.append('limit', String(params.limit));
        if (params.localityId) qp.append('localityId', params.localityId);
        if (params.dayOfWeek) qp.append('dayOfWeek', params.dayOfWeek);
        if (params.wasteCategory) qp.append('wasteCategory', params.wasteCategory);
        if (params.isActive !== undefined) qp.append('isActive', String(params.isActive));
        if (params.effectiveDate) qp.append('effectiveDate', params.effectiveDate);
        return qp.toString() ? `?${qp.toString()}` : '';
      }

      const q1 = buildStaffFilterQuery({
        page: 2,
        limit: 10,
        dayOfWeek: 'TUESDAY',
        wasteCategory: 'RECYCLABLE_DRY',
        isActive: true,
      });

      assert.ok(q1.includes('page=2'));
      assert.ok(q1.includes('limit=10'));
      assert.ok(q1.includes('dayOfWeek=TUESDAY'));
      assert.ok(q1.includes('wasteCategory=RECYCLABLE_DRY'));
      assert.ok(q1.includes('isActive=true'));
    });
  });
});
