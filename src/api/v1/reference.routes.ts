import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { MunicipalReferenceService } from '../../services/municipal-reference.service';

const router = Router();

const CACHE_CONTROL_VALUE = 'public, max-age=86400, stale-while-revalidate=604800';

/**
 * Computes a deterministic weak ETag for HTTP caching
 */
function computeETag(payload: string): string {
  const hash = crypto.createHash('sha256').update(payload).digest('hex').substring(0, 16);
  return `W/"${hash}"`;
}

/**
 * Checks whether an error indicates a database connection failure or cluster outage
 */
function isDatabaseUnavailableError(err: any): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  const code = String(err.code || '');
  return (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08006' ||
    code === '08001' ||
    code === '28P01' ||
    msg.includes('Connection terminated') ||
    msg.includes('connection timeout') ||
    msg.includes('connect ECONNREFUSED') ||
    msg.includes('DATABASE_UNAVAILABLE') ||
    msg.includes('REFERENCE_DATABASE_UNAVAILABLE')
  );
}

/**
 * Handles database error responses with secure sanitation
 */
function handleReferenceError(err: any, res: Response, next: NextFunction): void {
  if (isDatabaseUnavailableError(err)) {
    res.status(503).json({
      error: {
        code: 'REFERENCE_DATA_UNAVAILABLE',
        message: 'Municipal reference database is temporarily unavailable.',
        remediation: 'Check database connectivity or configuration for the municipal reference service.',
      },
    });
    return;
  }
  next(err);
}

/**
 * GET /api/v1/reference/bengaluru-central/corporation
 * Read-only public reference endpoint: returns Bengaluru Central City Corporation outer boundary & metadata.
 * STRICT ISOLATION: Queries solely ref_municipal_corporations; zero exposure of tenant, billing, or user data.
 */
router.get(
  '/bengaluru-central/corporation',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const corporation = await MunicipalReferenceService.getCorporation('BCCC');

      if (!corporation) {
        res.status(404).json({
          error: {
            code: 'REFERENCE_DATA_NOT_INITIALIZED',
            message: 'Municipal reference boundaries for Bengaluru Central City Corporation have not yet been imported.',
            remediation: 'Complete Phase 3 migration 014 and execute the municipal boundary importer.',
          },
        });
        return;
      }

      const responseBody = {
        corporation,
        provenance: {
          authority: corporation.source_authority || 'Greater Bengaluru Authority (GBA) / BBMP GIS Enterprise',
          statutoryFramework: corporation.statutory_act || 'Greater Bengaluru Governance Act, 2024',
          boundaryVersion: corporation.boundary_version,
          retrievalTimestamp: corporation.retrieval_timestamp || null,
          payloadSha256: corporation.payload_sha256_hash || null,
          isInternalVersionConvention: true,
          notice: 'Reference boundaries represent gazetted municipal jurisdictions and administrative delimitation limits.',
        },
      };

      const serialized = JSON.stringify(responseBody);
      const etag = computeETag(serialized);

      res.setHeader('Cache-Control', CACHE_CONTROL_VALUE);
      res.setHeader('ETag', etag);

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      res.json(responseBody);
    } catch (err) {
      handleReferenceError(err, res, next);
    }
  }
);

/**
 * GET /api/v1/reference/bengaluru-central/wards
 * Read-only public reference endpoint: returns the 63 gazetted ward boundaries & metadata.
 * Supports optional ?summary=true query parameter to omit heavy polygon coordinates for fast listings.
 * STRICT ISOLATION: Queries solely ref_ward_boundaries; zero exposure of tenant, billing, or user data.
 */
router.get(
  '/bengaluru-central/wards',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const isSummary = req.query.summary === 'true' || req.query.summary === '1';
      const wards = await MunicipalReferenceService.getWards('BCCC', { summary: isSummary });

      if (!wards || wards.length === 0) {
        res.status(404).json({
          error: {
            code: 'REFERENCE_DATA_NOT_INITIALIZED',
            message: 'Municipal reference ward boundaries have not yet been imported.',
          },
        });
        return;
      }

      const responseBody = {
        totalGazettedWards: wards.length,
        boundaryVersion: wards[0]?.boundary_version,
        isSummary,
        data: wards,
      };

      const serialized = JSON.stringify(responseBody);
      const etag = computeETag(serialized);

      res.setHeader('Cache-Control', CACHE_CONTROL_VALUE);
      res.setHeader('ETag', etag);

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      res.json(responseBody);
    } catch (err) {
      handleReferenceError(err, res, next);
    }
  }
);

/**
 * GET /api/v1/reference/bengaluru-central/wards/:wardNumber
 * Read-only public reference endpoint: returns single ward geometry and demographics.
 */
router.get(
  '/bengaluru-central/wards/:wardNumber',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawParam = Array.isArray(req.params.wardNumber) ? req.params.wardNumber[0] : req.params.wardNumber;
      const wardNumber = parseInt(String(rawParam), 10);
      if (isNaN(wardNumber) || wardNumber < 1 || wardNumber > 63) {
        res.status(400).json({
          error: {
            code: 'INVALID_WARD_NUMBER',
            message: 'Statutory ward number must be an integer between 1 and 63 for Bengaluru Central City Corporation.',
          },
        });
        return;
      }

      const ward = await MunicipalReferenceService.getWardByNumber(wardNumber, 'BCCC');

      if (!ward) {
        res.status(404).json({
          error: {
            code: 'WARD_NOT_FOUND',
            message: `Ward ${wardNumber} not found or reference data not yet imported.`,
          },
        });
        return;
      }

      const responseBody = {
        ward,
      };

      const serialized = JSON.stringify(responseBody);
      const etag = computeETag(serialized);

      res.setHeader('Cache-Control', CACHE_CONTROL_VALUE);
      res.setHeader('ETag', etag);

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      res.json(responseBody);
    } catch (err) {
      handleReferenceError(err, res, next);
    }
  }
);

export default router;
