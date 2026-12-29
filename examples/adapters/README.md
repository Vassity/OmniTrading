# Template Broker Adapters (Examples - Not Functional)

> **NOTICE**: The adapters in this directory (`alpaca/` and `binance/`) are **standalone reference examples** intended for developer education only. They are **not functional for live or paper trading** and are not registered in the runtime [`src/brokers/registry.ts`](../../src/brokers/registry.ts).

See the built-in preview adapters under `src/brokers/adapters/` (which extend `BasePreviewBrokerAdapter` and validate against real-secret persistence) for how runtime adapters are structured.

These templates demonstrate how community developers can implement the [`BrokerAdapter`](../../src/brokers/types.ts) interface to connect OmniTrading to external exchanges or brokers.

## Wanted Adapters — Contributions Welcome

OmniTrading is looking for community-maintained adapters for:
- **Binance** (Spot, Futures)
- **Alpaca Markets** (US Stocks, Crypto)
- **Interactive Brokers** (TWS / Client Portal Web API)
- **OANDA** (v20 REST / Streaming API)
- **MetaTrader 4 / 5** (Bridge / Gateway)

If you would like to contribute an adapter:
1. Review the [`customBrokerAdapter.ts`](../../src/brokers/template/customBrokerAdapter.ts) starter template and [`types.ts`](../../src/brokers/types.ts).
2. Ensure credentials are handled strictly through `CredentialSchema` and stored locally in `~/.config/omni-trading/auth.json`.
3. Submit a Pull Request following [CONTRIBUTING.md](../../CONTRIBUTING.md).
