import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { app } from '../src/app';
import { runtimePool, resetPools, withComplianceTransaction } from '../src/db/pool';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';
import { AuthService } from '../src/services/auth.service';
import { ComplianceEvidenceService } from '../src/services/compliance-evidence.service';
import { LocalFilesystemStorageAdapter, StorageSecurityError } from '../src/services/evidence-storage.adapter';
import { createValidJpeg, createValidPng, createValidWebp } from './helpers/image-fixtures';

describe('Gate 3D.2B.1: Evidence Pipeline Hardening & Security Review Tests', () => {
  const testStorageDir = path.resolve(process.cwd(), '.tmp_test_compliance_hardening');
  let tenantAId: string;
  let tenantBId: string;
  let driverAUserId: string;
  let driverAToken: string;
  let driverBUserId: string;
  let driverBToken: string;
  let citizenAUserId: string;
  let citizenAToken: string;
  let supervisorUserId: string;
  let supervisorToken: string;
  let adminUserId: string;
  let adminToken: string;

  let householdAId: string;
  let propertyAId: string;
  let inspectionAId: string;
  let violationReportAId: string;

  before(async () => {
    process.env.DB_COMPLIANCE_NAME = 'waste_management_dev';
    process.env.COMPLIANCE_EVIDENCE_DIR = testStorageDir;

    if (fs.existsSync(testStorageDir)) {
      fs.rmSync(testStorageDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testStorageDir, { recursive: true });

    await startPostgresTestServer(5445);
    await resetPools();

    ComplianceEvidenceService.setStorageAdapter(new LocalFilesystemStorageAdapter(testStorageDir));

    const client = await runtimePool.connect();
    try {
      const { rows: t1Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'verdant-hills'");
      tenantAId = t1Rows[0].id;
      const { rows: t2Rows } = await client.query("SELECT id FROM tenants WHERE slug = 'oceanfront-np'");
      tenantBId = t2Rows[0].id;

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

      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);

      const { rows: drvBRows } = await client.query(`
        INSERT INTO users (mobile_number, password_hash, full_name)
        VALUES ('+919876543297', 'hash', 'Driver Secondary Hardening')
        RETURNING id, mobile_number;
      `);
      driverBUserId = drvBRows[0].id;
      driverBToken = AuthService.generateToken({ userId: driverBUserId, mobileNumber: drvBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [driverBUserId, tenantAId, roleMap.get('COLLECTION_STAFF')]);

      const { rows: propRows } = await client.query("SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1", [tenantAId]);
      propertyAId = propRows[0].id;

      await withComplianceTransaction(tenantAId, async (compClient) => {
        const { rows: hA } = await compClient.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier)
          VALUES ($1, $2, 'UNIT-HARDEN-01', 'HH-VHMC-H01')
          RETURNING id;
        `, [tenantAId, propertyAId]);
        householdAId = hA[0].id;

        await compClient.query(`
          INSERT INTO household_occupants (tenant_id, household_id, citizen_user_id, occupancy_role)
          VALUES ($1, $2, $3, 'PRIMARY_RESIDENT');
        `, [tenantAId, householdAId, citizenAUserId]);

        const { rows: insA } = await compClient.query(`
          INSERT INTO compliance_inspections (tenant_id, household_id, property_id, driver_user_id, inspection_outcome)
          VALUES ($1, $2, $3, $4, 'MIXED_WASTE')
          RETURNING id;
        `, [tenantAId, householdAId, propertyAId, driverAUserId]);
        inspectionAId = insA[0].id;

        const { rows: repA } = await compClient.query(`
          INSERT INTO violation_reports (tenant_id, inspection_id, household_id, property_id, reported_by_driver_id, violation_category, severity_level, workflow_status)
          VALUES ($1, $2, $3, $4, $5, 'UNSEGREGATED_ORGANIC_PLASTIC', 'MEDIUM', 'PENDING_REVIEW')
          RETURNING id;
        `, [tenantAId, inspectionAId, householdAId, propertyAId, driverAUserId]);
        violationReportAId = repA[0].id;
      }, { userId: adminUserId, roleName: 'MUNICIPAL_ADMIN' });
    } finally {
      client.release();
    }
  });

  after(async () => {
    await stopPostgresTestServer();
    if (fs.existsSync(testStorageDir)) {
      try {
        fs.rmSync(testStorageDir, { recursive: true, force: true });
      } catch {}
    }
  });

  describe('1. Original vs Sanitized Evidence Security & Hash Differentiation', () => {
    let gpsEvidenceId: string;
    let originalHash: string;

    it('uploads GPS-tagged JPEG and records original hash', async () => {
      const gpsJpeg = createValidJpeg({ addExif: true, seed: 101 });
      const uploadRes = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId)
        .attach('file', gpsJpeg, { filename: 'gps_inspection.jpg', contentType: 'image/jpeg' });

      assert.strictEqual(uploadRes.status, 201);
      gpsEvidenceId = uploadRes.body.data.id;
      originalHash = uploadRes.body.data.sha256Hash;
      assert.ok(originalHash);
    });

    it('rejects Citizen attempt to access unsanitized original evidence with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${gpsEvidenceId}?original=true`)
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_ORIGINAL_ACCESS');
    });

    it('rejects Driver attempt to access unsanitized original evidence with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${gpsEvidenceId}?original=true`)
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_ORIGINAL_ACCESS');
    });

    it('rejects Field Supervisor attempt to access unsanitized original evidence with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${gpsEvidenceId}?original=true`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_ORIGINAL_ACCESS');
    });

    it('allows Municipal Administrator to retrieve original unsanitized evidence with GPS metadata', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${gpsEvidenceId}?original=true`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 200);
      const originalBuf = Buffer.from(res.body);
      assert.ok(originalBuf.includes(Buffer.from('12.9716', 'utf8')), 'Original must contain GPS text');
      assert.strictEqual(res.headers.etag, `"${originalHash}"`);
    });

    it('confirms hashes distinguish the original from the sanitized derivative', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${gpsEvidenceId}`)
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 200);
      const sanitizedBuf = Buffer.from(res.body);
      const sanitizedHash = crypto.createHash('sha256').update(sanitizedBuf).digest('hex');

      assert.strictEqual(res.headers.etag, `"${sanitizedHash}"`);
      assert.notStrictEqual(sanitizedHash, originalHash, 'Sanitized hash must differ from original hash');
      assert.strictEqual(sanitizedBuf.includes(Buffer.from('12.9716', 'utf8')), false);
    });
  });

  describe('2. Evidence Immutability & Storage Hardening', () => {
    it('prevents file overwriting in storage adapter (EVIDENCE_ALREADY_EXISTS)', async () => {
      const adapter = ComplianceEvidenceService.getStorageAdapter();
      const storageId = crypto.randomUUID();
      const validPng = createValidPng({ seed: 201 });

      await adapter.storeEvidence({
        tenantId: tenantAId,
        storageId,
        extension: '.png',
        originalBuffer: validPng,
        sanitizedBuffer: validPng,
      });

      // Second attempt with exact same storageId must fail
      await assert.rejects(
        async () => {
          await adapter.storeEvidence({
            tenantId: tenantAId,
            storageId,
            extension: '.png',
            originalBuffer: validPng,
            sanitizedBuffer: validPng,
          });
        },
        (err: any) => err instanceof StorageSecurityError && err.code === 'EVIDENCE_ALREADY_EXISTS'
      );
    });

    it('detects and rejects symlink in evidence storage with SYMLINK_NOT_PERMITTED', async () => {
      const adapter = ComplianceEvidenceService.getStorageAdapter();
      const fakeStorageId = crypto.randomUUID();
      const now = new Date();
      const year = now.getUTCFullYear().toString();
      const month = (now.getUTCMonth() + 1).toString().padStart(2, '0');
      const dir = path.join(testStorageDir, tenantAId, year, month);
      fs.mkdirSync(dir, { recursive: true });

      const symlinkPath = path.join(dir, `${fakeStorageId}.png`);
      const targetPath = path.join(testStorageDir, 'target.txt');
      fs.writeFileSync(targetPath, 'sensitive data');

      try {
        fs.symlinkSync(targetPath, symlinkPath);
      } catch (e: any) {
        // Windows unprivileged symlinks might require developer mode; skip if OS forbids creating symlink
        return;
      }

      const storageUri = `local://${tenantAId}/${year}/${month}/${fakeStorageId}.png`;
      await assert.rejects(
        async () => {
          await adapter.readEvidence(storageUri, tenantAId);
        },
        (err: any) => err instanceof StorageSecurityError && err.code === 'SYMLINK_NOT_PERMITTED'
      );
    });
  });

  describe('3. Image Decoding Safeguards & Extraneous Payload Rejection', () => {
    it('rejects JPEG with extraneous trailing payload after EOI with HTTP 400 MALFORMED_IMAGE', async () => {
      const validJpeg = createValidJpeg({ seed: 301 });
      const maliciousPayload = Buffer.from('\n<?php system($_GET["cmd"]); ?>\n');
      const polyglotJpeg = Buffer.concat([validJpeg, maliciousPayload]);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId)
        .attach('file', polyglotJpeg, { filename: 'polyglot.jpg', contentType: 'image/jpeg' });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_IMAGE');
    });

    it('rejects PNG with extraneous trailing payload after IEND chunk with HTTP 400 MALFORMED_IMAGE', async () => {
      const validPng = createValidPng({ seed: 302 });
      const maliciousPayload = Buffer.from('TRAILING_MALICIOUS_SHELL_PAYLOAD');
      const polyglotPng = Buffer.concat([validPng, maliciousPayload]);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId)
        .attach('file', polyglotPng, { filename: 'polyglot.png', contentType: 'image/png' });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_IMAGE');
    });

    it('rejects WebP with extraneous trailing bytes after RIFF container with HTTP 400 MALFORMED_IMAGE', async () => {
      const validWebp = createValidWebp();
      const maliciousPayload = Buffer.from('WEBP_TRAILING_SHELLCODE');
      const polyglotWebp = Buffer.concat([validWebp, maliciousPayload]);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId)
        .attach('file', polyglotWebp, { filename: 'polyglot.webp', contentType: 'image/webp' });

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_IMAGE');
    });
  });

  describe('4. Multipart Parser Hardening', () => {
    it('defends against prototype pollution keys (__proto__) in multipart body', async () => {
      const png = createValidPng({ seed: 401 });
      const boundary = '----WebKitFormBoundarySafePrototypeTest';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="__proto__"\r\n\r\npolluted\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="violationReportId"\r\n\r\n${violationReportAId}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n`),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
        .send(body);

      assert.strictEqual(res.status, 201);
      assert.strictEqual((Object.prototype as any).polluted, undefined, 'Object.prototype must not be polluted');
    });

    it('rejects multiple file uploads in a single request with HTTP 400', async () => {
      const png1 = createValidPng({ seed: 402 });
      const png2 = createValidPng({ seed: 403 });
      const boundary = '----WebKitFormBoundaryMultiFileTest';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="violationReportId"\r\n\r\n${violationReportAId}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file1"; filename="test1.png"\r\nContent-Type: image/png\r\n\r\n`),
        png1,
        Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="file2"; filename="test2.png"\r\nContent-Type: image/png\r\n\r\n`),
        png2,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
        .send(body);

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_MULTIPART_DATA');
    });

    it('rejects oversized part headers (> 8 KB) with HTTP 400', async () => {
      const boundary = '----WebKitFormBoundaryOversizedHeaderTest';
      const hugeHeader = 'X-Junk: ' + 'A'.repeat(9000) + '\r\n';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="field"\r\n${hugeHeader}\r\nval\r\n`),
        Buffer.from(`--${boundary}--\r\n`),
      ]);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
        .send(body);

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_MULTIPART_DATA');
    });
  });

  describe('5. Object-Level Authorization & Trust Boundaries', () => {
    it('ensures driver assignment mismatch rejects upload even if driver supplies valid image (HTTP 403)', async () => {
      const png = createValidPng({ seed: 501 });
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverBToken}`) // Driver B
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId) // Report owned by Driver A
        .attach('file', png, { filename: 'driver_b_try.png', contentType: 'image/png' });

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'DRIVER_ASSIGNMENT_MISMATCH');
    });

    it('ensures non-existent evidence enumeration returns HTTP 404', async () => {
      const randomUuid = crypto.randomUUID();
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${randomUuid}`)
        .set('Authorization', `Bearer ${supervisorToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 404);
      assert.strictEqual(res.body.error.code, 'EVIDENCE_NOT_FOUND');
    });
  });
});
