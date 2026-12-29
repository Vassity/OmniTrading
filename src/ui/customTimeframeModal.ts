/**
 * OmniTrading - Custom Timeframe Creator & Manager
 *
 * Allows traders to generate and switch to any custom timeframe:
 * Ticks (e.g., 50T, 100T, 500T), Seconds (1S, 5S, 15S), Minutes (2m, 3m, 12m),
 * Hours (2h, 6h, 8h, 12h), Days (2D, 3D), and Range bars (5R, 10R).
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { attachModalLifecycle } from './modal';
import { omniIcon } from './icons';

export type TimeframeUnit = 'T' | 'S' | 'm' | 'h' | 'D' | 'R';

const MIN_INTERVAL = 1;
const MAX_INTERVAL = 100_000;

interface PresetEntry {
  label: string;
  category: string;
  val: number;
  unit: TimeframeUnit;
  canonical: string;
}

const PRESETS: PresetEntry[] = [
  { label: '50 Ticks', category: 'Ticks', val: 50, unit: 'T', canonical: '50T' },
  { label: '100 Ticks', category: 'Ticks', val: 100, unit: 'T', canonical: '100T' },
  { label: '500 Ticks', category: 'Ticks', val: 500, unit: 'T', canonical: '500T' },
  { label: '1k Ticks', category: 'Ticks', val: 1000, unit: 'T', canonical: '1000T' },
  { label: '1s', category: 'Seconds', val: 1, unit: 'S', canonical: '1S' },
  { label: '5s', category: 'Seconds', val: 5, unit: 'S', canonical: '5S' },
  { label: '15s', category: 'Seconds', val: 15, unit: 'S', canonical: '15S' },
  { label: '30s', category: 'Seconds', val: 30, unit: 'S', canonical: '30S' },
  { label: '2m', category: 'Minutes', val: 2, unit: 'm', canonical: '2' },
  { label: '3m', category: 'Minutes', val: 3, unit: 'm', canonical: '3' },
  { label: '12m', category: 'Minutes', val: 12, unit: 'm', canonical: '12' },
  { label: '45m', category: 'Minutes', val: 45, unit: 'm', canonical: '45' },
  { label: '2h', category: 'Hours', val: 2, unit: 'h', canonical: '120' },
  { label: '6h', category: 'Hours', val: 6, unit: 'h', canonical: '360' },
  { label: '8h', category: 'Hours', val: 8, unit: 'h', canonical: '480' },
  { label: '12h', category: 'Hours', val: 12, unit: 'h', canonical: '720' },
  { label: '2D', category: 'Days', val: 2, unit: 'D', canonical: '2880' },
  { label: '3D', category: 'Days', val: 3, unit: 'D', canonical: '4320' },
  { label: '10R', category: 'Range', val: 10, unit: 'R', canonical: '10R' },
  { label: '20R', category: 'Range', val: 20, unit: 'R', canonical: '20R' },
];

export function openCustomTimeframeModal(onApply: (canonical: string) => void): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'omni-overlay omni-modal';

  const modal = document.createElement('div');
  modal.className = 'omni-dialog';
  modal.style.width = 'min(480px, 94vw)';

  let selectedUnit: TimeframeUnit = 'T';

  modal.innerHTML = `
    <div class="omni-dialog-head">
      <div class="omni-dialog-head-text">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('clock', 15)}</span>
        <h2 id="omni-ctf-title" class="omni-dialog-title">Custom Timeframe</h2>
      </div>
      <button type="button" id="omni-ctf-close" class="omni-dialog-close" aria-label="Close custom timeframe dialog">${omniIcon('close', 14)}</button>
    </div>

    <div class="omni-dialog-body" style="gap: 16px;">
      <div class="omni-field">
        <label for="omni-ctf-val" class="omni-section-label" style="margin: 0;">Interval</label>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center;">
          <input id="omni-ctf-val" type="number" min="${MIN_INTERVAL}" max="${MAX_INTERVAL}" step="1" value="100" class="omni-input omni-num" style="width: 96px; font-weight: 600;" />
          <div id="omni-ctf-units" class="omni-segmented" role="group" aria-label="Timeframe unit">
            <button type="button" class="ctf-unit-btn omni-seg-btn" data-unit="T" aria-pressed="true">Ticks</button>
            <button type="button" class="ctf-unit-btn omni-seg-btn" data-unit="S" aria-pressed="false">Sec</button>
            <button type="button" class="ctf-unit-btn omni-seg-btn" data-unit="m" aria-pressed="false">Min</button>
            <button type="button" class="ctf-unit-btn omni-seg-btn" data-unit="h" aria-pressed="false">Hour</button>
            <button type="button" class="ctf-unit-btn omni-seg-btn" data-unit="D" aria-pressed="false">Day</button>
            <button type="button" class="ctf-unit-btn omni-seg-btn" data-unit="R" aria-pressed="false">Range</button>
          </div>
        </div>
        <div id="omni-ctf-error" role="alert" style="font-size: 11px; color: var(--omni-neg); min-height: 14px;"></div>
      </div>

      <div>
        <div class="omni-section-label">Presets</div>
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 6px; max-height: 196px; overflow-y: auto; margin-top: 6px;">
          ${PRESETS.map(
            (p) => `
            <button type="button" class="ctf-preset-btn omni-btn omni-btn-secondary" data-canonical="${p.canonical}" data-val="${p.val}" data-unit="${p.unit}" style="height: auto; padding: 8px 10px; flex-direction: column; align-items: flex-start; gap: 2px;">
              <span style="font-size: 12px; font-weight: 500; color: var(--omni-fg-bright);">${p.label}</span>
              <span class="omni-num" style="font-size: 10px; color: var(--omni-fg-muted);">${p.canonical}</span>
            </button>
          `,
          ).join('')}
        </div>
      </div>
    </div>

    <div class="omni-dialog-foot">
      <span id="omni-ctf-preview" class="omni-tag omni-num">100T</span>
      <div style="display: flex; gap: 8px;">
        <button type="button" id="omni-ctf-cancel" class="omni-btn omni-btn-secondary">Cancel</button>
        <button type="button" id="omni-ctf-apply" class="omni-btn omni-btn-primary">Apply</button>
      </div>
    </div>
  `;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const valInput = modal.querySelector('#omni-ctf-val') as HTMLInputElement;
  const errEl = modal.querySelector('#omni-ctf-error') as HTMLElement;
  const previewEl = modal.querySelector('#omni-ctf-preview') as HTMLElement;
  const unitButtons = modal.querySelectorAll<HTMLButtonElement>('.ctf-unit-btn');

  const close = attachModalLifecycle({
    id: 'omni-custom-tf-modal',
    overlay: backdrop,
    dialog: modal,
    titleId: 'omni-ctf-title',
    initialFocus: valInput,
  });

  modal.querySelector('#omni-ctf-close')?.addEventListener('click', close);
  modal.querySelector('#omni-ctf-cancel')?.addEventListener('click', close);

  const getCanonical = (num: number, unit: TimeframeUnit): string => {
    if (unit === 'T') return `${num}T`;
    if (unit === 'S') return `${num}S`;
    if (unit === 'R') return `${num}R`;
    if (unit === 'm') return `${num}`;
    if (unit === 'h') return `${num * 60}`;
    if (unit === 'D') return `${num * 1440}`;
    return `${num}`;
  };

  const parseValidatedValue = (): number | null => {
    const raw = valInput.value.trim();
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < MIN_INTERVAL || n > MAX_INTERVAL) return null;
    return n;
  };

  const updatePreview = () => {
    const n = parseValidatedValue();
    if (n === null) {
      errEl.textContent = `Enter a whole number between ${MIN_INTERVAL} and ${MAX_INTERVAL.toLocaleString()}.`;
      previewEl.textContent = 'Invalid';
      return;
    }
    errEl.textContent = '';
    previewEl.textContent = getCanonical(n, selectedUnit);
  };

  const commit = () => {
    const n = parseValidatedValue();
    if (n === null) {
      updatePreview();
      valInput.focus();
      return;
    }
    close();
    onApply(getCanonical(n, selectedUnit));
  };

  unitButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedUnit = btn.getAttribute('data-unit') as TimeframeUnit;
      unitButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      updatePreview();
    });
  });

  valInput.addEventListener('input', updatePreview);
  valInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    }
  });

  modal.querySelectorAll<HTMLButtonElement>('.ctf-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const canonical = btn.getAttribute('data-canonical');
      if (canonical) {
        close();
        onApply(canonical);
      }
    });
  });

  modal.querySelector('#omni-ctf-apply')?.addEventListener('click', commit);
}
