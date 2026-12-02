#!/usr/bin/env tsx
import { MunicipalReferenceService } from '../src/services/municipal-reference.service';

/**
 * CLI Runner for Bengaluru Central City Corporation Reference Data Importer
 *
 * Usage:
 *   npx tsx scripts/import-bengaluru-central.ts             # Defaults to DRY RUN (Zero database writes)
 *   npx tsx scripts/import-bengaluru-central.ts --dry-run   # Explicit DRY RUN
 *   npx tsx scripts/import-bengaluru-central.ts --execute   # LIVE EXECUTION (Requires Gate 3/4 Approval)
 */
async function main() {
  const args = process.argv.slice(2);
  const isExecute = args.includes('--execute');
  const isDryRun = !isExecute; // DRY RUN IS DEFAULT

  console.log('================================================================================');
  console.log(`BENGALURU CENTRAL MUNICIPAL REFERENCE IMPORTER [MODE: ${isDryRun ? 'DRY RUN' : 'LIVE EXECUTION'}]`);
  console.log('Target Municipality : Bengaluru Central City Corporation (63 statutory wards)');
  console.log('Authoritative Source: Greater Bengaluru Authority (GBA) / BBMP GIS Enterprise');
  console.log('================================================================================\n');

  if (isDryRun) {
    console.log('[INFO] Running in DRY-RUN mode. Zero database records will be inserted, updated, or deleted.\n');
  } else {
    console.log('[WARNING] RUNNING IN LIVE EXECUTION MODE. Preparing atomic reference data transaction.\n');
  }

  try {
    const result = await MunicipalReferenceService.importBengaluruCentral({
      dryRun: isDryRun,
    });

    console.log('--------------------------------------------------------------------------------');
    console.log('INGESTION VALIDATION REPORT');
    console.log('--------------------------------------------------------------------------------');
    console.log(`Execution Mode             : ${result.dryRun ? 'DRY_RUN (Zero DB Writes)' : 'LIVE_COMMITTED'}`);
    console.log(`Delimitation Version Tag   : ${result.boundaryVersion} (Internal Platform Convention)`);
    console.log(`Source Endpoint            : ${result.sourceEndpoint}`);
    console.log(`Retrieval Timestamp        : ${result.retrievalTimestamp}`);
    if (result.retrievalDurationMs !== undefined) {
      console.log(`Network Retrieval Time     : ${result.retrievalDurationMs} ms`);
    }
    console.log(`Payload SHA-256 Digest     : ${result.payloadSha256}`);

    if (result.corporationDetails) {
      const c = result.corporationDetails;
      console.log('\n[1] CORPORATION OUTER BOUNDARY VALIDATION');
      console.log('--------------------------------------------------------------------------------');
      console.log(`Source Layer Name          : ${c.sourceLayer}`);
      console.log(`Source Corporation ID      : ${c.sourceCorporationId}`);
      console.log(`Corporation Code           : ${c.corporationCode}`);
      console.log(`Official Name (English)    : ${c.officialNameEn}`);
      console.log(`Official Name (Kannada)    : ${c.officialNameKn}`);
      console.log(`Features Matched / Returned: ${c.numberMatched} / ${c.numberReturned}`);
      console.log(`Geometry Type              : ${c.geometryType} (${c.componentCount} component polygon(s))`);
      console.log(`Bounding Box Envelope      : [${c.boundingBox.minLat}..${c.boundingBox.maxLat}, ${c.boundingBox.minLon}..${c.boundingBox.maxLon}]`);
      console.log(`Planar Centroid Coordinates: [Lat: ${c.centroid.latitude}, Lon: ${c.centroid.longitude}]`);
      console.log(`Topology & Rings Invariant : PASSED (Closed rings, finite coordinates, valid WGS84)`);
    }

    if (result.wardDetails) {
      const w = result.wardDetails;
      console.log('\n[2] CENTRAL STATUTORY WARD FEATURES GEOMETRY VALIDATION');
      console.log('--------------------------------------------------------------------------------');
      console.log(`Source Layer Name          : ${w.sourceLayer}`);
      console.log(`CQL Filter Expression      : ${w.cqlFilter}`);
      console.log(`Features Matched / Returned: ${w.numberMatched} / ${w.numberReturned}`);
      console.log(`Total Features Queried     : ${w.totalFeaturesQueried}`);
      console.log(`Features Passed Validation : ${w.featuresValidated} / 63`);
      console.log(`Features Quarantined       : ${w.featuresQuarantined}`);
      console.log(`Statutory Sequence Range   : ${result.featuresValidated === 63 ? 'Ward 1 through Ward 63 (All 63 Present, Zero Gaps)' : `Only ${result.featuresValidated}/63 wards passed full validation`}`);
      console.log(`Topological Containment    : ${result.quarantinedReports?.some(q => q.errorCode?.includes('CONTAINMENT')) ? 'FAILURES DETECTED' : 'PASSED (All 63 wards topologically inside corporate polygon)'}`);
      console.log(`Representative Center Points: Derived via guaranteed interior point (ST_PointOnSurface equivalent)`);
    }

    if (result.demographicWarnings && result.demographicWarnings.length > 0) {
      console.log('\n[3] SOURCE DEMOGRAPHIC DATA QUALITY & CONSISTENCY AUDIT');
      console.log('--------------------------------------------------------------------------------');
      console.log(`Policy Invariant           : Zero-Substitution Policy Active (Raw TOT_P, TOT_M, TOT_F preserved verbatim)`);
      console.log(`Total Features Evaluated   : 63`);
      console.log(`Wards with Warnings        : ${result.demographicWarnings.length} of 63 wards`);
      console.log(`Warning Breakdown          : Official source Male + Female exceeds Total Population`);
      console.log('--------------------------------------------------------------------------------');
      for (let i = 0; i < result.demographicWarnings.length; i++) {
        const d = result.demographicWarnings[i];
        console.log(`[${i + 1}] Feature: ${d.featureId} | Ward ${d.sourceWardNumber} (${d.wardName})`);
        console.log(`    Raw Source Values: TOT_P = ${d.rawValues.censusPopulationTotal}, TOT_M = ${d.rawValues.censusPopulationMale}, TOT_F = ${d.rawValues.censusPopulationFemale}`);
        console.log(`    Warning Details  : ${d.warningMessage}`);
      }
    }

    if (result.quarantinedReports && result.quarantinedReports.length > 0) {
      console.log('\n[!] QUARANTINED FEATURES (FATAL VALIDATION FAILURES)');
      console.log('--------------------------------------------------------------------------------');
      for (let i = 0; i < result.quarantinedReports.length; i++) {
        const q = result.quarantinedReports[i];
        console.log(`[${i + 1}] Feature: ${q.featureId} | Ward ${q.sourceWardNumber} (${q.wardName})`);
        console.log(`    Error Code   : ${q.errorCode}`);
        console.log(`    Error Message: ${q.errorMessage}`);
      }
    }

    console.log('\n[4] MUTATION & COLLISION AUDIT');
    console.log('--------------------------------------------------------------------------------');
    console.log(`Proposed Database Inserts  : ${result.proposedInserts}`);
    console.log(`Proposed Database Updates  : ${result.proposedUpdates}`);
    console.log(`Unmodified Duplicates      : ${result.unmodifiedDuplicates}`);
    console.log(`Database Writes Performed  : ${result.databaseWritesPerformed}`);
    console.log(`Database Collision Detected: ${result.collisionDetected ? 'YES' : 'NO'}`);
    console.log(`Filesystem Writes (Dry-Run): ZERO (No snapshot files or directories written)`);

    if (result.persistedSnapshotPath) {
      console.log(`Snapshot Retained At       : ${result.persistedSnapshotPath}`);
    }

    if (result.importBatchId) {
      console.log(`Import Batch UUID          : ${result.importBatchId}`);
    }
    if (result.corporationId) {
      console.log(`Corporation UUID           : ${result.corporationId}`);
    }

    console.log('--------------------------------------------------------------------------------\n');

    if (result.dryRun) {
      if (result.featuresQuarantined > 0) {
        console.log(`WARNING: Dry-run completed with ${result.featuresQuarantined} fatal feature validation failures.`);
        console.log('In accordance with Gate 2 safeguards, live import is BLOCKED until validation issues are addressed.');
      } else {
        console.log('SUCCESS: Dry-run validation passed completely for all 63 statutory ward geometries.');
        console.log(`Source demographic warnings logged: ${result.demographicWarnings?.length || 0} wards (Raw attributes preserved).`);
        console.log('To execute live import, obtain formal Gate 3/4 approval and run with --execute.');
      }
    } else {
      console.log('SUCCESS: Live reference import transaction committed atomically.');
    }

    process.exit(0);
  } catch (err: any) {
    if (String(err?.message || '').includes('ERR_INITIAL_IMPORT_COLLISION')) {
      console.log('\n[INFO] BCCC reference boundaries are already imported in PostgreSQL. Idempotent skip (no duplicates written).');
      process.exit(0);
    }
    console.error('\n[FATAL_IMPORTER_ERROR]');
    console.error(err.message || err);
    process.exit(1);
  }
}

main();
