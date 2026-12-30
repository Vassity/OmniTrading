import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { escapeHtml } from './utils/html';
import { attachModalLifecycle } from './ui/modal';
import { omniIcon } from './ui/icons';

let sharedAudioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export interface PriceAlert {
  id: string;
  symbol: string;
  targetPrice: number;
  direction: 'above' | 'below';
  createdAt: number;
  triggered: boolean;
  drawingId?: string;
  cellId?: string;
  lineColor?: string;
  textColor?: string;
}

const ALERTS_STORAGE_KEY = 'omni-price-alerts';

let cachedAlerts: PriceAlert[] | null = null;
const symbolLastPrices = new Map<string, number>();

export function recordCurrentPrice(symbol: string, price: number): void {
  if (!price || isNaN(price) || price <= 0) return;
  const cleanSym = symbol.toUpperCase().replace(/[\/\s_-]/g, '');
  symbolLastPrices.set(cleanSym, price);
}

export function getCurrentSymbolPrice(symbol: string): number | undefined {
  const cleanSym = symbol.toUpperCase().replace(/[\/\s_-]/g, '');
  return symbolLastPrices.get(cleanSym);
}

export function updateTopbarAlertBadge(): void {
  try {
    const activeCount = getAlerts().filter((a) => !a.triggered).length;
    const buttons = document.querySelectorAll(
      '[data-action-id="vela.manage-alerts-topbar"], .vela-widget-alerts, button[title*="Alerts"], button[aria-label*="Alerts"]',
    );
    buttons.forEach((btn) => {
      let badge = btn.querySelector('.vela-alerts-badge') as HTMLElement | null;
      if (activeCount > 0) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'vela-alerts-badge';
          (btn as HTMLElement).style.position = 'relative';
          btn.appendChild(badge);
        }
        badge.textContent = String(activeCount);
        badge.style.display = 'flex';
      } else if (badge) {
        badge.style.display = 'none';
      }
    });
  } catch {
    /* ignore DOM errors */
  }
}

export function getAlerts(): PriceAlert[] {
  if (cachedAlerts !== null) {
    return cachedAlerts;
  }
  try {
    const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
    cachedAlerts = raw ? JSON.parse(raw) : [];
  } catch {
    cachedAlerts = [];
  }
  return cachedAlerts!;
}

export function saveAlerts(alerts: PriceAlert[]): void {
  cachedAlerts = alerts;
  try {
    localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(alerts));
    updateTopbarAlertBadge();
  } catch {
    /* ignore */
  }
}

export function addAlert(
  symbol: string,
  targetPrice: number,
  currentPrice: number,
  drawingId?: string,
  cellId?: string,
): PriceAlert {
  const cleanSym = symbol.toUpperCase().replace(/[\/\s_-]/g, '');
  const refPrice = currentPrice || symbolLastPrices.get(cleanSym) || targetPrice;
  const direction = targetPrice >= refPrice ? 'above' : 'below';
  const alert: PriceAlert = {
    id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    symbol: cleanSym,
    targetPrice,
    direction,
    createdAt: Date.now(),
    triggered: false,
    drawingId,
    cellId,
  };
  const list = getAlerts();
  list.unshift(alert);
  saveAlerts(list);
  return alert;
}

export function updateAlertPrice(id: string, newPrice: number, currentPrice?: number): void {
  const list = getAlerts();
  const found = list.find((a) => a.id === id);
  if (found) {
    found.targetPrice = newPrice;
    found.triggered = false;
    const ref = currentPrice ?? symbolLastPrices.get(found.symbol);
    if (ref !== undefined) {
      found.direction = newPrice >= ref ? 'above' : 'below';
    }
    saveAlerts(list);
  }
}

export function restartAlert(id: string): void {
  const list = getAlerts();
  const found = list.find((a) => a.id === id);
  if (found) {
    found.triggered = false;
    saveAlerts(list);
  }
}

