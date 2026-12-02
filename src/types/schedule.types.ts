/**
 * Phase 9K.24A: Waste Collection Schedule Types and Domain Interfaces
 */

export type DayOfWeek =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

export type ScheduleFrequency =
  | 'WEEKLY'
  | 'BIWEEKLY'
  | 'DAILY'
  | 'MONTHLY';

export type WasteCategory =
  | 'ORGANIC_WET'
  | 'RECYCLABLE_DRY'
  | 'HAZARDOUS'
  | 'BULK'
  | 'MIXED';

export interface CollectionScheduleRecord {
  id: string;
  tenantId: string;
  localityId: string;
  localityName?: string;
  wardNumber?: string;
  wardName?: string;
  routeName?: string | null;
  vehicleId?: string | null;
  vehicleRegistration?: string | null;
  vehicleLabel?: string | null;
  driverUserId?: string | null;
  driverName?: string | null;
  dayOfWeek: DayOfWeek;
  frequency: ScheduleFrequency;
  wasteCategory: WasteCategory;
  startTime: string; // 'HH:MM:SS'
  endTime: string;   // 'HH:MM:SS'
  effectiveFrom: string; // 'YYYY-MM-DD'
  effectiveTo?: string | null; // 'YYYY-MM-DD'
  isActive: boolean;
  createdByUserId?: string | null;
  updatedByUserId?: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduleInput {
  localityId: string;
  routeName?: string;
  vehicleId?: string;
  driverUserId?: string;
  dayOfWeek: DayOfWeek;
  frequency?: ScheduleFrequency;
  wasteCategory: WasteCategory;
  startTime: string; // 'HH:MM' or 'HH:MM:SS'
  endTime: string;   // 'HH:MM' or 'HH:MM:SS'
  effectiveFrom?: string; // 'YYYY-MM-DD'
  effectiveTo?: string;   // 'YYYY-MM-DD'
  isActive?: boolean;
}

export interface UpdateScheduleInput {
  localityId?: string;
  routeName?: string | null;
  vehicleId?: string | null;
  driverUserId?: string | null;
  dayOfWeek?: DayOfWeek;
  frequency?: ScheduleFrequency;
  wasteCategory?: WasteCategory;
  startTime?: string;
  endTime?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  isActive?: boolean;
}

export interface ScheduleFilterParams {
  page?: number;
  limit?: number;
  localityId?: string;
  dayOfWeek?: DayOfWeek;
  wasteCategory?: WasteCategory;
  isActive?: boolean;
  effectiveDate?: string; // Query schedules active on a specific date (defaults to all)
}

export interface PaginatedSchedulesResult {
  schedules: CollectionScheduleRecord[];
  pagination: {
    page: number;
    limit: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface CitizenTimetableResult {
  locality: {
    id: string;
    localityName: string;
    wardNumber?: string;
    wardName?: string;
  };
  timetable: Record<DayOfWeek, CollectionScheduleRecord[]>;
  activeCount: number;
}
