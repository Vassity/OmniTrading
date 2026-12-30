/**
 * OmniTrading - cTrader Broker Adapter
 *
 * Connects to cTrader Open API via the local OmniTrading secure helper service.
 * Supports multi-account selection, live market data, and order execution.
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
import { getAccounts as fetchServerAccounts } from '../../../api';
import { normalizeSymbol, roundVolumeToStep } from '../../../utils/symbol';
import { CtClient } from './client';
import { CtProvider } from './provider';

const MAX_HISTORY_ENTRIES = 500;
const RELATIVE_PRICE_SCALE = 100_000;

interface ResolvedCtSymbol {
  id: number;
  name: string;
  digits?: number;
  pipPosition?: number;
  lotSize?: number;
  minVolume?: number;
  stepVolume?: number;
  maxVolume?: number;
  baseAsset?: string;
  quoteAsset?: string;
}

export class CTraderAdapter implements BrokerAdapter {
  public readonly id = 'ctrader';
  public readonly name = 'cTrader (Open API)';
  public readonly description = 'Connects to cTrader brokers (IC Markets, Pepperstone, etc.) via official Open API.';
  public readonly status = 'beta';
  public readonly supportedEnvironments: BrokerEnvironment[] = ['demo', 'live'];

  public readonly capabilities: BrokerCapabilities = {
    supportsMarketOrders: true,
    supportsLimitOrders: true,
    supportsStopOrders: true,
    supportsStopLoss: true,
    supportsTakeProfit: true,
    supportsPartialClose: true,
    supportsHistoricalBars: true,
    supportsLiveTicks: true,
    maxOrderVolume: 50,
  };

  public readonly credentialSchema: CredentialSchema = {
    authType: 'oauth',
    fields: [
      {
        name: 'clientId',
        label: 'Client ID',
        type: 'text',
        required: true,
        placeholder: 'cTrader Open API Client ID',
        helpText: 'From openapi.ctrader.com/apps',
      },
      {
        name: 'clientSecret',
        label: 'Client Secret',
        type: 'password',
        required: true,
        placeholder: 'cTrader Open API Client Secret',
        helpText: 'Kept securely on your local device. Never sent to any third party.',
      },
    ],
    docsUrl: 'https://openapi.ctrader.com/apps',
    instructions:
      'Create an Open API application on the Spotware developer portal with Scope "Trading". Add redirect URI http://127.0.0.1:8787/api/auth/callback, then enter your credentials.',
  };

  private client: CtClient | null = null;
  private provider: CtProvider | null = null;
  private activeAccount: BrokerAccount | null = null;
  private activeAccountId = 0;
  private accountsCache: BrokerAccount[] = [];
  private lightSymbolsCache: Array<{ symbolId: number; symbolName?: string; enabled?: boolean }> = [];
  private symbolDetailCache = new Map<number, ResolvedCtSymbol>();
  private symbolNameById = new Map<number, string>();
  private lastQuotes = new Map<number, { bid: number; ask: number }>();
  private ordersHistory: OrderHistoryEntry[] = [];
  private offQuoteTracker: (() => void) | null = null;

  public async connect(_credentials: Record<string, any>, _env: BrokerEnvironment): Promise<void> {
    // Connection is established when an account handle is selected
  }

  public async disconnect(): Promise<void> {
    try {
      this.offQuoteTracker?.();
      this.provider?.destroy();
      this.client?.close();
    } finally {
      this.offQuoteTracker = null;
      this.provider = null;
      this.client = null;
      this.activeAccount = null;
      this.activeAccountId = 0;
      this.lightSymbolsCache = [];
      this.symbolDetailCache.clear();
      this.symbolNameById.clear();
      this.lastQuotes.clear();
    }
  }

  public isConnected(): boolean {
    return Boolean(this.client && this.activeAccount);
  }

  public async getAccounts(): Promise<BrokerAccount[]> {
    try {
      const data = await fetchServerAccounts();
      const list = Array.isArray(data.accounts) ? data.accounts : [];

      this.accountsCache = list.map((a) => ({
        id: a.handle,
        handle: a.handle,
        brokerId: 'ctrader',
        accountId: Number(a.accountId || 0) || undefined,
        accountNumber: a.login || a.accountId || a.handle,
        name: a.broker ? `${a.broker} (${a.login || a.accountId})` : `cTrader #${a.login || a.accountId}`,
        environment: a.environment === 'live' ? 'live' : 'demo',
        currency: a.currency || 'USD',
        balance: Number(a.balance || 0),
        balanceFormatted: a.balanceFormatted,
        tradingEnabled: a.environment !== 'live', // Live accounts start disabled
      }));

      return this.accountsCache;
    } catch {
      return [];
    }
  }

  private attachQuoteTracker(client: CtClient): void {
    this.offQuoteTracker?.();
    this.offQuoteTracker = client.onEvent((msg) => {
      if (msg.payloadType !== 2131) return;
      const p = msg.payload || {};
      const symId = Number(p.symbolId);
      const bid = Number(p.bid || 0) / RELATIVE_PRICE_SCALE;
      const ask = Number(p.ask || 0) / RELATIVE_PRICE_SCALE;
      if (Number.isFinite(symId) && (bid > 0 || ask > 0)) {
        this.lastQuotes.set(symId, { bid: bid > 0 ? bid : ask, ask: ask > 0 ? ask : bid });
      }
    });
  }

  public async selectAccount(accountId: string): Promise<BrokerAccount> {
    const accounts = await this.getAccounts();
    const target = accounts.find((a) => a.id === accountId || a.handle === accountId);
    if (!target) throw new Error(`cTrader account ${accountId} not found.`);
    const numericId = Number(target.accountId || 0);
    if (numericId <= 0) {
      throw new Error('cTrader account is missing its numeric ctidTraderAccountId. Re-authenticate via OAuth.');
    }

    if (this.activeAccount?.handle !== target.handle || !this.client?.connected) {
      this.offQuoteTracker?.();
      this.provider?.destroy();
      this.client?.close();
      this.client = new CtClient();
      await this.client.connectProxy(target.handle);
      this.attachQuoteTracker(this.client);
      this.lightSymbolsCache = [];
      this.symbolDetailCache.clear();
      this.symbolNameById.clear();
      this.activeAccountId = numericId;
      this.provider = new CtProvider(this.client, this.activeAccountId);
      this.activeAccount = target;
    }

    return target;
  }

  public getActiveAccount(): BrokerAccount | null {
    return this.activeAccount;
  }

  public createDataProvider(account: BrokerAccount): any {
    const numericId = Number(account.accountId || 0);
    if (!this.client || this.activeAccount?.handle !== account.handle) {
      this.offQuoteTracker?.();
      this.provider?.destroy();
      this.client?.close();
      const nextClient = new CtClient();
      this.client = nextClient;
      this.lightSymbolsCache = [];
      this.symbolDetailCache.clear();
      this.symbolNameById.clear();
      this.activeAccountId = numericId;
      if (numericId > 0) {
        void nextClient.connectProxy(account.handle).then(() => {
          if (this.client === nextClient) this.attachQuoteTracker(nextClient);
        }).catch((err) => {
          console.error('[ctrader] Failed to connect proxy:', err);
        });
      }
      this.provider = new CtProvider(nextClient, this.activeAccountId);
      this.activeAccount = account;
    }
    return this.provider;
  }

  private async ensureLightSymbols(): Promise<void> {
    if (!this.client || this.lightSymbolsCache.length > 0) return;
    if (this.activeAccountId <= 0) {
      throw new Error('cTrader activeAccountId is invalid. Re-select your account.');
    }
    this.lightSymbolsCache = await this.client.symbols(this.activeAccountId);
    this.symbolNameById.clear();
    for (const s of this.lightSymbolsCache) {
      if (s.symbolName) this.symbolNameById.set(Number(s.symbolId), s.symbolName);
    }
  }

  private async resolveCtSymbol(symbol: string): Promise<ResolvedCtSymbol | null> {
    if (!this.client) return null;
    await this.ensureLightSymbols();
    const key = normalizeSymbol(symbol);
    const light = this.lightSymbolsCache.find((s) => normalizeSymbol(s.symbolName || '') === key);
    if (!light) return null;
    const cached = this.symbolDetailCache.get(light.symbolId);
    if (cached) return cached;

    const details = await this.client.symbolsById(this.activeAccountId, [light.symbolId]);
    const detail = details[0] || {};
    const resolved: ResolvedCtSymbol = {
      id: light.symbolId,
      name: light.symbolName || key,
      digits: detail.digits,
      pipPosition: detail.pipPosition,
      lotSize: detail.lotSize,
      minVolume: detail.minVolume,
      stepVolume: detail.stepVolume,
      maxVolume: detail.maxVolume,
    };
    this.symbolDetailCache.set(light.symbolId, resolved);
    return resolved;
  }

  public async getSymbolSpec(symbol: string): Promise<SymbolSpec> {
    if (this.client?.connected) {
      try {
        const ctSym = await this.resolveCtSymbol(symbol);
        if (ctSym && ctSym.lotSize && ctSym.lotSize > 0) {
          const lotSize = ctSym.lotSize;
          const stepVol = (ctSym.stepVolume || 1) / lotSize;
          const minVol = (ctSym.minVolume || ctSym.stepVolume || 1) / lotSize;
          const maxVol = (ctSym.maxVolume || lotSize * 100) / lotSize;
          return {
            symbol: ctSym.name,
            baseAsset: ctSym.baseAsset,
            quoteAsset: ctSym.quoteAsset,
            minVolume: minVol > 0 ? minVol : 0.01,
            maxVolume: maxVol > 0 ? maxVol : 50,
            stepVolume: stepVol > 0 ? stepVol : 0.01,
            lotSize,
            digits: ctSym.digits ?? 5,
            pipPosition: ctSym.pipPosition ?? (ctSym.digits ? ctSym.digits - 1 : 4),
            tickSize: 1 / Math.pow(10, ctSym.digits ?? 5),
          };
        }
      } catch {
        /* fallback to standard forex */
      }
    }

    const isJpy = symbol.toUpperCase().endsWith('JPY');
    return {
      symbol,
      minVolume: 0.01,
      maxVolume: 50.0,
      stepVolume: 0.01,
      lotSize: 10_000_000, // Spotware ProtoOA FX standard lot is 100,000 * 100 cents
      digits: isJpy ? 3 : 5,
      pipPosition: isJpy ? 2 : 4,
      tickSize: isJpy ? 0.001 : 0.00001,
    };
  }

  private recordHistory(entry: OrderHistoryEntry): void {
    this.ordersHistory.unshift(entry);
    if (this.ordersHistory.length > MAX_HISTORY_ENTRIES) {
      this.ordersHistory.length = MAX_HISTORY_ENTRIES;
    }
  }

  public async placeOrder(order: OrderRequest): Promise<OrderResult> {
    if (!this.client?.connected) throw new Error('cTrader client is not connected.');
    if (!this.activeAccount?.tradingEnabled) {
      throw new Error('Trading is disabled for this live cTrader account. Enable it in Broker Settings first.');
    }
    if (this.activeAccountId <= 0) {
      throw new Error('Invalid cTrader account ID. Re-select your account.');
    }
    if (!Number.isFinite(order.volume) || order.volume <= 0) {
      throw new Error('Order volume must be greater than 0.');
    }

    const ctSym = await this.resolveCtSymbol(order.symbol);
    if (!ctSym || !ctSym.lotSize || ctSym.lotSize <= 0) {
      throw new Error(`Symbol ${order.symbol} metadata or lotSize could not be resolved from cTrader.`);
    }

    const lotSize = ctSym.lotSize;
    const minVol = (ctSym.minVolume || ctSym.stepVolume || 1) / lotSize;
    const stepVol = (ctSym.stepVolume || 1) / lotSize;
    const maxVol = (ctSym.maxVolume || lotSize * 100) / lotSize;
    const snappedVol = roundVolumeToStep(order.volume, stepVol, minVol, maxVol);
    if (snappedVol <= 0 || snappedVol < minVol) {
      throw new Error(`Volume ${order.volume} is below cTrader minimum (${minVol}) for ${ctSym.name}.`);
    }
    const rawVolume = Math.round(snappedVol * lotSize);

    // Compute relative SL/TP distances for MARKET orders per ProtoOA specification
    const quote = this.lastQuotes.get(ctSym.id);
    const refPrice = order.price || (order.side === 'buy' ? quote?.ask : quote?.bid) || 0;
    let relativeStopLoss: number | undefined;
    let relativeTakeProfit: number | undefined;
    if (order.type === 'market' && refPrice > 0) {
      if (order.stopLoss && order.stopLoss > 0) {
        relativeStopLoss = Math.round(Math.abs(refPrice - order.stopLoss) * RELATIVE_PRICE_SCALE);
      }
      if (order.takeProfit && order.takeProfit > 0) {
        relativeTakeProfit = Math.round(Math.abs(order.takeProfit - refPrice) * RELATIVE_PRICE_SCALE);
      }
    }

    const res: any = await this.client.newOrder({
      accountId: this.activeAccountId,
      symbolId: ctSym.id,
      orderType: order.type,
      tradeSide: order.side,
      volume: rawVolume,
      limitPrice: order.type === 'limit' ? order.price : undefined,
      stopPrice: order.type === 'stop' ? (order.stopPrice ?? order.price) : undefined,
      stopLoss: order.type !== 'market' ? order.stopLoss : undefined,
      takeProfit: order.type !== 'market' ? order.takeProfit : undefined,
      relativeStopLoss,
      relativeTakeProfit,
      comment: order.comment || 'OmniTrading',
    });

    if (res.errorCode || res.error) {
      const msg = [res.errorCode, res.description || res.error?.message].filter(Boolean).join(': ');
      return { success: false, error: msg || 'cTrader order execution failed' };
    }

    const orderId = String(res.position?.positionId || res.order?.orderId || `ct-${Date.now()}`);
    const fillPrice = Number(res.position?.price || refPrice || 0);

    // For MARKET orders where reference price wasn't known, amend SL/TP post-fill
    if (
      order.type === 'market' &&
      res.position?.positionId &&
      ((order.stopLoss && !relativeStopLoss) || (order.takeProfit && !relativeTakeProfit))
    ) {
      await this.client
        .amendPositionSLTP({
          accountId: this.activeAccountId,
          positionId: Number(res.position.positionId),
          stopLoss: order.stopLoss,
          takeProfit: order.takeProfit,
        })
        .catch((err) => console.warn('[ctrader] Post-fill SL/TP amend failed:', err));
    }

    this.recordHistory({
      orderId,
      symbol: ctSym.name,
      side: order.side,
      type: order.type,
      volume: snappedVol,
      fillPrice,
      status: 'FILLED',
      action: 'ENTRY',
      time: Date.now(),
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('omni:position-change'));
      window.dispatchEvent(new CustomEvent('omni:order-placed', { detail: { orderId, symbol: ctSym.name, side: order.side } }));
    }

    return {
      success: true,
      orderId,
      executionPrice: fillPrice || undefined,
      filledVolume: snappedVol,
      message: `Order filled at ${fillPrice || 'market'}`,
    };
  }

  public async modifyPosition(req: ModifyPositionRequest): Promise<void> {
    if (!this.client?.connected) throw new Error('cTrader client is not connected.');
    const hasSl = Object.prototype.hasOwnProperty.call(req, 'stopLoss');
    const hasTp = Object.prototype.hasOwnProperty.call(req, 'takeProfit');
    let stopLoss = req.stopLoss;
    let takeProfit = req.takeProfit;

    // Preserve omitted sibling SL/TP so partial updates (e.g. Break-Even or dragging TP)
    // do not inadvertently clear the existing bracket on cTrader ProtoOA (payload 2110).
    // Callers passing `{ stopLoss: undefined }` explicitly still clear that bracket.
    if (!hasSl || !hasTp) {
      const positions = await this.client.getPositions(this.activeAccountId);
      const list = Array.isArray((positions as any).position) ? (positions as any).position : [];
      const found = list.find((p: any) => String(p.positionId) === String(req.positionId));
      if (found) {
        if (!hasSl && typeof found.stopLoss === 'number' && found.stopLoss > 0) {
          stopLoss = found.stopLoss;
        }
        if (!hasTp && typeof found.takeProfit === 'number' && found.takeProfit > 0) {
          takeProfit = found.takeProfit;
        }
      }
    }

    await this.client.amendPositionSLTP({
      accountId: this.activeAccountId,
      positionId: Number(req.positionId),
      stopLoss,
      takeProfit,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('omni:position-change'));
    }
  }

  public async closePosition(positionId: string, volume?: number): Promise<void> {
    if (!this.client?.connected) throw new Error('cTrader client is not connected.');
    const positions = await this.client.getPositions(this.activeAccountId);
    const list = Array.isArray((positions as any).position) ? (positions as any).position : [];
    const found = list.find((p: any) => String(p.positionId) === String(positionId));
    if (!found) {
      throw new Error(`Position ${positionId} not found on cTrader.`);
    }

    const symId = Number(found.tradeData?.symbolId || 0);
    const symDetail = this.symbolDetailCache.get(symId);
    const lotSize = symDetail?.lotSize || 10_000_000;
    const totalRawVol = Number(found.tradeData?.volume || 0);
    const rawVol = volume && volume > 0 ? Math.min(totalRawVol, Math.round(volume * lotSize)) : totalRawVol;
    if (!rawVol || rawVol <= 0) {
      throw new Error(`Unable to determine volume to close position ${positionId}.`);
    }

    await this.client.closePosition({
      accountId: this.activeAccountId,
      positionId: Number(positionId),
      volume: rawVol,
    });

    const isPartial = rawVol < totalRawVol;
    this.recordHistory({
      orderId: `ctrader-close-${positionId}-${Date.now().toString(36)}`,
      symbol: this.symbolNameById.get(symId) || String(symId),
      side: found.tradeData?.tradeSide === 1 ? 'sell' : 'buy',
      type: 'market',
      volume: rawVol / lotSize,
      fillPrice: Number(found.price || 0),
      status: 'CLOSED',
      action: isPartial ? 'PARTIAL EXIT' : 'EXIT',
      time: Date.now(),
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('omni:position-change'));
    }
  }

  public async closeAllPositions(): Promise<number> {
    const positions = await this.getPositions();
    const results = await Promise.allSettled(positions.map((pos) => this.closePosition(pos.id)));
    let closed = 0;
    for (const r of results) {
      if (r.status === 'fulfilled') closed++;
      else console.error('[ctrader] Failed to close position:', r.reason);
    }
    return closed;
  }

  public async getOrdersHistory(): Promise<OrderHistoryEntry[]> {
    return [...this.ordersHistory];
  }

  public async getPositions(): Promise<Position[]> {
    if (!this.client?.connected) return [];
    try {
      await this.ensureLightSymbols().catch(() => undefined);
      const raw: any = await this.client.getPositions(this.activeAccountId);
      const list = raw.position || [];
      return list.map((p: any) => {
        const symId = Number(p.tradeData?.symbolId || 0);
        const symName = p.symbolName || this.symbolNameById.get(symId) || String(symId);
        const lotSize = this.symbolDetailCache.get(symId)?.lotSize || 10_000_000;
        const side: 'buy' | 'sell' = p.tradeData?.tradeSide === 1 ? 'buy' : 'sell';
        const quote = this.lastQuotes.get(symId);
        const currentPrice = quote ? (side === 'buy' ? quote.bid : quote.ask) : Number(p.price || 0);
        const entryPrice = Number(p.price || 0);
        const volume = Number(p.tradeData?.volume || 0) / lotSize;
        const diff = side === 'buy' ? currentPrice - entryPrice : entryPrice - currentPrice;
        const unrealisedRaw = quote ? diff * Number(p.tradeData?.volume || 0) / 100 : 0;

        return {
          id: String(p.positionId),
          symbol: symName,
          side,
          volume,
          entryPrice,
          currentPrice,
          unrealizedPnL: Number.isFinite(unrealisedRaw) ? Number(unrealisedRaw.toFixed(2)) : 0,
          stopLoss: p.stopLoss,
          takeProfit: p.takeProfit,
          openTime: p.tradeData?.openTimestamp || Date.now(),
        };
      });
    } catch {
      return [];
    }
  }

  public onQuote(symbol: string, cb: (quote: { bid: number; ask: number; time: number }) => void): () => void {
    if (!this.client?.connected) return () => {};
    let active = true;
    let subscribedSymbolId: number | null = null;
    const offEvent = this.client.onEvent((msg) => {
      if (!active || msg.payloadType !== 2131 || subscribedSymbolId == null) return;
      const p = msg.payload || {};
      if (Number(p.symbolId) !== subscribedSymbolId) return;
      const bid = Number(p.bid || 0) / RELATIVE_PRICE_SCALE;
      const ask = Number(p.ask || 0) / RELATIVE_PRICE_SCALE;
      if (bid > 0 || ask > 0) {
        cb({ bid: bid > 0 ? bid : ask, ask: ask > 0 ? ask : bid, time: Number(p.timestamp || Date.now()) });
      }
    });

    void this.resolveCtSymbol(symbol)
      .then((ctSym) => {
        if (!active || !ctSym || !this.client?.connected) return;
        subscribedSymbolId = ctSym.id;
        return this.client.subscribeSpots(this.activeAccountId, ctSym.id);
      })
      .catch((err) => console.warn('[ctrader] onQuote subscribe failed:', err));

    return () => {
      active = false;
      offEvent();
      if (subscribedSymbolId !== null && this.client?.connected) {
        void this.client.unsubscribeSpots(this.activeAccountId, subscribedSymbolId).catch(() => undefined);
      }
    };
  }

  public getRawClient(): CtClient | null {
    return this.client;
  }
}
