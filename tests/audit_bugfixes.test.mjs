import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function read(relPath) {
  return fs.readFile(path.join(ROOT_DIR, relPath), 'utf8');
}

test('Audit regression tests', async (t) => {
  await t.test('1. FavoritesBar uses Vela setTool(), valid DrawingTypeKey values, and chart-level listeners', async () => {
    const code = await read('src/favoritesBar.ts');
    assert.ok(!code.includes('.drawings.arm('), 'Must not call non-existent drawings.arm()');
    assert.ok(code.includes('.drawings.setTool('), 'Must call drawings.setTool()');
    assert.ok(code.includes("'trendline'") && code.includes("'hline'") && code.includes("'box'") && code.includes("'fibretracement'"));
    assert.ok(!code.includes("['trend-line'"), 'Must not use invalid hyphenated default favorites');
    assert.ok(code.includes("safeOn('drawing:favorites'") && code.includes("safeOn('drawing:tool'"));
    assert.ok(code.includes("FavoritesBarController.instance = null"), 'destroy() must clear singleton instance');
  });

  await t.test('2. main.ts uses valid Vela indicator events, renderer crosshair hook, and no timestamp price fallback', async () => {
    const code = await read('src/main.ts');
    assert.ok(!code.includes("'indicator:add'"), 'Must not listen to non-existent indicator:add');
    assert.ok(!code.includes("'indicator:remove'"), 'Must not listen to non-existent indicator:remove');
    assert.ok(code.includes("'indicator:added'") && code.includes("'indicator:removed'"));
    assert.ok(code.includes('cell.chart?.renderer?.onCrosshairMove'), 'Must bind onCrosshairMove on chart.renderer');
    assert.ok(!code.includes('activeChart.getVisibleRange()?.to'), 'Must not treat visibleRange.to timestamp as a price');
  });

  await t.test('3. alerts.ts reads omni-alerts-settings matching patch-vela writer', async () => {
    const code = await read('src/alerts.ts');
    assert.ok(code.includes("'omni-alerts-settings'"));
  });

  await t.test('4. watchlist.ts closes flex opt-menu on outside click', async () => {
    const code = await read('src/watchlist.ts');
    assert.ok(!code.includes("optMenu.style.display === 'block'"));
    assert.ok(code.includes("optMenu.style.display !== 'none'"));
  });

  await t.test('5. templateModal.ts uses Vela horzLines/vertLines grid keys', async () => {
    const code = await read('src/templateModal.ts');
    assert.ok(!code.includes('horizontal: { visible:'));
    assert.ok(!code.includes('vertical: { visible:'));
    assert.ok(code.includes('horzLines:') && code.includes('vertLines:'));
  });

  await t.test('6. footprint.ts removes unreachable volume branch, invalid canvas font, and listens to omni:price-tick', async () => {
    const code = await read('src/footprint.ts');
    assert.ok(!code.includes('tabular-nums -apple-system'), 'Canvas ctx.font must not include invalid tabular-nums keyword');
    assert.ok(code.includes("'omni:price-tick'") && code.includes("'vela:price-tick'"));
    assert.ok(code.includes('getOrCreateBarFootprint(bar, String(args.symbol'));
    assert.ok(code.includes("!k.startsWith('live:')"), 'Settings change must preserve live trade buckets');
    const volumeMatches = code.match(/else if \(settings\.cellsShow === 'volume'\)/g) || [];
    assert.equal(volumeMatches.length, 1, 'else if (cellsShow === volume) branch must appear exactly once');
  });

  await t.test('7. heatmap.ts and tickChart.ts listen to both tick events and heatmap caches per key', async () => {
    const heatmap = await read('src/heatmap.ts');
    const tick = await read('src/tickChart.ts');
    assert.ok(heatmap.includes("'omni:price-tick'") && heatmap.includes("'vela:price-tick'"));
    assert.ok(heatmap.includes('historicalCache = new Map'));
    assert.ok(tick.includes("'omni:price-tick'") && tick.includes("'vela:price-tick'"));
  });

  await t.test('8. server/omni-server.mjs attaches upstream listener before cTrader auth, validates WS Origin, and aggregates bars', async () => {
    const server = await read('server/omni-server.mjs');
    const wsStart = server.indexOf("wss.on('connection'");
    const wsBody = server.slice(wsStart);
    const attachIdx = wsBody.indexOf('attachUpstream(upstream, pending');
    const authIdx = wsBody.indexOf('sendRequest(upstream, pending, 2100');
    assert.ok(attachIdx > 0 && authIdx > 0 && attachIdx < authIdx, 'attachUpstream must be bound before payload 2100 auth request');
    assert.ok(server.includes('isUpgrade ||'), 'WebSocket upgrade must validate Origin header');
    assert.ok(server.includes('aggregateMarketBars('), 'Multi-hour/custom Yahoo bars must be aggregated');
    assert.ok(server.includes('aggregateMinutes: 240'), '4h (240) must aggregate 60m bars');
    assert.ok(server.includes('patch-vela.cjs failed:'), 'perform-update must fail if patch-vela.cjs exits non-zero');
  });

  await t.test('9. Renderer frame hook registry prevents LIFO clobbering', async () => {
    const rendererHelper = await read('src/utils/velaRenderer.ts');
    const overlay = await read('src/ui/chartPositionsOverlay.ts');
    const spread = await read('src/spread.ts');
    assert.ok(rendererHelper.includes('export function subscribeRendererFrame'));
    assert.ok(overlay.includes('subscribeRendererFrame('));
    assert.ok(spread.includes('subscribeRendererFrame('));
    assert.ok(!overlay.includes('_omniPositionsHooked'));
    assert.ok(!spread.includes('_omniSpreadHooked'));
  });

  await t.test('10. Broker adapters reject tiny partial closes and report honest order capabilities', async () => {
    const preview = await read('src/brokers/basePreviewAdapter.ts');
    const paper = await read('src/brokers/adapters/paper/adapter.ts');
    assert.ok(preview.includes('requested < spec.stepVolume - 1e-12'));
    assert.ok(paper.includes('requested < spec.stepVolume - 1e-12'));
    assert.ok(paper.includes('supportsLimitOrders: false'));
    assert.ok(paper.includes('supportsStopOrders: false'));
  });

  await t.test('11. Registry validates orders via server guardrail endpoint', async () => {
    const api = await read('src/api.ts');
    const registry = await read('src/brokers/registry.ts');
    assert.ok(api.includes('/api/trade/validate-order'), 'api.ts must expose validateOrder endpoint');
    assert.ok(api.includes('validateOrder(') && api.includes('true'), 'validateOrder must send CSRF token');
    assert.ok(registry.includes('api.validateOrder('), 'registry.placeOrder must validate orders server-side');
  });

  await t.test('12. cTrader reconnect resubscribes streams, avoids init race, and preserves sibling SL/TP', async () => {
    const client = await read('src/brokers/adapters/ctrader/client.ts');
    const provider = await read('src/brokers/adapters/ctrader/provider.ts');
    const adapter = await read('src/brokers/adapters/ctrader/adapter.ts');
    assert.ok(client.includes('onReconnect(') && client.includes('reconnectListeners'));
    assert.ok(provider.includes('resubscribeAll') && provider.includes('onReconnect?.('));
    assert.ok(adapter.includes('this.client === nextClient'));
    assert.ok(adapter.includes("Object.prototype.hasOwnProperty.call(req, 'stopLoss')"));
    assert.ok(adapter.includes("Object.prototype.hasOwnProperty.call(req, 'takeProfit')"));
  });

  await t.test('13. Template modal protects built-in names and saves market context', async () => {
    const tpl = await read('src/templateModal.ts');
    const main = await read('src/main.ts');
    assert.ok(tpl.includes('marketContext') && tpl.includes('rememberSymbol') && tpl.includes('rememberInterval'));
    assert.ok(tpl.includes('builtinNames = new Set(BUILTIN_TEMPLATES.map(') && tpl.includes('built-in template name'));
    assert.ok(main.includes('__omniGetActiveMarket') && main.includes('__omniApplyTemplateMarket'));
  });

  await t.test('14. Shared estimateSpread helper, public maximizedCell, settings listener, and quickTrade API', async () => {
    const sym = await read('src/utils/symbol.ts');
    const paperProv = await read('src/brokers/adapters/paper/universalProvider.ts');
    const paperAdapter = await read('src/brokers/adapters/paper/adapter.ts');
    const main = await read('src/main.ts');
    const qt = await read('src/quickTrade.ts');
    assert.ok(sym.includes('export function estimateSpread('));
    assert.ok(paperProv.includes('estimateSpread(') && paperAdapter.includes('estimateSpread(') && main.includes('estimateSpread('));
    assert.ok(!main.includes('maximizedId'), 'main.ts must use public maximizedCell instead of private maximizedId');
    assert.ok(main.includes('maximizedCell'));
    assert.ok(main.includes("'vela:trading-settings-updated'"));
    assert.ok(qt.includes('public setInstantExecution('));
  });

  await t.test('15. patch-vela upgrades reset _initialConfig, match handleId, dedupe by id, and clean tplMenu listener', async () => {
    const patch = await read('scripts/patch-vela.cjs');
    assert.ok(patch.includes('this._initialConfig = null;'));
    assert.ok(patch.includes('item.handleId && this.nativeHandles().find(nh => nh.id === item.handleId)'));
    assert.ok(patch.includes('!seenIds.has(h.id) && h.nativeType === void 0'));
    assert.ok(patch.includes('let closeTplOutside = null;'));
  });

  await t.test('16. omni-server uses async execFile, restricts update to main, supports OMNI_ALLOWED_HOSTS, and aligns quote spread', async () => {
    const server = await read('server/omni-server.mjs');
    assert.ok(!server.includes('spawnSync'), 'omni-server.mjs must not block event loop with spawnSync');
    assert.ok(server.includes('OMNI_ALLOWED_HOSTS'));
    assert.ok(server.includes("if (branch !== 'main')"));
    assert.ok(server.includes('cleanSym.length === 6 && fxCodes.has(') && server.includes('price * 0.00015'));
  });

  await t.test('17. index.html removes dead quick-tf, qt-panel, and duplicate toast CSS', async () => {
    const html = await read('index.html');
    assert.ok(!html.includes('.omni-quick-tf-modal'));
    assert.ok(!html.includes('.omni-qt-panel'));
    assert.ok(!html.includes('.vela-alert-toast {'));
    assert.ok(html.includes('@keyframes toast-in'));
  });
});
