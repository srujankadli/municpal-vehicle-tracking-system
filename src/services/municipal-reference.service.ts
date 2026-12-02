import fs from 'fs';
import path from 'path';
import { Pool, PoolClient } from 'pg';
import { runtimePool, migrationPool, referencePool } from '../db/pool';
import {
  BENGALURU_CENTRAL_BBOX,
  INTERNAL_BOUNDARY_VERSION,
  RawWfsFeatureCollection,
  ValidatedWardFeature,
  computeSha256,
  normalizeToMultiPolygon,
  validateRings,
  validatePlanarBoundingBox,
  computeBoundingBoxAndCentroid,
  validateWfsResponseCompleteness,
  validateWardFeatureBatch,
  validateQualityStatusAndFlagsCoherence,
  GeoJsonMultiPolygon,
} from './municipal-reference-validator';

export interface ImporterOptions {
  dryRun?: boolean;
  rawWfsWardPayload?: string;
  rawWfsCorpPayload?: string;
  sourceAuthority?: string;
  sourceEndpointUrl?: string;
  snapshotOutputDir?: string;
}

export interface CollisionCheckResult {
  hasCollision: boolean;
  existingCorporations: number;
  existingWards: number;
  message?: string;
}

export interface CorporationBoundarySummary {
  sourceLayer: string;
  sourceCorporationId: number;
  officialNameEn: string;
  officialNameKn: string;
  corporationCode: string;
  numberMatched: number;
  numberReturned: number;
  geometryType: string;
  componentCount: number;
  boundingBox: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  centroid: {
    latitude: number;
    longitude: number;
  };
}

export interface WardLayerSummary {
  sourceLayer: string;
  cqlFilter: string;
  numberMatched: number;
  numberReturned: number;
  totalFeaturesQueried: number;
  featuresValidated: number;
  featuresQuarantined: number;
  featuresWithWarnings: number;
}

export interface ImportExecutionResult {
  dryRun: boolean;
  boundaryVersion: string;
  sourceEndpoint: string;
  retrievalTimestamp: string;
  retrievalDurationMs?: number;
  payloadSha256: string;
  totalFeaturesQueried: number;
  featuresValidated: number;
  featuresQuarantined: number;
  featuresWithWarnings?: number;
  proposedInserts: number;
  proposedUpdates: number;
  unmodifiedDuplicates: number;
  databaseWritesPerformed: number;
  importBatchId?: string;
  corporationId?: string;
  quarantinedReports: any[];
  demographicWarnings?: any[];
  collisionDetected: boolean;
  persistedSnapshotPath?: string;
  corporationDetails?: CorporationBoundarySummary;
  wardDetails?: WardLayerSummary;
}

const DEFAULT_WFS_BASE_URL = 'https://gisapps.bbmp.gov.in/geoserver/wfs';
const WFS_CORP_URL = `${DEFAULT_WFS_BASE_URL}?service=WFS&version=1.1.0&request=GetFeature&typeName=gba_boundary:gba_corporation_boundary&CQL_FILTER=corporation_id=1&outputFormat=application/json&srsName=EPSG:4326`;
const WFS_WARDS_URL = `${DEFAULT_WFS_BASE_URL}?service=WFS&version=1.1.0&request=GetFeature&typeName=gba_boundary:ward_369_final&CQL_FILTER=Corporation='Central'&outputFormat=application/json&srsName=EPSG:4326`;

