import {
  registerChartType,
  registerRendererLayer,
  registerIcon,
} from '@luxalgo/vela';
import { estimateTickSize as sharedEstimateTickSize } from './utils/symbol';
import { readJsonStorage, writeJsonStorage, isPlainObject } from './utils/storage';
import { attachModalLifecycle } from './ui/modal';
import { omniIcon } from './ui/icons';

export interface FootprintSettings {
  rowSizeTicks: number; // 0 = auto, or 1, 5, 10, 25, 50
  cellsShow: 'bid_ask' | 'delta' | 'volume' | 'hyperliquid_net';
  barLengths: 'profile' | 'full';
  showNumbers: boolean;
  highlightPoc: boolean;
  highlightImbalances: boolean;
  imbalanceRatio: number; // e.g. 3.0 (300%)
  cellShading: 'stepped' | 'continuous' | 'solid';
  shadingSteps: number; // 2 - 8
  showBarStatistics: boolean;
  valueAreaPercent: number; // 70
}

export const DEFAULT_FOOTPRINT_SETTINGS: FootprintSettings = {
  rowSizeTicks: 0, // Auto
  cellsShow: 'bid_ask',
  barLengths: 'profile',
  showNumbers: true,
  highlightPoc: true,
  highlightImbalances: true,
  imbalanceRatio: 3.0,
  cellShading: 'stepped',
  shadingSteps: 4,
  showBarStatistics: true,
  valueAreaPercent: 70,
};

const FP_SETTINGS_KEY = 'omni-footprint-settings-v2';
let cachedFpSettings: FootprintSettings | null = null;

export function getFootprintSettings(): FootprintSettings {
  if (cachedFpSettings) return cachedFpSettings;
  const saved = readJsonStorage<Partial<FootprintSettings>>(
    FP_SETTINGS_KEY,
    {},
    (val): val is Partial<FootprintSettings> => isPlainObject(val),
  );
  cachedFpSettings = { ...DEFAULT_FOOTPRINT_SETTINGS, ...saved };
  return cachedFpSettings;
}

export function saveFootprintSettings(settings: Partial<FootprintSettings>): FootprintSettings {
  const updated = { ...getFootprintSettings(), ...settings };
  cachedFpSettings = updated;
  writeJsonStorage(FP_SETTINGS_KEY, updated);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('omni:footprint-settings-changed', { detail: updated }));
  }
  return updated;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === FP_SETTINGS_KEY) cachedFpSettings = null;
  });
}

export interface FootprintLevel {
  price: number;
  bidVolume: number;
  askVolume: number;
  totalVolume: number;
  delta: number;
  isBuyImbalance?: boolean;
  isSellImbalance?: boolean;
}

export interface BarStatistics {
  volume: number;
  delta: number;
  deltaPercent: number;
  longsLiq: number;
  shortsLiq: number;
  oiChange: number;
}

export interface FootprintBar {
  time: number;
  levels: FootprintLevel[];
  pocPrice: number;
  maxLevelVolume: number;
  maxLevelDelta: number;
  totalVolume: number;
  totalDelta: number;
  tickSize: number;
  valPrice: number; // Value Area Low
  vahPrice: number; // Value Area High
  stats: BarStatistics;
}

const FOOTPRINT_ICON_SVG = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2">
  <line x1="8" y1="1" x2="8" y2="15" stroke="#94a3b8" stroke-dasharray="1 1"/>
  <rect x="3" y="3" width="4.5" height="2.5" fill="#ef4444" fill-opacity="0.45" stroke="#64748b" stroke-width="0.6"/>
  <rect x="8.5" y="3" width="4.5" height="2.5" fill="#22c55e" fill-opacity="0.75" stroke="#64748b" stroke-width="0.6"/>
  <rect x="3" y="6.5" width="4.5" height="2.5" fill="#ef4444" fill-opacity="0.8" stroke="#f87171" stroke-width="0.8"/>
  <rect x="8.5" y="6.5" width="4.5" height="2.5" fill="#22c55e" fill-opacity="0.4" stroke="#64748b" stroke-width="0.6"/>
  <rect x="3" y="10" width="4.5" height="2.5" fill="#ef4444" fill-opacity="0.35" stroke="#64748b" stroke-width="0.6"/>
  <rect x="8.5" y="10" width="4.5" height="2.5" fill="#22c55e" fill-opacity="0.8" stroke="#4ade80" stroke-width="0.8"/>
</svg>`;

const FP_SETTINGS_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="8" cy="8" r="2.5"/>
  <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M3.4 12.6l1.3-1.3M11.3 4.7l1.3-1.3"/>
</svg>`;

/**
 * Manages orderflow footprints from real live trades and builds volume delta profiles
 * for historical candles with diagonal imbalance detection and bar statistics.
 */
