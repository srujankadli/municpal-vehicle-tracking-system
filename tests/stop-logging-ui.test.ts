import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { apiClient } from '../frontend/src/api/client';
import type {
  CollectionOutcome,
  StopExceptionReason,
  RecordStopOutcomeInput,
  ReviewStopRecordInput,
  SupervisorStopReviewParams,
  DriverAssignedStop,
  CollectionStopRecord,
  WasteCategory,
} from '../frontend/src/types/api.types';

describe('Phase 9K.24C: Driver Collection Stop Logging & Route Adherence Frontend Tests', () => {
  const VALID_OUTCOMES: CollectionOutcome[] = [
    'COLLECTED',
    'PARTIALLY_COLLECTED',
    'INACCESSIBLE',
    'NOT_COLLECTED',
    'SKIPPED',
  ];

  const VALID_EXCEPTION_REASONS: StopExceptionReason[] = [
    'GATE_LOCKED',
    'ROAD_BLOCKED',
    'OVERSIZED_CONTAMINATED',
    'CONTAINER_NOT_OUT',
    'HAZARDOUS_CONDITION',
    'SEVERE_WEATHER',
    'VEHICLE_BREAKDOWN',
    'TIME_CONSTRAINTS',
    'OTHER',
  ];

  const VALID_WASTE_CATEGORIES: WasteCategory[] = [
    'ORGANIC_WET',
    'RECYCLABLE_DRY',
    'HAZARDOUS',
    'BULK',
    'MIXED',
  ];

  // =========================================================================
  // 1. Client-Side Form Validation & Domain Invariants
  // =========================================================================
  describe('1. Stop Outcome Form Validation and Domain Invariants', () => {
    function validateStopOutcomeForm(input: {
      propertyId: string;
      collectionOutcome: string;
      wasteCategory?: string;
      exceptionReason?: string;
      notes?: string;
      serviceDate?: string;
    }): { valid: boolean; error?: string; payload?: RecordStopOutcomeInput } {
      if (!input.propertyId || input.propertyId.trim().length === 0) {
        return { valid: false, error: 'Property ID is required.' };
      }
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(input.propertyId.trim())) {
        return { valid: false, error: 'Property ID must be a valid UUID.' };
      }

      if (!input.collectionOutcome || !VALID_OUTCOMES.includes(input.collectionOutcome as CollectionOutcome)) {
        return { valid: false, error: 'Collection outcome is required and must be valid.' };
      }

      if (input.wasteCategory && !VALID_WASTE_CATEGORIES.includes(input.wasteCategory as WasteCategory)) {
        return { valid: false, error: 'Invalid waste category.' };
      }

      if (input.exceptionReason && !VALID_EXCEPTION_REASONS.includes(input.exceptionReason as StopExceptionReason)) {
        return { valid: false, error: 'Invalid exception reason.' };
      }

      if (input.notes && input.notes.length > 500) {
        return { valid: false, error: 'Notes cannot exceed 500 characters.' };
      }

      if (input.serviceDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.serviceDate)) {
        return { valid: false, error: 'Service date must be in YYYY-MM-DD format.' };
      }

      return {
        valid: true,
        payload: {
          propertyId: input.propertyId.trim(),
          collectionOutcome: input.collectionOutcome as CollectionOutcome,
          wasteCategory: input.wasteCategory as WasteCategory | undefined,
          exceptionReason: input.exceptionReason as StopExceptionReason | undefined,
          notes: input.notes?.trim() || undefined,
          serviceDate: input.serviceDate,
        },
      };
    }

    it('should validate a valid COLLECTED outcome submission', () => {
      const res = validateStopOutcomeForm({
        propertyId: '11111111-1111-4111-8111-111111111111',
        collectionOutcome: 'COLLECTED',
        wasteCategory: 'ORGANIC_WET',
      });
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.payload?.collectionOutcome, 'COLLECTED');
      assert.strictEqual(res.payload?.wasteCategory, 'ORGANIC_WET');
    });

    it('should validate an INACCESSIBLE outcome with exception reason and notes', () => {
      const res = validateStopOutcomeForm({
        propertyId: '11111111-1111-4111-8111-111111111111',
        collectionOutcome: 'INACCESSIBLE',
        exceptionReason: 'GATE_LOCKED',
        notes: 'Perimeter iron gate locked, resident not answering.',
      });
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.payload?.collectionOutcome, 'INACCESSIBLE');
      assert.strictEqual(res.payload?.exceptionReason, 'GATE_LOCKED');
    });

    it('should reject missing property ID', () => {
      const res = validateStopOutcomeForm({
        propertyId: '',
        collectionOutcome: 'COLLECTED',
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /Property ID is required/);
    });

    it('should reject non-UUID property ID', () => {
      const res = validateStopOutcomeForm({
        propertyId: 'not-a-uuid',
        collectionOutcome: 'COLLECTED',
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /valid UUID/);
    });

    it('should reject unsupported collection outcome string', () => {
      const res = validateStopOutcomeForm({
        propertyId: '11111111-1111-4111-8111-111111111111',
        collectionOutcome: 'COMPLETED_FULL', // unsupported/fabricated outcome
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /Collection outcome is required/);
    });

    it('should reject invalid exception reason', () => {
      const res = validateStopOutcomeForm({
        propertyId: '11111111-1111-4111-8111-111111111111',
        collectionOutcome: 'NOT_COLLECTED',
        exceptionReason: 'DOG_BARKING', // fabricated reason
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /Invalid exception reason/);
    });

    it('should reject notes exceeding 500 characters', () => {
      const res = validateStopOutcomeForm({
        propertyId: '11111111-1111-4111-8111-111111111111',
        collectionOutcome: 'SKIPPED',
        notes: 'a'.repeat(501),
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /exceed 500 characters/);
    });

    it('should reject malformed service date format', () => {
      const res = validateStopOutcomeForm({
        propertyId: '11111111-1111-4111-8111-111111111111',
        collectionOutcome: 'COLLECTED',
        serviceDate: '21/10/2026', // invalid DD/MM/YYYY
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /YYYY-MM-DD/);
    });
  });

  // =========================================================================
  // 2. Supervisor Review Validation & Query Filters
  // =========================================================================
  describe('2. Supervisor Stop Audit Review Validation & Filter Rules', () => {
    function validateSupervisorReview(input: {
      supervisorOverrideOutcome?: string;
      reviewNotes?: string;
    }): { valid: boolean; error?: string; payload?: ReviewStopRecordInput } {
      if (
        input.supervisorOverrideOutcome &&
        !VALID_OUTCOMES.includes(input.supervisorOverrideOutcome as CollectionOutcome)
      ) {
        return { valid: false, error: 'Invalid supervisor override outcome.' };
      }

      if (input.reviewNotes && input.reviewNotes.length > 500) {
        return { valid: false, error: 'Review notes cannot exceed 500 characters.' };
      }

      return {
        valid: true,
        payload: {
          supervisorOverrideOutcome: input.supervisorOverrideOutcome as CollectionOutcome | undefined,
          reviewNotes: input.reviewNotes?.trim() || undefined,
        },
      };
    }

    it('should validate supervisor review approval with notes', () => {
      const res = validateSupervisorReview({
        reviewNotes: 'Verified exception with locality supervisor. Access confirmed blocked by roadworks.',
      });
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.payload?.reviewNotes?.includes('Verified exception'), true);
    });

    it('should validate supervisor override outcome', () => {
      const res = validateSupervisorReview({
        supervisorOverrideOutcome: 'COLLECTED',
        reviewNotes: 'Second pass completed by auxiliary vehicle at 14:30.',
      });
      assert.strictEqual(res.valid, true);
      assert.strictEqual(res.payload?.supervisorOverrideOutcome, 'COLLECTED');
    });

    it('should reject invalid supervisor override outcome', () => {
      const res = validateSupervisorReview({
        supervisorOverrideOutcome: 'CANCELLED_UNILATERALLY',
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /Invalid supervisor override outcome/);
    });

    it('should reject supervisor review notes exceeding 500 characters', () => {
      const res = validateSupervisorReview({
        reviewNotes: 'b'.repeat(501),
      });
      assert.strictEqual(res.valid, false);
      assert.match(res.error || '', /exceed 500 characters/);
    });
  });

  // =========================================================================
  // 3. Frontend Role-Based Screen Access & Authorization Rules
  // =========================================================================
  describe('3. Role-Based Screen & Navigation Guard Logic', () => {
    function isScreenPermitted(
      role: string | null | undefined,
      screen: 'driver-stops' | 'supervisor-stop-review'
    ): boolean {
      if (!role) return false;

      if (screen === 'driver-stops') {
        return ['DRIVER', 'COLLECTION_STAFF'].includes(role);
      }

      if (screen === 'supervisor-stop-review') {
        return ['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN', 'OFFICER'].includes(role);
      }

      return false;
    }

    it('allows DRIVER and COLLECTION_STAFF to access driver stops', () => {
      assert.strictEqual(isScreenPermitted('DRIVER', 'driver-stops'), true);
      assert.strictEqual(isScreenPermitted('COLLECTION_STAFF', 'driver-stops'), true);
    });

    it('denies CITIZEN and ACCOUNTANT from driver stops screen', () => {
      assert.strictEqual(isScreenPermitted('CITIZEN', 'driver-stops'), false);
      assert.strictEqual(isScreenPermitted('ACCOUNTANT', 'driver-stops'), false);
    });

    it('allows supervisors and admins to access supervisor stop reviews', () => {
      assert.strictEqual(isScreenPermitted('MUNICIPAL_ADMIN', 'supervisor-stop-review'), true);
      assert.strictEqual(isScreenPermitted('FIELD_SUPERVISOR', 'supervisor-stop-review'), true);
      assert.strictEqual(isScreenPermitted('SUPERVISOR', 'supervisor-stop-review'), true);
      assert.strictEqual(isScreenPermitted('SUPER_ADMIN', 'supervisor-stop-review'), true);
      assert.strictEqual(isScreenPermitted('OFFICER', 'supervisor-stop-review'), true);
    });

    it('denies CITIZEN, DRIVER, and ACCOUNTANT from supervisor stop reviews', () => {
      assert.strictEqual(isScreenPermitted('CITIZEN', 'supervisor-stop-review'), false);
      assert.strictEqual(isScreenPermitted('DRIVER', 'supervisor-stop-review'), false);
      assert.strictEqual(isScreenPermitted('COLLECTION_STAFF', 'supervisor-stop-review'), false);
      assert.strictEqual(isScreenPermitted('ACCOUNTANT', 'supervisor-stop-review'), false);
    });
  });

  // =========================================================================
  // 4. API Client Integration & Request Normalization
  // =========================================================================
  describe('4. API Client Method Serialization & Headers', () => {
    const originalFetch = global.fetch;

    it('should call getDriverAssignedStops with proper tenant header and query date', async () => {
      let capturedUrl = '';
      let capturedHeaders: Record<string, string> = {};

      global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers as Record<string, string>) || {};
        return new Response(
          JSON.stringify({
            data: [
              {
                propertyId: '11111111-1111-4111-8111-111111111111',
                propertyIdentifier: 'PROP-VH-001',
                addressLine: '12 Green Park',
                wardNumber: 'Ward 4',
                localityName: 'Green Park',
                wasteCategory: 'ORGANIC_WET',
                collectionDay: 'WEDNESDAY',
                status: 'PENDING',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      try {
        apiClient.setToken('test-driver-token');
        apiClient.setTenantId('vhmc-tenant-uuid');

        const result = await apiClient.getDriverAssignedStops('2026-10-21');
        assert.strictEqual(capturedUrl.includes('/api/v1/driver-stops') || capturedUrl.includes('/api/v1/driver/stops'), true);
        assert.strictEqual(capturedUrl.includes('serviceDate=2026-10-21'), true);
        assert.strictEqual(capturedHeaders['X-Tenant-Id'], 'vhmc-tenant-uuid');
        assert.strictEqual(capturedHeaders['Authorization'], 'Bearer test-driver-token');
        assert.strictEqual(result.data.length, 1);
        assert.strictEqual(result.data[0].propertyIdentifier, 'PROP-VH-001');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('should send POST /api/v1/driver-stops with sanitized payload', async () => {
      let capturedBody: any = null;
      let capturedMethod = '';

      global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        capturedMethod = init?.method || '';
        capturedBody = JSON.parse(init?.body as string);
        return new Response(
          JSON.stringify({
            data: {
              id: 'rec-123',
              propertyId: capturedBody.propertyId,
              collectionOutcome: capturedBody.collectionOutcome,
              status: 'RECORDED',
              serviceDate: '2026-10-21',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      };

      try {
        apiClient.setToken('test-driver-token');
        apiClient.setTenantId('vhmc-tenant-uuid');

        const result = await apiClient.recordStopOutcome({
          propertyId: '11111111-1111-4111-8111-111111111111',
          collectionOutcome: 'COLLECTED',
          wasteCategory: 'ORGANIC_WET',
          notes: 'Standard collection completed.',
        });

        assert.strictEqual(capturedMethod, 'POST');
        assert.strictEqual(capturedBody.propertyId, '11111111-1111-4111-8111-111111111111');
        assert.strictEqual(capturedBody.collectionOutcome, 'COLLECTED');
        assert.strictEqual(result.data.status, 'RECORDED');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('should properly handle duplicate submission error (409 Conflict)', async () => {
      global.fetch = async (): Promise<Response> => {
        return new Response(
          JSON.stringify({
            error: {
              message: 'Collection stop outcome already recorded for this property and waste stream today.',
              code: 'STOP_ALREADY_RECORDED',
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      };

      try {
        await apiClient.recordStopOutcome({
          propertyId: '11111111-1111-4111-8111-111111111111',
          collectionOutcome: 'COLLECTED',
        });
        assert.fail('Should have thrown 409 Conflict error');
      } catch (err: any) {
        assert.match(err.message, /already recorded/);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('should query supervisor review records with applied filters', async () => {
      let capturedUrl = '';

      global.fetch = async (input: RequestInfo | URL): Promise<Response> => {
        capturedUrl = String(input);
        return new Response(
          JSON.stringify({
            data: {
              records: [],
              total: 0,
              metrics: {
                totalStops: 0,
                collected: 0,
                partiallyCollected: 0,
                inaccessible: 0,
                notCollected: 0,
                skipped: 0,
                reviewed: 0,
                exceptions: 0,
                adherenceRatePercentage: 100,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      try {
        await apiClient.getSupervisorStopReviews({
          serviceDate: '2026-10-21',
          outcome: 'INACCESSIBLE',
          exceptionsOnly: true,
        });

        assert.strictEqual(capturedUrl.includes('/api/v1/driver-stops/supervisor/review'), true);
        assert.strictEqual(capturedUrl.includes('serviceDate=2026-10-21'), true);
        assert.strictEqual(capturedUrl.includes('outcome=INACCESSIBLE'), true);
        assert.strictEqual(capturedUrl.includes('exceptionsOnly=true'), true);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('should send PATCH /supervisor/review/:id with supervisor audit note', async () => {
      let capturedMethod = '';
      let capturedBody: any = null;

      global.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        capturedMethod = init?.method || '';
        capturedBody = JSON.parse(init?.body as string);
        return new Response(
          JSON.stringify({
            data: {
              id: 'stop-log-1',
              isSupervisorReviewed: true,
              supervisorOverrideOutcome: capturedBody.supervisorOverrideOutcome,
              supervisorReviewNotes: capturedBody.reviewNotes,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      try {
        const result = await apiClient.reviewStopRecord('stop-log-1', {
          supervisorOverrideOutcome: 'COLLECTED',
          reviewNotes: 'Manually inspected, gate opened after 10 AM.',
        });

        assert.strictEqual(capturedMethod, 'PATCH');
        assert.strictEqual(capturedBody.supervisorOverrideOutcome, 'COLLECTED');
        assert.strictEqual(capturedBody.reviewNotes, 'Manually inspected, gate opened after 10 AM.');
        assert.strictEqual(result.data.isSupervisorReviewed, true);
      } finally {
        global.fetch = originalFetch;
      }
    });
  });
});
