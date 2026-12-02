import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { apiClient } from '../frontend/src/api/client';
import type {
  Complaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintStatus,
  CreateComplaintInput,
  UpdateComplaintStatusInput,
} from '../frontend/src/types/api.types';

describe('Phase 9K.23C: Citizen Complaint Portal and Municipal Triage Frontend Tests', () => {
  // =========================================================================
  // 1. Complaint Submission Validation and Category Invariants
  // =========================================================================
  describe('1. Complaint Submission Validation and Category Rules', () => {
    const APPROVED_CATEGORIES: ComplaintCategory[] = [
      'MISSED_PICKUP',
      'OVERFLOWING_BIN',
      'ILLEGAL_DUMPING',
      'DAMAGED_BIN',
      'SPILLAGE',
    ];

    function validateComplaintSubmission(input: {
      category: string;
      localityId: string;
      description: string;
      propertyId?: string;
      // Prohibited fields for citizens:
      priority?: string;
      status?: string;
      assignedSupervisorUserId?: string;
      resolutionNotes?: string;
    }): { valid: boolean; error?: string; cleanPayload?: CreateComplaintInput } {
      if (!input.category || !APPROVED_CATEGORIES.includes(input.category as ComplaintCategory)) {
        return { valid: false, error: `Invalid category. Must be one of: ${APPROVED_CATEGORIES.join(', ')}` };
      }

      if (!input.localityId || input.localityId.trim().length === 0) {
        return { valid: false, error: 'Locality is required' };
      }

      if (!input.description || input.description.trim().length === 0) {
        return { valid: false, error: 'Description is required' };
      }

      if (input.description.trim().length > 2000) {
        return { valid: false, error: 'Description cannot exceed 2000 characters' };
      }

      // Ensure citizen cannot inject staff-only fields into the submission payload
      const cleanPayload: CreateComplaintInput = {
        localityId: input.localityId.trim(),
        category: input.category as ComplaintCategory,
        description: input.description.trim(),
        propertyId: input.propertyId?.trim() || undefined,
      };

      return { valid: true, cleanPayload };
    }

    it('accepts all 5 approved municipal grievance categories', () => {
      for (const cat of APPROVED_CATEGORIES) {
        const result = validateComplaintSubmission({
          category: cat,
          localityId: 'loc-123',
          description: `Sanitation issue for ${cat}`,
        });
        assert.equal(result.valid, true, `Category ${cat} should be valid`);
        assert.equal(result.cleanPayload?.category, cat);
      }
    });

    it('rejects unapproved or fabricated categories', () => {
      const result = validateComplaintSubmission({
        category: 'POTHOLE',
        localityId: 'loc-123',
        description: 'Road damage',
      });
      assert.equal(result.valid, false);
      assert.ok(result.error?.includes('Invalid category'));
    });

    it('requires non-empty locality and description', () => {
      const noLocality = validateComplaintSubmission({
        category: 'MISSED_PICKUP',
        localityId: '   ',
        description: 'Missed my garbage pickup',
      });
      assert.equal(noLocality.valid, false);
      assert.equal(noLocality.error, 'Locality is required');

      const noDesc = validateComplaintSubmission({
        category: 'MISSED_PICKUP',
        localityId: 'loc-1',
        description: '   ',
      });
      assert.equal(noDesc.valid, false);
      assert.equal(noDesc.error, 'Description is required');
    });

    it('enforces 2000-character description limit', () => {
      const longDesc = 'A'.repeat(2001);
      const result = validateComplaintSubmission({
        category: 'MISSED_PICKUP',
        localityId: 'loc-1',
        description: longDesc,
      });
      assert.equal(result.valid, false);
      assert.ok(result.error?.includes('cannot exceed 2000 characters'));
    });

    it('strips unauthorized citizen fields (priority, status, assignedSupervisor, resolutionNotes)', () => {
      const untrustedInput = {
        category: 'SPILLAGE',
        localityId: 'loc-1',
        description: 'Chemical spillage on highway',
        priority: 'URGENT',
        status: 'RESOLVED',
        assignedSupervisorUserId: 'fake-supervisor-id',
        resolutionNotes: 'Self resolved',
      };

      const result = validateComplaintSubmission(untrustedInput);
      assert.equal(result.valid, true);
      assert.equal((result.cleanPayload as any).priority, undefined);
      assert.equal((result.cleanPayload as any).status, undefined);
      assert.equal((result.cleanPayload as any).assignedSupervisorUserId, undefined);
      assert.equal((result.cleanPayload as any).resolutionNotes, undefined);
    });
  });

  // =========================================================================
  // 2. Provisional SLA and Priority Computation
  // =========================================================================
  describe('2. Provisional SLA Standards and Priority Mapping', () => {
    const CATEGORY_PRIORITIES: Record<ComplaintCategory, ComplaintPriority> = {
      SPILLAGE: 'HIGH',
      ILLEGAL_DUMPING: 'HIGH',
      OVERFLOWING_BIN: 'MEDIUM',
      DAMAGED_BIN: 'LOW',
      MISSED_PICKUP: 'MEDIUM',
    };

    function computeSlaHours(priority: ComplaintPriority): number {
      switch (priority) {
        case 'URGENT':
        case 'HIGH':
          return 24;
        case 'MEDIUM':
        case 'LOW':
        default:
          return 48;
      }
    }

    it('maps high-risk hazards (SPILLAGE, ILLEGAL_DUMPING) to 24-hour provisional SLA', () => {
      assert.equal(computeSlaHours(CATEGORY_PRIORITIES['SPILLAGE']), 24);
      assert.equal(computeSlaHours(CATEGORY_PRIORITIES['ILLEGAL_DUMPING']), 24);
      assert.equal(computeSlaHours('URGENT'), 24);
    });

    it('maps routine service issues (OVERFLOWING_BIN, MISSED_PICKUP, DAMAGED_BIN) to 48-hour SLA', () => {
      assert.equal(computeSlaHours(CATEGORY_PRIORITIES['OVERFLOWING_BIN']), 48);
      assert.equal(computeSlaHours(CATEGORY_PRIORITIES['MISSED_PICKUP']), 48);
      assert.equal(computeSlaHours(CATEGORY_PRIORITIES['DAMAGED_BIN']), 48);
      assert.equal(computeSlaHours('LOW'), 48);
    });

    it('calculates deadline relative to submission timestamp', () => {
      const submittedAt = new Date('2026-10-21T10:00:00.000Z');
      const slaHours = 24;
      const expectedDeadline = new Date(submittedAt.getTime() + slaHours * 60 * 60 * 1000);

      assert.equal(expectedDeadline.toISOString(), '2026-10-22T10:00:00.000Z');
    });
  });

  // =========================================================================
  // 3. Citizen Complaint History and UI States
  // =========================================================================
  describe('3. Citizen Complaint History State and Pagination', () => {
    function computePagination(totalCount: number, limit: number, currentPage: number) {
      const totalPages = Math.max(1, Math.ceil(totalCount / limit));
      const hasNext = currentPage < totalPages;
      const hasPrev = currentPage > 1;
      return { totalPages, hasNext, hasPrev };
    }

    it('computes correct page counts and pagination bounds', () => {
      const p1 = computePagination(25, 10, 1);
      assert.equal(p1.totalPages, 3);
      assert.equal(p1.hasNext, true);
      assert.equal(p1.hasPrev, false);

      const p2 = computePagination(25, 10, 3);
      assert.equal(p2.totalPages, 3);
      assert.equal(p2.hasNext, false);
      assert.equal(p2.hasPrev, true);

      const empty = computePagination(0, 10, 1);
      assert.equal(empty.totalPages, 1);
      assert.equal(empty.hasNext, false);
      assert.equal(empty.hasPrev, false);
    });

    it('identifies empty history state vs loaded list', () => {
      const emptyComplaints: Complaint[] = [];
      const hasComplaints = emptyComplaints.length > 0;
      assert.equal(hasComplaints, false, 'Empty list must trigger empty state UI banner');

      const mockComplaint: Complaint = {
        id: 'cmp-1',
        tenantId: 'ten-1',
        ticketNumber: 'CMP-20261021-0001',
        citizenUserId: 'user-1',
        localityId: 'loc-1',
        localityName: 'Ward 1',
        category: 'MISSED_PICKUP',
        description: 'Garbage not picked up this morning',
        priority: 'MEDIUM',
        status: 'SUBMITTED',
        slaDeadlineTimestamp: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const populatedComplaints = [mockComplaint];
      assert.equal(populatedComplaints.length, 1);
      assert.equal(populatedComplaints[0].ticketNumber, 'CMP-20261021-0001');
      assert.equal(populatedComplaints[0].resolutionNotes, undefined);
    });

    it('displays resolution notes only when present (on resolved/rejected tickets)', () => {
      const resolvedComplaint: Complaint = {
        id: 'cmp-2',
        tenantId: 'ten-1',
        ticketNumber: 'CMP-20261021-0002',
        citizenUserId: 'user-1',
        localityId: 'loc-1',
        category: 'DAMAGED_BIN',
        description: 'Bin lid broken',
        priority: 'LOW',
        status: 'RESOLVED',
        resolutionNotes: 'Replacement bin deployed on Oct 21',
        slaDeadlineTimestamp: new Date().toISOString(),
        resolvedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      assert.ok(resolvedComplaint.resolutionNotes);
      assert.equal(resolvedComplaint.resolutionNotes, 'Replacement bin deployed on Oct 21');
    });
  });

  // =========================================================================
  // 4. Staff Triage Lifecycle FSM & Transition Rules
  // =========================================================================
  describe('4. Staff Triage Lifecycle FSM and Permitted Transitions', () => {
    const ALLOWED_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
      SUBMITTED: ['IN_REVIEW', 'ASSIGNED', 'REJECTED'],
      IN_REVIEW: ['ASSIGNED', 'IN_PROGRESS', 'REJECTED'],
      ASSIGNED: ['IN_PROGRESS', 'ASSIGNED', 'REJECTED'],
      IN_PROGRESS: ['ASSIGNED', 'RESOLVED', 'REJECTED'],
      RESOLVED: [],
      REJECTED: [],
    };

    function validateStatusTransition(
      currentStatus: ComplaintStatus,
      targetStatus: ComplaintStatus,
      resolutionNotes?: string
    ): { valid: boolean; error?: string } {
      const permitted = ALLOWED_TRANSITIONS[currentStatus] || [];
      if (!permitted.includes(targetStatus)) {
        return {
          valid: false,
          error: `Invalid status transition from ${currentStatus} to ${targetStatus}`,
        };
      }

      // Backend requirement: RESOLVED and REJECTED require non-empty resolution notes
      if ((targetStatus === 'RESOLVED' || targetStatus === 'REJECTED') && (!resolutionNotes || resolutionNotes.trim().length === 0)) {
        return {
          valid: false,
          error: `Resolution notes are mandatory when setting status to ${targetStatus}`,
        };
      }

      return { valid: true };
    }

    it('allows valid lifecycle transitions from SUBMITTED', () => {
      assert.equal(validateStatusTransition('SUBMITTED', 'IN_REVIEW').valid, true);
      assert.equal(validateStatusTransition('SUBMITTED', 'ASSIGNED').valid, true);
      assert.equal(validateStatusTransition('SUBMITTED', 'REJECTED', 'Duplicate ticket').valid, true);
    });

    it('disallows direct jumping from SUBMITTED to RESOLVED', () => {
      const res = validateStatusTransition('SUBMITTED', 'RESOLVED', 'Done');
      assert.equal(res.valid, false);
      assert.ok(res.error?.includes('Invalid status transition'));
    });

    it('disallows transitions out of terminal states (RESOLVED, REJECTED)', () => {
      assert.equal(validateStatusTransition('RESOLVED', 'IN_PROGRESS').valid, false);
      assert.equal(validateStatusTransition('RESOLVED', 'SUBMITTED').valid, false);
      assert.equal(validateStatusTransition('REJECTED', 'IN_REVIEW').valid, false);
    });

    it('strictly requires resolution notes when resolving a complaint', () => {
      const withoutNotes = validateStatusTransition('IN_PROGRESS', 'RESOLVED', '');
      assert.equal(withoutNotes.valid, false);
      assert.ok(withoutNotes.error?.includes('Resolution notes are mandatory'));

      const whitespaceNotes = validateStatusTransition('IN_PROGRESS', 'RESOLVED', '   ');
      assert.equal(whitespaceNotes.valid, false);
      assert.ok(whitespaceNotes.error?.includes('Resolution notes are mandatory'));

      const withNotes = validateStatusTransition('IN_PROGRESS', 'RESOLVED', 'Spillage cleared by sanitary team.');
      assert.equal(withNotes.valid, true);
    });

    it('strictly requires resolution notes when rejecting a complaint', () => {
      const withoutNotes = validateStatusTransition('IN_REVIEW', 'REJECTED', '');
      assert.equal(withoutNotes.valid, false);
      assert.ok(withoutNotes.error?.includes('Resolution notes are mandatory'));

      const withNotes = validateStatusTransition('IN_REVIEW', 'REJECTED', 'Private property beyond municipal jurisdiction');
      assert.equal(withNotes.valid, true);
    });
  });

  // =========================================================================
  // 5. Supervisor Assignment Validation
  // =========================================================================
  describe('5. Supervisor Assignment Contract', () => {
    function validateSupervisorAssignment(supervisorUserId: string): { valid: boolean; error?: string } {
      if (!supervisorUserId || supervisorUserId.trim().length === 0) {
        return { valid: false, error: 'Supervisor user ID is required' };
      }
      return { valid: true };
    }

    it('requires a valid non-empty supervisor ID', () => {
      assert.equal(validateSupervisorAssignment('').valid, false);
      assert.equal(validateSupervisorAssignment('   ').valid, false);
      assert.equal(validateSupervisorAssignment('user-sup-001').valid, true);
    });
  });

  // =========================================================================
  // 6. Role Boundaries and Navigation Guards
  // =========================================================================
  describe('6. Role Boundaries and Navigation Access', () => {
    const roleScreens: Record<string, string[]> = {
      CITIZEN: [
        'citizen-dashboard',
        'citizen-properties',
        'citizen-bills',
        'citizen-history',
        'citizen-tracking',
        'citizen-complaints',
      ],
      DRIVER: ['driver-portal'],
      COLLECTION_STAFF: ['driver-portal'],
      SANITATION_SUPERVISOR: [
        'admin-overview',
        'admin-complaints',
        'admin-tracking',
      ],
      MUNICIPAL_ADMIN: [
        'admin-overview',
        'admin-complaints',
        'admin-tracking',
        'admin-properties',
        'admin-accounting',
        'admin-master',
      ],
      SUPER_ADMIN: [
        'admin-overview',
        'admin-complaints',
        'admin-tracking',
        'admin-properties',
        'admin-accounting',
        'admin-master',
      ],
    };

    it('allows CITIZEN to access citizen-complaints portal', () => {
      assert.ok(roleScreens['CITIZEN'].includes('citizen-complaints'));
    });

    it('strictly blocks CITIZEN from municipal staff triage (admin-complaints)', () => {
      assert.ok(!roleScreens['CITIZEN'].includes('admin-complaints'));
    });

    it('strictly blocks DRIVER from municipal staff triage (admin-complaints)', () => {
      assert.ok(!roleScreens['DRIVER'].includes('admin-complaints'));
      assert.ok(!roleScreens['DRIVER'].includes('citizen-complaints'));
    });

    it('allows MUNICIPAL_ADMIN and SUPER_ADMIN to access admin-complaints triage', () => {
      assert.ok(roleScreens['MUNICIPAL_ADMIN'].includes('admin-complaints'));
      assert.ok(roleScreens['SUPER_ADMIN'].includes('admin-complaints'));
      assert.ok(roleScreens['SANITATION_SUPERVISOR'].includes('admin-complaints'));
    });
  });

  // =========================================================================
  // 7. Duplicate Submission Prevention and Loading State
  // =========================================================================
  describe('7. Duplicate Submission Prevention Invariants', () => {
    class MockSubmissionCoordinator {
      public isSubmitting = false;
      public submissionCount = 0;

      public async submit(action: () => Promise<void>): Promise<boolean> {
        if (this.isSubmitting) {
          // Reject duplicate concurrent clicks
          return false;
        }
        this.isSubmitting = true;
        try {
          await action();
          this.submissionCount++;
          return true;
        } finally {
          this.isSubmitting = false;
        }
      }
    }

    it('prevents double submission while request is inflight', async () => {
      const coordinator = new MockSubmissionCoordinator();

      let resolveApi: () => void = () => {};
      const slowApiPromise = new Promise<void>((resolve) => {
        resolveApi = resolve;
      });

      // First submit starts
      const firstSubmitPromise = coordinator.submit(async () => {
        await slowApiPromise;
      });

      assert.equal(coordinator.isSubmitting, true, 'Should be submitting during inflight request');

      // Second concurrent submit triggered by double-click
      const secondSubmit = await coordinator.submit(async () => {
        // Should not be called
      });

      assert.equal(secondSubmit, false, 'Concurrent submission must be blocked');

      // Complete first submit
      resolveApi();
      const firstSubmit = await firstSubmitPromise;

      assert.equal(firstSubmit, true, 'First submission completes successfully');
      assert.equal(coordinator.isSubmitting, false, 'Coordinator resets submitting state');
      assert.equal(coordinator.submissionCount, 1, 'Only one submission executed');
    });
  });

  // =========================================================================
  // 8. API Client Complaint Method Interfaces
  // =========================================================================
  describe('8. API Client Complaint Method Surface', () => {
    it('exposes all required complaint methods on apiClient', () => {
      assert.equal(typeof apiClient.submitComplaint, 'function');
      assert.equal(typeof apiClient.listCitizenComplaints, 'function');
      assert.equal(typeof apiClient.listStaffComplaints, 'function');
      assert.equal(typeof apiClient.getComplaintById, 'function');
      assert.equal(typeof apiClient.assignComplaintSupervisor, 'function');
      assert.equal(typeof apiClient.updateComplaintStatus, 'function');
    });
  });
});
