/**
 * OmniTrading - Binance Spot & Futures Broker Adapter (In-Development Preview)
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
import { BinanceProvider } from '@luxalgo/vela/providers/binance';

export class BinanceAdapter extends BasePreviewBrokerAdapter {
  public readonly id = 'binance';
  public readonly name = 'Binance (Spot & Futures)';
  public readonly description = 'Connect directly to Binance Spot and USDT-M Futures via official API keys.';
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
    maxOrderVolume: 500,
  };

  public readonly credentialSchema: CredentialSchema = {
    authType: 'api-key',
    fields: [
      {
        name: 'environment',
        label: 'Environment',
        type: 'select',
        required: true,
        defaultValue: 'demo',
        options: [{ label: 'Spot Testnet (Preview Only)', value: 'demo' }],
        helpText: 'Live API integration is in development; real API keys are not stored yet.',
      },
      {
        name: 'marketType',
        label: 'Market Type',
        type: 'select',
        required: false,
        defaultValue: 'spot',
        options: [
          { label: 'Spot Trading', value: 'spot' },
          { label: 'USDT-M Perpetual Futures', value: 'futures' },
        ],
      },
    ],
    docsUrl: 'https://binance-docs.github.io/apidocs/spot/en/',
    instructions:
      'In development: live Binance API execution is not wired yet. Do not enter real API keys — public chart feeds work immediately via built-in Paper Trading.',
  };

  private dataProvider: BinanceProvider | null = null;

  protected defaultEnv(): BrokerEnvironment {
    return 'demo';
  }

  protected validateConnectMetadata(creds: Record<string, unknown>): Record<string, string> {
    const marketType = creds.marketType === 'futures' ? 'futures' : 'spot';
    return { marketType };
  }

  protected buildActiveAccount(config: Record<string, string>): BrokerAccount {
    const isFutures = config.marketType === 'futures';
    return {
      id: `binance-${isFutures ? 'futures' : 'spot'}-testnet`,
      handle: `binance-handle-${isFutures ? 'futures' : 'spot'}`,
      brokerId: 'binance',
      accountNumber: 'BINANCE-TESTNET-01',
      name: `Binance Testnet (${isFutures ? 'Futures' : 'Spot'} Preview)`,
      environment: 'demo',
      currency: 'USDT',
      balance: 10000,
      balanceFormatted: 'Sim 10,000.00 USDT',
      equity: 10000,
      tradingEnabled: true,
    };
  }

  public createDataProvider(_account: BrokerAccount): any {
    if (!this.dataProvider) {
      this.dataProvider = new BinanceProvider();
    }
    return this.dataProvider;
  }

  public async getSymbolSpec(symbol: string): Promise<SymbolSpec> {
    const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const isLowPrice = clean.startsWith('XRP') || clean.startsWith('DOGE') || clean.startsWith('ADA');
    return {
      symbol: clean,
      minVolume: isLowPrice ? 1 : 0.001,
      maxVolume: isLowPrice ? 100000 : 1000,
      stepVolume: isLowPrice ? 1 : 0.001,
      lotSize: 1,
      digits: isLowPrice ? 4 : 2,
      pipPosition: isLowPrice ? 4 : 2,
      tickSize: isLowPrice ? 0.0001 : 0.01,
    };
  }
}
