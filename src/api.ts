/**
 * OmniTrading - Local Server API Client
 *
 * Provides typed methods for interacting with the local OmniTrading server.
 * Keeps the CSRF session token strictly module-private (never exposed on window).
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { isSameOriginUrl } from './utils/html';

export interface SessionInfo {
  sessionToken: string;
  killSwitchActive: boolean;
  maxOrderVolume: number;
}

export interface ServerIndicatorEntry {
  name: string;
  url: string;
  language: 'pine' | 'typescript';
  enabled: boolean;
}

export interface UpdateStatusResponse {
  updateAvailable: boolean;
  currentVersion: string;
  currentCommit: string;
  latestCommit: string;
  commitMessage: string;
  commitDate: string;
  isGitRepo: boolean;
}

export interface ServerAccountSummary {
  handle: string;
  accountId?: number;
  environment: 'demo' | 'live';
  broker?: string;
  login?: number;
  balance?: number;
  balanceFormatted?: string;
  currency?: string;
}

let cachedSessionToken: string | null = null;
let sessionPromise: Promise<SessionInfo> | null = null;

async function ensureSessionToken(): Promise<string> {
  if (cachedSessionToken) return cachedSessionToken;
  const session = await getSession();
  return session.sessionToken;
}

async function request<T>(path: string, init?: RequestInit, requireCsrf = false): Promise<T> {
  if (typeof fetch !== 'function') {
    throw new Error('HTTP client unavailable in this environment');
  }

  const headers: Record<string, string> = {
    ...(init?.body ? { 'content-type': 'application/json' } : {}),
    ...((init?.headers as Record<string, string>) || {}),
  };

  if (requireCsrf) {
    headers['x-omni-session'] = await ensureSessionToken();
  } else if (cachedSessionToken && !headers['x-omni-session']) {
    headers['x-omni-session'] = cachedSessionToken;
  }

  const response = await fetch(path, {
    cache: 'no-store',
    ...init,
    headers,
  });

  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function getSession(): Promise<SessionInfo> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = request<SessionInfo>('/api/session')
    .then((data) => {
      cachedSessionToken = data.sessionToken;
      return data;
    })
    .finally(() => {
      sessionPromise = null;
    });
  return sessionPromise;
}

export function getStatus(): Promise<{ appConfigured: boolean; loggedIn: boolean; redirectUri: string; authError?: string | null }> {
  return request('/api/auth/status');
}

export function saveBrokerApp(credentials: { clientId: string; clientSecret: string }): Promise<{ ok: boolean }> {
  return request(
    '/api/auth/app',
    {
      method: 'POST',
      body: JSON.stringify(credentials),
    },
    true,
  );
}

export function getAuthUrl(): Promise<{ url: string; redirectUri: string }> {
  return request('/api/auth/url');
}

export function toggleKillSwitch(active: boolean): Promise<{ ok: boolean; killSwitchActive: boolean }> {
  return request(
    '/api/trade/killswitch',
    {
      method: 'POST',
      body: JSON.stringify({ active }),
    },
    true,
  );
}

export function validateOrder(payload: {
  symbol: string;
  side: string;
  volume: number;
  environment: string;
  accountHandle?: string;
}): Promise<{ ok: boolean; validated: boolean }> {
  return request(
    '/api/trade/validate-order',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    true,
  );
}

export function enableLiveAccountTrading(handle: string): Promise<{ ok: boolean }> {
  return request(
    '/api/trade/account/enable-trading',
    {
      method: 'POST',
      body: JSON.stringify({ handle, riskAcknowledged: true }),
    },
    true,
  );
}

export function getAccounts(): Promise<{ accounts: ServerAccountSummary[] }> {
  return request('/api/accounts');
}

export function getSavedBrokers(): Promise<{ brokers: Record<string, { configured: boolean; environment: string; accountNumber: string }> }> {
  return request('/api/brokers/saved');
}

export function saveBrokerCredentials(brokerId: string, credentials: Record<string, unknown>): Promise<{ ok: boolean; brokerId: string }> {
  return request(
    '/api/brokers/save',
    {
      method: 'POST',
      body: JSON.stringify({ brokerId, credentials }),
    },
    true,
  );
}

export function disconnectBroker(brokerId: string): Promise<{ ok: boolean; brokerId: string }> {
  return request(
    '/api/brokers/disconnect',
    {
      method: 'POST',
      body: JSON.stringify({ brokerId }),
    },
    true,
  );
}

export function getIndicators(): Promise<ServerIndicatorEntry[]> {
  return request('/api/indicators');
}

export async function getIndicatorSource(url: string, signal?: AbortSignal): Promise<string> {
  if (!isSameOriginUrl(url, ['/indicators/', '/custom-indicators/'])) {
    throw new Error(`Blocked indicator fetch from disallowed URL: ${url}`);
  }
  const res = await fetch(url, { cache: 'no-store', signal });
  if (!res.ok) {
    throw new Error(`Failed to load indicator (${res.status})`);
  }
  return res.text();
}

export function saveIndicator(payload: {
  name: string;
  code: string;
  filename?: string;
}): Promise<{ ok: boolean; filename: string; url: string; name: string }> {
  return request(
    '/api/indicators',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    true,
  );
}

export function getUpdateStatus(): Promise<UpdateStatusResponse> {
  return request('/api/system/update-status');
}

export function performUpdate(): Promise<{ success: boolean; message?: string; error?: string }> {
  return request(
    '/api/system/perform-update',
    {
      method: 'POST',
    },
    true,
  );
}

export function logout(): Promise<unknown> {
  return request('/api/auth/logout', { method: 'POST' }, true);
}

export function deleteAllData(): Promise<unknown> {
  return request('/api/auth/delete-all-data', { method: 'POST' }, true);
}
