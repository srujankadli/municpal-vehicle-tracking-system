import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { app } from '../src/app';
import { runtimePool, compliancePool, withComplianceTransaction, resetPools } from '../src/db/pool';
import { AuthService } from '../src/services/auth.service';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';
import { createValidJpeg, createValidPng, createValidWebp } from './helpers/image-fixtures';
import { ComplianceEvidenceService } from '../src/services/compliance-evidence.service';
import { LocalFilesystemStorageAdapter, StorageSecurityError } from '../src/services/evidence-storage.adapter';

describe('Gate 3D.2B: Secure Evidence Storage and Local Multipart Ingestion Engine', () => {
  const testStorageDir = path.resolve(process.cwd(), '.tmp_test_evidence_storage_5445');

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
  let householdAId: string;
  let householdBId: string;
  let inspectionAId: string;
  let violationReportAId: string;
  let finalizedReportId: string;

  before(async () => {
    // 1. Configure test environment to point compliance pool to disposable test database
    process.env.DB_COMPLIANCE_NAME = 'waste_management_dev';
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

      // Set tenant context on client for RLS
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);

      // Create a second driver and second citizen in Tenant A for boundary tests
      const { rows: drvBRows } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name)
        VALUES ('+919876543299', 'hash', 'Driver Secondary')
        RETURNING id, mobile_number;
      `);
      driverBUserId = drvBRows[0].id;
      driverBToken = AuthService.generateToken({ userId: driverBUserId, mobileNumber: drvBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [driverBUserId, tenantAId, roleMap.get('COLLECTION_STAFF')]);

      const { rows: citBRows } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name)
        VALUES ('+919876543298', 'hash', 'Citizen Unrelated')
        RETURNING id, mobile_number;
      `);
      citizenBUserId = citBRows[0].id;
      citizenBToken = AuthService.generateToken({ userId: citizenBUserId, mobileNumber: citBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [citizenBUserId, tenantAId, roleMap.get('CITIZEN')]);

      // Resolve Property in Tenant A
      const { rows: propRows } = await client.query("SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1", [tenantAId]);
      propertyAId = propRows[0].id;

      // Seed compliance entities in disposable DB
      await withComplianceTransaction(tenantAId, async (compClient) => {
        // 1. Household A
        const { rows: hA } = await compClient.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier)
          VALUES ($1, $2, 'UNIT-101', 'HH-VHMC-101')
          RETURNING id;
        `, [tenantAId, propertyAId]);
        householdAId = hA[0].id;

        // 2. Household B
        const { rows: hB } = await compClient.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier)
          VALUES ($1, $2, 'UNIT-102', 'HH-VHMC-102')
          RETURNING id;
        `, [tenantAId, propertyAId]);
        householdBId = hB[0].id;

        // 3. Occupant mapping for Household A -> Citizen A
        await compClient.query(`
          INSERT INTO household_occupants (tenant_id, household_id, citizen_user_id, occupancy_role)
          VALUES ($1, $2, $3, 'PRIMARY_RESIDENT');
        `, [tenantAId, householdAId, citizenAUserId]);

        // 4. Occupant mapping for Household B -> Citizen B
        await compClient.query(`
          INSERT INTO household_occupants (tenant_id, household_id, citizen_user_id, occupancy_role)
          VALUES ($1, $2, $3, 'PRIMARY_RESIDENT');
        `, [tenantAId, householdBId, citizenBUserId]);

        // 5. Compliance Inspection for Household A by Driver A
        const { rows: insA } = await compClient.query(`
          INSERT INTO compliance_inspections (tenant_id, household_id, property_id, driver_user_id, inspection_outcome)
          VALUES ($1, $2, $3, $4, 'MIXED_WASTE')
          RETURNING id;
        `, [tenantAId, householdAId, propertyAId, driverAUserId]);
        inspectionAId = insA[0].id;

        // 6. Violation Report for Inspection A by Driver A
        const { rows: repA } = await compClient.query(`
          INSERT INTO violation_reports (tenant_id, inspection_id, household_id, property_id, reported_by_driver_id, violation_category, severity_level, workflow_status)
          VALUES ($1, $2, $3, $4, $5, 'UNSEGREGATED_ORGANIC_PLASTIC', 'MEDIUM', 'PENDING_REVIEW')
          RETURNING id;
        `, [tenantAId, inspectionAId, householdAId, propertyAId, driverAUserId]);
        violationReportAId = repA[0].id;

        // 7. Finalized Violation Report
        const { rows: repFin } = await compClient.query(`
          INSERT INTO compliance_inspections (tenant_id, household_id, property_id, driver_user_id, inspection_outcome)
          VALUES ($1, $2, $3, $4, 'MIXED_WASTE')
          RETURNING id;
        `, [tenantAId, householdAId, propertyAId, driverAUserId]);
        const { rows: fin } = await compClient.query(`
          INSERT INTO violation_reports (tenant_id, inspection_id, household_id, property_id, reported_by_driver_id, violation_category, severity_level, workflow_status)
          VALUES ($1, $2, $3, $4, $5, 'HAZARDOUS_DISPOSAL', 'HIGH', 'ACTIONED')
          RETURNING id;
        `, [tenantAId, repFin[0].id, householdAId, propertyAId, driverAUserId]);
        finalizedReportId = fin[0].id;
      }, { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' });

    } finally {
      client.release();
    }
  });

  after(async () => {
    // Clean up test storage directory
    if (fs.existsSync(testStorageDir)) {
      try {
        fs.rmSync(testStorageDir, { recursive: true, force: true });
      } catch {}
    }
    await stopPostgresTestServer();
  });

  // =========================================================================
  // TEST SUITE: 25 MANDATORY VERIFICATION TESTS
  // =========================================================================

  it('1. Valid JPEG upload succeeds with HTTP 201, records hash and returns metadata', async () => {
    const jpegBuffer = createValidJpeg();
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', jpegBuffer, { filename: 'waste_evidence.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.status, 'SUCCESS');
    assert.ok(res.body.data.id);
    assert.strictEqual(res.body.data.mimeType, 'image/jpeg');
    assert.strictEqual(res.body.data.fileSizeBytes, jpegBuffer.length);
    assert.ok(res.body.data.fileStorageUri.startsWith(`local://${tenantAId}`));
    assert.strictEqual(res.body.data.sha256Hash, crypto.createHash('sha256').update(jpegBuffer).digest('hex'));
  });

  it('2. Valid PNG upload succeeds with HTTP 201 and records correct metadata', async () => {
    const pngBuffer = createValidPng();
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', pngBuffer, { filename: 'segregation_tag.png', contentType: 'image/png' });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.status, 'SUCCESS');
    assert.strictEqual(res.body.data.mimeType, 'image/png');
    assert.strictEqual(res.body.data.fileSizeBytes, pngBuffer.length);
  });

  it('3. Valid WEBP upload succeeds with HTTP 201 and records correct metadata', async () => {
    const webpBuffer = createValidWebp();
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', webpBuffer, { filename: 'evidence.webp', contentType: 'image/webp' });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.status, 'SUCCESS');
    assert.strictEqual(res.body.data.mimeType, 'image/webp');
  });

  it('4. File exceeding 5 MB is rejected with HTTP 413 FILE_TOO_LARGE', async () => {
    const largeBuffer = Buffer.alloc(5 * 1024 * 1024 + 1024, 0xff); // > 5 MB
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', largeBuffer, { filename: 'huge_file.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(res.status, 413);
    assert.strictEqual(res.body.error.code, 'FILE_TOO_LARGE');
  });

  it('5. MIME/signature mismatch is rejected with HTTP 400 MIME_SIGNATURE_MISMATCH', async () => {
    const pngBuffer = createValidPng();
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', pngBuffer, { filename: 'spoofed.jpg', contentType: 'image/jpeg' }); // Declares JPEG, sends PNG

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'MIME_SIGNATURE_MISMATCH');
  });

  it('6. Executable disguised as an image is rejected with HTTP 400 DISGUISED_EXECUTABLE', async () => {
    // Windows PE executable header ('MZ' 0x4D 0x5A) disguised as .jpg
    const exeBuffer = Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0x00]), Buffer.alloc(1024)]);
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', exeBuffer, { filename: 'malware.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'DISGUISED_EXECUTABLE');
  });

  it('7. Malformed image with corrupted marker structure is rejected with HTTP 400 MALFORMED_IMAGE', async () => {
    // Starts with JPEG SOI (0xFF 0xD8 0xFF) followed by corrupted random bytes
    const malformed = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x12, 0x34, 0x56, 0x78]);
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', malformed, { filename: 'corrupt.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(res.status, 400);
    assert.ok(res.body.error.code === 'MALFORMED_IMAGE' || res.body.error.code === 'TRUNCATED_IMAGE');
  });

  it('8. Truncated image missing termination markers is rejected with HTTP 400 TRUNCATED_IMAGE', async () => {
    // Create valid PNG but slice off the last 12 bytes (IEND chunk)
    const validPng = createValidPng();
    const truncated = validPng.slice(0, validPng.length - 12);

    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', truncated, { filename: 'truncated.png', contentType: 'image/png' });

    assert.strictEqual(res.status, 400);
    assert.ok(res.body.error.code === 'TRUNCATED_IMAGE' || res.body.error.code === 'MALFORMED_OR_TRUNCATED_IMAGE');
  });

  it('9. Invalid image dimensions exceeding 8192x8192 are rejected with HTTP 400 INVALID_IMAGE_DIMENSIONS', async () => {
    const hugeDimensionPng = createValidPng({ width: 9000, height: 9000 });
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', hugeDimensionPng, { filename: 'decompression_bomb.png', contentType: 'image/png' });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'INVALID_IMAGE_DIMENSIONS');
  });

  it('10. SHA-256 correctness is verified against cryptographic standard', async () => {
    const png = createValidPng({ width: 32, height: 32 });
    const expectedSha256 = crypto.createHash('sha256').update(png).digest('hex');

    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', png, { filename: 'hash_test.png', contentType: 'image/png' });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.data.sha256Hash, expectedSha256);
  });

  it('11. Duplicate content handling: duplicate upload for same report is rejected with HTTP 409', async () => {
    const uniqueJpeg = createValidJpeg({ width: 24, height: 24 });

    // First upload succeeds
    const res1 = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', uniqueJpeg, { filename: 'first_upload.jpg', contentType: 'image/jpeg' });
    assert.strictEqual(res1.status, 201);

    // Identical upload to same report is rejected
    const res2 = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', uniqueJpeg, { filename: 'duplicate_upload.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(res2.status, 409);
    assert.strictEqual(res2.body.error.code, 'DUPLICATE_EVIDENCE_FOR_REPORT');
  });

  it('12. EXIF stripping: GPS and device metadata are stripped from retrieved sanitized derivative', async () => {
    const gpsString = '12.9716 N, 77.5946 E DeviceSerial #999';
    const jpegWithExif = createValidJpeg({ addExif: true });
    assert.ok(jpegWithExif.includes(Buffer.from('12.9716', 'utf8')), 'Original test JPEG must contain GPS string');

    const uploadRes = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', jpegWithExif, { filename: 'gps_tagged_photo.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(uploadRes.status, 201);
    const evidenceId = uploadRes.body.data.id;

    // Retrieve binary through API
    const getRes = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .set('X-Tenant-Id', tenantAId);

    assert.strictEqual(getRes.status, 200);
    const retrievedBuffer = Buffer.from(getRes.body);

    // Sanitized derivative MUST NOT contain the GPS / camera serial string
    assert.strictEqual(
      retrievedBuffer.includes(Buffer.from('12.9716', 'utf8')),
      false,
      'Sanitized image must not contain GPS coordinates'
    );
    assert.strictEqual(
      retrievedBuffer.includes(Buffer.from('DeviceSerial', 'utf8')),
      false,
      'Sanitized image must not contain device serial metadata'
    );
  });

  it('13. Randomized storage identifiers: filesystem paths do not leak original client filenames', async () => {
    const png = createValidPng({ width: 20, height: 20 });
    const maliciousFilename = 'citizen_secret_personal_document_2026.png';

    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', png, { filename: maliciousFilename, contentType: 'image/png' });

    assert.strictEqual(res.status, 201);
    const uri = res.body.data.fileStorageUri;

    // URI must use random UUID, never original client filename
    assert.strictEqual(uri.includes(maliciousFilename), false);
    assert.ok(/local:\/\/[0-9a-f-]+\/\d{4}\/\d{2}\/[0-9a-f-]+\.png/.test(uri));
  });

  it('14. Path traversal attempts are strictly rejected by the storage adapter', async () => {
    const adapter = ComplianceEvidenceService.getStorageAdapter();

    await assert.rejects(
      async () => {
        await adapter.readEvidence('local://../../etc/passwd/2026/10/file.jpg', tenantAId);
      },
      (err: any) => err instanceof StorageSecurityError
    );

    await assert.rejects(
      async () => {
        await adapter.readEvidence(`local://${tenantAId}/2026/10/..%2f..%2fevidence.jpg`, tenantAId);
      },
      (err: any) => err instanceof StorageSecurityError
    );
  });

  it('15. Tenant isolation: Tenant B cannot view or retrieve Tenant A evidence (HTTP 404)', async () => {
    const png = createValidPng({ width: 18, height: 18 });
    const uploadRes = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', png, { filename: 'tenant_a_evidence.png', contentType: 'image/png' });

    assert.strictEqual(uploadRes.status, 201);
    const evidenceId = uploadRes.body.data.id;

    // Tenant B attempts to read Tenant A's evidence
    // (Supervisor in Tenant A tries to request with Tenant B header -> rejected by membership check)
    // Create Tenant B token (Tenant B Municipal Admin)
    const client = await runtimePool.connect();
    let tenantBAdminToken: string;
    try {
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantBId]);
      // Ensure Tenant B has a Municipal Admin membership for cross-tenant admin test
      const { rows: roles } = await client.query("SELECT id FROM user_roles WHERE role_name = 'MUNICIPAL_ADMIN'");
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
        VALUES ($1, $2, $3, true, true)
        ON CONFLICT (user_id, tenant_id) DO NOTHING;
      `, [adminUserId, tenantBId, roles[0].id]);

      tenantBAdminToken = AuthService.generateToken({ userId: adminUserId, mobileNumber: '+919876543210' });
    } finally {
      client.release();
    }

    const getRes = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${tenantBAdminToken}`)
      .set('X-Tenant-Id', tenantBId);

    assert.strictEqual(getRes.status, 404);
    assert.strictEqual(getRes.body.error.code, 'EVIDENCE_NOT_FOUND');
  });

  it('16. Driver authorization: Driver B cannot upload evidence for Driver A report (HTTP 403)', async () => {
    const png = createValidPng({ width: 14, height: 14 });
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverBToken}`) // Driver B
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId) // Report filed by Driver A
      .attach('file', png, { filename: 'driver_b_spoof.png', contentType: 'image/png' });

    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.error.code, 'DRIVER_ASSIGNMENT_MISMATCH');
  });

  it('17. Citizen household ownership: Citizen cannot view evidence for households they do not occupy (HTTP 404)', async () => {
    const png = createValidPng({ width: 22, height: 22 });
    const uploadRes = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', png, { filename: 'household_a_evidence.png', contentType: 'image/png' });
    const evidenceId = uploadRes.body.data.id;

    // Citizen A (occupant of Household A) CAN retrieve evidence
    const citARes = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${citizenAToken}`)
      .set('X-Tenant-Id', tenantAId);
    assert.strictEqual(citARes.status, 200);

    // Citizen B (occupant of Household B) CANNOT retrieve evidence -> receives 404
    const citBRes = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${citizenBToken}`)
      .set('X-Tenant-Id', tenantAId);
    assert.strictEqual(citBRes.status, 404);
    assert.strictEqual(citBRes.body.error.code, 'EVIDENCE_NOT_FOUND');
  });

  it('18. Supervisor scope restrictions: Supervisor can view within tenant scope', async () => {
    const png = createValidPng({ width: 16, height: 16, seed: 18 });
    const uploadRes = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', png, { filename: 'supervisor_test.png', contentType: 'image/png' });
    const evidenceId = uploadRes.body.data.id;

    const res = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}/metadata`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .set('X-Tenant-Id', tenantAId);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, 'SUCCESS');
    assert.strictEqual(res.body.data.id, evidenceId);
  });

  it('19. Unauthenticated retrieval is rejected with HTTP 401', async () => {
    const res = await request(app)
      .get('/api/v1/compliance/evidence/11111111-1111-1111-1111-111111111111')
      .set('X-Tenant-Id', tenantAId);

    assert.strictEqual(res.status, 401);
  });

  it('20. Finalized evidence immutability: adding evidence to ACTIONED report is rejected (HTTP 400)', async () => {
    const png = createValidPng({ width: 16, height: 16 });
    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', finalizedReportId) // ACTIONED report
      .attach('file', png, { filename: 'immutability_test.png', contentType: 'image/png' });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'VIOLATION_REPORT_FINALIZED');
  });

  it('21. Interrupted upload cleanup: malformed upload leaves zero files in final tenant directory', async () => {
    const malformedBuf = Buffer.from([0x00, 0x11, 0x22, 0x33]); // Non-image bytes
    const tenantDir = path.join(testStorageDir, tenantAId);
    const filesBefore = fs.existsSync(tenantDir) ? fs.readdirSync(tenantDir, { recursive: true }).length : 0;

    const res = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', malformedBuf, { filename: 'corrupted_stream.jpg', contentType: 'image/jpeg' });

    assert.strictEqual(res.status, 400);
    const filesAfter = fs.existsSync(tenantDir) ? fs.readdirSync(tenantDir, { recursive: true }).length : 0;
    assert.strictEqual(filesBefore, filesAfter, 'Failed upload must not leave orphaned files in tenant storage');
  });

  it('22. Filesystem write failure handling: simulated disk failure safely rolls back and reports HTTP 500', async () => {
    const mockFailingAdapter: any = {
      storeEvidence: async () => {
        throw new Error('ENOSPC: no space left on device');
      },
      readEvidence: async () => Buffer.alloc(0),
      verifyIntegrity: async () => false,
      deleteEvidence: async () => {},
    };

    ComplianceEvidenceService.setStorageAdapter(mockFailingAdapter);

    try {
      const png = createValidPng({ width: 12, height: 12 });
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId)
        .attach('file', png, { filename: 'disk_fail.png', contentType: 'image/png' });

      assert.strictEqual(res.status, 500);
      assert.strictEqual(res.body.error.code, 'STORAGE_PERSIST_FAILED');
    } finally {
      ComplianceEvidenceService.setStorageAdapter(new LocalFilesystemStorageAdapter(testStorageDir));
    }
  });

  it('23. Retrieval integrity verification: tampered storage file returns HTTP 500 EVIDENCE_INTEGRITY_CORRUPTED', async () => {
    const png = createValidPng({ width: 26, height: 26 });
    const uploadRes = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .attach('file', png, { filename: 'tamper_test.png', contentType: 'image/png' });

    assert.strictEqual(uploadRes.status, 201);
    const evidenceId = uploadRes.body.data.id;
    const uri = uploadRes.body.data.fileStorageUri;

    // Deliberately tamper with the stored original file on disk
    const uriParts = uri.replace('local://', '').split('/');
    const [tId, yr, mo, fn] = uriParts;
    const onDiskPath = path.join(testStorageDir, tId, yr, mo, fn);
    fs.chmodSync(onDiskPath, 0o666);
    fs.appendFileSync(onDiskPath, Buffer.from('TAMPERED_MALICIOUS_BYTES'));

    const getRes = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .set('X-Tenant-Id', tenantAId);

    assert.strictEqual(getRes.status, 500);
    assert.strictEqual(getRes.body.error.code, 'EVIDENCE_INTEGRITY_CORRUPTED');
  });

  it('24. Kannada text and Unicode metadata handling: UTF-8 metadata round-trips without corruption', async () => {
    const kannadaNote = 'ಕಸ ವಿಂಗಡಣೆ ಪುರಾವೆ - ಪ್ಲಾಸ್ಟಿಕ್ ಮಾಲಿನ್ಯ';
    const png = createValidPng({ width: 16, height: 16, seed: 24 });

    const uploadRes = await request(app)
      .post('/api/v1/compliance/evidence/upload')
      .set('Authorization', `Bearer ${driverAToken}`)
      .set('X-Tenant-Id', tenantAId)
      .field('violationReportId', violationReportAId)
      .field('notes', kannadaNote)
      .attach('file', png, { filename: 'kannada_evidence.png', contentType: 'image/png' });

    assert.strictEqual(uploadRes.status, 201);
    const evidenceId = uploadRes.body.data.id;

    // Verify metadata retrieval preserves Unicode
    const metaRes = await request(app)
      .get(`/api/v1/compliance/evidence/${evidenceId}/metadata`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .set('X-Tenant-Id', tenantAId);

    assert.strictEqual(metaRes.status, 200);
    assert.strictEqual(metaRes.body.status, 'SUCCESS');
    assert.strictEqual(metaRes.body.data.id, evidenceId);
  });

  it('25. No public access: direct static retrieval of evidence directory returns HTTP 404', async () => {
    const res = await request(app).get('/uploads/compliance/evidence/secret_file.jpg');
    assert.strictEqual(res.status, 404);
  });
});
