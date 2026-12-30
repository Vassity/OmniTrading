/**
 * OmniTrading - Tick Chart Engine & Real-Time Trade Aggregator
 *
 * Implements non-time-based trade count aggregation (e.g., 100T, 250T, 500T, 1000T, 2000T).
 * Unlike standard time-based charts that print bars on fixed clock intervals (1m, 5m),
 * a Tick Bar closes when exactly N trades have occurred.
 *
 * Eliminates time distortion, highlights market speed and volume velocity,
 * and enables ultra-precise micro-structure execution timing (Sierra Chart & NinjaTrader style).
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

export interface TickBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tickCount: number;
}

export const TICK_INTERVALS = [
  { canonical: '100T', label: '100 Ticks', count: 100 },
  { canonical: '250T', label: '250 Ticks', count: 250 },
  { canonical: '500T', label: '500 Ticks', count: 500 },
  { canonical: '1000T', label: '1,000 Ticks', count: 1000 },
  { canonical: '2000T', label: '2,000 Ticks', count: 2000 },
];

import { isTickTimeframe, parseTickCount as parseTickTfCount } from './utils/timeframe';
import { normalizeSymbol } from './utils/symbol';

export function isTickInterval(timeframe: string): boolean {
  return isTickTimeframe(timeframe);
}

export function parseTickCount(timeframe: string): number {
  return parseTickTfCount(timeframe);
}

export function formatTickInterval(timeframe: string): string {
  const count = parseTickCount(timeframe);
  if (count <= 0) return timeframe;
  return `${count.toLocaleString()} Ticks`;
}

/**
 * In-memory trade aggregator that builds OHLCV bars based on trade count.
 */
export class TickAggregator {
  private static instance: TickAggregator | null = null;
  private currentBars = new Map<string, TickBar>(); // key: `${symbol}:${count}`
  private completedBars = new Map<string, TickBar[]>();
  private listeners = new Map<string, Set<(bar: TickBar, isComplete: boolean) => void>>();
  private activeCounts = new Set<number>([100, 250, 500, 1000, 2000]);
  private listenerAbort: AbortController | null = null;
  private lastTickSig = '';
  private readonly MAX_KEYS = 200;

  public static getInstance(): TickAggregator {
    if (!TickAggregator.instance) {
      TickAggregator.instance = new TickAggregator();
    }
    return TickAggregator.instance;
  }

  private constructor() {
    this.listenToPriceTicks();
  }

  private listenToPriceTicks(): void {
    if (typeof window === 'undefined') return;
    this.listenerAbort = new AbortController();

    const onTick = ((e: CustomEvent) => {
      const detail = e.detail;
      if (!detail) return;
      const { symbol, price, volume, time } = detail;
      if (!Number.isFinite(price) || price <= 0) return;

      const sym = normalizeSymbol(symbol) || 'DEFAULT';
      const tradeTime = Number(time || Date.now());
      // Preserve fractional crypto volumes instead of forcing >= 1
      const parsedVol = Number(volume);
      const tradeVol = Number.isFinite(parsedVol) && parsedVol > 0 ? parsedVol : 0;

      // Deduplicate providers (e.g. cTrader) that dispatch both vela:price-tick and omni:price-tick
      const sig = `${sym}:${detail.time ?? ''}:${price}:${tradeVol}`;
      if (detail.time != null && sig === this.lastTickSig) return;
      this.lastTickSig = sig;

      this.processTrade(sym, price, tradeVol, tradeTime);
    }) as EventListener;

    window.addEventListener('vela:price-tick', onTick, { signal: this.listenerAbort.signal });
    window.addEventListener('omni:price-tick', onTick, { signal: this.listenerAbort.signal });
  }

  public processTrade(symbol: string, price: number, volume: number, time: number): void {
    for (const targetCount of this.activeCounts) {
      const key = `${symbol}:${targetCount}`;
      let cur = this.currentBars.get(key);

      if (!cur) {
        if (this.currentBars.size >= this.MAX_KEYS) {
          const oldest = this.currentBars.keys().next().value;
          if (oldest !== undefined) this.currentBars.delete(oldest);
        }
        cur = {
          time,
          open: price,
          high: price,
          low: price,
          close: price,
          volume,
          tickCount: 1,
        };
        this.currentBars.set(key, cur);
        this.notify(key, { ...cur }, false);
      } else {
        cur.high = Math.max(cur.high, price);
        cur.low = Math.min(cur.low, price);
        cur.close = price;
        cur.volume += volume;
        cur.tickCount += 1;

        if (cur.tickCount >= targetCount) {
          let history = this.completedBars.get(key);
          if (!history) {
            if (this.completedBars.size >= this.MAX_KEYS) {
              const oldest = this.completedBars.keys().next().value;
              if (oldest !== undefined) this.completedBars.delete(oldest);
            }
            history = [];
            this.completedBars.set(key, history);
          }
          const completed = { ...cur };
          history.push(completed);
          if (history.length > 1000) history.shift();

          this.notify(key, completed, true);
          this.currentBars.delete(key);
        } else {
          this.notify(key, { ...cur }, false);
        }
      }
    }
  }

  public subscribe(
    symbol: string,
    targetCount: number,
    callback: (bar: TickBar, isComplete: boolean) => void
  ): () => void {
    const count = Math.max(1, Math.floor(targetCount));
    this.activeCounts.add(count);
    const key = `${normalizeSymbol(symbol)}:${count}`;
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(callback);

    const cur = this.currentBars.get(key);
    if (cur) callback({ ...cur }, false);

    return () => {
      const s = this.listeners.get(key);
      if (s) {
        s.delete(callback);
        if (s.size === 0) this.listeners.delete(key);
      }
    };
  }

  private notify(key: string, bar: TickBar, isComplete: boolean): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(bar, isComplete);
      } catch (err) {
        console.error('[TickAggregator] listener error', err);
      }
    }
  }

  public getHistory(symbol: string, targetCount: number): TickBar[] {
    const key = `${normalizeSymbol(symbol)}:${Math.max(1, Math.floor(targetCount))}`;
    return [...(this.completedBars.get(key) || [])];
  }

  public destroy(): void {
    this.listenerAbort?.abort();
    this.listenerAbort = null;
    this.listeners.clear();
    this.currentBars.clear();
    this.completedBars.clear();
  }
}