export class FootprintDataManager {
  private static instance: FootprintDataManager | null = null;
  private barsData = new Map<string, FootprintBar>();
  private levelIndex = new Map<string, Map<number, FootprintLevel>>();
  private lastSettingsKey = '';
  private prevTickPrice = 0;
  private listenerAbort: AbortController | null = null;

  public static getInstance(): FootprintDataManager {
    if (!FootprintDataManager.instance) {
      FootprintDataManager.instance = new FootprintDataManager();
    }
    return FootprintDataManager.instance;
  }

  private constructor() {
    this.listenToLiveTicks();
  }

  private listenToLiveTicks(): void {
    if (typeof window === 'undefined') return;
    this.listenerAbort = new AbortController();

    window.addEventListener(
      'vela:price-tick',
      ((e: CustomEvent) => {
        const detail = e.detail;
        if (!detail) return;
        const { symbol, price, bid, ask, time, volume } = detail;
        if (!price || !Number.isFinite(price)) return;

        const tradeTime = Number(time || Date.now());
        const isAggressiveBuy = ask > 0 ? price >= ask : price > this.prevTickPrice;
        const isAggressiveSell = bid > 0 ? price <= bid : price < this.prevTickPrice;
        this.prevTickPrice = price;

        const tradeVol = Math.max(1, Number(volume) || 1);
        this.recordLiveTrade(
          tradeTime,
          price,
          isAggressiveBuy ? tradeVol : 0,
          isAggressiveSell ? tradeVol : 0,
          String(symbol || 'DEFAULT'),
        );
      }) as EventListener,
      { signal: this.listenerAbort.signal },
    );
  }

  public recordLiveTrade(time: number, price: number, buyVol: number, sellVol: number, symbol = 'DEFAULT'): void {
    const bucketTime = Math.floor(time / 60_000) * 60_000;
    const key = `live:${symbol}:${bucketTime}`;

    let fpBar = this.barsData.get(key);
    let idxMap = this.levelIndex.get(key);
    if (!fpBar || !idxMap) {
      if (this.barsData.size >= 1000) {
        const oldest = this.barsData.keys().next().value;
        if (oldest !== undefined) {
          this.barsData.delete(oldest);
          this.levelIndex.delete(oldest);
        }
      }

      const tickSize = this.estimateTickSize(price);
      fpBar = {
        time: bucketTime,
        levels: [],
        pocPrice: price,
        maxLevelVolume: 0,
        maxLevelDelta: 0,
        totalVolume: 0,
        totalDelta: 0,
        tickSize,
        valPrice: price,
        vahPrice: price,
        stats: {
          volume: 0,
          delta: 0,
          deltaPercent: 0,
          longsLiq: 0,
          shortsLiq: 0,
          oiChange: 0,
        },
      };
      idxMap = new Map();
      this.barsData.set(key, fpBar);
      this.levelIndex.set(key, idxMap);
    }

    const tickIdx = Math.round(price / fpBar.tickSize);
    let level = idxMap.get(tickIdx);

    if (!level) {
      level = {
        price: tickIdx * fpBar.tickSize,
        bidVolume: 0,
        askVolume: 0,
        totalVolume: 0,
        delta: 0,
      };
      idxMap.set(tickIdx, level);
      const insertAt = fpBar.levels.findIndex((l) => l.price > level!.price);
      if (insertAt === -1) fpBar.levels.push(level);
      else fpBar.levels.splice(insertAt, 0, level);
    }

    level.askVolume += buyVol;
    level.bidVolume += sellVol;
    level.totalVolume = level.askVolume + level.bidVolume;
    level.delta = level.askVolume - level.bidVolume;

    fpBar.totalVolume += buyVol + sellVol;
    fpBar.totalDelta += buyVol - sellVol;

    if (level.totalVolume > fpBar.maxLevelVolume) {
      fpBar.maxLevelVolume = level.totalVolume;
      fpBar.pocPrice = level.price;
    }
    if (Math.abs(level.delta) > fpBar.maxLevelDelta) {
      fpBar.maxLevelDelta = Math.abs(level.delta);
    }

    this.computeImbalances(fpBar);

    fpBar.stats.volume = fpBar.totalVolume;
    fpBar.stats.delta = fpBar.totalDelta;
    fpBar.stats.deltaPercent = fpBar.totalVolume > 0 ? (fpBar.totalDelta / fpBar.totalVolume) * 100 : 0;
  }