export function removeAlert(id: string, workspace?: VelaWorkspace): void {
  const list = getAlerts();
  const alert = list.find((a) => a.id === id);
  if (alert?.drawingId && workspace) {
    try {
      const cells = workspace.cells();
      cells.forEach((cell) => {
        try {
          cell.chart.drawings.remove(alert.drawingId!);
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* ignore */
    }
  }
  const remaining = list.filter((a) => a.id !== id);
  saveAlerts(remaining);
}

/**
 * Alerts configuration schema and helper
 */
export interface AlertsSettings {
  alertLines: boolean;
  alertLineColor: string;
  onlyActiveAlerts: boolean;
  alertVolume: number;
  autoHideToasts: boolean;
}

export function getAlertsSettings(): AlertsSettings {
  try {
    const raw =
      localStorage.getItem('omni-alerts-settings') ||
      localStorage.getItem('vela-alerts-settings');
    if (raw) {
      return {
        alertLines: true,
        alertLineColor: '#ff9800',
        onlyActiveAlerts: false,
        alertVolume: 80,
        autoHideToasts: true,
        ...JSON.parse(raw),
      };
    }
  } catch {}
  return {
    alertLines: true,
    alertLineColor: '#ff9800',
    onlyActiveAlerts: false,
    alertVolume: 80,
    autoHideToasts: true,
  };
}

/**
 * Synthesize fallback alert chime directly using Web Audio API.
 */
function playSynthesizedAlertChime(effVol: number = 0.8): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.35 * Math.max(0, Math.min(1, effVol)), ctx.currentTime);
    masterGain.connect(ctx.destination);

    // Synthesized pleasant 3-tone arpeggio (D5 -> A5 -> D6)
    const tones = [
      { freq: 587.33, start: 0.0, dur: 0.25 },
      { freq: 880.0, start: 0.08, dur: 0.3 },
      { freq: 1174.66, start: 0.16, dur: 0.45 },
    ];

    for (const t of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(t.freq, ctx.currentTime + t.start);

      gain.gain.setValueAtTime(0.001, ctx.currentTime + t.start);
      gain.gain.exponentialRampToValueAtTime(1.0, ctx.currentTime + t.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t.start + t.dur);

      osc.connect(gain);
      gain.connect(masterGain);

      osc.start(ctx.currentTime + t.start);
      osc.stop(ctx.currentTime + t.start + t.dur + 0.05);
    }
  } catch {
    /* ignore audio errors */
  }
}

/**
 * Play alert sounds (MP3 audio library with Web Audio synthesis fallback).
 */
export function playOmniAlertSound(soundName: string = '3_notes_reverb', volume?: number): void {
  const alSettings = getAlertsSettings();
  const effVol = typeof volume === 'number' ? volume : (alSettings.alertVolume ?? 80) / 100;

  try {
    const audio = new Audio(`/sounds/alert/${soundName}.mp3`);
    audio.volume = Math.max(0, Math.min(1, effVol));
    const p = audio.play();
    if (p !== undefined) {
      p.catch(() => {
        playSynthesizedAlertChime(effVol);
      });
      return;
    }
  } catch {
    playSynthesizedAlertChime(effVol);
  }
}

/**
 * Play order execution sounds (MP3 library with Web Audio synthesis fallback).
 * Options: 'default', 'chime', 'pop', 'bell', 'subtle'.
 */
export function playExecutionSound(soundType: string = 'default', volume?: number): void {
  let effVol = typeof volume === 'number' ? volume : 0.7;
  try {
    const trSettings = JSON.parse(localStorage.getItem('omni-trading-settings') || localStorage.getItem('vela-trading-settings') || '{}');
    if (typeof volume !== 'number' && typeof trSettings.executionSoundVolume === 'number') {
      effVol = trSettings.executionSoundVolume / 100;
    }
  } catch {}

  let file = '3_notes_reverb';
  const s = String(soundType || 'default').toLowerCase();
  if (s.includes('chime')) file = 'chirpy';
  else if (s.includes('pop')) file = 'soft/droplet';
  else if (s.includes('bell')) file = 'hand_bell';
  else if (s.includes('subtle')) file = 'soft/flickering';

  try {
    const audio = new Audio(`/sounds/alert/${file}.mp3`);
    audio.volume = Math.max(0, Math.min(1, effVol));
    const p = audio.play();
    if (p !== undefined) {
      p.catch(() => {
        playSynthesizedExecutionSound(soundType, effVol);
      });
      return;
    }
  } catch {
    playSynthesizedExecutionSound(soundType, effVol);
  }
}

