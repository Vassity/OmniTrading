/**
 * OmniTrading - OANDA Broker Adapter (In-Development Preview)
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

export class OandaAdapter extends BasePreviewBrokerAdapter {
  public readonly id = 'oanda';
  public readonly name = 'OANDA (Forex & CFDs)';
  public readonly description = 'Industry-benchmark Forex and CFD execution via OANDA v20 REST API.';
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
        name: 'environment',
        label: 'Environment',
        type: 'select',
        required: true,
        defaultValue: 'demo',
        options: [{ label: 'OANDA Practice (Preview Only)', value: 'demo' }],
        helpText: 'Live v20 REST routing is in development; personal access tokens are not stored yet.',
      },
    ],
    docsUrl: 'https://developer.oanda.com/rest-live-v20/introduction/',
    instructions:
      'In development: OANDA v20 execution is not wired yet. Do not enter real tokens — use built-in Paper Trading for risk-free Forex & Gold practice.',
  };

  private dataProvider = new UniversalMarketDataProvider();

  protected defaultEnv(): BrokerEnvironment {
    return 'demo';
  }

  protected validateConnectMetadata(_creds: Record<string, unknown>): Record<string, string> {
    return {};
  }

  protected buildActiveAccount(_config: Record<string, string>): BrokerAccount {
    return {
      id: 'oanda-practice-preview',
      handle: 'oanda-handle-practice-preview',
      brokerId: 'oanda',
      accountNumber: 'OANDA-PREVIEW-01',
      name: 'OANDA Practice (Simulated Preview)',
      environment: 'demo',
      currency: 'USD',
      balance: 50000,
      balanceFormatted: 'Sim $50,000.00',
      equity: 50000,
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
    // OANDA v20 natively trades in units (lotSize = 1)
    return {
      symbol: clean,
      minVolume: isGold ? 1 : 1,
      maxVolume: isGold ? 10000 : 10000000,
      stepVolume: 1,
      lotSize: 1,
      digits: isGold ? 2 : isJpy ? 3 : 5,
      pipPosition: isGold ? 1 : isJpy ? 2 : 4,
      tickSize: isGold ? 0.01 : isJpy ? 0.001 : 0.00001,
    };
  }
}
