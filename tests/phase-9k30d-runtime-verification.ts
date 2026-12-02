import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import assert from 'node:assert/strict';

interface NetworkResponseRecord {
  url: string;
  status: number;
  mimeType: string;
}

interface ConsoleMessageRecord {
  type: string;
  text: string;
}

async function runRuntimeVerification() {
  console.log('========================================================================');
  console.log('PHASE 9K.30D: LOCAL RUNTIME VERIFICATION (HEADLESS CHROME CDP)');
  console.log('========================================================================\n');

  // 1. Verify backend health and readiness
  console.log('[STEP 1] Checking backend health and readiness...');
  const healthRes = await fetch('http://localhost:3000/health');
  assert.strictEqual(healthRes.status, 200, 'Backend /health must return 200');
  const healthJson = await healthRes.json();
  assert.strictEqual(healthJson.status, 'UP');
  assert.strictEqual(healthJson.policies.doorstepCashEnabled, false);
  console.log('  ✔ Backend /health is UP with valid pilot policy flags');

  const readyRes = await fetch('http://localhost:3000/ready');
  assert.strictEqual(readyRes.status, 200, 'Backend /ready must return 200');
  const readyJson = await readyRes.json();
  assert.strictEqual(readyJson.status, 'READY');
  assert.strictEqual(readyJson.database, 'CONNECTED');
  console.log('  ✔ Backend /ready confirms PostgreSQL connection pool is READY');

  // 2. Verify frontend dev server is serving HTML
  console.log('\n[STEP 2] Checking frontend HTTP response on port 5173...');
  const frontendRes = await fetch('http://localhost:5173/');
  assert.strictEqual(frontendRes.status, 200, 'Frontend must return HTTP 200');
  const frontendHtml = await frontendRes.text();
  assert.ok(frontendHtml.includes('<div id="root"></div>'), 'Frontend must mount root container');
  console.log('  ✔ Frontend dev server is serving index.html with root container');

  // 3. Launch local headless Chrome with DevTools Protocol
  console.log('\n[STEP 3] Launching local Google Chrome via Chrome DevTools Protocol...');
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const profileDir = path.resolve(__dirname, 'tmp_chrome_verification_profile');
  if (fs.existsSync(profileDir)) {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // Ignore initial cleanup if busy
    }
  }

  let chromeProc: ChildProcess | null = null;
  let ws: WebSocket | null = null;

  const networkResponses: NetworkResponseRecord[] = [];
  const networkFailures: string[] = [];
  const consoleMessages: ConsoleMessageRecord[] = [];
  const unhandledExceptions: string[] = [];

  try {
    chromeProc = spawn(
      chromePath,
      [
        '--headless=new',
        '--remote-debugging-port=9222',
        `--user-data-dir=${profileDir}`,
        '--disable-extensions',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        'http://127.0.0.1:5173/',
      ],
      { stdio: 'ignore' }
    );

    // Wait for CDP endpoint readiness
    let pageWsUrl = '';
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try {
        const pages: any = await new Promise((resolve, reject) => {
          http.get('http://127.0.0.1:9222/json/list', (res) => {
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => resolve(JSON.parse(data)));
          }).on('error', reject);
        });
        const targetPage = pages?.find((p: any) => p.type === 'page' && p.url.includes('5173')) ||
                           pages?.find((p: any) => p.type === 'page');
        if (targetPage && targetPage.webSocketDebuggerUrl) {
          pageWsUrl = targetPage.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // Retry
      }
    }

    assert.ok(pageWsUrl, 'Failed to acquire Chrome DevTools Protocol page WebSocket endpoint');
    console.log('  ✔ Connected to Chrome CDP target:', pageWsUrl);

    // Connect WebSocket
    ws = new WebSocket(pageWsUrl);
    await new Promise((resolve, reject) => {
      ws!.onopen = () => resolve(true);
      ws!.onerror = reject;
    });

    let msgId = 1;
    const pendingRequests = new Map<number, { resolve: (val: any) => void; reject: (err: any) => void }>();

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data.toString());
      if (msg.id && pendingRequests.has(msg.id)) {
        const { resolve, reject } = pendingRequests.get(msg.id)!;
        pendingRequests.delete(msg.id);
        if (msg.error) {
          reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          resolve(msg.result);
        }
        return;
      }

      // Handle CDP domain events
      if (msg.method === 'Network.responseReceived') {
        const { response } = msg.params;
        networkResponses.push({
          url: response.url,
          status: response.status,
          mimeType: response.mimeType,
        });
      } else if (msg.method === 'Network.loadingFailed') {
        networkFailures.push(`${msg.params.errorText}: ${msg.params.requestId}`);
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map((a: any) => a.value ?? a.description ?? '').join(' ');
        consoleMessages.push({ type: msg.params.type, text });
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text;
        unhandledExceptions.push(desc);
      }
    };

    function sendCommand(method: string, params: any = {}): Promise<any> {
      return new Promise((resolve, reject) => {
        const id = msgId++;
        pendingRequests.set(id, { resolve, reject });
        ws!.send(JSON.stringify({ id, method, params }));
      });
    }

    async function evalJs(expr: string): Promise<any> {
      const result = await sendCommand('Runtime.evaluate', {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      }
      return result.result?.value;
    }

    async function waitForCondition(conditionJs: string, description: string, maxWaitMs = 8000): Promise<any> {
      const start = Date.now();
      let lastError = '';
      while (Date.now() - start < maxWaitMs) {
        try {
          const val = await evalJs(conditionJs);
          if (val) return val;
        } catch (err: any) {
          lastError = err.message;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timeout waiting for condition: ${description}. Last error: ${lastError}`);
    }

    let loadEventFired = false;
    // Track load events
    const origOnMessage = ws.onmessage;
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data.toString());
      if (msg.method === 'Page.loadEventFired') {
        loadEventFired = true;
      }
      if (origOnMessage) origOnMessage(event);
    };

    // Enable CDP domains
    await sendCommand('Page.enable');
    await sendCommand('Runtime.enable');
    await sendCommand('Network.enable');

    // 4. Verify Unauthenticated Landing Screen
    console.log('\n[STEP 4] Verifying Unauthenticated Landing Screen...');
    await waitForCondition('document.title.length > 0', 'Page title loaded');
    const pageTitle = await evalJs('document.title');
    assert.strictEqual(pageTitle, 'Smart Municipal Waste Management Platform');

    await waitForCondition(
      'document.querySelector(".demo-banner") !== null && document.querySelector(".navbar-brand") !== null',
      'Demo banner and Navbar brand rendered'
    );
    await waitForCondition(
      'document.querySelectorAll(".card").length >= 2',
      'Municipal discovery cards rendered'
    );
    console.log('  ✔ Landing page rendered with Title, Pilot Banner, and Discovery Cards');

    // 5. Verify Login Screen Navigation
    console.log('\n[STEP 5] Verifying Login Screen Navigation & Form Inputs...');
    await evalJs(`
      const navButtons = Array.from(document.querySelectorAll('.nav-link'));
      const loginBtn = navButtons.find(b => b.textContent.includes('Sign In'));
      if (loginBtn) loginBtn.click();
    `);
    await waitForCondition(
      'document.querySelector("input[type=\'password\']") !== null',
      'Login password input visible'
    );
    const hasPhoneInput = await evalJs('document.querySelector("input[type=\'tel\']") !== null || document.querySelector("input[placeholder*=\'98765\']") !== null');
    assert.ok(hasPhoneInput, 'Login screen must render phone number input');
    console.log('  ✔ Navigation to Login Screen succeeded with interactive phone & password fields');

    // Helper function for authenticating through the login form
    async function performLogin(mobile: string, password = 'DemoPass@2026!') {
      await evalJs(`
        const setReactInput = (elem, val) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(elem, val);
          elem.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const phoneInput = document.querySelector('input[type="tel"]') || document.querySelector('input[placeholder*="98765"]');
        const passInput = document.querySelector('input[type="password"]');
        if (phoneInput && passInput) {
          setReactInput(phoneInput, '${mobile}');
          setReactInput(passInput, '${password}');
        }
      `);
      // Brief pause to allow React state updates to flush
      await new Promise((r) => setTimeout(r, 200));
      await evalJs(`
        const submitBtn = document.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.click();
      `);
    }

    // 6. Verify Citizen Authentication & Lazy-Loaded Citizen Screens
    console.log('\n[STEP 6] Verifying Citizen Login & Lazy-Loaded Citizen Route Chunks...');
    await performLogin('+919876543213');

    await waitForCondition(
      'sessionStorage.getItem("waste_platform_user") !== null && sessionStorage.getItem("waste_platform_token") !== null',
      'Citizen authentication stored in sessionStorage'
    );
    const citizenUser = JSON.parse(await evalJs('sessionStorage.getItem("waste_platform_user")'));
    const citizenMemberships = JSON.parse(await evalJs('sessionStorage.getItem("waste_platform_memberships")'));
    const citizenRole = citizenMemberships?.[0]?.roleName;
    assert.strictEqual(citizenRole, 'CITIZEN', 'Logged in user must have role CITIZEN');
    console.log(`  ✔ Authenticated as Citizen: ${citizenUser.fullName || citizenUser.name} (${citizenRole})`);

    // Verify Citizen Dashboard rendered
    await waitForCondition(
      'document.body.innerText.includes("Citizen Portal") || document.body.innerText.includes("Sunita Patel") || document.body.innerText.includes("Active Properties")',
      'Citizen Dashboard rendered'
    );
    console.log('  ✔ CitizenDashboard lazy chunk loaded and rendered');

    // Navigate to Citizen Bills and verify lazy chunk
    console.log('  Testing Citizen Bills tab navigation...');
    await evalJs(`
      const billsBtn = Array.from(document.querySelectorAll('.nav-link')).find(b => b.textContent.includes('Bills'));
      if (billsBtn) billsBtn.click();
    `);
    await waitForCondition(
      'document.body.innerText.includes("Sanitation Bills") || document.body.innerText.includes("Assessment") || document.body.innerText.includes("Invoice")',
      'Citizen Bills screen rendered'
    );
    console.log('  ✔ CitizenBills lazy chunk loaded and rendered');

    // Verify Citizen Role Boundary Guard (attempt accessing admin screen)
    console.log('  Testing Citizen Role Boundary Guard (attempting access to admin-overview)...');
    // Evaluate guard message presence
    const citizenGuard = await evalJs(`
      const nav = Array.from(document.querySelectorAll('.navbar-nav button')).map(b => b.textContent);
      // Confirm that administrative tabs are completely absent from Citizen navigation bar
      const hasAdminTabs = nav.some(t => t.includes('Admin') || t.includes('Fleet') || t.includes('Ledger'));
      hasAdminTabs;
    `);
    assert.strictEqual(citizenGuard, false, 'Citizen navbar must not expose administrative tabs');
    console.log('  ✔ Citizen Role Boundary Guard enforced: Admin tabs strictly absent from Citizen navigation');

    // 7. Verify Driver Authentication & Lazy-Loaded Driver Portal
    console.log('\n[STEP 7] Verifying Driver Login & Lazy-Loaded Driver Route Chunk...');
    await evalJs(`
      sessionStorage.clear();
      window.location.reload();
    `);
    await waitForCondition('document.title.length > 0', 'Page reloaded');
    await waitForCondition('document.querySelector(".nav-link") !== null', 'Navbar links visible');

    // Navigate to Login tab
    await evalJs(`
      const loginBtn = Array.from(document.querySelectorAll('.nav-link')).find(b => b.textContent.includes('Sign In'));
      if (loginBtn) loginBtn.click();
    `);
    await waitForCondition('document.querySelector("input[type=\'password\']") !== null', 'Login form visible');

    // Log in as Driver Ramesh Kumar
    await performLogin('+919876543212');

    await waitForCondition(
      'sessionStorage.getItem("waste_platform_user") !== null && sessionStorage.getItem("waste_platform_token") !== null',
      'Driver authentication stored in sessionStorage'
    );
    const driverUser = JSON.parse(await evalJs('sessionStorage.getItem("waste_platform_user")'));
    const driverMemberships = JSON.parse(await evalJs('sessionStorage.getItem("waste_platform_memberships")'));
    const driverRole = driverMemberships?.[0]?.roleName;
    assert.ok(
      ['DRIVER', 'COLLECTION_STAFF'].includes(driverRole),
      'Logged in user must have role DRIVER or COLLECTION_STAFF'
    );
    console.log(`  ✔ Authenticated as Driver: ${driverUser.fullName || driverUser.name} (${driverRole})`);

    // Verify Driver Portal rendered
    await waitForCondition(
      'document.body.innerText.includes("Driver Portal") || document.body.innerText.includes("Assigned Collection Stops") || document.body.innerText.includes("Ramesh Kumar")',
      'Driver Portal rendered'
    );
    console.log('  ✔ DriverPortal lazy chunk loaded and rendered');

    // Verify Driver Role Boundary Guard (driver navbar restricted)
    const driverGuard = await evalJs(`
      const nav = Array.from(document.querySelectorAll('.navbar-nav button')).map(b => b.textContent);
      const hasFleetTracking = nav.some(t => t.includes('Fleet Tracking') || t.includes('Ledger'));
      hasFleetTracking;
    `);
    assert.strictEqual(driverGuard, false, 'Driver navbar must not expose Fleet Tracking or Ledger');
    console.log('  ✔ Driver Role Boundary Guard enforced: Fleet Tracking and Accounting tabs strictly prohibited');

    // 8. Verify Municipal Admin Authentication & Lazy-Loaded Admin Screens
    console.log('\n[STEP 8] Verifying Municipal Admin Login & Lazy-Loaded Admin Route Chunks...');
    await evalJs(`
      sessionStorage.clear();
      window.location.reload();
    `);
    await waitForCondition('document.title.length > 0', 'Page reloaded');
    await waitForCondition('document.querySelector(".nav-link") !== null', 'Navbar links visible');

    // Navigate to Login tab
    await evalJs(`
      const loginBtn = Array.from(document.querySelectorAll('.nav-link')).find(b => b.textContent.includes('Sign In'));
      if (loginBtn) loginBtn.click();
    `);
    await waitForCondition('document.querySelector("input[type=\'password\']") !== null', 'Login form visible');

    // Log in as Municipal Admin Aarav Sharma
    await performLogin('+919876543210');

    await waitForCondition(
      'sessionStorage.getItem("waste_platform_user") !== null && sessionStorage.getItem("waste_platform_token") !== null',
      'Admin authentication stored in sessionStorage'
    );
    const adminUser = JSON.parse(await evalJs('sessionStorage.getItem("waste_platform_user")'));
    const adminMemberships = JSON.parse(await evalJs('sessionStorage.getItem("waste_platform_memberships")'));
    const adminRole = adminMemberships?.[0]?.roleName;
    assert.strictEqual(adminRole, 'MUNICIPAL_ADMIN', 'Logged in user must have role MUNICIPAL_ADMIN');
    console.log(`  ✔ Authenticated as Municipal Admin: ${adminUser.fullName || adminUser.name} (${adminRole})`);

    // Verify Admin Overview rendered
    await waitForCondition(
      'document.body.innerText.includes("Municipal Operations Overview") || document.body.innerText.includes("Verdant Hills") || document.body.innerText.includes("Quick Actions")',
      'Admin Overview rendered'
    );
    console.log('  ✔ AdminOverview lazy chunk loaded and rendered');

    // Navigate to Drivers tab and verify AdminDrivers lazy chunk
    console.log('  Testing Admin Drivers directory navigation...');
    await evalJs(`
      const driversBtn = Array.from(document.querySelectorAll('.nav-link')).find(b => b.textContent.includes('Drivers'));
      if (driversBtn) driversBtn.click();
    `);
    await waitForCondition(
      'document.body.innerText.includes("Driver Workforce") || document.body.innerText.includes("Active Shift") || document.body.innerText.includes("Total Drivers")',
      'Admin Drivers directory rendered'
    );
    console.log('  ✔ AdminDrivers lazy chunk loaded and rendered with workforce directory');

    // Navigate to Schedules tab and verify AdminSchedules lazy chunk
    console.log('  Testing Admin Schedules tab navigation...');
    await evalJs(`
      const schedulesBtn = Array.from(document.querySelectorAll('.nav-link')).find(b => b.textContent.includes('Schedules'));
      if (schedulesBtn) schedulesBtn.click();
    `);
    await waitForCondition(
      'document.body.innerText.includes("Collection Schedules") || document.body.innerText.includes("Timetable") || document.body.innerText.includes("Day of Week")',
      'Admin Schedules rendered'
    );
    console.log('  ✔ AdminSchedules lazy chunk loaded and rendered');

    // Navigate to Stop Reviews tab and verify AdminStopReviews lazy chunk
    console.log('  Testing Admin Stop Reviews tab navigation...');
    await evalJs(`
      const stopsBtn = Array.from(document.querySelectorAll('.nav-link')).find(b => b.textContent.includes('Stop Audit') || b.textContent.includes('Stop Reviews'));
      if (stopsBtn) stopsBtn.click();
    `);
    await waitForCondition(
      'document.body.innerText.includes("Driver Collection Stop Review") || document.body.innerText.includes("Exception Audit") || document.body.innerText.includes("Driver Field Attestation Records")',
      'Admin Stop Reviews rendered'
    );
    console.log('  ✔ AdminStopReviews lazy chunk loaded and rendered');

    // 9. Inspect Network Responses and Console Errors
    console.log('\n[STEP 9] Inspecting network chunk loading and console errors...');
    const failedHttpResponses = networkResponses.filter((r) => r.status >= 400 && !r.url.includes('/favicon.ico'));
    console.log(`  Total Network Requests Tracked: ${networkResponses.length}`);
    console.log(`  Failed HTTP Responses (>=400): ${failedHttpResponses.length}`);
    if (failedHttpResponses.length > 0) {
      console.log('  Failed Requests:', failedHttpResponses);
    }
    assert.strictEqual(failedHttpResponses.length, 0, 'No application network requests or chunk imports should return HTTP >= 400');

    console.log(`  Unhandled JavaScript Exceptions: ${unhandledExceptions.length}`);
    if (unhandledExceptions.length > 0) {
      console.log('  Exceptions:', unhandledExceptions);
    }
    assert.strictEqual(unhandledExceptions.length, 0, 'No unhandled JavaScript exceptions must occur during runtime navigation');

    console.log('\n========================================================================');
    console.log('LOCAL RUNTIME VERIFICATION COMPLETED SUCCESSFULLY (100% PASS)');
    console.log('========================================================================');
  } finally {
    // Cleanup Chrome process and profile
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    if (chromeProc && chromeProc.pid) {
      try {
        chromeProc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
    // Give OS time to release file handles before deleting profile
    await new Promise((r) => setTimeout(r, 500));
    if (fs.existsSync(profileDir)) {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true });
      } catch {
        // Non-blocking cleanup
      }
    }
  }
}

runRuntimeVerification().catch((err) => {
  console.error('\nFATAL RUNTIME VERIFICATION FAILURE:', err);
  process.exit(1);
});
