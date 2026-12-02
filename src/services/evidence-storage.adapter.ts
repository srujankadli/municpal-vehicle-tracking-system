import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { config } from '../config';

export interface EvidenceStorageResult {
  storageUri: string;
  originalRelativePath: string;
  sanitizedRelativePath: string;
  fileSizeBytes: number;
  sha256Hash: string;
  sanitizedSha256Hash: string;
}

export interface IEvidenceStorageAdapter {
  storeEvidence(params: {
    tenantId: string;
    storageId: string;
    extension: string;
    originalBuffer: Buffer;
    sanitizedBuffer: Buffer;
  }): Promise<EvidenceStorageResult>;

  readEvidence(
    storageUri: string,
    tenantId: string,
    options?: { sanitized?: boolean }
  ): Promise<{ buffer: Buffer; sha256Hash: string }>;

  verifyIntegrity(
    storageUri: string,
    tenantId: string,
    expectedHash: string
  ): Promise<boolean>;

  deleteEvidence(storageUri: string, tenantId: string): Promise<void>;
}

export class StorageSecurityError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number = 400) {
    super(message);
    this.name = 'StorageSecurityError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LocalFilesystemStorageAdapter implements IEvidenceStorageAdapter {
  private readonly baseDir: string;
  private readonly quarantineDir: string;

  constructor(customBaseDir?: string) {
    this.baseDir = path.resolve(customBaseDir || config.compliance.evidenceStorageDir);
    this.quarantineDir = path.join(this.baseDir, '.quarantine');

    // Ensure storage root and quarantine directory exist
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
    if (!fs.existsSync(this.quarantineDir)) {
      fs.mkdirSync(this.quarantineDir, { recursive: true });
    }
  }

  /**
   * Validates tenant ID and storage ID to prevent path traversal, directory escape,
   * or null-byte injections.
   */
  private validateIdentifiers(tenantId: string, storageId?: string): void {
    if (!tenantId || !UUID_REGEX.test(tenantId)) {
      throw new StorageSecurityError('INVALID_TENANT_ID', 'Invalid tenant identifier format.');
    }
    if (storageId !== undefined && !UUID_REGEX.test(storageId)) {
      throw new StorageSecurityError('INVALID_STORAGE_ID', 'Invalid storage identifier format.');
    }
  }

  /**
   * Resolves a path and verifies it strictly resides inside the allowed base directory.
   */
  private assertWithinBaseDir(resolvedPath: string): void {
    const normalBase = path.normalize(path.resolve(this.baseDir)) + path.sep;
    const normalTarget = path.normalize(path.resolve(resolvedPath));
    if (!normalTarget.startsWith(normalBase) && normalTarget !== path.normalize(path.resolve(this.baseDir))) {
      throw new StorageSecurityError(
        'PATH_TRAVERSAL_DETECTED',
        'Attempted path traversal or directory escape outside evidence storage boundary.'
      );
    }
  }

