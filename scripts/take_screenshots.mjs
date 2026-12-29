import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';

const PORT = Number(process.env.OMNI_CDP_PORT || 9222);
const RAW_APP_URL = process.env.OMNI_APP_URL || 'http://127.0.0.1:8787';
const OUTPUT_DIR = path.resolve(process.env.OMNI_SCREENSHOT_DIR || path.join('docs', 'images'));
const ALLOW_REMOTE = process.env.OMNI_ALLOW_REMOTE_SCREENSHOT_URL === '1';
const USE_NO_SANDBOX =
  process.env.OMNI_CHROME_NO_SANDBOX === '1' || (typeof process.getuid === 'function' && process.getuid() === 0);

function validateAppUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported OMNI_APP_URL protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (!isLocal && !ALLOW_REMOTE) {
    throw new Error(
      `Refusing to capture non-local URL (${rawUrl}). Set OMNI_ALLOW_REMOTE_SCREENSHOT_URL=1 to override.`,
    );
  }
  return parsed.toString();
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  for (const bin of ['chromium', 'chromium-browser', 'google-chrome', 'microsoft-edge']) {
    const res = spawnSync('which', [bin], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
  }
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/google-chrome', '/snap/bin/chromium']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find Chromium/Chrome binary. Set CHROMIUM_PATH env var.');
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function killBrowserGroup(proc) {
  if (!proc || proc.exitCode !== null) return;
  try {
    if (process.platform !== 'win32' && proc.pid) {
      process.kill(-proc.pid, 'SIGTERM');
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    /* ignore */
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        if (process.platform !== 'win32' && proc.pid) {
          process.kill(-proc.pid, 'SIGKILL');
        } else {
          proc.kill('SIGKILL');
        }
      } catch {
        /* ignore */
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function run() {
  const appUrl = validateAppUrl(RAW_APP_URL);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const chromiumPath = findChromium();
  console.log(`[screenshot] Using browser: ${chromiumPath}`);
  console.log(`[screenshot] Target URL: ${appUrl}`);
  console.log(`[screenshot] Output dir: ${OUTPUT_DIR}`);

  const args = [
    '--headless=new',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${PORT}`,
    '--window-size=1920,1080',
  ];
  if (USE_NO_SANDBOX) args.push('--no-sandbox');
  args.push(appUrl);

  const browserProc = spawn(chromiumPath, args, {
    stdio: 'ignore',
    detached: process.platform !== 'win32',
  });

  let ws;
  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      try {
        targets = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
        if (Array.isArray(targets) && targets.length > 0) break;
      } catch {
        /* waiting for CDP */
      }
    }

    if (!Array.isArray(targets) || targets.length === 0) {
      throw new Error('Failed to find page target in headless Chromium');
    }

    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out connecting to CDP WebSocket')), 10_000);
      ws.once('open', () => { clearTimeout(timer); resolve(); });
      ws.once('error', (err) => { clearTimeout(timer); reject(err); });
    });

    let reqId = 1;
    const send = (method, params = {}, timeoutMs = 15_000) =>
      new Promise((resolve, reject) => {
        const id = reqId++;
        const timer = setTimeout(() => {
          ws.off('message', handler);
          reject(new Error(`CDP timeout on ${method}`));
        }, timeoutMs);
        const handler = (msg) => {
          let data;
          try {
            data = JSON.parse(msg.toString());
          } catch {
            return;
          }
          if (data.id === id) {
            clearTimeout(timer);
            ws.off('message', handler);
            if (data.error) reject(new Error(JSON.stringify(data.error)));
            else resolve(data.result);
          }
        };
        ws.on('message', handler);
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evalJs = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result?.exceptionDetails) {
        console.warn('[screenshot] JS exception:', result.exceptionDetails.text || result.exceptionDetails);
      }
      return result?.result?.value;
    };

    const waitForSelector = async (selector, timeoutMs = 12_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const ok = await evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
        if (ok) return true;
        await sleep(250);
      }
      return false;
    };

    const capture = async (filename) => {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(OUTPUT_DIR, filename);
      fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
      console.log(`[screenshot] Saved ${outPath}`);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await waitForSelector('.vela-cell', 15_000);
    await sleep(1000);

    // Dismiss first-run risk disclaimer cleanly so screenshots show the workspace
    await evalJs(`
      localStorage.setItem('omni-risk-disclaimer-accepted', 'true');
      document.querySelector('.btn-accept-risk')?.click();
    `);
    await sleep(600);

    // 1. Hero: Default 4-chart quad layout (Paper Trading only)
    await capture('omni-trading-4charts.png');

    // 2. Order Flow Quad Layout
    await evalJs(`window.layoutManager?.applyOrderFlowQuadLayout?.(window.workspace);`);
    await sleep(2000);
    await capture('omni-trading-orderflow-quad.png');

    // 3. Footprint Settings Modal
    await evalJs(`window.__openFootprintSettings?.();`);
    await waitForSelector('#omni-footprint-settings-modal', 3000);
    await capture('omni-trading-footprint-settings.png');
    await evalJs(`document.getElementById('omni-footprint-settings-modal')?.remove(); document.querySelectorAll('.ct-overlay').forEach(el => el.remove());`);

    // 4. Broker Connection Modal (Paper Trading + Neutral Broker Catalog)
    await evalJs(`document.querySelector('.omni-broker-chip')?.click();`);
    await waitForSelector('#omni-broker-modal', 3000);
    await capture('omni-trading-broker-modal.png');
    await evalJs(`document.getElementById('omni-broker-modal')?.remove();`);

    // 5. Pine Script Editor Modal
    await evalJs(`window.__openPineEditor?.();`);
    await waitForSelector('.vela-pine-editor-overlay', 3000);
    await capture('omni-trading-pine-editor.png');
    await evalJs(`document.querySelector('.vela-pine-editor-overlay')?.remove();`);

    // 6. Alerts Modal
    await evalJs(`document.querySelector('[data-action-id="alerts"]')?.click();`);
    await sleep(600);
    await capture('omni-trading-alerts.png');
    await evalJs(`document.querySelectorAll('.ct-overlay').forEach(el => el.remove());`);

    console.log('[screenshot] All Paper-Trading screenshots captured.');
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    await killBrowserGroup(browserProc);
  }
}

run().catch((err) => {
  console.error('[screenshot] Error:', err);
  process.exit(1);
});
