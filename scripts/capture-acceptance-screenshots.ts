import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots');

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CdpClient {
  private ws!: WebSocket;
  private id = 0;
  private pending = new Map<number, { resolve: (val: any) => void; reject: (err: any) => void }>();
  private eventHandlers = new Map<string, (params: any) => void>();

  async connect(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(e);
    });

    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) reject(msg.error);
        else resolve(msg.result);
      }
      if (msg.method && this.eventHandlers.has(msg.method)) {
        const handler = this.eventHandlers.get(msg.method)!;
        handler(msg.params);
      }
    };
  }

  onEvent(method: string, handler: (params: any) => void) {
    this.eventHandlers.set(method, handler);
  }

  async send(method: string, params: any = {}): Promise<any> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function run() {
  if (!fs.existsSync(SCREENSHOT_DIR)) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }

  console.log('[SCREENSHOT_RUNNER] Starting headless Chrome with remote debugging on 9222...');
  const chromeProcess = spawn(
    CHROME_PATH,
    [
      '--headless=new',
      '--disable-gpu',
      '--remote-debugging-port=9222',
      '--window-size=1280,950',
      '--user-data-dir=' + path.resolve(process.cwd(), '.tmp_chrome_profile'),
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let versionInfo: any = null;
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json/version');
      if (res.ok) {
        versionInfo = await res.json();
        break;
      }
    } catch {
      await sleep(300);
    }
  }

  if (!versionInfo) {
    throw new Error('Failed to connect to Chrome debugging endpoint on port 9222');
  }

  console.log('[SCREENSHOT_RUNNER] Chrome connected successfully:', versionInfo.Browser);

  try {
    const captureUrl = async (url: string, filename: string, waitMs = 3500) => {
      console.log(`[SCREENSHOT_RUNNER] Navigating to ${url} -> ${filename}...`);
      const targetRes = await fetch('http://127.0.0.1:9222/json/new', { method: 'PUT' });
      const target = await targetRes.json();
      const client = new CdpClient();
      await client.connect(target.webSocketDebuggerUrl);

      let loadFired = false;
      client.onEvent('Page.loadEventFired', () => {
        loadFired = true;
      });

      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 950,
        deviceScaleFactor: 1,
        mobile: false,
      });

      await client.send('Page.navigate', { url });

      // Wait for Page.loadEventFired
      for (let i = 0; i < 30 && !loadFired; i++) {
        await sleep(200);
      }

      // Wait for React to fetch and render
      await sleep(waitMs);

      // Verify DOM content
      const checkRes = await client.send('Runtime.evaluate', {
        expression: 'JSON.stringify({ title: document.title, paths: document.querySelectorAll("path").length, heading: document.querySelector("h1")?.innerText })',
      });
      console.log(`[SCREENSHOT_RUNNER] Page state: ${checkRes?.result?.value}`);

      const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
      const outputPath = path.join(SCREENSHOT_DIR, filename);
      fs.writeFileSync(outputPath, Buffer.from(screenshot.data, 'base64'));
      console.log(`[SCREENSHOT_RUNNER] Saved ${filename} (${fs.statSync(outputPath).size} bytes)`);

      client.close();
      await fetch(`http://127.0.0.1:9222/json/close/${target.id}`);
    };

    // 1. Full Municipal Directory & Map Overview
    await captureUrl(
      'http://127.0.0.1:5173/?tab=bengaluru-reference',
      '01-bengaluru-central-full-directory.png',
      3500
    );

    // 2. Interactive Map Zoom & Centroid Inspection (Ward 53 Rayapuram - the investigated ward)
    await captureUrl(
      'http://127.0.0.1:5173/?tab=bengaluru-reference&ward=53',
      '02-bengaluru-central-interactive-map.png',
      3500
    );

    // 3. Selected Ward Details (Ward 12 Kasturi Nagar)
    await captureUrl(
      'http://127.0.0.1:5173/?tab=bengaluru-reference&ward=12',
      '03-bengaluru-central-selected-ward-detail.png',
      3500
    );

    // 4. Demographic Warning Ward (Ward 3 Vasanth Nagar with arithmetic mismatch alert)
    await captureUrl(
      'http://127.0.0.1:5173/?tab=bengaluru-reference&ward=3&filter=WARNING',
      '04-bengaluru-central-demographic-warning-ward.png',
      3500
    );

    // 5. Existing Dashboard & GPS Simulator (Citizen Portal)
    console.log('[SCREENSHOT_RUNNER] Capturing Citizen Tracking & GPS Simulator...');
    const loginRes = await fetch('http://127.0.0.1:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobileNumber: '+919876543213', password: 'DemoPass@2026!' }),
    });
    const loginData = await loginRes.json();

    const authScript = `
      sessionStorage.setItem('waste_platform_token', JSON.stringify('${loginData.token}'));
      sessionStorage.setItem('waste_platform_user', JSON.stringify(${JSON.stringify(loginData.user)}));
      sessionStorage.setItem('waste_platform_memberships', JSON.stringify(${JSON.stringify(loginData.memberships)}));
      sessionStorage.setItem('waste_platform_active_tenant_id', '${loginData.memberships[0]?.tenantId}');
      window.location.href = 'http://127.0.0.1:5173/?tab=citizen-tracking';
    `;

    const targetRes = await fetch('http://127.0.0.1:9222/json/new?http://127.0.0.1:5173', { method: 'PUT' });
    const target = await targetRes.json();
    const client = new CdpClient();
    await client.connect(target.webSocketDebuggerUrl);

    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 950,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await client.send('Runtime.evaluate', { expression: authScript });
    await sleep(3500);

    const trackingScreenshot = await client.send('Page.captureScreenshot', { format: 'png' });
    const trackingPath = path.join(SCREENSHOT_DIR, '05-existing-dashboard-and-gps-simulator.png');
    fs.writeFileSync(trackingPath, Buffer.from(trackingScreenshot.data, 'base64'));
    console.log(`[SCREENSHOT_RUNNER] Saved 05-existing-dashboard-and-gps-simulator.png (${fs.statSync(trackingPath).size} bytes)`);

    client.close();
    await fetch(`http://127.0.0.1:9222/json/close/${target.id}`);
  } finally {
    chromeProcess.kill('SIGKILL');
    console.log('[SCREENSHOT_RUNNER] Chrome process terminated.');
  }
}

run().catch((err) => {
  console.error('[SCREENSHOT_RUNNER_ERROR]', err);
  process.exit(1);
});
