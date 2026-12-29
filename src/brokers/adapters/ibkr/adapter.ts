/**
 * OmniTrading - Interactive Brokers (IBKR) Adapter (In-Development Preview)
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
import { isForexPair, normalizeSymbol } from '../../../utils/symbol';

export class IBKRAdapter extends BasePreviewBrokerAdapter {
  public readonly id = 'ibkr';
  public readonly name = 'Interactive Brokers (IBKR)';
  public readonly description = 'Connect to IBKR via Client Portal Web Gateway or TWS. Multi-asset global execution.';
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
    maxOrderVolume: 50000,
  };

  public readonly credentialSchema: CredentialSchema = {
    authType: 'api-key',
    fields: [
      {
        name: 'gatewayHost',
        label: 'Gateway Host',
        type: 'text',
        required: true,
        defaultValue: '127.0.0.1',
        placeholder: '127.0.0.1 or localhost',
        helpText: 'Loopback address only (127.0.0.1, localhost, or ::1).',
      },
      {
        name: 'gatewayPort',
        label: 'Gateway Port',
        type: 'text',
        required: true,
        defaultValue: '5000',
        placeholder: '5000 (Client Portal) or 7497 (TWS Paper)',
      },
      {
        name: 'environment',
        label: 'Environment',
        type: 'select',
        required: true,
        defaultValue: 'paper',
        options: [{ label: 'Paper Account (Preview Only)', value: 'paper' }],
      },
    ],
    docsUrl: 'https://www.interactivebrokers.com/campus/ibkr-api-page/web-api/',
    instructions:
      'In development: IBKR gateway routing is not wired yet. Do not enter real account credentials — preview uses simulated paper state only.',
  };

  private dataProvider = new UniversalMarketDataProvider();

  protected defaultEnv(): BrokerEnvironment {
    return 'paper';
  }

  protected validateConnectMetadata(creds: Record<string, unknown>): Record<string, string> {
    return {
      gatewayHost: String(creds.gatewayHost || '127.0.0.1').trim(),
      gatewayPort: String(creds.gatewayPort || '5000').trim(),
    };
  }

  protected buildActiveAccount(_config: Record<string, string>): BrokerAccount {
    return {
      id: 'ibkr-paper-preview',
      handle: 'ibkr-handle-paper-preview',
      brokerId: 'ibkr',
      accountNumber: 'IBKR-PREVIEW-01',
      name: 'IBKR Paper (Simulated Preview)',
      environment: 'paper',
      currency: 'USD',
      balance: 1000000,
      balanceFormatted: 'Sim $1,000,000.00',
      equity: 1000000,
      tradingEnabled: true,
    };
  }

  public createDataProvider(_account: BrokerAccount): any {
    return this.dataProvider;
  }

  public async getSymbolSpec(symbol: string): Promise<SymbolSpec> {
    const clean = normalizeSymbol(symbol);
    const isJpy = clean.endsWith('JPY');
    if (isForexPair(clean)) {
      return {
        symbol: clean,
        minVolume: 20000,
        maxVolume: 10000000,
        stepVolume: 1000,
        lotSize: 1,
        digits: isJpy ? 3 : 5,
        pipPosition: isJpy ? 2 : 4,
        tickSize: isJpy ? 0.001 : 0.00001,
      };
    }
    return {
      symbol: clean,
      minVolume: 1,
      maxVolume: 50000,
      stepVolume: 1,
      lotSize: 1,
      digits: 2,
      pipPosition: 2,
      tickSize: 0.01,
    };
  }
}
