import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import path from 'path';
import { app } from '../src/app';
import { runtimePool, resetPools, withComplianceTransaction } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';
import { createValidJpeg } from './helpers/image-fixtures';
import { ComplianceEvidenceService } from '../src/services/compliance-evidence.service';
import { LocalFilesystemStorageAdapter } from '../src/services/evidence-storage.adapter';

describe('Gate 3D.4: Driver Portal — Household Waste Collection and Compliance Interface Tests', () => {
  const testStorageDir = path.resolve(process.cwd(), '.tmp_test_driver_portal_storage_5446');

  let tenantAId: string; // Verdant Hills
  let tenantBId: string; // Oceanfront Nagar Panchayat

  let driverAToken: string;
  let driverAUserId: string;

  let driverBToken: string;
  let driverBUserId: string;

  let citizenAToken: string;
  let citizenAUserId: string;

  let adminToken: string;
  let adminUserId: string;

  let propertyAId: string;
  let localityAId: string;
  let household1Id: string;
  let household2Id: string;
  let inactiveHouseholdId: string;
  let stopLogDriverAId: string;

  before(async () => {
    process.env.DB_COMPLIANCE_NAME = 'waste_operational_utf8';
    process.env.COMPLIANCE_EVIDENCE_DIR = testStorageDir;

    // Start isolated PostgreSQL test cluster on port 5446
    await startPostgresTestServer(5446);
    await resetPools();

    ComplianceEvidenceService.setStorageAdapter(new LocalFilesystemStorageAdapter(testStorageDir));

    const client = await runtimePool.connect();
    try {
      // 1. Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      tenantAId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      tenantBId = t2Rows[0].id;

      // 2. Resolve Driver A (Ramesh Kumar - COLLECTION_STAFF)
      const { rows: drvRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      driverAUserId = drvRows[0].id;
      driverAToken = AuthService.generateToken({ userId: driverAUserId, mobileNumber: drvRows[0].mobile_number });

      // 3. Resolve Citizen A
      const { rows: citRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      citizenAUserId = citRows[0].id;
      citizenAToken = AuthService.generateToken({ userId: citizenAUserId, mobileNumber: citRows[0].mobile_number });

      // 4. Resolve Admin
      const { rows: admRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      adminUserId = admRows[0].id;
      adminToken = AuthService.generateToken({ userId: adminUserId, mobileNumber: admRows[0].mobile_number });

      // 5. Create Driver B in Tenant B
      const { rows: roles } = await client.query("SELECT id, role_name FROM user_roles");
      const roleMap = new Map(roles.map((r: any) => [r.role_name, r.id]));

      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantBId]);
      const { rows: drvBRows } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name)
        VALUES ('+919876543288', 'hash', 'Driver B Tenant')
        RETURNING id, mobile_number;
      `);
      driverBUserId = drvBRows[0].id;
      driverBToken = AuthService.generateToken({ userId: driverBUserId, mobileNumber: drvBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [driverBUserId, tenantBId, roleMap.get('COLLECTION_STAFF')]);

      // 6. Resolve Property A in Tenant A
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);
      await client.query("SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', false)");
      await client.query("SELECT set_config('app.current_user_id', $1, false)", [adminUserId]);

      const { rows: propRows } = await client.query("SELECT id, locality_id FROM properties WHERE tenant_id = $1 LIMIT 1", [tenantAId]);
      propertyAId = propRows[0].id;
      localityAId = propRows[0].locality_id;

      // 7. Seed Verified Households in waste_operational_utf8
      await withComplianceTransaction(tenantAId, async (c) => {
        await c.query("SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', true)");

        // Active Household 1
        const { rows: h1 } = await c.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
          VALUES ($1, $2, '101', 'HH-VHMC-101', 'RESIDENTIAL_SINGLE', true)
          RETURNING id;
        `, [tenantAId, propertyAId]);
        household1Id = h1[0].id;

        // Active Household 2
        const { rows: h2 } = await c.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
          VALUES ($1, $2, '102', 'HH-VHMC-102', 'RESIDENTIAL_SINGLE', true)
          RETURNING id;
        `, [tenantAId, propertyAId]);
        household2Id = h2[0].id;

        // Inactive Household
        const { rows: h3 } = await c.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
          VALUES ($1, $2, '103-INACTIVE', 'HH-VHMC-INACTIVE', 'COMMERCIAL_SHOP', false)
          RETURNING id;
        `, [tenantAId, propertyAId]);
        inactiveHouseholdId = h3[0].id;
      });

      // 8. Create Collection Stop Log for Driver A in Tenant A
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);
      await client.query("SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', false)");
      await client.query("SELECT set_config('app.current_user_id', $1, false)", [adminUserId]);

      const { rows: vehRows } = await client.query("SELECT id FROM vehicles WHERE tenant_id = $1 LIMIT 1", [tenantAId]);
      const vehicleId = vehRows[0].id;

      const { rows: stpRows } = await client.query(`
        INSERT INTO collection_stop_logs (
          tenant_id, driver_user_id, vehicle_id, property_id, locality_id, collection_outcome,
          waste_category, recorded_at
        ) VALUES (
          $1, $2, $3, $4, $5, 'COLLECTED', 'ORGANIC_WET', NOW()
        ) RETURNING id;
      `, [tenantAId, driverAUserId, vehicleId, propertyAId, localityAId]);
      stopLogDriverAId = stpRows[0].id;

    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer(5446);
  });

  describe('1. Role Authorization and Stop Access Controls', () => {
    it('1.1 Allows authenticated driver (COLLECTION_STAFF) to fetch assigned stops', async () => {
      const res = await request(app)
        .get('/api/v1/driver/stops')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
    });

    it('1.2 Forbids CITIZEN role from accessing driver property household endpoint', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/driver/properties/${propertyAId}/households`)
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_DRIVER_ACTION');
    });

    it('1.3 Rejects unauthenticated requests with 401 Unauthorized', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/driver/properties/${propertyAId}/households`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 401);
    });

    it('1.4 Driver in Tenant B cannot view households of Tenant A property', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/driver/properties/${propertyAId}/households`)
        .set('Authorization', `Bearer ${driverBToken}`)
        .set('X-Tenant-ID', tenantBId);

      assert.equal(res.status, 200);
      // Forced RLS ensures Tenant B query returns 0 rows for Tenant A property
      assert.deepEqual(res.body.data, []);
    });
  });

  describe('2. Driver Property Households & Privacy Safeguards', () => {
    it('2.1 Driver fetches households for assigned property: returns active households only', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/driver/properties/${propertyAId}/households`)
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
      assert.equal(res.body.data.length, 2);

      const identifiers = res.body.data.map((h: any) => h.householdIdentifier);
      assert.ok(identifiers.includes('HH-VHMC-101'));
      assert.ok(identifiers.includes('HH-VHMC-102'));
      assert.ok(!identifiers.includes('HH-VHMC-INACTIVE'), 'Inactive household must be excluded');
    });

    it('2.2 Verifies driver endpoint exposes NO citizen PII (phone, email, billing, account balance)', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/driver/properties/${propertyAId}/households`)
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 200);
      for (const hh of res.body.data) {
        assert.equal(hh.phoneNumber, undefined);
        assert.equal(hh.citizenUserId, undefined);
        assert.equal(hh.email, undefined);
        assert.equal(hh.billingAccount, undefined);
        assert.equal(hh.balanceMinorUnits, undefined);
        assert.equal(hh.citizenName, undefined);
      }
    });
  });

  describe('3. Option A ("Collect and Report") Compliance Workflow', () => {
    it('3.1 Rejects Option A mixed waste report if driver observations notes are missing or empty', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({
          householdId: household1Id,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: '', // empty
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'MISSING_DRIVER_NOTES');
    });

    it('3.2 Records Option A mixed waste collection: lifts waste (wasteCollected=true) and creates provisional report', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({
          householdId: household1Id,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Observed mixed organic and plastic bags in dry waste bin. Emptied into compactor per Option A standard.',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      const data = res.body.data;

      // Option A invariant: Waste is collected into truck
      assert.equal(data.inspection.inspectionOutcome, 'MIXED_WASTE');
      assert.equal(data.inspection.wasteCollected, true);
      assert.ok(data.inspection.id);

      // Violation report is provisional and pending review
      assert.ok(data.violationReport);
      assert.equal(data.violationReport.workflowStatus, 'PENDING_REVIEW');
      assert.equal(data.violationReport.violationCategory, 'MIXED_DRY_WET');
      assert.equal(data.violationReport.reportedByDriverId, driverAUserId);

      // Invariant: Drivers do not determine fines or handle cash for penalties
      assert.equal((data.violationReport as any).penaltyAmountMinorUnits, undefined);
      assert.equal((data.violationReport as any).fineAssessed, undefined);
    });
  });

  describe('4. Acute Safety Hazard Refusal Workflow', () => {
    it('4.1 Rejects UNSAFE_HAZARDOUS inspection if safetyHazardCategory is missing or NONE', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({
          householdId: household2Id,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'UNSAFE_HAZARDOUS',
          safetyHazardCategory: 'NONE', // Invalid for unsafe hazard
          driverNotes: 'Syringes sticking out of open bucket.',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_SAFETY_HAZARD_CATEGORY');
    });

    it('4.2 Strictly refuses collection for acute safety hazard: leaves waste on site (wasteCollected=false)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({
          householdId: household2Id,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'UNSAFE_HAZARDOUS',
          safetyHazardCategory: 'BIO_MEDICAL',
          violationCategory: 'HAZARDOUS_DISPOSAL',
          driverNotes: 'Uncapped clinical syringes and infected dressings in household bin. Immediate biological hazard.',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      const data = res.body.data;

      // Refusal invariant: Waste is NOT collected
      assert.equal(data.inspection.inspectionOutcome, 'UNSAFE_HAZARDOUS');
      assert.equal(data.inspection.safetyHazardCategory, 'BIO_MEDICAL');
      assert.equal(data.inspection.wasteCollected, false);

      // Report created with CRITICAL/HIGH severity
      assert.ok(data.violationReport);
      assert.equal(data.violationReport.workflowStatus, 'PENDING_REVIEW');
    });
  });

  describe('5. Inaccessible Premises Workflow', () => {
    it('5.1 Records inaccessible stop without creating a violation report (wasteCollected=false)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({
          householdId: household2Id,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'INACCESSIBLE',
          driverNotes: 'Compound gate locked with padlock. Security guard not available.',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.data.inspection.inspectionOutcome, 'INACCESSIBLE');
      assert.equal(res.body.data.inspection.wasteCollected, false);
      assert.equal(res.body.data.violationReport, null, 'Inaccessible outcome does not generate violation report');
    });
  });

  describe('6. Photo Evidence Upload & File Validation Guards', () => {
    let reportId: string;

    before(async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({
          householdId: household1Id,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Unsegregated food waste inside dry paper bin.',
        });
      reportId = res.body.data.violationReport.id;
    });

    it('6.1 Accepts valid JPEG evidence upload under 5MB', async () => {
      const validJpeg = createValidJpeg(800, 600);
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .field('violationReportId', reportId)
        .attach('file', validJpeg, 'inspection_evidence.jpg');

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(res.body.data.id);
      assert.equal(res.body.data.mimeType, 'image/jpeg');
    });

    it('6.2 Rejects disallowed MIME types (e.g. text/plain or executable scripts)', async () => {
      const textBuffer = Buffer.from('This is not an image');
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .field('violationReportId', reportId)
        .attach('file', textBuffer, 'evidence.txt');

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'UNSUPPORTED_IMAGE_FORMAT');
    });

    it('6.3 Rejects files exceeding the 5MB maximum size limit', async () => {
      const oversizedBuffer = Buffer.alloc(6 * 1024 * 1024, 0xff);
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .field('violationReportId', reportId)
        .attach('file', oversizedBuffer, 'oversized.jpg');

      assert.equal(res.status, 413);
      assert.equal(res.body.error.code, 'FILE_TOO_LARGE');
    });
  });

  describe('7. Driver Inspection History & Immutability', () => {
    it('7.1 Driver retrieves inspection history with local Asia/Kolkata timestamps and workflow status', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/driver/inspections?limit=10')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 3);

      const first = res.body.data[0];
      assert.ok(first.id);
      assert.ok(first.inspectionTimestamp);
      assert.ok(first.inspectionTimestampLocal, 'Must include formatted Asia/Kolkata local timestamp');
      assert.ok(first.inspectionOutcome);
      assert.equal(typeof first.wasteCollected, 'boolean');
    });

    it('7.2 Confirms driver cannot modify or delete submitted inspection logs (HTTP 404/405 - no edit route)', async () => {
      const historyRes = await request(app)
        .get('/api/v1/compliance/driver/inspections?limit=1')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      const inspectionId = historyRes.body.data[0].id;

      // Try PUT
      const putRes = await request(app)
        .put(`/api/v1/compliance/driver/inspections/${inspectionId}`)
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId)
        .send({ outcome: 'COMPLIANT' });

      assert.ok(putRes.status === 404 || putRes.status === 405, 'Modification endpoint must not exist');

      // Try DELETE
      const delRes = await request(app)
        .delete(`/api/v1/compliance/driver/inspections/${inspectionId}`)
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.ok(delRes.status === 404 || delRes.status === 405, 'Deletion endpoint must not exist');
    });
  });

  describe('8. Bilingual Reference Data & UI Integration', () => {
    it('8.1 Retrieves provisional violation categories with bilingual Kannada and English labels', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/categories')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-ID', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 4);

      for (const cat of res.body.data) {
        assert.ok(cat.categoryCode, 'Category code must exist');
        assert.ok(cat.displayNameEn, 'English display name required');
        assert.ok(cat.displayNameKn, 'Kannada display name required');
        assert.ok(cat.descriptionEn, 'English description required');
        assert.ok(cat.descriptionKn, 'Kannada description required');
      }

      const mixed = res.body.data.find((c: any) => c.categoryCode === 'MIXED_DRY_WET');
      assert.ok(mixed);
      assert.equal(mixed.displayNameEn, 'Mixed Dry & Wet Waste');
      assert.ok(mixed.displayNameKn.includes('ಮಿಶ್ರ'), 'Kannada display name must contain Kannada script');
    });
  });
});
