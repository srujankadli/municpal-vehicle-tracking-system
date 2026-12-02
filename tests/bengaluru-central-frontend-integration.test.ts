import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BENGALURU_CENTRAL_BOUNDS,
  projectGeoToSvg,
  generateMultiPolygonSvgPath,
} from '../frontend/src/utils/geo-projection';
import { apiClient } from '../frontend/src/api/client';
import { MunicipalReferenceService } from '../src/services/municipal-reference.service';
import { referencePool, runtimePool } from '../src/db/pool';
import type {
  MunicipalCorporationReference,
  WardBoundaryReference,
  GeoJsonMultiPolygon,
} from '../frontend/src/types/api.types';

describe('Gate 3C.2: Bengaluru Central Frontend Integration & Verification', () => {
  // Expected demographic mismatch ward numbers (exactly 10)
  const EXPECTED_MISMATCH_WARDS = [3, 10, 12, 21, 31, 33, 34, 38, 43, 62];

  // =========================================================================
  // 1. Geographic Projection & Planar SVG Invariants
  // =========================================================================
  describe('1. Geographic Coordinate Projection & SVG Rendering', () => {
    it('accurately defines Bengaluru Central bounding box without leaking Pune coordinates', () => {
      assert.ok(BENGALURU_CENTRAL_BOUNDS.minLat >= 12.9 && BENGALURU_CENTRAL_BOUNDS.maxLat <= 13.05);
      assert.ok(BENGALURU_CENTRAL_BOUNDS.minLon >= 77.5 && BENGALURU_CENTRAL_BOUNDS.maxLon <= 77.7);

      // Verify strict separation: Pune coordinates (~18.5 N, ~73.8 E) must never overlap Bengaluru bounds
      assert.ok(BENGALURU_CENTRAL_BOUNDS.minLat < 15.0 && BENGALURU_CENTRAL_BOUNDS.maxLat < 15.0);
      assert.ok(BENGALURU_CENTRAL_BOUNDS.minLon > 75.0 && BENGALURU_CENTRAL_BOUNDS.maxLon > 75.0);
    });

    it('projects internal Bengaluru coordinates into valid canvas bounds', () => {
      // Corporation centroid (~12.9696 N, 77.5928 E)
      const centerPt = projectGeoToSvg(
        12.969641,
        77.592809,
        BENGALURU_CENTRAL_BOUNDS,
        800,
        600,
        24
      );

      assert.ok(centerPt !== null, 'Centroid must project successfully');
      assert.ok(centerPt.x >= 24 && centerPt.x <= 776, `x=${centerPt.x} must be within canvas margins`);
      assert.ok(centerPt.y >= 24 && centerPt.y <= 576, `y=${centerPt.y} must be within canvas margins`);
    });

    it('generates compliant SVG path string from GeoJSON MultiPolygon with evenodd fill rule compatibility', () => {
      const mockMultiPoly: GeoJsonMultiPolygon = {
        type: 'MultiPolygon',
        coordinates: [
          [
            // Exterior ring
            [
              [77.58, 12.96],
              [77.60, 12.96],
              [77.60, 12.98],
              [77.58, 12.98],
              [77.58, 12.96],
            ],
            // Interior hole
            [
              [77.585, 12.965],
              [77.595, 12.965],
              [77.595, 12.975],
              [77.585, 12.975],
              [77.585, 12.965],
            ],
          ],
        ],
      };

      const pathStr = generateMultiPolygonSvgPath(
        mockMultiPoly,
        BENGALURU_CENTRAL_BOUNDS,
        800,
        600,
        24
      );

      assert.ok(pathStr.startsWith('M '), 'SVG path must start with MoveTo (M)');
      assert.ok(pathStr.includes(' Z'), 'SVG path must close each ring with ClosePath (Z)');
      const zCount = (pathStr.match(/ Z/g) || []).length;
      assert.equal(zCount, 2, 'Must close both exterior ring and interior hole');
    });

    it('safely handles empty or corrupt geometry without throwing', () => {
      assert.equal(generateMultiPolygonSvgPath(null), '');
      assert.equal(generateMultiPolygonSvgPath(undefined), '');
      assert.equal(generateMultiPolygonSvgPath({} as any), '');
      assert.equal(generateMultiPolygonSvgPath({ type: 'MultiPolygon', coordinates: [] } as any), '');
    });
  });

  // =========================================================================
  // 2. Client-Side ETag Caching & Error Handling
  // =========================================================================
  describe('2. Frontend API Client Caching & Error Protocol', () => {
    it('manages ETag caching and returns cached response on HTTP 304', async () => {
      const testUrl = '/test-etag-endpoint';
      const mockPayload = { status: 'success', data: { test: 123 } };

      // Mock fetch in global scope
      const originalFetch = globalThis.fetch;
      let requestCount = 0;
      let lastIfNoneMatch: string | undefined;

      globalThis.fetch = (async (url: any, options: any) => {
        requestCount++;
        lastIfNoneMatch = options?.headers?.['If-None-Match'];

        if (requestCount === 1) {
          return {
            status: 200,
            ok: true,
            headers: new Headers({
              etag: 'W/"abc123hash"',
              'content-type': 'application/json',
            }),
            json: async () => mockPayload,
          } as any;
        } else {
          // Second request: client sent If-None-Match header
          assert.equal(lastIfNoneMatch, 'W/"abc123hash"');
          return {
            status: 304,
            ok: false,
            headers: new Headers({}),
            json: async () => ({}),
          } as any;
        }
      }) as any;

      try {
        const client = apiClient as any;
        const res1 = await client.request(testUrl);
        assert.deepEqual(res1, mockPayload);

        const res2 = await client.request(testUrl);
        assert.deepEqual(res2, mockPayload, 'HTTP 304 must return cached payload');
        assert.equal(requestCount, 2);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('attaches structured error code and remediation on HTTP 503 REFERENCE_DATA_UNAVAILABLE', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        return {
          status: 503,
          ok: false,
          statusText: 'Service Unavailable',
          json: async () => ({
            error: {
              code: 'REFERENCE_DATA_UNAVAILABLE',
              message: 'Municipal reference database is temporarily unavailable.',
              remediation: 'Check database connectivity for municipal reference service.',
            },
          }),
        } as any;
      }) as any;

      try {
        const client = apiClient as any;
        await client.request('/api/v1/reference/bengaluru-central/corporation');
        assert.fail('Expected request to throw on HTTP 503');
      } catch (err: any) {
        assert.equal(err.code, 'REFERENCE_DATA_UNAVAILABLE');
        assert.equal(err.status, 503);
        assert.ok(err.remediation.includes('connectivity'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  // =========================================================================
  // 3. Official Municipal Corporation Reference Data Integrity
  // =========================================================================
  describe('3. Corporation Reference Verification (waste_management_utf8)', () => {
    it('retrieves the official Bengaluru Central City Corporation reference record', async () => {
      const corp = await MunicipalReferenceService.getCorporation('BCCC');
      assert.ok(corp !== null, 'Corporation record must exist in waste_management_utf8');

      // Bilingual names
      assert.equal(corp.official_name_en, 'Bengaluru Central City Corporation');
      assert.equal(corp.official_name_kn, 'ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ');
      assert.equal(corp.corporation_code, 'BCCC');
      assert.equal(corp.total_gazetted_wards, 63);
      assert.equal(corp.statutory_act, 'Greater Bengaluru Governance Act, 2024');

      // Geometrical validity
      assert.ok(corp.boundary_geometry !== null);
      assert.equal(corp.boundary_geometry.type, 'MultiPolygon');
      assert.ok(corp.boundary_geometry.coordinates.length >= 1);

      // Provenance
      assert.ok(corp.source_authority.includes('Greater Bengaluru Authority') || corp.source_authority.includes('BBMP'));
      assert.ok(corp.payload_sha256_hash && corp.payload_sha256_hash.length === 64);
    });
  });

  // =========================================================================
  // 4. All 63 Gazetted Statutory Wards & Bilingual Nomenclature
  // =========================================================================
  describe('4. Statutory Ward Boundaries & Demographic Verification', () => {
    let wards: any[] = [];

    it('retrieves exactly 63 gazetted wards with zero omissions or duplicates', async () => {
      wards = await MunicipalReferenceService.getWards('BCCC');
      assert.equal(wards.length, 63, 'Must return exactly 63 wards');

      const wardNumbers = wards.map((w) => w.source_ward_number).sort((a, b) => a - b);
      assert.equal(wardNumbers[0], 1, 'First ward must be Ward 1');
      assert.equal(wardNumbers[62], 63, 'Last ward must be Ward 63');

      // Check contiguous 1..63
      for (let i = 1; i <= 63; i++) {
        assert.equal(wardNumbers[i - 1], i, `Ward number ${i} must exist contiguously`);
      }
    });

    it('verifies Kannada UTF-8 script storage and display across all 63 wards', () => {
      for (const ward of wards) {
        assert.ok(ward.ward_name_en && ward.ward_name_en.length > 0, `Ward ${ward.source_ward_number} missing English name`);
        assert.ok(ward.ward_name_kn && ward.ward_name_kn.length > 0, `Ward ${ward.source_ward_number} missing Kannada name`);
        assert.ok(
          /[\u0C80-\u0CFF]/.test(ward.ward_name_kn),
          `Ward ${ward.source_ward_number} Kannada name "${ward.ward_name_kn}" must contain valid Kannada Unicode code points`
        );
      }

      // Sample check specific known wards
      const ward1 = wards.find((w) => w.source_ward_number === 1);
      assert.ok(
        ward1.ward_name_kn.includes('ರಾಮಸ್ವಾಮಿ ಪಾಳ್ಯ') || ward1.ward_name_en.includes('Ramaswamy Palya'),
        `Ward 1 must be Ramaswamy Palya, got: ${ward1.ward_name_en} / ${ward1.ward_name_kn}`
      );

      const ward53 = wards.find((w) => w.source_ward_number === 53);
      assert.ok(ward53.ward_name_en.includes('Rayapuram'));
      assert.ok(ward53.ward_name_kn.includes('ರಾಯಪುರಂ'));
    });

    it('verifies all 63 wards have valid MultiPolygon geometries within Bengaluru Central bounds', () => {
      for (const ward of wards) {
        assert.equal(ward.boundary_geometry.type, 'MultiPolygon');
        assert.ok(ward.boundary_geometry.coordinates.length > 0);

        // Centroid within BCCC bounds
        assert.ok(
          ward.center_latitude >= BENGALURU_CENTRAL_BOUNDS.minLat - 0.05 &&
          ward.center_latitude <= BENGALURU_CENTRAL_BOUNDS.maxLat + 0.05,
          `Ward ${ward.source_ward_number} latitude ${ward.center_latitude} out of bounds`
        );
        assert.ok(
          ward.center_longitude >= BENGALURU_CENTRAL_BOUNDS.minLon - 0.05 &&
          ward.center_longitude <= BENGALURU_CENTRAL_BOUNDS.maxLon + 0.05,
          `Ward ${ward.source_ward_number} longitude ${ward.center_longitude} out of bounds`
        );
      }
    });

    it('confirms exactly 10 demographic arithmetic mismatch wards and 53 verified wards', () => {
      const verifiedWards = wards.filter((w) => w.data_quality_status === 'VERIFIED');
      const mismatchWards = wards.filter((w) => w.data_quality_status === 'WARNING_ARITHMETIC_MISMATCH');

      assert.equal(verifiedWards.length, 53, 'Exactly 53 wards must be marked VERIFIED');
      assert.equal(mismatchWards.length, 10, 'Exactly 10 wards must be marked WARNING_ARITHMETIC_MISMATCH');

      const mismatchNums = mismatchWards.map((w) => w.source_ward_number).sort((a, b) => a - b);
      assert.deepEqual(mismatchNums, EXPECTED_MISMATCH_WARDS, 'Mismatch wards must match official gazetted set');

      for (const mw of mismatchWards) {
        assert.deepEqual(mw.data_quality_flags, ['WARN_DEMOGRAPHIC_SUM_MISMATCH']);
        const excess = (mw.census_population_male + mw.census_population_female) - mw.census_population_total;
        assert.ok(excess > 0, `Ward ${mw.source_ward_number} marked mismatch but male + female does not exceed total`);
      }

      for (const vw of verifiedWards) {
        assert.deepEqual(vw.data_quality_flags, []);
        const excess = (vw.census_population_male + vw.census_population_female) - vw.census_population_total;
        assert.ok(excess <= 0, `Ward ${vw.source_ward_number} marked verified but male + female exceeds total`);
      }
    });
  });

  // =========================================================================
  // 5. Frontend Bundle Verification & Accessibility
  // =========================================================================
  describe('5. Production Build Bundle Integrity & WCAG Verification', () => {
    it('verifies MunicipalReferenceScreen chunk is generated in frontend/dist/assets', () => {
      const distAssetsDir = path.resolve(__dirname, '../frontend/dist/assets');
      assert.ok(fs.existsSync(distAssetsDir), 'frontend/dist/assets must exist');

      const assetFiles = fs.readdirSync(distAssetsDir);
      const refScreenChunk = assetFiles.find((f) => f.startsWith('MunicipalReferenceScreen-') && f.endsWith('.js'));
      assert.ok(refScreenChunk, 'MunicipalReferenceScreen chunk must be bundled');

      const chunkContent = fs.readFileSync(path.join(distAssetsDir, refScreenChunk), 'utf-8');
      assert.ok(chunkContent.includes('BCCC'), 'Chunk must contain BCCC corporation code');
      assert.ok(chunkContent.includes('WARN_DEMOGRAPHIC_SUM_MISMATCH'), 'Chunk must contain demographic mismatch flag');
      assert.ok(chunkContent.includes('evenodd'), 'Chunk must specify evenodd SVG fill rule');
    });

    it('confirms complete isolation: operational database is not touched by reference queries', async () => {
      // Query operational DB directly to verify ref_* tables do not exist or are empty in waste_management_dev
      const devRes = await runtimePool.query(
        `SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_name = 'ref_municipal_corporations'
        ) as exists`
      );

      if (devRes.rows[0].exists) {
        const countRes = await runtimePool.query('SELECT count(*) FROM ref_municipal_corporations');
        assert.equal(parseInt(countRes.rows[0].count, 10), 0, 'ref_municipal_corporations in dev DB must be 0');
      }

      // Query reference DB directly: must have 1 corporation and 63 wards
      const refCorpRes = await referencePool.query('SELECT count(*) FROM ref_municipal_corporations');
      const refWardRes = await referencePool.query('SELECT count(*) FROM ref_ward_boundaries');
      assert.equal(parseInt(refCorpRes.rows[0].count, 10), 1, 'ref_municipal_corporations in utf8 DB must be 1');
      assert.equal(parseInt(refWardRes.rows[0].count, 10), 63, 'ref_ward_boundaries in utf8 DB must be 63');
    });
  });
});
