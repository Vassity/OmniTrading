/**
 * OmniTrading - AssetFeed daily mentions indicator
 *
 * Every AssetFeed answer here is mocked: the suite needs no key and no network.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { assetForSymbol, createMentionsService, isConfigured } from '../server/assetfeed.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// What a key may get: 7 daily points, the newest from the day before yesterday.
const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const COUNTS = [1102, 1184, 1240, 998, 1011, 1307, 1275];
const SERIES = COUNTS.map((value, i) => ({ date: daysAgo(8 - i), value }));

const upstreamOk = () =>
  new Response(
    JSON.stringify({
      success: true,
      data: {
        asset: { class: 'crypto', identifier: 'bitcoin', name: 'Bitcoin' },
        kind: 'mentions',
        unit: 'mentions per day',
        days: 7,
        series: SERIES,
      },
      meta: null,
    }),
    { status: 200 },
  );

function recorder(respond = upstreamOk) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), init });
    return respond();
  };
  return { calls, fetchImpl };
}

describe('AssetFeed symbol mapping', () => {
  test('maps the symbols OmniTrading ships with to AssetFeed assets', () => {
    const cases = {
      BTCUSDT: ['crypto', 'BTC'],
      'BINANCE:ETHUSD': ['crypto', 'ETH'],
      'SOL/USD': ['crypto', 'SOL'],
      EURUSD: ['forex', 'EUR-USD'],
      GBPJPY: ['forex', 'GBP-JPY'],
      XAUUSD: ['commodity', 'gold'],
      USOIL: ['commodity', 'wti'],
      NATGAS: ['commodity', 'natural-gas'],
      AAPL: ['stock', 'AAPL'],
      SPY: ['etf', 'SPY'],
    };
    for (const [symbol, [cls, identifier]] of Object.entries(cases)) {
      assert.deepEqual(assetForSymbol(symbol), { class: cls, identifier }, symbol);
    }
  });

  test('returns null for index CFDs and empty input', () => {
    for (const symbol of ['US500', 'NAS100', 'US30', '', null]) {
      assert.equal(assetForSymbol(symbol), null, String(symbol));
    }
  });
});

describe('AssetFeed mentions service', () => {
  test('stays off and calls nothing without a key', async () => {
    const { calls, fetchImpl } = recorder();
    const mentions = createMentionsService({ env: {}, fetchImpl });
    const result = await mentions('BTCUSDT', '7');
    assert.equal(result.status, 503);
    assert.match(result.body.error, /ASSETFEED_API_KEY/);
    assert.equal(calls.length, 0);
  });

  test('requests get_chart_data with the key in a header only', async () => {
    const { calls, fetchImpl } = recorder();
    const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'test-key' }, fetchImpl });
    const result = await mentions('BTCUSDT', '7');

    assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://api.assetfeed.com/api/v2/get_chart_data');
    assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
      class: 'crypto',
      identifier: 'BTC',
      kind: 'mentions',
      days: '7',
    });
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.series, SERIES);
    assert.ok(!JSON.stringify(result.body).includes('test-key'));
  });

  test('asks for 7 days when none or an unknown number is given', async () => {
    const { calls, fetchImpl } = recorder();
    const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'k' }, fetchImpl });
    await mentions('AAPL', '12345');
    await mentions('TSLA', null);
    assert.deepEqual(
      calls.map((call) => call.url.searchParams.get('days')),
      ['7', '7'],
    );
  });

  test('answers repeat requests from memory for six hours', async () => {
    const { calls, fetchImpl } = recorder();
    let clock = 0;
    const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'k' }, fetchImpl, now: () => clock });
    await mentions('BTCUSDT', '7');
    await mentions('BTCUSD', '7');
    assert.equal(calls.length, 1);
    clock = 6 * 60 * 60 * 1000 + 1;
    await mentions('BTCUSDT', '7');
    assert.equal(calls.length, 2);
  });

  test('says what is wrong with the key, and does not cache it', async () => {
    const cases = [
      [401, 'invalid_api_key', /did not accept the key/],
      [403, 'tier_restricted', /does not include 30 days/],
      [403, 'account_blocked', /refused this key/],
      [429, 'credits_exhausted', /no requests left for now/],
    ];
    for (const [status, code, words] of cases) {
      const { calls, fetchImpl } = recorder(
        () => new Response(JSON.stringify({ success: false, error: { code, message: 'server text' } }), { status }),
      );
      const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'k' }, fetchImpl });
      const result = await mentions('BTCUSDT', '30');
      assert.equal(result.status, status);
      assert.match(result.body.error, words);
      await mentions('BTCUSDT', '30');
      assert.equal(calls.length, 2);
    }
  });

  test('passes a longer history through when it is asked for', async () => {
    const { calls, fetchImpl } = recorder();
    const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'k' }, fetchImpl });
    await mentions('AAPL', '14');
    assert.equal(calls[0].url.searchParams.get('days'), '14');
  });

  test('explains an asset that has no mention counts', async () => {
    const { fetchImpl } = recorder(
      () => new Response(JSON.stringify({ success: false, error: { code: 'unavailable' } }), { status: 422 }),
    );
    const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'k' }, fetchImpl });
    const result = await mentions('IWM', '7');
    assert.equal(result.status, 422);
    assert.equal(result.body.error, 'AssetFeed has no mention counts for this symbol.');
  });

  test('is configured only when a key is set', () => {
    assert.equal(isConfigured({}), false);
    assert.equal(isConfigured({ ASSETFEED_API_KEY: '' }), false);
    assert.equal(isConfigured({ ASSETFEED_API_KEY: 'k' }), true);
  });

  test('turns a network failure into a 502', async () => {
    const mentions = createMentionsService({
      env: { ASSETFEED_API_KEY: 'k' },
      fetchImpl: async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      },
    });
    const result = await mentions('BTCUSDT', '7');
    assert.equal(result.status, 502);
  });

  test('does not call AssetFeed for a symbol it cannot map', async () => {
    const { calls, fetchImpl } = recorder();
    const mentions = createMentionsService({ env: { ASSETFEED_API_KEY: 'k' }, fetchImpl });
    const result = await mentions('US500', '7');
    assert.equal(result.status, 404);
    assert.equal(calls.length, 0);
  });
});

describe('AssetFeed route on the local server', () => {
  const PORT = 8813;
  const BASE = `http://127.0.0.1:${PORT}`;
  let server = null;

  before(async () => {
    // Replace fetch inside the server process so nothing leaves the machine.
    const mock = `globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: { series: ${JSON.stringify(SERIES)} } }));`;
    server = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, 'server/omni-server.mjs'], {
      cwd: ROOT_DIR,
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', ASSETFEED_API_KEY: 'test-key' },
      stdio: 'ignore',
    });
    // fetch in this test process is the real one; only the server's is replaced.
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${BASE}/api/health`)).ok) return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw new Error('server did not start');
  });

  after(() => server?.kill());

  test('serves the daily series', async () => {
    const res = await fetch(`${BASE}/api/assetfeed/mentions?symbol=BTCUSDT&days=7`);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).series, SERIES);
  });

  test('tells the page that a key is set, without sending it', async () => {
    const res = await fetch(`${BASE}/api/assetfeed/status`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { enabled: true });
  });

  test('refuses a request made by another website', async () => {
    // fetch() overwrites Sec-Fetch-* headers, so send this one with node:http.
    const { get } = await import('node:http');
    const status = await new Promise((resolve, reject) => {
      get(`${BASE}/api/assetfeed/mentions?symbol=BTCUSDT`, { headers: { 'Sec-Fetch-Site': 'cross-site' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on('error', reject);
    });
    assert.equal(status, 403);
  });
});

const bundleIndicator = async () => {
  const outfile = path.join(ROOT_DIR, 'node_modules', '.cache', 'assetfeed-indicator.test.mjs');
  await build({
    entryPoints: [path.join(ROOT_DIR, 'src', 'indicators', 'assetfeedMentions.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['@luxalgo/vela', '@luxalgo/vela/*'],
    logLevel: 'silent',
  });
  return import(pathToFileURL(outfile).href);
};

describe('AssetFeed mentions in the indicator picker', () => {
  test('is left out unless the server has a key', async () => {
    const mod = await bundleIndicator();
    const { getNativeIndicator } = await import('@luxalgo/vela/plugin');
    const answers = [
      async () => new Response(JSON.stringify({ enabled: false })),
      async () => new Response('Not Found', { status: 404 }),
      async () => {
        throw new Error('server is down');
      },
    ];
    for (const fetchImpl of answers) {
      assert.equal(await mod.registerAssetfeedMentionsIfEnabled({ notify: () => {}, fetchImpl }), false);
      assert.equal(getNativeIndicator('assetfeed.mentions'), undefined);
    }
  });

  test('is added when the server has a key', async () => {
    const mod = await bundleIndicator();
    const { getNativeIndicator } = await import('@luxalgo/vela/plugin');
    const asked = [];
    const fetchImpl = async (url) => {
      asked.push(url);
      return new Response(JSON.stringify({ enabled: true }));
    };
    assert.equal(await mod.registerAssetfeedMentionsIfEnabled({ notify: () => {}, fetchImpl }), true);
    assert.deepEqual(asked, ['/api/assetfeed/status']);
    assert.equal(getNativeIndicator('assetfeed.mentions').title, 'AssetFeed mentions');
  });
});

describe('AssetFeed mentions indicator', () => {
  let createNative;
  let descriptor;
  let responses;
  const requested = [];
  const notices = [];

  before(async () => {
    const mod = await bundleIndicator();
    mod.registerAssetfeedMentions({
      notify: (message) => notices.push(message),
      fetchImpl: async (url) => {
        requested.push(url);
        return responses();
      },
    });
    const { getNativeIndicator } = await import('@luxalgo/vela/plugin');
    descriptor = getNativeIndicator('assetfeed.mentions');
    createNative = () => descriptor.create();
  });

  const bar = (iso) => ({ time: Date.parse(iso), open: 1, high: 1, low: 1, close: 1 });

  function context({ symbol = 'BTCUSDT', timeframe = 'D', bars }) {
    const outputs = [];
    const statuses = [];
    return {
      outputs,
      statuses,
      id: 'n1',
      symbol,
      timeframe,
      live: true,
      bars: () => bars,
      emit: (out) => outputs.push(out),
      setStatus: (s) => statuses.push(s),
    };
  }

  const settle = () => new Promise((r) => setTimeout(r, 10));
  const values = (ctx) => ctx.outputs.at(-1).series[0].points.map((p) => p.value);
  const reply = (status, body) => () => new Response(JSON.stringify(body), { status });
  // The line written inside the pane itself, which stays after a toast is gone.
  const note = (ctx) => ctx.outputs.at(-1).tables[0].cells[0][0].text;

  test('is a study in its own pane', () => {
    assert.equal(descriptor.title, 'AssetFeed mentions');
    assert.equal(descriptor.overlay, false);
    assert.equal(descriptor.paneHint, 'new');
  });

  const dayBar = (ago, time = '00:00:00') => bar(`${daysAgo(ago)}T${time}Z`);

  test('asks for 7 days by default', () => {
    assert.deepEqual(descriptor.defaultInputs(), { days: '7' });
    assert.equal(descriptor.inputsSchema()[0].defval, '7');
  });

  test('draws the 7 late points on their own days and leaves yesterday and today empty', async () => {
    responses = reply(200, { series: SERIES });
    requested.length = 0;
    notices.length = 0;
    const bars = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((ago) => dayBar(ago));
    const ctx = context({ bars });
    createNative().start(ctx, descriptor.defaultInputs());
    await settle();

    assert.equal(requested[0], '/api/assetfeed/mentions?symbol=BTCUSDT&days=7');
    assert.deepEqual(values(ctx), [null, ...COUNTS, null, null]);
    assert.deepEqual(ctx.statuses, ['loading', 'idle']);
    assert.deepEqual(notices, []);
  });

  test('matches daily bars that open at other hours', async () => {
    responses = reply(200, { series: SERIES });
    // Yahoo opens a forex day at 23:00 UTC of the evening before during summer time.
    const ctx = context({ bars: [dayBar(8, '23:00:00'), dayBar(5, '14:30:00')] });
    createNative().start(ctx, { days: '7' });
    await settle();

    assert.deepEqual(values(ctx), [COUNTS[1], COUNTS[3]]);
  });

  test('draws one column per day when a feed adds several bars for it', async () => {
    responses = reply(200, { series: SERIES });
    const ctx = context({ bars: [dayBar(3), dayBar(2), dayBar(2, '00:15:00')] });
    createNative().start(ctx, { days: '7' });
    await settle();

    assert.deepEqual(values(ctx), [COUNTS[5], COUNTS[6], null]);
  });

  test('redraws on new bars without another request', async () => {
    responses = reply(200, { series: SERIES });
    requested.length = 0;
    const bars = [dayBar(3)];
    const ctx = context({ bars });
    const native = createNative();
    native.start(ctx, { days: '7' });
    await settle();
    bars.push(dayBar(2));
    native.onBars();

    assert.deepEqual(values(ctx), [COUNTS[5], COUNTS[6]]);
    assert.equal(requested.length, 1);
  });

  test('asks for the longer range when the setting changes', async () => {
    responses = reply(200, { series: SERIES });
    requested.length = 0;
    const native = createNative();
    native.start(context({ bars: [bar('2026-12-08T00:00:00Z')] }), { days: '7' });
    await settle();
    native.setInputs({ days: '180' });
    await settle();

    assert.equal(requested.at(-1), '/api/assetfeed/mentions?symbol=BTCUSDT&days=180');
  });

  test('draws nothing on intraday charts and says why, without spending a request', async () => {
    requested.length = 0;
    notices.length = 0;
    const ctx = context({ timeframe: '240', bars: [bar('2026-12-08T00:00:00Z')] });
    createNative().start(ctx, { days: '7' });
    await settle();

    assert.deepEqual(values(ctx), [null]);
    assert.match(notices[0], /1D/);
    assert.equal(requested.length, 0);
  });

  test('shows the server message when there is no key', async () => {
    responses = reply(503, { error: 'Set ASSETFEED_API_KEY and restart OmniTrading.' });
    notices.length = 0;
    const ctx = context({ bars: [bar('2026-12-08T00:00:00Z')] });
    createNative().start(ctx, { days: '7' });
    await settle();

    assert.match(notices[0], /ASSETFEED_API_KEY/);
    assert.deepEqual(values(ctx), [null]);
    assert.deepEqual(ctx.statuses, ['loading', 'idle']);
  });

  test('writes the newest count in the pane, as the last candle has none', async () => {
    responses = reply(200, { series: SERIES });
    const ctx = context({ bars: [3, 2, 1, 0].map((ago) => dayBar(ago)) });
    createNative().start(ctx, { days: '7' });
    await settle();

    assert.equal(note(ctx), `Latest count: 1,275 on ${daysAgo(2)}. Counts run late.`);
  });

  test('keeps the reason in the pane when the key is rejected', async () => {
    responses = reply(401, { error: 'AssetFeed did not accept the key. Check ASSETFEED_API_KEY.' });
    const ctx = context({ bars: [dayBar(2)] });
    const native = createNative();
    native.start(ctx, { days: '7' });
    await settle();
    native.onBars();

    assert.equal(note(ctx), 'AssetFeed did not accept the key. Check ASSETFEED_API_KEY.');
  });

  test('says so when no counts come back or none fall on the candles', async () => {
    responses = reply(200, { series: [{ date: daysAgo(2), value: null }] });
    const empty = context({ bars: [dayBar(2)] });
    createNative().start(empty, { days: '7' });
    await settle();
    assert.equal(note(empty), 'AssetFeed returned no counts for this period.');

    responses = reply(200, { series: SERIES });
    const early = context({ bars: [dayBar(40)] });
    createNative().start(early, { days: '7' });
    await settle();
    assert.equal(note(early), 'No AssetFeed counts fall on these candles.');
  });

  test('says in an intraday pane that the counts are daily', async () => {
    const ctx = context({ timeframe: '240', bars: [bar('2026-12-08T00:00:00Z')] });
    createNative().start(ctx, { days: '7' });
    await settle();

    assert.equal(note(ctx), 'AssetFeed mentions are daily: switch the chart to 1D.');
  });

  test('ignores an answer that arrives after the indicator is removed', async () => {
    responses = reply(200, { series: SERIES });
    const ctx = context({ bars: [bar('2026-12-08T00:00:00Z')] });
    const native = createNative();
    native.start(ctx, { days: '7' });
    native.stop();
    await settle();

    assert.equal(ctx.outputs.length, 0);
  });
});
