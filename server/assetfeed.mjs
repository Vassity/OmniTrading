/**
 * OmniTrading - AssetFeed daily mentions
 *
 * Optional data for the "AssetFeed mentions" indicator. The indicator is only offered
 * when ASSETFEED_API_KEY is set. The key stays in this process and is never sent to the browser.
 * API reference: https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=OmniTrading
 */

const API_URL = 'https://api.assetfeed.com/api/v2/get_chart_data';
const DAY_OPTIONS = ['3', '7', '14', '30', '90', '180', '365'];
const DEFAULT_DAYS = '7';
const CACHE_MS = 6 * 60 * 60 * 1000; // counts are daily, no need to ask more often

// The API takes a coin by its symbol.
const CRYPTO = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE']);
const COMMODITIES = {
  XAUUSD: 'gold',
  XAGUSD: 'silver',
  USOIL: 'wti',
  BRENT: 'brent',
  NATGAS: 'natural-gas',
};
const CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD']);
const ETFS = new Set(['SPY', 'QQQ']);

export function assetForSymbol(symbol) {
  const ticker = String(symbol || '')
    .toUpperCase()
    .split(':')
    .pop()
    .replace(/[^A-Z0-9]/g, '');

  if (COMMODITIES[ticker]) return { class: 'commodity', identifier: COMMODITIES[ticker] };

  const coin = ticker.match(/^([A-Z]+?)(USDT|USDC|USD)$/)?.[1];
  if (coin && CRYPTO.has(coin)) return { class: 'crypto', identifier: coin };

  const base = ticker.slice(0, 3);
  const quote = ticker.slice(3);
  if (CURRENCIES.has(base) && CURRENCIES.has(quote)) {
    return { class: 'forex', identifier: `${base}-${quote}` };
  }

  if (/^[A-Z]{1,5}$/.test(ticker)) {
    return { class: ETFS.has(ticker) ? 'etf' : 'stock', identifier: ticker };
  }
  return null;
}

// Without a key the indicator is not offered in the picker at all.
export function isConfigured(env = process.env) {
  return Boolean(env.ASSETFEED_API_KEY);
}

export function createMentionsService({ env = process.env, fetchImpl, now = Date.now } = {}) {
  const cache = new Map();

  return async function mentions(symbol, days) {
    const key = env.ASSETFEED_API_KEY;
    if (!key) {
      return fail(503, 'Set the ASSETFEED_API_KEY environment variable and restart OmniTrading.');
    }
    const asset = assetForSymbol(symbol);
    if (!asset) return fail(404, `AssetFeed mentions are not available for ${symbol || 'this symbol'}.`);

    const requested = DAY_OPTIONS.includes(String(days)) ? String(days) : DEFAULT_DAYS;
    const query = new URLSearchParams({ ...asset, kind: 'mentions', days: requested }).toString();

    const cached = cache.get(query);
    if (cached && now() - cached.at < CACHE_MS) return cached.result;

    let response;
    let payload;
    try {
      response = await (fetchImpl || fetch)(`${API_URL}?${query}`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      payload = await response.json();
    } catch {
      // A refusal with a body that is not JSON is still a refusal.
      if (!response || response.ok) return fail(502, 'Could not reach AssetFeed.');
    }

    if (!response.ok || !payload?.success || !Array.isArray(payload.data?.series)) {
      const status = response.ok ? 502 : response.status;
      return fail(status, reason(status, payload?.error?.code, requested));
    }

    const result = { status: 200, body: { series: payload.data.series } };
    cache.set(query, { at: now(), result });
    return result;
  };
}

function reason(status, code, days) {
  if (status === 401) return 'AssetFeed did not accept the key. Check ASSETFEED_API_KEY.';
  if (status === 403 && code === 'tier_restricted') {
    return `AssetFeed: this key does not include ${days} days. Set "Days to request" to 7 or fewer.`;
  }
  if (status === 403) return 'AssetFeed refused this key.';
  if (status === 422) return 'AssetFeed has no mention counts for this symbol.';
  if (status === 429) return 'AssetFeed: this key has no requests left for now. Try again later.';
  return `AssetFeed answered ${status}.`;
}

function fail(status, error) {
  return { status, body: { error } };
}
