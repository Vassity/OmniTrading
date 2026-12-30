#!/usr/bin/env node
/**
 * OmniTrading - Local Secure Server & Broker Gateway
 *
 * Runs locally on the user's machine (default 127.0.0.1:8787).
 * Serves the web application, enforces server-side trading safety guardrails,
 * protects against CSRF / DNS-rebinding, and provides broker integration
 * without ever exposing client credentials or tokens to external networks.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync, { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { WebSocketServer, WebSocket } from 'ws';
import { ESBUILD_PROD_ARGS } from '../scripts/build-args.mjs';

const execFileAsync = promisify(execFile);

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CUSTOM_INDICATORS_DIR = process.env.OMNI_CUSTOM_INDICATORS_DIR || path.join(APP_DIR, 'custom-indicators');
fsSync.mkdirSync(CUSTOM_INDICATORS_DIR, { recursive: true });
const OFFLINE_TEST_MODE = process.env.OMNI_OFFLINE_TEST === '1';
const PORT = Number(process.env.PORT || process.env.OMNI_PORT || 8787);
const HOST = process.env.HOST || process.env.OMNI_HOST || '127.0.0.1';
const AUTH_TOKEN = process.env.OMNI_AUTH_TOKEN || null;

// Security check: Refuse to start if bound to non-localhost without an auth token
const isLocalhost = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
if (!isLocalhost && !AUTH_TOKEN) {
  console.error('\n================================================================');
  console.error('FATAL SECURITY ERROR: NON-LOCAL HOST BINDING DETECTED');
  console.error(`OmniTrading is attempting to bind to HOST="${HOST}".`);
  console.error('To protect your broker accounts and funds, OmniTrading REFUSES to start');
  console.error('on an external network without OMNI_AUTH_TOKEN configured.');
  console.error('Set OMNI_AUTH_TOKEN in your environment or bind to 127.0.0.1.');
  console.error('================================================================\n');
  process.exit(1);
}

const CONFIG_DIR =
  process.env.OMNI_CONFIG_DIR ||
  path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'omni-trading');
const CONFIG_FILE = path.join(CONFIG_DIR, 'auth.json');
const REDIRECT_URI = `http://127.0.0.1:${PORT}/api/auth/callback`;

// Load package metadata once for version and update-check repo slug
let PKG_VERSION = '0.1.0';
let GITHUB_REPO_SLUG = 'Vassity/OmniTrading';
try {
  const pkgRaw = JSON.parse(fsSync.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
  if (pkgRaw.version) PKG_VERSION = String(pkgRaw.version);
  const repoUrl = typeof pkgRaw.repository === 'string' ? pkgRaw.repository : pkgRaw.repository?.url || '';
  const match = repoUrl.match(/github\.com[:/]([^/]+\/[^/.]+)(?:\.git)?/i);
  if (match && match[1]) GITHUB_REPO_SLUG = match[1];
} catch {
  /* keep defaults */
}

// Per-session cryptographic CSRF token generated on server startup
const SESSION_TOKEN = crypto.randomBytes(32).toString('hex');

// Opaque session cookies for OMNI_AUTH_TOKEN login (never store raw token in cookie)
const AUTH_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_AUTH_SESSIONS = 1000;
const authSessions = new Map(); // sessionId -> expiresAt

// Rate limiting for /api/login-token (per client IP)
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const MAX_LOGIN_ATTEMPTS_ENTRIES = 1000;
const loginAttempts = new Map(); // ip -> { count, resetAt }

// Pending cTrader OAuth state values (CSRF protection for OAuth callback)
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const pendingOAuthStates = new Map(); // state -> createdAt

function pruneSecurityMaps() {
  const now = Date.now();
  for (const [sid, exp] of authSessions) {
    if (now >= exp) authSessions.delete(sid);
  }
  while (authSessions.size > MAX_AUTH_SESSIONS) {
    const oldest = authSessions.keys().next().value;
    if (oldest === undefined) break;
    authSessions.delete(oldest);
  }
  for (const [ip, rec] of loginAttempts) {
    if (now >= rec.resetAt) loginAttempts.delete(ip);
  }
  while (loginAttempts.size > MAX_LOGIN_ATTEMPTS_ENTRIES) {
    const oldest = loginAttempts.keys().next().value;
    if (oldest === undefined) break;
    loginAttempts.delete(oldest);
  }
  for (const [st, created] of pendingOAuthStates) {
    if (now - created > OAUTH_STATE_TTL_MS) pendingOAuthStates.delete(st);
  }
}

const pruneTimer = setInterval(pruneSecurityMaps, 5 * 60 * 1000);
pruneTimer.unref?.();

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseHostname(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end === -1 ? '' : raw.slice(1, end);
  }
  return raw.split(':')[0];
}

const STATIC_ALLOWLIST_FILES = new Set(['index.html', 'connected.html', 'omni-icon.svg']);
const STATIC_ALLOWLIST_PREFIXES = ['dist/', 'sounds/', 'indicators/', 'custom-indicators/'];

// Server-side trading safety guardrails state
let killSwitchActive = false;
let maxOrderVolume = 20.0; // Conservative server-side order size limit
const orderAuditLog = [];

const DEFAULT_UPSTREAM_HOSTS = {
  demo: 'wss://demo.ctraderapi.com:5036',
  live: 'wss://live.ctraderapi.com:5036',
};
const DEFAULT_CTRADER_HOSTS = DEFAULT_UPSTREAM_HOSTS;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pine': 'text/plain; charset=utf-8',
};

// ---- Market Data Feed & Caching -------------------------------------------

const marketDataCache = new Map();
const inFlightBars = new Map();
const CACHE_TTL_MS = 60 * 1000; // 1 minute cache
const MAX_CACHE_ENTRIES = 200;

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.pine']);
const IMMUTABLE_CACHE_PREFIXES = ['sounds/'];
const LONG_CACHE_FILES = new Set(['omni-icon.svg']);

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' data:; font-src 'self' data:; connect-src 'self' ws: wss: https://query1.finance.yahoo.com https://api.github.com https://openapi.ctrader.com; frame-ancestors 'none'; base-uri 'self'",
};

function setCachedBars(key, bars) {
  const now = Date.now();
  if (marketDataCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of marketDataCache) {
      if (now - v.timestamp >= CACHE_TTL_MS) marketDataCache.delete(k);
    }
    while (marketDataCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = marketDataCache.keys().next().value;
      if (oldestKey === undefined) break;
      marketDataCache.delete(oldestKey);
    }
  }
  marketDataCache.set(key, { timestamp: now, bars });
}

const SYMBOL_MAP = {
  // Forex Majors & Crosses
  EURUSD: 'EURUSD=X',
  GBPUSD: 'GBPUSD=X',
  USDJPY: 'USDJPY=X',
  AUDUSD: 'AUDUSD=X',
  USDCAD: 'USDCAD=X',
  USDCHF: 'USDCHF=X',
  NZDUSD: 'NZDUSD=X',
  EURGBP: 'EURGBP=X',
  EURJPY: 'EURJPY=X',
  GBPJPY: 'GBPJPY=X',
  AUDJPY: 'AUDJPY=X',
  EURAUD: 'EURAUD=X',

  // Commodities
  XAUUSD: 'GC=F',
  GOLD: 'GC=F',
  XAGUSD: 'SI=F',
  SILVER: 'SI=F',
  USOIL: 'CL=F',
  WTI: 'CL=F',
  BRENT: 'BZ=F',
  NATGAS: 'NG=F',
  COPPER: 'HG=F',

  // Crypto
  BTCUSD: 'BTC-USD',
  BTCUSDT: 'BTC-USD',
  ETHUSD: 'ETH-USD',
  ETHUSDT: 'ETH-USD',
  SOLUSD: 'SOL-USD',
  SOLUSDT: 'SOL-USD',
  XRPUSD: 'XRP-USD',
  DOGEUSD: 'DOGE-USD',

  // Indices & Equities
  US500: '^GSPC',
  SPX: '^GSPC',
  NAS100: '^IXIC',
  NDX: '^IXIC',
  US30: '^DJI',
  SPY: 'SPY',
  QQQ: 'QQQ',
};