function playSynthesizedExecutionSound(soundType: string = 'default', effVol: number = 0.7): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.35 * Math.max(0, Math.min(1, effVol)), ctx.currentTime);
    masterGain.connect(ctx.destination);

    const s = String(soundType || 'default').toLowerCase();
    const now = ctx.currentTime;

    if (s.includes('chime')) {
      // Ascending chime (E5 -> B5)
      const notes = [659.25, 987.77];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.001, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.8, now + idx * 0.08 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.35);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.4);
      });
    } else if (s.includes('pop')) {
      // Damped downward frequency pop
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(60, now + 0.05);
      gain.gain.setValueAtTime(0.9, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.07);
    } else if (s.includes('bell')) {
      // Resonant harmonic bell (C6)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046.5, now);
      gain.gain.setValueAtTime(0.9, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.55);
    } else if (s.includes('subtle')) {
      // Soft single high tick
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1200, now);
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.035);
    } else {
      // 'default': dual-tone confirmation beep (880Hz -> 1320Hz)
      const tones = [
        { freq: 880, start: 0, dur: 0.06 },
        { freq: 1320, start: 0.07, dur: 0.12 },
      ];
      for (const t of tones) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(t.freq, now + t.start);
        gain.gain.setValueAtTime(0.001, now + t.start);
        gain.gain.exponentialRampToValueAtTime(0.8, now + t.start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + t.start + t.dur);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + t.start);
        osc.stop(now + t.start + t.dur + 0.02);
      }
    }
  } catch {
    /* ignore audio errors */
  }
}

/**
 * Web Audio API synthesized alert chime.
 */
export function playAlertChime(volume: number = 0.35): void {
  playOmniAlertSound(undefined, volume);
}

/**
 * Helper to create an alert line on a chart.
 */
export function createOmniAlertDrawing(
  chart: any,
  symbol: string,
  price: number,
): any {
  if (!chart?.drawings) return null;
  try {
    const alSettings = getAlertsSettings();
    if (alSettings.alertLines === false) return null;
    const col = alSettings.alertLineColor || '#22d3a5';

    const drawing = chart.drawings.add('hline', {
      anchors: [{ time: Date.now(), price }],
    });
    if (drawing) {
      try {
        chart.drawings.update(drawing.id, {
          style: { lineColor: col, lineWidth: 1, lineStyle: 'dotted' },
          text: {
            value: `⏰ ${symbol} (${price.toFixed(5)})`,
            color: col,
            size: 'small',
            hAlign: 'right',
            vAlign: 'center',
            place: 'end',
            side: 'above',
          },
        });
      } catch {
        /* ignore */
      }
    }
    return drawing;
  } catch (err) {
    console.error('[vela] Failed to create alert drawing', err);
    return null;
  }
}

/**
 * Show rich Alert Trigger Modal Dialog on price crossing.
 */
export function showOmniAlertPopup(
  alert: PriceAlert,
  currentPrice: number,
  workspace?: VelaWorkspace,
  toast?: (msg: string) => void,
): void {
  // Play sound immediately
  playOmniAlertSound();

  const existing = document.getElementById(`omni-alert-pop-${alert.id}`);
  existing?.remove();

  const popup = document.createElement('div');
  popup.id = `omni-alert-pop-${alert.id}`;
  popup.className = 'omni-alert-popup';

  const directionText =
    alert.direction === 'above' ? 'Crossing Above' : 'Crossing Below';

  const safeSymbol = escapeHtml(alert.symbol);
  popup.innerHTML = `
    <div class="omni-alert-popup-head">
      <div style="display:flex; align-items:center; gap:8px;">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('bell', 14)}</span>
        <span class="omni-alert-sym">${safeSymbol}</span>
        <span class="omni-tag"><span class="omni-dot omni-dot-warn"></span>Triggered</span>
      </div>
      <button type="button" class="omni-icon-btn omni-alert-close" aria-label="Dismiss alert" title="Dismiss">${omniIcon('close', 12)}</button>
    </div>
    <div class="omni-alert-popup-body">
      <div class="omni-alert-desc">
        Price ${directionText} <strong class="omni-num">${alert.targetPrice.toFixed(5)}</strong>
      </div>
      <div class="omni-alert-details">
        <span>Fill <strong class="omni-num">${currentPrice.toFixed(5)}</strong></span>
        <span class="omni-num">${new Date().toLocaleTimeString()}</span>
      </div>
    </div>
    <div class="omni-alert-popup-foot">
      <button type="button" class="omni-btn omni-btn-ghost omni-btn-xs omni-alert-btn-replay">${omniIcon('volume', 11)} Replay</button>
      <button type="button" class="omni-btn omni-btn-secondary omni-btn-xs omni-alert-btn-restart">Restart</button>
      <button type="button" class="omni-btn omni-btn-secondary omni-btn-xs omni-alert-btn-edit">Edit</button>
      <button type="button" class="omni-btn omni-btn-primary omni-btn-xs omni-alert-btn-dismiss">Dismiss</button>
    </div>
  `;

  popup.querySelector('.omni-alert-close')?.addEventListener('click', () => popup.remove());
  popup.querySelector('.omni-alert-btn-dismiss')?.addEventListener('click', () => popup.remove());

  popup.querySelector('.omni-alert-btn-replay')?.addEventListener('click', () => {
    playOmniAlertSound();
  });

  popup.querySelector('.omni-alert-btn-restart')?.addEventListener('click', () => {
    restartAlert(alert.id);
    toast?.(`Alert restarted for ${alert.symbol}`);
    popup.remove();
  });

  popup.querySelector('.omni-alert-btn-edit')?.addEventListener('click', () => {
    popup.remove();
    if (workspace) {
      openAlertEditPrompt(alert, workspace, toast);
    }
  });

  document.body.appendChild(popup);

  // Auto-dismiss after 5 seconds if automatically hide toasts is on (standard default), else 30s
  const alSettings = getAlertsSettings();
  const hideMs = alSettings.autoHideToasts !== false ? 5000 : 30000;
  setTimeout(() => {
    if (popup.parentElement) popup.remove();
  }, hideMs);
}