  /**
   * Parses and validates a provider-neutral storage URI:
   * Format: `local://<tenantId>/<year>/<month>/<storageId><ext>`
   */
  private parseStorageUri(storageUri: string, tenantId: string): {
    year: string;
    month: string;
    storageId: string;
    extension: string;
  } {
    if (!storageUri || !storageUri.startsWith('local://')) {
      throw new StorageSecurityError('INVALID_STORAGE_URI', 'Invalid or unsupported storage URI scheme.');
    }

    const uriPath = storageUri.slice('local://'.length);
    const parts = uriPath.split('/');

    if (parts.length !== 4) {
      throw new StorageSecurityError('MALFORMED_STORAGE_URI', 'Storage URI path components malformed.');
    }

    const [uriTenantId, year, month, fileWithExt] = parts;

    // Strict tenant boundary check: URI tenant must strictly match session tenant
    if (uriTenantId.toLowerCase() !== tenantId.toLowerCase()) {
      throw new StorageSecurityError('TENANT_BOUNDARY_VIOLATION', 'Evidence belongs to another municipality.');
    }

    this.validateIdentifiers(uriTenantId);

    if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month)) {
      throw new StorageSecurityError('MALFORMED_STORAGE_URI', 'Storage URI date components invalid.');
    }

    const ext = path.extname(fileWithExt).toLowerCase();
    const storageId = path.basename(fileWithExt, ext);

    this.validateIdentifiers(uriTenantId, storageId);

    return { year, month, storageId, extension: ext };
  }

  /**
   * Atomically stores original and sanitized image derivatives.
   * Uses temporary files in quarantine directory before atomic rename.
   */
  public async storeEvidence(params: {
    tenantId: string;
    storageId: string;
    extension: string;
    originalBuffer: Buffer;
    sanitizedBuffer: Buffer;
  }): Promise<EvidenceStorageResult> {
    const { tenantId, storageId, extension, originalBuffer, sanitizedBuffer } = params;

    this.validateIdentifiers(tenantId, storageId);

    const now = new Date();
    const year = now.getUTCFullYear().toString();
    const month = (now.getUTCMonth() + 1).toString().padStart(2, '0');

    const tenantDir = path.join(this.baseDir, tenantId, year, month);
    this.assertWithinBaseDir(tenantDir);

    const targetOriginal = path.join(tenantDir, `${storageId}${extension}`);
    const targetSanitized = path.join(tenantDir, `${storageId}.sanitized${extension}`);
    this.assertWithinBaseDir(targetOriginal);
    this.assertWithinBaseDir(targetSanitized);

    // Defense against file replacement/overwriting
    if (fs.existsSync(targetOriginal) || fs.existsSync(targetSanitized)) {
      throw new StorageSecurityError(
        'EVIDENCE_ALREADY_EXISTS',
        'Evidence file already exists at target path; overwriting is strictly prohibited.',
        409
      );
    }

    // Staging paths in quarantine
    const tempOriginal = path.join(this.quarantineDir, `temp_${storageId}.orig.tmp`);
    const tempSanitized = path.join(this.quarantineDir, `temp_${storageId}.sani.tmp`);

    try {
      // 1. Write to temporary quarantine files
      fs.writeFileSync(tempOriginal, originalBuffer);
      fs.writeFileSync(tempSanitized, sanitizedBuffer);

      // 2. Ensure target tenant directory exists
      if (!fs.existsSync(tenantDir)) {
        fs.mkdirSync(tenantDir, { recursive: true });
      }

      // 3. Atomically rename into final target paths
      fs.renameSync(tempOriginal, targetOriginal);
      fs.renameSync(tempSanitized, targetSanitized);

      // 4. Set read-only permissions (0o444) to enforce filesystem immutability
      try {
        fs.chmodSync(targetOriginal, 0o444);
        fs.chmodSync(targetSanitized, 0o444);
      } catch {
        // Best effort permissions on Windows filesystem
      }

      const originalHash = crypto.createHash('sha256').update(originalBuffer).digest('hex');
      const sanitizedHash = crypto.createHash('sha256').update(sanitizedBuffer).digest('hex');

      return {
        storageUri: `local://${tenantId}/${year}/${month}/${storageId}${extension}`,
        originalRelativePath: path.relative(this.baseDir, targetOriginal),
        sanitizedRelativePath: path.relative(this.baseDir, targetSanitized),
        fileSizeBytes: originalBuffer.length,
        sha256Hash: originalHash,
        sanitizedSha256Hash: sanitizedHash,
      };
    } catch (err) {
      // Clean up temporary quarantine files on error
      if (fs.existsSync(tempOriginal)) {
        try { fs.unlinkSync(tempOriginal); } catch {}
      }
      if (fs.existsSync(tempSanitized)) {
        try { fs.unlinkSync(tempSanitized); } catch {}
      }
      throw err;
    }
  }

  /**
   * Retrieves an evidence file by its storage URI.
   * Returns the file buffer and its computed SHA-256 hash.
   */
  public async readEvidence(
    storageUri: string,
    tenantId: string,
    options: { sanitized?: boolean } = {}
  ): Promise<{ buffer: Buffer; sha256Hash: string }> {
    const { year, month, storageId, extension } = this.parseStorageUri(storageUri, tenantId);

    const fileName = options.sanitized ? `${storageId}.sanitized${extension}` : `${storageId}${extension}`;
    const filePath = path.join(this.baseDir, tenantId, year, month, fileName);
    this.assertWithinBaseDir(filePath);

    if (!fs.existsSync(filePath)) {
      throw new StorageSecurityError('EVIDENCE_NOT_FOUND', 'Evidence file not found on storage.', 404);
    }

    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      throw new StorageSecurityError(
        'SYMLINK_NOT_PERMITTED',
        'Symbolic links are strictly prohibited in evidence storage.',
        403
      );
    }

    const buffer = fs.readFileSync(filePath);
    const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');

    return { buffer, sha256Hash };
  }

  /**
   * Recalculates the SHA-256 hash of the stored original file and verifies it matches the expected hash.
   */
  public async verifyIntegrity(
    storageUri: string,
    tenantId: string,
    expectedHash: string
  ): Promise<boolean> {
    try {
      const { sha256Hash } = await this.readEvidence(storageUri, tenantId, { sanitized: false });
      return sha256Hash.toLowerCase() === expectedHash.toLowerCase();
    } catch {
      return false;
    }
  }

  /**
   * Deletes evidence files (restricted to authorized lifecycle operations).
   */
  public async deleteEvidence(storageUri: string, tenantId: string): Promise<void> {
    const { year, month, storageId, extension } = this.parseStorageUri(storageUri, tenantId);

    const targetOriginal = path.join(this.baseDir, tenantId, year, month, `${storageId}${extension}`);
    const targetSanitized = path.join(this.baseDir, tenantId, year, month, `${storageId}.sanitized${extension}`);

    this.assertWithinBaseDir(targetOriginal);
    this.assertWithinBaseDir(targetSanitized);

    if (fs.existsSync(targetOriginal)) {
      try {
        fs.chmodSync(targetOriginal, 0o666);
        fs.unlinkSync(targetOriginal);
      } catch {}
    }

    if (fs.existsSync(targetSanitized)) {
      try {
        fs.chmodSync(targetSanitized, 0o666);
        fs.unlinkSync(targetSanitized);
      } catch {}
    }
  }
}

export const evidenceStorageAdapter = new LocalFilesystemStorageAdapter();