const BASE_PRICES = {
  EURUSD: 1.085,
  GBPUSD: 1.295,
  USDJPY: 153.5,
  AUDUSD: 0.655,
  USDCAD: 1.385,
  USDCHF: 0.885,
  NZDUSD: 0.595,
  EURGBP: 0.838,
  EURJPY: 166.5,
  GBPJPY: 198.5,
  XAUUSD: 2720.0,
  XAGUSD: 31.8,
  USOIL: 71.5,
  BRENT: 75.2,
  NATGAS: 2.75,
  BTCUSD: 85000.0,
  ETHUSD: 3200.0,
  SOLUSD: 195.0,
  US500: 5950.0,
  NAS100: 20800.0,
  AAPL: 228.0,
  TSLA: 285.0,
  NVDA: 145.0,
  SPY: 595.0,
  QQQ: 515.0,
};

function resolveYahooSymbol(symbol) {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (SYMBOL_MAP[clean]) return SYMBOL_MAP[clean];
  if (
    clean.length === 6 &&
    (clean.endsWith('USD') ||
      clean.endsWith('JPY') ||
      clean.endsWith('EUR') ||
      clean.endsWith('GBP') ||
      clean.endsWith('CHF') ||
      clean.endsWith('CAD') ||
      clean.endsWith('AUD'))
  ) {
    return `${clean}=X`;
  }
  return clean;
}

function resolveYahooTimeframe(tf) {
  const raw = String(tf).trim();
  // Check case-sensitive Month tokens BEFORE lowercasing (1M/3M/12M/M vs 1m/3m/12m minutes)
  if (raw === 'M' || raw === '1M' || raw === '3M' || raw === '12M' || raw === '1Y') {
    return { interval: '1mo', range: '5y' };
  }
  const s = raw.toLowerCase();
  if (s.endsWith('t')) {
    const parsed = parseInt(s, 10);
    const ticks = parsed > 0 ? parsed : 100;
    return { interval: '1m', range: '1d', tickBars: ticks };
  }
  if (s.endsWith('r')) {
    const parsed = parseInt(s, 10);
    const range = parsed > 0 ? parsed : 10;
    return { interval: '1m', range: '1d', rangeBars: range };
  }
  if (s.endsWith('s')) {
    const parsed = parseInt(s, 10);
    const sec = parsed > 0 ? Math.min(59, parsed) : 15;
    return { interval: '1m', range: '1d', subMinuteSeconds: sec };
  }
  if (s === '1' || s === '1m') return { interval: '1m', range: '2d' };
  if (s === '2' || s === '2m') return { interval: '2m', range: '5d' };
  if (s === '3' || s === '3m') return { interval: '2m', range: '5d' };
  if (s === '4' || s === '4m') return { interval: '5m', range: '5d' };
  if (s === '5' || s === '5m') return { interval: '5m', range: '5d' };
  if (s === '10' || s === '10m') return { interval: '5m', range: '5d', aggregateMinutes: 10 };
  if (s === '12' || s === '12m') return { interval: '15m', range: '10d' };
  if (s === '15' || s === '15m') return { interval: '15m', range: '10d' };
  if (s === '30' || s === '30m') return { interval: '30m', range: '1mo' };
  if (s === '45' || s === '45m') return { interval: '15m', range: '1mo', aggregateMinutes: 45 };
  if (s === '60' || s === '1h') return { interval: '60m', range: '3mo' };
  if (s === '120' || s === '2h') return { interval: '60m', range: '3mo', aggregateMinutes: 120 };
  if (s === '180' || s === '3h') return { interval: '60m', range: '3mo', aggregateMinutes: 180 };
  if (s === '240' || s === '4h') return { interval: '60m', range: '3mo', aggregateMinutes: 240 };
  if (s === '360' || s === '6h') return { interval: '60m', range: '3mo', aggregateMinutes: 360 };
  if (s === '480' || s === '8h') return { interval: '60m', range: '3mo', aggregateMinutes: 480 };
  if (s === '720' || s === '12h') return { interval: '60m', range: '3mo', aggregateMinutes: 720 };
  if (s === 'd' || s === '1d' || s === '1440') return { interval: '1d', range: '1y' };
  if (s === '2d' || s === '2880') return { interval: '1d', range: '1y', aggregateMinutes: 2880 };
  if (s === '3d' || s === '4320') return { interval: '1d', range: '1y', aggregateMinutes: 4320 };
  if (s === 'w' || s === '1w' || s === '10080') return { interval: '1wk', range: '2y' };
  if (s === '1mo' || s === '3mo' || s === '43200' || s === '129600' || s === '518400' || s === '1y') {
    return { interval: '1mo', range: '5y' };
  }
  return { interval: '15m', range: '5d' };
}

