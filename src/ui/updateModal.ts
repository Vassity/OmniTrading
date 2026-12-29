/**
 * OmniTrading - In-App Update Notification & 1-Click Auto-Updater
 *
 * Checks for updates from the official repository, displays a quiet status
 * indicator, and performs 1-click git pull and bundle recompilation.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import * as api from '../api';
import { escapeHtml } from '../utils/html';
import { attachModalLifecycle } from './modal';
import { omniIcon } from './icons';

export interface UpdateStatus extends api.UpdateStatusResponse {
  offline?: boolean;
}

export async function fetchUpdateStatus(): Promise<UpdateStatus> {
  try {
    return await api.getUpdateStatus();
  } catch {
    return {
      updateAvailable: false,
      currentVersion: '0.1.0',
      currentCommit: 'local',
      latestCommit: 'local',
      commitMessage: '',
      commitDate: '',
      isGitRepo: false,
      offline: true,
    };
  }
}

function formatCommitDate(raw: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString();
}

export function openUpdateModal(preloadedStatus?: UpdateStatus): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'omni-overlay omni-modal';

  const modal = document.createElement('div');
  modal.className = 'omni-dialog';
  modal.style.width = 'min(480px, 92vw)';

  modal.innerHTML = `
    <div class="omni-dialog-head">
      <div class="omni-dialog-head-text">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('refresh', 15)}</span>
        <h2 id="omni-update-title" class="omni-dialog-title">Software Updates</h2>
      </div>
      <button type="button" id="omni-update-close" class="omni-dialog-close" aria-label="Close update dialog">${omniIcon('close', 14)}</button>
    </div>

    <div id="omni-update-body" class="omni-dialog-body" style="gap: 14px;">
      <div style="display: flex; align-items: center; gap: 10px; color: var(--omni-fg-muted); padding: 8px 0;">
        <span style="display: inline-block; width: 12px; height: 12px; border: 1.5px solid var(--omni-fg-muted); border-top-color: var(--omni-fg-bright); border-radius: 50%; animation: omni-spin 0.8s linear infinite;"></span>
        Checking for updates…
      </div>
    </div>

    <div class="omni-dialog-foot omni-dialog-foot-end">
      <button type="button" id="omni-update-cancel" class="omni-btn omni-btn-secondary">Close</button>
      <button type="button" id="omni-update-action" class="omni-btn omni-btn-primary" disabled>Checking…</button>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let disposed = false;
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;

  const close = attachModalLifecycle({
    id: 'omni-update-modal',
    overlay: backdrop,
    dialog: modal,
    titleId: 'omni-update-title',
    onClose: () => {
      disposed = true;
      if (reloadTimer !== null) {
        clearTimeout(reloadTimer);
        reloadTimer = null;
      }
    },
  });

  modal.querySelector('#omni-update-close')?.addEventListener('click', close);
  modal.querySelector('#omni-update-cancel')?.addEventListener('click', close);

  const renderStatus = (status: UpdateStatus) => {
    if (disposed) return;
    const bodyEl = modal.querySelector('#omni-update-body');
    const actionBtn = modal.querySelector('#omni-update-action') as HTMLButtonElement | null;
    if (!bodyEl || !actionBtn) return;

    if (status.offline) {
      bodyEl.innerHTML = `
        <div class="omni-callout omni-callout-neg">
          <strong>Offline:</strong> Unable to reach GitHub remote. Verify connectivity and retry.
        </div>
      `;
      actionBtn.textContent = 'Retry';
      actionBtn.disabled = false;
      actionBtn.onclick = () => void doCheck();
      return;
    }

    if (!status.updateAvailable) {
      bodyEl.innerHTML = `
        <div class="omni-callout omni-callout-pos">
          <strong>Up to date</strong> — running OmniTrading <span class="omni-num">v${escapeHtml(status.currentVersion)}</span> (<span class="omni-num">${escapeHtml(status.currentCommit)}</span>).
        </div>
      `;
      actionBtn.textContent = 'Up to date';
      actionBtn.disabled = true;
      return;
    }

    const formattedDate = formatCommitDate(status.commitDate);
    bodyEl.innerHTML = `
      <div class="omni-rows">
        <div class="omni-row">
          <span class="omni-row-label">Current commit</span>
          <span class="omni-num" style="color: var(--omni-fg-muted);">${escapeHtml(status.currentCommit)}</span>
        </div>
        <div class="omni-row">
          <span class="omni-row-label">Latest commit</span>
          <span class="omni-tag"><span class="omni-dot omni-dot-pos"></span><span class="omni-num">${escapeHtml(status.latestCommit)}</span></span>
        </div>
      </div>

      <div class="omni-callout">
        <div style="color: var(--omni-fg-bright); font-weight: 500;">${escapeHtml(status.commitMessage || 'Platform improvements and bug fixes.')}</div>
        ${formattedDate ? `<div style="margin-top: 4px; font-size: 11px;">Published ${escapeHtml(formattedDate)}</div>` : ''}
      </div>

      <div style="font-size: 11.5px; color: var(--omni-fg-muted); line-height: 1.45;">
        Pulls, rebuilds, and reloads. Settings and credentials are kept.
      </div>
    `;

    actionBtn.textContent = 'Install update';
    actionBtn.disabled = false;

    actionBtn.onclick = async () => {
      actionBtn.disabled = true;
      actionBtn.textContent = 'Updating…';
      bodyEl.innerHTML = `
        <div style="padding: 18px 0; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center;">
          <span style="display: inline-block; width: 22px; height: 22px; border: 2px solid var(--omni-border-strong); border-top-color: var(--omni-fg-bright); border-radius: 50%; animation: omni-spin 0.8s linear infinite;"></span>
          <div style="font-size: 13px; font-weight: 500; color: var(--omni-fg-bright);">Pulling &amp; rebuilding…</div>
          <div style="font-size: 11.5px; color: var(--omni-fg-muted);">This usually takes a few seconds.</div>
        </div>
      `;

      try {
        const data = await api.performUpdate();
        if (!data.success) throw new Error(data.error || 'Update failed');
        if (disposed) return;

        bodyEl.innerHTML = `
          <div class="omni-callout omni-callout-pos">
            <strong>Update installed.</strong> Reloading workspace in 2 seconds…
          </div>
        `;
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          if (!disposed) window.location.reload();
        }, 2000);
      } catch (err: any) {
        if (disposed) return;
        bodyEl.innerHTML = `
          <div class="omni-callout omni-callout-neg">
            <strong>Update failed:</strong> ${escapeHtml(err?.message || 'Unexpected error during update.')}
          </div>
          <div style="font-size: 11.5px; color: var(--omni-fg-muted);">
            Manual command: <code class="omni-num" style="color: var(--omni-fg-bright);">git pull && npm run build</code>
          </div>
        `;
        actionBtn.disabled = false;
        actionBtn.textContent = 'Close';
        actionBtn.onclick = close;
      }
    };
  };

  const doCheck = async () => renderStatus(await fetchUpdateStatus());
  if (preloadedStatus) renderStatus(preloadedStatus);
  else void doCheck();
}

export function initUpdateChecker(toast: (msg: string) => void): () => void {
  const check = async () => {
    const status = await fetchUpdateStatus();
    if (status.updateAvailable) showUpdateBadge(status, toast);
  };

  const initialTimer = setTimeout(() => void check(), 5000);
  const pollTimer = setInterval(() => void check(), 30 * 60 * 1000);

  return () => {
    clearTimeout(initialTimer);
    clearInterval(pollTimer);
  };
}

function showUpdateBadge(status: UpdateStatus, toast: (msg: string) => void): void {
  if (document.getElementById('omni-update-badge')) return;

  const badge = document.createElement('button');
  badge.type = 'button';
  badge.id = 'omni-update-badge';
  badge.className = 'omni-btn omni-btn-secondary omni-btn-sm';
  badge.style.cssText = 'height: 26px; margin-inline-end: 4px; font-size: 11px; gap: 5px;';
  badge.innerHTML = `<span class="omni-dot omni-dot-pos"></span><span>Update</span>`;
  badge.title = `New commit ${status.latestCommit} available — click to install`;
  badge.addEventListener('click', () => {
    openUpdateModal(status);
    toast('Update details opened');
  });

  const topbarRight = document.querySelector('.vela-topbar-right');
  if (topbarRight) topbarRight.prepend(badge);
}