/**
 * Open single alert price editor dialog.
 */
export function openAlertEditPrompt(
  alert: PriceAlert,
  workspace: VelaWorkspace,
  toast?: (msg: string) => void,
): void {
  const modal = document.createElement('div');
  modal.className = 'omni-overlay';
  const card = document.createElement('div');
  card.className = 'omni-dialog';
  card.style.width = 'min(360px, 94vw)';

  card.innerHTML = `
    <div class="omni-dialog-head">
      <div class="omni-dialog-head-text">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('bell', 14)}</span>
        <div>
          <h2 id="omni-alert-edit-title" class="omni-dialog-title">Edit Alert</h2>
          <p class="omni-dialog-sub">${escapeHtml(alert.symbol)}</p>
        </div>
      </div>
      <button type="button" class="omni-dialog-close btn-cancel" aria-label="Close">${omniIcon('close', 14)}</button>
    </div>
    <div class="omni-dialog-body">
      <div class="omni-field">
        <label for="omni-edit-price-val" class="omni-field-label">Target price</label>
        <input type="number" step="0.00001" id="omni-edit-price-val" class="omni-input omni-num" value="${alert.targetPrice.toFixed(5)}" style="width: 100%;" />
      </div>
      <div class="omni-edit-error" role="alert" style="font-size: 11px; color: var(--omni-neg);"></div>
    </div>
    <div class="omni-dialog-foot">
      <button type="button" class="omni-btn omni-btn-danger omni-btn-sm btn-del">Remove</button>
      <div style="display: flex; gap: 8px;">
        <button type="button" class="omni-btn omni-btn-secondary btn-cancel">Cancel</button>
        <button type="button" class="omni-btn omni-btn-primary btn-save">Save</button>
      </div>
    </div>
  `;

  modal.appendChild(card);
  document.body.appendChild(modal);

  const input = card.querySelector('#omni-edit-price-val') as HTMLInputElement;
  const errEl = card.querySelector('.omni-edit-error') as HTMLElement;
  const close = attachModalLifecycle({
    id: 'omni-alert-edit-modal',
    overlay: modal,
    dialog: card,
    titleId: 'omni-alert-edit-title',
    initialFocus: input,
  });

  modal.querySelectorAll('.btn-cancel').forEach((b) => b.addEventListener('click', close));

  card.querySelector('.btn-del')?.addEventListener('click', () => {
    removeAlert(alert.id, workspace);
    toast?.(`Alert for ${alert.symbol} removed`);
    close();
  });

  card.querySelector('.btn-save')?.addEventListener('click', () => {
    const newPrice = parseFloat(input.value);
    if (!Number.isFinite(newPrice) || newPrice <= 0) {
      errEl.textContent = 'Please enter a valid positive price.';
      input.focus();
      return;
    }
    updateAlertPrice(alert.id, newPrice);
    if (alert.drawingId) {
      workspace.cells().forEach((cell) => {
        try {
          cell.chart.drawings.update(alert.drawingId!, {
            anchors: [{ time: Date.now(), price: newPrice }],
            text: {
              value: `⏰ ${alert.symbol} (${newPrice.toFixed(5)})`,
              color: alert.textColor || alert.lineColor || '#22d3a5',
              size: 'small',
              hAlign: 'right',
              vAlign: 'center',
              place: 'end',
              side: 'above',
            },
          });
        } catch {
          /* ignore */
        }
      });
    }
    toast?.(`Alert updated to ${newPrice.toFixed(5)}`);
    close();
  });
}

