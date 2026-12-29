/**
 * OmniTrading - MetaTrader 5 (MT5) Broker Adapter (In-Development Preview)
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import type {
  BrokerAccount,
  BrokerCapabilities,
  CredentialSchema,
  SymbolSpec,
  BrokerEnvironment,
} from '../../types';
import { BasePreviewBrokerAdapter } from '../../basePreviewAdapter';
import { UniversalMarketDataProvider } from '../paper/universalProvider';
import { normalizeSymbol } from '../../../utils/symbol';

export class MetaTrader5Adapter extends BasePreviewBrokerAdapter {
  public readonly id = 'metatrader5';
  public readonly name = 'MetaTrader 5 (Forex & Prop Firms)';
  public readonly description = 'Connect to MT5 brokers or Prop Firms (FTMO, IC Markets, Pepperstone) via local Bridge.';
  public readonly status = 'in-development' as const;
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
    maxOrderVolume: 100,
  };

  public readonly credentialSchema: CredentialSchema = {
    authType: 'api-key',
    fields: [
      {
        name: 'gatewayPort',
        label: 'Gateway Port',
        type: 'text',
        required: false,
        defaultValue: '8000',
        placeholder: '8000',
        helpText: 'Local port of scripts/mt5-bridge.py (1-65535).',
      },
      {
        name: 'environment',
        label: 'Environment',
        type: 'select',
        required: true,
        defaultValue: 'demo',
        options: [{ label: 'MT5 Demo (Preview Only)', value: 'demo' }],
      },
    ],
    docsUrl: 'https://www.mql5.com/en/docs/integration/python_metatrader5',
    instructions:
      'In development: MT5 adapter does not store master/investor passwords or route live orders automatically yet. See docs/MT5_GATEWAY.md for the hardened local bridge script.',
  };

  private dataProvider = new UniversalMarketDataProvider();

  protected defaultEnv(): BrokerEnvironment {
    return 'demo';
  }

  protected validateConnectMetadata(creds: Record<string, unknown>): Record<string, string> {
    return {
      gatewayPort: String(creds.gatewayPort || '8000').trim(),
    };
  }

  protected buildActiveAccount(_config: Record<string, string>): BrokerAccount {
    return {
      id: 'mt5-demo-preview',
      handle: 'mt5-handle-demo-preview',
      brokerId: 'metatrader5',
      accountNumber: 'MT5-PREVIEW-01',
      name: 'MetaTrader 5 (Demo Preview)',
      environment: 'demo',
      currency: 'USD',
      balance: 10000,
      balanceFormatted: 'Sim $10,000.00',
      equity: 10000,
      tradingEnabled: true,
    };
  }

  public createDataProvider(_account: BrokerAccount): any {
    return this.dataProvider;
  }

  public async getSymbolSpec(symbol: string): Promise<SymbolSpec> {
    const clean = normalizeSymbol(symbol);
    const isJpy = clean.endsWith('JPY');
    const isGold = clean === 'XAUUSD';
    return {
      symbol: clean,
      minVolume: 0.01,
      maxVolume: 100.0,
      stepVolume: 0.01,
      lotSize: isGold ? 100 : 100000,
      digits: isGold ? 2 : isJpy ? 3 : 5,
      pipPosition: isGold ? 2 : isJpy ? 2 : 4,
      tickSize: isGold ? 0.01 : isJpy ? 0.001 : 0.00001,
    };
  }
}