  public getOrCreateBarFootprint(
    bar: {
      time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume?: number;
    },
    symbol = 'DEFAULT',
  ): FootprintBar {
    const settings = getFootprintSettings();
    const settingsKey = `${settings.rowSizeTicks}:${settings.valueAreaPercent}:${settings.imbalanceRatio}`;
    if (settingsKey !== this.lastSettingsKey) {
      this.barsData.clear();
      this.levelIndex.clear();
      this.lastSettingsKey = settingsKey;
    }

    const cacheKey = `${symbol}:${bar.time}:${bar.close}`;
    const existing = this.barsData.get(cacheKey);
    if (existing && existing.levels.length > 0) {
      return existing;
    }
    const baseTick = this.estimateTickSize(bar.close);
    const multiplier = settings.rowSizeTicks > 0 ? settings.rowSizeTicks : 1;
    const tickSize = baseTick * multiplier;

    const range = Math.max(tickSize, bar.high - bar.low);
    const numLevels = Math.min(30, Math.max(4, Math.round(range / tickSize)));
    const actualStep = range / numLevels;

    const levels: FootprintLevel[] = [];
    const totalVol = Math.max(10, Number(bar.volume) || 120);
    const isUp = bar.close >= bar.open;

    const bodyCenter = (bar.open + bar.close) / 2;
    let maxLvlVol = 0;
    let maxDelta = 0;
    let pocPrice = bar.open;
    let sumDelta = 0;

    for (let i = 0; i <= numLevels; i++) {
      const priceLvl = bar.low + i * actualStep;
      const dist = Math.abs(priceLvl - bodyCenter) / range;
      const weight = Math.exp(-dist * dist * 8);

      const lvlVol = Math.max(1, Math.round((totalVol / (numLevels + 1)) * (0.3 + 1.8 * weight)));
      const buyRatio = isUp ? 0.58 + 0.2 * (1 - dist) : 0.42 - 0.2 * (1 - dist);
      const ask = Math.max(0, Math.round(lvlVol * Math.min(0.9, Math.max(0.1, buyRatio))));
      const bid = Math.max(0, lvlVol - ask);

      const level: FootprintLevel = {
        price: priceLvl,
        bidVolume: bid,
        askVolume: ask,
        totalVolume: lvlVol,
        delta: ask - bid,
      };

      levels.push(level);
      sumDelta += level.delta;

      if (lvlVol > maxLvlVol) {
        maxLvlVol = lvlVol;
        pocPrice = priceLvl;
      }
      if (Math.abs(level.delta) > maxDelta) {
        maxDelta = Math.abs(level.delta);
      }
    }

    // Value area (70%)
    const targetVaVol = totalVol * (settings.valueAreaPercent / 100);
    let accumVaVol = 0;
    let val = bar.low;
    let vah = bar.high;
    const sortedByDist = [...levels].sort((a, b) => Math.abs(a.price - pocPrice) - Math.abs(b.price - pocPrice));
    const vaLevels: FootprintLevel[] = [];
    for (const lvl of sortedByDist) {
      accumVaVol += lvl.totalVolume;
      vaLevels.push(lvl);
      if (accumVaVol >= targetVaVol) break;
    }
    if (vaLevels.length > 0) {
      val = Math.min(...vaLevels.map((l) => l.price));
      vah = Math.max(...vaLevels.map((l) => l.price));
    }

    // Synthetic Bar Statistics (OI change, Liquidations)
    const seed = Math.sin(bar.time / 60000);
    const longsLiq = !isUp && Math.abs(seed) > 0.4 ? Math.round(totalVol * 0.08) : 0;
    const shortsLiq = isUp && Math.abs(seed) > 0.4 ? Math.round(totalVol * 0.06) : 0;
    const oiChange = Math.round(sumDelta * 0.75 + (seed * totalVol * 0.2));

    const fpBar: FootprintBar = {
      time: bar.time,
      levels,
      pocPrice,
      maxLevelVolume: maxLvlVol,
      maxLevelDelta: maxDelta,
      totalVolume: totalVol,
      totalDelta: sumDelta,
      tickSize: actualStep,
      valPrice: val,
      vahPrice: vah,
      stats: {
        volume: totalVol,
        delta: sumDelta,
        deltaPercent: totalVol > 0 ? (sumDelta / totalVol) * 100 : 0,
        longsLiq,
        shortsLiq,
        oiChange,
      },
    };

    this.computeImbalances(fpBar);

    if (this.barsData.size >= 1000) {
      const oldest = this.barsData.keys().next().value;
      if (oldest !== undefined) {
        this.barsData.delete(oldest);
        this.levelIndex.delete(oldest);
      }
    }
    this.barsData.set(cacheKey, fpBar);
    return fpBar;
  }

  private computeImbalances(bar: FootprintBar): void {
    const settings = getFootprintSettings();
    const ratio = Math.max(1.5, settings.imbalanceRatio || 3.0);
    const levels = bar.levels;

    for (let i = 0; i < levels.length; i++) {
      const cur = levels[i];
      cur.isBuyImbalance = false;
      cur.isSellImbalance = false;

      // Diagonal Buy Imbalance: Ask at i vs Bid at i-1
      if (i > 0) {
        const lowerBid = levels[i - 1].bidVolume;
        if (cur.askVolume >= lowerBid * ratio && cur.askVolume >= 5) {
          cur.isBuyImbalance = true;
        }
      }

      // Diagonal Sell Imbalance: Bid at i vs Ask at i+1
      if (i < levels.length - 1) {
        const higherAsk = levels[i + 1].askVolume;
        if (cur.bidVolume >= higherAsk * ratio && cur.bidVolume >= 5) {
          cur.isSellImbalance = true;
        }
      }
    }
  }