function aggregateMarketBars(bars, bucketMinutes) {
  const bucketMs = bucketMinutes * 60 * 1000;
  if (!Number.isFinite(bucketMs) || bucketMs <= 0) return bars;
  const buckets = new Map();
  for (const bar of bars) {
    const key = Math.floor(bar.time / bucketMs) * bucketMs;
    const cur = buckets.get(key);
    if (!cur) {
      buckets.set(key, {
        time: key,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume || 0,
      });
    } else {
      cur.high = Math.max(cur.high, bar.high);
      cur.low = Math.min(cur.low, bar.low);
      cur.close = bar.close;
      cur.volume += bar.volume || 0;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

function generateSyntheticBars(symbol, count = 300, intervalMinutes = 15, subMinuteSeconds = 0, tickCount = 0) {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const basePrice =
    BASE_PRICES[clean] ||
    (clean.endsWith('JPY') ? 150.0 : clean.includes('USD') && clean.length === 6 ? 1.1 : 100.0);
  const volatility = basePrice * 0.0018;
  const now = Date.now();
  let stepMs = intervalMinutes * 60 * 1000;
  if (tickCount > 0) {
    stepMs = Math.max(1000, Math.round(tickCount * 60));
  } else if (subMinuteSeconds > 0) {
    stepMs = subMinuteSeconds * 1000;
  }
  const bars = [];
  let currentPrice = basePrice * 0.98;

  for (let i = count; i >= 0; i--) {
    const time = now - i * stepMs;
    const seed = Math.sin(time / 100000) * 10000;
    const change = (seed - Math.floor(seed) - 0.495) * (subMinuteSeconds > 0 || tickCount > 0 ? volatility * 0.3 : volatility);
    const open = currentPrice;
    const close = open + change;
    const high = Math.max(open, close) + Math.abs(change) * 0.5 * (1 + ((seed * 3) % 1));
    const low = Math.min(open, close) - Math.abs(change) * 0.5 * (1 + ((seed * 5) % 1));
    const volume = tickCount > 0 ? tickCount : Math.round(100 + Math.abs(seed % 500));
    bars.push({ time, open, high, low, close, volume });
    currentPrice = close;
  }
  return bars;
}

async function fetchMarketBars(symbol, tf) {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const { interval, range, subMinuteSeconds, tickBars, rangeBars, aggregateMinutes } = resolveYahooTimeframe(tf);
  const cacheKey = `${clean}:${interval}:${range}:${subMinuteSeconds || 0}:${tickBars || 0}:${rangeBars || 0}:${aggregateMinutes || 0}`;
  const cached = marketDataCache.get(cacheKey);

  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.bars;
  }

  const pendingReq = inFlightBars.get(cacheKey);
  if (pendingReq) return pendingReq;

  const task = (async () => {
    // If tick bars or range bars requested, return specialized synthetic/real tick series
    if (tickBars) {
      const bars = generateSyntheticBars(clean, 300, 1, 0, tickBars);
      setCachedBars(cacheKey, bars);
      return bars;
    }
    if (rangeBars) {
      const bars = generateSyntheticBars(clean, 300, 1, 0, 100);
      setCachedBars(cacheKey, bars);
      return bars;
    }

    if (!OFFLINE_TEST_MODE) {
      const ySymbol = resolveYahooSymbol(clean);
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySymbol)}?interval=${interval}&range=${range}`;

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) {
          const data = await res.json();
          const result = data?.chart?.result?.[0];
          if (result && Array.isArray(result.timestamp)) {
            const timestamps = result.timestamp;
            const quotes = result.indicators?.quote?.[0] || {};
            const opens = quotes.open || [];
            const highs = quotes.high || [];
            const lows = quotes.low || [];
            const closes = quotes.close || [];
            const volumes = quotes.volume || [];

            const bars = [];
            for (let i = 0; i < timestamps.length; i++) {
              const t = timestamps[i] * 1000;
              const o = opens[i];
              const h = highs[i];
              const l = lows[i];
              const c = closes[i];
              const v = volumes[i] || 0;
              if (o != null && h != null && l != null && c != null) {
                bars.push({ time: t, open: o, high: h, low: l, close: c, volume: v });
              }
            }
            if (bars.length > 0) {
              bars.sort((a, b) => a.time - b.time);

              if (subMinuteSeconds) {
                const subBars = [];
                const count = Math.max(1, Math.round(60 / subMinuteSeconds));
                const subMs = subMinuteSeconds * 1000;
                for (const b of bars) {
                  const bRange = Math.max(0, b.high - b.low);
                  const volPerSub = Math.max(1, Math.round((b.volume || 10) / count));
                  for (let i = 0; i < count; i++) {
                    const subOpen = i === 0 ? b.open : subBars[subBars.length - 1].close;
                    const subClose = i === count - 1 ? b.close : subOpen + (b.close - b.open) / count;
                    const subHigh = Math.max(subOpen, subClose, Math.min(b.high, Math.max(subOpen, subClose) + bRange * 0.15));
                    const subLow = Math.min(subOpen, subClose, Math.max(b.low, Math.min(subOpen, subClose) - bRange * 0.15));
                    subBars.push({
                      time: b.time + i * subMs,
                      open: subOpen,
                      high: subHigh,
                      low: subLow,
                      close: subClose,
                      volume: volPerSub,
                    });
                  }
                }
                setCachedBars(cacheKey, subBars);
                return subBars;
              }

              const finalBars = aggregateMinutes ? aggregateMarketBars(bars, aggregateMinutes) : bars;
              setCachedBars(cacheKey, finalBars);
              return finalBars;
            }
          }
        }
      } catch {
        // Network or rate-limit fallback
      }
    }

    const intervalMinutes = aggregateMinutes || (interval.endsWith('m')
      ? parseInt(interval, 10)
      : interval.endsWith('d')
      ? 1440
      : 15);
    const fallback = generateSyntheticBars(clean, 300, intervalMinutes || 15, subMinuteSeconds || 0);
    setCachedBars(cacheKey, fallback);
    return fallback;
  })();

  inFlightBars.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightBars.delete(cacheKey);
  }
}

// ---- storage ------------------------------------------------------------

function emptyConfig() {
  return {
    app: null,
    tokens: null,
    accounts: [],
    enabledLiveAccounts: [],
    authError: null,
    brokers: {},
  };
}

async function readConfig() {
  try {
    const data = JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));
    return {
      app: data.app ?? null,
      tokens: data.tokens ?? null,
      accounts: Array.isArray(data.accounts) ? data.accounts : [],
      enabledLiveAccounts: Array.isArray(data.enabledLiveAccounts) ? data.enabledLiveAccounts : [],
      authError: typeof data.authError === 'string' ? data.authError : null,
      brokers: data.brokers && typeof data.brokers === 'object' ? data.brokers : {},
    };
  } catch {
    return emptyConfig();
  }
}

async function writeConfig(config) {
  await fs.mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await fs.chmod(CONFIG_DIR, 0o700).catch(() => undefined);
  const tmp = `${CONFIG_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  await fs.rename(tmp, CONFIG_FILE);
  await fs.chmod(CONFIG_FILE, 0o600).catch(() => undefined);
}

// ---- cTrader transport helpers -------------------------------------------

function openSocket(environment) {
  const url = DEFAULT_CTRADER_HOSTS[environment];
  if (!url) throw new Error(`Unknown cTrader environment: ${environment}`);
  return new WebSocket(url, {
    handshakeTimeout: 20_000,
    maxPayload: 2 * 1024 * 1024,
    headers: { Origin: `http://127.0.0.1:${PORT}` },
  });
}

function waitOpen(upstream) {
  if (upstream.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out connecting to broker'));
    }, 20_000);

    const cleanup = () => {
      clearTimeout(timer);
      upstream.off('open', onOpen);
      upstream.off('error', onError);
      upstream.off('close', onClose);
    };
    const onOpen = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('Could not connect to broker')); };
    const onClose = () => { cleanup(); reject(new Error('Broker connection closed')); };

    upstream.on('open', onOpen);
    upstream.on('error', onError);
    upstream.on('close', onClose);
  });
}

function sendRequest(upstream, pending, payloadType, payload, timeoutMs = 25_000) {
  if (upstream.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error('Broker is not connected'));
  }
  const id = `srv-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Broker request timed out (payload ${payloadType})`));
    }, timeoutMs);

    pending.set(id, { resolve, reject, timer });
    try {
      upstream.send(JSON.stringify({ clientMsgId: id, payloadType, payload }));
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function attachUpstream(upstream, pending, onMessage) {
  const onData = (data) => {
    let message;
    try { message = JSON.parse(data.toString()); } catch { return; }
    if (message.payloadType === 51) return;

    if (message.clientMsgId && pending.has(message.clientMsgId)) {
      const entry = pending.get(message.clientMsgId);
      pending.delete(message.clientMsgId);
      clearTimeout(entry.timer);
      if (Number(message.payloadType) === 2142) {
        const payload = message.payload || {};
        entry.reject(new Error([payload.errorCode, payload.description].filter(Boolean).join(': ') || 'Broker error'));
      } else {
        entry.resolve(message.payload || {});
      }
      return;
    }
    onMessage?.(message);
  };
  upstream.on('message', onData);
  upstream.on('error', () => undefined);
  return () => {
    upstream.off('message', onData);
  };
}

async function probeAccounts(config, environment, accessToken) {
  const upstream = openSocket(environment);
  const pending = new Map();
  attachUpstream(upstream, pending);
  try {
    await waitOpen(upstream);
    await sendRequest(upstream, pending, 2100, {
      clientId: config.app.clientId,
      clientSecret: config.app.clientSecret,
    });
    const payload = await sendRequest(upstream, pending, 2149, { accessToken });
    const accounts = Array.isArray(payload.ctidTraderAccount) ? payload.ctidTraderAccount : [];
    const results = [];

    for (const account of accounts) {
      const accountId = Number(account.ctidTraderAccountId);
      const isLive = account.isLive === true ? 'live' : account.isLive === false ? 'demo' : environment;
      if (isLive !== environment) continue;

      const broker = account.brokerTitleShort ? String(account.brokerTitleShort) : undefined;
      const login = account.traderLogin ? Number(account.traderLogin) : undefined;
      let balance;
      let balanceFormatted;
      let currency = 'USD';

      try {
        await sendRequest(upstream, pending, 2102, { ctidTraderAccountId: accountId, accessToken });
        const traderRes = await sendRequest(upstream, pending, 2121, { ctidTraderAccountId: accountId });
        if (traderRes?.trader) {
          const t = traderRes.trader;
          const digits = t.moneyDigits ?? 2;
          balance = t.balance / Math.pow(10, digits);
          if (t.depositAssetId === 2) currency = 'EUR';
          else if (t.depositAssetId === 3) currency = 'GBP';
          const prefix = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : currency === 'USD' ? '$' : `${currency} `;
          balanceFormatted = `${prefix}${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        }
      } catch {
        /* balance check optional */
      }

      results.push({
        handle: crypto.createHash('sha256').update(`${accountId}:${environment}`).digest('hex').slice(0, 24),
        accountId,
        environment,
        broker,
        login,
        balance,
        balanceFormatted,
        currency,
      });
    }
    return results;
  } finally {
    upstream.close();
  }
}

// ---- HTTP Request Handling & Security -------------------------------------

function sendJson(res, statusCode, body) {
  const data = JSON.stringify(body);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
  });
  res.end(data);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Object.assign(new Error('Payload too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCookie(req, name) {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escapeRegExp(name)}=([^;]*)`));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function sanitizeBrokerCredentials(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('Invalid credentials object'), { status: 400 });
  }
  const entries = Object.entries(raw);
  if (entries.length > 20) {
    throw Object.assign(new Error('Too many credential fields'), { status: 400 });
  }
  const clean = {};
  for (const [k, v] of entries) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') {
      continue;
    }
    if (typeof v === 'string') clean[k] = v.slice(0, 2048);
    else if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v;
    else if (typeof v === 'boolean') clean[k] = v;
    else if (v === null) clean[k] = null;
  }
  return clean;
}

