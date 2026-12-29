/**
 * OmniTrading - Alpaca Markets Broker Adapter (In-Development Preview)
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

export class AlpacaAdapter extends BasePreviewBrokerAdapter {
  public readonly id = 'alpaca';
  public readonly name = 'Alpaca Markets (US Stocks & Crypto)';
  public readonly description = 'Zero-commission US stocks, ETFs, and crypto via Alpaca Paper & Live API.';
  public readonly status = 'in-development' as const;
  public readonly supportedEnvironments: BrokerEnvironment[] = ['paper', 'live'];

  public readonly capabilities: BrokerCapabilities = {
    supportsMarketOrders: true,
    supportsLimitOrders: true,
    supportsStopOrders: true,
    supportsStopLoss: true,
    supportsTakeProfit: true,
    supportsPartialClose: true,
    supportsHistoricalBars: true,
    supportsLiveTicks: true,
    maxOrderVolume: 10000,
  };

  public readonly credentialSchema: CredentialSchema = {
    authType: 'api-key',
    fields: [
      {
        name: 'environment',
        label: 'Environment',
        type: 'select',
        required: true,
        defaultValue: 'paper',
        options: [{ label: 'Alpaca Paper Trading (Preview Only)', value: 'paper' }],
        helpText: 'Live API integration is in development; real API keys are not stored yet.',
      },
    ],
    docsUrl: 'https://docs.alpaca.markets/',
    instructions:
      'In development: live Alpaca API routing is not wired yet. Do not enter real API keys — use built-in Paper Trading for instant US equities & crypto practice.',
  };

  private dataProvider = new UniversalMarketDataProvider();

  protected defaultEnv(): BrokerEnvironment {
    return 'paper';
  }

  protected validateConnectMetadata(_creds: Record<string, unknown>): Record<string, string> {
    return {};
  }

  protected buildActiveAccount(_config: Record<string, string>): BrokerAccount {
    return {
      id: 'alpaca-paper',
      handle: 'alpaca-handle-paper',
      brokerId: 'alpaca',
      accountNumber: 'ALPACA-PAPER-01',
      name: 'Alpaca Paper (Simulated Preview)',
      environment: 'paper',
      currency: 'USD',
      balance: 100000,
      balanceFormatted: 'Sim $100,000.00',
      equity: 100000,
      tradingEnabled: true,
    };
  }

  public createDataProvider(_account: BrokerAccount): any {
    return this.dataProvider;
  }

  public async getSymbolSpec(symbol: string): Promise<SymbolSpec> {
    return {
      symbol: symbol.toUpperCase(),
      minVolume: 1,
      maxVolume: 10000,
      stepVolume: 1,
      lotSize: 1,
      digits: 2,
      pipPosition: 2,
      tickSize: 0.01,
    };
  }
}
