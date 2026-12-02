export type ComplaintCategory =
  | 'MISSED_PICKUP'
  | 'OVERFLOWING_BIN'
  | 'ILLEGAL_DUMPING'
  | 'DAMAGED_BIN'
  | 'SPILLAGE';

export type ComplaintPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export type ComplaintStatus =
  | 'SUBMITTED'
  | 'IN_REVIEW'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'REJECTED';

export interface ComplaintRecord {
  id: string;
  tenantId: string;
  ticketNumber: string;
  citizenUserId: string;
  citizenName?: string;
  citizenMobile?: string;
  localityId: string;
  localityName?: string;
  propertyId?: string | null;
  propertyIdentifier?: string | null;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  status: ComplaintStatus;
  description: string;
  assignedSupervisorId?: string | null;
  assignedSupervisorName?: string | null;
  resolutionNotes?: string | null;
  slaDeadlineTimestamp: string;
  resolutionTimestamp?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateComplaintInput {
  localityId: string;
  propertyId?: string;
  category: ComplaintCategory;
  priority?: ComplaintPriority;
  description: string;
}

export interface UpdateComplaintStatusInput {
  status: ComplaintStatus;
  resolutionNotes?: string;
  priority?: ComplaintPriority;
}

export interface AssignSupervisorInput {
  supervisorId: string;
}

export interface ComplaintFilterParams {
  status?: ComplaintStatus;
  category?: ComplaintCategory;
  localityId?: string;
  assignedSupervisorId?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedComplaintsResult {
  complaints: ComplaintRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