function isAuthenticated(req) {
  if (!AUTH_TOKEN) return true;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    if (safeEqual(authHeader.slice(7), AUTH_TOKEN)) return true;
  }
  const cookieToken = getCookie(req, 'omni_auth');
  if (cookieToken) {
    const expiresAt = authSessions.get(cookieToken);
    if (expiresAt && Date.now() < expiresAt) return true;
    if (expiresAt) authSessions.delete(cookieToken);
  }
  return false;
}

const TOKEN_LOGIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OmniTrading — Authentication Required</title>
  <style>
    body {
      margin: 0; padding: 0; background: #0b0f19; color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex; align-items: center; justify-content: center; min-height: 100vh;
    }
    .card {
      background: #0f172a; border: 1px solid #334155; border-radius: 12px;
      padding: 32px; width: 100%; max-width: 400px; box-shadow: 0 20px 40px rgba(0,0,0,0.6);
      text-align: center;
    }
    .icon { font-size: 36px; margin-bottom: 12px; }
    h1 { margin: 0 0 8px 0; font-size: 20px; font-weight: 700; }
    p { margin: 0 0 24px 0; font-size: 13px; color: #94a3b8; line-height: 1.4; }
    input {
      width: 100%; box-sizing: border-box; padding: 10px 14px; border-radius: 8px;
      border: 1px solid #334155; background: #1e293b; color: #f8fafc; font-size: 14px;
      margin-bottom: 16px; outline: none;
    }
    input:focus { border-color: #38bdf8; }
    button {
      width: 100%; padding: 10px 14px; border-radius: 8px; border: none;
      background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer;
    }
    button:hover { background: #1d4ed8; }
    .error {
      display: none; background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3);
      color: #f87171; padding: 8px 12px; border-radius: 6px; font-size: 12px; margin-bottom: 16px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🔒</div>
    <h1>OmniTrading Protected Instance</h1>
    <p>This instance is running with token authentication enabled. Enter your OMNI_AUTH_TOKEN to proceed.</p>
    <div id="err" class="error"></div>
    <form id="auth-form">
      <input type="password" id="token-input" placeholder="Enter OMNI_AUTH_TOKEN" required autofocus />
      <button type="submit">Authenticate</button>
    </form>
  </div>
  <script>
    document.getElementById('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('err');
      errEl.style.display = 'none';
      const token = document.getElementById('token-input').value.trim();
      try {
        const res = await fetch('/api/login-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token })
        });
        if (res.ok) {
          window.location.reload();
        } else {
          const data = await res.json().catch(() => ({}));
          errEl.textContent = data.error || 'Invalid token';
          errEl.style.display = 'block';
        }
      } catch (err) {
        errEl.textContent = 'Connection failed';
        errEl.style.display = 'block';
      }
    });
  </script>
</body>
</html>`;

const ALLOWED_HOSTS_ENV = new Set(
  String(process.env.OMNI_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);

function validateSecurity(req, res) {
  // 1. Validate Host header strictly (prevent DNS rebinding such as localhost.evil.com)
  const hostname = parseHostname(req.headers.host);
  const configuredHost = String(HOST || '').toLowerCase();
  const isHostValid =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    ALLOWED_HOSTS_ENV.has(hostname) ||
    (configuredHost !== '0.0.0.0' && Boolean(configuredHost) && hostname === configuredHost) ||
    (configuredHost === '0.0.0.0' && ALLOWED_HOSTS_ENV.size === 0 && Boolean(AUTH_TOKEN) && Boolean(hostname));

  if (!isHostValid) {
    sendJson(res, 403, { error: 'Forbidden: Invalid Host header' });
    return false;
  }

  // Cross-Origin check for state-changing requests and WebSocket upgrades (CSWSH protection)
  const isUpgrade = String(req.headers.upgrade || '').toLowerCase() === 'websocket';
  if (isUpgrade || ['POST', 'PUT', 'DELETE'].includes(req.method || '')) {
    const origin = req.headers.origin;
    if (origin) {
      let originHostname = '';
      try {
        const originUrl = new URL(origin);
        originHostname = originUrl.hostname.toLowerCase();
      } catch {
        sendJson(res, 403, { error: 'Forbidden: Cross-origin request rejected' });
        return false;
      }
      const isOriginValid =
        originHostname === 'localhost' ||
        originHostname === '127.0.0.1' ||
        originHostname === '::1' ||
        originHostname === hostname ||
        (configuredHost !== '0.0.0.0' && originHostname === configuredHost);
      if (!isOriginValid) {
        sendJson(res, 403, { error: 'Forbidden: Cross-origin request rejected' });
        return false;
      }
    }
  }

  // 2. Check external auth token
  if (AUTH_TOKEN) {
    const rawUrl = req.url || '/';
    const isLoginEndpoint = rawUrl.startsWith('/api/login-token');

    if (!isAuthenticated(req) && !isLoginEndpoint) {
      if (rawUrl.startsWith('/api/') || req.method !== 'GET') {
        sendJson(res, 401, { error: 'Unauthorized: Valid OMNI_AUTH_TOKEN required' });
        return false;
      }
      // For browser page requests, serve the token authentication form
      res.writeHead(401, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
      });
      res.end(TOKEN_LOGIN_HTML);
      return false;
    }
  }

  return true;
}

// Session Token verification for trading & auth modification endpoints
function requireSessionToken(req, res) {
  const token = String(req.headers['x-omni-session'] || '');
  if (!token || !safeEqual(token, SESSION_TOKEN)) {
    sendJson(res, 403, { error: 'Forbidden: Invalid or missing session token (CSRF protection)' });
    return false;
  }
  return true;
}

// ---- Auto-Updater & System Version Service --------------------------------
let updateCache = { timestamp: 0, data: null };
let inFlightUpdate = null;
const UPDATE_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes

async function getUpdateStatus() {
  if (updateCache.data && Date.now() - updateCache.timestamp < UPDATE_CACHE_TTL_MS) {
    return updateCache.data;
  }
  if (inFlightUpdate) return inFlightUpdate;

  inFlightUpdate = (async () => {
    const isGitRepo = fsSync.existsSync(path.join(APP_DIR, '.git'));
    let localSha = '';
    if (isGitRepo) {
      try {
        const { stdout } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
          cwd: APP_DIR,
          encoding: 'utf8',
          timeout: 4000,
        });
        if (stdout) localSha = stdout.trim();
      } catch {
        /* ignore git lookup error */
      }
    }

    let remoteSha = '';
    let commitMessage = '';
    let commitDate = '';
    let updateAvailable = false;

    if (!OFFLINE_TEST_MODE) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO_SLUG}/commits/main`, {
          headers: {
            'User-Agent': 'OmniTrading-Desktop',
            Accept: 'application/vnd.github.v3+json',
          },
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          const info = await res.json();
          if (info && info.sha) {
            remoteSha = info.sha.slice(0, 7);
            commitMessage = (info.commit?.message || '').split('\n')[0].slice(0, 100);
            commitDate = info.commit?.author?.date || '';
            if (localSha && remoteSha && localSha !== remoteSha) {
              updateAvailable = true;
            }
          }
        }
      } catch {
        // Offline or rate-limited
      }
    }

    const result = {
      updateAvailable,
      currentVersion: PKG_VERSION,
      currentCommit: localSha || 'local',
      latestCommit: remoteSha || localSha || 'latest',
      commitMessage: commitMessage || 'Latest OmniTrading improvements',
      commitDate,
      isGitRepo,
    };

    updateCache = { timestamp: Date.now(), data: result };
    return result;
  })();

  try {
    return await inFlightUpdate;
  } finally {
    inFlightUpdate = null;
  }
}