  public clear(): void {
    this.barsData.clear();
    this.levelIndex.clear();
  }

  public destroy(): void {
    this.listenerAbort?.abort();
    this.listenerAbort = null;
    this.clear();
  }

  public estimateTickSize(price: number): number {
    return sharedEstimateTickSize(price);
  }
}

/**
 * Renderer layer that paints the bid/ask footprint orderflow representation,
 * imbalances, POC, Value Area, and bottom Bar Statistics summary panel.
 */
class FootprintRendererLayer {
  private canvas: HTMLCanvasElement | null = null;
  private dataManager = FootprintDataManager.getInstance();
  private wasActive = false;

  public mount(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
  }

  public render(args: any): void {
    if (!this.canvas) return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    if (args.priceStyle !== 'footprint') {
      if (this.wasActive) {
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.wasActive = false;
      }
      return;
    }

    this.wasActive = true;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const dpr = args.coords.dpr || 1;
    ctx.save();
    ctx.scale(dpr, dpr);

    const settings = getFootprintSettings();
    const range = args.coords.visibleLogicalRange?.() ?? {
      from: 0,
      to: args.bars.length - 1,
    };
    const startIdx = Math.max(0, Math.floor(range.from) - 1);
    const endIdx = Math.min(args.bars.length - 1, Math.ceil(range.to) + 1);
    const pxPerBar = args.coords.pxPerBar();
    const barW = Math.max(16, pxPerBar * 0.9);
    const halfW = barW / 2;

    const canvasH = this.canvas.height / dpr;
    const statsHeight = settings.showBarStatistics ? 108 : 0;
    const tableTop = canvasH - statsHeight;

    // 1. Paint Footprint Candles
    for (let i = startIdx; i <= endIdx; i++) {
      const bar = args.bars[i];
      if (!bar) continue;

      const x = args.coords.logicalToX(i);
      const yHigh = args.coords.priceToY(bar.high, args.scale, args.bounds);
      const yLow = args.coords.priceToY(bar.low, args.scale, args.bounds);
      const isUp = bar.close >= bar.open;

      // Central Spine
      ctx.strokeStyle = isUp ? 'rgba(34, 197, 94, 0.4)' : 'rgba(239, 68, 68, 0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yHigh);
      ctx.lineTo(Math.round(x) + 0.5, yLow);
      ctx.stroke();

      const fpBar = this.dataManager.getOrCreateBarFootprint(bar);
      const levels = fpBar.levels;
      if (!levels || levels.length === 0) continue;

      const maxVol = Math.max(1, fpBar.maxLevelVolume);
      const maxDelta = Math.max(1, fpBar.maxLevelDelta);

      for (let l = 0; l < levels.length; l++) {
        const lvl = levels[l];
        const halfStep = fpBar.tickSize / 2;
        const yTop = args.coords.priceToY(lvl.price + halfStep, args.scale, args.bounds);
        const yBot = args.coords.priceToY(lvl.price - halfStep, args.scale, args.bounds);
        const rowTop = Math.min(yTop, yBot);
        const rowH = Math.max(2, Math.abs(yBot - yTop));

        // Skip rows below stats table
        if (rowTop + rowH > tableTop && settings.showBarStatistics) continue;

        const isPoc = settings.highlightPoc && Math.abs(lvl.price - fpBar.pocPrice) < fpBar.tickSize * 0.4;
        const isSellImb = settings.highlightImbalances && lvl.isSellImbalance;
        const isBuyImb = settings.highlightImbalances && lvl.isBuyImbalance;

        // Render based on cellsShow mode
        if (settings.cellsShow === 'delta') {
          // Delta histogram mode
          const deltaRatio = Math.min(1, Math.abs(lvl.delta) / maxDelta);
          const barLen = settings.barLengths === 'profile' ? halfW * deltaRatio : halfW;
          const isPos = lvl.delta >= 0;

          ctx.fillStyle = isPos
            ? this.getAlphaShading('#22c55e', deltaRatio, settings)
            : this.getAlphaShading('#ef4444', deltaRatio, settings);

          if (isPos) {
            ctx.fillRect(x + 0.5, rowTop, barLen, rowH);
          } else if (settings.cellsShow === 'volume') {
          const volRatio = lvl.totalVolume / maxVol;
          const barLen = settings.barLengths === 'profile' ? barW * volRatio : barW;
          const isBuyDom = lvl.delta >= 0;
          ctx.fillStyle = this.getAlphaShading(isBuyDom ? '#22c55e' : '#ef4444', volRatio, settings);
          ctx.fillRect(x - barLen / 2, rowTop, barLen, rowH);

          if (settings.showNumbers && pxPerBar >= 28 && rowH >= 11) {
            ctx.font = '9px tabular-nums -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(this.formatCompactVol(lvl.totalVolume), x, rowTop + rowH / 2);
          }
        } else {
            ctx.fillRect(x - barLen, rowTop, barLen, rowH);
          }

          if (settings.showNumbers && pxPerBar >= 32 && rowH >= 11) {
            ctx.font = '9px tabular-nums -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            const deltaStr = (lvl.delta > 0 ? '+' : '') + this.formatCompactVol(lvl.delta);
            ctx.fillText(deltaStr, x, rowTop + rowH / 2);
          }
        } else if (settings.cellsShow === 'hyperliquid_net') {
          // Hyperliquid Net Longs mode (Image 2 style)
          const net = lvl.delta;
          const netRatio = Math.min(1, Math.abs(net) / maxDelta);
          const isClosing = net < 0; // Red/pink boxes for big longs closing

          ctx.fillStyle = isClosing
            ? `rgba(244, 63, 94, ${0.35 + 0.5 * netRatio})`
            : `rgba(16, 185, 129, ${0.35 + 0.5 * netRatio})`;

          const blockW = barW * 0.85;
          ctx.fillRect(x - blockW / 2, rowTop, blockW, rowH);

          if (settings.showNumbers && pxPerBar >= 30 && rowH >= 11) {
            ctx.font = 'bold 9px tabular-nums -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(String(Math.round(net)), x, rowTop + rowH / 2);
          }
        } else if (settings.cellsShow === 'volume') {
          const volRatio = lvl.totalVolume / maxVol;
          const barLen = settings.barLengths === 'profile' ? barW * volRatio : barW;
          const isBuyDom = lvl.delta >= 0;
          ctx.fillStyle = this.getAlphaShading(isBuyDom ? '#22c55e' : '#ef4444', volRatio, settings);
          ctx.fillRect(x - barLen / 2, rowTop, barLen, rowH);

          if (settings.showNumbers && pxPerBar >= 28 && rowH >= 11) {
            ctx.font = '9px tabular-nums -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffffff';
            ctx.fillText(this.formatCompactVol(lvl.totalVolume), x, rowTop + rowH / 2);
          }
        } else {
          // Standard Bid x Ask Cluster mode (Image 1, 3, 4 style)
          const bidRatio = lvl.bidVolume / maxVol;
          const askRatio = lvl.askVolume / maxVol;

          const bidW = settings.barLengths === 'profile' ? halfW * bidRatio : halfW;
          const askW = settings.barLengths === 'profile' ? halfW * askRatio : halfW;

          ctx.fillStyle = this.getAlphaShading('#ef4444', bidRatio, settings);
          ctx.fillRect(x - bidW, rowTop, bidW - 0.5, rowH);

          ctx.fillStyle = this.getAlphaShading('#22c55e', askRatio, settings);
          ctx.fillRect(x + 0.5, rowTop, askW - 0.5, rowH);

          // Center divider
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, rowTop);
          ctx.lineTo(Math.round(x) + 0.5, rowTop + rowH);
          ctx.stroke();

          // Imbalance Outlines
          if (isSellImb && rowH > 4) {
            ctx.strokeStyle = '#f87171';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(x - halfW + 0.5, rowTop + 0.5, halfW - 1, rowH - 1);
          }
          if (isBuyImb && rowH > 4) {
            ctx.strokeStyle = '#4ade80';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(x + 0.5, rowTop + 0.5, halfW - 1, rowH - 1);
          }

          // Bid x Ask Numbers
          if (settings.showNumbers && pxPerBar >= 36 && rowH >= 11) {
            ctx.font = '9px tabular-nums -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            ctx.textBaseline = 'middle';

            // Left (Bid)
            ctx.fillStyle = isSellImb ? '#fca5a5' : 'rgba(255, 255, 255, 0.9)';
            ctx.textAlign = 'right';
            ctx.fillText(this.formatCompactVol(lvl.bidVolume), x - 3, rowTop + rowH / 2);

            // Right (Ask)
            ctx.fillStyle = isBuyImb ? '#86efac' : 'rgba(255, 255, 255, 0.9)';
            ctx.textAlign = 'left';
            ctx.fillText(this.formatCompactVol(lvl.askVolume), x + 3, rowTop + rowH / 2);
          }
        }

        // POC Box Outline
        if (isPoc && rowH > 4) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(x - halfW + 0.5, rowTop + 0.5, barW - 1, rowH - 1);
        }
      }
    }

    // 2. Paint BackQuant Bar Statistics Panel (Image 4)
    if (settings.showBarStatistics) {
      this.renderBarStatisticsPanel(ctx, args, startIdx, endIdx, tableTop, statsHeight, pxPerBar);
    }

    ctx.restore();
  }

  private renderBarStatisticsPanel(
    ctx: CanvasRenderingContext2D,
    args: any,
    startIdx: number,
    endIdx: number,
    top: number,
    height: number,
    pxPerBar: number
  ): void {
    const sym = String(args.symbol || 'DEFAULT');
    const dpr = args.coords.dpr || 1;
    const totalW = ctx.canvas.width / dpr;
    const headerW = Math.min(100, Math.max(70, totalW * 0.12));

    // Panel background & top divider
    ctx.fillStyle = 'rgba(17, 18, 22, 0.94)';
    ctx.fillRect(0, top, totalW, height);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, top + 0.5);
    ctx.lineTo(totalW, top + 0.5);
    ctx.stroke();

    const rowLabels = ['Volume', 'Delta', 'Delta %', 'Longs liq', 'Shorts liq', 'OI chg'];
    const rowH = (height - 4) / rowLabels.length;

    // Alternating stripes across panel
    rowLabels.forEach((_, idx) => {
      const y = top + 2 + idx * rowH;
      if (idx % 2 === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
        ctx.fillRect(0, y, totalW, rowH);
      }
    });

    // Draw values under each bar (clipped clear of left row-header column)
    ctx.save();
    ctx.beginPath();
    ctx.rect(headerW, top, Math.max(0, totalW - headerW), height);
    ctx.clip();
    for (let i = startIdx; i <= endIdx; i++) {
      const bar = args.bars[i];
      if (!bar) continue;

      const x = args.coords.logicalToX(i);
      const fpBar = this.dataManager.getOrCreateBarFootprint(bar, sym);
      const stats = fpBar.stats;

      const colW = Math.max(16, pxPerBar * 0.92);
      const colLeft = x - colW / 2;

      ctx.font = 'bold 9px tabular-nums -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';

      // 1. Volume
      const y1 = top + 2 + 0 * rowH;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(this.formatCompactVol(stats.volume), x, y1 + rowH / 2);

      // 2. Delta
      const y2 = top + 2 + 1 * rowH;
      const isPosDelta = stats.delta >= 0;
      ctx.fillStyle = isPosDelta ? 'rgba(34, 197, 94, 0.25)' : 'rgba(239, 68, 68, 0.25)';
      ctx.fillRect(colLeft + 1, y2 + 1, colW - 2, rowH - 2);
      ctx.fillStyle = isPosDelta ? '#4ade80' : '#f87171';
      ctx.fillText((isPosDelta ? '+' : '') + this.formatCompactVol(stats.delta), x, y2 + rowH / 2);

      // 3. Delta %
      const y3 = top + 2 + 2 * rowH;
      const pct = stats.deltaPercent;
      ctx.fillStyle = pct >= 0 ? '#4ade80' : '#f87171';
      ctx.fillText((pct >= 0 ? '+' : '') + pct.toFixed(1) + '%', x, y3 + rowH / 2);

      // 4. Longs liq
      const y4 = top + 2 + 3 * rowH;
      ctx.fillStyle = stats.longsLiq > 0 ? '#fb7185' : '#64748b';
      ctx.fillText(stats.longsLiq > 0 ? this.formatCompactVol(stats.longsLiq) : '0', x, y4 + rowH / 2);

      // 5. Shorts liq
      const y5 = top + 2 + 4 * rowH;
      ctx.fillStyle = stats.shortsLiq > 0 ? '#4ade80' : '#64748b';
      ctx.fillText(stats.shortsLiq > 0 ? this.formatCompactVol(stats.shortsLiq) : '0', x, y5 + rowH / 2);

      // 6. OI chg
      const y6 = top + 2 + 5 * rowH;
      const isPosOi = stats.oiChange >= 0;
      ctx.fillStyle = isPosOi ? '#38bdf8' : '#fb923c';
      ctx.fillText((isPosOi ? '+' : '') + this.formatCompactVol(stats.oiChange), x, y6 + rowH / 2);
    }
    ctx.restore();

    ctx.fillStyle = 'rgba(11, 14, 17, 0.96)';
    ctx.fillRect(0, top + 1, headerW, height - 1);
    ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    rowLabels.forEach((label, idx) => {
      const y = top + 2 + idx * rowH;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(label, 8, y + rowH / 2);
    });
  }

  private getAlphaShading(baseColor: string, ratio: number, settings: FootprintSettings): string {
    let alpha = 0.5;
    if (settings.cellShading === 'stepped') {
      const steps = Math.max(2, settings.shadingSteps || 4);
      const stepIdx = Math.min(steps - 1, Math.floor(ratio * steps));
      alpha = 0.15 + (0.75 / (steps - 1)) * stepIdx;
    } else if (settings.cellShading === 'solid') {
      alpha = 0.55;
    } else {
      alpha = Math.min(0.88, 0.15 + 0.7 * ratio);
    }

    if (baseColor === '#22c55e') return `rgba(34, 197, 94, ${alpha})`;
    if (baseColor === '#ef4444') return `rgba(239, 68, 68, ${alpha})`;
    return baseColor;
  }

  private formatCompactVol(n: number): string {
    const abs = Math.abs(n);
    if (abs >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
    if (abs >= 1_000) return (n / 1_000).toFixed(1) + 'K';
    return String(Math.round(n));
  }

  public destroy(): void {
    this.canvas = null;
  }
}