/**
 * Check price against all registered alerts with genuine transition detection.
 */
export function checkPriceAlerts(
  symbol: string,
  currentPrice: number,
  toast: (msg: string) => void,
  workspace?: VelaWorkspace,
): void {
  if (!currentPrice || isNaN(currentPrice) || currentPrice <= 0) return;
  const cleanSym = symbol.toUpperCase().replace(/[\/\s_-]/g, '');
  const prevPrice = symbolLastPrices.get(cleanSym);
  symbolLastPrices.set(cleanSym, currentPrice);

  if (prevPrice === undefined) {
    // First price tick observed for this symbol: record it to arm future crossings
    return;
  }

  const alerts = getAlerts();
  let changed = false;

  for (const alert of alerts) {
    if (alert.triggered) continue;
    if (alert.symbol !== cleanSym) continue;

    // Crossing logic:
    // Crossed above: prevPrice < alert.targetPrice && currentPrice >= alert.targetPrice
    // Crossed below: prevPrice > alert.targetPrice && currentPrice <= alert.targetPrice
    // Also trigger if price brackets the target ((prev - target) * (cur - target) <= 0)
    const crossedAbove = prevPrice < alert.targetPrice && currentPrice >= alert.targetPrice;
    const crossedBelow = prevPrice > alert.targetPrice && currentPrice <= alert.targetPrice;
    const bracketed =
      (prevPrice - alert.targetPrice) * (currentPrice - alert.targetPrice) <= 0 &&
      prevPrice !== currentPrice;

    const hit =
      (alert.direction === 'above' && crossedAbove) ||
      (alert.direction === 'below' && crossedBelow) ||
      bracketed;

    if (hit) {
      alert.triggered = true;
      changed = true;

      // Show Alert Trigger Modal with sound
      showOmniAlertPopup(alert, currentPrice, workspace, toast);

      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(`Price Alert: ${alert.symbol}`, {
          body: `Price reached ${alert.targetPrice.toFixed(5)} (${alert.direction})`,
        });
      }
    }
  }

  if (changed) {
    saveAlerts(alerts);
  }
}

/**
 * Wire chart events to listen for drawing edits (when user drags an alert hline)
 * and selection (showing interactive alert button/pill on the chart).
 */
export function wireCellAlerts(
  cell: any,
  toast: (msg: string) => void,
  workspace?: VelaWorkspace,
): void {
  const chart = cell.chart;
  if (!chart || (cell as any)._alertsWired) return;
  (cell as any)._alertsWired = true;

  let dragDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  // 1. Draggable Alert Line Update
  chart.on('drawing:edited', ({ id }: { id: string }) => {
    const alerts = getAlerts();
    const alert = alerts.find((a) => a.drawingId === id);
    if (!alert) return;

    const all = chart.drawings.all();
    const drawing = all.find((d: any) => d.id === id);
    if (drawing) {
      let changed = false;
      if (drawing.text?.color && drawing.text.color !== alert.textColor) {
        alert.textColor = drawing.text.color;
        changed = true;
      }
      if (drawing.style?.lineColor && drawing.style.lineColor !== alert.lineColor) {
        alert.lineColor = drawing.style.lineColor;
        changed = true;
      }
      if (drawing.anchors && drawing.anchors[0]) {
        const newPrice = drawing.anchors[0].price;
        const curPrice = symbolLastPrices.get(alert.symbol);
        if (Math.abs(newPrice - alert.targetPrice) > 1e-9) {
          alert.targetPrice = newPrice;
          alert.triggered = false;
          if (curPrice !== undefined) {
            alert.direction = newPrice >= curPrice ? 'above' : 'below';
          }
          changed = true;

          if (dragDebounceTimer !== null) {
            clearTimeout(dragDebounceTimer);
          }
          dragDebounceTimer = setTimeout(() => {
            dragDebounceTimer = null;
            // Re-read current alert list so deleted alerts are never resurrected!
            const latestList = getAlerts();
            const latestAlert = latestList.find((a) => a.id === alert.id);
            if (!latestAlert) return;
            latestAlert.targetPrice = newPrice;
            latestAlert.triggered = false;
            const latestCur = symbolLastPrices.get(latestAlert.symbol);
            if (latestCur !== undefined) {
              latestAlert.direction = newPrice >= latestCur ? 'above' : 'below';
            }
            if (drawing.text?.color) latestAlert.textColor = drawing.text.color;
            if (drawing.style?.lineColor) latestAlert.lineColor = drawing.style.lineColor;
            saveAlerts(latestList);
            try {
              chart.drawings.update(id, {
                style: { lineColor: latestAlert.lineColor || drawing.style?.lineColor || '#22d3a5', lineWidth: drawing.style?.lineWidth ?? 1, lineStyle: drawing.style?.lineStyle ?? 'dotted' },
                text: {
                  value: `⏰ ${latestAlert.symbol} (${newPrice.toFixed(5)})`,
                  color: latestAlert.textColor || latestAlert.lineColor || '#22d3a5',
                  size: drawing.text?.size ?? 'small',
                  hAlign: 'right',
                  vAlign: 'center',
                  place: 'end',
                  side: 'above',
                },
              });
            } catch {
              /* ignore */
            }
            toast(`🔔 Alert adjusted to ${newPrice.toFixed(5)}`);
          }, 250);
        }
      }
      if (changed && dragDebounceTimer === null) {
        saveAlerts(alerts);
      }
    }
  });

  // 2. Alert Line Removed
  chart.on('drawing:removed', ({ id }: { id: string }) => {
    const alerts = getAlerts();
    const alert = alerts.find((a) => a.drawingId === id);
    if (alert) {
      removeAlert(alert.id);
      toast(`Alert for ${alert.symbol} removed`);
      removeFloatingAlertPill(cell.host);
    }
  });

  // 3. Alert Line Selection -> Show Interactive Action Pill/Button on line
  chart.on('drawing:selected', ({ id }: { id: string | null }) => {
    if (!id) {
      removeFloatingAlertPill(cell.host);
      return;
    }
    const alerts = getAlerts();
    const alert = alerts.find((a) => a.drawingId === id);
    if (alert) {
      showFloatingAlertPill(cell, alert, workspace, toast);
    } else {
      removeFloatingAlertPill(cell.host);
    }
  });
}

