/**
 * OmniTrading - Universal Broker & Account Management UI
 *
 * Renders broker picker (Universal Paper Trading default, followed by top global brokers),
 * dynamically generates credential forms from adapter schemas, and provides multi-account switching.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { BrokerRegistry } from '../brokers/registry';
import type { BrokerAdapter, BrokerAccount } from '../brokers/types';
import * as api from '../api';
import { escapeHtml, isSafeHttpUrl } from '../utils/html';
import { attachModalLifecycle } from './modal';

function getBrokerCategory(id: string): string {
  switch (id) {
    case 'paper': return 'Multi-Asset';
    case 'ibkr': return 'Multi-Asset';
    case 'ctrader': return 'Forex / CFDs';
    case 'oanda': return 'Forex / CFDs';
    case 'metatrader5': return 'Forex / CFDs';
    case 'binance': return 'Crypto';
    case 'alpaca': return 'US Stocks / Crypto';
    default: return 'Broker';
  }
}

function getStatusBadge(adapter: BrokerAdapter, isConnected: boolean): string {
  if (adapter.id === 'paper') {
    return '<span style="font-size: 10px; background: rgba(34, 211, 165, 0.15); color: var(--vela-accent, #22d3a5); padding: 2px 6px; border-radius: 4px; font-weight: 700; letter-spacing: 0.3px;">BUILT-IN</span>';
  }
  if (isConnected) {
    if (adapter.status === 'in-development') {
      return '<span style="font-size: 10px; background: rgba(234, 179, 8, 0.18); color: #d97706; padding: 2px 6px; border-radius: 4px; font-weight: 700; letter-spacing: 0.3px;">SIMULATED</span>';
    }
    return '<span style="font-size: 10px; background: rgba(34, 197, 94, 0.2); color: #16a34a; padding: 2px 6px; border-radius: 4px; font-weight: 700; letter-spacing: 0.3px;">CONNECTED</span>';
  }
  if (adapter.id === 'ctrader') {
    return '<span style="font-size: 10px; background: rgba(79, 139, 255, 0.16); color: #4f8bff; padding: 2px 6px; border-radius: 4px; font-weight: 600;">BETA</span>';
  }
  if (adapter.status === 'in-development') {
    return '<span style="font-size: 10px; background: rgba(234, 179, 8, 0.15); color: #d97706; padding: 2px 6px; border-radius: 4px; font-weight: 600;">IN DEV</span>';
  }
  return '<span style="font-size: 10px; background: rgba(148, 163, 184, 0.15); color: var(--vela-fg-muted, #8b98a5); padding: 2px 6px; border-radius: 4px; font-weight: 600;">EXPERIMENTAL</span>';
}

export function openBrokerModal(onAccountSelected?: (account: BrokerAccount) => void): void {
  const registry = BrokerRegistry.getInstance();
  const adapters = registry.getAdapters();
  const currentAdapter = registry.getActiveAdapter();
  const currentAccount = registry.getActiveAccount();

  let oauthPollTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  let detailEpoch = 0;
  let serverRedirectUri = `${window.location.origin}/api/auth/callback`;

  const clearOAuthTimer = () => {
    if (oauthPollTimer !== null) {
      clearInterval(oauthPollTimer);
      oauthPollTimer = null;
    }
  };

  const backdrop = document.createElement('div');
  backdrop.className = 'ct-overlay omni-modal';

  const card = document.createElement('div');
  card.className = 'ct-card omni-broker-card';
  card.style.cssText =
    "max-width: 780px; width: 94vw; max-height: 88vh; display: flex; flex-direction: column; padding: 0; overflow: hidden; border-radius: 14px; background: var(--vela-surface-elev, var(--ct-panel)); border: 1px solid var(--vela-border, var(--ct-border)); box-shadow: 0 30px 80px rgba(0,0,0,0.45); font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: var(--vela-fg, var(--ct-text));";

  card.innerHTML = `
      <!-- Modal Header -->
      <div style="padding: 18px 24px; border-bottom: 1px solid var(--vela-border, var(--ct-border)); display: flex; justify-content: space-between; align-items: center; background: var(--vela-surface, var(--ct-panel));">
        <div style="display: flex; align-items: center; gap: 12px;">
          <div style="width: 36px; height: 36px; border-radius: 8px; background: linear-gradient(135deg, #22d3a5, #089981); color: #0b0e11; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 800;">
            ⚡
          </div>
          <div>
            <h2 id="omni-broker-title" style="margin: 0; font-size: 17px; font-weight: 700; color: var(--vela-fg-bright, var(--ct-text)); letter-spacing: -0.2px;">Connect Broker or Platform</h2>
            <p style="margin: 2px 0 0 0; font-size: 12px; color: var(--vela-fg-muted, var(--ct-muted));">Credentials stay strictly on your local computer. Never uploaded or stored in browser storage.</p>
          </div>
        </div>
        <button type="button" class="btn-close" aria-label="Close broker modal" style="background: none; border: none; color: var(--vela-fg-muted, var(--ct-muted)); font-size: 20px; cursor: pointer; padding: 6px; line-height: 1; border-radius: 6px;">✕</button>
      </div>

      <!-- Main Body Container -->
      <div class="omni-broker-body" style="display: flex; flex: 1; min-height: 360px; overflow: hidden;">

        <!-- Left Sidebar: Broker Picker -->
        <div class="omni-broker-sidebar" style="width: 240px; flex-shrink: 0; border-right: 1px solid var(--vela-border, var(--ct-border)); background: var(--vela-surface-sunken, var(--ct-bg)); padding: 12px 10px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto;">
          <div style="font-size: 10px; font-weight: 700; color: var(--vela-fg-muted, var(--ct-muted)); text-transform: uppercase; padding: 4px 10px; letter-spacing: 0.6px;">Supported Brokers &amp; Feeds</div>

          <div class="broker-list-items" style="display: flex; flex-direction: column; gap: 4px;">
            ${adapters
              .map((adapter) => {
                const isActive = adapter.id === currentAdapter.id;
                const isConn = adapter.isConnected();
                const badge = getStatusBadge(adapter, isConn);
                const category = getBrokerCategory(adapter.id);

                return `
                  <button type="button" class="btn-broker-item" data-id="${escapeHtml(adapter.id)}" aria-pressed="${isActive ? 'true' : 'false'}" style="width: 100%; text-align: left; padding: 10px 12px; border-radius: 8px; border: 1px solid ${isActive ? 'var(--vela-accent, #22d3a5)' : 'transparent'}; background: ${isActive ? 'rgba(34, 211, 165, 0.12)' : 'transparent'}; color: var(--vela-fg, var(--ct-text)); cursor: pointer; display: flex; flex-direction: column; gap: 4px; transition: all 0.15s ease;">
                    <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; gap: 6px;">
                      <strong style="font-size: 13px; font-weight: 600;">${escapeHtml(adapter.name.split('(')[0].trim())}</strong>
                      ${badge}
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
                      <span style="font-size: 11px; color: var(--vela-fg-muted, var(--ct-muted));">${escapeHtml(category)}</span>
                      ${isActive ? '<span class="broker-active-dot" style="font-size: 11px; color: var(--vela-accent, #22d3a5); font-weight: 700;">● Active</span>' : ''}
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div style="margin-top: auto; padding: 10px; border-top: 1px solid var(--vela-border, var(--ct-border)); font-size: 11px; color: var(--vela-fg-muted, var(--ct-muted)); line-height: 1.45;">
            <div style="display: flex; align-items: center; gap: 6px; color: var(--vela-accent, #22d3a5); font-weight: 600; margin-bottom: 4px;">
              <span>🛡️ Safety Guardrails</span>
            </div>
            <div class="omni-guardrail-summary">Loading server limits…</div>
          </div>
        </div>

        <!-- Right Content Pane: Details & Form -->
        <div class="omni-adapter-detail" style="flex: 1; padding: 22px 28px; overflow-y: auto; display: flex; flex-direction: column; gap: 18px; background: var(--vela-surface-elev, var(--ct-panel));"></div>
      </div>

      <!-- Modal Footer -->
      <div class="omni-broker-footer" style="padding: 12px 24px; border-top: 1px solid var(--vela-border, var(--ct-border)); background: var(--vela-surface, var(--ct-panel)); display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
        <div style="display: flex; flex-direction: column; gap: 4px;">
          <div class="omni-clear-wrap" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;"></div>
          <div class="omni-clear-status" role="status" style="font-size: 11px; min-height: 0;"></div>
        </div>
        <button type="button" class="btn-cancel" style="background: var(--vela-surface-sunken, var(--ct-bg)); border: 1px solid var(--vela-border, var(--ct-border)); color: var(--vela-fg, var(--ct-text)); padding: 8px 18px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer;">
          Close
        </button>
      </div>
  `;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const closeModal = attachModalLifecycle({
    id: 'omni-broker-modal',
    overlay: backdrop,
    dialog: card,
    titleId: 'omni-broker-title',
    onClose: () => {
      disposed = true;
      detailEpoch++;
      clearOAuthTimer();
    },
  });

  const detailContainer = card.querySelector('.omni-adapter-detail') as HTMLElement;
  const guardrailEl = card.querySelector('.omni-guardrail-summary') as HTMLElement;
  let selectedId = currentAdapter.id;

  const updateSidebarSelection = (id: string) => {
    card.querySelectorAll<HTMLButtonElement>('.btn-broker-item').forEach((btn) => {
      const isSelected = btn.getAttribute('data-id') === id;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      btn.style.borderColor = isSelected ? 'var(--vela-accent, #22d3a5)' : 'transparent';
      btn.style.backgroundColor = isSelected ? 'rgba(34, 211, 165, 0.12)' : 'transparent';
    });
  };

  void Promise.all([api.getSession().catch(() => null), api.getStatus().catch(() => null)]).then(
    ([sess, status]) => {
      if (disposed) return;
      if (sess) {
        guardrailEl.textContent = `Kill Switch: ${sess.killSwitchActive ? 'ON (Blocked)' : 'Ready'} • Max order: ${Number(sess.maxOrderVolume || 20)} lots`;
      } else {
        guardrailEl.textContent = 'Local server status unavailable.';
      }
      if (status?.redirectUri) {
        serverRedirectUri = status.redirectUri;
        const uriEl = detailContainer.querySelector('.omni-redirect-uri');
        if (uriEl) uriEl.textContent = serverRedirectUri;
      }
    },
  );

  const renderDetail = async (adapterId: string) => {
    clearOAuthTimer();
    const myEpoch = ++detailEpoch;
    const adapter = registry.getAdapter(adapterId);
    if (!adapter) return;

    const isConnected = adapter.isConnected();
    const docsHref = isSafeHttpUrl(adapter.credentialSchema.docsUrl) ? adapter.credentialSchema.docsUrl! : null;

    detailContainer.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;">
        <div>
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
            <h3 style="margin: 0; font-size: 18px; font-weight: 700; color: var(--vela-fg-bright, var(--ct-text));">${escapeHtml(adapter.name)}</h3>
            ${getStatusBadge(adapter, isConnected)}
          </div>
          <p style="margin: 4px 0 0 0; font-size: 13px; color: var(--vela-fg-muted, var(--ct-muted)); line-height: 1.4;">${escapeHtml(adapter.description)}</p>
        </div>
        ${
          docsHref
            ? `<a href="${escapeHtml(docsHref)}" target="_blank" rel="noopener noreferrer" style="font-size: 12px; color: var(--vela-accent, #22d3a5); text-decoration: none; border: 1px solid var(--vela-border, var(--ct-border)); background: var(--vela-surface-sunken, var(--ct-bg)); padding: 5px 10px; border-radius: 6px; font-weight: 600; white-space: nowrap; display: inline-flex; align-items: center; gap: 4px;">Docs ↗</a>`
            : ''
        }
      </div>

      ${
        adapter.status === 'in-development'
          ? `<div style="padding: 12px 14px; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 8px; font-size: 12px; color: var(--vela-fg, var(--ct-text)); line-height: 1.5;">
              <strong style="color: #d97706;">In Development (Preview Only):</strong> Live order routing for this broker is not finished yet. Real API keys and passwords are <strong>refused and never stored</strong>. Use built-in Paper Trading for instant multi-asset simulation.
            </div>`
          : ''
      }

      ${
        adapter.credentialSchema.instructions
          ? `<div style="padding: 12px 14px; background: rgba(34, 211, 165, 0.08); border: 1px solid rgba(34, 211, 165, 0.25); border-radius: 8px; font-size: 12px; color: var(--vela-fg-muted, var(--ct-muted)); line-height: 1.5;">
              <strong style="color: var(--vela-accent, #22d3a5);">Setup Guide:</strong> ${escapeHtml(adapter.credentialSchema.instructions)}
              ${
                adapter.credentialSchema.authType === 'oauth'
                  ? `<div style="margin-top:6px;">Redirect URI: <code class="omni-redirect-uri" style="user-select:all; color: var(--vela-fg-bright, var(--ct-text)); font-family: monospace;">${escapeHtml(serverRedirectUri)}</code></div>`
                  : ''
              }
            </div>`
          : ''
      }

      <div class="omni-accounts-section" style="display: flex; flex-direction: column; gap: 10px;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
          <span style="font-size: 11px; font-weight: 700; color: var(--vela-fg, var(--ct-text)); text-transform: uppercase; letter-spacing: 0.5px;">
            ${adapter.id === 'paper' ? 'Available Paper Trading Platforms' : 'Configured Accounts'}
          </span>
          ${
            isConnected && adapter.id !== 'paper'
              ? `<span class="omni-disconnect-wrap"></span>`
              : ''
          }
        </div>
        <div class="omni-disconnect-error" role="status" style="color: #ef4444; font-size: 12px; min-height: 0;"></div>
        <div class="omni-accounts-list" style="display: flex; flex-direction: column; gap: 8px;">
          <div style="color: var(--vela-fg-muted, var(--ct-muted)); font-size: 12px;">Loading accounts…</div>
        </div>
      </div>

      ${
        adapter.credentialSchema.fields.length > 0 && adapter.credentialSchema.authType !== 'none'
          ? `
        <form class="omni-cred-form" autocomplete="off" style="display: flex; flex-direction: column; gap: 14px; border-top: 1px solid var(--vela-border, var(--ct-border)); padding-top: 16px;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span style="font-size: 11px; font-weight: 700; color: var(--vela-fg, var(--ct-text)); text-transform: uppercase; letter-spacing: 0.5px;">
              ${adapter.status === 'in-development' ? 'Preview Settings' : isConnected ? 'Update Credentials' : 'Connect Account'}
            </span>
            <span style="font-size: 11px; color: var(--vela-fg-muted, var(--ct-muted));">Never stored in browser localStorage</span>
          </div>

          <div style="display: grid; grid-template-columns: 1fr; gap: 12px;">
            ${adapter.credentialSchema.fields
              .map((f, idx) => {
                const safeName = escapeHtml(f.name);
                const fieldId = `omni-cred-${escapeHtml(adapter.id)}-${idx}`;
                const safeLabel = escapeHtml(f.label);
                const safeHelp = f.helpText ? escapeHtml(f.helpText) : '';
                if (f.type === 'select' && f.options) {
                  return `
                    <div style="display: flex; flex-direction: column; gap: 4px;">
                      <label for="${fieldId}" style="font-size: 12px; font-weight: 600; color: var(--vela-fg-muted, var(--ct-muted));">${safeLabel}${f.required ? ' <span style="color:#ef4444;">*</span>' : ''}</label>
                      <select id="${fieldId}" name="${safeName}" style="padding: 9px 12px; background: var(--vela-surface-sunken, var(--ct-bg)); border: 1px solid var(--vela-border, var(--ct-border)); border-radius: 6px; color: var(--vela-fg-bright, var(--ct-text)); font-size: 13px; outline: none;">
                        ${f.options
                          .map(
                            (opt) =>
                              `<option value="${escapeHtml(opt.value)}" ${String(opt.value) === String(f.defaultValue ?? '') ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`,
                          )
                          .join('')}
                      </select>
                      ${safeHelp ? `<span style="font-size: 11px; color: var(--vela-fg-muted, var(--ct-muted));">${safeHelp}</span>` : ''}
                    </div>
                  `;
                }

                const inputType = f.type === 'password' ? 'password' : 'text';
                const safeDefault = inputType === 'password' ? '' : escapeHtml(String(f.defaultValue ?? ''));
                return `
                  <div style="display: flex; flex-direction: column; gap: 4px;">
                    <label for="${fieldId}" style="font-size: 12px; font-weight: 600; color: var(--vela-fg-muted, var(--ct-muted));">${safeLabel}${f.required ? ' <span style="color:#ef4444;">*</span>' : ''}</label>
                    <input id="${fieldId}" type="${inputType}" name="${safeName}" value="${safeDefault}" autocomplete="off" placeholder="${escapeHtml(f.placeholder || '')}" style="padding: 9px 12px; background: var(--vela-surface-sunken, var(--ct-bg)); border: 1px solid var(--vela-border, var(--ct-border)); border-radius: 6px; color: var(--vela-fg-bright, var(--ct-text)); font-size: 13px; outline: none;" ${f.required ? 'required' : ''} />
                    ${safeHelp ? `<span style="font-size: 11px; color: var(--vela-fg-muted, var(--ct-muted));">${safeHelp}</span>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>

          <div class="omni-cred-status" role="status" style="font-size: 12px; min-height: 16px;"></div>

          <div class="omni-cred-actions" style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
            <button type="submit" style="padding: 9px 20px; background: var(--vela-accent, #22d3a5); color: #0b0e11; border: none; border-radius: 6px; font-weight: 700; font-size: 13px; cursor: pointer;">
              ${
                adapter.credentialSchema.authType === 'oauth'
                  ? 'Continue with ' + escapeHtml(adapter.name.split('(')[0].trim())
                  : adapter.status === 'in-development'
                  ? 'Start Local Preview'
                  : isConnected
                  ? 'Save Changes'
                  : 'Connect Broker'
              }
            </button>
          </div>
        </form>
      `
          : ''
      }
    `;

    const accListEl = detailContainer.querySelector('.omni-accounts-list') as HTMLElement;
    const renderAccountsList = async () => {
      try {
        const accounts = await adapter.getAccounts();
        if (disposed || detailEpoch !== myEpoch) return;

        if (accounts.length === 0) {
          accListEl.innerHTML = `
            <div style="padding: 18px; background: var(--vela-surface-sunken, var(--ct-bg)); border: 1px dashed var(--vela-border, var(--ct-border)); border-radius: 8px; font-size: 12px; color: var(--vela-fg-muted, var(--ct-muted)); text-align: center; line-height: 1.5;">
              No accounts connected for this broker yet.<br />
              Use the form below to get started.
            </div>
          `;
          return;
        }

        accListEl.innerHTML = accounts
          .map((acc) => {
            const isAccActive = currentAccount?.id === acc.id && currentAdapter.id === adapter.id;
            const envTag =
              acc.environment === 'live'
                ? '<span style="background: rgba(239, 68, 68, 0.2); color: #dc2626; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">LIVE</span>'
                : acc.environment === 'demo'
                ? '<span style="background: rgba(245, 158, 11, 0.2); color: #d97706; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">DEMO</span>'
                : '<span style="background: rgba(34, 211, 165, 0.15); color: var(--vela-accent, #22d3a5); font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px;">PAPER</span>';

            return `
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 16px; background: ${isAccActive ? 'rgba(34, 211, 165, 0.08)' : 'var(--vela-surface-sunken, var(--ct-bg))'}; border: 1px solid ${isAccActive ? 'var(--vela-accent, #22d3a5)' : 'var(--vela-border, var(--ct-border))'}; border-radius: 8px;">
                <div style="display: flex; flex-direction: column; gap: 3px;">
                  <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <strong style="font-size: 13px; color: var(--vela-fg-bright, var(--ct-text));">${escapeHtml(acc.name)}</strong>
                    ${envTag}
                  </div>
                  <div style="display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--vela-fg-muted, var(--ct-muted)); flex-wrap: wrap;">
                    <span>Account: <code style="color: var(--vela-fg, var(--ct-text)); font-family: monospace;">${escapeHtml(String(acc.accountNumber))}</code></span>
                    <span>•</span>
                    <span>Balance: <strong style="color: var(--vela-accent, #22d3a5);">${escapeHtml(acc.balanceFormatted || `${acc.currency} ${acc.balance.toFixed(2)}`)}</strong></span>
                  </div>
                </div>
                <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;" class="omni-acc-actions" data-handle="${escapeHtml(acc.handle)}">
                  ${
                    acc.environment === 'live' && !acc.tradingEnabled
                      ? `<button type="button" class="btn-enable-live" data-handle="${escapeHtml(acc.handle)}" style="padding: 6px 10px; background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.45); color: #dc2626; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">Enable Live</button>`
                      : ''
                  }
                  <button type="button" class="btn-select-acc" data-acc-id="${escapeHtml(acc.id)}" style="padding: 7px 16px; background: ${isAccActive ? '#089981' : 'var(--vela-accent, #22d3a5)'}; color: ${isAccActive ? '#fff' : '#0b0e11'}; border: none; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer;">
                    ${isAccActive ? '✓ Active' : 'Switch to Account'}
                  </button>
                </div>
              </div>
            `;
          })
          .join('');

        accListEl.querySelectorAll<HTMLButtonElement>('.btn-select-acc').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const accId = btn.getAttribute('data-acc-id');
            if (!accId) return;
            btn.disabled = true;
            try {
              await registry.setActiveAdapter(adapterId);
              const selected = await adapter.selectAccount(accId);
              registry.setActiveAccount(selected);
              closeModal();
              onAccountSelected?.(selected);
            } catch (err: any) {
              btn.disabled = false;
              const errDiv = document.createElement('div');
              errDiv.style.cssText = 'color:#ef4444;font-size:12px;padding:6px 0;';
              errDiv.textContent = `Failed to switch account: ${err?.message || String(err)}`;
              accListEl.prepend(errDiv);
            }
          });
        });

        // Explicit inline confirmation before enabling REAL LIVE TRADING
        accListEl.querySelectorAll<HTMLButtonElement>('.btn-enable-live').forEach((btn) => {
          btn.addEventListener('click', () => {
            const handle = btn.getAttribute('data-handle');
            if (!handle) return;
            const actionsWrap = btn.parentElement;
            if (!actionsWrap || actionsWrap.querySelector('.live-confirm-bar')) return;
            btn.style.display = 'none';

            const confirmBar = document.createElement('span');
            confirmBar.className = 'live-confirm-bar';
            confirmBar.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
            confirmBar.innerHTML = `
              <span style="font-size:11px;color:#dc2626;font-weight:600;">Real funds risk!</span>
              <button type="button" class="btn-confirm-enable-live" style="padding:5px 8px;background:#dc2626;color:#fff;border:none;border-radius:4px;font-size:11px;font-weight:700;cursor:pointer;">Confirm Live</button>
              <button type="button" class="btn-abort-enable-live" style="padding:5px 8px;background:none;border:1px solid var(--vela-border, var(--ct-border));color:var(--vela-fg-muted, var(--ct-muted));border-radius:4px;font-size:11px;cursor:pointer;">Cancel</button>
            `;
            actionsWrap.prepend(confirmBar);

            confirmBar.querySelector('.btn-abort-enable-live')?.addEventListener('click', () => {
              confirmBar.remove();
              btn.style.display = '';
            });
            confirmBar.querySelector('.btn-confirm-enable-live')?.addEventListener('click', async (ev) => {
              const confirmBtn = ev.currentTarget as HTMLButtonElement;
              confirmBtn.disabled = true;
              try {
                await api.enableLiveAccountTrading(handle);
                confirmBar.remove();
                btn.style.display = '';
                btn.textContent = 'Live Enabled';
                btn.disabled = true;
              } catch (err: any) {
                confirmBtn.disabled = false;
                const msgEl = document.createElement('span');
                msgEl.style.cssText = 'color:#ef4444;font-size:11px;';
                msgEl.textContent = err?.message || 'Failed';
                confirmBar.appendChild(msgEl);
              }
            });
          });
        });
      } catch (e: any) {
        if (disposed || detailEpoch !== myEpoch) return;
        accListEl.innerHTML = `<div style="color: #ef4444; font-size: 12px;">Error loading accounts: ${escapeHtml(e?.message || String(e))}</div>`;
      }
    };

    await renderAccountsList();
    if (disposed || detailEpoch !== myEpoch) return;

    const disconnectWrap = detailContainer.querySelector('.omni-disconnect-wrap') as HTMLElement | null;
    const disconnectErr = detailContainer.querySelector('.omni-disconnect-error') as HTMLElement | null;
    if (disconnectWrap) {
      const renderDisconnectBtn = () => {
        disconnectWrap.innerHTML = `<button type="button" class="btn-disconnect-adapter" style="background: none; border: none; color: #ef4444; font-size: 12px; cursor: pointer; text-decoration: underline;">Disconnect</button>`;
        disconnectWrap.querySelector('.btn-disconnect-adapter')?.addEventListener('click', () => {
          disconnectWrap.innerHTML = `
            <span style="font-size:11px;color:#ef4444;margin-right:6px;">Disconnect?</span>
            <button type="button" class="btn-confirm-disconnect" style="background:#ef4444;color:#fff;border:none;border-radius:4px;padding:2px 8px;font-size:11px;font-weight:600;cursor:pointer;">Yes</button>
            <button type="button" class="btn-abort-disconnect" style="background:none;border:1px solid var(--vela-border, var(--ct-border));color:var(--vela-fg-muted, var(--ct-muted));border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;">No</button>
          `;
          disconnectWrap.querySelector('.btn-abort-disconnect')?.addEventListener('click', renderDisconnectBtn);
          disconnectWrap.querySelector('.btn-confirm-disconnect')?.addEventListener('click', async () => {
            try {
              await adapter.disconnect();
              await registry.setActiveAdapter('paper');
              closeModal();
              const paperAcc = registry.getActiveAccount();
              if (paperAcc) onAccountSelected?.(paperAcc);
            } catch (err: any) {
              if (disconnectErr) disconnectErr.textContent = `Disconnect failed: ${err?.message || String(err)}`;
              renderDisconnectBtn();
            }
          });
        });
      };
      renderDisconnectBtn();
    }

    const form = detailContainer.querySelector('.omni-cred-form') as HTMLFormElement | null;
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const statusEl = form.querySelector('.omni-cred-status') as HTMLElement;
        const actionsEl = form.querySelector('.omni-cred-actions') as HTMLElement;
        const submitBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement | null;
        if (submitBtn) submitBtn.disabled = true;
        statusEl.textContent = 'Saving and verifying locally…';
        statusEl.style.color = 'var(--vela-accent, #22d3a5)';

        const formData = new FormData(form);
        const credentials: Record<string, string> = {};
        formData.forEach((val, key) => {
          credentials[key] = typeof val === 'string' ? val.trim() : String(val);
        });

        try {
          if (adapter.credentialSchema.authType === 'oauth') {
            await api.saveBrokerApp({
              clientId: credentials.clientId || '',
              clientSecret: credentials.clientSecret || '',
            });
            const urlData = await api.getAuthUrl();
            if (!urlData.url || !isSafeHttpUrl(urlData.url, true)) {
              throw new Error('Refusing to open invalid or non-HTTPS authorization URL.');
            }

            const existingLink = actionsEl.querySelector('.omni-oauth-link');
            existingLink?.remove();
            const link = document.createElement('a');
            link.className = 'omni-oauth-link';
            link.href = urlData.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = 'Open Authorization Page ↗';
            link.style.cssText =
              'padding: 9px 14px; border-radius: 6px; border: 1px solid var(--vela-accent, #22d3a5); color: var(--vela-accent, #22d3a5); text-decoration: none; font-size: 12px; font-weight: 600;';
            actionsEl.appendChild(link);

            const popup = window.open(urlData.url, '_blank', 'noopener,noreferrer');
            statusEl.textContent = popup
              ? 'Waiting for authorization in the opened tab…'
              : 'Popup blocked — click "Open Authorization Page ↗" to finish connecting.';

            clearOAuthTimer();
            let ticks = 0;
            oauthPollTimer = setInterval(async () => {
              if (disposed || detailEpoch !== myEpoch) {
                clearOAuthTimer();
                return;
              }
              ticks++;
              if (ticks > 90) {
                clearOAuthTimer();
                statusEl.textContent = 'Authorization timed out after 3 minutes. Click Continue to retry.';
                statusEl.style.color = '#d97706';
                return;
              }
              try {
                const st = await api.getStatus();
                if (st.authError) {
                  statusEl.textContent = `Authorization error: ${st.authError}`;
                  statusEl.style.color = '#ef4444';
                  clearOAuthTimer();
                } else if (st.loggedIn) {
                  clearOAuthTimer();
                  statusEl.textContent = 'Authorized! Select an account below.';
                  statusEl.style.color = '#16a34a';
                  await renderAccountsList();
                }
              } catch {
                /* keep polling briefly */
              }
            }, 2000);
          } else {
            const env = (credentials.environment || 'demo') as 'paper' | 'demo' | 'live';
            await adapter.connect(credentials, env);
            statusEl.textContent =
              adapter.status === 'in-development'
                ? 'Preview ready. Click "Switch to Account" below to activate.'
                : 'Connected locally. Select an account below to switch.';
            statusEl.style.color = '#16a34a';
            await renderAccountsList();
          }
        } catch (err: any) {
          statusEl.textContent = err?.message || String(err);
          statusEl.style.color = '#ef4444';
        } finally {
          if (submitBtn && !disposed) submitBtn.disabled = false;
        }
      });
    }
  };

  card.querySelectorAll<HTMLButtonElement>('.btn-broker-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id') || 'paper';
      selectedId = id;
      updateSidebarSelection(id);
      void renderDetail(id);
    });
  });

  card.querySelector('.btn-close')?.addEventListener('click', closeModal);
  card.querySelector('.btn-cancel')?.addEventListener('click', closeModal);

  const clearWrap = card.querySelector('.omni-clear-wrap') as HTMLElement;
  const clearStatus = card.querySelector('.omni-clear-status') as HTMLElement;
  const resetClearButton = () => {
    clearWrap.innerHTML = `<button type="button" class="btn-delete-all" style="background: none; border: none; color: #ef4444; font-size: 12px; cursor: pointer; text-decoration: underline; padding: 4px;">Clear saved broker credentials</button>`;
    clearWrap.querySelector('.btn-delete-all')?.addEventListener('click', () => {
      clearWrap.innerHTML = `
        <span style="font-size:12px;color:#ef4444;">Delete local auth.json credentials?</span>
        <button type="button" class="btn-confirm-clear" style="background:#ef4444;color:#fff;border:none;border-radius:4px;padding:4px 10px;font-size:12px;font-weight:600;cursor:pointer;">Delete</button>
        <button type="button" class="btn-abort-clear" style="background:none;border:1px solid var(--vela-border, var(--ct-border));color:var(--vela-fg-muted, var(--ct-muted));border-radius:4px;padding:4px 10px;font-size:12px;cursor:pointer;">Cancel</button>
      `;
      clearWrap.querySelector('.btn-abort-clear')?.addEventListener('click', resetClearButton);
      clearWrap.querySelector('.btn-confirm-clear')?.addEventListener('click', async () => {
        try {
          await api.deleteAllData();
          try {
            localStorage.removeItem('omni-broker-preferences');
            for (const legacyKey of ['omni-broker-ibkr', 'omni-broker-binance', 'omni-broker-alpaca', 'omni-broker-oanda', 'omni-broker-mt5']) {
              localStorage.removeItem(legacyKey);
            }
          } catch {
            /* ignore storage errors */
          }
          await registry.setActiveAdapter('paper');
          clearStatus.textContent = 'All saved broker credentials deleted.';
          clearStatus.style.color = '#16a34a';
          resetClearButton();
          void renderDetail(selectedId);
        } catch (err: any) {
          clearStatus.textContent = `Error: ${err?.message || String(err)}`;
          clearStatus.style.color = '#ef4444';
          resetClearButton();
        }
      });
    });
  };
  resetClearButton();

  void renderDetail(selectedId);
}