// ---- Main Server Router ---------------------------------------------------

const server = http.createServer(async (req, res) => {
  if (!validateSecurity(req, res)) return;

  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // Health Check
    if (pathname === '/api/health') {
      sendJson(res, 200, { ok: true, name: 'OmniTrading', version: PKG_VERSION });
      return;
    }

    // Token Login (Sets opaque HttpOnly, SameSite=Strict session cookie)
    if (pathname === '/api/login-token' && req.method === 'POST') {
      const clientIp = req.socket?.remoteAddress || 'unknown';
      const now = Date.now();
      const attempt = loginAttempts.get(clientIp);
      if (attempt && now < attempt.resetAt && attempt.count >= LOGIN_MAX_ATTEMPTS) {
        sendJson(res, 429, { error: 'Too many failed attempts. Please wait a few minutes.' });
        return;
      }

      const body = await readJson(req);
      if (AUTH_TOKEN && safeEqual(String(body.token || ''), AUTH_TOKEN)) {
        loginAttempts.delete(clientIp);
        pruneSecurityMaps();
        const sessionId = crypto.randomBytes(32).toString('hex');
        authSessions.set(sessionId, now + AUTH_SESSION_TTL_MS);
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': `omni_auth=${sessionId}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(AUTH_SESSION_TTL_MS / 1000)}`,
        });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      pruneSecurityMaps();
      const nextCount = attempt && now < attempt.resetAt ? attempt.count + 1 : 1;
      loginAttempts.set(clientIp, {
        count: nextCount,
        resetAt: attempt && now < attempt.resetAt ? attempt.resetAt : now + LOGIN_WINDOW_MS,
      });
      sendJson(res, 401, { error: 'Invalid access token' });
      return;
    }

    // Token Logout (Invalidates opaque session & clears cookie)
    if (pathname === '/api/logout-token' && req.method === 'POST') {
      const cookieToken = getCookie(req, 'omni_auth');
      if (cookieToken) authSessions.delete(cookieToken);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': `omni_auth=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // Session Info
    if (pathname === '/api/session' && req.method === 'GET') {
      sendJson(res, 200, {
        sessionToken: SESSION_TOKEN,
        killSwitchActive,
        maxOrderVolume,
      });
      return;
    }

    // Trading Guardrails: Kill Switch
    if (pathname === '/api/trade/killswitch' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);
      killSwitchActive = Boolean(body.active);
      sendJson(res, 200, { ok: true, killSwitchActive });
      return;
    }

    // Trading Guardrails: Enable Live Account Trading
    if (pathname === '/api/trade/account/enable-trading' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);
      const handle = String(body.handle || '');
      const acknowledged = Boolean(body.riskAcknowledged);

      if (!handle || !acknowledged) {
        sendJson(res, 400, { error: 'Account handle and explicit risk acknowledgment are required.' });
        return;
      }

      const config = await readConfig();
      if (!config.enabledLiveAccounts.includes(handle)) {
        config.enabledLiveAccounts.push(handle);
        await writeConfig(config);
      }
      sendJson(res, 200, { ok: true, handle, tradingEnabled: true });
      return;
    }

    // Trading Guardrails: Order Validation & Execution Verification
    if (pathname === '/api/trade/validate-order' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);

      if (killSwitchActive) {
        sendJson(res, 403, { error: 'Trading is currently blocked by the topbar Kill Switch.' });
        return;
      }

      const volume = Number(body.volume);
      if (!Number.isFinite(volume) || volume <= 0) {
        sendJson(res, 400, { error: 'Invalid order volume: must be greater than 0.' });
        return;
      }

      if (volume > maxOrderVolume) {
        sendJson(res, 400, {
          error: `Order volume (${volume}) exceeds server-enforced safety limit of ${maxOrderVolume} lots.`,
        });
        return;
      }

      // Check live account permission if live (case-insensitive to block 'LIVE' bypass)
      const environment = String(body.environment || 'paper').trim().toLowerCase();
      if (environment === 'live') {
        const config = await readConfig();
        if (!config.enabledLiveAccounts.includes(String(body.accountHandle || ''))) {
          sendJson(res, 403, {
            error: 'Live trading is disabled for this account. Enable it in settings after acknowledging risk.',
          });
          return;
        }
      }

      // Audit log entry (sanitized, no credentials)
      orderAuditLog.unshift({
        id: `ord-${crypto.randomUUID()}`,
        symbol: String(body.symbol || '').slice(0, 32),
        side: String(body.side || '').slice(0, 16),
        volume,
        time: new Date().toISOString(),
        environment,
      });
      if (orderAuditLog.length > 500) orderAuditLog.pop();

      sendJson(res, 200, { ok: true, validated: true });
      return;
    }

    // Order Audit Log
    if (pathname === '/api/trade/logs' && req.method === 'GET') {
      sendJson(res, 200, { logs: orderAuditLog });
      return;
    }

    // Indicators Catalog API: loads standard indicators and user custom indicators
    if (pathname === '/api/indicators' && req.method === 'GET') {
      const list = [];
      const dirs = [
        { path: path.join(APP_DIR, 'indicators'), prefix: '/indicators/' },
        { path: CUSTOM_INDICATORS_DIR, prefix: '/custom-indicators/' },
      ];

      for (const d of dirs) {
        try {
          const files = await fs.readdir(d.path);
          for (const file of files) {
            if (file.startsWith('.')) continue;
            if (file.endsWith('.pine') || file.endsWith('.js') || file.endsWith('.ts')) {
              let name = file.replace(/\.(pine|js|ts)$/, '').replace(/[-_]/g, ' ');
              name = name.replace(/\b\w/g, (c) => c.toUpperCase());
              list.push({
                name,
                url: `${d.prefix}${file}`,
                language: file.endsWith('.pine') ? 'pine' : 'typescript',
                enabled: false,
              });
            }
          }
        } catch {
          /* directory might not exist */
        }
      }
      sendJson(res, 200, list);
      return;
    }

    // Save Custom Indicator Script (Pine Script / TypeScript)
    if (pathname === '/api/indicators' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);
      const code = String(body.code || '').trim();
      const rawName = String(body.name || 'custom_indicator').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
      let rawFilename = String(body.filename || '').trim();

      if (!code) {
        sendJson(res, 400, { error: 'Indicator code cannot be empty.' });
        return;
      }

      if (!rawFilename) {
        rawFilename = `${(rawName || 'custom_indicator').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_')}.pine`;
      }

      // Security: Sanitize filename to prevent directory traversal and hidden dotfiles
      const safeFilename = path.basename(rawFilename).replace(/[^a-zA-Z0-9._-]/g, '_');
      if (
        !safeFilename ||
        safeFilename.startsWith('.') ||
        (!safeFilename.endsWith('.pine') && !safeFilename.endsWith('.js') && !safeFilename.endsWith('.ts'))
      ) {
        sendJson(res, 400, { error: 'Invalid indicator file extension: must be a non-hidden .pine, .js, or .ts file' });
        return;
      }

      await fs.mkdir(CUSTOM_INDICATORS_DIR, { recursive: true });
      const targetPath = path.resolve(CUSTOM_INDICATORS_DIR, safeFilename);
      if (!targetPath.startsWith(path.resolve(CUSTOM_INDICATORS_DIR) + path.sep)) {
        sendJson(res, 403, { error: 'Forbidden indicator target path' });
        return;
      }

      await fs.writeFile(targetPath, code, 'utf8');

      sendJson(res, 200, {
        ok: true,
        filename: safeFilename,
        url: `/custom-indicators/${safeFilename}`,
        name: rawName || safeFilename,
      });
      return;
    }

    // Broker Auth Status
    if (pathname === '/api/auth/status' && req.method === 'GET') {
      const config = await readConfig();
      sendJson(res, 200, {
        appConfigured: Boolean(config.app?.clientId && config.app?.clientSecret),
        loggedIn: Boolean(config.tokens?.accessToken),
        redirectUri: REDIRECT_URI,
        authError: config.authError,
      });
      return;
    }

    // Save User App Credentials (BYOC)
    if (pathname === '/api/auth/app' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);
      const clientId = String(body.clientId || '').trim();
      const clientSecret = String(body.clientSecret || '').trim();

      if (!clientId || !clientSecret) {
        sendJson(res, 400, { error: 'Client ID and Client Secret are both required.' });
        return;
      }

      const config = await readConfig();
      config.app = { clientId, clientSecret };
      config.authError = null;
      await writeConfig(config);
      sendJson(res, 200, { ok: true });
      return;
    }

    // cTrader OAuth Authorization URL
    if (pathname === '/api/auth/url' && req.method === 'GET') {
      const config = await readConfig();
      if (!config.app?.clientId || !config.app?.clientSecret) {
        sendJson(res, 400, { error: 'Save your cTrader Client ID and Client Secret first.' });
        return;
      }
      const now = Date.now();
      for (const [k, created] of pendingOAuthStates) {
        if (now - created > OAUTH_STATE_TTL_MS) pendingOAuthStates.delete(k);
      }
      const state = crypto.randomBytes(24).toString('hex');
      pendingOAuthStates.set(state, now);

      const authUrl = new URL('https://openapi.ctrader.com/apps/auth');
      authUrl.searchParams.set('client_id', config.app.clientId);
      authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
      authUrl.searchParams.set('scope', 'trading');
      authUrl.searchParams.set('state', state);

      sendJson(res, 200, { url: authUrl.toString(), redirectUri: REDIRECT_URI });
      return;
    }

    // cTrader OAuth Callback (exchanges code for token strictly server-side)
    if (pathname === '/api/auth/callback' && req.method === 'GET') {
      const errParam = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state') || '';
      const config = await readConfig();

      if (errParam) {
        config.authError = `OAuth error: ${String(errParam).slice(0, 120)}`;
        await writeConfig(config);
        sendText(res, 400, `cTrader authorization failed: ${errParam}. You may close this tab.`);
        return;
      }

      const createdAt = pendingOAuthStates.get(state);
      pendingOAuthStates.delete(state);
      if (!createdAt || Date.now() - createdAt > OAUTH_STATE_TTL_MS) {
        config.authError = 'OAuth state invalid or expired. Please try connecting again.';
        await writeConfig(config);
        sendText(res, 400, 'Invalid or expired OAuth state. Please close this tab and try again from OmniTrading.');
        return;
      }

      if (!code || !config.app?.clientId || !config.app?.clientSecret) {
        sendText(res, 400, 'Missing authorization code or broker app credentials.');
        return;
      }

      try {
        const tokenUrl = new URL('https://openapi.ctrader.com/apps/token');
        tokenUrl.searchParams.set('grant_type', 'authorization_code');
        tokenUrl.searchParams.set('code', code);
        tokenUrl.searchParams.set('redirect_uri', REDIRECT_URI);
        tokenUrl.searchParams.set('client_id', config.app.clientId);
        tokenUrl.searchParams.set('client_secret', config.app.clientSecret);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        const tokenRes = await fetch(tokenUrl.toString(), { signal: controller.signal });
        clearTimeout(timer);
        const tokenData = await tokenRes.json().catch(() => ({}));

        if (!tokenRes.ok || !tokenData.accessToken) {
          const msg = tokenData.description || tokenData.errorCode || 'Token exchange failed';
          config.authError = msg;
          await writeConfig(config);
          sendText(res, 502, `cTrader token exchange failed: ${msg}`);
          return;
        }

        config.tokens = {
          accessToken: tokenData.accessToken,
          refreshToken: tokenData.refreshToken || null,
          expiresIn: tokenData.expiresIn || null,
          obtainedAt: Date.now(),
        };
        config.authError = null;

        // Probe both demo and live accounts
        const accounts = [];
        for (const env of ['demo', 'live']) {
          try {
            const probed = await probeAccounts(config, env, tokenData.accessToken);
            accounts.push(...probed);
          } catch {
            /* environment probe optional if user has only demo or live */
          }
        }
        config.accounts = accounts;
        await writeConfig(config);

        res.writeHead(302, { Location: '/connected.html', 'Cache-Control': 'no-store' });
        res.end();
        return;
      } catch (err) {
        const msg = err?.message || 'Failed to complete cTrader OAuth callback';
        config.authError = msg;
        await writeConfig(config);
        sendText(res, 502, `cTrader connection error: ${msg}`);
        return;
      }
    }

    // Sign out
    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const config = await readConfig();
      config.tokens = null;
      config.accounts = [];
      await writeConfig(config);
      sendJson(res, 200, { ok: true });
      return;
    }

    // Delete All Local Data / Log Out completely
    if (pathname === '/api/auth/delete-all-data' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      await fs.rm(CONFIG_FILE, { force: true });
      sendJson(res, 200, { ok: true, message: 'All local credentials deleted.' });
      return;
    }

    // Market Data Candlestick Feed (Forex, Commodities, Crypto, Equities)
    if (pathname === '/api/market/bars' && req.method === 'GET') {
      const sym = url.searchParams.get('symbol') || 'EURUSD';
      const tf = url.searchParams.get('timeframe') || '15';
      const bars = await fetchMarketBars(sym, tf);
      sendJson(res, 200, { symbol: sym, timeframe: tf, bars });
      return;
    }

    // Market Data Real-time Quote Lookup
    if (pathname === '/api/market/quote' && req.method === 'GET') {
      const sym = url.searchParams.get('symbol') || 'EURUSD';
      const bars = await fetchMarketBars(sym, '1');
      const latest = bars[bars.length - 1];
      const price = latest ? latest.close : 1.0;
      const cleanSym = sym.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const fxCodes = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD']);
      const isFx = cleanSym.length === 6 && fxCodes.has(cleanSym.slice(0, 3)) && fxCodes.has(cleanSym.slice(3, 6));
      const spread = isFx
        ? (cleanSym.endsWith('JPY') ? 0.01 : 0.0001) * 1.2
        : price * 0.00015;
      const digits = isFx
        ? (cleanSym.endsWith('JPY') ? 3 : 5)
        : price >= 100 ? 2 : price >= 1 ? 4 : 6;
      sendJson(res, 200, {
        symbol: sym,
        bid: Number((price - spread / 2).toFixed(digits)),
        ask: Number((price + spread / 2).toFixed(digits)),
        time: latest ? latest.time : Date.now(),
      });
      return;
    }

    // Multi-Broker Configuration: List configured brokers
    if (pathname === '/api/brokers/saved' && req.method === 'GET') {
      const config = await readConfig();
      const saved = {};
      for (const [id, creds] of Object.entries(config.brokers || {})) {
        saved[id] = {
          configured: true,
          environment: creds.environment || 'demo',
          accountNumber: creds.accountNumber || creds.accountId || creds.login || 'Active',
        };
      }
      sendJson(res, 200, { brokers: saved });
      return;
    }

    // Multi-Broker Configuration: Save broker credentials securely
    if (pathname === '/api/brokers/save' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);
      const brokerId = String(body.brokerId || '').trim();
      if (!brokerId || !/^[a-z0-9-]+$/i.test(brokerId) || brokerId === '__proto__' || brokerId === 'constructor') {
        sendJson(res, 400, { error: 'Valid brokerId is required' });
        return;
      }
      const credentials = sanitizeBrokerCredentials(body.credentials || {});
      const config = await readConfig();
      if (!config.brokers || typeof config.brokers !== 'object') config.brokers = {};
      config.brokers[brokerId] = credentials;
      await writeConfig(config);
      sendJson(res, 200, { ok: true, brokerId });
      return;
    }

    // Multi-Broker Configuration: Disconnect broker
    if (pathname === '/api/brokers/disconnect' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;
      const body = await readJson(req);
      const brokerId = String(body.brokerId || '').trim();
      if (!brokerId || !/^[a-z0-9-]+$/i.test(brokerId)) {
        sendJson(res, 400, { error: 'Valid brokerId is required' });
        return;
      }
      const config = await readConfig();
      if (config.brokers && Object.hasOwn(config.brokers, brokerId)) {
        delete config.brokers[brokerId];
        await writeConfig(config);
      }
      sendJson(res, 200, { ok: true, brokerId });
      return;
    }

    // Accounts list (includes accountId so cTrader WS client sends the correct ctidTraderAccountId)
    if (pathname === '/api/accounts' && req.method === 'GET') {
      const config = await readConfig();
      sendJson(res, 200, {
        accounts: config.accounts.map((a) => ({
          handle: a.handle,
          accountId: a.accountId,
          environment: a.environment,
          broker: a.broker,
          login: a.login,
          balance: a.balance,
          balanceFormatted: a.balanceFormatted,
          currency: a.currency,
        })),
      });
      return;
    }

    // System: Check for updates (from GitHub main)
    if (pathname === '/api/system/update-status' && req.method === 'GET') {
      const status = await getUpdateStatus();
      sendJson(res, 200, status);
      return;
    }

    // System: Perform 1-click update
    if (pathname === '/api/system/perform-update' && req.method === 'POST') {
      if (!requireSessionToken(req, res)) return;

      const isGitRepo = fsSync.existsSync(path.join(APP_DIR, '.git'));
      if (!isGitRepo) {
        sendJson(res, 400, {
          success: false,
          error: `This installation is not a Git repository. To update, pull changes via Git or download the latest release from https://github.com/${GITHUB_REPO_SLUG}`,
        });
        return;
      }

      try {
        const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], {
          cwd: APP_DIR,
          encoding: 'utf8',
          timeout: 10000,
        });
        if (statusOut.trim()) {
          sendJson(res, 409, {
            success: false,
            error: 'Working tree has uncommitted changes. Commit or stash your edits before running auto-update.',
          });
          return;
        }
        const { stdout: branchOut } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: APP_DIR,
          encoding: 'utf8',
          timeout: 5000,
        });
        const branch = branchOut.trim();
        if (branch !== 'main') {
          sendJson(res, 409, {
            success: false,
            error: `Auto-update only supports the "main" branch (currently on "${branch || 'HEAD'}"). Switch to main before updating.`,
          });
          return;
        }

        console.log('[omni-update] Pulling latest changes from remote...');
        const isWin = process.platform === 'win32';
        try {
          await execFileAsync('git', ['pull', '--rebase', 'origin', 'main'], {
            cwd: APP_DIR,
            encoding: 'utf8',
            timeout: 45000,
          });
        } catch (pullErr) {
          console.error('[omni-update] git pull failed:', pullErr.stderr || pullErr.stdout || pullErr.message);
          sendJson(res, 500, {
            success: false,
            error: `git pull failed: ${pullErr.stderr || pullErr.stdout || pullErr.message || 'Unknown error'}`,
          });
          return;
        }

        console.log('[omni-update] Running patch-vela.cjs...');
        try {
          await execFileAsync(process.execPath, [path.join(APP_DIR, 'scripts', 'patch-vela.cjs')], {
            cwd: APP_DIR,
            encoding: 'utf8',
            timeout: 20000,
          });
        } catch (patchErr) {
          console.error('[omni-update] patch-vela.cjs failed:', patchErr.stderr || patchErr.stdout || patchErr.message);
          sendJson(res, 500, {
            success: false,
            error: `patch-vela.cjs failed: ${patchErr.stderr || patchErr.stdout || patchErr.message || 'Unknown error'}`,
          });
          return;
        }

        console.log('[omni-update] Rebuilding application bundle...');
        const esbuildBin = path.join(APP_DIR, 'node_modules', '.bin', isWin ? 'esbuild.cmd' : 'esbuild');
        let buildSucceeded = false;
        let lastBuildError = '';

        if (fsSync.existsSync(esbuildBin)) {
          try {
            await execFileAsync(esbuildBin, ESBUILD_PROD_ARGS, {
              cwd: APP_DIR,
              encoding: 'utf8',
              shell: isWin,
              timeout: 30000,
            });
            buildSucceeded = true;
          } catch (err) {
            lastBuildError = err.stderr || err.message || '';
          }
        }
        if (!buildSucceeded) {
          const directEsbuild = path.join(APP_DIR, 'node_modules', 'esbuild', 'bin', 'esbuild');
          try {
            await execFileAsync(process.execPath, [directEsbuild, ...ESBUILD_PROD_ARGS], {
              cwd: APP_DIR,
              encoding: 'utf8',
              timeout: 30000,
            });
            buildSucceeded = true;
          } catch (err) {
            lastBuildError = err.stderr || err.message || lastBuildError;
          }
        }

        if (!buildSucceeded) {
          console.error('[omni-update] esbuild failed:', lastBuildError);
          sendJson(res, 500, {
            success: false,
            error: `Failed to compile bundle: ${lastBuildError || 'Build failed'}`,
          });
          return;
        }

        // Reset cache
        updateCache = { timestamp: 0, data: null };

        console.log('[omni-update] Application updated successfully.');
        sendJson(res, 200, {
          success: true,
          message: 'OmniTrading updated successfully. Reloading application...',
        });
        return;
      } catch (err) {
        console.error('[omni-update] Update exception:', err);
        sendJson(res, 500, {
          success: false,
          error: err.message || 'Internal update error',
        });
        return;
      }
    }

    // Static Assets (strict allowlist: never serve .git/, .env, server/, scripts/, tests/, package.json)
    let relative = pathname === '/' ? 'index.html' : pathname.slice(1);
    try {
      relative = decodeURIComponent(relative);
    } catch {
      sendJson(res, 400, { error: 'Bad request' });
      return;
    }
    const normalizedRel = path.posix.normalize(relative.replace(/\\/g, '/')).replace(/^\/+/, '');
    const hasDotSegment = normalizedRel.split('/').some((seg) => seg.startsWith('.') || seg === '..');
    const isAllowed =
      !hasDotSegment &&
      (STATIC_ALLOWLIST_FILES.has(normalizedRel) ||
        STATIC_ALLOWLIST_PREFIXES.some((prefix) => normalizedRel.startsWith(prefix)));

    if (!isAllowed) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }

    const baseDir = normalizedRel.startsWith('custom-indicators/') ? CUSTOM_INDICATORS_DIR : APP_DIR;
    const relFromBase = normalizedRel.startsWith('custom-indicators/')
      ? normalizedRel.slice('custom-indicators/'.length)
      : normalizedRel;
    const resolved = path.resolve(baseDir, relFromBase);
    if (!resolved.startsWith(path.resolve(baseDir) + path.sep)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }

    try {
      const stat = await fs.stat(resolved);
      if (stat.isFile()) {
        const ext = path.extname(resolved).toLowerCase();
        const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
        const lastModified = stat.mtime.toUTCString();
        const isLongCached =
          LONG_CACHE_FILES.has(normalizedRel) ||
          IMMUTABLE_CACHE_PREFIXES.some((prefix) => normalizedRel.startsWith(prefix));
        const cacheControl = isLongCached ? 'public, max-age=86400' : 'no-cache';

        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, {
            ...SECURITY_HEADERS,
            etag,
            'last-modified': lastModified,
            'cache-control': cacheControl,
          });
          res.end();
          return;
        }

        const acceptEncoding = String(req.headers['accept-encoding'] || '');
        const shouldGzip =
          COMPRESSIBLE_EXTS.has(ext) && stat.size > 1024 && /\bgzip\b/i.test(acceptEncoding);

        const headers = {
          ...SECURITY_HEADERS,
          'content-type': MIME[ext] || 'application/octet-stream',
          etag,
          'last-modified': lastModified,
          'cache-control': cacheControl,
          vary: 'Accept-Encoding',
        };
        if (shouldGzip) {
          headers['content-encoding'] = 'gzip';
          res.writeHead(200, headers);
          createReadStream(resolved).pipe(zlib.createGzip({ level: 6 })).pipe(res);
        } else {
          headers['content-length'] = stat.size;
          res.writeHead(200, headers);
          createReadStream(resolved).pipe(res);
        }
        return;
      }
    } catch {
      /* not found */
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (error) {
    const status = Number((error && error.status) || 500);
    const message = (error && error.message) || 'Internal server error';
    sendJson(res, status, { error: message });
  }
});