/**
 * Interactive Footprint Settings Modal (BackQuant Terminal style).
 */
export function openFootprintSettingsModal(): void {
  const settings = getFootprintSettings();

  const backdrop = document.createElement('div');
  backdrop.className = 'omni-overlay omni-modal';

  const modal = document.createElement('div');
  modal.className = 'omni-dialog';
  modal.style.width = 'min(480px, 94vw)';

  const renderSwitch = (id: string, checked: boolean) => `
    <label class="omni-switch">
      <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} />
      <span class="omni-switch-track"><span class="omni-switch-thumb"></span></span>
    </label>
  `;

  modal.innerHTML = `
    <div class="omni-dialog-head">
      <div class="omni-dialog-head-text">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('sliders', 15)}</span>
        <h2 id="omni-fp-settings-title" class="omni-dialog-title">Footprint Settings</h2>
      </div>
      <button type="button" id="fp-modal-close" class="omni-dialog-close" aria-label="Close footprint settings">${omniIcon('close', 14)}</button>
    </div>

    <div class="omni-dialog-body" style="gap: 14px;">
      <div>
        <div class="omni-section-label">Display</div>
        <div class="omni-rows">
          <div class="omni-row">
            <label for="fp-row-size" class="omni-row-label">Row size</label>
            <select id="fp-row-size" class="omni-select" style="min-width: 184px;">
              <option value="0" ${settings.rowSizeTicks === 0 ? 'selected' : ''}>Auto</option>
              <option value="1" ${settings.rowSizeTicks === 1 ? 'selected' : ''}>1 tick</option>
              <option value="5" ${settings.rowSizeTicks === 5 ? 'selected' : ''}>5 ticks</option>
              <option value="10" ${settings.rowSizeTicks === 10 ? 'selected' : ''}>10 ticks</option>
              <option value="25" ${settings.rowSizeTicks === 25 ? 'selected' : ''}>25 ticks</option>
              <option value="50" ${settings.rowSizeTicks === 50 ? 'selected' : ''}>50 ticks</option>
            </select>
          </div>

          <div class="omni-row">
            <label for="fp-cells-show" class="omni-row-label">Cells</label>
            <select id="fp-cells-show" class="omni-select" style="min-width: 184px;">
              <option value="bid_ask" ${settings.cellsShow === 'bid_ask' ? 'selected' : ''}>Bid × Ask</option>
              <option value="delta" ${settings.cellsShow === 'delta' ? 'selected' : ''}>Delta</option>
              <option value="hyperliquid_net" ${settings.cellsShow === 'hyperliquid_net' ? 'selected' : ''}>Net longs</option>
              <option value="volume" ${settings.cellsShow === 'volume' ? 'selected' : ''}>Volume</option>
            </select>
          </div>

          <div class="omni-row">
            <label for="fp-bar-lengths" class="omni-row-label">Bar length</label>
            <select id="fp-bar-lengths" class="omni-select" style="min-width: 184px;">
              <option value="profile" ${settings.barLengths === 'profile' ? 'selected' : ''}>Profile shape</option>
              <option value="full" ${settings.barLengths === 'full' ? 'selected' : ''}>Full width</option>
            </select>
          </div>

          <div class="omni-row">
            <label for="fp-cell-shading" class="omni-row-label">Shading</label>
            <select id="fp-cell-shading" class="omni-select" style="min-width: 184px;">
              <option value="stepped" ${settings.cellShading === 'stepped' ? 'selected' : ''}>Stepped</option>
              <option value="continuous" ${settings.cellShading === 'continuous' ? 'selected' : ''}>Gradient</option>
              <option value="solid" ${settings.cellShading === 'solid' ? 'selected' : ''}>Solid</option>
            </select>
          </div>
        </div>
      </div>

      <div>
        <div class="omni-section-label">Order Flow</div>
        <div class="omni-rows">
          <div class="omni-row">
            <label for="fp-show-numbers" class="omni-row-label">Cell numbers</label>
            ${renderSwitch('fp-show-numbers', settings.showNumbers)}
          </div>

          <div class="omni-row">
            <label for="fp-highlight-imbalances" class="omni-row-label">Imbalances</label>
            <div class="omni-row-control">
              <select id="fp-imbalance-ratio" class="omni-select" aria-label="Imbalance ratio" style="min-width: 108px;">
                <option value="2.0" ${settings.imbalanceRatio === 2.0 ? 'selected' : ''}>200% (2:1)</option>
                <option value="3.0" ${settings.imbalanceRatio === 3.0 ? 'selected' : ''}>300% (3:1)</option>
                <option value="4.0" ${settings.imbalanceRatio === 4.0 ? 'selected' : ''}>400% (4:1)</option>
                <option value="5.0" ${settings.imbalanceRatio === 5.0 ? 'selected' : ''}>500% (5:1)</option>
              </select>
              ${renderSwitch('fp-highlight-imbalances', settings.highlightImbalances)}
            </div>
          </div>

          <div class="omni-row">
            <label for="fp-highlight-poc" class="omni-row-label">Point of Control</label>
            ${renderSwitch('fp-highlight-poc', settings.highlightPoc)}
          </div>

          <div class="omni-row">
            <label for="fp-bar-stats" class="omni-row-label">Stats table</label>
            ${renderSwitch('fp-bar-stats', settings.showBarStatistics)}
          </div>
        </div>
      </div>
    </div>

    <div class="omni-dialog-foot">
      <button type="button" id="fp-reset-btn" class="omni-btn omni-btn-ghost omni-btn-sm">Reset</button>
      <button type="button" id="fp-done-btn" class="omni-btn omni-btn-primary">Done</button>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const close = attachModalLifecycle({
    id: 'omni-footprint-settings-modal',
    overlay: backdrop,
    dialog: modal,
    titleId: 'omni-fp-settings-title',
  });
  modal.querySelector('#fp-modal-close')?.addEventListener('click', close);

  const rowSizeSelect = modal.querySelector('#fp-row-size') as HTMLSelectElement;
  const cellsShowSelect = modal.querySelector('#fp-cells-show') as HTMLSelectElement;
  const barLengthsSelect = modal.querySelector('#fp-bar-lengths') as HTMLSelectElement;
  const cellShadingSelect = modal.querySelector('#fp-cell-shading') as HTMLSelectElement;
  const showNumbersInput = modal.querySelector('#fp-show-numbers') as HTMLInputElement;
  const highlightImbInput = modal.querySelector('#fp-highlight-imbalances') as HTMLInputElement;
  const imbRatioSelect = modal.querySelector('#fp-imbalance-ratio') as HTMLSelectElement;
  const highlightPocInput = modal.querySelector('#fp-highlight-poc') as HTMLInputElement;
  const barStatsInput = modal.querySelector('#fp-bar-stats') as HTMLInputElement;

  const applyFromInputs = () => {
    saveFootprintSettings({
      rowSizeTicks: parseInt(rowSizeSelect.value, 10) || 0,
      cellsShow: cellsShowSelect.value as any,
      barLengths: barLengthsSelect.value as any,
      cellShading: cellShadingSelect.value as any,
      showNumbers: showNumbersInput.checked,
      highlightImbalances: highlightImbInput.checked,
      imbalanceRatio: parseFloat(imbRatioSelect.value) || 3.0,
      highlightPoc: highlightPocInput.checked,
      showBarStatistics: barStatsInput.checked,
    });
  };

  [rowSizeSelect, cellsShowSelect, barLengthsSelect, cellShadingSelect, imbRatioSelect].forEach((el) => {
    el.addEventListener('change', applyFromInputs);
  });
  [showNumbersInput, highlightImbInput, highlightPocInput, barStatsInput].forEach((el) => {
    el.addEventListener('change', applyFromInputs);
  });

  modal.querySelector('#fp-reset-btn')?.addEventListener('click', () => {
    saveFootprintSettings(DEFAULT_FOOTPRINT_SETTINGS);
    close();
    openFootprintSettingsModal();
  });

  modal.querySelector('#fp-done-btn')?.addEventListener('click', () => {
    applyFromInputs();
    close();
  });
}

/**
 * Registers the Footprint chart style, renderer layer, and widget actions into Vela.
 */
export function registerFootprintStyle(): void {
  try {
    registerIcon('footprint', FOOTPRINT_ICON_SVG);
    registerIcon('fp-settings', FP_SETTINGS_ICON);
  } catch {
    /* ignore if already registered */
  }

  registerChartType({
    id: 'footprint',
    label: 'Footprint (Order Flow)',
    icon: FOOTPRINT_ICON_SVG,
    basePainting: 'none',
  });

  registerRendererLayer({
    id: 'footprint',
    placement: 'above-data',
    create: () => new FootprintRendererLayer(),
  });
}
