/**
 * OmniTrading - Broker Registry & Multi-Account Manager
 *
 * Manages registered broker adapters, active connections, and multi-account state.
 * Enforces broker neutrality: Paper Trading is the default zero-config entry point,
 * and all external brokers are presented alphabetically with no favoritism.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import type { BrokerAdapter, BrokerAccount, OrderHistoryEntry, Position, OrderRequest, OrderResult, ModifyPositionRequest } from './types';
import { readJsonStorage, writeJsonStorage, isPlainObject } from '../utils/storage';
import * as api from '../api';
import { PaperTradingAdapter } from './adapters/paper/adapter';
import { CTraderAdapter } from './adapters/ctrader/adapter';
import { IBKRAdapter } from './adapters/ibkr/adapter';
import { BinanceAdapter } from './adapters/binance/adapter';
import { AlpacaAdapter } from './adapters/alpaca/adapter';
import { OandaAdapter } from './adapters/oanda/adapter';
import { MetaTrader5Adapter } from './adapters/metatrader/adapter';

const PREFS_KEY = 'omni-broker-preferences';

export interface BrokerPreferences {
  activeBrokerId: string;
  activeAccountId?: string;
}

export class BrokerRegistry {
  private static instance: BrokerRegistry | null = null;
  private adapters = new Map<string, BrokerAdapter>();
  private activeAdapterId: string = 'paper';
  private activeAccount: BrokerAccount | null = null;
  private listeners = new Set<() => void>();
  private positionCallbacks = new Set<(positions: Position[]) => void>();
  private activePosUnsub: (() => void) | null = null;
  private selectionEpoch = 0;

  public static getInstance(): BrokerRegistry {
    if (!BrokerRegistry.instance) {
      BrokerRegistry.instance = new BrokerRegistry();
    }
    return BrokerRegistry.instance;
  }

  private constructor() {
    // 1. Paper trading is registered first as the built-in default
    this.register(new PaperTradingAdapter());

    // 2. Register external broker adapters
    this.register(new CTraderAdapter());
    this.register(new IBKRAdapter());
    this.register(new BinanceAdapter());
    this.register(new AlpacaAdapter());
    this.register(new OandaAdapter());
    this.register(new MetaTrader5Adapter());

    // Restore saved preferences if any
    const prefs = this.loadPreferences();
    if (prefs.activeBrokerId && this.adapters.has(prefs.activeBrokerId)) {
      this.activeAdapterId = prefs.activeBrokerId;
    }
  }

  public register(adapter: BrokerAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  public getAdapters(): BrokerAdapter[] {
    const list = Array.from(this.adapters.values());
    const paper = list.find((a) => a.id === 'paper');
    const others = list.filter((a) => a.id !== 'paper').sort((a, b) => a.name.localeCompare(b.name));
    return paper ? [paper, ...others] : others;
  }

  public getAdapter(id: string): BrokerAdapter | undefined {
    return this.adapters.get(id);
  }

  public getActiveAdapter(): BrokerAdapter {
    return this.adapters.get(this.activeAdapterId) || this.adapters.get('paper')!;
  }

  private rebindPositionListeners(): void {
    try { this.activePosUnsub?.(); } catch { /* ignore */ }
    this.activePosUnsub = null;
    if (this.positionCallbacks.size === 0) return;
    const adapter = this.getActiveAdapter();
    if (adapter && typeof adapter.onPositionChange === 'function') {
      this.activePosUnsub = adapter.onPositionChange((positions) => {
        for (const cb of this.positionCallbacks) {
          try { cb(positions); } catch (err) { console.error('[omni-broker] position listener error:', err); }
        }
      });
    }
  }

  public async setActiveAdapter(id: string): Promise<void> {
    if (!this.adapters.has(id)) {
      throw new Error(`Broker adapter '${id}' is not registered.`);
    }
    this.selectionEpoch++;
    if (this.activeAdapterId !== id) {
      this.activeAccount = null;
    }
    this.activeAdapterId = id;
    this.savePreferences();
    this.rebindPositionListeners();
    this.notify();
  }

  public getActiveAccount(): BrokerAccount | null {
    const adapter = this.getActiveAdapter();
    if (this.activeAccount && this.activeAccount.brokerId === adapter.id) {
      return this.activeAccount;
    }
    this.activeAccount = null;
    return adapter.getActiveAccount();
  }

  public async restoreSavedConnection(): Promise<void> {
    const startEpoch = this.selectionEpoch;
    const prefs = this.loadPreferences();
    const adapter = this.getActiveAdapter();
    if (prefs.activeAccountId && adapter.id !== 'paper') {
      try {
        const accounts = await adapter.getAccounts();
        if (this.selectionEpoch !== startEpoch) return;
        const found = accounts.find((a) => a.id === prefs.activeAccountId || a.handle === prefs.activeAccountId);
        if (found) {
          const selected = await adapter.selectAccount(found.id);
          if (this.selectionEpoch !== startEpoch) return;
          this.activeAccount = selected;
          this.rebindPositionListeners();
          this.notify();
          return;
        }
      } catch {
        /* fallback cleanly to paper trading if saved session is unavailable */
      }
      if (this.selectionEpoch !== startEpoch) return;
      this.activeAdapterId = 'paper';
      this.activeAccount = null;
      this.savePreferences();
      this.rebindPositionListeners();
      this.notify();
    } else if (prefs.activeAccountId && adapter.id === 'paper') {
      try {
        const selected = await adapter.selectAccount(prefs.activeAccountId);
        if (this.selectionEpoch !== startEpoch) return;
        this.activeAccount = selected;
      } catch {
        this.activeAccount = adapter.getActiveAccount();
      }
      this.rebindPositionListeners();
    }
  }

  public setActiveAccount(account: BrokerAccount | null): void {
    this.selectionEpoch++;
    this.activeAccount = account;
    this.savePreferences();
    this.rebindPositionListeners();
    this.notify();
  }

  public loadPreferences(): BrokerPreferences {
    return readJsonStorage<BrokerPreferences>(
      PREFS_KEY,
      { activeBrokerId: 'paper' },
      (val): val is BrokerPreferences => isPlainObject(val) && typeof val.activeBrokerId === 'string',
    );
  }

  public savePreferences(): void {
    const prefs: BrokerPreferences = {
      activeBrokerId: this.activeAdapterId,
      activeAccountId: this.activeAccount?.id,
    };
    writeJsonStorage(PREFS_KEY, prefs);
  }

  public async getPositions(): Promise<Position[]> {
    const adapter = this.getActiveAdapter();
    if (adapter && typeof adapter.getPositions === 'function') {
      return adapter.getPositions();
    }
    return [];
  }

  public async getOrdersHistory(): Promise<OrderHistoryEntry[]> {
    const adapter = this.getActiveAdapter();
    if (adapter && typeof adapter.getOrdersHistory === 'function') {
      return adapter.getOrdersHistory();
    }
    return [];
  }

  public async placeOrder(order: OrderRequest): Promise<OrderResult> {
    const adapter = this.getActiveAdapter();
    if (!adapter || typeof adapter.placeOrder !== 'function') {
      throw new Error(`Active broker '${adapter?.name || 'unknown'}' does not support order execution.`);
    }

    // Enforce server-side Kill Switch, max order volume, and live-account guardrails in browser sessions
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      const account = this.getActiveAccount();
      try {
        await api.validateOrder({
          symbol: order.symbol,
          side: order.side,
          volume: order.volume,
          environment: account?.environment || 'paper',
          accountHandle: account?.handle,
        });
      } catch (err: any) {
        return {
          success: false,
          error: err?.message || 'Order blocked by server trading guardrails.',
        };
      }
    }

    const res = await adapter.placeOrder(order);
    this.notify();
    return res;
  }

  public async modifyPosition(req: ModifyPositionRequest): Promise<void> {
    const adapter = this.getActiveAdapter();
    if (adapter && typeof adapter.modifyPosition === 'function') {
      await adapter.modifyPosition(req);
      this.notify();
    }
  }

  public async closePosition(positionId: string, volume?: number): Promise<void> {
    const adapter = this.getActiveAdapter();
    if (adapter && typeof adapter.closePosition === 'function') {
      await adapter.closePosition(positionId, volume);
      this.notify();
    }
  }

  public async closeAllPositions(): Promise<void> {
    const adapter = this.getActiveAdapter();
    if (adapter && typeof adapter.closeAllPositions === 'function') {
      await adapter.closeAllPositions();
      this.notify();
    } else {
      const positions = await this.getPositions();
      await Promise.allSettled(positions.map((p) => this.closePosition(p.id)));
      this.notify();
    }
  }

  public onPositionChange(cb: (positions: Position[]) => void): () => void {
    const wasEmpty = this.positionCallbacks.size === 0;
    this.positionCallbacks.add(cb);
    if (wasEmpty) {
      this.rebindPositionListeners();
    }
    return () => {
      this.positionCallbacks.delete(cb);
      if (this.positionCallbacks.size === 0 && this.activePosUnsub) {
        try { this.activePosUnsub(); } catch { /* ignore */ }
        this.activePosUnsub = null;
      }
    };
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch (err) {
        console.error('[omni-broker] listener error:', err);
      }
    }
  }
}
