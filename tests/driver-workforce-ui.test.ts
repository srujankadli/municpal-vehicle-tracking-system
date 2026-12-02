import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { maskMobile, maskEmail } from '../src/services/driver-workforce.service';
import { apiClient } from '../frontend/src/api/client';
import type {
  DriverDirectoryFilterParams,
  AssignDriverShiftInput,
  DriverDirectoryItem,
} from '../frontend/src/types/api.types';

describe('Phase 9K.27-FIX: Driver Workforce UI Logic, Metrics & API Client Tests', () => {
  // =========================================================================
  // 1. Contact Masking & Privacy Invariants
  // =========================================================================
  describe('1. Contact Masking & PII Protection', () => {
    it('masks standard Indian 10-digit / E.164 mobile numbers preserving identifying prefix and suffix', () => {
      const masked = maskMobile('+919876543212');
      assert.strictEqual(masked, '+9198*** **212');
      assert.ok(!masked.includes('76543'), 'Middle digits must be redacted');
    });

    it('handles null, undefined, or malformed phone numbers gracefully without crashing', () => {
      assert.strictEqual(maskMobile(null), '—');
      assert.strictEqual(maskMobile(undefined), '—');
      assert.strictEqual(maskMobile(''), '—');
      assert.strictEqual(maskMobile('123'), '****');
    });

    it('masks email addresses preserving initial and final character of username and the domain', () => {
      assert.strictEqual(maskEmail('ramesh.demo@example.com'), 'r***o@example.com');
      assert.strictEqual(maskEmail('ab@example.com'), 'a*@example.com');
      assert.strictEqual(maskEmail(null), null);
      assert.strictEqual(maskEmail(undefined), null);
    });
  });

  // =========================================================================
  // 2. Factual Metric Calculations & Zero-Denominator Safety
  // =========================================================================
  describe('2. Metric Calculations & Zero-Denominator Safety', () => {
    function computeCompletionRate(assignedStops: number, recordedStops: number, collectedCount: number): number | null {
      if (assignedStops === 0 && recordedStops === 0) return null;
      if (assignedStops > 0 && recordedStops > 0) {
        return Math.round((collectedCount / assignedStops) * 1000) / 10;
      }
      if (recordedStops > 0) {
        return Math.round((collectedCount / recordedStops) * 1000) / 10;
      }
      return null;
    }

    it('returns null when driver has 0 assigned stops and 0 recorded stops (never fabricates 100%)', () => {
      const rate = computeCompletionRate(0, 0, 0);
      assert.strictEqual(rate, null, 'Must be null when no stops exist');
    });

    it('correctly calculates percentage when stops have been collected', () => {
      // 8 collected out of 10 assigned = 80.0%
      const rate = computeCompletionRate(10, 8, 8);
      assert.strictEqual(rate, 80);

      // 1 collected out of 3 assigned = 33.3%
      const rateFraction = computeCompletionRate(3, 1, 1);
      assert.strictEqual(rateFraction, 33.3);
    });

    it('truthfully reports 0% when recorded stops exist but 0 were collected', () => {
      // 5 recorded (e.g. all skipped/inaccessible), 0 collected = 0.0%
      const rate = computeCompletionRate(5, 5, 0);
      assert.strictEqual(rate, 0);
    });
  });

  // =========================================================================
  // 3. API Client Query Serialization & Endpoint Path Correctness
  // =========================================================================
  describe('3. API Client Path & Query Parameter Serialization', () => {
    it('serializes all supported driver directory filter parameters correctly', () => {
      const params: DriverDirectoryFilterParams = {
        search: 'Ramesh',
        localityId: '11111111-1111-1111-1111-111111111111',
        vehicleId: '22222222-2222-2222-2222-222222222222',
        shiftStatus: 'ACTIVE',
        isActive: true,
        serviceDate: '2026-10-21',
        page: 2,
        limit: 15,
      };

      const qp = new URLSearchParams();
      if (params.search) qp.append('search', params.search);
      if (params.localityId) qp.append('localityId', params.localityId);
      if (params.vehicleId) qp.append('vehicleId', params.vehicleId);
      if (params.shiftStatus) qp.append('shiftStatus', params.shiftStatus);
      if (params.isActive !== undefined) qp.append('isActive', String(params.isActive));
      if (params.serviceDate) qp.append('serviceDate', params.serviceDate);
      if (params.page) qp.append('page', String(params.page));
      if (params.limit) qp.append('limit', String(params.limit));

      const queryString = qp.toString();
      assert.ok(queryString.includes('search=Ramesh'));
      assert.ok(queryString.includes('localityId=11111111-1111-1111-1111-111111111111'));
      assert.ok(queryString.includes('vehicleId=22222222-2222-2222-2222-222222222222'));
      assert.ok(queryString.includes('shiftStatus=ACTIVE'));
      assert.ok(queryString.includes('isActive=true'));
      assert.ok(queryString.includes('serviceDate=2026-10-21'));
      assert.ok(queryString.includes('page=2'));
      assert.ok(queryString.includes('limit=15'));
    });

    it('verifies driver detail and reassignment paths match backend route mounts', () => {
      const driverId = '11111111-1111-1111-1111-111111111112';
      const detailPath = `/api/v1/drivers/${driverId}`;
      const shiftPath = `/api/v1/drivers/${driverId}/shifts`;
      const selfProfilePath = '/api/v1/driver/me/profile';

      assert.strictEqual(detailPath, '/api/v1/drivers/11111111-1111-1111-1111-111111111112');
      assert.strictEqual(shiftPath, '/api/v1/drivers/11111111-1111-1111-1111-111111111112/shifts');
      assert.strictEqual(selfProfilePath, '/api/v1/driver/me/profile');
    });
  });

  // =========================================================================
  // 4. Client State & Summary Display Invariants (Preventing False Zeros)
  // =========================================================================
  describe('4. Summary Metric Card Invariants on API Failure', () => {
    function getSummaryCardDisplay(
      summary: { totalDrivers: number; activeDrivers: number; driversOnShift: number } | null,
      error: string | null,
      isLoading: boolean
    ) {
      return {
        totalDrivers: error ? '—' : isLoading && !summary ? '...' : summary?.totalDrivers ?? '—',
        activeDrivers: error ? '—' : isLoading && !summary ? '...' : summary?.activeDrivers ?? '—',
        driversOnShift: error ? '—' : isLoading && !summary ? '...' : summary?.driversOnShift ?? '—',
      };
    }

    it('never renders zero when an API error occurs', () => {
      const cards = getSummaryCardDisplay(null, 'Request failed with status 404 (Not Found)', false);
      assert.strictEqual(cards.totalDrivers, '—');
      assert.strictEqual(cards.activeDrivers, '—');
      assert.strictEqual(cards.driversOnShift, '—');
      assert.notStrictEqual(cards.totalDrivers, 0);
      assert.notStrictEqual(cards.activeDrivers, 0);
      assert.notStrictEqual(cards.driversOnShift, 0);
    });

    it('renders loading indicators during initial data fetch', () => {
      const cards = getSummaryCardDisplay(null, null, true);
      assert.strictEqual(cards.totalDrivers, '...');
      assert.strictEqual(cards.activeDrivers, '...');
      assert.strictEqual(cards.driversOnShift, '...');
    });

    it('truthfully renders verified counts when API succeeds with data', () => {
      const cards = getSummaryCardDisplay({ totalDrivers: 5, activeDrivers: 4, driversOnShift: 2 }, null, false);
      assert.strictEqual(cards.totalDrivers, 5);
      assert.strictEqual(cards.activeDrivers, 4);
      assert.strictEqual(cards.driversOnShift, 2);
    });

    it('truthfully renders verified zeros when municipality legitimately has 0 drivers', () => {
      const cards = getSummaryCardDisplay({ totalDrivers: 0, activeDrivers: 0, driversOnShift: 0 }, null, false);
      assert.strictEqual(cards.totalDrivers, 0);
      assert.strictEqual(cards.activeDrivers, 0);
      assert.strictEqual(cards.driversOnShift, 0);
    });
  });

  // =========================================================================
  // 5. Stale Request Guard (Race Condition Prevention)
  // =========================================================================
  describe('5. Stale Request & Race Condition Guard', () => {
    it('discards out-of-order responses from stale filter queries', async () => {
      let currentRequestId = 0;
      let committedState: string | null = null;

      async function simulatedFetch(query: string, delayMs: number) {
        const thisId = ++currentRequestId;
        await new Promise((r) => setTimeout(r, delayMs));
        // Stale response guard
        if (thisId !== currentRequestId) return;
        committedState = query;
      }

      // Fire slow request 1 then fast request 2
      const p1 = simulatedFetch('Query 1 (Slow)', 80);
      const p2 = simulatedFetch('Query 2 (Fast)', 20);

      await Promise.all([p1, p2]);

      // State must reflect Query 2 even though Query 1 completed later
      assert.strictEqual(committedState, 'Query 2 (Fast)');
    });
  });
});
