/**
 * Browser-side cTrader client.
 *
 * The browser never talks to cTrader directly and never receives the app
 * client secret or the cTrader access token. It connects to the local OmniTrading
 * server's proxy, which performs app/account authentication and keeps secrets local.
 *
 * Protocol: JSON frames `{ clientMsgId, payloadType, payload }` over
 * `ws://127.0.0.1:<port>/ctrader?account=<opaque handle>`.
 */

export type CtEnvironment = 'demo' | 'live';

export interface CtLightSymbol {
  symbolId: number;
  symbolName?: string;
  description?: string;
  enabled?: boolean;
  baseAssetId?: number;
  quoteAssetId?: number;
  symbolCategoryId?: number;
  sortingNumber?: number;
}

export interface CtSymbol {
  symbolId: number;
  digits?: number;
  pipPosition?: number;
  lotSize?: number;
  minVolume?: number;
  stepVolume?: number;
  maxVolume?: number;
  tradingMode?: number;
}

export interface CtTrendbar {
  volume?: number;
  period?: number;
  low?: number;
  deltaOpen?: number;
  deltaClose?: number;
  deltaHigh?: number;
  utcTimestampInMinutes?: number;
}

export interface CtEnvelope {
  payloadType: number;
  payload?: Record<string, unknown>;
  clientMsgId?: string;
}

export interface CtCloseInfo {
  code: number;
  reason: string;
  local: boolean;
}

interface Pending {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: number;
}

const HEARTBEAT_MS = 10_000;
const STALE_CONNECTION_MS = HEARTBEAT_MS * 3;
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_RECONNECT_ATTEMPTS = 5;