function removeFloatingAlertPill(host: HTMLElement): void {
  host.querySelectorAll('.omni-alert-inline-pill').forEach((el) => el.remove());
}

function showFloatingAlertPill(
  cell: any,
  alert: PriceAlert,
  workspace?: VelaWorkspace,
  toast?: (msg: string) => void,
): void {
  const host = cell.host as HTMLElement;
  if (!host) return;
  removeFloatingAlertPill(host);

  const pill = document.createElement('div');
  pill.className = 'omni-alert-inline-pill';
  pill.innerHTML = `
    <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('bell', 12)}</span>
    <span class="omni-pill-text omni-num">${escapeHtml(alert.symbol)} ${alert.targetPrice.toFixed(5)}</span>
    <button type="button" class="omni-pill-btn omni-pill-edit" aria-label="Edit Alert Price" title="Edit Price">${omniIcon('edit', 11)}</button>
    <button type="button" class="omni-pill-btn omni-pill-del" aria-label="Remove Alert" title="Remove Alert">${omniIcon('close', 11)}</button>
  `;

  pill.querySelector('.omni-pill-edit')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (workspace) openAlertEditPrompt(alert, workspace, toast);
  });

  pill.querySelector('.omni-pill-del')?.addEventListener('click', (e) => {
    e.stopPropagation();
    removeAlert(alert.id, workspace);
    toast?.(`Alert removed`);
    pill.remove();
  });

  host.appendChild(pill);
}

/**
 * Open interactive Alert Management Modal.
 */
