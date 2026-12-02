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

describe('Gate 3D.3: Household Waste Compliance Backend Workflow Tests', () => {
  const testStorageDir = path.resolve(process.cwd(), '.tmp_test_workflow_storage_5445');

  let tenantAId: string; // Verdant Hills
  let tenantBId: string; // Oceanfront Nagar Panchayat

  let driverAToken: string;
  let driverAUserId: string;

  let driverBToken: string;
  let driverBUserId: string;

  let supervisorToken: string;
  let supervisorUserId: string;

  let adminToken: string;
  let adminUserId: string;

  let citizenAToken: string;
  let citizenAUserId: string;

  let citizenBToken: string;
  let citizenBUserId: string;

  let propertyAId: string;
  let propertyDifferentId: string;
  let stopLogDriverAId: string;
  let stopLogDifferentPropId: string;
  let householdAId: string;
  let householdInactiveId: string;
  let householdBId: string;

  before(async () => {
    // 1. Point compliance pool and storage to disposable test database & directory
    process.env.DB_COMPLIANCE_NAME = 'waste_operational_utf8';
    process.env.COMPLIANCE_EVIDENCE_DIR = testStorageDir;

    // Start isolated PostgreSQL test cluster on port 5445
    await startPostgresTestServer(5445);
    await resetPools();

    // Initialize custom storage adapter with test directory
    ComplianceEvidenceService.setStorageAdapter(new LocalFilesystemStorageAdapter(testStorageDir));

    const client = await runtimePool.connect();
    try {
      // Resolve Tenants
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      tenantAId = t1Rows[0].id;

      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      tenantBId = t2Rows[0].id;

      // Resolve Users
      const { rows: drvRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543212'");
      driverAUserId = drvRows[0].id;
      driverAToken = AuthService.generateToken({ userId: driverAUserId, mobileNumber: drvRows[0].mobile_number });

      const { rows: supRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543211'");
      supervisorUserId = supRows[0].id;
      supervisorToken = AuthService.generateToken({ userId: supervisorUserId, mobileNumber: supRows[0].mobile_number });

      const { rows: admRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543210'");
      adminUserId = admRows[0].id;
      adminToken = AuthService.generateToken({ userId: adminUserId, mobileNumber: admRows[0].mobile_number });

      const { rows: citRows } = await client.query("SELECT id, mobile_number FROM users WHERE mobile_number = '+919876543213'");
      citizenAUserId = citRows[0].id;
      citizenAToken = AuthService.generateToken({ userId: citizenAUserId, mobileNumber: citRows[0].mobile_number });

      const { rows: roles } = await client.query("SELECT id, role_name FROM user_roles");
      const roleMap = new Map(roles.map((r: any) => [r.role_name, r.id]));

      // Create Driver B in Tenant B
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantBId]);
      const { rows: drvBRows } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name)
        VALUES ('+919876543291', 'hash', 'Driver Tenant B')
        RETURNING id, mobile_number;
      `);
      driverBUserId = drvBRows[0].id;
      driverBToken = AuthService.generateToken({ userId: driverBUserId, mobileNumber: drvBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [driverBUserId, tenantBId, roleMap.get('COLLECTION_STAFF')]);

      // Create Citizen B in Tenant A (different household)
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);
      const { rows: citBRows } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name)
        VALUES ('+919876543292', 'hash', 'Citizen Unrelated')
        RETURNING id, mobile_number;
      `);
      citizenBUserId = citBRows[0].id;
      citizenBToken = AuthService.generateToken({ userId: citizenBUserId, mobileNumber: citBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [citizenBUserId, tenantAId, roleMap.get('CITIZEN')]);

      // Resolve Properties in Tenant A
      const { rows: propRows } = await client.query("SELECT id, locality_id FROM properties WHERE tenant_id = $1 LIMIT 2", [tenantAId]);
      propertyAId = propRows[0].id;
      if (propRows.length > 1) {
        propertyDifferentId = propRows[1].id;
      } else {
        const { rows: newProp } = await client.query(`
          INSERT INTO properties (tenant_id, locality_id, property_identifier, property_type, address_line, is_active, is_demo)
          VALUES ($1, $2, 'PROP-TEST-SEC-002', 'RESIDENTIAL', 'Flat 505, Pine Grove', true, true)
          RETURNING id;
        `, [tenantAId, propRows[0].locality_id]);
        propertyDifferentId = newProp[0].id;
      }

      // Seed Stop Logs in Tenant A for testing assignment validation
      await client.query("SELECT set_config('app.current_user_role', 'MUNICIPAL_ADMIN', false)");
      await client.query("SELECT set_config('app.current_user_id', $1, false)", [adminUserId]);

      const { rows: sl1 } = await client.query(`
        INSERT INTO collection_stop_logs (tenant_id, property_id, locality_id, driver_user_id, service_date, collection_outcome, waste_category)
        VALUES ($1, $2, $3, $4, CURRENT_DATE, 'COLLECTED', 'ORGANIC_WET')
        RETURNING id;
      `, [tenantAId, propertyAId, propRows[0].locality_id, driverAUserId]);
      stopLogDriverAId = sl1[0].id;

      const { rows: sl2 } = await client.query(`
        INSERT INTO collection_stop_logs (tenant_id, property_id, locality_id, driver_user_id, service_date, collection_outcome, waste_category)
        VALUES ($1, $2, $3, $4, CURRENT_DATE, 'COLLECTED', 'ORGANIC_WET')
        RETURNING id;
      `, [tenantAId, propertyDifferentId, propRows[0].locality_id, driverAUserId]);
      stopLogDifferentPropId = sl2[0].id;

      // Seed Households in Tenant A
      await withComplianceTransaction(
        tenantAId,
        async (compClient) => {
          // Active Household A (Occupied by Citizen A)
          const { rows: hARows } = await compClient.query(`
            INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
            VALUES ($1, $2, 'A-101', 'HH-VERDANT-A101', 'RESIDENTIAL_SINGLE', true)
            RETURNING id;
          `, [tenantAId, propertyAId]);
          householdAId = hARows[0].id;

          // Map Citizen A to Household A
          await compClient.query(`
            INSERT INTO household_occupants (tenant_id, household_id, citizen_user_id, occupancy_role, is_billing_contact)
            VALUES ($1, $2, $3, 'PRIMARY_RESIDENT', true);
          `, [tenantAId, householdAId, citizenAUserId]);

          // Inactive Household in Tenant A
          const { rows: hInactRows } = await compClient.query(`
            INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
            VALUES ($1, $2, 'INACT-001', 'HH-VERDANT-INACTIVE', 'RESIDENTIAL_SINGLE', false)
            RETURNING id;
          `, [tenantAId, propertyAId]);
          householdInactiveId = hInactRows[0].id;

          // Household B in Tenant A (Occupied by Citizen B)
          const { rows: hBRows } = await compClient.query(`
            INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
            VALUES ($1, $2, 'B-202', 'HH-VERDANT-B202', 'RESIDENTIAL_SINGLE', true)
            RETURNING id;
          `, [tenantAId, propertyAId]);
          householdBId = hBRows[0].id;

          await compClient.query(`
            INSERT INTO household_occupants (tenant_id, household_id, citizen_user_id, occupancy_role, is_billing_contact)
            VALUES ($1, $2, $3, 'PRIMARY_RESIDENT', true);
          `, [tenantAId, householdBId, citizenBUserId]);
        },
        { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' }
      );
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer(5445);
  });

  describe('1. Controlled Provisional Violation Categories', () => {
    it('returns controlled provisional categories with explicit municipal approval dependency', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/categories')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 6);

      const mixed = res.body.data.find((c: any) => c.categoryCode === 'MIXED_DRY_WET');
      assert.ok(mixed);
      assert.equal(mixed.ordinanceStatus, 'PROVISIONAL_PENDING_MUNICIPAL_CONFIRMATION');
      assert.equal(mixed.statutoryPenaltyApproved, false);
      assert.ok(mixed.displayNameKn); // Kannada text present
    });
  });

  describe('2. Inspection Workflow & Option A (Collect and Report)', () => {
    it('records a COMPLIANT inspection where waste is collected and no violation report is created', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.inspection.inspectionOutcome, 'COMPLIANT');
      assert.equal(res.body.data.inspection.wasteCollected, true);
      assert.equal(res.body.data.violationReport, null);
      assert.ok(res.body.data.inspection.inspectionTimestampLocal.includes('+05:30')); // Asia/Kolkata timezone
    });

    it('implements Option A: MIXED_WASTE collects ordinary waste and generates pending violation report', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'ಒಣ ಮತ್ತು ಹಸಿ ತ್ಯಾಜ್ಯವನ್ನು ಪ್ರತ್ಯೇಕಿಸದೆ ಒಂದೇ ಕಸದ ತೊಟ್ಟಿಯಲ್ಲಿ ಇರಿಸಲಾಗಿತ್ತು.', // Kannada Unicode
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.inspection.inspectionOutcome, 'MIXED_WASTE');
      assert.equal(res.body.data.inspection.wasteCollected, true); // Ordinary waste STILL collected under Option A
      assert.ok(res.body.data.violationReport);
      assert.equal(res.body.data.violationReport.workflowStatus, 'PENDING_REVIEW');
      assert.equal(res.body.data.violationReport.violationCategory, 'MIXED_DRY_WET');
      assert.ok(res.body.data.violationReport.driverNotes.includes('ಒಣ ಮತ್ತು ಹಸಿ ತ್ಯಾಜ್ಯವನ್ನು'));
    });

    it('rejects MIXED_WASTE if driver notes are omitted', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: '   ',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'MISSING_DRIVER_NOTES');
    });
  });

  describe('3. Safety Exceptions (Refuse Unsafe Waste)', () => {
    it('refuses collection for UNSAFE_HAZARDOUS and records critical safety incident', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'UNSAFE_HAZARDOUS',
          safetyHazardCategory: 'BIO_MEDICAL',
          driverNotes: 'Discarded clinical syringes and medical dressings observed. Refused for safety.',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.inspection.inspectionOutcome, 'UNSAFE_HAZARDOUS');
      assert.equal(res.body.data.inspection.wasteCollected, false); // Driver does NOT collect unsafe waste
      assert.equal(res.body.data.inspection.safetyHazardCategory, 'BIO_MEDICAL');
      assert.ok(res.body.data.violationReport);
      assert.equal(res.body.data.violationReport.severityLevel, 'CRITICAL');
      assert.equal(res.body.data.violationReport.workflowStatus, 'PENDING_REVIEW');
    });

    it('rejects UNSAFE_HAZARDOUS if safety hazard category is NONE or missing', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'UNSAFE_HAZARDOUS',
          safetyHazardCategory: 'NONE',
          driverNotes: 'Dangerous sharp items.',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_SAFETY_HAZARD_CATEGORY');
    });
  });

  describe('4. Inaccessible Stops & Validation Guards', () => {
    it('records INACCESSIBLE stop without collecting waste or creating punitive violation report', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'INACCESSIBLE',
          driverNotes: 'Main gate padlocked. No resident response.',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.data.inspection.inspectionOutcome, 'INACCESSIBLE');
      assert.equal(res.body.data.inspection.wasteCollected, false);
      assert.equal(res.body.data.violationReport, null);
    });

    it('rejects inspection for inactive household with HTTP 400 HOUSEHOLD_INACTIVE', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdInactiveId,
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'HOUSEHOLD_INACTIVE');
    });

    it('rejects inspection for non-existent household with HTTP 404 HOUSEHOLD_NOT_FOUND', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: '00000000-0000-0000-0000-000000000099',
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'HOUSEHOLD_NOT_FOUND');
    });
  });

  describe('5. Duplicate & Repeated Violation Detection', () => {
    it('flags subsequent violation for the same household as repeated violation and escalates severity', async () => {
      // Household A already had MIXED_WASTE and UNSAFE_HAZARDOUS earlier in this test run
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'SANITARY_WASTE_UNWRAPPED',
          driverNotes: 'Repeat violation: Unwrapped diapers in general waste.',
        });

      assert.equal(res.status, 201);
      assert.ok(res.body.data.violationReport);
      assert.equal(res.body.data.violationReport.isRepeatViolation, true);
      assert.ok(res.body.data.violationReport.priorViolationsLast30Days >= 2);
      assert.equal(res.body.data.violationReport.severityLevel, 'HIGH');
    });
  });

  describe('6. Evidence Integration & Sanitized Access', () => {
    let violationReportId: string;
    let evidenceId: string;

    it('driver successfully attaches photo evidence to violation report via existing evidence service', async () => {
      // 1. Create a violation report
      const inspRes = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdBId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Plastic and food waste mixed together.',
        });

      violationReportId = inspRes.body.data.violationReport.id;

      // 2. Upload evidence via existing multipart endpoint
      const validJpeg = createValidJpeg({ seed: 888 });
      const boundary = '----WebKitFormBoundaryProof';
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="violationReportId"\r\n\r\n${violationReportId}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="latitude"\r\n\r\n12.9716\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="longitude"\r\n\r\n77.5946\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="proof.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
        ),
        validJpeg,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const uploadRes = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
        .send(body);

      assert.equal(uploadRes.status, 201);
      assert.ok(uploadRes.body.data.id);
      evidenceId = uploadRes.body.data.id;
    });

    it('citizen views violation report with sanitized evidence metadata (no driver GPS or storage path)', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/citizen/violations/${violationReportId}`)
        .set('Authorization', `Bearer ${citizenBToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.data.violation.id, violationReportId);
      assert.ok(Array.isArray(res.body.data.evidence));
      assert.equal(res.body.data.evidence.length, 1);
      assert.equal(res.body.data.evidence[0].id, evidenceId);
      assert.equal(res.body.data.evidence[0].mimeType, 'image/jpeg');

      // Crucial privacy check: Latitude, Longitude, and storage paths MUST NOT be in citizen response
      assert.equal((res.body.data.evidence[0] as any).latitude, undefined);
      assert.equal((res.body.data.evidence[0] as any).longitude, undefined);
      assert.equal((res.body.data.evidence[0] as any).fileStorageUri, undefined);
    });
  });

  describe('7. Citizen Visibility & Household Ownership Boundaries', () => {
    it('citizen lists verified households they belong to', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/citizen/households')
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      assert.equal(res.body.data.length, 1);
      assert.equal(res.body.data[0].id, householdAId);
      assert.equal(res.body.data[0].householdIdentifier, 'HH-VERDANT-A101');
    });

    it('citizen lists only inspections for their own household', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/citizen/inspections')
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 1);
      // All returned inspections belong to household A
      for (const item of res.body.data) {
        assert.equal(item.householdId, householdAId);
      }
    });

    it('citizen attempting to access violation of an unrelated household receives HTTP 404', async () => {
      // Citizen B attempts to query a violation belonging to Household A
      // First, get a violation ID from Household A in compliance database
      const householdAViolationId = await withComplianceTransaction(
        tenantAId,
        async (client) => {
          const { rows } = await client.query(
            "SELECT id FROM violation_reports WHERE household_id = $1 LIMIT 1",
            [householdAId]
          );
          assert.ok(rows.length > 0);
          return rows[0].id;
        },
        { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' }
      );

      const res = await request(app)
        .get(`/api/v1/compliance/citizen/violations/${householdAViolationId}`)
        .set('Authorization', `Bearer ${citizenBToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'VIOLATION_NOT_FOUND');
    });
  });

  describe('8. Supervisor Review Workflow', () => {
    let pendingViolationId: string;

    before(async () => {
      pendingViolationId = await withComplianceTransaction(
        tenantAId,
        async (client) => {
          const { rows } = await client.query(
            "SELECT id FROM violation_reports WHERE tenant_id = $1 AND workflow_status = 'PENDING_REVIEW' LIMIT 1",
            [tenantAId]
          );
          assert.ok(rows.length > 0);
          return rows[0].id;
        },
        { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' }
      );
    });

    it('supervisor lists pending violation reports in tenant scope with repeat offender indicators', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/supervisor/violations?workflowStatus=PENDING_REVIEW')
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body.data));
      assert.ok(res.body.data.length >= 1);
      const found = res.body.data.find((v: any) => v.id === pendingViolationId);
      assert.ok(found);
      assert.equal(found.workflowStatus, 'PENDING_REVIEW');
    });

    it('supervisor reviews violation report, issues formal warning, and updates workflow status', async () => {
      const res = await request(app)
        .post(`/api/v1/compliance/supervisor/violations/${pendingViolationId}/review`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          supervisorDecision: 'ISSUE_WARNING',
          supervisorNotes: 'ಮೊದಲ ಹಂತದ ಎಚ್ಚರಿಕೆ ನೋಟಿಸ್ ಜಾರಿ ಮಾಡಲಾಗಿದೆ. ತ್ಯಾಜ್ಯ ಪ್ರತ್ಯೇಕಿಸಿ ನೀಡಲು ತಿಳಿಸಲಾಗಿದೆ.', // Kannada
        });

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.workflowStatus, 'WARNING_ISSUED');
      assert.equal(res.body.data.supervisorDecision, 'ISSUE_WARNING');
      assert.ok(res.body.data.supervisorNotes.includes('ಮೊದಲ ಹಂತದ ಎಚ್ಚರಿಕೆ'));
      assert.equal(res.body.data.supervisorReviewerId, supervisorUserId);
      assert.ok(res.body.data.reviewedAt);
    });

    it('rejects supervisor review with invalid decision', async () => {
      const res = await request(app)
        .post(`/api/v1/compliance/supervisor/violations/${pendingViolationId}/review`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          supervisorDecision: 'INVALID_DECISION',
          supervisorNotes: 'Test notes',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'INVALID_SUPERVISOR_DECISION');
    });

    it('rejects citizen attempting to review violation with HTTP 403', async () => {
      const res = await request(app)
        .post(`/api/v1/compliance/supervisor/violations/${pendingViolationId}/review`)
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          supervisorDecision: 'DISMISS',
          supervisorNotes: 'Self dismiss',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_REVIEW_ACTION');
    });
  });

  describe('9. Municipal Admin Overview & Statistics', () => {
    it('returns tenant-wide aggregated compliance statistics and KPIs', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/admin/overview')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'SUCCESS');
      const stats = res.body.data;

      assert.equal(stats.tenantId, tenantAId);
      assert.ok(stats.totalInspections >= 3);
      assert.ok(typeof stats.complianceRatePercent === 'number');
      assert.ok(stats.mixedWasteCount >= 1);
      assert.ok(stats.unsafeHazardousCount >= 1);
      assert.ok(stats.repeatOffenderHouseholdsCount >= 1);
      assert.ok(stats.categoryBreakdown);
      assert.ok(stats.workflowStatusBreakdown);
    });
  });

  describe('10. Cross-Tenant Isolation Enforcement', () => {
    it('driver from Tenant B cannot record inspection for household in Tenant A (HTTP 404)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverBToken}`)
        .set('X-Tenant-Id', tenantBId) // Tenant B context
        .send({
          householdId: householdAId, // Belongs to Tenant A
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'HOUSEHOLD_NOT_FOUND');
    });

    it('supervisor from Tenant B cannot view or review violations of Tenant A (HTTP 404)', async () => {
      // Find a Tenant A violation
      const tenantAViolationId = await withComplianceTransaction(
        tenantAId,
        async (client) => {
          const { rows } = await client.query(
            "SELECT id FROM violation_reports WHERE tenant_id = $1 LIMIT 1",
            [tenantAId]
          );
          assert.ok(rows.length > 0);
          return rows[0].id;
        },
        { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' }
      );

      // Create Supervisor in Tenant B
      const client = await runtimePool.connect();
      let supBToken: string;
      try {
        const { rows: roles } = await client.query("SELECT id FROM user_roles WHERE role_name = 'FIELD_SUPERVISOR'");
        const { rows: uRows } = await client.query(`
          INSERT INTO users (mobile_number, password_hash, full_name)
          VALUES ('+919876543293', 'hash', 'Supervisor Tenant B')
          RETURNING id, mobile_number;
        `);
        supBToken = AuthService.generateToken({ userId: uRows[0].id, mobileNumber: uRows[0].mobile_number });
        await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantBId]);
        await client.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
          VALUES ($1, $2, $3, true);
        `, [uRows[0].id, tenantBId, roles[0].id]);
      } finally {
        client.release();
      }

      const res = await request(app)
        .post(`/api/v1/compliance/supervisor/violations/${tenantAViolationId}/review`)
        .set('Authorization', `Bearer ${supBToken}`)
        .set('X-Tenant-Id', tenantBId)
        .send({
          supervisorDecision: 'DISMISS',
          supervisorNotes: 'Attempted cross-tenant review',
        });

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'VIOLATION_NOT_FOUND');
    });
  });

  describe('11. Immutability of Finalized Records', () => {
    it('ensures compliance inspections cannot be modified via SQL UPDATE', async () => {
      const inspectionId = await withComplianceTransaction(
        tenantAId,
        async (client) => {
          const { rows } = await client.query(
            "SELECT id FROM compliance_inspections WHERE tenant_id = $1 LIMIT 1",
            [tenantAId]
          );
          assert.ok(rows.length > 0);
          return rows[0].id;
        },
        { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' }
      );

      // Attempting to run UPDATE as waste_app_user must fail due to missing GRANT
      await assert.rejects(
        async () => {
          await withComplianceTransaction(tenantAId, async (client) => {
            await client.query(
              "UPDATE compliance_inspections SET inspection_outcome = 'COMPLIANT' WHERE id = $1",
              [inspectionId]
            );
          });
        },
        (err: any) => {
          return err.message && err.message.includes('permission denied for table compliance_inspections');
        }
      );
    });
  });

  describe('12. Driver & Collection Stop Assignment Verification (Gate 3D.3.1)', () => {
    it('allows driver to submit inspection referencing valid assigned stopLogId on matching property', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          stopLogId: stopLogDriverAId,
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.status, 'SUCCESS');
      assert.equal(res.body.data.inspection.stopLogId, stopLogDriverAId);
    });

    it('rejects driver attempting to link inspection to another driver assignment (HTTP 403)', async () => {
      const client = await runtimePool.connect();
      let otherDriverToken: string;
      try {
        const { rows: roles } = await client.query("SELECT id FROM user_roles WHERE role_name = 'COLLECTION_STAFF'");
        const { rows: uRows } = await client.query(`
          INSERT INTO users (mobile_number, password_hash, full_name)
          VALUES ('+919876543294', 'hash', 'Driver Other Tenant A')
          RETURNING id, mobile_number;
        `);
        otherDriverToken = AuthService.generateToken({ userId: uRows[0].id, mobileNumber: uRows[0].mobile_number });
        await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);
        await client.query(`
          INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
          VALUES ($1, $2, $3, true);
        `, [uRows[0].id, tenantAId, roles[0].id]);
      } finally {
        client.release();
      }

      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${otherDriverToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          stopLogId: stopLogDriverAId, // Belongs to driverAUserId
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_DRIVER_ASSIGNMENT_MISMATCH');
    });

    it('rejects inspection when stop log belongs to different property than household (HTTP 400)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId, // belongs to propertyAId
          stopLogId: stopLogDifferentPropId, // belongs to propertyDifferentId
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'HOUSEHOLD_PROPERTY_MISMATCH');
    });

    it('rejects inspection with non-existent stopLogId (HTTP 404)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          stopLogId: '00000000-0000-0000-0000-000000000000',
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'STOP_LOG_NOT_FOUND');
    });
  });

  describe('13. Hazard Category Smuggling Guards (Gate 3D.3.1)', () => {
    it('rejects safety hazard category sent with COMPLIANT outcome (HTTP 400)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'COMPLIANT',
          safetyHazardCategory: 'BIO_MEDICAL',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'HAZARD_OUTCOME_MISMATCH');
    });

    it('rejects safety hazard category sent with MIXED_WASTE outcome (HTTP 400)', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'MIXED_WASTE',
          safetyHazardCategory: 'CHEMICAL',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Chemical bottle in mixed waste bin.',
        });

      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'HAZARD_OUTCOME_MISMATCH');
    });
  });

  describe('14. Dismissed Report Exclusion from Repeat Violation Count (Gate 3D.3.1)', () => {
    it('ensures dismissed violation reports do not inflate repeat violation count', async () => {
      // Create dedicated test household to isolate dismissal logic
      let testHouseholdId: string;
      await withComplianceTransaction(tenantAId, async (compClient) => {
        const { rows } = await compClient.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier, occupancy_type, is_active)
          VALUES ($1, $2, 'DISMISS-01', 'HH-VERDANT-DISMISS', 'RESIDENTIAL_SINGLE', true)
          RETURNING id;
        `, [tenantAId, propertyAId]);
        testHouseholdId = rows[0].id;
      }, { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' });

      // 1. Create a violation report on test household
      const res1 = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: testHouseholdId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'First unsegregated waste report for test household.',
        });

      assert.equal(res1.status, 201);
      const vId = res1.body.data.violationReport.id;

      // 2. Supervisor reviews and dismisses it
      const resDismiss = await request(app)
        .post(`/api/v1/compliance/supervisor/violations/${vId}/review`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          supervisorDecision: 'DISMISS',
          supervisorNotes: 'Citizen was on confirmed medical leave. False report dismissed.',
        });

      assert.equal(resDismiss.status, 200);
      assert.equal(resDismiss.body.data.workflowStatus, 'DISMISSED');

      // 3. Driver creates a subsequent inspection on test household
      const res2 = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: testHouseholdId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Second report for test household.',
        });

      assert.equal(res2.status, 201);
      // Because previous report was DISMISSED, severity should NOT escalate to HIGH (remains MEDIUM)
      assert.equal(res2.body.data.violationReport.severityLevel, 'MEDIUM');

      // 4. Query supervisor violations filtered by householdId
      const resList = await request(app)
        .get(`/api/v1/compliance/supervisor/violations?householdId=${testHouseholdId}`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(resList.status, 200);
      const latestViolation = resList.body.data.find((v: any) => v.id === res2.body.data.violationReport.id);
      assert.ok(latestViolation);
      assert.equal(latestViolation.priorViolationsLast30Days, 0);
      assert.equal(latestViolation.isRepeatViolation, false);
    });
  });

  describe('15. Supervisor RECOMMEND_PENALTY Administrative Boundary Verification (Gate 3D.3.1)', () => {
    it('verifies RECOMMEND_PENALTY sets internal status without creating fines, bills, or accounting entries', async () => {
      // 1. Create a violation report
      const resInspect = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Persistent mixed waste at household A gate.',
        });

      assert.equal(resInspect.status, 201);
      const vId = resInspect.body.data.violationReport.id;

      // 2. Supervisor reviews with RECOMMEND_PENALTY
      const resReview = await request(app)
        .post(`/api/v1/compliance/supervisor/violations/${vId}/review`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          supervisorDecision: 'RECOMMEND_PENALTY',
          supervisorNotes: 'Submitting recommendation to municipal administrative board for review.',
        });

      assert.equal(resReview.status, 200);
      assert.equal(resReview.body.data.workflowStatus, 'PENALTY_RECOMMENDED');
      assert.equal(resReview.body.data.supervisorDecision, 'RECOMMEND_PENALTY');

      // 3. Verify zero accounting records, bills, or invoices created in waste_management_dev
      const client = await runtimePool.connect();
      try {
        const { rows: jeRows } = await client.query(
          "SELECT count(*) AS count FROM journal_entries WHERE description ILIKE '%compliance%' OR description ILIKE '%violation%'"
        );
        assert.equal(parseInt(jeRows[0].count, 10), 0);

        const { rows: billRows } = await client.query(
          "SELECT count(*) AS count FROM bills WHERE bill_number ILIKE '%PENALTY%' OR bill_number ILIKE '%COMPLIANCE%'"
        );
        assert.equal(parseInt(billRows[0].count, 10), 0);
      } finally {
        client.release();
      }
    });
  });

  describe('16. API Authorization Matrix & Role Security Guards (Gate 3D.3.1)', () => {
    it('rejects unauthenticated requests with HTTP 401', async () => {
      const res1 = await request(app).get('/api/v1/compliance/categories');
      assert.equal(res1.status, 401);

      const res2 = await request(app).post('/api/v1/compliance/driver/inspections').send({});
      assert.equal(res2.status, 401);

      const res3 = await request(app).get('/api/v1/compliance/supervisor/violations');
      assert.equal(res3.status, 401);

      const res4 = await request(app).get('/api/v1/compliance/admin/overview');
      assert.equal(res4.status, 401);
    });

    it('rejects citizen attempting driver inspection creation with HTTP 403', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdAId,
          inspectionOutcome: 'COMPLIANT',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_INSPECTION_ACTION');
    });

    it('rejects citizen attempting to read driver inspection logs with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_DRIVER_ACTION');
    });

    it('rejects driver attempting to view supervisor violations with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/supervisor/violations')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_SUPERVISOR_ACTION');
    });

    it('rejects driver attempting to view municipal admin overview with HTTP 403', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/admin/overview')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN_ADMIN_ACTION');
    });

    it('returns HTTP 404 for non-existent inspection ID', async () => {
      const res = await request(app)
        .get('/api/v1/compliance/inspections/00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'INSPECTION_NOT_FOUND');
    });

    it('returns HTTP 404 when citizen requests violation for household they do not occupy', async () => {
      // Citizen A requests Household B violation
      const resInspect = await request(app)
        .post('/api/v1/compliance/driver/inspections')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .send({
          householdId: householdBId,
          inspectionOutcome: 'MIXED_WASTE',
          violationCategory: 'MIXED_DRY_WET',
          driverNotes: 'Household B segregation violation.',
        });

      const violationId = resInspect.body.data.violationReport.id;

      const res = await request(app)
        .get(`/api/v1/compliance/citizen/violations/${violationId}`)
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'VIOLATION_NOT_FOUND');
    });
  });
});
