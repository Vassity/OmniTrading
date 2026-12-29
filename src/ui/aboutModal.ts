// OmniTrading About Dialog
// Displays application information, legal attribution, and risk disclaimers.

import { fetchUpdateStatus, openUpdateModal } from './updateModal';
import { escapeHtml } from '../utils/html';
import { attachModalLifecycle } from './modal';
import { omniIcon } from './icons';

export function openAboutModal(): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'omni-overlay omni-modal';

  const modal = document.createElement('div');
  modal.className = 'omni-dialog';
  modal.style.width = 'min(460px, 92vw)';

  modal.innerHTML = `
    <div class="omni-dialog-head">
      <div class="omni-dialog-head-text">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('info', 15)}</span>
        <h2 id="omni-about-title" class="omni-dialog-title">About OmniTrading</h2>
      </div>
      <button type="button" id="omni-about-close" class="omni-dialog-close" aria-label="Close about dialog">${omniIcon('close', 14)}</button>
    </div>

    <div class="omni-dialog-body" style="padding: 8px 18px 14px; gap: 12px; font-size: 12px;">
      <div class="omni-rows">
        <div class="omni-row">
          <span class="omni-row-label" style="color: var(--omni-fg-muted);">Version</span>
          <span id="omni-about-version" class="omni-num" style="color: var(--omni-fg-bright); font-weight: 500;">0.1.0</span>
        </div>
        <div class="omni-row">
          <span class="omni-row-label" style="color: var(--omni-fg-muted);">Source</span>
          <a href="https://github.com/Vassity/OmniTrading" target="_blank" rel="noopener noreferrer" style="color: var(--omni-fg-bright); text-decoration: none; display: inline-flex; align-items: center; gap: 4px;">
            Vassity/OmniTrading ${omniIcon('externalLink', 11)}
          </a>
        </div>
        <div class="omni-row">
          <span class="omni-row-label" style="color: var(--omni-fg-muted);">Engine</span>
          <span style="color: var(--omni-fg);">
            <a href="https://luxalgo.com/vela" target="_blank" rel="noopener noreferrer" style="color: var(--omni-fg-bright); text-decoration: none;">Vela</a> by LuxAlgo · Apache-2.0
          </span>
        </div>
        <div class="omni-row">
          <span class="omni-row-label" style="color: var(--omni-fg-muted);">License</span>
          <span style="color: var(--omni-fg);">MIT</span>
        </div>
      </div>

      <div class="omni-callout omni-callout-neg">
        Provided "AS IS" without financial advice. Trading carries substantial risk of loss.
      </div>
    </div>

    <div class="omni-dialog-foot">
      <button type="button" id="omni-about-check-update" class="omni-btn omni-btn-secondary omni-btn-sm">
        ${omniIcon('refresh', 12)} Updates
      </button>
      <button type="button" id="omni-about-ok" class="omni-btn omni-btn-primary">Close</button>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  let disposed = false;
  const close = attachModalLifecycle({
    id: 'omni-about-modal',
    overlay: backdrop,
    dialog: modal,
    titleId: 'omni-about-title',
    onClose: () => {
      disposed = true;
    },
  });

  modal.querySelector('#omni-about-close')?.addEventListener('click', close);
  modal.querySelector('#omni-about-ok')?.addEventListener('click', close);
  modal.querySelector('#omni-about-check-update')?.addEventListener('click', () => {
    close();
    openUpdateModal();
  });

  void fetchUpdateStatus().then((st) => {
    if (disposed || !st.currentVersion) return;
    const versionEl = modal.querySelector('#omni-about-version');
    if (versionEl) versionEl.textContent = `OmniTrading v${escapeHtml(st.currentVersion)}`;
  });
}