export function openManageAlertsModal(
  workspace: VelaWorkspace,
  toast: (msg: string) => void,
): void {
  const modal = document.createElement('div');
  modal.className = 'omni-overlay omni-modal';
  const card = document.createElement('div');
  card.className = 'omni-dialog';
  card.style.width = 'min(520px, 94vw)';
  modal.appendChild(card);
  document.body.appendChild(modal);

  const close = attachModalLifecycle({
    id: 'vela-alerts-modal',
    overlay: modal,
    dialog: card,
    titleId: 'omni-alerts-modal-title',
  });

  let clearConfirmArmed = false;

  const renderContent = () => {
    const alerts = getAlerts();

    const rowsHtml =
      alerts.length === 0
        ? `<div class="omni-empty" style="min-height: 120px;">
            <div class="omni-empty-icon">${omniIcon('bell', 18)}</div>
            <div class="omni-empty-title">No active alerts</div>
            <div class="omni-empty-sub">Right-click any chart or press <kbd class="omni-tag omni-num">Alt+A</kbd> to place an alert.</div>
          </div>`
        : `<div class="omni-rows">` + alerts
            .map((alert) => {
              const dotCls = alert.triggered ? 'omni-dot-muted' : 'omni-dot-warn';
              const statusText = alert.triggered ? 'Triggered' : 'Active';
              const safeId = escapeHtml(alert.id);
              return `
              <div class="omni-row alert-item-row" data-id="${safeId}" style="padding: 8px 0;">
                <div style="display:flex; align-items:center; gap:8px;">
                  <strong style="font-size:12.5px; font-weight:600; color:var(--omni-fg-bright);">${escapeHtml(alert.symbol)}</strong>
                  <span class="omni-tag"><span class="omni-dot ${dotCls}"></span>${statusText}</span>
                </div>
                <div style="display:flex; align-items:center; gap:6px;">
                  <input type="number" step="0.00001" class="omni-input omni-num alert-price-input" aria-label="Target price for ${escapeHtml(alert.symbol)}" value="${alert.targetPrice.toFixed(5)}" style="width:116px; height: 26px;" />
                  <button type="button" class="omni-btn omni-btn-secondary omni-btn-xs btn-save-price" title="Update Price">Save</button>
                  <button type="button" class="omni-icon-btn btn-del-alert" aria-label="Delete alert" title="Delete Alert">${omniIcon('close', 12)}</button>
                </div>
              </div>
            `;
            })
            .join('') + `</div>`;

    card.innerHTML = `
      <div class="omni-dialog-head">
        <div class="omni-dialog-head-text">
          <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('bell', 15)}</span>
          <h2 id="omni-alerts-modal-title" class="omni-dialog-title">Alerts</h2>
        </div>
        <button type="button" class="omni-dialog-close btn-close" aria-label="Close alerts dialog">${omniIcon('close', 14)}</button>
      </div>

      <div class="omni-dialog-body" style="padding: 8px 18px; max-height: 360px;">
        <div class="omni-alerts-error" role="alert" style="font-size:11.5px; color:var(--omni-neg);"></div>
        ${rowsHtml}
      </div>

      <div class="omni-dialog-foot">
        <button type="button" class="omni-btn omni-btn-ghost omni-btn-sm btn-test-sound">${omniIcon('volume', 12)} Test sound</button>
        <div style="display:flex; gap:8px; align-items:center;">
          ${
            clearConfirmArmed
              ? `<span style="font-size:11px; color:var(--omni-neg);">Clear all?</span>
                 <button type="button" class="omni-btn omni-btn-danger-solid omni-btn-xs btn-confirm-clear-all">Yes</button>
                 <button type="button" class="omni-btn omni-btn-ghost omni-btn-xs btn-abort-clear-all">No</button>`
              : `<button type="button" class="omni-btn omni-btn-ghost omni-btn-sm btn-clear-all" style="color:var(--omni-fg-muted);">Clear all</button>`
          }
          <button type="button" class="omni-btn omni-btn-primary btn-close">Done</button>
        </div>
      </div>
    `;

    const errEl = card.querySelector('.omni-alerts-error') as HTMLElement;

    card.querySelector('.btn-test-sound')?.addEventListener('click', () => {
      playOmniAlertSound();
      toast('Playing alert sound...');
    });

    card.querySelectorAll('.alert-item-row').forEach((row) => {
      const id = row.getAttribute('data-id');
      const input = row.querySelector('.alert-price-input') as HTMLInputElement;
      const saveBtn = row.querySelector('.btn-save-price') as HTMLButtonElement;
      const delBtn = row.querySelector('.btn-del-alert') as HTMLButtonElement;

      saveBtn.addEventListener('click', () => {
        const newPrice = parseFloat(input.value);
        if (!Number.isFinite(newPrice) || newPrice <= 0) {
          errEl.textContent = 'Please enter a valid positive price.';
          input.focus();
          return;
        }
        errEl.textContent = '';
        if (id) {
          updateAlertPrice(id, newPrice);
          const alert = getAlerts().find((a) => a.id === id);
          if (alert?.drawingId) {
            workspace.cells().forEach((cell) => {
              try {
                cell.chart.drawings.update(alert.drawingId!, {
                  anchors: [{ time: Date.now(), price: newPrice }],
                  style: { lineColor: alert.lineColor || '#22d3a5', lineWidth: 1, lineStyle: 'dotted' },
                  text: {
                    value: `⏰ ${alert.symbol} (${newPrice.toFixed(5)})`,
                    color: alert.textColor || alert.lineColor || '#22d3a5',
                    size: 'small',
                    hAlign: 'right',
                    vAlign: 'center',
                    place: 'end',
                    side: 'above',
                  },
                });
              } catch {
                /* ignore */
              }
            });
          }
          toast(`Alert updated to ${newPrice.toFixed(5)}`);
          renderContent();
        }
      });

      delBtn.addEventListener('click', () => {
        if (id) {
          removeAlert(id, workspace);
          toast('Alert removed.');
          renderContent();
        }
      });
    });

    card.querySelector('.btn-clear-all')?.addEventListener('click', () => {
      clearConfirmArmed = true;
      renderContent();
    });
    card.querySelector('.btn-abort-clear-all')?.addEventListener('click', () => {
      clearConfirmArmed = false;
      renderContent();
    });
    card.querySelector('.btn-confirm-clear-all')?.addEventListener('click', () => {
      clearConfirmArmed = false;
      const all = getAlerts();
      all.forEach((a) => removeAlert(a.id, workspace));
      toast('All alerts cleared.');
      renderContent();
    });

    card.querySelectorAll('.btn-close').forEach((b) => b.addEventListener('click', close));
  };

  renderContent();
}

