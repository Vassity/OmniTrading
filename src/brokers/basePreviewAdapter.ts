/**
 * OmniTrading - Shared Base Class for In-Development Preview Broker Adapters
 *
 * Eliminates boilerplate duplication across adapters not yet wired to live
 * brokerage endpoints and guarantees strict preview-only safety:
 * - Never persists API keys, secrets, tokens, or passwords while in development.
 * - Clears simulated positions/history on disconnect.
 * - Enforces activeAccount.tradingEnabled before accepting orders.
 * - Validates gateway hosts/ports and uses collision-free UUID order IDs.
 * - Caps ordersHistory at 500 entries and pro-rates partial-close PnL.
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
} from './types';
import { isPlainObject } from '../utils/storage';
import { roundVolumeToStep } from '../utils/symbol';

const MAX_HISTORY_ENTRIES = 500;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const SENSITIVE_FIELD_NAMES = new Set([
  'secretKey',
  'apiSecret',
  'clientSecret',
  'password',
  'passphrase',
  'personalAccessToken',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'apiKeyId',
]);

function makeOrderId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function validateGatewayConfig(creds: Record<string, unknown>): void {
  if (creds.gatewayHost !== undefined && String(creds.gatewayHost).trim() !== '') {
    const host = String(creds.gatewayHost).trim().toLowerCase();
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new Error(
        `Gateway host "${host}" rejected: only loopback addresses (127.0.0.1, localhost, ::1) are allowed.`,
      );
    }
  }
  if (creds.gatewayPort !== undefined && String(creds.gatewayPort).trim() !== '') {
    const port = Number(creds.gatewayPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid gateway port "${creds.gatewayPort}": must be an integer between 1 and 65535.`);
    }
  }
}

export abstract class BasePreviewBrokerAdapter implements BrokerAdapter {
  public abstract readonly id: string;
  public abstract readonly name: string;
  public abstract readonly description: string;
  public readonly status = 'in-development' as const;
  public abstract readonly supportedEnvironments: BrokerEnvironment[];
  public abstract readonly capabilities: BrokerCapabilities;
  public abstract readonly credentialSchema: CredentialSchema;

  protected connected = false;
  protected config: Record<string, string> = {};
  protected positions: Position[] = [];
  protected ordersHistory: OrderHistoryEntry[] = [];
  protected activeAccount: BrokerAccount | null = null;
  private epoch = 0;

  protected abstract defaultEnv(): BrokerEnvironment;
  protected abstract buildActiveAccount(config: Record<string, string>): BrokerAccount;
  protected abstract validateConnectMetadata(creds: Record<string, unknown>): Record<string, string>;
  public abstract createDataProvider(account: BrokerAccount): any;
  public abstract getSymbolSpec(symbol: string): Promise<SymbolSpec>;

  protected dispatchPositions(): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('omni:position-change', { detail: { positions: [...this.positions] } }));
    }
  }

  protected recordHistory(entry: OrderHistoryEntry): void {
    this.ordersHistory.unshift(entry);
    if (this.ordersHistory.length > MAX_HISTORY_ENTRIES) {
      this.ordersHistory.length = MAX_HISTORY_ENTRIES;
    }
  }

  public async connect(credentials: Record<string, unknown>, env: BrokerEnvironment): Promise<void> {
    if (!isPlainObject(credentials)) {
      throw new Error('Invalid credentials payload.');
    }
    validateGatewayConfig(credentials);

    // Reject accidental submission of real live keys/passwords on in-development adapters
    for (const [key, val] of Object.entries(credentials)) {
      if (SENSITIVE_FIELD_NAMES.has(key) && String(val ?? '').trim() !== '') {
        throw new Error(
          `${this.name} is IN DEVELOPMENT and not wired to live servers yet. Do not enter real API keys or passwords — leave secret fields blank to avoid storing sensitive credentials, or use built-in Paper Trading.`,
        );
      }
    }

    const safeMeta = this.validateConnectMetadata(credentials);
    const selectedEnv = env || (String(credentials.environment || '') as BrokerEnvironment) || this.defaultEnv();
    if (selectedEnv === 'live') {
      throw new Error(
        `${this.name} live connectivity is IN DEVELOPMENT. Select a demo/paper preview or use built-in Paper Trading.`,
      );
    }

    this.epoch++;
    this.config = { ...safeMeta, environment: selectedEnv, previewOnly: 'true' };
    this.connected = true;
    this.activeAccount = this.buildActiveAccount(this.config);
  }

  public async disconnect(): Promise<void> {
    this.epoch++;
    this.connected = false;
    this.config = {};
    this.activeAccount = null;
    this.positions = [];
    this.ordersHistory = [];
    this.dispatchPositions();
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public async getAccounts(): Promise<BrokerAccount[]> {
    if (!this.connected || !this.activeAccount) return [];
    return [this.activeAccount];
  }

  public async selectAccount(_accountId: string): Promise<BrokerAccount> {
    if (!this.activeAccount) throw new Error(`${this.name} is not connected`);
    return this.activeAccount;
  }

  public getActiveAccount(): BrokerAccount | null {
    return this.activeAccount;
  }

  public async placeOrder(order: OrderRequest): Promise<OrderResult> {
    if (!this.connected || !this.activeAccount) {
      throw new Error(`${this.name} is not connected.`);
    }
    if (!this.activeAccount.tradingEnabled) {
      throw new Error(`Trading is disabled for account ${this.activeAccount.name}.`);
    }
    if (!Number.isFinite(order.volume) || order.volume <= 0) {
      throw new Error('Order volume must be a finite number greater than 0.');
    }
    if (typeof order.price !== 'number' || !Number.isFinite(order.price) || order.price <= 0) {
      throw new Error('A live execution price is required for preview order simulation.');
    }

    const spec = await this.getSymbolSpec(order.symbol);
    const vol = roundVolumeToStep(order.volume, spec.stepVolume, spec.minVolume, spec.maxVolume);
    if (vol <= 0 || vol < spec.minVolume) {
      throw new Error(`Order volume must be at least ${spec.minVolume} for ${spec.symbol}.`);
    }

    const orderId = makeOrderId(`${this.id}-ord`);
    const symbol = order.symbol.toUpperCase();
    const fillPrice = order.price;
    const now = Date.now();

    this.positions.push({
      id: orderId,
      symbol,
      side: order.side,
      volume: vol,
      entryPrice: fillPrice,
      currentPrice: fillPrice,
      unrealizedPnL: 0,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
      openTime: now,
    });

    this.recordHistory({
      orderId,
      symbol,
      side: order.side,
      type: order.type,
      volume: vol,
      fillPrice,
      time: now,
      status: 'FILLED',
      action: 'ENTRY',
    });

    this.dispatchPositions();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('omni:order-placed', { detail: { orderId, symbol, side: order.side } }));
    }

    return {
      success: true,
      orderId,
      executionPrice: fillPrice,
      filledVolume: vol,
      message: `${this.name} preview order simulated: ${order.side.toUpperCase()} ${vol} ${symbol}`,
    };
  }

  public async modifyPosition(req: ModifyPositionRequest): Promise<void> {
    const pos = this.positions.find((p) => p.id === req.positionId);
    if (!pos) throw new Error(`Position ${req.positionId} not found`);
    if (req.stopLoss !== undefined) pos.stopLoss = req.stopLoss;
    if (req.takeProfit !== undefined) pos.takeProfit = req.takeProfit;
    this.dispatchPositions();
  }

  public async closePosition(positionId: string, volume?: number): Promise<void> {
    const idx = this.positions.findIndex((p) => p.id === positionId);
    if (idx < 0) throw new Error(`Position ${positionId} not found`);
    const pos = this.positions[idx];
    const spec = await this.getSymbolSpec(pos.symbol);

    const requested = volume === undefined ? pos.volume : volume;
    if (!Number.isFinite(requested) || requested <= 0) {
      throw new Error('Close volume must be greater than 0.');
    }
    const isPartial = requested < pos.volume - 1e-12;
    if (isPartial && requested < spec.stepVolume - 1e-12) {
      throw new Error(`Partial close volume (${requested}) is below minimum step (${spec.stepVolume}) for ${spec.symbol}.`);
    }
    const closeVol = isPartial ? roundVolumeToStep(requested, spec.stepVolume, spec.stepVolume, pos.volume) : pos.volume;
    const ratio = pos.volume > 0 ? closeVol / pos.volume : 1;
    const realizedPnL = Number((pos.unrealizedPnL * ratio).toFixed(2));

    this.recordHistory({
      orderId: makeOrderId(`${this.id}-close`),
      symbol: pos.symbol,
      side: pos.side === 'buy' ? 'sell' : 'buy',
      type: 'market',
      volume: closeVol,
      fillPrice: pos.currentPrice,
      time: Date.now(),
      status: 'CLOSED',
      action: isPartial ? 'PARTIAL EXIT' : 'EXIT',
      realizedPnL,
    });

    if (isPartial) {
      pos.volume = roundVolumeToStep(pos.volume - closeVol, spec.stepVolume, 0, spec.maxVolume);
      pos.unrealizedPnL = Number((pos.unrealizedPnL - realizedPnL).toFixed(2));
      if (pos.volume <= 0) this.positions.splice(idx, 1);
    } else {
      this.positions.splice(idx, 1);
    }

    this.dispatchPositions();
  }

  public async closeAllPositions(): Promise<number> {
    const list = [...this.positions];
    const results = await Promise.allSettled(list.map((p) => this.closePosition(p.id)));
    return results.filter((r) => r.status === 'fulfilled').length;
  }

  public async getOrdersHistory(): Promise<OrderHistoryEntry[]> {
    return [...this.ordersHistory];
  }

  public async getPositions(): Promise<Position[]> {
    return [...this.positions];
  }

  protected getEpoch(): number {
    return this.epoch;
  }
}
