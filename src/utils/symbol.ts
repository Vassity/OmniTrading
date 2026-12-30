/**
 * OmniTrading - Shared Symbol Normalization & Matching Utilities
 *
 * Ensures strict normalized symbol equality (no substring collisions such
 * as EURUSD matching EURGBP or BTC matching BTCUSDT) and consistent tick math.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

const BROKER_PREFIX_RE = /^(?:BINANCE|PAPER|DEFAULT|CTRADER|BYBIT|ALPACA|OANDA|IBKR|MT5|METATRADER5|FX|FOREX|CRYPTO|NASDAQ|NYSE|COINBASE|KRAKEN):/i;

const EXPLICIT_SYMBOL_ALIASES: Record<string, string> = {
  GOLD: 'XAUUSD',
  SILVER: 'XAGUSD',
  WTI: 'USOIL',
  SPX: 'US500',
  NDX: 'NAS100',
  USTEC: 'NAS100',
  US100: 'NAS100',
  DJ30: 'US30',
  WS30: 'US30',
  BTCUSDT: 'BTCUSD',
  ETHUSDT: 'ETHUSD',
  SOLUSDT: 'SOLUSD',
  XRPUSDT: 'XRPUSD',
  DOGEUSDT: 'DOGEUSD',
};

const KNOWN_FX_CODES = new Set([
  'EUR', 'GBP', 'USD', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF',
  'SEK', 'NOK', 'DKK', 'SGD', 'HKD', 'ZAR', 'MXN', 'TRY', 'PLN', 'CNH',
]);

/** Strip known broker prefix and separators, returning uppercase ticker. */
export function normalizeSymbol(symbol: unknown): string {
  const raw = String(symbol ?? '').trim().toUpperCase();
  if (!raw) return '';
  const withoutPrefix = raw.replace(BROKER_PREFIX_RE, '');
  const stripped = withoutPrefix.includes(':') ? withoutPrefix.split(':').pop() || '' : withoutPrefix;
  return stripped.replace(/[\/\s_.-]/g, '');
}

/** Return canonical symbol key applying only explicit instrument aliases. */
export function canonicalSymbol(symbol: unknown): string {
  const clean = normalizeSymbol(symbol);
  if (!clean) return '';
  return EXPLICIT_SYMBOL_ALIASES[clean] || clean;
}

/**
 * Strict normalized symbol equality.
 * Optionally allows explicit aliases (e.g. BTCUSDT <-> BTCUSD, GOLD <-> XAUUSD)
 * while NEVER performing substring matching (so EURUSD !== EURGBP and BTC !== BTCUSDT).
 */
export function symbolsMatch(a: unknown, b: unknown, allowAliases = true): boolean {
  const na = normalizeSymbol(a);
  const nb = normalizeSymbol(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (!allowAliases) return false;
  return canonicalSymbol(na) === canonicalSymbol(nb);
}

/** Returns true when a 6-character ticker consists of two recognized ISO FX codes. */
export function isForexPair(symbol: unknown): boolean {
  const clean = normalizeSymbol(symbol);
  if (clean.length !== 6) return false;
  const base = clean.slice(0, 3);
  const quote = clean.slice(3, 6);
  return KNOWN_FX_CODES.has(base) && KNOWN_FX_CODES.has(quote);
}

/** Infer a sensible tick size from symbol class and price magnitude. */
export function estimateTickSize(price: number, symbol?: string): number {
  const clean = canonicalSymbol(symbol);
  if (clean.endsWith('JPY') && isForexPair(clean)) return 0.001;
  if (isForexPair(clean)) return 0.00001;
  if (clean === 'XAUUSD' || clean === 'USOIL' || clean === 'BRENT') return 0.01;
  if (clean === 'XAGUSD') return 0.001;
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  if (price >= 10000) return 1.0;
  if (price >= 1000) return 0.5;
  if (price >= 100) return 0.05;
  if (price >= 10) return 0.01;
  if (price >= 2) return 0.001;
  return 0.0001;
}

/** Return standard contract lot size for a symbol when broker spec isn't available. */
export function inferLotSize(symbol: unknown): number {
  const clean = canonicalSymbol(symbol);
  if (clean === 'XAUUSD') return 100;
  if (clean === 'XAGUSD') return 5000;
  if (clean === 'USOIL' || clean === 'BRENT') return 1000;
  if (clean === 'NATGAS') return 10000;
  if (isForexPair(clean)) return 100000;
  return 1;
}

/** Return quote-to-USD multiplier estimate; returns null if cross rate is unavailable. */
export function quoteToUsdFactor(symbol: unknown, price: number): number | null {
  const clean = canonicalSymbol(symbol);
  if (!isForexPair(clean)) return 1;
  const quote = clean.slice(3, 6);
  if (quote === 'USD') return 1;
  if (quote === 'JPY' && clean.startsWith('USD') && Number.isFinite(price) && price > 0) {
    return 1 / price;
  }
  return null;
}

/** Round a volume down to the nearest step increment and clamp to bounds without FP dust. */
export function roundVolumeToStep(volume: number, step: number, minVol = 0, maxVol = Infinity): number {
  if (!Number.isFinite(volume) || !Number.isFinite(step) || step <= 0) return 0;
  const stepStr = String(step);
  const decimals = stepStr.includes('.') ? stepStr.split('.')[1].length : 0;
  const factor = Math.pow(10, decimals);
  const floored = Math.floor((volume + 1e-12) / step) * step;
  const clamped = Math.min(maxVol, Math.max(minVol, floored));
  return Math.round(clamped * factor) / factor;
}

/** Determine display decimal places for a symbol and price. */
export function inferPriceDigits(symbol: unknown, price?: number): number {
  const clean = canonicalSymbol(symbol);
  if (isForexPair(clean)) {
    return clean.endsWith('JPY') ? 3 : 5;
  }
  if (clean === 'XAUUSD' || clean === 'USOIL' || clean === 'BRENT' || clean === 'US500' || clean === 'NAS100' || clean === 'US30') {
    return 2;
  }
  if (clean === 'XAGUSD') return 3;
  if (price !== undefined && Number.isFinite(price)) {
    if (price >= 100) return 2;
    if (price >= 1) return 4;
    return 6;
  }
  return 2;
}

/** Determine pip size for forex / metals / CFDs. */
export function inferPipSize(symbol: unknown, price?: number): number {
  const clean = canonicalSymbol(symbol);
  if (isForexPair(clean)) {
    return clean.endsWith('JPY') ? 0.01 : 0.0001;
  }
  if (clean === 'XAUUSD') return 0.1;
  if (clean === 'XAGUSD' || clean === 'USOIL' || clean === 'BRENT') return 0.01;
  if (price !== undefined && Number.isFinite(price)) {
    if (price >= 1000) return 1;
    if (price >= 50) return 0.01;
  }
  return 0.0001;
}

/** Consistent synthetic spread estimate across chart, paper provider, and spread overlay. */
export function estimateSpread(symbol: unknown, price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const clean = canonicalSymbol(symbol);
  if (isForexPair(clean)) {
    return inferPipSize(clean, price) * 1.2;
  }
  return price * 0.00015;
}