/**
 * Initialize global wiring for Chart Settings alerts integration.
 */
export function initAlertsWorkspaceWiring(workspace: VelaWorkspace): void {
  // 1. Color update handler
  (window as any).__velaSetAlertLineColor = (color: string) => {
    const alerts = getAlerts();
    workspace.cells().forEach((cell) => {
      alerts.forEach((a) => {
        if (a.drawingId) {
          try {
            cell.chart.drawings.update(a.drawingId, {
              style: { lineColor: color, lineWidth: 1, lineStyle: 'dotted' },
              text: {
                value: `⏰ ${a.symbol} (${a.targetPrice.toFixed(5)})`,
                color: color,
                size: 'small',
                hAlign: 'right',
                vAlign: 'center',
                place: 'end',
                side: 'above',
              },
            });
          } catch {}
        }
      });
    });
  };

  // 2. Visibility toggle handler (don't overwrite drawingId across multiple cells without saving)
  (window as any).__velaSetAlertLinesVisible = (visible: boolean) => {
    const alerts = getAlerts();
    const cells = workspace.cells();
    let changed = false;
    cells.forEach((cell, idx) => {
      alerts.forEach((a) => {
        if (a.drawingId) {
          try {
            if (visible) {
              const all = cell.chart.drawings.all();
              const existing = all.find((d: any) => d.id === a.drawingId);
              if (!existing) {
                const d = createOmniAlertDrawing(cell.chart, a.symbol, a.targetPrice);
                if (d && idx === 0) {
                  a.drawingId = d.id;
                  changed = true;
                }
              }
            } else {
              cell.chart.drawings.remove(a.drawingId);
            }
          } catch {}
        }
      });
    });
    if (changed) saveAlerts(alerts);
  };

  // 3. Filter active alerts handler (prevent duplicate drawings)
  (window as any).__velaFilterActiveAlerts = (onlyActive: boolean) => {
    const alerts = getAlerts();
    const cells = workspace.cells();
    let changed = false;
    cells.forEach((cell, idx) => {
      alerts.forEach((a) => {
        if (a.drawingId && a.triggered) {
          try {
            if (onlyActive) {
              cell.chart.drawings.remove(a.drawingId);
            } else {
              const all = cell.chart.drawings.all();
              const existing = all.find((d: any) => d.id === a.drawingId);
              if (!existing) {
                const d = createOmniAlertDrawing(cell.chart, a.symbol, a.targetPrice);
                if (d && idx === 0) {
                  a.drawingId = d.id;
                  changed = true;
                }
              }
            }
          } catch {}
        }
      });
    });
    if (changed) saveAlerts(alerts);
  };

  // 4. Sound preview helpers
  (window as any).__playAlertSoundPreview = (volPercent: number) => {
    playOmniAlertSound(undefined, volPercent / 100);
  };

  (window as any).__playExecutionSoundPreview = (soundType: string, volPercent: number) => {
    playExecutionSound(soundType, volPercent / 100);
  };

  // Listen to external settings update event
  window.addEventListener('vela:alerts-settings-updated', (e: any) => {
    const al = e.detail;
    if (!al) return;
    if (typeof al.alertLineColor === 'string') {
      (window as any).__velaSetAlertLineColor?.(al.alertLineColor);
    }
    if (typeof al.alertLines === 'boolean') {
      (window as any).__velaSetAlertLinesVisible?.(al.alertLines);
    }
    if (typeof al.onlyActiveAlerts === 'boolean') {
      (window as any).__velaFilterActiveAlerts?.(al.onlyActiveAlerts);
    }
  });
}