// WebSocket Server for cTrader proxy
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

wss.on('connection', async (clientWs, req) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const handle = url.searchParams.get('account');

  clientWs.on('error', () => undefined);

  if (!handle) {
    try {
      clientWs.send(JSON.stringify({ payloadType: -2, payload: { error: 'Account handle is required' } }));
      clientWs.close();
    } catch {}
    return;
  }

  const config = await readConfig();
  const account = config.accounts.find((a) => a.handle === handle);
  if (!account || !config.tokens?.accessToken) {
    try {
      clientWs.send(JSON.stringify({ payloadType: -2, payload: { error: 'Account not configured or access token missing' } }));
      clientWs.close();
    } catch {}
    return;
  }

  let upstream;
  try {
    upstream = openSocket(account.environment);
  } catch (err) {
    try {
      clientWs.send(JSON.stringify({ payloadType: -2, payload: { error: `Failed to open upstream connection: ${err.message}` } }));
      clientWs.close();
    } catch {}
    return;
  }

  const pending = new Map();
  let clientReady = false;
  const detachUpstream = attachUpstream(upstream, pending, (message) => {
    if (clientReady && clientWs.readyState === WebSocket.OPEN) {
      try {
        clientWs.send(JSON.stringify(message));
      } catch {}
    }
  });
  const clearAllPending = () => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      try { entry.reject(new Error('Broker connection closed')); } catch {}
    }
    pending.clear();
  };

  upstream.on('error', (err) => {
    detachUpstream();
    clearAllPending();
    try {
      clientWs.send(JSON.stringify({ payloadType: -2, payload: { error: err.message || 'Upstream error' } }));
      clientWs.close();
    } catch {}
  });

  upstream.on('close', () => {
    detachUpstream();
    clearAllPending();
    try { clientWs.close(); } catch {}
  });

  clientWs.on('close', () => {
    detachUpstream();
    clearAllPending();
    try { upstream.close(); } catch {}
  });

  try {
    if (!config.app?.clientId || !config.app?.clientSecret) {
      throw new Error('cTrader app credentials are not configured.');
    }
    await waitOpen(upstream);
    // Authenticate application
    await sendRequest(upstream, pending, 2100, {
      clientId: config.app.clientId,
      clientSecret: config.app.clientSecret,
    });
    // Authenticate account
    await sendRequest(upstream, pending, 2102, {
      ctidTraderAccountId: account.accountId,
      accessToken: config.tokens.accessToken,
    });

    // Notify client ready before forwarding unsolicited upstream events
    clientReady = true;
    clientWs.send(JSON.stringify({ payloadType: -2, payload: { ready: true } }));

    // Proxy downstream messages (client -> upstream) with server-side safety guardrails
    clientWs.on('message', async (data) => {
      if (upstream.readyState !== WebSocket.OPEN) return;
      let parsed;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        return;
      }
      const payloadType = Number(parsed?.payloadType);
      // Enforce trading safety guardrails on new/amend order messages (2106 new, 2109 amend order).
      // Closing positions (2111) remains permitted during kill switch so users can exit risk.
      if (payloadType === 2106 || payloadType === 2109) {
        if (killSwitchActive) {
          clientWs.send(
            JSON.stringify({
              clientMsgId: parsed.clientMsgId,
              payloadType: 2142,
              payload: { errorCode: 'KILL_SWITCH_ACTIVE', description: 'Trading is blocked by the topbar Kill Switch.' },
            }),
          );
          return;
        }
        if (account.environment === 'live') {
          const latestCfg = await readConfig();
          if (!latestCfg.enabledLiveAccounts.includes(account.handle)) {
            clientWs.send(
              JSON.stringify({
                clientMsgId: parsed.clientMsgId,
                payloadType: 2142,
                payload: { errorCode: 'LIVE_DISABLED', description: 'Live trading is disabled for this account.' },
              }),
            );
            return;
          }
        }
      }
      // Pin ctidTraderAccountId to authenticated account handle so clients cannot spoof another account
      if (parsed && typeof parsed.payload === 'object' && parsed.payload !== null && 'ctidTraderAccountId' in parsed.payload) {
        parsed.payload.ctidTraderAccountId = account.accountId;
      }
      try {
        upstream.send(JSON.stringify(parsed));
      } catch {}
    });
  } catch (err) {
    detachUpstream();
    clearAllPending();
    try {
      clientWs.send(JSON.stringify({ payloadType: -2, payload: { error: err.message || 'cTrader authentication failed' } }));
      clientWs.close();
    } catch {}
    try { upstream.close(); } catch {}
  }
});

server.on('upgrade', async (req, socket, head) => {
  let rejectedStatus = 403;
  const mockRes = {
    writeHead(code) { rejectedStatus = Number(code) || 403; },
    end() {},
  };
  if (!validateSecurity(req, mockRes)) {
    try {
      socket.write(`HTTP/1.1 ${rejectedStatus} ${rejectedStatus === 401 ? 'Unauthorized' : 'Forbidden'}\r\nConnection: close\r\n\r\n`);
    } catch {}
    socket.destroy();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/ctrader') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[omni-server] OmniTrading v${PKG_VERSION} server listening on http://${HOST}:${PORT}`);
  console.log(`[omni-server] Local config directory: ${CONFIG_DIR}`);
});
