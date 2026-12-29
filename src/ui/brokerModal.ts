/**
 * OmniTrading - Universal Broker & Account Management UI
 *
 * Precision monochrome-first two-pane broker picker and account switcher
 * anchored to Vela's native design tokens. Credentials stay strictly local.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { BrokerRegistry } from '../brokers/registry';
import type { BrokerAdapter, BrokerAccount } from '../brokers/types';
import * as api from '../api';
import { escapeHtml, isSafeHttpUrl } from '../utils/html';
import { attachModalLifecycle } from './modal';
import { omniIcon } from './icons';

function getShortBrokerName(adapter: BrokerAdapter): string {
  switch (adapter.id) {
    case 'paper': return 'Paper Trading';
    case 'ctrader': return 'cTrader';
    case 'alpaca': return 'Alpaca';
    case 'binance': return 'Binance';
    case 'ibkr': return 'Interactive Brokers';
    case 'metatrader5': return 'MetaTrader 5';
    case 'oanda': return 'OANDA';
    default: return adapter.name.split('(')[0].trim();
  }
}

function getShortDescription(adapter: BrokerAdapter): string {
  switch (adapter.id) {
    case 'paper': return 'Simulated accounts across Forex, metals, crypto, and equities. No keys needed.';
    case 'ctrader': return 'Spotware Open API for cTrader brokers.';
    case 'alpaca': return 'US equities, ETFs, and crypto.';
    case 'binance': return 'Spot and USDT-M futures.';
    case 'ibkr': return 'Global multi-asset via Client Portal or TWS.';
    case 'metatrader5': return 'MT5 terminals and prop firms via local bridge.';
    case 'oanda': return 'Forex and CFDs via v20 REST API.';
    default: return adapter.description;
  }
}

function getBrokerCategory(id: string): string {
  switch (id) {
    case 'paper': return 'Multi-Asset';
    case 'ibkr': return 'Multi-Asset';
    case 'ctrader': return 'Forex · CFDs';
    case 'oanda': return 'Forex · CFDs';
    case 'metatrader5': return 'Forex · CFDs';
    case 'binance': return 'Crypto';
    case 'alpaca': return 'Equities · Crypto';
    default: return 'Broker';
  }
}

function getDetailStatusBadge(adapter: BrokerAdapter, isConnected: boolean): string {
  if (adapter.id === 'paper') {
    return '<span class="omni-tag"><span class="omni-dot omni-dot-pos"></span>Built-in</span>';
  }
  if (isConnected) {
    return adapter.status === 'in-development'
      ? '<span class="omni-tag"><span class="omni-dot omni-dot-warn"></span>Preview</span>'
      : '<span class="omni-tag"><span class="omni-dot omni-dot-pos"></span>Connected</span>';
  }
  if (adapter.id === 'ctrader') {
    return '<span class="omni-tag"><span class="omni-dot omni-dot-info"></span>Beta</span>';
  }
  if (adapter.status === 'in-development') {
    return '<span class="omni-tag">Coming soon</span>';
  }
  return '<span class="omni-tag">Experimental</span>';
}

function formatAccountBalance(amount: number, currency: string): string {
  const abs = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = amount < 0 ? '-' : '';
  if (currency === 'USDT') return `${sign}${abs} USDT`;
  const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${sign}${sym}${abs}`;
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
  backdrop.className = 'omni-overlay omni-modal';

  const card = document.createElement('div');
  card.className = 'omni-dialog omni-broker-card';
  card.style.cssText = 'background: var(--vela-surface-elev, var(--omni-bg-elev));';

  const availableAdapters = adapters.filter((a) => a.status !== 'in-development');
  const upcomingAdapters = adapters.filter((a) => a.status === 'in-development');

  const renderSidebarItem = (adapter: BrokerAdapter) => {
    const isActive = adapter.id === currentAdapter.id;
    const isConn = adapter.isConnected();
    const category = getBrokerCategory(adapter.id);
    const shortName = getShortBrokerName(adapter);
    const rightMeta = isActive
      ? '<span class="omni-dot omni-dot-pos" title="Active"></span>'
      : adapter.id === 'ctrader'
      ? isConn
        ? '<span class="omni-dot omni-dot-pos" title="Connected"></span>'
        : '<span style="font-size: 10px; color: var(--omni-info); font-weight: 500;">Beta</span>'
      : '';

    return `
      <button type="button" class="omni-broker-item btn-broker-item" data-id="${escapeHtml(adapter.id)}" aria-pressed="${isActive ? 'true' : 'false'}">
        <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; gap: 6px;">
          <span style="font-size: 12.5px; font-weight: ${isActive ? '600' : '500'}; color: ${adapter.status === 'in-development' && !isActive ? 'var(--omni-fg-muted)' : 'var(--omni-fg-bright)'}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(shortName)}</span>
          ${rightMeta}
        </div>
        <div style="font-size: 11px; color: var(--omni-fg-muted); opacity: ${adapter.status === 'in-development' ? '0.7' : '1'};">${escapeHtml(category)}</div>
      </button>
    `;
  };

  card.innerHTML = `
    <div class="omni-dialog-head">
      <div>
        <h2 id="omni-broker-title" class="omni-dialog-title">Connections</h2>
        <p class="omni-dialog-sub">Accounts &amp; local brokers. Keys stay on this device.</p>
      </div>
      <button type="button" class="omni-dialog-close btn-close" aria-label="Close connections dialog">${omniIcon('close', 14)}</button>
    </div>

    <div class="omni-broker-body">
      <div class="omni-broker-sidebar" style="background: var(--vela-surface, var(--omni-bg-surface));">
        <div class="omni-broker-list-scroll">
          <div class="omni-section-label" style="padding: 2px 10px 5px;">Available</div>
          <div style="display: flex; flex-direction: column; gap: 2px;">
            ${availableAdapters.map(renderSidebarItem).join('')}
          </div>
          ${
            upcomingAdapters.length > 0
              ? `
            <div class="omni-section-label" style="padding: 14px 10px 5px;">Coming soon</div>
            <div style="display: flex; flex-direction: column; gap: 2px;">
              ${upcomingAdapters.map(renderSidebarItem).join('')}
            </div>`
              : ''
          }
        </div>

        <div class="omni-broker-guardrails">
          <div style="display: flex; align-items: center; gap: 6px; color: var(--omni-fg); font-weight: 500; margin-bottom: 2px;">
            ${omniIcon('shield', 12)}
            <span>Guardrails</span>
          </div>
          <div class="omni-guardrail-summary omni-num" style="font-size: 10.5px;">Checking limits…</div>
        </div>
      </div>

      <div class="omni-adapter-detail"></div>
    </div>

    <div class="omni-dialog-foot omni-broker-footer">
      <div style="display: flex; flex-direction: column; gap: 4px; min-width: 0;">
        <div class="omni-clear-wrap" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;"></div>
        <div class="omni-clear-status" role="status" style="font-size: 11px;"></div>
      </div>
      <button type="button" class="omni-btn omni-btn-secondary btn-cancel">Close</button>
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
    });
  };

  void Promise.all([api.getSession().catch(() => null), api.getStatus().catch(() => null)]).then(
    ([sess, status]) => {
      if (disposed) return;
      if (sess) {
        guardrailEl.textContent = `Kill switch ${sess.killSwitchActive ? 'ON' : 'ready'} · Max ${Number(sess.maxOrderVolume || 20)} lots`;
      } else {
        guardrailEl.textContent = 'Local server status unavailable';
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
      <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 14px;">
        <div style="min-width: 0;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <h3 style="margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.015em; color: var(--omni-fg-bright);">${escapeHtml(getShortBrokerName(adapter))}</h3>
            ${getDetailStatusBadge(adapter, isConnected)}
          </div>
          <p style="margin: 4px 0 0; font-size: 12px; color: var(--omni-fg-muted); line-height: 1.45;">${escapeHtml(getShortDescription(adapter))}</p>
        </div>
        ${
          docsHref
            ? `<a href="${escapeHtml(docsHref)}" target="_blank" rel="noopener noreferrer" class="omni-btn omni-btn-secondary omni-btn-sm" style="text-decoration: none;">Docs ${omniIcon('externalLink', 12)}</a>`
            : ''
        }
      </div>

      ${
        adapter.status === 'in-development'
          ? `<div class="omni-callout omni-callout-warn">
              <strong>Preview only.</strong> Live routing isn't wired yet — real API keys are refused.${adapter.id === 'metatrader5' ? ' See <code class="omni-num">docs/MT5_GATEWAY.md</code> for the local bridge.' : ''}
            </div>`
          : adapter.id !== 'paper' && adapter.credentialSchema.instructions
          ? `<div class="omni-callout">
              ${escapeHtml(adapter.credentialSchema.instructions)}
              ${
                adapter.credentialSchema.authType === 'oauth'
                  ? `<div style="margin-top: 6px;">Redirect URI: <code class="omni-redirect-uri omni-num" style="user-select: all; color: var(--omni-fg-bright);">${escapeHtml(serverRedirectUri)}</code></div>`
                  : ''
              }
            </div>`
          : ''
      }

      <div style="display: flex; flex-direction: column; gap: 2px;">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; padding-bottom: 6px; border-bottom: 1px solid var(--omni-border-subtle);">
          <span class="omni-section-label" style="margin: 0;">Accounts</span>
          ${isConnected && adapter.id !== 'paper' ? `<span class="omni-disconnect-wrap"></span>` : ''}
        </div>
        <div class="omni-disconnect-error" role="status" style="color: var(--omni-neg); font-size: 11.5px;"></div>
        <div class="omni-accounts-list">
          <div style="color: var(--omni-fg-muted); font-size: 12px; padding: 12px 0;">Loading…</div>
        </div>
      </div>

      ${
        adapter.credentialSchema.fields.length > 0 && adapter.credentialSchema.authType !== 'none'
          ? `
        <form class="omni-cred-form" autocomplete="off" style="display: flex; flex-direction: column; gap: 12px; border-top: 1px solid var(--omni-border-subtle); padding-top: 16px;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
            <span class="omni-section-label" style="margin: 0;">
              ${adapter.status === 'in-development' ? 'Preview Settings' : isConnected ? 'Update Credentials' : 'Credentials'}
            </span>
            <span style="font-size: 11px; color: var(--omni-fg-muted);">Local file storage only</span>
          </div>

          <div style="display: grid; grid-template-columns: 1fr; gap: 10px;">
            ${adapter.credentialSchema.fields
              .map((f, idx) => {
                const safeName = escapeHtml(f.name);
                const fieldId = `omni-cred-${escapeHtml(adapter.id)}-${idx}`;
                const safeLabel = escapeHtml(f.label);
                const safeHelp = f.helpText ? escapeHtml(f.helpText) : '';
                if (f.type === 'select' && f.options) {
                  return `
                    <div class="omni-field">
                      <label for="${fieldId}" class="omni-field-label">${safeLabel}${f.required ? ' *' : ''}</label>
                      <select id="${fieldId}" name="${safeName}" class="omni-select" style="width: 100%;">
                        ${f.options
                          .map(
                            (opt) =>
                              `<option value="${escapeHtml(opt.value)}" ${String(opt.value) === String(f.defaultValue ?? '') ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`,
                          )
                          .join('')}
                      </select>
                      ${safeHelp ? `<span class="omni-field-help">${safeHelp}</span>` : ''}
                    </div>
                  `;
                }

                const inputType = f.type === 'password' ? 'password' : 'text';
                const safeDefault = inputType === 'password' ? '' : escapeHtml(String(f.defaultValue ?? ''));
                return `
                  <div class="omni-field">
                    <label for="${fieldId}" class="omni-field-label">${safeLabel}${f.required ? ' *' : ''}</label>
                    <input id="${fieldId}" type="${inputType}" name="${safeName}" value="${safeDefault}" autocomplete="off" placeholder="${escapeHtml(f.placeholder || '')}" class="omni-input" style="width: 100%;" ${f.required ? 'required' : ''} />
                    ${safeHelp ? `<span class="omni-field-help">${safeHelp}</span>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>

          <div class="omni-cred-status" role="status" style="font-size: 11.5px; min-height: 15px;"></div>

          <div class="omni-cred-actions" style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
            <button type="submit" class="omni-btn omni-btn-primary">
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
            <div class="omni-empty" style="min-height: 92px; padding: 14px 0;">
              <div class="omni-empty-title">No accounts configured</div>
              <div class="omni-empty-sub">Complete the credentials form below to connect.</div>
            </div>
          `;
          return;
        }

        accListEl.innerHTML = accounts
          .map((acc) => {
            const isAccActive = currentAccount?.id === acc.id && currentAdapter.id === adapter.id;
            const dotCls =
              acc.environment === 'live'
                ? 'omni-dot-neg'
                : acc.environment === 'demo'
                ? 'omni-dot-warn'
                : 'omni-dot-pos';
            const balText = acc.balanceFormatted
              ? acc.balanceFormatted.replace(/^(\$|€|£)-/, '-$1')
              : formatAccountBalance(acc.balance, acc.currency);
            const balColor = acc.balance < 0 ? 'var(--omni-neg)' : 'var(--omni-fg-bright)';
            const showEnvTag = adapter.id !== 'paper';

            return `
              <div class="omni-acc-row">
                <div style="display: flex; flex-direction: column; gap: 2px; min-width: 0;">
                  <div style="display: flex; align-items: center; gap: 7px; min-width: 0;">
                    <span style="font-size: 12.5px; font-weight: 550; color: var(--omni-fg-bright); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(acc.name)}</span>
                    ${showEnvTag ? `<span class="omni-tag"><span class="omni-dot ${dotCls}"></span>${escapeHtml(acc.environment.toUpperCase())}</span>` : ''}
                  </div>
                  <span class="omni-num" style="font-size: 11px; color: var(--omni-fg-muted);">${escapeHtml(String(acc.accountNumber))}</span>
                </div>
                <span class="omni-num" style="font-size: 12px; font-weight: 500; color: ${balColor}; text-align: right; white-space: nowrap;">${escapeHtml(balText)}</span>
                <div style="display: flex; gap: 6px; align-items: center; justify-content: flex-end;" class="omni-acc-actions" data-handle="${escapeHtml(acc.handle)}">
                  ${
                    acc.environment === 'live' && !acc.tradingEnabled
                      ? `<button type="button" class="omni-btn omni-btn-danger omni-btn-xs btn-enable-live" data-handle="${escapeHtml(acc.handle)}">Enable</button>`
                      : ''
                  }
                  ${
                    isAccActive
                      ? `<span style="display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 500; color: var(--vela-accent, var(--omni-pos)); white-space: nowrap;">${omniIcon('check', 13)} Active</span>`
                      : `<button type="button" class="omni-btn omni-btn-secondary omni-btn-sm btn-select-acc" data-acc-id="${escapeHtml(acc.id)}">Switch</button>`
                  }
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
              errDiv.style.cssText = 'color: var(--omni-neg); font-size: 11.5px; padding: 6px 0;';
              errDiv.textContent = `Failed to switch account: ${err?.message || String(err)}`;
              accListEl.prepend(errDiv);
            }
          });
        });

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
              <span style="font-size:11px;color:var(--omni-neg);font-weight:500;">Real funds risk</span>
              <button type="button" class="omni-btn omni-btn-danger-solid omni-btn-xs btn-confirm-enable-live">Confirm</button>
              <button type="button" class="omni-btn omni-btn-ghost omni-btn-xs btn-abort-enable-live">Cancel</button>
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
                msgEl.style.cssText = 'color: var(--omni-neg); font-size: 11px;';
                msgEl.textContent = err?.message || 'Failed';
                confirmBar.appendChild(msgEl);
              }
            });
          });
        });
      } catch (e: any) {
        if (disposed || detailEpoch !== myEpoch) return;
        accListEl.innerHTML = `<div style="color: var(--omni-neg); font-size: 12px; padding: 8px 0;">Error loading accounts: ${escapeHtml(e?.message || String(e))}</div>`;
      }
    };

    await renderAccountsList();
    if (disposed || detailEpoch !== myEpoch) return;

    const disconnectWrap = detailContainer.querySelector('.omni-disconnect-wrap') as HTMLElement | null;
    const disconnectErr = detailContainer.querySelector('.omni-disconnect-error') as HTMLElement | null;
    if (disconnectWrap) {
      const renderDisconnectBtn = () => {
        disconnectWrap.innerHTML = `<button type="button" class="omni-btn omni-btn-ghost omni-btn-xs btn-disconnect-adapter" style="color: var(--omni-neg);">Disconnect</button>`;
        disconnectWrap.querySelector('.btn-disconnect-adapter')?.addEventListener('click', () => {
          disconnectWrap.innerHTML = `
            <span style="font-size:11px;color:var(--omni-neg);margin-right:4px;">Disconnect?</span>
            <button type="button" class="omni-btn omni-btn-danger-solid omni-btn-xs btn-confirm-disconnect">Yes</button>
            <button type="button" class="omni-btn omni-btn-ghost omni-btn-xs btn-abort-disconnect">No</button>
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
        statusEl.style.color = 'var(--omni-fg-muted)';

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
            link.className = 'omni-oauth-link omni-btn omni-btn-secondary';
            link.href = urlData.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.style.textDecoration = 'none';
            link.innerHTML = `Open Authorization ${omniIcon('externalLink', 12)}`;
            actionsEl.appendChild(link);

            const popup = window.open(urlData.url, '_blank', 'noopener,noreferrer');
            statusEl.textContent = popup
              ? 'Waiting for authorization in the opened tab…'
              : 'Popup blocked — click "Open Authorization" to finish connecting.';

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
                statusEl.textContent = 'Authorization timed out after 3 minutes. Retry when ready.';
                statusEl.style.color = 'var(--omni-warn)';
                return;
              }
              try {
                const st = await api.getStatus();
                if (st.authError) {
                  statusEl.textContent = `Authorization error: ${st.authError}`;
                  statusEl.style.color = 'var(--omni-neg)';
                  clearOAuthTimer();
                } else if (st.loggedIn) {
                  clearOAuthTimer();
                  statusEl.textContent = 'Authorized. Select an account above.';
                  statusEl.style.color = 'var(--omni-pos)';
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
                ? 'Preview ready. Click "Switch" above to activate.'
                : 'Connected locally. Select an account above to switch.';
            statusEl.style.color = 'var(--omni-pos)';
            await renderAccountsList();
          }
        } catch (err: any) {
          statusEl.textContent = err?.message || String(err);
          statusEl.style.color = 'var(--omni-neg)';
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
    clearWrap.innerHTML = `<button type="button" class="omni-btn omni-btn-ghost omni-btn-sm btn-delete-all" style="color: var(--omni-fg-muted); padding-left: 4px;">${omniIcon('trash', 12)} Clear credentials…</button>`;
    clearWrap.querySelector('.btn-delete-all')?.addEventListener('click', () => {
      clearWrap.innerHTML = `
        <span style="font-size:11.5px;color:var(--omni-neg);">Delete local auth.json?</span>
        <button type="button" class="omni-btn omni-btn-danger-solid omni-btn-xs btn-confirm-clear">Delete</button>
        <button type="button" class="omni-btn omni-btn-ghost omni-btn-xs btn-abort-clear">Cancel</button>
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
          clearStatus.textContent = 'Saved credentials removed.';
          clearStatus.style.color = 'var(--omni-pos)';
          resetClearButton();
          void renderDetail(selectedId);
        } catch (err: any) {
          clearStatus.textContent = `Error: ${err?.message || String(err)}`;
          clearStatus.style.color = 'var(--omni-neg)';
          resetClearButton();
        }
      });
    });
  };
  resetClearButton();

  void renderDetail(selectedId);
}