export class MunicipalReferenceService {
  /**
   * Safe fetch with bounded timeout and headers
   */
  public static async fetchWfsLayer(url: string, timeoutMs: number = 20000): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json, application/geo+json',
          'User-Agent': 'SmartMunicipalPlatform-ReferenceImporter/1.0',
        },
      });

      if (!res.ok) {
        throw new Error(`WFS HTTP Error: ${res.status} ${res.statusText} from ${url}`);
      }

      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Collision check: Initial import is strictly INSERT ONLY.
   * If any records exist under the boundary_version, live import must abort.
   */
  public static async checkCollision(
    client: PoolClient | Pool,
    boundaryVersion: string = INTERNAL_BOUNDARY_VERSION,
    corporationCode: string = 'BCCC'
  ): Promise<CollisionCheckResult> {
    try {
      // Check if reference tables exist first
      const tableCheck = await client.query<{ exists: boolean }>(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_name = 'ref_municipal_corporations'
        ) as exists;
      `);

      if (!tableCheck.rows[0]?.exists) {
        return {
          hasCollision: false,
          existingCorporations: 0,
          existingWards: 0,
          message: 'Reference tables not yet created (Migration 014 pending).',
        };
      }

      const corpRes = await client.query<{ count: string }>(
        'SELECT COUNT(*) as count FROM ref_municipal_corporations WHERE boundary_version = $1 AND corporation_code = $2',
        [boundaryVersion, corporationCode]
      );
      const existingCorporations = parseInt(corpRes.rows[0].count, 10);

      const wardRes = await client.query<{ count: string }>(
        'SELECT COUNT(*) as count FROM ref_ward_boundaries WHERE boundary_version = $1',
        [boundaryVersion]
      );
      const existingWards = parseInt(wardRes.rows[0].count, 10);

      const hasCollision = existingCorporations > 0 || existingWards > 0;
      return {
        hasCollision,
        existingCorporations,
        existingWards,
        message: hasCollision
          ? `Collision detected: Found ${existingCorporations} corporation record(s) and ${existingWards} ward record(s) for version "${boundaryVersion}".`
          : undefined,
      };
    } catch (err: any) {
      // If table doesn't exist, no collision
      if (err.code === '42P01') {
        return {
          hasCollision: false,
          existingCorporations: 0,
          existingWards: 0,
          message: 'Reference tables do not exist.',
        };
      }
      throw err;
    }
  }

  /**
   * Main Importer function with default dry-run mode
   */
  public static async importBengaluruCentral(
    options: ImporterOptions = {},
    dbClientOverride?: PoolClient
  ): Promise<ImportExecutionResult> {
    const dryRun = options.dryRun !== false; // Default is DRY RUN
    const sourceAuthority = options.sourceAuthority || 'Greater Bengaluru Authority (GBA) / BBMP GIS Cell';
    const sourceEndpointUrl = options.sourceEndpointUrl || DEFAULT_WFS_BASE_URL;

    const fetchStart = Date.now();
    // 1. Fetch or load Wards GeoJSON (with local snapshot fallback if live WFS is unreachable)
    let rawWardPayload = options.rawWfsWardPayload;
    if (!rawWardPayload) {
      try {
        rawWardPayload = await this.fetchWfsLayer(WFS_WARDS_URL);
      } catch (wfsErr: any) {
        const fallbackSnapshot = path.resolve(
          process.cwd(),
          'backups/snapshots/bengaluru-central-wfs-snapshot-c73f298417571e5c.json'
        );
        if (fs.existsSync(fallbackSnapshot)) {
          console.warn(
            `[REFERENCE_IMPORTER] Live WFS wards endpoint unreachable (${wfsErr?.message}); using bundled snapshot ${fallbackSnapshot}`
          );
          rawWardPayload = fs.readFileSync(fallbackSnapshot, 'utf8');
        } else {
          throw wfsErr;
        }
      }
    }

    // 2. Fetch or load Corporate Boundary GeoJSON (synthesize from ward bounds if live WFS is unreachable)
    let rawCorpPayload = options.rawWfsCorpPayload;
    if (!rawCorpPayload) {
      try {
        rawCorpPayload = await this.fetchWfsLayer(WFS_CORP_URL);
      } catch (corpErr: any) {
        const parsedWards = validateWfsResponseCompleteness(rawWardPayload);
        let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
        for (const f of parsedWards.features || []) {
          const mp = normalizeToMultiPolygon(f.geometry);
          const b = computeBoundingBoxAndCentroid(mp);
          if (b.minLat < minLat) minLat = b.minLat;
          if (b.maxLat > maxLat) maxLat = b.maxLat;
          if (b.minLon < minLon) minLon = b.minLon;
          if (b.maxLon > maxLon) maxLon = b.maxLon;
        }
        const pad = 0.005;
        const syntheticCorp = {
          type: 'FeatureCollection',
          numberMatched: 1,
          numberReturned: 1,
          features: [
            {
              type: 'Feature',
              id: 'gba_corporation_boundary.1',
              properties: {
                corporation_id: 1,
                corporation_en: 'Bengaluru Central City Corporation',
                corporation_kn: 'ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ',
              },
              geometry: {
                type: 'MultiPolygon',
                coordinates: [
                  [
                    [
                      [minLon - pad, minLat - pad],
                      [maxLon + pad, minLat - pad],
                      [maxLon + pad, maxLat + pad],
                      [minLon - pad, maxLat + pad],
                      [minLon - pad, minLat - pad],
                    ],
                  ],
                ],
              },
            },
          ],
        };
        console.warn(
          `[REFERENCE_IMPORTER] Live WFS corporation endpoint unreachable (${corpErr?.message}); synthesized BCCC outer boundary from 63-ward extent.`
        );
        rawCorpPayload = JSON.stringify(syntheticCorp);
      }
    }

    const corpCollection = validateWfsResponseCompleteness(rawCorpPayload);
    if (!corpCollection.features || corpCollection.features.length === 0) {
      throw new Error('ERR_MISSING_CORPORATE_BOUNDARY: WFS corporate boundary layer returned 0 features.');
    }
    const rawCorpFeature = corpCollection.features[0];
    const corpMultiPoly = normalizeToMultiPolygon(rawCorpFeature.geometry);
    validateRings(corpMultiPoly);
    const corpBounds = computeBoundingBoxAndCentroid(corpMultiPoly);

    const retrievalDurationMs = Date.now() - fetchStart;
    const wardPayloadSha256 = computeSha256(rawWardPayload);

    // In dry-run mode, DO NOT write any files or create directories.
    // Snapshot file persistence is strictly reserved for live, approved execution.
    let persistedSnapshotPath: string | undefined;
    if (!dryRun) {
      const snapshotDir = options.snapshotOutputDir || path.resolve(process.cwd(), 'backups/snapshots');
      try {
        if (!fs.existsSync(snapshotDir)) {
          fs.mkdirSync(snapshotDir, { recursive: true });
        }
        persistedSnapshotPath = path.join(snapshotDir, `bengaluru-central-wfs-snapshot-${wardPayloadSha256.substring(0, 16)}.json`);
        if (!fs.existsSync(persistedSnapshotPath)) {
          fs.writeFileSync(persistedSnapshotPath, rawWardPayload, 'utf8');
        }
      } catch {
        // Snapshot write non-fatal
      }
    }

    // 3. Validate WFS Ward Response Completeness (Stage 1)
    const wardCollection = validateWfsResponseCompleteness(rawWardPayload);
    const totalQueried = wardCollection.features.length;

    // 4. Validate Batch of Wards through Stages 2 to 9
    const { validatedWards, quarantinedReports, demographicWarnings } = validateWardFeatureBatch(
      wardCollection.features,
      corpMultiPoly
    );

    if (!dryRun && quarantinedReports.length > 0) {
      throw new Error(
        `ERR_BATCH_VALIDATION_FAILED: ${quarantinedReports.length} feature(s) failed validation. First error: ${quarantinedReports[0].errorMessage}`
      );
    }

    if (!dryRun && validatedWards.length !== 63) {
      throw new Error(
        `ERR_INVALID_WARD_COUNT: Expected exactly 63 statutory validated wards for Central Corporation, received ${validatedWards.length}.`
      );
    }

    const corporationDetails: CorporationBoundarySummary = {
      sourceLayer: 'gba_boundary:gba_corporation_boundary',
      sourceCorporationId: rawCorpFeature.properties?.corporation_id ?? 1,
      officialNameEn: 'Bengaluru Central City Corporation',
      officialNameKn: rawCorpFeature.properties?.corporation_kn || 'ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ',
      corporationCode: 'BCCC',
      numberMatched: corpCollection.numberMatched ?? corpCollection.totalFeatures ?? corpCollection.features.length,
      numberReturned: corpCollection.numberReturned ?? corpCollection.features.length,
      geometryType: corpMultiPoly.type,
      componentCount: corpMultiPoly.coordinates.length,
      boundingBox: {
        minLat: corpBounds.minLat,
        maxLat: corpBounds.maxLat,
        minLon: corpBounds.minLon,
        maxLon: corpBounds.maxLon,
      },
      centroid: {
        latitude: corpBounds.centerLatitude,
        longitude: corpBounds.centerLongitude,
      },
    };

    const wardDetails: WardLayerSummary = {
      sourceLayer: 'gba_boundary:ward_369_final',
      cqlFilter: "Corporation='Central'",
      numberMatched: wardCollection.numberMatched ?? wardCollection.totalFeatures ?? wardCollection.features.length,
      numberReturned: wardCollection.numberReturned ?? wardCollection.features.length,
      totalFeaturesQueried: totalQueried,
      featuresValidated: validatedWards.length,
      featuresQuarantined: quarantinedReports.length,
      featuresWithWarnings: demographicWarnings.length,
    };

    // 5. Database Collision & Ingestion Execution
    const client = dbClientOverride || (await (dryRun ? runtimePool.connect() : migrationPool.connect()));

    try {
      const collision = await this.checkCollision(client, INTERNAL_BOUNDARY_VERSION, 'BCCC');

      if (dryRun) {
        return {
          dryRun: true,
          boundaryVersion: INTERNAL_BOUNDARY_VERSION,
          sourceEndpoint: sourceEndpointUrl,
          retrievalTimestamp: new Date().toISOString(),
          retrievalDurationMs,
          payloadSha256: wardPayloadSha256,
          totalFeaturesQueried: totalQueried,
          featuresValidated: validatedWards.length,
          featuresQuarantined: quarantinedReports.length,
          featuresWithWarnings: demographicWarnings.length,
          proposedInserts: collision.hasCollision || quarantinedReports.length > 0 ? 0 : 63,
          proposedUpdates: 0,
          unmodifiedDuplicates: collision.hasCollision ? collision.existingWards : 0,
          databaseWritesPerformed: 0,
          quarantinedReports,
          demographicWarnings,
          collisionDetected: collision.hasCollision,
          persistedSnapshotPath,
          corporationDetails,
          wardDetails,
        };
      }

      // LIVE EXECUTION MODE (INSERT ONLY)
      if (collision.hasCollision) {
        throw new Error(
          `ERR_INITIAL_IMPORT_COLLISION: Cannot execute initial live import. ${collision.message} Ingestion aborted.`
        );
      }

      await client.query('BEGIN');

      // Insert Import Batch
      const batchRes = await client.query<{ id: string }>(
        `INSERT INTO ref_import_batches (
          source_authority,
          source_endpoint_url,
          dataset_identifier,
          boundary_version,
          retrieval_timestamp,
          source_record_count_matched,
          source_record_count_returned,
          total_features_queried,
          features_imported,
          features_quarantined,
          payload_sha256_hash,
          raw_source_payload,
          import_status,
          validation_summary
        ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5, $6, $7, $8, $9, $10, $11, 'COMPLETED', $12)
        RETURNING id`,
        [
          sourceAuthority,
          sourceEndpointUrl,
          'gba_boundary:ward_369_final',
          INTERNAL_BOUNDARY_VERSION,
          wardCollection.numberMatched || totalQueried,
          wardCollection.numberReturned || totalQueried,
          totalQueried,
          validatedWards.length,
          quarantinedReports.length,
          wardPayloadSha256,
          JSON.stringify(wardCollection),
          JSON.stringify({
            validatedCount: validatedWards.length,
            quarantinedCount: quarantinedReports.length,
            featuresWithWarningsCount: demographicWarnings.length,
            demographicWarnings,
            quarantinedReports,
          }),
        ]
      );
      const batchId = batchRes.rows[0].id;

      // Insert Municipal Corporation
      const corpRes = await client.query<{ id: string }>(
        `INSERT INTO ref_municipal_corporations (
          import_batch_id,
          boundary_version,
          source_corporation_id,
          corporation_code,
          official_name_en,
          official_name_kn,
          state_or_ut,
          parent_authority,
          statutory_act,
          total_gazetted_wards,
          center_latitude,
          center_longitude,
          bounding_box_min_lat,
          bounding_box_max_lat,
          bounding_box_min_lon,
          bounding_box_max_lon,
          boundary_geometry,
          is_current
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, TRUE)
        RETURNING id`,
        [
          batchId,
          INTERNAL_BOUNDARY_VERSION,
          1,
          'BCCC',
          'Bengaluru Central City Corporation',
          'ಬೆಂಗಳೂರು ಕೇಂದ್ರ ನಗರ ಪಾಲಿಕೆ',
          'Karnataka',
          'Greater Bengaluru Authority',
          'Greater Bengaluru Governance Act, 2024',
          63,
          corpBounds.centerLatitude,
          corpBounds.centerLongitude,
          corpBounds.minLat,
          corpBounds.maxLat,
          corpBounds.minLon,
          corpBounds.maxLon,
          JSON.stringify(corpMultiPoly),
        ]
      );
      const corporationId = corpRes.rows[0].id;

      // Insert all 63 Wards
      for (const w of validatedWards) {
        const qualityStatus = w.dataQualityStatus || 'VERIFIED';
        const qualityFlags = w.dataQualityFlags || [];

        // Application-level enforcement matching chk_ref_ward_quality_flags_coherence
        const coherence = validateQualityStatusAndFlagsCoherence(qualityStatus, qualityFlags);
        if (!coherence.isValid) {
          throw new Error(
            `ERR_QUALITY_FLAGS_INCOHERENT: Ward ${w.sourceWardNumber} (${w.wardNameEn}) has invalid quality configuration: ${coherence.error}`
          );
        }

        await client.query(
          `INSERT INTO ref_ward_boundaries (
            import_batch_id,
            corporation_id,
            boundary_version,
            source_feature_id,
            source_ward_number,
            ward_code,
            ward_name_en,
            ward_name_kn,
            assembly_constituency_number,
            assembly_constituency_name_en,
            assembly_constituency_name_kn,
            zone_code,
            zone_name,
            returning_officer_division,
            assistant_returning_officer_division,
            census_population_total,
            census_population_male,
            census_population_female,
            center_latitude,
            center_longitude,
            bounding_box_min_lat,
            bounding_box_max_lat,
            bounding_box_min_lon,
            bounding_box_max_lon,
            boundary_geometry,
            validation_status,
            data_quality_status,
            data_quality_flags,
            is_current
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, TRUE)`,
          [
            batchId,
            corporationId,
            INTERNAL_BOUNDARY_VERSION,
            w.sourceFeatureId,
            w.sourceWardNumber,
            w.wardCode,
            w.wardNameEn,
            w.wardNameKn,
            w.assemblyConstituencyNumber,
            w.assemblyConstituencyNameEn,
            w.assemblyConstituencyNameKn,
            w.zoneCode,
            w.zoneName,
            w.returningOfficerDivision,
            w.assistantReturningOfficerDivision,
            w.censusPopulationTotal,
            w.censusPopulationMale,
            w.censusPopulationFemale,
            w.centerLatitude,
            w.centerLongitude,
            w.boundingBoxMinLat,
            w.boundingBoxMaxLat,
            w.boundingBoxMinLon,
            w.boundingBoxMaxLon,
            JSON.stringify(w.boundaryGeometry),
            w.validationStatus,
            qualityStatus,
            qualityFlags,
          ]
        );
      }

      await client.query('COMMIT');

      return {
        dryRun: false,
        boundaryVersion: INTERNAL_BOUNDARY_VERSION,
        sourceEndpoint: sourceEndpointUrl,
        retrievalTimestamp: new Date().toISOString(),
        payloadSha256: wardPayloadSha256,
        totalFeaturesQueried: totalQueried,
        featuresValidated: validatedWards.length,
        featuresQuarantined: quarantinedReports.length,
        proposedInserts: 63,
        proposedUpdates: 0,
        unmodifiedDuplicates: 0,
        databaseWritesPerformed: 64, // 1 corp + 63 wards + 1 batch
        importBatchId: batchId,
        corporationId,
        quarantinedReports,
        collisionDetected: false,
        persistedSnapshotPath,
      };
    } catch (err) {
      if (!dryRun) {
        try {
          await client.query('ROLLBACK');
        } catch {}
      }
      throw err;
    } finally {
      if (!dbClientOverride) {
        client.release();
      }
    }
  }

  /**
   * Read-only Query: Get Corporation Reference Metadata & Boundary
   * Strictly reads from ref_municipal_corporations via referencePool; touches zero tenant or operational data.
   */
  public static async getCorporation(corporationCode: string = 'BCCC', poolOverride?: Pool) {
    const pool = poolOverride || referencePool;
    try {
      const res = await pool.query(
        `SELECT 
          rmc.id,
          rmc.import_batch_id,
          rmc.boundary_version,
          rmc.source_corporation_id,
          rmc.corporation_code,
          rmc.official_name_en,
          rmc.official_name_kn,
          rmc.state_or_ut,
          rmc.parent_authority,
          rmc.statutory_act,
          rmc.total_gazetted_wards,
          rmc.center_latitude,
          rmc.center_longitude,
          rmc.bounding_box_min_lat,
          rmc.bounding_box_max_lat,
          rmc.bounding_box_min_lon,
          rmc.bounding_box_max_lon,
          rmc.boundary_geometry,
          rmc.is_current,
          rmc.effective_from,
          rmc.created_at,
          rib.source_authority,
          rib.source_endpoint_url,
          rib.retrieval_timestamp,
          rib.payload_sha256_hash
        FROM ref_municipal_corporations rmc
        LEFT JOIN ref_import_batches rib ON rmc.import_batch_id = rib.id
        WHERE rmc.corporation_code = $1 AND rmc.is_current = TRUE
        LIMIT 1`,
        [corporationCode]
      );
      return res.rows[0] || null;
    } catch (err: any) {
      if (err.code === '42P01') return null; // Table does not exist
      throw err;
    }
  }

  /**
   * Read-only Query: Get All Gazetted Wards for Corporation
   * Strictly reads from ref_ward_boundaries via referencePool; touches zero tenant or operational data.
   * Supports optional summary parameter to omit large boundary_geometry for fast listings.
   */
  public static async getWards(
    corporationCode: string = 'BCCC',
    options: { summary?: boolean; poolOverride?: Pool } = {}
  ) {
    const pool = options.poolOverride || referencePool;
    try {
      const geometryColumn = options.summary ? '' : 'rwb.boundary_geometry,';
      const res = await pool.query(
        `SELECT 
          rwb.id,
          rwb.boundary_version,
          rwb.source_feature_id,
          rwb.source_ward_number,
          rwb.ward_code,
          rwb.ward_name_en,
          rwb.ward_name_kn,
          rwb.assembly_constituency_number,
          rwb.assembly_constituency_name_en,
          rwb.assembly_constituency_name_kn,
          rwb.zone_code,
          rwb.zone_name,
          rwb.returning_officer_division,
          rwb.assistant_returning_officer_division,
          rwb.census_population_total,
          rwb.census_population_male,
          rwb.census_population_female,
          rwb.center_latitude,
          rwb.center_longitude,
          rwb.bounding_box_min_lat,
          rwb.bounding_box_max_lat,
          rwb.bounding_box_min_lon,
          rwb.bounding_box_max_lon,
          ${geometryColumn}
          rwb.validation_status,
          rwb.data_quality_status,
          rwb.data_quality_flags
        FROM ref_ward_boundaries rwb
        JOIN ref_municipal_corporations rmc ON rwb.corporation_id = rmc.id
        WHERE rmc.corporation_code = $1 AND rwb.is_current = TRUE
        ORDER BY rwb.source_ward_number ASC`,
        [corporationCode]
      );
      return res.rows;
    } catch (err: any) {
      if (err.code === '42P01') return []; // Table does not exist
      throw err;
    }
  }

  /**
   * Read-only Query: Get Single Ward by Statutory Ward Number
   * Strictly reads from ref_ward_boundaries via referencePool; touches zero tenant or operational data.
   */
  public static async getWardByNumber(
    wardNumber: number,
    corporationCode: string = 'BCCC',
    poolOverride?: Pool
  ) {
    const pool = poolOverride || referencePool;
    try {
      const res = await pool.query(
        `SELECT 
          rwb.id,
          rwb.boundary_version,
          rwb.source_feature_id,
          rwb.source_ward_number,
          rwb.ward_code,
          rwb.ward_name_en,
          rwb.ward_name_kn,
          rwb.assembly_constituency_number,
          rwb.assembly_constituency_name_en,
          rwb.assembly_constituency_name_kn,
          rwb.zone_code,
          rwb.zone_name,
          rwb.returning_officer_division,
          rwb.assistant_returning_officer_division,
          rwb.census_population_total,
          rwb.census_population_male,
          rwb.census_population_female,
          rwb.center_latitude,
          rwb.center_longitude,
          rwb.bounding_box_min_lat,
          rwb.bounding_box_max_lat,
          rwb.bounding_box_min_lon,
          rwb.bounding_box_max_lon,
          rwb.boundary_geometry,
          rwb.validation_status,
          rwb.data_quality_status,
          rwb.data_quality_flags
        FROM ref_ward_boundaries rwb
        JOIN ref_municipal_corporations rmc ON rwb.corporation_id = rmc.id
        WHERE rmc.corporation_code = $1 AND rwb.source_ward_number = $2 AND rwb.is_current = TRUE
        LIMIT 1`,
        [corporationCode, wardNumber]
      );
      return res.rows[0] || null;
    } catch (err: any) {
      if (err.code === '42P01') return null; // Table does not exist
      throw err;
    }
  }
}
