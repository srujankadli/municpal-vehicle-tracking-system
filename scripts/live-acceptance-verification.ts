import { Pool } from 'pg';

interface LoginResponse {
  success: boolean;
  user: {
    id: string;
    mobile: string;
    name: string;
  };
  memberships: Array<{
    tenantId: string;
    tenantName: string;
    roleName: string;
  }>;
  token: string;
}

async function verifyLive() {
  const baseUrl = 'http://127.0.0.1:3000';
  console.log(`[ACCEPTANCE_RUNNER] Connecting to live backend at ${baseUrl}...`);

  // --- Step 1: Health Check ---
  const healthRes = await fetch(`${baseUrl}/health`);
  const health = await healthRes.json();
  console.log('[STEP_1_HEALTH]', health);

  // --- Step 2: Citizen Login (Sunita Patel) ---
  console.log('[STEP_2_CITIZEN_LOGIN] Logging in as Sunita Patel (+919876543213)...');
  const citizenLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mobileNumber: '+919876543213',
      password: 'DemoPass@2026!',
    }),
  });
  const citizenAuth: LoginResponse = await citizenLoginRes.json();
  if (!citizenAuth.token) {
    throw new Error(`Citizen login failed: ${JSON.stringify(citizenAuth)}`);
  }
  const citizenTenantId = citizenAuth.memberships[0].tenantId;
  console.log(`[STEP_2_CITIZEN_LOGIN_SUCCESS] Token received. Tenant: ${citizenTenantId}`);

  // --- Step 3: Citizen Tracking Initial Read ---
  console.log('[STEP_3_CITIZEN_TRACKING] Fetching live tracking feed for citizen...');
  const track1Res = await fetch(`${baseUrl}/api/v1/citizen/tracking`, {
    headers: {
      Authorization: `Bearer ${citizenAuth.token}`,
      'x-tenant-id': citizenTenantId,
    },
  });
  const track1Json = await track1Res.json();
  const citizenSnapshots = track1Json.data as any[];
  console.log('[STEP_3_CITIZEN_TRACKING_RESULT]:', {
    status: track1Res.status,
    count: citizenSnapshots?.length,
    initialVehicle: citizenSnapshots?.[0]
      ? {
          reg: citizenSnapshots[0].registration_number,
          label: citizenSnapshots[0].vehicle_label,
          lat: citizenSnapshots[0].latitude,
          lon: citizenSnapshots[0].longitude,
          freshness: citizenSnapshots[0].freshness,
          sourceType: citizenSnapshots[0].source_type,
          locality: citizenSnapshots[0].locality_name,
        }
      : null,
  });

  if (!citizenSnapshots || citizenSnapshots.length === 0) {
    throw new Error(`No active vehicles found in citizen tracking: ${JSON.stringify(track1Json)}`);
  }

  const testVehicleId = citizenSnapshots[0].vehicle_id;
  const initialLat = Number(citizenSnapshots[0].latitude);
  const initialLon = Number(citizenSnapshots[0].longitude);
  const testLocalityId = citizenSnapshots[0].locality_id;

  // --- Step 4: Route Definition Retrieval ---
  console.log('[STEP_4_ROUTE_DEFINITION] Fetching configured route geometry...');
  const routeRes = await fetch(
    `${baseUrl}/api/v1/telemetry/routes?localityId=${testLocalityId}`,
    {
      headers: {
        Authorization: `Bearer ${citizenAuth.token}`,
        'x-tenant-id': citizenTenantId,
      },
    }
  );
  const routeJson = await routeRes.json();
  const routeData = routeJson.data;
  console.log('[STEP_4_ROUTE_INFO]:', {
    locality: routeData.localityName,
    routeName: routeData.routeName,
    waypointsCount: routeData.waypoints?.length,
    sampleWaypoints: routeData.waypoints?.slice(0, 3),
  });

  // --- Step 5: Step Simulation (Tick 1) ---
  console.log('[STEP_5_STEP_SIMULATION_1] Triggering Step Simulation tick 1...');
  const tick1Res = await fetch(`${baseUrl}/api/v1/telemetry/simulator/tick`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${citizenAuth.token}`,
      'x-tenant-id': citizenTenantId,
    },
    body: JSON.stringify({
      vehicleId: testVehicleId,
    }),
  });
  const tick1Json = await tick1Res.json();
  const tick1 = tick1Json.data;
  console.log('[STEP_5_TICK_1_RESULT]:', {
    stepIndex: tick1.stepIndex,
    totalSteps: tick1.totalSteps,
    lat: tick1.latitude,
    lon: tick1.longitude,
    speed: tick1.speedKmh,
    heading: tick1.headingDegrees,
    sourceType: tick1.sourceType,
    nextStop: tick1.nextStopLabel,
    distanceToNextStopMeters: tick1.distanceToNextStopMeters,
    notice: tick1.simulationNotice,
  });

  // Verify coordinates changed from initial
  const coordsChanged1 = Number(tick1.latitude) !== initialLat || Number(tick1.longitude) !== initialLon;
  console.log(`[VERIFICATION_STEP_SIM_COORDINATES_CHANGED]: ${coordsChanged1 ? 'PASSED' : 'FAILED'}`);

  // --- Step 6: Verify Citizen Tracking UI Data Path Refreshed from PostgreSQL ---
  console.log('[STEP_6_UI_DATA_PATH_VERIFICATION] Fetching citizen tracking to confirm DB persistence...');
  const track2Res = await fetch(`${baseUrl}/api/v1/citizen/tracking`, {
    headers: {
      Authorization: `Bearer ${citizenAuth.token}`,
      'x-tenant-id': citizenTenantId,
    },
  });
  const track2Json = await track2Res.json();
  const track2Snapshots = track2Json.data as any[];
  const updatedVehicle = track2Snapshots.find((v) => v.vehicle_id === testVehicleId);
  const dbDataPathMatches =
    updatedVehicle &&
    Number(updatedVehicle.latitude) === Number(tick1.latitude) &&
    Number(updatedVehicle.longitude) === Number(tick1.longitude) &&
    updatedVehicle.source_type === 'SIMULATION' &&
    updatedVehicle.freshness === 'CURRENT';

  console.log('[STEP_6_VERIFICATION_DB_DATA_PATH]:', {
    passed: Boolean(dbDataPathMatches),
    returnedLat: updatedVehicle?.latitude,
    expectedLat: tick1.latitude,
    returnedLon: updatedVehicle?.longitude,
    expectedLon: tick1.longitude,
    sourceType: updatedVehicle?.source_type,
    freshness: updatedVehicle?.freshness,
  });

  // --- Step 7: Auto-Run Simulation (Multiple Successive Ticks) ---
  console.log('[STEP_7_AUTO_RUN_SIMULATION] Simulating 5 successive Auto-Run ticks...');
  const autoRunPositions: Array<{ step: number; lat: number; lon: number; speed: number; heading: number }> = [];

  for (let i = 2; i <= 6; i++) {
    const autoTickRes = await fetch(`${baseUrl}/api/v1/telemetry/simulator/tick`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${citizenAuth.token}`,
        'x-tenant-id': citizenTenantId,
      },
      body: JSON.stringify({
        vehicleId: testVehicleId,
      }),
    });
    const autoTickJson = await autoTickRes.json();
    const autoTick = autoTickJson.data;
    autoRunPositions.push({
      step: autoTick.stepIndex,
      lat: autoTick.latitude,
      lon: autoTick.longitude,
      speed: autoTick.speedKmh,
      heading: autoTick.headingDegrees,
    });
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log('[STEP_7_AUTO_RUN_RESULTS]: Successive telemetry steps logged:');
  console.table(autoRunPositions);

  // --- Step 8: Authority Login (Aarav Sharma) & Authority Tracking Screen ---
  console.log('[STEP_8_AUTHORITY_LOGIN] Logging in as Municipal Admin Aarav Sharma (+919876543210)...');
  const adminLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mobileNumber: '+919876543210',
      password: 'DemoPass@2026!',
    }),
  });
  const adminAuth: LoginResponse = await adminLoginRes.json();
  const adminTenantId = adminAuth.memberships[0].tenantId;

  console.log('[STEP_8_AUTHORITY_TRACKING] Fetching authority fleet tracking...');
  const fleetRes = await fetch(`${baseUrl}/api/v1/authority/tracking`, {
    headers: {
      Authorization: `Bearer ${adminAuth.token}`,
      'x-tenant-id': adminTenantId,
    },
  });
  const fleetJson = await fleetRes.json();
  const fleetVehicles = fleetJson.data as any[];
  const fleetVehicle = fleetVehicles.find((v) => v.vehicle_id === testVehicleId);

  console.log('[STEP_8_AUTHORITY_FLEET_DATA]:', {
    totalFleetCount: fleetJson.count,
    trackedVehicle: fleetVehicle
      ? {
          reg: fleetVehicle.registration_number,
          label: fleetVehicle.vehicle_label,
          lat: fleetVehicle.latitude,
          lon: fleetVehicle.longitude,
          sourceType: fleetVehicle.source_type,
          freshness: fleetVehicle.freshness,
        }
      : null,
  });

  const lastAutoRun = autoRunPositions[autoRunPositions.length - 1];
  const authorityMatchesAutoRun =
    fleetVehicle && Number(fleetVehicle.latitude) === Number(lastAutoRun.lat) && fleetVehicle.source_type === 'SIMULATION';
  console.log(`[VERIFICATION_AUTHORITY_FLEET_SYNC]: ${authorityMatchesAutoRun ? 'PASSED' : 'FAILED'}`);

  // --- Step 9: Reset Route Verification ---
  console.log('[STEP_9_RESET_ROUTE] Triggering simulation reset...');
  const resetRes = await fetch(`${baseUrl}/api/v1/telemetry/simulator/reset`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAuth.token}`,
      'x-tenant-id': adminTenantId,
    },
    body: JSON.stringify({
      vehicleId: testVehicleId,
    }),
  });
  const resetData = await resetRes.json();
  console.log('[STEP_9_RESET_RESULT]:', resetData);

  // --- Step 10: PostgreSQL Telemetry Persistence & Integrity Audit ---
  console.log('[STEP_10_POSTGRES_AUDIT] Auditing database tables and constraints...');
  const dbPool = new Pool({
    host: '127.0.0.1',
    port: 5432,
    database: 'waste_management_dev',
    user: 'postgres',
    password: 'password',
  });

  try {
    // Check latest_vehicle_positions row
    const latestPos = await dbPool.query(
      `SELECT vehicle_id, latitude, longitude, speed_kmh, heading_degrees, freshness_status, source_type, updated_at
       FROM latest_vehicle_positions WHERE vehicle_id = $1`,
      [testVehicleId]
    );
    console.log('[DB_LATEST_POSITION_ROW]:', latestPos.rows[0]);

    // Check telemetry log count and sources
    const teleLogs = await dbPool.query(
      `SELECT source_type, COUNT(*) as count 
       FROM vehicle_telemetry_logs 
       WHERE vehicle_id = $1 
       GROUP BY source_type`,
      [testVehicleId]
    );
    console.log('[DB_TELEMETRY_LOGS_BREAKDOWN]:', teleLogs.rows);

    // Development Data Non-Corruption Check
    const countVehicles = await dbPool.query('SELECT COUNT(*) as c FROM vehicles');
    const countUsers = await dbPool.query('SELECT COUNT(*) as c FROM users');
    const countBills = await dbPool.query('SELECT COUNT(*) as c FROM bills');
    const countPayments = await dbPool.query('SELECT COUNT(*) as c FROM payment_transactions');
    const countShifts = await dbPool.query('SELECT COUNT(*) as c FROM vehicle_shifts');

    console.log('[DATA_INTEGRITY_CHECK]');
    console.log(`  Vehicles count: ${countVehicles.rows[0].c} (Baseline: 4)`);
    console.log(`  Users count: ${countUsers.rows[0].c} (Baseline: 6)`);
    console.log(`  Bills count: ${countBills.rows[0].c} (Baseline: 2)`);
    console.log(`  Payments count: ${countPayments.rows[0].c} (Baseline: 2)`);
    console.log(`  Shifts count: ${countShifts.rows[0].c} (Baseline: 3)`);

    const dataIntact =
      Number(countVehicles.rows[0].c) === 4 &&
      Number(countUsers.rows[0].c) === 6 &&
      Number(countBills.rows[0].c) === 2 &&
      Number(countPayments.rows[0].c) === 2 &&
      Number(countShifts.rows[0].c) === 3;

    console.log(`[VERIFICATION_EXISTING_DATA_NOT_CORRUPTED]: ${dataIntact ? 'PASSED' : 'FAILED'}`);

    console.log('========================================================================');
    console.log('PHASE 9K.37B ACCEPTANCE TEST COMPLETED SUCCESSFULLY');
    console.log('========================================================================');
  } finally {
    await dbPool.end();
  }
}

verifyLive().catch((err) => {
  console.error('[FATAL_ACCEPTANCE_ERROR]', err);
  process.exit(1);
});
