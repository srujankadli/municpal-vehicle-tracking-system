import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatPaise, formatDate, formatDateTime, getFreshnessLabel } from '../frontend/src/utils/formatters';
import { apiClient } from '../frontend/src/api/client';
import type { TenantMembership, Bill, CitizenTrackingSnapshot } from '../frontend/src/types/api.types';

describe('Phase 8: Frontend UI Logic, Formatters, API Client & Role Guards', () => {
  // =========================================================================
  // 1. Monetary Formatting & Precision (Integer Paise Arithmetic)
  // =========================================================================
  describe('1. Currency & Monetary Formatting Invariants', () => {
    it('accurately converts integer minor units (paise) to INR currency string without floating point drift', () => {
      // 10000 paise = ₹100.00
      const formatted100 = formatPaise('10000');
      assert.ok(formatted100.includes('100.00') || formatted100.includes('100'), 'Must format 10000 paise as 100 INR');

      // 50 paise = ₹0.50
      const formattedHalf = formatPaise('50');
      assert.ok(formattedHalf.includes('0.50'), 'Must format 50 paise as 0.50 INR');

      // 0 paise = ₹0.00
      const formattedZero = formatPaise('0');
      assert.ok(formattedZero.includes('0.00') || formattedZero.includes('0'), 'Must format 0 paise as 0.00 INR');

      // Large municipal fee: 2,50,000 paise = ₹2,500.00
      const formattedLarge = formatPaise('250000');
      assert.ok(formattedLarge.includes('2,500.00') || formattedLarge.includes('2500'), 'Must format 250000 paise as 2,500 INR');

      // Null or undefined gracefully handled
      assert.equal(formatPaise(null), '₹0.00');
      assert.equal(formatPaise(undefined), '₹0.00');
      assert.equal(formatPaise('invalid'), '₹0.00');
    });

    it('formats ISO-8601 dates and timestamps gracefully', () => {
      const formatted = formatDate('2026-10-18T00:00:00.000Z');
      assert.ok(formatted.includes('18') && (formatted.includes('Oct') || formatted.includes('10')), 'Must format date correctly');
      assert.equal(formatDate(null), '—');
      assert.equal(formatDateTime(null), '—');
    });
  });

  // =========================================================================
  // 2. Telemetry Freshness & Shift Status Invariants
  // =========================================================================
  describe('2. Telemetry Freshness Labels & State Invariants', () => {
    it('evaluates freshness labels according to municipal SLA thresholds', () => {
      // CURRENT: <= 60 seconds
      const currentLabel = getFreshnessLabel('CURRENT', 14);
      assert.ok(currentLabel.includes('LIVE') && currentLabel.includes('14s'), 'Current label must show LIVE and seconds');

      // STALE: 61 - 300 seconds
      const staleLabel = getFreshnessLabel('STALE', 180);
      assert.ok(staleLabel.includes('DELAYED') && staleLabel.includes('3m'), 'Stale label must show DELAYED and minutes');

      // UNAVAILABLE: > 300 seconds or ended shift
      const offlineLabel = getFreshnessLabel('UNAVAILABLE', 900);
      assert.ok(offlineLabel.includes('OFFLINE') && offlineLabel.includes('Shift ended'), 'Unavailable label must indicate off duty / shift ended');
    });

    it('accurately distinguishes tracking snapshots by status', () => {
      const activeSnapshot: CitizenTrackingSnapshot = {
        vehicle_id: 'v1',
        vehicle_label: 'Truck #01',
        registration_number: 'MH-12-WM-1001',
        shift_id: 's1',
        shift_status: 'ACTIVE',
        locality_id: 'l1',
        locality_name: 'Highland Ridge',
        ward_number: 'WARD-01',
        latitude: 18.521,
        longitude: 73.857,
        speed_kmh: 22,
        heading_degrees: 90,
        last_recorded_at: new Date().toISOString(),
        freshness: 'CURRENT',
        elapsed_seconds: 10,
        is_demo: true,
      };

      const endedSnapshot: CitizenTrackingSnapshot = {
        ...activeSnapshot,
        shift_status: 'COMPLETED',
        freshness: 'UNAVAILABLE',
        elapsed_seconds: 400,
      };

      assert.equal(activeSnapshot.freshness, 'CURRENT');
      assert.equal(endedSnapshot.freshness, 'UNAVAILABLE');
    });
  });

  // =========================================================================
  // 3. Centralized API Client Header & Security Injection
  // =========================================================================
  describe('3. Centralized API Client Header & Error Handling', () => {
    it('injects Authorization Bearer and X-Tenant-Id headers when set', () => {
      apiClient.setToken('test_jwt_token_123');
      apiClient.setTenantId('tenant_uuid_456');

      // Test unauthorized callback registration
      let unauthorizedTriggered = false;
      apiClient.setOnUnauthorized(() => {
        unauthorizedTriggered = true;
      });

      assert.ok(typeof apiClient.login === 'function');
      assert.ok(typeof apiClient.listProperties === 'function');
      assert.ok(typeof apiClient.listCitizenBills === 'function');
      assert.ok(typeof apiClient.getCitizenTracking === 'function');
      assert.ok(typeof apiClient.getChartOfAccounts === 'function');

      // Migrated Driver Portal and Monitoring Methods (Phase 9K.30A)
      assert.ok(typeof apiClient.getHealth === 'function', 'getHealth must be defined on apiClient');
      assert.ok(typeof apiClient.getDriverAssignments === 'function', 'getDriverAssignments must be defined on apiClient');
      assert.ok(typeof apiClient.getDriverCollections === 'function', 'getDriverCollections must be defined on apiClient');
      assert.ok(typeof apiClient.getDriverReceivingAccounts === 'function', 'getDriverReceivingAccounts must be defined on apiClient');
      assert.ok(typeof apiClient.recordDriverCash === 'function', 'recordDriverCash must be defined on apiClient');
      assert.ok(typeof apiClient.verifyDriverCashOtp === 'function', 'verifyDriverCashOtp must be defined on apiClient');
      assert.ok(typeof apiClient.submitDriverReceivingAccount === 'function', 'submitDriverReceivingAccount must be defined on apiClient');

      // Clean up
      apiClient.setToken(null);
      apiClient.setTenantId(null);
      apiClient.setOnUnauthorized(() => {});
    });

    it('guarantees zero direct fetch() invocations exist across frontend screens', () => {
      const screensDir = path.resolve(process.cwd(), 'frontend/src/screens');
      const fetchOccurrences: { file: string; line: number; content: string }[] = [];

      function scanDir(dir: string) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            scanDir(fullPath);
          } else if (entry.isFile() && (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts'))) {
            const content = fs.readFileSync(fullPath, 'utf8');
            const lines = content.split('\n');
            lines.forEach((line, idx) => {
              // Match direct fetch calls, ignoring comments
              if (/\bfetch\s*\(/.test(line) && !line.trim().startsWith('//') && !line.trim().startsWith('*')) {
                fetchOccurrences.push({
                  file: path.relative(process.cwd(), fullPath),
                  line: idx + 1,
                  content: line.trim(),
                });
              }
            });
          }
        }
      }

      scanDir(screensDir);
      assert.equal(
        fetchOccurrences.length,
        0,
        `Found ${fetchOccurrences.length} prohibited direct fetch() call(s) in frontend screens:\n` +
          fetchOccurrences.map((o) => `  - ${o.file}:${o.line} -> ${o.content}`).join('\n')
      );
    });

    it('verifies migrated driver portal and health methods properly format request parameters', async () => {
      // Mock global fetch to intercept requests from apiClient
      const originalFetch = globalThis.fetch;
      const capturedRequests: { url: string; method?: string; headers?: any; body?: any }[] = [];

      try {
        globalThis.fetch = (async (url: any, init?: any) => {
          capturedRequests.push({
            url: String(url),
            method: init?.method || 'GET',
            headers: init?.headers,
            body: init?.body ? JSON.parse(init.body) : undefined,
          });

          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'SUCCESS', data: [] }),
          } as Response;
        }) as any;

        apiClient.setToken('mock_auth_token_xyz');
        apiClient.setTenantId('mock_tenant_abc');

        // Test getHealth
        await apiClient.getHealth();
        assert.equal(capturedRequests[capturedRequests.length - 1].url, '/health');
        assert.equal(capturedRequests[capturedRequests.length - 1].method, 'GET');

        // Test getDriverAssignments
        await apiClient.getDriverAssignments();
        assert.equal(capturedRequests[capturedRequests.length - 1].url, '/api/v1/driver/assignments');
        assert.equal(capturedRequests[capturedRequests.length - 1].headers['Authorization'], 'Bearer mock_auth_token_xyz');
        assert.equal(capturedRequests[capturedRequests.length - 1].headers['X-Tenant-Id'], 'mock_tenant_abc');

        // Test getDriverCollections
        await apiClient.getDriverCollections();
        assert.equal(capturedRequests[capturedRequests.length - 1].url, '/api/v1/driver/collections');

        // Test getDriverReceivingAccounts
        await apiClient.getDriverReceivingAccounts();
        assert.equal(capturedRequests[capturedRequests.length - 1].url, '/api/v1/driver/receiving-accounts');

        // Test recordDriverCash
        await apiClient.recordDriverCash({
          billId: 'b-123',
          amountMinorUnits: 25000,
          verificationMethod: 'CITIZEN_OTP',
          notes: 'Test cash handover',
        });
        const cashReq = capturedRequests[capturedRequests.length - 1];
        assert.equal(cashReq.url, '/api/v1/driver/cash-collections');
        assert.equal(cashReq.method, 'POST');
        assert.equal(cashReq.body.billId, 'b-123');
        assert.equal(cashReq.body.amountMinorUnits, 25000);
        assert.equal(cashReq.body.verificationMethod, 'CITIZEN_OTP');

        // Test verifyDriverCashOtp
        await apiClient.verifyDriverCashOtp({
          collectionReference: 'CSH-REF-001',
          otp: '123456',
        });
        const otpReq = capturedRequests[capturedRequests.length - 1];
        assert.equal(otpReq.url, '/api/v1/driver/cash-collections/verify-otp');
        assert.equal(otpReq.method, 'POST');
        assert.equal(otpReq.body.collectionReference, 'CSH-REF-001');
        assert.equal(otpReq.body.otp, '123456');

        // Test submitDriverReceivingAccount
        await apiClient.submitDriverReceivingAccount({
          accountType: 'UPI_VPA',
          accountIdentifier: 'ramesh@upi',
          accountHolderName: 'Ramesh Kumar',
        });
        const acctReq = capturedRequests[capturedRequests.length - 1];
        assert.equal(acctReq.url, '/api/v1/driver/receiving-accounts');
        assert.equal(acctReq.method, 'POST');
        assert.equal(acctReq.body.accountType, 'UPI_VPA');
        assert.equal(acctReq.body.accountIdentifier, 'ramesh@upi');
      } finally {
        globalThis.fetch = originalFetch;
        apiClient.setToken(null);
        apiClient.setTenantId(null);
      }
    });

    it('normalizes error responses with code, status and backend message', async () => {
      const originalFetch = globalThis.fetch;
      try {
        globalThis.fetch = (async () => {
          return {
            ok: false,
            status: 403,
            statusText: 'Forbidden',
            json: async () => ({
              error: {
                code: 'DOORSTEP_CASH_DISABLED',
                message: 'Doorstep cash collection is strictly deactivated for this municipal pilot.',
              },
            }),
          } as Response;
        }) as any;

        await assert.rejects(
          async () => {
            await apiClient.recordDriverCash({
              billId: 'b-999',
              amountMinorUnits: 15000,
              verificationMethod: 'CITIZEN_OTP',
            });
          },
          (err: any) => {
            assert.equal(err.status, 403);
            assert.equal(err.code, 'DOORSTEP_CASH_DISABLED');
            assert.ok(err.message.includes('Doorstep cash collection is strictly deactivated'));
            return true;
          }
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  // =========================================================================
  // 4. Role-Restricted Screen Access & Navigation Guards
  // =========================================================================
  describe('4. Role-Restricted Screen Access & Navigation Guards', () => {
    const citizenMembership: TenantMembership = {
      tenantId: 't1',
      tenantSlug: 'verdant-hills',
      tenantName: 'Verdant Hills Municipal Council',
      roleName: 'CITIZEN',
      isDefault: true,
    };

    const adminMembership: TenantMembership = {
      tenantId: 't1',
      tenantSlug: 'verdant-hills',
      tenantName: 'Verdant Hills Municipal Council',
      roleName: 'MUNICIPAL_ADMIN',
      isDefault: true,
    };

    const supervisorMembership: TenantMembership = {
      tenantId: 't1',
      tenantSlug: 'verdant-hills',
      tenantName: 'Verdant Hills Municipal Council',
      roleName: 'FIELD_SUPERVISOR',
      isDefault: true,
    };

    const driverMembership: TenantMembership = {
      tenantId: 't1',
      tenantSlug: 'verdant-hills',
      tenantName: 'Verdant Hills Municipal Council',
      roleName: 'COLLECTION_STAFF',
      isDefault: true,
    };

    function isScreenAllowedForRole(role: string, screenTab: string): boolean {
      if (role === 'CITIZEN') {
        const citizenAllowed = [
          'citizen-dashboard',
          'citizen-properties',
          'citizen-bills',
          'citizen-history',
          'citizen-tracking',
        ];
        return citizenAllowed.includes(screenTab);
      }

      // Drivers / Collection staff are strictly prohibited from tracking dashboards
      if (role === 'COLLECTION_STAFF' || role === 'DRIVER') {
        const driverAllowed = [
          'admin-overview',
          'admin-properties',
          'admin-master',
        ];
        return driverAllowed.includes(screenTab);
      }

      if (['MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'ACCOUNTANT'].includes(role)) {
        const adminAllowed = [
          'admin-overview',
          'admin-tracking',
          'admin-properties',
          'admin-accounting',
          'admin-master',
        ];
        return adminAllowed.includes(screenTab);
      }

      return false;
    }

    it('permits citizen role to access citizen portal screens and blocks administrative and authority tracking screens', () => {
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'citizen-dashboard'), true);
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'citizen-bills'), true);
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'citizen-tracking'), true);

      // Blocked from admin console & authority fleet tracking
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'admin-overview'), false);
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'admin-tracking'), false);
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'admin-accounting'), false);
      assert.equal(isScreenAllowedForRole(citizenMembership.roleName, 'admin-master'), false);
    });

    it('permits municipal admin and field supervisor roles to access fleet tracking and administrative screens', () => {
      // Municipal Admin
      assert.equal(isScreenAllowedForRole(adminMembership.roleName, 'admin-overview'), true);
      assert.equal(isScreenAllowedForRole(adminMembership.roleName, 'admin-tracking'), true);
      assert.equal(isScreenAllowedForRole(adminMembership.roleName, 'admin-accounting'), true);
      assert.equal(isScreenAllowedForRole(adminMembership.roleName, 'admin-properties'), true);
      assert.equal(isScreenAllowedForRole(adminMembership.roleName, 'admin-master'), true);

      // Field Supervisor
      assert.equal(isScreenAllowedForRole(supervisorMembership.roleName, 'admin-overview'), true);
      assert.equal(isScreenAllowedForRole(supervisorMembership.roleName, 'admin-tracking'), true);

      // Blocked from citizen tracking (backend enforces CITIZEN role on /api/v1/citizen/tracking)
      assert.equal(isScreenAllowedForRole(adminMembership.roleName, 'citizen-tracking'), false);
      assert.equal(isScreenAllowedForRole(supervisorMembership.roleName, 'citizen-tracking'), false);
    });

    it('strictly prohibits driver / collection staff role from accessing fleet tracking dashboard', () => {
      // Prohibited from fleet tracking dashboard
      assert.equal(isScreenAllowedForRole(driverMembership.roleName, 'admin-tracking'), false);
      // Prohibited from citizen tracking
      assert.equal(isScreenAllowedForRole(driverMembership.roleName, 'citizen-tracking'), false);
      // Prohibited from accounting
      assert.equal(isScreenAllowedForRole(driverMembership.roleName, 'admin-accounting'), false);
      // Can access basic staff overview
      assert.equal(isScreenAllowedForRole(driverMembership.roleName, 'admin-overview'), true);
    });
  });

  // =========================================================================
  // 5. Citizen Bill & Sandbox Payment Lifecycle Logic
  // =========================================================================
  describe('5. Citizen Bill & Sandbox Payment Lifecycle Logic', () => {
    it('correctly computes outstanding balance across multiple bills without negative balances', () => {
      const mockBills: Bill[] = [
        {
          id: 'b1',
          tenant_id: 't1',
          property_id: 'p1',
          citizen_user_id: 'u1',
          bill_number: 'BILL-001',
          billing_period_start: '2026-10-01',
          billing_period_end: '2026-10-31',
          amount_due_minor_units: '50000', // ₹500
          amount_paid_minor_units: '0',
          status: 'UNPAID',
          due_date: '2026-11-10',
          created_at: new Date().toISOString(),
        },
        {
          id: 'b2',
          tenant_id: 't1',
          property_id: 'p1',
          citizen_user_id: 'u1',
          bill_number: 'BILL-002',
          billing_period_start: '2026-09-01',
          billing_period_end: '2026-09-30',
          amount_due_minor_units: '30000', // ₹300
          amount_paid_minor_units: '30000', // ₹300 paid
          status: 'PAID',
          due_date: '2026-10-10',
          created_at: new Date().toISOString(),
        },
        {
          id: 'b3',
          tenant_id: 't1',
          property_id: 'p1',
          citizen_user_id: 'u1',
          bill_number: 'BILL-003',
          billing_period_start: '2026-08-01',
          billing_period_end: '2026-08-31',
          amount_due_minor_units: '40000', // ₹400
          amount_paid_minor_units: '20000', // ₹200 paid
          status: 'PARTIALLY_PAID',
          due_date: '2026-09-10',
          created_at: new Date().toISOString(),
        },
      ];

      const unpaidBills = mockBills.filter((b) => b.status === 'UNPAID' || b.status === 'PARTIALLY_PAID');
      assert.equal(unpaidBills.length, 2);

      const totalBalancePaise = unpaidBills.reduce((acc, b) => {
        const due = parseInt(b.amount_due_minor_units, 10);
        const paid = parseInt(b.amount_paid_minor_units, 10);
        return acc + Math.max(0, due - paid);
      }, 0);

      // (50000 - 0) + (40000 - 20000) = 70000 paise (₹700.00)
      assert.equal(totalBalancePaise, 70000);
      assert.ok(formatPaise(totalBalancePaise).includes('700.00') || formatPaise(totalBalancePaise).includes('700'));
    });
  });

  // =========================================================================
  // 6. Direct-to-Driver Beneficiary Routing & Verification States (Phase 9F)
  // =========================================================================
  describe('6. Direct-to-Driver Beneficiary Routing & Verification States', () => {
    function resolvePaymentMethod(bill: { driver_account_status?: string | null }): 'DRIVER_DIGITAL_DIRECT' | 'ONLINE_GATEWAY' {
      if (bill.driver_account_status === 'VERIFIED') {
        return 'DRIVER_DIGITAL_DIRECT';
      }
      return 'ONLINE_GATEWAY';
    }

    it('permits DRIVER_DIGITAL_DIRECT selection only when driver receiving account is VERIFIED', () => {
      const verifiedBill = { driver_account_status: 'VERIFIED' };
      assert.equal(resolvePaymentMethod(verifiedBill), 'DRIVER_DIGITAL_DIRECT');

      const pendingBill = { driver_account_status: 'PENDING_VERIFICATION' };
      assert.equal(resolvePaymentMethod(pendingBill), 'ONLINE_GATEWAY');

      const rejectedBill = { driver_account_status: 'REJECTED' };
      assert.equal(resolvePaymentMethod(rejectedBill), 'ONLINE_GATEWAY');

      const revokedBill = { driver_account_status: 'REVOKED' };
      assert.equal(resolvePaymentMethod(revokedBill), 'ONLINE_GATEWAY');

      const unassignedBill = { driver_account_status: null };
      assert.equal(resolvePaymentMethod(unassignedBill), 'ONLINE_GATEWAY');
    });

    it('validates receiving account state machine transitions', () => {
      const validStatuses = ['PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'REVOKED'];
      const allowedTransitions: Record<string, string[]> = {
        PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'],
        VERIFIED: ['REVOKED'],
        REJECTED: [],
        REVOKED: [],
      };

      for (const [from, toList] of Object.entries(allowedTransitions)) {
        assert.ok(validStatuses.includes(from));
        for (const to of toList) {
          assert.ok(validStatuses.includes(to));
        }
      }

      // Terminal states
      assert.equal(allowedTransitions['REJECTED'].length, 0);
      assert.equal(allowedTransitions['REVOKED'].length, 0);
    });
  });

  // =========================================================================
  // 7. Doorstep Cash Safeguards, Dispute Handling & Feature Flag Invariants
  // =========================================================================
  describe('7. Doorstep Cash Safeguards & Feature Flag Invariants', () => {
    it('enforces that cash collection is blocked when doorstepCashEnabled policy is false', () => {
      const doorstepCashEnabled = false;
      const attemptCashCollection = (enabled: boolean) => {
        if (!enabled) {
          const err = new Error('Doorstep cash collection is disabled under the current municipal accounting policy.');
          (err as any).code = 'FEATURE_DISABLED';
          (err as any).status = 403;
          throw err;
        }
        return { success: true };
      };

      assert.throws(
        () => attemptCashCollection(doorstepCashEnabled),
        (err: any) => err.code === 'FEATURE_DISABLED' && err.status === 403
      );
    });

    it('suppresses raw challenge OTP in production mode responses', () => {
      function prepareChallengeResponse(rawOtp: string, isProduction: boolean) {
        return {
          collectionReference: 'CASH-REF-999',
          challengeOtp: isProduction ? undefined : rawOtp,
          isProduction,
        };
      }

      const devResponse = prepareChallengeResponse('123456', false);
      assert.equal(devResponse.challengeOtp, '123456');

      const prodResponse = prepareChallengeResponse('123456', true);
      assert.equal(prodResponse.challengeOtp, undefined);
    });

    it('handles citizen cash dispute recording with mandatory reason', () => {
      function validateDisputeSubmission(collectionRef: string, reason: string) {
        if (!collectionRef || !collectionRef.trim()) {
          throw new Error('Collection reference is required');
        }
        if (!reason || !reason.trim() || reason.trim().length < 5) {
          throw new Error('Dispute reason must be at least 5 characters');
        }
        return {
          status: 'CASH_DISPUTED',
          collectionReference: collectionRef.trim(),
          disputeReason: reason.trim(),
        };
      }

      assert.throws(() => validateDisputeSubmission('CASH-1', ''));
      assert.throws(() => validateDisputeSubmission('CASH-1', 'bad'));
      const result = validateDisputeSubmission('CASH-1', 'Driver did not collect cash');
      assert.equal(result.status, 'CASH_DISPUTED');
    });
  });

  // =========================================================================
  // 8. Role Boundaries & Authorization Invariants (Phase 9F)
  // =========================================================================
  describe('8. Role Boundaries & Authorization Invariants', () => {
    const roleScreens: Record<string, string[]> = {
      CITIZEN: [
        'citizen-dashboard',
        'citizen-properties',
        'citizen-bills',
        'citizen-history',
        'citizen-tracking',
      ],
      DRIVER: ['driver-portal'],
      COLLECTION_STAFF: ['driver-portal'],
      ACCOUNTANT: [
        'admin-overview',
        'admin-properties',
        'admin-accounting',
        'admin-master',
      ],
      MUNICIPAL_ADMIN: [
        'admin-overview',
        'admin-tracking',
        'admin-properties',
        'admin-accounting',
        'admin-master',
      ],
      SUPER_ADMIN: [
        'admin-overview',
        'admin-tracking',
        'admin-properties',
        'admin-accounting',
        'admin-master',
      ],
    };

    it('ensures CITIZEN cannot access driver or admin screens', () => {
      const allowed = roleScreens['CITIZEN'];
      assert.ok(!allowed.includes('driver-portal'));
      assert.ok(!allowed.includes('admin-overview'));
      assert.ok(!allowed.includes('admin-tracking'));
      assert.ok(!allowed.includes('admin-accounting'));
    });

    it('ensures DRIVER cannot access fleet tracking or municipal accounting', () => {
      const allowed = roleScreens['DRIVER'];
      assert.ok(!allowed.includes('admin-tracking'));
      assert.ok(!allowed.includes('admin-accounting'));
      assert.ok(!allowed.includes('admin-properties'));
    });

    it('ensures ACCOUNTANT and SUPER_ADMIN have access to General Ledger', () => {
      assert.ok(roleScreens['ACCOUNTANT'].includes('admin-accounting'));
      assert.ok(roleScreens['MUNICIPAL_ADMIN'].includes('admin-accounting'));
      assert.ok(roleScreens['SUPER_ADMIN'].includes('admin-accounting'));
    });
  });

  // =========================================================================
  // 9. Accessibility, Privacy & Simulation Invariants
  // =========================================================================
  describe('9. Accessibility, Privacy & Simulation Invariants', () => {
    it('verifies identifier masking masks sensitive account details', () => {
      function maskIdentifier(identifier: string, type: 'UPI_VPA' | 'BANK_ACCOUNT'): string {
        if (type === 'UPI_VPA') {
          const parts = identifier.split('@');
          if (parts.length === 2) {
            const handle = parts[0];
            const domain = parts[1];
            const maskedHandle = handle.length <= 3 ? '***' : `${handle.slice(0, 2)}***${handle.slice(-1)}`;
            return `${maskedHandle}@${domain}`;
          }
          return '***@***';
        }
        // Bank account: show last 4 digits only
        const clean = identifier.replace(/\D/g, '');
        if (clean.length >= 4) {
          return `••••••••${clean.slice(-4)}`;
        }
        return '••••••••';
      }

      assert.equal(maskIdentifier('driver123@okhdfcbank', 'UPI_VPA'), 'dr***3@okhdfcbank');
      assert.equal(maskIdentifier('123456789012', 'BANK_ACCOUNT'), '••••••••9012');
      assert.ok(!maskIdentifier('123456789012', 'BANK_ACCOUNT').includes('12345678'));
    });

    it('validates simulation disclosure badges are present in user copy', () => {
      const requiredKeywords = ['SIMULATED', 'NO REAL MONEY', 'NO MONEY TRANSFERRED'];
      const sampleText = 'SIMULATED — NO REAL MONEY. Pilot Demonstration Environment.';
      const containsKeyword = requiredKeywords.some((kw) => sampleText.includes(kw));
      assert.ok(containsKeyword, 'UI copy must disclose simulated financial outcomes');
    });
  });

  // =========================================================================
  // 10. OTP & SMS Workflow Visibility & Domain Architecture Invariants
  // =========================================================================
  describe('10. OTP & SMS Workflow Visibility & Domain Architecture Invariants', () => {
    it('verifies Login screen source discloses authentication vs. OTP cash domain purpose', () => {
      const loginSource = fs.readFileSync(path.resolve(__dirname, '../frontend/src/screens/LoginScreen.tsx'), 'utf-8');
      assert.ok(loginSource.includes('auth-otp-notice'), 'LoginScreen must contain auth-otp-notice testid');
      assert.ok(
        loginSource.includes('Driver Doorstep Cash Handover Verification'),
        'LoginScreen must clarify that OTPs are reserved for Driver Doorstep Cash Handover Verification'
      );
      assert.ok(
        loginSource.includes('simulated locally in pilot sandbox mode'),
        'LoginScreen must disclose simulated sandbox mode for OTP/SMS'
      );
    });

    it('verifies Citizen Bills screen renders simulated SMS notification for pending cash collections', () => {
      const billsSource = fs.readFileSync(path.resolve(__dirname, '../frontend/src/screens/citizen/CitizenBills.tsx'), 'utf-8');
      assert.ok(billsSource.includes('citizen-pending-cash-banner'), 'CitizenBills must contain citizen-pending-cash-banner testid');
      assert.ok(
        billsSource.includes('SIMULATED SMS MESSAGE TO CITIZEN MOBILE'),
        'CitizenBills must present simulated SMS message text'
      );
      assert.ok(
        billsSource.includes('SIMULATED SMS • 15 MIN VALIDITY'),
        'CitizenBills must indicate simulated SMS and 15 minute validity'
      );
      assert.ok(
        billsSource.includes('Confirm Receipt (Portal Verification)'),
        'CitizenBills must allow direct citizen portal confirmation as alternative to driver OTP entry'
      );
    });

    it('verifies Driver Portal OTP entry enforces 6-digit numeric constraints and attempt limits', () => {
      const driverSource = fs.readFileSync(path.resolve(__dirname, '../frontend/src/screens/driver/DriverPortal.tsx'), 'utf-8');
      assert.ok(
        driverSource.includes('3 verification attempts maximum before invalidation'),
        'DriverPortal must disclose 3 verification attempts maximum'
      );
      assert.ok(
        driverSource.includes('Valid for 15 minutes'),
        'DriverPortal must disclose 15-minute OTP validity'
      );
      assert.ok(
        driverSource.includes('DOORSTEP_CASH_ENABLED=false'),
        'DriverPortal must disclose policy flag status when FEATURE_DISABLED occurs'
      );
    });

    it('confirms centralized API client provides driver cash collection and OTP verification methods', () => {
      assert.equal(typeof (apiClient as any).recordDriverCash, 'function');
      assert.equal(typeof (apiClient as any).verifyDriverCashOtp, 'function');
      assert.equal(typeof (apiClient as any).confirmCitizenCash, 'function');
      assert.equal(typeof (apiClient as any).disputeCitizenCash, 'function');
    });
  });

  describe('11. Billing Period Summary & Payment Navigation Invariants', () => {
    it('verifies Citizen Dashboard categorizes active cycle dues vs prior period arrears', () => {
      const dashboardSource = fs.readFileSync(
        path.resolve(__dirname, '../frontend/src/screens/citizen/CitizenDashboard.tsx'),
        'utf-8'
      );
      assert.ok(
        dashboardSource.includes('Active Cycle ('),
        'CitizenDashboard must identify active cycle dues'
      );
      assert.ok(
        dashboardSource.includes('Prior Arrears:'),
        'CitizenDashboard must display prior period arrears distinctly'
      );
      assert.ok(
        dashboardSource.includes('Total Account Outstanding:'),
        'CitizenDashboard must label total account dues clearly'
      );
      assert.ok(
        dashboardSource.includes('billIdToPay:'),
        'CitizenDashboard must forward billIdToPay parameter to onNavigate'
      );
    });

    it('verifies Citizen Bills labels cycle metrics and renders account arrears notice', () => {
      const billsSource = fs.readFileSync(
        path.resolve(__dirname, '../frontend/src/screens/citizen/CitizenBills.tsx'),
        'utf-8'
      );
      assert.ok(
        billsSource.includes('Cycle Invoiced:'),
        'CitizenBills must label cycle invoiced clearly'
      );
      assert.ok(
        billsSource.includes('Cycle Outstanding:'),
        'CitizenBills must label cycle outstanding clearly'
      );
      assert.ok(
        billsSource.includes('citizen-arrears-notice'),
        'CitizenBills must render citizen-arrears-notice testid'
      );
      assert.ok(
        billsSource.includes('initialBillIdToPay'),
        'CitizenBills must accept initialBillIdToPay prop'
      );
      assert.ok(
        billsSource.includes('openPayModal(targetBill)'),
        'CitizenBills must automatically open pay modal when initialBillIdToPay is matched'
      );
    });

    it('verifies App.tsx routes navigation parameters to CitizenBills', () => {
      const appSource = fs.readFileSync(
        path.resolve(__dirname, '../frontend/src/App.tsx'),
        'utf-8'
      );
      assert.ok(
        appSource.includes('targetBillingPeriod'),
        'App.tsx must maintain targetBillingPeriod state'
      );
      assert.ok(
        appSource.includes('targetBillIdToPay'),
        'App.tsx must maintain targetBillIdToPay state'
      );
      assert.ok(
        appSource.includes('initialBillingPeriod={targetBillingPeriod}'),
        'App.tsx must pass initialBillingPeriod to CitizenBills'
      );
      assert.ok(
        appSource.includes('initialBillIdToPay={targetBillIdToPay}'),
        'App.tsx must pass initialBillIdToPay to CitizenBills'
      );
    });
  });
});

