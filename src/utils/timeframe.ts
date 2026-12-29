/**
 * OmniTrading - Shared Timeframe Parsing & Normalization Utilities
 *
 * Preserves case sensitivity between minutes ('1m'/'3m'/'12m') and months
 * ('1M'/'3M'/'12M') and handles second ('S'), tick ('T'), and range ('R') suffixes.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

const EXACT_TIMEFRAME_MAP: Record<string, string> = {
  '1m': '1',
  '2m': '2',
  '3m': '3',
  '4m': '4',
  '5m': '5',
  '10m': '10',
  '12m': '12',
  '15m': '15',
  '30m': '30',
  '45m': '45',
  '1h': '60',
  '2h': '120',
  '3h': '180',
  '4h': '240',
  '6h': '360',
  '8h': '480',
  '12h': '720',
  '1H': '60',
  '2H': '120',
  '3H': '180',
  '4H': '240',
  '6H': '360',
  '8H': '480',
  '12H': '720',
  d: '1440',
  D: '1440',
  '1d': '1440',
  '1D': '1440',
  '2d': '2880',
  '2D': '2880',
  '3d': '4320',
  '3D': '4320',
  w: '10080',
  W: '10080',
  '1w': '10080',
  '1W': '10080',
  M: '43200',
  '1M': '43200',
  '1mo': '43200',
  '1MO': '43200',
  '3M': '129600',
  '3mo': '129600',
  '12M': '518400',
  '1y': '518400',
  '1Y': '518400',
};

const TICK_TF_RE = /^([1-9]\d*)T$/i;
const RANGE_TF_RE = /^([1-9]\d*)R$/i;
const SEC_TF_RE = /^([1-9]\d*)S$/i;

/** Strictly returns true only for numeric tick timeframes like '100T' (never 'BTCUSDT'). */
export function isTickTimeframe(timeframe: unknown): boolean {
  return TICK_TF_RE.test(String(timeframe ?? '').trim());
}

/** Parse tick count from '100T', returning 0 if invalid. */
export function parseTickCount(timeframe: unknown): number {
  const m = String(timeframe ?? '').trim().match(TICK_TF_RE);
  return m ? parseInt(m[1], 10) : 0;
}

/** Strictly returns true for numeric range timeframes like '10R'. */
export function isRangeTimeframe(timeframe: unknown): boolean {
  return RANGE_TF_RE.test(String(timeframe ?? '').trim());
}

/** Normalize user-typed timeframe preserving '1m' (minute) vs '1M' (month). */
export function normalizeTimeframeInput(rawInput: string): string {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) return '';
  if (EXACT_TIMEFRAME_MAP[trimmed]) return EXACT_TIMEFRAME_MAP[trimmed];

  const tickMatch = trimmed.match(TICK_TF_RE);
  if (tickMatch) return `${parseInt(tickMatch[1], 10)}T`;

  const rangeMatch = trimmed.match(RANGE_TF_RE);
  if (rangeMatch) return `${parseInt(rangeMatch[1], 10)}R`;

  const secMatch = trimmed.match(SEC_TF_RE);
  if (secMatch) return `${parseInt(secMatch[1], 10)}S`;

  if (/^\d+$/.test(trimmed)) return trimmed;

  const hMatch = trimmed.match(/^([1-9]\d*)[hH]$/);
  if (hMatch) return String(parseInt(hMatch[1], 10) * 60);

  const mMinMatch = trimmed.match(/^([1-9]\d*)m$/);
  if (mMinMatch) return mMinMatch[1];

  const mMonthMatch = trimmed.match(/^([1-9]\d*)M$/);
  if (mMonthMatch) return String(parseInt(mMonthMatch[1], 10) * 43200);

  const dMatch = trimmed.match(/^([1-9]\d*)[dD]$/);
  if (dMatch) return String(parseInt(dMatch[1], 10) * 1440);

  const wMatch = trimmed.match(/^([1-9]\d*)[wW]$/);
  if (wMatch) return String(parseInt(wMatch[1], 10) * 10080);

  return trimmed.toUpperCase();
}

/** Convert a timeframe token to its bar duration in milliseconds. */
export function timeframeToMs(timeframe: string): number {
  const normalized = normalizeTimeframeInput(timeframe);
  const secMatch = normalized.match(SEC_TF_RE);
  if (secMatch) return parseInt(secMatch[1], 10) * 1000;
  const tickMatch = normalized.match(TICK_TF_RE);
  if (tickMatch) return Math.max(1000, parseInt(tickMatch[1], 10) * 80);
  const rangeMatch = normalized.match(RANGE_TF_RE);
  if (rangeMatch) return 10_000;
  const mins = Number(normalized);
  if (Number.isFinite(mins) && mins > 0) return mins * 60_000;
  return 15 * 60_000;
}

/** Extract numeric value and unit bucket for safe timeframe stepping. */
export function parseTimeframeUnit(timeframe: string): { unit: 'S' | 'T' | 'R' | 'min'; value: number } {
  const normalized = normalizeTimeframeInput(timeframe);
  const sMatch = normalized.match(SEC_TF_RE);
  if (sMatch) return { unit: 'S', value: parseInt(sMatch[1], 10) };
  const tMatch = normalized.match(TICK_TF_RE);
  if (tMatch) return { unit: 'T', value: parseInt(tMatch[1], 10) };
  const rMatch = normalized.match(RANGE_TF_RE);
  if (rMatch) return { unit: 'R', value: parseInt(rMatch[1], 10) };
  return { unit: 'min', value: Number(normalized) || 60 };
}
