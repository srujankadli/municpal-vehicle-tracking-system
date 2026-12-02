import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';

const EDGE_PATH = process.env.EDGE_PATH || (process.platform === 'win32'
  ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  : 'msedge');
const TEMP_PROFILE = process.env.EDGE_TEMP_PROFILE || path.join(os.tmpdir(), 'edge_cdp_profile');

interface CDPResponse {
  id: number;
  result?: any;
  error?: any;
  method?: string;
  params?: any;
}

class CDPClient {
  private ws!: WebSocket;
  private id = 0;
  private pending = new Map<number, (res: any) => void>();
  public consoleLogs: string[] = [];
  public networkErrors: string[] = [];

  constructor(private wsUrl: string) {}

  async connect(): Promise<void> {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise<void>((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(e);
    });

    this.ws.onmessage = (event) => {
      const msg: CDPResponse = JSON.parse(event.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const resolve = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        resolve(msg);
      }

      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args?.map((a: any) => a.value || JSON.stringify(a)).join(' ');
        this.consoleLogs.push(`[CONSOLE_${msg.params.type.toUpperCase()}] ${text}`);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.consoleLogs.push(`[EXCEPTION] ${msg.params.exceptionDetails?.text || ''} ${msg.params.exceptionDetails?.exception?.description || ''}`);
      } else if (msg.method === 'Network.responseReceived') {
        const res = msg.params.response;
        if (res.status >= 400) {
          this.networkErrors.push(`[HTTP ${res.status}] ${res.url}`);
        }
      }
    };
  }

  send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve) => {
      const callId = ++this.id;
      this.pending.set(callId, (res) => resolve(res.result));
      this.ws.send(JSON.stringify({ id: callId, method, params }));
    });
  }

  async eval(expression: string): Promise<any> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return res?.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log('[CDP] Starting Headless Edge with remote debugging on port 9222...');
  if (fs.existsSync(TEMP_PROFILE)) {
    try {
      fs.rmSync(TEMP_PROFILE, { recursive: true, force: true });
    } catch {}
  }

  const edgeProcess = spawn(
    EDGE_PATH,
    [
      '--headless=new',
      '--remote-debugging-port=9222',
      `--user-data-dir=${TEMP_PROFILE}`,
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      'http://localhost:5173/',
    ],
    { stdio: 'ignore' }
  );

  let versionInfo: any = null;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json/version');
      if (res.ok) {
        versionInfo = await res.json();
        break;
      }
    } catch {
      await sleep(250);
    }
  }

  if (!versionInfo) {
    edgeProcess.kill();
    throw new Error('Failed to connect to Edge DevTools port 9222.');
  }

  console.log('[CDP] Connected to Edge browser:', versionInfo.Browser);

  // Get target page
  const listRes = await fetch('http://127.0.0.1:9222/json/list');
  const pages = await listRes.json();
  const page = pages.find((p: any) => p.type === 'page');
  if (!page || !page.webSocketDebuggerUrl) {
    edgeProcess.kill();
    throw new Error('No target page found.');
  }

  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.connect();
  console.log('[CDP] WebSocket debugger attached.');

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');

  // Wait for initial page load
  await sleep(1500);

  const initialTitle = await cdp.eval('document.title');
  console.log('[CDP] Initial Page Title:', initialTitle);

  // Navigate to login if on discovery
  console.log('[CDP] Navigating to Login screen...');
  await cdp.eval(`
    (() => {
      const loginBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Sign In') || b.textContent.includes('🔐'));
      if (loginBtn) loginBtn.click();
    })()
  `);
  await sleep(800);

  // Fill credentials for Sunita Patel using the demo button
  console.log('[CDP] Clicking Sunita Patel demo account button...');
  await cdp.eval(`
    (() => {
      const demoBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Sunita Patel'));
      if (demoBtn) demoBtn.click();
    })()
  `);
  await sleep(500);

  console.log('[CDP] Submitting login form...');
  await cdp.eval(`
    (() => {
      const submitBtn = document.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.click();
    })()
  `);

  // Wait for dashboard to load
  await sleep(2000);

  const dashboardText = await cdp.eval('document.body.innerText');
  const loggedIn = dashboardText.includes('Sunita Patel') || dashboardText.includes('Verdant Hills');
  console.log('[CDP] Login successful and on citizen dashboard:', loggedIn);

  // Navigate to "Bills & Pay" tab
  console.log('[CDP] Clicking on Bills & Pay tab...');
  await cdp.eval(`
    (() => {
      const billsTab = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Bills & Pay') || b.textContent.includes('💳'));
      if (billsTab) billsTab.click();
    })()
  `);
  await sleep(1500);

  // Inspect Bills Screen DOM
  const billsScreenHTML = await cdp.eval(`
    (() => {
      const table = document.querySelector('table');
      return table ? table.innerText : 'NO_TABLE_FOUND';
    })()
  `);
  console.log('\n================== BILLS TABLE RENDERED TEXT ==================');
  console.log(billsScreenHTML);
  console.log('=================================================================\n');

  // Check if Collection Details appears in the table
  const hasCollectionDetailsInTable = billsScreenHTML.includes('Collection Details');
  const hasDriverNameInTable = billsScreenHTML.includes('Ramesh Kumar');
  const hasRouteInTable = billsScreenHTML.includes('Pine Grove');
  const hasVehicleInTable = billsScreenHTML.includes('Tipper Truck');
  const hasFallbackInTable = billsScreenHTML.includes('Driver assignment not available');

  console.log('[CDP] Bills Table Assessment:');
  console.log('  - Has "Collection Details" badge:', hasCollectionDetailsInTable);
  console.log('  - Has Driver "Ramesh Kumar":', hasDriverNameInTable);
  console.log('  - Has Route "Pine Grove":', hasRouteInTable);
  console.log('  - Has Vehicle "Tipper Truck":', hasVehicleInTable);
  console.log('  - Has Fallback "Driver assignment not available":', hasFallbackInTable);

  // Now click on "Pay ₹150.00" button to open the Payment Modal
  console.log('\n[CDP] Opening Payment Review Modal...');
  await cdp.eval(`
    (() => {
      const payBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Pay ₹'));
      if (payBtn) payBtn.click();
    })()
  `);
  await sleep(800);

  const modalText = await cdp.eval(`
    (() => {
      const modal = document.querySelector('.modal-body') || document.querySelector('.modal-content') || document.querySelector('[role="dialog"]');
      return modal ? modal.innerText : document.body.innerText;
    })()
  `);

  console.log('\n================== PAYMENT MODAL RENDERED TEXT ==================');
  console.log(modalText);
  console.log('=================================================================\n');

  const hasCollectionInModal = modalText.includes('Collection Details');
  const hasDriverInModal = modalText.includes('Ramesh Kumar');
  console.log('[CDP] Payment Modal Assessment:');
  console.log('  - Has "Collection Details":', hasCollectionInModal);
  console.log('  - Has Driver "Ramesh Kumar":', hasDriverInModal);

  // Close modal
  await cdp.eval(`
    (() => {
      const closeBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Cancel') || b.textContent.includes('✕'));
      if (closeBtn) closeBtn.click();
    })()
  `);
  await sleep(500);

  // Navigate to "Receipts" (Payment History) tab
  console.log('\n[CDP] Navigating to Receipts / Payment History tab...');
  await cdp.eval(`
    (() => {
      const receiptsTab = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Receipts') || b.textContent.includes('📄 Receipts'));
      if (receiptsTab) receiptsTab.click();
    })()
  `);
  await sleep(1500);

  const historyScreenHTML = await cdp.eval(`
    (() => {
      const table = document.querySelector('table');
      return table ? table.innerText : document.body.innerText;
    })()
  `);

  console.log('\n================== PAYMENT HISTORY RENDERED TEXT ==================');
  console.log(historyScreenHTML);
  console.log('=================================================================\n');

  const hasCollectionInHistory = historyScreenHTML.includes('Collection Details');
  const hasDriverInHistory = historyScreenHTML.includes('Ramesh Kumar');
  console.log('[CDP] Payment History Table Assessment:');
  console.log('  - Has "Collection Details":', hasCollectionInHistory);
  console.log('  - Has Driver "Ramesh Kumar":', hasDriverInHistory);

  // Now click on "View Receipt" button to open Official Municipal Receipt Modal
  console.log('\n[CDP] Clicking "View Receipt" button...');
  await cdp.eval(`
    (() => {
      const viewBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('View Receipt'));
      if (viewBtn) viewBtn.click();
    })()
  `);
  await sleep(800);

  const receiptModalText = await cdp.eval(`
    (() => {
      const modal = document.querySelector('.modal-body') || document.querySelector('.modal-content') || document.querySelector('[role="dialog"]');
      return modal ? modal.innerText : document.body.innerText;
    })()
  `);

  console.log('\n================== RECEIPT MODAL RENDERED TEXT ==================');
  console.log(receiptModalText);
  console.log('=================================================================\n');

  const hasCollectionInReceipt = receiptModalText.includes('Collection Details');
  const hasDriverInReceipt = receiptModalText.includes('Ramesh Kumar');
  console.log('[CDP] Receipt Modal Assessment:');
  console.log('  - Has "Collection Details":', hasCollectionInReceipt);
  console.log('  - Has Driver "Ramesh Kumar":', hasDriverInReceipt);

  if (cdp.consoleLogs.length > 0) {
    console.log('\n[CDP] Console Logs Captured:');
    cdp.consoleLogs.forEach(l => console.log('  ', l));
  }
  if (cdp.networkErrors.length > 0) {
    console.log('\n[CDP] Network Errors Captured:');
    cdp.networkErrors.forEach(e => console.log('  ', e));
  }

  cdp.close();
  edgeProcess.kill();
  console.log('\n[CDP] Verification execution complete.');
}

main().catch((err) => {
  console.error('[CDP_ERROR]', err);
  process.exit(1);
});