export class CtClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<string, Pending>();
  private listeners = new Set<(msg: CtEnvelope) => void>();
  private closeListeners = new Set<(info: CtCloseInfo) => void>();
  private reconnectListeners = new Set<() => void>();
  private heartbeat: number | null = null;
  private localClose = false;
  private lastSeenAt = 0;
  private lastHandle: string | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private requestQueue: Array<() => void> = [];
  private requestDraining = false;
  private lastRequestTime = 0;
  private readonly MIN_REQUEST_INTERVAL_MS = 200;

  /**
   * Connect through the local helper. Resolves only after the helper has
   * authenticated the cTrader app and the selected account upstream.
   */
  async connectProxy(handle: string, isReconnect = false): Promise<void> {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Close any prior socket before replacing so stale handlers cannot fail the new session
    if (this.ws) {
      this.close();
    }

    const url = new URL('/ctrader', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('account', handle);

    const ws = new WebSocket(url);
    this.ws = ws;
    this.lastHandle = handle;
    this.localClose = false;
    this.lastSeenAt = Date.now();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        finish(new Error('Timed out waiting for the cTrader connection'));
      }, REQUEST_TIMEOUT_MS);

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (error) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          reject(error);
        } else {
          resolve();
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        this.lastSeenAt = Date.now();
        let message: CtEnvelope;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (message.payloadType !== -2) return;
        if (message.payload?.ready) {
          finish();
        } else {
          finish(new Error(String(message.payload?.error || 'cTrader authentication failed')));
        }
      };
      ws.onerror = () => {
        if (this.ws !== ws) return;
        finish(new Error('Could not connect to the local cTrader service'));
      };
      ws.onclose = (event) => {
        if (this.ws !== ws) return;
        this.failAll(new Error(`cTrader connection closed (${event.code})`));
        finish(new Error(event.reason || `cTrader connection closed (${event.code})`));
      };
    });

    if (this.ws !== ws) return;
    this.reconnectAttempts = 0;
    if (isReconnect) {
      for (const listener of this.reconnectListeners) {
        try {
          listener();
        } catch (err) {
          console.error('[ctrader] reconnect listener failed', err);
        }
      }
    }

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      this.onMessage(event.data);
    };
    ws.onerror = () => {
      /* surfaced through close / request timeouts */
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.stopHeartbeat();
      this.failAll(new Error(`cTrader connection closed (${event.code})`));
      this.emit({ payloadType: -1, payload: { reason: event.reason || 'closed' } });
      if (!this.localClose) {
        this.emitClose({
          code: event.code,
          reason: event.reason || 'cTrader connection closed',
          local: false,
        });
        this.scheduleReconnect();
      }
    };

    this.startHeartbeat();
  }

  private scheduleReconnect(): void {
    if (this.localClose || !this.lastHandle || this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      return;
    }
    const delayMs = Math.min(30_000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts++;
    const handle = this.lastHandle;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.localClose || this.connected) return;
      void this.connectProxy(handle, true).catch((err) => {
        console.warn('[ctrader] Reconnect attempt failed:', err?.message || err);
        this.scheduleReconnect();
      });
    }, delayMs);
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  onEvent(listener: (msg: CtEnvelope) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onClose(listener: (info: CtCloseInfo) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onReconnect(listener: () => void): () => void {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  close(): void {
    this.localClose = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopHeartbeat();
    this.failAll(new Error('Disconnected'));
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close(1000, 'client closed');
    } catch {
      /* ignore */
    }
  }

  // ---- read-only market data --------------------------------------------

  async symbols(accountId = 0): Promise<CtLightSymbol[]> {
    const payload = await this.request(2114, {
      ctidTraderAccountId: accountId,
    });
    return ((payload.symbol as CtLightSymbol[] | undefined) ?? []).filter(
      (symbol) => symbol.enabled !== false,
    );
  }

  async symbolsById(accountId: number, symbolIds: number[]): Promise<CtSymbol[]> {
    const payload = await this.request(2116, {
      ctidTraderAccountId: accountId,
      symbolId: symbolIds,
    });
    return (payload.symbol as CtSymbol[] | undefined) ?? [];
  }

  async trendbars(
    accountId: number,
    options: {
      symbolId: number;
      period: number;
      from?: number;
      to: number;
      count: number;
    },
  ): Promise<{ trendbar: CtTrendbar[]; hasMore?: boolean }> {
    const payload = await this.request(2137, {
      ctidTraderAccountId: accountId,
      symbolId: options.symbolId,
      period: options.period,
      ...(options.from != null ? { fromTimestamp: Math.floor(options.from) } : {}),
      toTimestamp: Math.floor(options.to),
      count: options.count,
    });
    return {
      trendbar: (payload.trendbar as CtTrendbar[] | undefined) ?? [],
      hasMore: payload.hasMore as boolean | undefined,
    };
  }

  async subscribeSpots(accountId: number, symbolId: number): Promise<void> {
    await this.request(2127, {
      ctidTraderAccountId: accountId,
      symbolId: [symbolId],
      subscribeToSpotTimestamp: true,
    });
  }

  async unsubscribeSpots(accountId: number, symbolId: number): Promise<void> {
    await this.request(2129, {
      ctidTraderAccountId: accountId,
      symbolId: [symbolId],
    });
  }

  async subscribeTrendbar(accountId: number, symbolId: number, period: number): Promise<void> {
    await this.request(2135, {
      ctidTraderAccountId: accountId,
      symbolId,
      period,
    });
  }

  async unsubscribeTrendbar(accountId: number, symbolId: number, period: number): Promise<void> {
    await this.request(2136, {
      ctidTraderAccountId: accountId,
      symbolId,
      period,
    });
  }

  // ---- live trading execution --------------------------------------------

  async newOrder(options: {
    accountId?: number;
    symbolId: number;
    orderType?: 'market' | 'limit' | 'stop';
    tradeSide: 'buy' | 'sell';
    volume: number;
    limitPrice?: number;
    stopPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    relativeStopLoss?: number;
    relativeTakeProfit?: number;
    comment?: string;
  }): Promise<Record<string, unknown>> {
    const typeMap: Record<string, number> = { market: 1, limit: 2, stop: 3 };
    const numericOrderType = typeMap[options.orderType || 'market'] || 1;
    const payload: Record<string, unknown> = {
      ctidTraderAccountId: options.accountId ?? 0,
      symbolId: options.symbolId,
      orderType: numericOrderType,
      tradeSide: options.tradeSide === 'buy' ? 1 : 2,
      volume: options.volume,
      comment: options.comment || 'OmniTrading',
    };
    if (numericOrderType === 2 && options.limitPrice && options.limitPrice > 0) {
      payload.limitPrice = options.limitPrice;
    }
    if (numericOrderType === 3 && options.stopPrice && options.stopPrice > 0) {
      payload.stopPrice = options.stopPrice;
    }
    // cTrader Open API requires relativeStopLoss/relativeTakeProfit for MARKET orders
    if (numericOrderType === 1) {
      if (options.relativeStopLoss && options.relativeStopLoss > 0) {
        payload.relativeStopLoss = Math.round(options.relativeStopLoss);
      }
      if (options.relativeTakeProfit && options.relativeTakeProfit > 0) {
        payload.relativeTakeProfit = Math.round(options.relativeTakeProfit);
      }
    } else {
      if (options.stopLoss && options.stopLoss > 0) payload.stopLoss = options.stopLoss;
      if (options.takeProfit && options.takeProfit > 0) payload.takeProfit = options.takeProfit;
    }
    return this.request(2106, payload);
  }

  async getTrader(accountId = 0): Promise<Record<string, unknown>> {
    return this.request(2121, { ctidTraderAccountId: accountId });
  }

  async amendPositionSLTP(options: {
    accountId?: number;
    positionId: number;
    stopLoss?: number;
    takeProfit?: number;
  }): Promise<Record<string, unknown>> {
    const payload: Record<string, unknown> = {
      ctidTraderAccountId: options.accountId ?? 0,
      positionId: options.positionId,
    };
    if (options.stopLoss !== undefined) payload.stopLoss = options.stopLoss;
    if (options.takeProfit !== undefined) payload.takeProfit = options.takeProfit;
    return this.request(2110, payload);
  }

  async getPositions(accountId = 0): Promise<Record<string, unknown>> {
    return this.request(2124, { ctidTraderAccountId: accountId });
  }

  async closePosition(options: {
    accountId?: number;
    positionId: number;
    volume: number;
  }): Promise<Record<string, unknown>> {
    // 2111 = PROTO_OA_CLOSE_POSITION_REQ (2125 was PROTO_OA_RECONCILE_RES!)
    return this.request(2111, {
      ctidTraderAccountId: options.accountId ?? 0,
      positionId: options.positionId,
      volume: options.volume,
    });
  }

  // ---- transport --------------------------------------------------------

  private async processRequestQueue(): Promise<void> {
    if (this.requestDraining) return;
    this.requestDraining = true;

    while (this.requestQueue.length > 0) {
      const task = this.requestQueue.shift();
      if (!task) break;

      const now = Date.now();
      const elapsed = now - this.lastRequestTime;
      if (elapsed < this.MIN_REQUEST_INTERVAL_MS) {
        await new Promise((r) => setTimeout(r, this.MIN_REQUEST_INTERVAL_MS - elapsed));
      }
      this.lastRequestTime = Date.now();
      task();
    }

    this.requestDraining = false;
  }

  private request(
    payloadType: number,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('cTrader is not connected'));
    }

    const clientMsgId = `vela-${Date.now()}-${++this.seq}`;
    return new Promise((resolve, reject) => {
      let timer: number | null = null;
      let started = false;

      const cancelEarly = (err: Error) => {
        if (timer !== null) window.clearTimeout(timer);
        this.pending.delete(clientMsgId);
        reject(err);
      };

      this.pending.set(clientMsgId, {
        resolve,
        reject,
        timer: 0,
      });

      this.requestQueue.push(() => {
        if (!this.pending.has(clientMsgId)) return;
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          cancelEarly(new Error('cTrader connection lost before request was sent'));
          return;
        }
        // Start timeout AFTER dequeue so rate-limit waits do not cause premature timeouts
        started = true;
        timer = window.setTimeout(() => {
          this.pending.delete(clientMsgId);
          reject(new Error(`cTrader request timed out (payload ${payloadType})`));
        }, REQUEST_TIMEOUT_MS);
        const entry = this.pending.get(clientMsgId);
        if (entry) entry.timer = timer;

        try {
          this.ws.send(JSON.stringify({ clientMsgId, payloadType, payload }));
        } catch (error) {
          if (started) cancelEarly(error instanceof Error ? error : new Error(String(error)));
        }
      });

      void this.processRequestQueue();
    });
  }

  private onMessage(data: unknown): void {
    this.lastSeenAt = Date.now();
    let message: CtEnvelope;
    try {
      message = typeof data === 'string' ? JSON.parse(data) : JSON.parse(String(data));
    } catch {
      return;
    }

    if (message.payloadType === 51) return; // Heartbeat

    if (message.payloadType === -2) {
      // A ready/fatal frame from the helper.
      if (message.payload?.ready === false) {
        this.emit(message);
      }
      return;
    }

    // 2142 = ProtoOAErrorRes, 50 = ProtoErrorRes, 2132 = ProtoOAOrderErrorEvent
    if (message.payloadType === 2142 || message.payloadType === 50 || message.payloadType === 2132) {
      const payload = message.payload ?? {};
      const desc = String(payload.description || '');
      const code = String(payload.errorCode || '');
      if (code === 'BLOCKED_PAYLOAD_TYPE' || desc.includes('rate limited')) {
        this.lastRequestTime = Date.now() + 1200;
      }
      const error = new Error(
        [payload.errorCode, payload.description].filter(Boolean).join(': ') ||
          'cTrader error',
      );
      if (message.clientMsgId && this.pending.has(message.clientMsgId)) {
        this.settle(message.clientMsgId, undefined, error);
      }
      this.emit(message);
      return;
    }

    if (message.clientMsgId && this.pending.has(message.clientMsgId)) {
      this.settle(message.clientMsgId, message.payload ?? {});
      return;
    }

    this.emit(message);
  }

  private settle(
    clientMsgId: string,
    payload?: Record<string, unknown>,
    error?: Error,
  ): void {
    const pending = this.pending.get(clientMsgId);
    if (!pending) return;
    this.pending.delete(clientMsgId);
    window.clearTimeout(pending.timer);
    if (error) pending.reject(error);
    else pending.resolve(payload ?? {});
  }

  private failAll(error: Error): void {
    this.requestQueue = [];
    for (const [id, pending] of this.pending) {
      window.clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  private emit(message: CtEnvelope): void {
    for (const listener of this.listeners) {
      try {
        listener(message);
      } catch (err) {
        console.error('[ctrader] listener failed', err);
      }
    }
  }

  private emitClose(info: CtCloseInfo): void {
    for (const listener of this.closeListeners) {
      try {
        listener(info);
      } catch (err) {
        console.error('[ctrader] close listener failed', err);
      }
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const beat = () => {
      if (this.ws?.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastSeenAt > STALE_CONNECTION_MS) {
        console.warn('[ctrader] Heartbeat timeout detected — resetting stale socket');
        try { this.ws.close(4000, 'heartbeat timeout'); } catch { /* ignore */ }
        return;
      }
      try {
        this.ws.send(JSON.stringify({ payloadType: 51, payload: {} }));
      } catch {
        /* ignore */
      }
    };
    this.heartbeat = window.setInterval(beat, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat != null) {
      window.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }
}
