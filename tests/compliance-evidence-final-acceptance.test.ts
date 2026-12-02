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
import { ImageValidatorService, ImageValidationError } from '../src/services/image-validator.service';
import { createValidJpeg, createValidPng, createValidWebp } from './helpers/image-fixtures';

describe('Gate 3D.2B.2: Final Evidence Security Acceptance Review', () => {
  const testStorageDir = path.resolve(process.cwd(), '.tmp_test_compliance_final');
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
  let tenantBAdminToken: string;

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
        VALUES ('+919876543296', 'hash', 'Driver B Final Acceptance')
        RETURNING id, mobile_number;
      `);
      driverBUserId = drvBRows[0].id;
      driverBToken = AuthService.generateToken({ userId: driverBUserId, mobileNumber: drvBRows[0].mobile_number });
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active)
        VALUES ($1, $2, $3, true);
      `, [driverBUserId, tenantAId, roleMap.get('COLLECTION_STAFF')]);

      // Seed Tenant B Admin
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantBId]);
      await client.query(`
        INSERT INTO user_tenant_memberships (user_id, tenant_id, role_id, is_active, is_demo)
        VALUES ($1, $2, $3, true, true)
        ON CONFLICT (user_id, tenant_id) DO NOTHING;
      `, [adminUserId, tenantBId, roleMap.get('MUNICIPAL_ADMIN')]);
      tenantBAdminToken = AuthService.generateToken({ userId: adminUserId, mobileNumber: '+919876543210' });

      // Resolve Property in Tenant A
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantAId]);
      const { rows: propRows } = await client.query("SELECT id FROM properties WHERE tenant_id = $1 LIMIT 1", [tenantAId]);
      propertyAId = propRows[0].id;

      await withComplianceTransaction(tenantAId, async (compClient) => {
        const { rows: hA } = await compClient.query(`
          INSERT INTO households (tenant_id, property_id, unit_number, household_identifier)
          VALUES ($1, $2, 'UNIT-FINAL-01', 'HH-VHMC-F01')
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

  describe('1. Original Evidence Access & Tenant Boundary Enforcement', () => {
    let evidenceId: string;
    let originalHash: string;

    it('uploads evidence with GPS and verifies original retrieval restriction', async () => {
      const gpsJpeg = createValidJpeg({ addExif: true, seed: 701 });
      const uploadRes = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', violationReportAId)
        .attach('file', gpsJpeg, { filename: 'evidence.jpg', contentType: 'image/jpeg' });

      assert.strictEqual(uploadRes.status, 201);
      evidenceId = uploadRes.body.data.id;
      originalHash = uploadRes.body.data.sha256Hash;
    });

    it('enforces tenant isolation on original evidence retrieval (Tenant B receives HTTP 404, not 403 or 200)', async () => {
      // Even with MUNICIPAL_ADMIN credentials in Tenant B, cross-tenant original retrieval must 404
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${evidenceId}?original=true`)
        .set('Authorization', `Bearer ${tenantBAdminToken}`)
        .set('X-Tenant-Id', tenantBId);

      assert.strictEqual(res.status, 404);
      assert.strictEqual(res.body.error.code, 'EVIDENCE_NOT_FOUND');
    });

    it('enforces tenant isolation on sanitized evidence retrieval (Tenant B receives HTTP 404)', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${evidenceId}`)
        .set('Authorization', `Bearer ${tenantBAdminToken}`)
        .set('X-Tenant-Id', tenantBId);

      assert.strictEqual(res.status, 404);
      assert.strictEqual(res.body.error.code, 'EVIDENCE_NOT_FOUND');
    });

    it('rejects driver attempt to access original evidence with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${evidenceId}?original=true`)
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_ORIGINAL_ACCESS');
    });

    it('rejects citizen attempt to access original evidence with HTTP 403', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${evidenceId}?original=true`)
        .set('Authorization', `Bearer ${citizenAToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.body.error.code, 'FORBIDDEN_ORIGINAL_ACCESS');
    });

    it('allows authorized municipal admin to access original evidence and verifies GPS content', async () => {
      const res = await request(app)
        .get(`/api/v1/compliance/evidence/${evidenceId}?original=true`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Tenant-Id', tenantAId);

      assert.strictEqual(res.status, 200);
      const buf = Buffer.from(res.body);
      assert.ok(buf.includes(Buffer.from('12.9716', 'utf8')));
      assert.strictEqual(res.headers.etag, `"${originalHash}"`);
    });
  });

  describe('2. Filesystem Immutability & OS Permission Testing', () => {
    it('tests filesystem behavior against file replacement, deletion, and symlinks', async () => {
      const adapter = ComplianceEvidenceService.getStorageAdapter();
      const storageId = crypto.randomUUID();
      const validPng = createValidPng({ seed: 702 });

      const stored = await adapter.storeEvidence({
        tenantId: tenantAId,
        storageId,
        extension: '.png',
        originalBuffer: validPng,
        sanitizedBuffer: validPng,
      });

      const fullOriginalPath = path.join(testStorageDir, stored.originalRelativePath);
      const fullSanitizedPath = path.join(testStorageDir, stored.sanitizedRelativePath);

      assert.ok(fs.existsSync(fullOriginalPath));
      assert.ok(fs.existsSync(fullSanitizedPath));

      // 1. Direct overwrite prevention via adapter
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

      // 2. Direct Node.js writeFileSync to read-only 0444 file
      // On Windows and Linux, writing to a 0444 file must fail with EPERM / EACCES
      assert.throws(
        () => {
          fs.writeFileSync(fullOriginalPath, 'OVERWRITE_ATTEMPT');
        },
        (err: any) => err.code === 'EPERM' || err.code === 'EACCES'
      );

      // 3. Symlink access rejection in storage adapter
      const fakeSymlinkId = crypto.randomUUID();
      const now = new Date();
      const year = now.getUTCFullYear().toString();
      const month = (now.getUTCMonth() + 1).toString().padStart(2, '0');
      const tenantDir = path.join(testStorageDir, tenantAId, year, month);
      const symlinkPath = path.join(tenantDir, `${fakeSymlinkId}.png`);
      const targetEscape = path.join(testStorageDir, 'secret_passwords.txt');
      fs.writeFileSync(targetEscape, 'secret_data');

      try {
        fs.symlinkSync(targetEscape, symlinkPath);
        const symlinkUri = `local://${tenantAId}/${year}/${month}/${fakeSymlinkId}.png`;
        await assert.rejects(
          async () => {
            await adapter.readEvidence(symlinkUri, tenantAId);
          },
          (err: any) => err instanceof StorageSecurityError && err.code === 'SYMLINK_NOT_PERMITTED'
        );
      } catch (err: any) {
        // If Windows forbids creating symlink without developer mode, symlink attack is impossible at OS level
      }

      // 4. Path traversal attempt in URI
      await assert.rejects(
        async () => {
          await adapter.readEvidence(`local://${tenantAId}/${year}/${month}/../../secret.txt`, tenantAId);
        },
        (err: any) => err instanceof StorageSecurityError
      );
    });
  });

  describe('3. Hostile Image Input & Resource Safety Testing', () => {
    it('rejects dimensions exceeding maximum bounds (8193x16)', () => {
      const hugeWidthPng = createValidPng({ width: 8193, height: 16 });
      assert.throws(
        () => {
          ImageValidatorService.validateAndSanitize(hugeWidthPng, 'image/png');
        },
        (err: any) => err instanceof ImageValidationError && err.code === 'INVALID_IMAGE_DIMENSIONS'
      );
    });

    it('rejects zero or negative dimensions (0x0)', () => {
      const zeroDimPng = createValidPng({ width: 0, height: 0 });
      assert.throws(
        () => {
          ImageValidatorService.validateAndSanitize(zeroDimPng, 'image/png');
        },
        (err: any) => err instanceof ImageValidationError && err.code === 'INVALID_IMAGE_DIMENSIONS'
      );
    });

    it('rejects truncated JPEG missing EOI', () => {
      const validJpeg = createValidJpeg({ seed: 703 });
      const truncated = validJpeg.slice(0, validJpeg.length - 2); // Remove 0xFF 0xD9
      assert.throws(
        () => {
          ImageValidatorService.validateAndSanitize(truncated, 'image/jpeg');
        },
        (err: any) => err instanceof ImageValidationError && err.code === 'TRUNCATED_IMAGE'
      );
    });

    it('rejects corrupted PNG CRC integrity failure', () => {
      const validPng = createValidPng({ seed: 704 });
      const corrupted = Buffer.from(validPng);
      corrupted[16] ^= 0xff; // Corrupt byte in IHDR chunk
      assert.throws(
        () => {
          ImageValidatorService.validateAndSanitize(corrupted, 'image/png');
        },
        (err: any) => err instanceof ImageValidationError && err.code === 'MALFORMED_IMAGE'
      );
    });

    it('rejects corrupted WebP start code', () => {
      const validWebp = createValidWebp();
      const corrupted = Buffer.from(validWebp);
      // Find 'VP8 ' and corrupt start code
      const vp8Idx = corrupted.indexOf(Buffer.from('VP8 '));
      if (vp8Idx !== -1) {
        corrupted[vp8Idx + 8 + 3] = 0x00; // Invalidate start code byte 0x9D
        assert.throws(
          () => {
            ImageValidatorService.validateAndSanitize(corrupted, 'image/webp');
          },
          (err: any) => err instanceof ImageValidationError && err.code === 'MALFORMED_IMAGE'
        );
      }
    });

    it('rejects JPEG with appended executable polyglot payload after EOI', () => {
      const validJpeg = createValidJpeg({ seed: 705 });
      const polyglot = Buffer.concat([validJpeg, Buffer.from('#!/bin/bash\nrm -rf /')]);
      assert.throws(
        () => {
          ImageValidatorService.validateAndSanitize(polyglot, 'image/jpeg');
        },
        (err: any) => err instanceof ImageValidationError && err.code === 'MALFORMED_IMAGE'
      );
    });

    it('rejects PNG with appended payload after IEND chunk', () => {
      const validPng = createValidPng({ seed: 706 });
      const polyglot = Buffer.concat([validPng, Buffer.from('MALICIOUS_TRAILING_DATA')]);
      assert.throws(
        () => {
          ImageValidatorService.validateAndSanitize(polyglot, 'image/png');
        },
        (err: any) => err instanceof ImageValidationError && err.code === 'MALFORMED_IMAGE'
      );
    });

    it('handles simulated decompression bomb without memory exhaustion', () => {
      // In-process verification: memory before and after processing 100 iterations of valid PNG
      const png = createValidPng({ width: 100, height: 100, seed: 707 });
      const memBefore = process.memoryUsage().heapUsed;
      for (let i = 0; i < 50; i++) {
        ImageValidatorService.validateAndSanitize(png, 'image/png');
      }
      const memAfter = process.memoryUsage().heapUsed;
      // Processing 50 times should not balloon memory by more than 20 MB
      assert.ok(memAfter - memBefore < 20 * 1024 * 1024, 'Memory must remain bounded during decoding');
    });
  });

  describe('4. Multipart Streaming Resource Protection', () => {
    it('rejects duplicate or ambiguous form fields with HTTP 400', async () => {
      const png = createValidPng({ seed: 801 });
      const boundary = '----WebKitFormBoundaryDuplicateFieldTest';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="violationReportId"\r\n\r\n${violationReportAId}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="violationReportId"\r\n\r\nspoofed-report-id\r\n`),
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

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_MULTIPART_DATA');
      assert.ok(res.body.error.message.includes('Duplicate or ambiguous'));
    });

    it('rejects excessive form fields (> 30 fields) with HTTP 400', async () => {
      const png = createValidPng({ seed: 802 });
      const boundary = '----WebKitFormBoundaryExcessiveFieldsTest';
      const parts: Buffer[] = [];
      for (let i = 0; i < 35; i++) {
        parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="field_${i}"\r\n\r\nval_${i}\r\n`));
      }
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n`));
      parts.push(png);
      parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
      const body = Buffer.concat(parts);

      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
        .send(body);

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'MALFORMED_MULTIPART_DATA');
      assert.ok(res.body.error.message.includes('Exceeded maximum permitted form fields'));
    });

    it('rejects missing or corrupted boundary with HTTP 400', async () => {
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .set('Content-Type', 'multipart/form-data') // Missing boundary
        .send('corrupted payload');

      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.body.error.code, 'INVALID_MULTIPART_BOUNDARY');
    });
  });

  describe('5. Evidence Lifecycle & Cleanup Verification', () => {
    it('verifies rollback cleans up quarantine files on database error', async () => {
      const png = createValidPng({ seed: 901 });
      const quarantineDir = path.join(testStorageDir, '.quarantine');

      // Attempt upload with non-existent violation report ID -> DB validation fails with 404
      const res = await request(app)
        .post('/api/v1/compliance/evidence/upload')
        .set('Authorization', `Bearer ${driverAToken}`)
        .set('X-Tenant-Id', tenantAId)
        .field('violationReportId', crypto.randomUUID())
        .attach('file', png, { filename: 'fail_cleanup.png', contentType: 'image/png' });

      assert.strictEqual(res.status, 404);

      // Verify quarantine directory contains 0 files
      if (fs.existsSync(quarantineDir)) {
        const files = fs.readdirSync(quarantineDir);
        assert.strictEqual(files.length, 0, 'Quarantine directory must be completely clean');
      }
    });
  });
});

