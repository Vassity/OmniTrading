/**
 * OmniTrading - Shared Utilities Behavioral Test Suite
 *
 * Bundles src/utils/{html,symbol,timeframe}.ts via esbuild into a temporary
 * ESM file and executes real runtime assertions (no source-text mocking).
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let tmpDir = null;
let htmlUtils = null;
let symbolUtils = null;
let tfUtils = null;

async function bundleAndImport(relPath, name) {
  const outfile = path.join(tmpDir, `${name}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(ROOT, relPath)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    outfile,
  });
  return import(pathToFileURL(outfile).href);
}

describe('Shared Utilities Behavioral Suite', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-utils-test-'));
    htmlUtils = await bundleAndImport('src/utils/html.ts', 'html');
    symbolUtils = await bundleAndImport('src/utils/symbol.ts', 'symbol');
    tfUtils = await bundleAndImport('src/utils/timeframe.ts', 'timeframe');
  });

  after(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('escapeHtml neutralizes HTML special characters', () => {
    assert.equal(
      htmlUtils.escapeHtml(`<img src=x onerror="alert('1')"> & test`),
      '&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt; &amp; test',
    );
  });

  test('sanitizeCssColor permits safe colors and rejects CSS injection', () => {
    assert.equal(htmlUtils.sanitizeCssColor('#22d3a5', '#000'), '#22d3a5');
    assert.equal(htmlUtils.sanitizeCssColor('#fff', '#000'), '#fff');
    assert.equal(htmlUtils.sanitizeCssColor('rgba(15, 23, 42, 0.5)', '#000'), 'rgba(15, 23, 42, 0.5)');
    assert.equal(htmlUtils.sanitizeCssColor('#fff;background:url(evil)', '#000'), '#000');
    assert.equal(htmlUtils.sanitizeCssColor('expression(alert(1))', '#000'), '#000');
    assert.equal(htmlUtils.sanitizeCssColor('var(--secret)', '#000'), '#000');
  });

  test('isSafeHttpUrl enforces http/https protocols only', () => {
    assert.equal(htmlUtils.isSafeHttpUrl('https://docs.example.com/guide'), true);
    assert.equal(htmlUtils.isSafeHttpUrl('http://localhost:8000', true), false);
    assert.equal(htmlUtils.isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(htmlUtils.isSafeHttpUrl('data:text/html,hi'), false);
  });

  test('symbolsMatch uses strict normalized equality and explicit aliases without substring collisions', () => {
    assert.equal(symbolUtils.symbolsMatch('EURUSD', 'EURGBP'), false);
    assert.equal(symbolUtils.symbolsMatch('BTC', 'BTCUSDT'), false);
    assert.equal(symbolUtils.symbolsMatch('BINANCE:BTCUSDT', 'BTCUSD'), true);
    assert.equal(symbolUtils.symbolsMatch('BTC/USDT', 'BTCUSDT'), true);
    assert.equal(symbolUtils.symbolsMatch('GOLD', 'XAUUSD'), true);
    assert.equal(symbolUtils.symbolsMatch('GOLD', 'XAUUSD', false), false);
    assert.equal(symbolUtils.symbolsMatch('', 'EURUSD'), false);
  });

  test('isForexPair, inferLotSize, quoteToUsdFactor, and roundVolumeToStep handle FX and metals', () => {
    assert.equal(symbolUtils.isForexPair('EUR/USD'), true);
    assert.equal(symbolUtils.isForexPair('BTCUSD'), false);
    assert.equal(symbolUtils.inferLotSize('EURUSD'), 100000);
    assert.equal(symbolUtils.inferLotSize('XAUUSD'), 100);
    assert.equal(symbolUtils.inferLotSize('BTCUSDT'), 1);
    assert.equal(symbolUtils.quoteToUsdFactor('EURUSD', 1.1), 1);
    assert.ok(Math.abs(symbolUtils.quoteToUsdFactor('USDJPY', 160) - 1 / 160) < 1e-12);
    assert.equal(symbolUtils.quoteToUsdFactor('EURGBP', 0.85), null);
    assert.equal(symbolUtils.roundVolumeToStep(0.1999, 0.01, 0.01, 100), 0.19);
    assert.equal(symbolUtils.roundVolumeToStep(0.0005, 0.01, 0.01, 100), 0.01);
  });

  test('timeframe utils preserve minute vs month case and reject non-tick symbols', () => {
    assert.equal(tfUtils.normalizeTimeframeInput('1m'), '1');
    assert.equal(tfUtils.normalizeTimeframeInput('1M'), '43200');
    assert.equal(tfUtils.normalizeTimeframeInput('3m'), '3');
    assert.equal(tfUtils.normalizeTimeframeInput('3M'), '129600');
    assert.equal(tfUtils.normalizeTimeframeInput('15s'), '15S');
    assert.equal(tfUtils.normalizeTimeframeInput('100t'), '100T');
    assert.equal(tfUtils.normalizeTimeframeInput('10r'), '10R');

    assert.equal(tfUtils.isTickTimeframe('BTCUSDT'), false);
    assert.equal(tfUtils.isTickTimeframe('100T'), true);
    assert.equal(tfUtils.parseTickCount('BTCUSDT'), 0);
    assert.equal(tfUtils.parseTickCount('250T'), 250);

    assert.deepEqual(tfUtils.parseTimeframeUnit('100S'), { unit: 'S', value: 100 });
    assert.deepEqual(tfUtils.parseTimeframeUnit('100T'), { unit: 'T', value: 100 });
    assert.deepEqual(tfUtils.parseTimeframeUnit('10R'), { unit: 'R', value: 10 });
    assert.deepEqual(tfUtils.parseTimeframeUnit('240'), { unit: 'min', value: 240 });
  });
});
