/**
 * OmniTrading - Built-in Multi-Asset Paper Trading Broker Adapter
 *
 * Provides a 100% local simulated trading environment across Forex,
 * Commodities (Gold, Silver, Oil), Cryptocurrencies, and US Equities.
 * Requires zero setup or API keys. Orders execute against real and simulated market feeds.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import type {
  BrokerAdapter,
  BrokerAccount,
  BrokerCapabilities,
  CredentialSchema,
  SymbolSpec,
  OrderRequest,
  OrderResult,
  OrderHistoryEntry,
  Position,
  ModifyPositionRequest,
  BrokerEnvironment,
} from '../../types';
import { UniversalMarketDataProvider, CATALOG_SYMBOLS, type MarketSymbolSpec } from './universalProvider';
import { normalizeSymbol, symbolsMatch, inferLotSize, isForexPair, quoteToUsdFactor, roundVolumeToStep, estimateSpread } from '../../../utils/symbol';
import { readJsonStorage, writeJsonStorage, isPlainObject } from '../../../utils/storage';

const STORAGE_KEY = 'omni-paper-trading-accounts-v2';
const MAX_HISTORY_ENTRIES = 500;
const CATALOG_BY_TICKER = new Map<string, MarketSymbolSpec>(CATALOG_SYMBOLS.map((s) => [s.ticker, s]));

interface AccountState {
  balance: number;
  positions: Position[];
  ordersHistory: OrderHistoryEntry[];
}

interface MultiAccountPaperState {
  activeAccountId: string;
  accounts: Record<string, AccountState>;
}

const DEFAULT_ACCOUNTS_DEF = [
  {
    id: 'paper-universal',
    handle: 'paper-universal-multi-asset',
    accountNumber: 'SIM-ALL-01',
    name: 'Universal Multi-Asset',
    currency: 'USD',
    defaultBalance: 50000,
  },
  {
    id: 'paper-forex',
    handle: 'paper-forex-commodities',
    accountNumber: 'SIM-FX-10K',
    name: 'Forex & Metals',
    currency: 'USD',
    defaultBalance: 10000,
  },
  {
    id: 'paper-crypto',
    handle: 'paper-crypto-binance',
    accountNumber: 'SIM-BINANCE-USDT',
    name: 'Crypto',
    currency: 'USDT',
    defaultBalance: 100000,
  },
  {
    id: 'paper-equity',
    handle: 'paper-alpaca-equities',
    accountNumber: 'SIM-EQUITY-100K',
    name: 'US Equities',
    currency: 'USD',
    defaultBalance: 100000,
  },
];

function formatPaperBalance(amount: number, currency: string): string {
  const abs = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = amount < 0 ? '-' : '';
  return currency === 'USDT' ? `${sign}${abs} USDT` : `${sign}$${abs}`;
}

export class PaperTradingAdapter implements BrokerAdapter {
  public readonly id = 'paper';
  public readonly name = 'Paper Trading (Universal Multi-Asset)';
  public readonly description = 'Instant simulated trading across Forex, Commodities, Crypto, and US Equities. Zero setup, no keys needed.';
  public readonly status = 'stable';
  public readonly supportedEnvironments: BrokerEnvironment[] = ['paper'];

  public readonly capabilities: BrokerCapabilities = {
    supportsMarketOrders: true,
    supportsLimitOrders: false,
    supportsStopOrders: false,
    supportsStopLoss: true,
    supportsTakeProfit: true,
    supportsPartialClose: true,
    supportsHistoricalBars: true,
    supportsLiveTicks: true,
    maxOrderVolume: 100,
  };

  public readonly credentialSchema: CredentialSchema = {
    authType: 'none',
    fields: [
      {
        name: 'startingBalance',
        label: 'Starting Balance',
        type: 'text',
        required: false,
        defaultValue: '50000',
        helpText: 'Simulated cash balance for paper trading account.',
      },
    ],
    instructions: 'Universal Paper Trading runs locally on your device with real-time multi-asset market data. No API keys or external broker accounts are required.',
  };

  private connected = true;
  private state: MultiAccountPaperState;
  private dataProvider: UniversalMarketDataProvider;
  private currentQuotes = new Map<string, { bid: number; ask: number; time: number }>();
  private quoteSubscribers = new Map<string, Set<(q: any) => void>>();
  private positionSubscribers = new Set<(positions: Position[]) => void>();
  private closingIds = new Set<string>();
  private syncTimer: number | null = null;
  private saveTimer: number | null = null;
  private listenerAbort: AbortController | null = null;
  private unsubProviderQuote: (() => void) | null = null;

  constructor() {
    this.state = this.loadState();
    this.dataProvider = new UniversalMarketDataProvider();

    // Connect data provider live ticks to internal paper engine
    this.unsubProviderQuote = this.dataProvider.onLiveQuote((q) => {
      this.updateLivePrice(q.symbol, q.bid, q.ask);
    });

    if (typeof window !== 'undefined') {
      this.listenerAbort = new AbortController();
      const { signal } = this.listenerAbort;
      const handleTick = (e: Event) => {
        const detail = (e as CustomEvent).detail;
        if (!detail || !detail.symbol) return;
        const price = Number(detail.price || detail.bid || detail.ask || 0);
        if (!Number.isFinite(price) || price <= 0) return;
        const bid = Number(detail.bid) > 0 ? Number(detail.bid) : price;
        const ask = Number(detail.ask) > 0 ? Number(detail.ask) : price;
        this.updateLivePrice(detail.symbol, bid, ask);
      };
      window.addEventListener('omni:price-tick', handleTick, { signal });
      window.addEventListener('vela:price-tick', handleTick, { signal });
      window.addEventListener('beforeunload', () => this.flushSaveState(), { signal });

      // Continuous active position sync (skips work when no positions open or tab hidden)
      this.syncTimer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        const accState = this.getActiveAccountState();
        if (!accState.positions || accState.positions.length === 0) return;
        const ws = (window as any).workspace;
        for (const pos of accState.positions) {
          // Only poll workspace fallback if current quote is missing or stale (>1.5s)
          const existingQ = this.currentQuotes.get(normalizeSymbol(pos.symbol));
          if (existingQ && Date.now() - existingQ.time < 1500) continue;

          let foundPrice: number | null = null;
          if (ws?.cells) {
            for (const cell of ws.cells()) {
              if (symbolsMatch(cell.symbol, pos.symbol)) {
                const chart = cell.chart;
                const renderer = (chart as any)?.rendererPort ?? (chart as any)?.orchestrator?.renderer ?? (chart as any)?.renderer;
                const readout = renderer?.dataWindowReadout?.() ?? chart?.dataWindowReadout?.();
                const p = Number(readout?.ohlc?.close);
                if (Number.isFinite(p) && p > 0) {
                  foundPrice = p;
                  break;
                }
                const bars = renderer?.bars ?? renderer?.scene?.bars ?? (chart as any)?.data?.bars;
                if (Array.isArray(bars) && bars.length > 0) {
                  const bClose = Number(bars[bars.length - 1]?.close);
                  if (Number.isFinite(bClose) && bClose > 0) {
                    foundPrice = bClose;
                    break;
                  }
                }
                const cross = Number((cell as any)._lastCrossPrice);
                if (Number.isFinite(cross) && cross > 0) {
                  foundPrice = cross;
                  break;
                }
              }
            }
          }
          if (!foundPrice) {
            foundPrice = this.dataProvider.getLastPrice(normalizeSymbol(pos.symbol));
          }
          if (foundPrice && foundPrice > 0) {
            const spread = estimateSpread(pos.symbol, foundPrice);
            this.updateLivePrice(pos.symbol, foundPrice - spread / 2, foundPrice + spread / 2);
          }
        }
      }, 500);
    }
  }

  private loadState(): MultiAccountPaperState {
    const parsed = readJsonStorage<MultiAccountPaperState | null>(
      STORAGE_KEY,
      null,
      (val): val is MultiAccountPaperState =>
        isPlainObject(val) && typeof val.activeAccountId === 'string' && isPlainObject(val.accounts),
    );
    if (parsed) return parsed;

    const initialAccounts: Record<string, AccountState> = {};
    for (const acc of DEFAULT_ACCOUNTS_DEF) {
      initialAccounts[acc.id] = {
        balance: acc.defaultBalance,
        positions: [],
        ordersHistory: [],
      };
    }

    return {
      activeAccountId: 'paper-universal',
      accounts: initialAccounts,
    };
  }

  private flushSaveState(): void {
    if (this.saveTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    writeJsonStorage(STORAGE_KEY, this.state);
  }

  private scheduleSaveState(): void {
    if (typeof window === 'undefined') {
      writeJsonStorage(STORAGE_KEY, this.state);
      return;
    }
    if (this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      writeJsonStorage(STORAGE_KEY, this.state);
    }, 1000);
  }

  private saveState(): void {
    this.flushSaveState();
  }

  private recordHistory(accState: AccountState, entry: OrderHistoryEntry): void {
    accState.ordersHistory.unshift(entry);
    if (accState.ordersHistory.length > MAX_HISTORY_ENTRIES) {
      accState.ordersHistory.length = MAX_HISTORY_ENTRIES;
    }
  }

  private getActiveAccountState(): AccountState {
    let acc = this.state.accounts[this.state.activeAccountId];
    if (!acc) {
      this.state.activeAccountId = 'paper-universal';
      acc = this.state.accounts['paper-universal'] || {
        balance: 50000,
        positions: [],
        ordersHistory: [],
      };
      this.state.accounts['paper-universal'] = acc;
    }
    return acc;
  }

  public async connect(credentials: Record<string, any>, _env: BrokerEnvironment): Promise<void> {
    if (credentials?.startingBalance !== undefined) {
      const parsed = Number(credentials.startingBalance);
      if (Number.isFinite(parsed) && parsed > 0) {
        const acc = this.getActiveAccountState();
        if (acc.positions.length === 0) {
          acc.balance = parsed;
          this.saveState();
        }
      }
    }
    this.connected = true;
  }

  public async disconnect(): Promise<void> {
    this.connected = false;
    this.flushSaveState();
  }

  public destroy(): void {
    this.flushSaveState();
    if (this.syncTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.listenerAbort?.abort();
    this.listenerAbort = null;
    this.unsubProviderQuote?.();
    this.unsubProviderQuote = null;
    this.dataProvider.destroy();
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public async getAccounts(): Promise<BrokerAccount[]> {
    return DEFAULT_ACCOUNTS_DEF.map((def) => {
      const accState = this.state.accounts[def.id] || { balance: def.defaultBalance, positions: [] };
      let unPnL = 0;
      for (const p of accState.positions || []) {
        unPnL += p.unrealizedPnL || 0;
      }
      const equity = accState.balance + unPnL;

      const balanceFormatted = formatPaperBalance(accState.balance, def.currency);

      return {
        id: def.id,
        handle: def.handle,
        brokerId: 'paper',
        accountNumber: def.accountNumber,
        name: def.name,
        environment: 'paper',
        currency: def.currency,
        balance: accState.balance,
        balanceFormatted,
        equity,
        tradingEnabled: true,
      };
    });
  }

  public async selectAccount(accountId: string): Promise<BrokerAccount> {
    const accounts = await this.getAccounts();
    const found = accounts.find((a) => a.id === accountId);
    if (!found) throw new Error(`Paper account ${accountId} not found`);
    this.state.activeAccountId = accountId;
    this.saveState();
    this.notifyPositions();
    return found;
  }

  public getActiveAccount(): BrokerAccount | null {
    const def =
      DEFAULT_ACCOUNTS_DEF.find((a) => a.id === this.state.activeAccountId) ||
      DEFAULT_ACCOUNTS_DEF[0];
    const accState = this.getActiveAccountState();

    let unPnL = 0;
    for (const p of accState.positions || []) {
      unPnL += p.unrealizedPnL || 0;
    }
    const equity = accState.balance + unPnL;
    const balanceFormatted = formatPaperBalance(accState.balance, def.currency);

    return {
      id: def.id,
      handle: def.handle,
      brokerId: 'paper',
      accountNumber: def.accountNumber,
      name: def.name,
      environment: 'paper',
      currency: def.currency,
      balance: accState.balance,
      balanceFormatted,
      equity,
      tradingEnabled: true,
    };
  }

  public createDataProvider(_account: BrokerAccount): any {
    return this.dataProvider;
  }

  public async getSymbolSpec(symbol: string): Promise<SymbolSpec> {
    const cleanSym = normalizeSymbol(symbol);
    const found = CATALOG_BY_TICKER.get(cleanSym);

    if (found) {
      return {
        symbol: found.ticker,
        minVolume: found.minVolume,
        maxVolume: found.maxVolume,
        stepVolume: found.stepVolume,
        lotSize: found.lotSize,
        digits: found.digits,
        pipPosition: found.pipPosition,
        tickSize: 1 / Math.pow(10, found.digits),
      };
    }

    const isForex = isForexPair(cleanSym);
    const isJpy = cleanSym.endsWith('JPY');

    if (isForex) {
      return {
        symbol: cleanSym,
        minVolume: 0.01,
        maxVolume: 100.0,
        stepVolume: 0.01,
        lotSize: 100000,
        digits: isJpy ? 3 : 5,
        pipPosition: isJpy ? 2 : 4,
        tickSize: isJpy ? 0.001 : 0.00001,
      };
    }

    // Default Crypto / US Equities
    return {
      symbol: cleanSym,
      minVolume: 0.001,
      maxVolume: 1000.0,
      stepVolume: 0.001,
      lotSize: 1,
      digits: 2,
      pipPosition: 2,
      tickSize: 0.01,
    };
  }

  public async placeOrder(order: OrderRequest): Promise<OrderResult> {
    if (!Number.isFinite(order.volume) || order.volume <= 0) {
      return { success: false, error: 'Order volume must be a finite number greater than 0.' };
    }
    if (order.type && order.type !== 'market') {
      return {
        success: false,
        error: `${order.type.toUpperCase()} orders are not supported in Paper Trading yet — use Market orders.`,
      };
    }

    const sym = order.symbol.toUpperCase();
    const spec = await this.getSymbolSpec(sym);
    const cleanSym = normalizeSymbol(sym);

    const volume = roundVolumeToStep(order.volume, spec.stepVolume, spec.minVolume, spec.maxVolume);
    if (volume <= 0 || volume < spec.minVolume) {
      return { success: false, error: `Order volume must be at least ${spec.minVolume} for ${cleanSym}.` };
    }
    if (order.volume > spec.maxVolume) {
      return { success: false, error: `Order volume (${order.volume}) exceeds max limit of ${spec.maxVolume}.` };
    }

    let quote = this.currentQuotes.get(cleanSym) || this.currentQuotes.get(sym);
    let fillPrice = typeof order.price === 'number' && Number.isFinite(order.price) && order.price > 0 ? order.price : 0;

    if (!fillPrice) {
      if (quote && quote.bid > 0) {
        fillPrice = order.side === 'buy' ? quote.ask : quote.bid;
      } else {
        const lastP = this.dataProvider.getLastPrice(cleanSym);
        if (lastP && lastP > 0) fillPrice = lastP;
      }
    }

    if (!fillPrice || fillPrice <= 0) {
      return { success: false, error: `No live market quote available for ${cleanSym}. Open its chart first and try again.` };
    }

    if (order.stopLoss !== undefined && order.stopLoss > 0) {
      if (order.side === 'buy' && order.stopLoss >= fillPrice) {
        return { success: false, error: 'BUY Stop Loss must be below entry price.' };
      }
      if (order.side === 'sell' && order.stopLoss <= fillPrice) {
        return { success: false, error: 'SELL Stop Loss must be above entry price.' };
      }
    }
    if (order.takeProfit !== undefined && order.takeProfit > 0) {
      if (order.side === 'buy' && order.takeProfit <= fillPrice) {
        return { success: false, error: 'BUY Take Profit must be above entry price.' };
      }
      if (order.side === 'sell' && order.takeProfit >= fillPrice) {
        return { success: false, error: 'SELL Take Profit must be below entry price.' };
      }
    }

    if (!quote || quote.bid <= 0) {
      const spread = estimateSpread(cleanSym, fillPrice);
      quote = {
        bid: Number((fillPrice - spread / 2).toFixed(spec.digits)),
        ask: Number((fillPrice + spread / 2).toFixed(spec.digits)),
        time: Date.now(),
      };
      this.currentQuotes.set(cleanSym, quote);
    }

    const orderId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `paper-ord-${crypto.randomUUID()}`
        : `paper-ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const newPosition: Position = {
      id: `pos-${orderId}`,
      symbol: sym,
      side: order.side,
      volume,
      entryPrice: fillPrice,
      currentPrice: fillPrice,
      unrealizedPnL: 0,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
      openTime: Date.now(),
    };

    const accState = this.getActiveAccountState();
    accState.positions.push(newPosition);
    this.recordHistory(accState, {
      orderId,
      symbol: sym,
      side: order.side,
      type: order.type || 'market',
      volume,
      fillPrice,
      time: Date.now(),
      status: 'FILLED',
      action: 'ENTRY',
    });

    this.saveState();
    this.notifyPositions();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('omni:order-placed', {
          detail: {
            orderId,
            symbol: sym,
            side: order.side,
            volume,
            fillPrice,
            position: newPosition,
          },
        }),
      );
    }

    return {
      success: true,
      orderId,
      executionPrice: fillPrice,
      filledVolume: volume,
      message: `Paper ${order.side.toUpperCase()} order executed at ${fillPrice.toFixed(spec.digits)}`,
    };
  }

  public async modifyPosition(req: ModifyPositionRequest): Promise<void> {
    const accState = this.getActiveAccountState();
    const pos = accState.positions.find((p) => p.id === req.positionId);
    if (!pos) throw new Error(`Position ${req.positionId} not found`);

    if (req.stopLoss !== undefined) pos.stopLoss = req.stopLoss;
    if (req.takeProfit !== undefined) pos.takeProfit = req.takeProfit;

    this.saveState();
    this.notifyPositions();
  }

  public async closePosition(positionId: string, volume?: number): Promise<void> {
    if (this.closingIds.has(positionId)) return;
    this.closingIds.add(positionId);
    try {
      const accState = this.getActiveAccountState();
      const idx = accState.positions.findIndex((p) => p.id === positionId);
      if (idx < 0) throw new Error(`Position ${positionId} not found`);

      const pos = accState.positions[idx];
      const spec = await this.getSymbolSpec(pos.symbol);
      const cleanSym = normalizeSymbol(pos.symbol);
      const quote = this.currentQuotes.get(cleanSym) ||
        this.currentQuotes.get(pos.symbol.toUpperCase()) || {
          bid: pos.currentPrice,
          ask: pos.currentPrice,
          time: Date.now(),
        };

      const closePrice = pos.side === 'buy' ? quote.bid : quote.ask;
      const requested = volume === undefined ? pos.volume : volume;
      if (!Number.isFinite(requested) || requested <= 0) {
        throw new Error('Close volume must be greater than 0.');
      }
      const isPartial = requested < pos.volume - 1e-12;
      if (isPartial && requested < spec.stepVolume - 1e-12) {
        throw new Error(`Partial close volume (${requested}) is below minimum step (${spec.stepVolume}) for ${cleanSym}.`);
      }
      const closeVol = isPartial
        ? roundVolumeToStep(requested, spec.stepVolume, spec.stepVolume, pos.volume)
        : pos.volume;
      const realizedPnL = this.computePnL(cleanSym, pos.side, pos.entryPrice, closePrice, closeVol, spec.lotSize);

      accState.balance = Number((accState.balance + realizedPnL).toFixed(2));

      this.recordHistory(accState, {
        orderId: `close-${pos.id}-${Date.now().toString(36)}`,
        symbol: pos.symbol,
        side: pos.side === 'buy' ? 'sell' : 'buy',
        type: 'market',
        volume: closeVol,
        fillPrice: closePrice,
        time: Date.now(),
        status: 'CLOSED',
        action: isPartial ? 'PARTIAL EXIT' : 'EXIT',
        realizedPnL,
      });

      if (isPartial) {
        pos.volume = roundVolumeToStep(pos.volume - closeVol, spec.stepVolume, 0, spec.maxVolume);
        if (pos.volume <= 0) accState.positions.splice(idx, 1);
      } else {
        accState.positions.splice(idx, 1);
      }

      this.saveState();
      this.notifyPositions();
    } finally {
      this.closingIds.delete(positionId);
    }
  }

  public async closeAllPositions(): Promise<number> {
    const accState = this.getActiveAccountState();
    const positionsToClose = [...accState.positions];
    const results = await Promise.allSettled(positionsToClose.map((p) => this.closePosition(p.id)));
    return results.filter((r) => r.status === 'fulfilled').length;
  }

  public async getOrdersHistory(): Promise<OrderHistoryEntry[]> {
    const accState = this.getActiveAccountState();
    return [...(accState.ordersHistory || [])];
  }

  public async getPositions(): Promise<Position[]> {
    const accState = this.getActiveAccountState();
    const ws = typeof window !== 'undefined' ? (window as any).workspace : null;

    // Refresh current prices & PnL from normalized quote map or active charts
    for (const pos of accState.positions) {
      const cleanSym = normalizeSymbol(pos.symbol);
      let q = this.currentQuotes.get(cleanSym);

      if (!q || q.bid <= 0 || (pos.currentPrice === pos.entryPrice && Date.now() - (q.time || 0) > 1500)) {
        if (ws?.cells) {
          for (const cell of ws.cells()) {
            if (symbolsMatch(cell.symbol, pos.symbol)) {
              const chart = cell.chart;
              const renderer = (chart as any)?.rendererPort ?? (chart as any)?.orchestrator?.renderer ?? (chart as any)?.renderer;
              const readout = renderer?.dataWindowReadout?.() ?? chart?.dataWindowReadout?.();
              let p = Number(readout?.ohlc?.close);
              if (!Number.isFinite(p) || p <= 0) {
                const bars = renderer?.bars ?? renderer?.scene?.bars ?? (chart as any)?.data?.bars;
                if (Array.isArray(bars) && bars.length > 0) {
                  p = Number(bars[bars.length - 1]?.close);
                }
              }
              if (!Number.isFinite(p) || p <= 0) {
                p = Number((cell as any)._lastCrossPrice);
              }
              if (Number.isFinite(p) && p > 0) {
                const spread = estimateSpread(cleanSym, p);
                q = { bid: p - spread / 2, ask: p + spread / 2, time: Date.now() };
                this.currentQuotes.set(cleanSym, q);
                break;
              }
            }
          }
        }
        if (!q || q.bid <= 0) {
          const lastP = this.dataProvider.getLastPrice(cleanSym);
          if (lastP && lastP > 0) {
            const spread = estimateSpread(cleanSym, lastP);
            q = { bid: lastP - spread / 2, ask: lastP + spread / 2, time: Date.now() };
            this.currentQuotes.set(cleanSym, q);
          }
        }
      }

      if (q && q.bid > 0) {
        pos.currentPrice = pos.side === 'buy' ? q.bid : q.ask;
        pos.unrealizedPnL = this.computePnL(cleanSym, pos.side, pos.entryPrice, pos.currentPrice, pos.volume);
      }
    }
    return [...accState.positions];
  }

  public onQuote(symbol: string, cb: (quote: { bid: number; ask: number; time: number }) => void): () => void {
    const cleanSym = normalizeSymbol(symbol);
    if (!this.quoteSubscribers.has(cleanSym)) {
      this.quoteSubscribers.set(cleanSym, new Set());
    }
    this.quoteSubscribers.get(cleanSym)!.add(cb);

    const existing = this.currentQuotes.get(cleanSym);
    if (existing) cb(existing);

    return () => {
      const set = this.quoteSubscribers.get(cleanSym);
      if (set) {
        set.delete(cb);
        if (set.size === 0) this.quoteSubscribers.delete(cleanSym);
      }
    };
  }

  public onPositionChange(cb: (positions: Position[]) => void): () => void {
    this.positionSubscribers.add(cb);
    const accState = this.getActiveAccountState();
    cb([...accState.positions]);
    return () => {
      this.positionSubscribers.delete(cb);
    };
  }

  private getLotSize(cleanSym: string): number {
    const found = CATALOG_BY_TICKER.get(cleanSym);
    if (found) return found.lotSize;
    return inferLotSize(cleanSym);
  }

  private computePnL(
    cleanSym: string,
    side: 'buy' | 'sell',
    entryPrice: number,
    exitPrice: number,
    volume: number,
    lotSizeOverride?: number,
  ): number {
    const diff = side === 'buy' ? exitPrice - entryPrice : entryPrice - exitPrice;
    const lotSize = lotSizeOverride || this.getLotSize(cleanSym);
    const raw = diff * volume * lotSize;
    const fxFactor = quoteToUsdFactor(cleanSym, exitPrice);
    // For USD/USDJPY we know exact USD conversion; for unquoted FX crosses keep raw quote-currency amount
    const converted = fxFactor !== null ? raw * fxFactor : raw;
    return Number(converted.toFixed(2));
  }

  public updateLivePrice(symbol: string, bid: number, ask?: number): void {
    if (!Number.isFinite(bid) || bid <= 0) return;
    const effectiveAsk = ask !== undefined && Number.isFinite(ask) && ask > 0 ? ask : bid;
    const cleanSym = normalizeSymbol(symbol);
    if (!cleanSym) return;

    const prev = this.currentQuotes.get(cleanSym);
    const quoteUnchanged = prev && prev.bid === bid && prev.ask === effectiveAsk;
    this.currentQuotes.set(cleanSym, { bid, ask: effectiveAsk, time: Date.now() });
    if (quoteUnchanged) return;

    const accState = this.getActiveAccountState();
    let changed = false;
    const positionsToClose: string[] = [];

    for (const pos of accState.positions) {
      if (symbolsMatch(pos.symbol, cleanSym)) {
        pos.currentPrice = pos.side === 'buy' ? bid : effectiveAsk;
        pos.unrealizedPnL = this.computePnL(cleanSym, pos.side, pos.entryPrice, pos.currentPrice, pos.volume);
        changed = true;

        if (typeof pos.takeProfit === 'number' && pos.takeProfit > 0) {
          const tpHit = pos.side === 'buy' ? pos.currentPrice >= pos.takeProfit : pos.currentPrice <= pos.takeProfit;
          if (tpHit && !this.closingIds.has(pos.id)) positionsToClose.push(pos.id);
        }

        if (typeof pos.stopLoss === 'number' && pos.stopLoss > 0) {
          const slHit = pos.side === 'buy' ? pos.currentPrice <= pos.stopLoss : pos.currentPrice >= pos.stopLoss;
          if (slHit && !this.closingIds.has(pos.id)) positionsToClose.push(pos.id);
        }
      }
    }

    if (changed) {
      this.scheduleSaveState();
      this.notifyPositions();
    }

    for (const posId of positionsToClose) {
      this.closePosition(posId).catch((err) => {
        console.warn('[paper] Auto SL/TP close failed:', err);
      });
    }

    const subs = this.quoteSubscribers.get(cleanSym);
    if (subs) {
      const q = { bid, ask: effectiveAsk, time: Date.now() };
      for (const cb of subs) cb(q);
    }
  }

  private notifyPositions(): void {
    const accState = this.getActiveAccountState();
    for (const cb of this.positionSubscribers) {
      cb([...accState.positions]);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('omni:position-change', {
          detail: { positions: [...accState.positions] },
        }),
      );
    }
  }
}
