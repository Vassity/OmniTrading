import { registerSidePanel, registerIcon } from '@luxalgo/vela';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { escapeHtml } from './utils/html';
import { inferPriceDigits, normalizeSymbol } from './utils/symbol';
import {
  isPlainObject,
  readJsonStorage,
  readStringStorage,
  writeJsonStorage,
  writeStringStorage,
} from './utils/storage';
import { attachModalLifecycle } from './ui/modal';
import { omniIcon } from './ui/icons';

const WATCHLIST_STORAGE_KEY = 'omni-watchlist-v1';
const WATCHLIST_OPTIONS_KEY = 'omni-watchlist-options';

export interface WatchlistOptions {
  showChange: boolean;
  showPrice: boolean;
  abbreviate: boolean;
}

export interface WatchlistItem {
  id: string;
  type: 'symbol' | 'section';
  value: string; // e.g. "EURUSD" or "Forex Majors"
}

const DEFAULT_OPTIONS: WatchlistOptions = {
  showChange: true,
  showPrice: true,
  abbreviate: false,
};

const DEFAULT_ITEMS: WatchlistItem[] = [
  { id: 'sec-crypto', type: 'section', value: 'Crypto & Digital Assets' },
  { id: 'btcusdt', type: 'symbol', value: 'BTCUSDT' },
  { id: 'ethusdt', type: 'symbol', value: 'ETHUSDT' },
  { id: 'solusdt', type: 'symbol', value: 'SOLUSDT' },
  { id: 'sec-forex', type: 'section', value: 'Major Currencies' },
  { id: 'eurusd', type: 'symbol', value: 'EURUSD' },
  { id: 'gbpusd', type: 'symbol', value: 'GBPUSD' },
  { id: 'usdjpy', type: 'symbol', value: 'USDJPY' },
  { id: 'sec-commodities', type: 'section', value: 'Commodities & Metals' },
  { id: 'xauusd', type: 'symbol', value: 'XAUUSD' },
  { id: 'usoil', type: 'symbol', value: 'USOIL' },
];

function isWatchlistItemArray(value: unknown): value is WatchlistItem[] {
  return (
    Array.isArray(value) &&
    value.every(
      (it) =>
        isPlainObject(it) &&
        typeof it.id === 'string' &&
        (it.type === 'symbol' || it.type === 'section') &&
        typeof it.value === 'string',
    )
  );
}

function makeWatchlistId(prefix: string, seed?: string): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanSeed = seed ? normalizeSymbol(seed).toLowerCase() : '';
  return cleanSeed ? `${prefix}-${cleanSeed}-${suffix}` : `${prefix}-${suffix}`;
}

export function getWatchlistItems(): WatchlistItem[] {
  const parsed = readJsonStorage<unknown>(WATCHLIST_STORAGE_KEY, null);
  if (parsed === null) return [...DEFAULT_ITEMS];
  if (Array.isArray(parsed) && parsed.every((it) => typeof it === 'string')) {
    const seen = new Map<string, number>();
    return (parsed as string[])
      .map((raw) => normalizeSymbol(raw))
      .filter(Boolean)
      .map((sym) => {
        const count = (seen.get(sym) || 0) + 1;
        seen.set(sym, count);
        return {
          id: count === 1 ? `sym-${sym}` : makeWatchlistId('sym', sym),
          type: 'symbol' as const,
          value: sym,
        };
      });
  }
  if (isWatchlistItemArray(parsed)) {
    return parsed.map((it) => ({
      ...it,
      value: it.type === 'symbol' ? normalizeSymbol(it.value) : it.value.trim(),
    }));
  }
  return [...DEFAULT_ITEMS];
}

export function saveWatchlistItems(items: WatchlistItem[]): void {
  writeJsonStorage(WATCHLIST_STORAGE_KEY, items);
}

export function getWatchlistOptions(): WatchlistOptions {
  const parsed = readJsonStorage<unknown>(WATCHLIST_OPTIONS_KEY, null);
  if (isPlainObject(parsed)) {
    return {
      showChange: typeof parsed.showChange === 'boolean' ? parsed.showChange : DEFAULT_OPTIONS.showChange,
      showPrice: typeof parsed.showPrice === 'boolean' ? parsed.showPrice : DEFAULT_OPTIONS.showPrice,
      abbreviate: typeof parsed.abbreviate === 'boolean' ? parsed.abbreviate : DEFAULT_OPTIONS.abbreviate,
    };
  }
  return { ...DEFAULT_OPTIONS };
}

export function saveWatchlistOptions(options: WatchlistOptions): void {
  writeJsonStorage(WATCHLIST_OPTIONS_KEY, options);
}

function clampWatchlistWidth(raw: string | number | null): number {
  const parsed = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 300;
  return Math.max(200, Math.min(700, Math.round(parsed)));
}

function safeCssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function formatSymbol(sym: string, abbreviate: boolean): string {
  if (abbreviate && sym.length === 6) {
    return `${sym.slice(0, 3)}/${sym.slice(3)}`;
  }
  return sym;
}

export class WatchlistManager {
  private dockEl: HTMLElement | null = null;
  private headerHandle: any = null;
  public isOpen = false;
  private options: WatchlistOptions = getWatchlistOptions();
  private priceCache: Map<string, { price: number; change?: number }> = new Map();
  private contextMenuEl: HTMLElement | null = null;
  private docAbort: AbortController | null = null;
  private resizerAbort: AbortController | null = null;
  private resizeRafId: number | null = null;
  private initialized = false;

  constructor(private readonly getWorkspace: () => VelaWorkspace | null) {}

  init(): void {
    // Register custom 16x16 line SVG icon matching Vela's native icon geometry
    if (!this.initialized) {
      this.initialized = true;
      registerIcon(
        'watchlist',
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><line x1="5.5" y1="4" x2="14" y2="4"/><line x1="5.5" y1="8" x2="14" y2="8"/><line x1="5.5" y1="12" x2="14" y2="12"/><circle cx="2" cy="4" r="1" fill="currentColor"/><circle cx="2" cy="8" r="1" fill="currentColor"/><circle cx="2" cy="12" r="1" fill="currentColor"/></svg>'
      );

      const savedWidth = clampWatchlistWidth(readStringStorage('omni-watchlist-width', '300'));

      // Register Watchlist as official native Vela docked side panel
      registerSidePanel({
        id: 'vela.watchlist',
        title: 'Watchlist',
        icon: 'watchlist',
        order: 15,
        width: savedWidth,
        minWidth: 200,
        maxWidth: 700,
        resizable: true,
        placement: 'column',
        header: 'none',
        mount: (_ctx, body, header) => {
          this.mountTo(body, header);
          return {
            onChart: () => this.render(),
            onOpen: () => {
              this.isOpen = true;
              this.applyPersistedWidth();
              this.render();
            },
            destroy: () => {
              this.isOpen = false;
              this.unmount();
            },
          };
        },
      });
    }

    this.docAbort?.abort();
    const ac = new AbortController();
    this.docAbort = ac;

    document.addEventListener(
      'click',
      (e: MouseEvent) => {
        this.closeContextMenu();
        const target = e.target as HTMLElement | null;
        if (!target?.closest('.vw-opt-dropdown')) {
          const optMenu = this.dockEl?.querySelector('.vw-opt-menu') as HTMLElement | null;
          if (optMenu && optMenu.style.display !== 'none' && optMenu.style.display !== '') {
            optMenu.style.display = 'none';
          }
        }
      },
      { signal: ac.signal },
    );

    document.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          this.closeContextMenu();
        }
      },
      { signal: ac.signal },
    );
  }

  mountTo(body: HTMLElement, header: any): void {
    this.dockEl = body;
    this.headerHandle = header;
    this.isOpen = true;
    body.classList.add('vw-dock-body');
    body.style.cssText = 'height: 100%; display: flex; flex-direction: column; overflow: hidden; background: var(--omni-bg-surface, var(--vela-surface, #111216)); font-family: var(--omni-font, inherit); color: var(--omni-fg, #d1d4dc); position: relative;';
    this.applyPersistedWidth();
    this.render();
  }

  private applyPersistedWidth(): void {
    const w = clampWatchlistWidth(readStringStorage('omni-watchlist-width', '300'));
    const panel = this.dockEl?.closest('.vela-panel') as HTMLElement | null;
    if (panel) {
      panel.style.setProperty('--vela-panel-w', `${w}px`);
      panel.style.width = `${w}px`;
    }
  }

  private scheduleResizeEvent(): void {
    if (this.resizeRafId !== null) return;
    this.resizeRafId = requestAnimationFrame(() => {
      this.resizeRafId = null;
      window.dispatchEvent(new Event('resize'));
    });
  }

  private setupResizer(body: HTMLElement): void {
    this.resizerAbort?.abort();
    const ac = new AbortController();
    this.resizerAbort = ac;

    body.querySelector('.vw-resizer')?.remove();
    const resizer = document.createElement('div');
    resizer.className = 'vw-resizer';
    resizer.title = 'Drag to resize watchlist';

    let startX = 0;
    let startW = 0;
    let isDragging = false;

    const onStart = (clientX: number, pointerId?: number) => {
      const panel = body.closest('.vela-panel') as HTMLElement | null;
      if (!panel) return;
      isDragging = true;
      startX = clientX;
      startW = panel.getBoundingClientRect().width;
      if (pointerId != null) {
        try { resizer.setPointerCapture(pointerId); } catch {}
      }
      resizer.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    };

    const onMove = (clientX: number) => {
      if (!isDragging) return;
      const panel = body.closest('.vela-panel') as HTMLElement | null;
      if (!panel) return;
      const delta = startX - clientX;
      const newWidth = clampWatchlistWidth(startW + delta);
      panel.style.setProperty('--vela-panel-w', `${newWidth}px`);
      panel.style.width = `${newWidth}px`;
      writeStringStorage('omni-watchlist-width', String(newWidth));
      this.scheduleResizeEvent();
    };

    const onEnd = (pointerId?: number) => {
      if (!isDragging) return;
      isDragging = false;
      if (pointerId != null) {
        try { resizer.releasePointerCapture(pointerId); } catch {}
      }
      resizer.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.dispatchEvent(new Event('resize'));
    };

    resizer.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.button !== 0) return;
        onStart(e.clientX, e.pointerId);
        e.preventDefault();
        e.stopPropagation();
      },
      { signal: ac.signal },
    );

    resizer.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (!isDragging) return;
        onMove(e.clientX);
        e.preventDefault();
      },
      { signal: ac.signal },
    );

    resizer.addEventListener('pointerup', (e: PointerEvent) => onEnd(e.pointerId), { signal: ac.signal });
    resizer.addEventListener('pointercancel', (e: PointerEvent) => onEnd(e.pointerId), { signal: ac.signal });

    window.addEventListener(
      'mousemove',
      (e: MouseEvent) => {
        if (isDragging) onMove(e.clientX);
      },
      { capture: true, signal: ac.signal },
    );
    window.addEventListener(
      'mouseup',
      () => {
        if (isDragging) onEnd();
      },
      { capture: true, signal: ac.signal },
    );
    window.addEventListener('blur', () => onEnd(), { signal: ac.signal });

    body.appendChild(resizer);
  }

  unmount(): void {
    this.resizerAbort?.abort();
    this.resizerAbort = null;
    if (this.resizeRafId !== null) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    this.closeContextMenu();
    this.dockEl = null;
    this.headerHandle = null;
    this.isOpen = false;
  }

  destroy(): void {
    this.docAbort?.abort();
    this.docAbort = null;
    this.unmount();
  }

  toggle(): void {
    const ws = this.getWorkspace();
    if (ws) {
      const dock = (ws as any).dock;
      if (dock && typeof dock.toggle === 'function') {
        dock.toggle('vela.watchlist');
        return;
      }
      const ctx = (ws as any).context?.();
      if (ctx && typeof ctx.togglePanel === 'function') {
        ctx.togglePanel('vela.watchlist');
        return;
      }
    }

    if (this.isOpen && this.headerHandle) {
      this.headerHandle.close();
      this.isOpen = false;
      return;
    }

    const btn = document.querySelector(
      '[data-panel-id="vela.watchlist"], [data-sidebar-id="vela.watchlist"], [data-id="vela.watchlist"], button[aria-label*="Watchlist"]'
    ) as HTMLButtonElement | null;
    btn?.click();
  }

  close(): void {
    if (this.headerHandle) {
      this.headerHandle.close();
    }
    this.isOpen = false;
  }

  updatePrice(symbol: string, price: number, changePercent?: number): void {
    const clean = normalizeSymbol(symbol);
    if (!clean || !Number.isFinite(price) || price <= 0) return;
    const prev = this.priceCache.get(clean);
    const nextChange = Number.isFinite(changePercent) ? changePercent : prev?.change;
    this.priceCache.set(clean, { price, change: nextChange });

    if (!this.dockEl || !this.isOpen) return;
    const row = this.dockEl.querySelector(`.vw-row[data-symbol="${safeCssEscape(clean)}"]`);
    if (row) {
      const priceEl = row.querySelector('.vcol-price-val') as HTMLElement | null;
      if (priceEl) priceEl.textContent = price.toFixed(inferPriceDigits(clean, price));
      const chgEl = row.querySelector('.vcol-chg-val') as HTMLElement | null;
      if (chgEl && nextChange !== undefined && Number.isFinite(nextChange)) {
        chgEl.textContent = `${nextChange >= 0 ? '+' : ''}${nextChange.toFixed(2)}%`;
        chgEl.className = `vcol-chg-val ${nextChange >= 0 ? 'bull' : 'bear'}`;
        chgEl.style.color = nextChange >= 0 ? 'var(--omni-pos, #10b981)' : 'var(--omni-neg, #ef4444)';
      }
    }
  }

  private openTextInputModal(opts: {
    title: string;
    label: string;
    placeholder: string;
    initialValue?: string;
    submitLabel: string;
    onSubmit: (value: string) => void;
  }): void {
    const overlay = document.createElement('div');
    overlay.className = 'omni-overlay omni-modal';
    overlay.style.zIndex = '10000';

    const dialog = document.createElement('div');
    dialog.className = 'omni-dialog';
    dialog.style.width = 'min(360px, 94vw)';

    const titleId = 'vw-prompt-title';
    const inputId = 'vw-prompt-input';
    dialog.innerHTML = `
      <div class="omni-dialog-head">
        <div class="omni-dialog-head-text">
          <h3 id="${titleId}" class="omni-dialog-title">${escapeHtml(opts.title)}</h3>
        </div>
        <button type="button" class="omni-dialog-close vw-prompt-cancel-x" aria-label="Close">${omniIcon('close', 13)}</button>
      </div>
      <div class="omni-dialog-body" style="gap:6px;">
        <label for="${inputId}" class="omni-field-label">${escapeHtml(opts.label)}</label>
        <input id="${inputId}" type="text" class="omni-input" placeholder="${escapeHtml(opts.placeholder)}" style="width:100%;" />
        <div class="vw-prompt-error" style="min-height:15px;font-size:11px;color:var(--omni-neg,#ef4444);"></div>
      </div>
      <div class="omni-dialog-foot omni-dialog-foot-end">
        <button type="button" class="omni-btn omni-btn-secondary omni-btn-sm vw-prompt-cancel">Cancel</button>
        <button type="button" class="omni-btn omni-btn-primary omni-btn-sm vw-prompt-submit">${escapeHtml(opts.submitLabel)}</button>
      </div>
    `;
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const input = dialog.querySelector(`#${inputId}`) as HTMLInputElement;
    const errorEl = dialog.querySelector('.vw-prompt-error') as HTMLElement;
    input.value = opts.initialValue || '';

    const close = attachModalLifecycle({
      id: 'vw-text-prompt-modal',
      overlay,
      dialog,
      titleId,
      initialFocus: input,
    });

    const commit = () => {
      const val = input.value.trim();
      if (!val) {
        errorEl.textContent = 'Please enter a value.';
        input.focus();
        return;
      }
      close();
      opts.onSubmit(val);
    };

    dialog.querySelector('.vw-prompt-cancel-x')?.addEventListener('click', close);
    dialog.querySelector('.vw-prompt-cancel')?.addEventListener('click', close);
    dialog.querySelector('.vw-prompt-submit')?.addEventListener('click', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      }
    });
  }

  private closeContextMenu(): void {
    this.contextMenuEl?.remove();
    this.contextMenuEl = null;
  }

  private openContextMenu(e: MouseEvent, item: WatchlistItem, index: number): void {
    e.preventDefault();
    e.stopPropagation();
    this.closeContextMenu();

    const menu = document.createElement('div');
    menu.className = 'vw-context-menu omni-menu';
    menu.setAttribute('role', 'menu');
    menu.style.cssText = `
      top: ${Math.min(window.innerHeight - 220, Math.max(8, e.clientY))}px;
      left: ${Math.min(window.innerWidth - 190, Math.max(8, e.clientX))}px;
      min-width: 176px;
    `;

    menu.innerHTML = `
      <button type="button" role="menuitem" class="vw-ctx-item omni-menu-item" data-act="rename">${omniIcon('edit', 12)}<span>Rename</span></button>
      ${item.type === 'symbol' ? `<button type="button" role="menuitem" class="vw-ctx-item omni-menu-item" data-act="add-sec">${omniIcon('plus', 12)}<span>Add Section Above</span></button>` : ''}
      <div class="vw-ctx-divider omni-menu-sep"></div>
      <button type="button" role="menuitem" class="vw-ctx-item omni-menu-item" data-act="move-up">${omniIcon('arrowUp', 12)}<span>Move Up</span></button>
      <button type="button" role="menuitem" class="vw-ctx-item omni-menu-item" data-act="move-down">${omniIcon('arrowDown', 12)}<span>Move Down</span></button>
      <div class="vw-ctx-divider omni-menu-sep"></div>
      <button type="button" role="menuitem" class="vw-ctx-item omni-menu-item danger" data-act="remove">${omniIcon('trash', 12)}<span>Remove</span></button>
    `;

    menu.querySelectorAll<HTMLButtonElement>('.vw-ctx-item').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = el.dataset.act;
        this.closeContextMenu();
        this.handleContextAction(act, item, index);
      });
    });

    document.body.appendChild(menu);
    this.contextMenuEl = menu;
    (menu.querySelector('.vw-ctx-item') as HTMLButtonElement | null)?.focus();
  }

  private handleContextAction(act?: string, item?: WatchlistItem, index = 0): void {
    if (!item) return;
    const items = getWatchlistItems();
    const liveIdx = items.findIndex((it) => it.id === item.id);
    const targetIdx = liveIdx >= 0 ? liveIdx : index;

    if (act === 'rename') {
      this.openTextInputModal({
        title: item.type === 'section' ? 'Rename Section' : 'Rename Symbol',
        label: item.type === 'section' ? 'Section name' : 'Symbol ticker',
        placeholder: item.type === 'section' ? 'e.g. Forex Majors' : 'e.g. EURUSD',
        initialValue: item.value,
        submitLabel: 'Save',
        onSubmit: (next) => {
          const refreshed = getWatchlistItems();
          const target = refreshed.find((it) => it.id === item.id);
          if (!target) return;
          const clean = target.type === 'symbol' ? normalizeSymbol(next) : next.trim();
          if (!clean) return;
          target.value = clean;
          saveWatchlistItems(refreshed);
          this.render();
        },
      });
    } else if (act === 'add-sec') {
      this.openTextInputModal({
        title: 'Add Section Above',
        label: 'Section title',
        placeholder: 'e.g. Indices, Crypto, Metals',
        submitLabel: 'Add Section',
        onSubmit: (name) => {
          const refreshed = getWatchlistItems();
          const insertIdx = Math.max(0, Math.min(refreshed.length, targetIdx));
          refreshed.splice(insertIdx, 0, {
            id: makeWatchlistId('sec'),
            type: 'section',
            value: name.trim(),
          });
          saveWatchlistItems(refreshed);
          this.render();
        },
      });
    } else if (act === 'move-up' && targetIdx > 0) {
      const temp = items[targetIdx];
      items[targetIdx] = items[targetIdx - 1];
      items[targetIdx - 1] = temp;
      saveWatchlistItems(items);
      this.render();
    } else if (act === 'move-down' && targetIdx >= 0 && targetIdx < items.length - 1) {
      const temp = items[targetIdx];
      items[targetIdx] = items[targetIdx + 1];
      items[targetIdx + 1] = temp;
      saveWatchlistItems(items);
      this.render();
    } else if (act === 'remove') {
      const remaining = items.filter((it) => it.id !== item.id);
      saveWatchlistItems(remaining);
      this.render();
    }
  }

  render(): void {
    if (!this.dockEl) return;

    this.dockEl.innerHTML = `
      <div class="vw-header" style="display:flex;align-items:center;justify-content:space-between;padding:9px 12px;border-bottom:1px solid var(--omni-border-subtle,rgba(255,255,255,0.06));flex:none;">
        <div class="vw-title" style="font-weight:600;font-size:12px;letter-spacing:-0.01em;color:var(--omni-fg-bright,#f4f5f7);">
          <span>Watchlist</span>
        </div>
        <div class="vw-actions" style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="omni-btn omni-btn-ghost omni-btn-xs vw-add-sec-btn" title="Add Section divider" style="gap:3px;">${omniIcon('plus', 10)}<span>Section</span></button>
          <div class="vw-opt-dropdown" style="position:relative;">
            <button type="button" class="omni-icon-btn vw-gear-btn" aria-label="Display Options" title="Display Options">${omniIcon('settings', 13)}</button>
            <div class="vw-opt-menu omni-menu" style="display:none;position:absolute;top:calc(100% + 4px);right:0;min-width:206px;padding:8px 10px;gap:8px;z-index:9999;">
              <div class="omni-menu-title" style="padding:0 0 4px;border-bottom:1px solid var(--omni-border-subtle);">Columns</div>
              <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--omni-fg);cursor:pointer;">
                <span>Show Change %</span>
                <span class="omni-switch"><input type="checkbox" data-opt="showChange" ${this.options.showChange ? 'checked' : ''} /><span class="omni-switch-track"><span class="omni-switch-thumb"></span></span></span>
              </label>
              <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--omni-fg);cursor:pointer;">
                <span>Show Last Price</span>
                <span class="omni-switch"><input type="checkbox" data-opt="showPrice" ${this.options.showPrice ? 'checked' : ''} /><span class="omni-switch-track"><span class="omni-switch-thumb"></span></span></span>
              </label>
              <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--omni-fg);cursor:pointer;">
                <span>Abbreviate (EUR/USD)</span>
                <span class="omni-switch"><input type="checkbox" data-opt="abbreviate" ${this.options.abbreviate ? 'checked' : ''} /><span class="omni-switch-track"><span class="omni-switch-thumb"></span></span></span>
              </label>
            </div>
          </div>
          <button type="button" class="omni-icon-btn vw-close-btn" aria-label="Close Watchlist" title="Close Watchlist">${omniIcon('close', 13)}</button>
        </div>
      </div>

      <div class="vw-add-row" style="display:flex;flex-direction:column;gap:4px;padding:8px 12px;border-bottom:1px solid var(--omni-border-subtle,rgba(255,255,255,0.06));flex:none;">
        <div style="display:flex;gap:6px;width:100%;">
          <input type="text" class="vw-input omni-input" aria-label="Add symbol ticker" placeholder="Add symbol (e.g. GBPUSD)" spellcheck="false" style="flex:1;min-width:0;height:28px;" />
          <button type="button" class="vw-add-btn omni-btn omni-btn-secondary omni-btn-sm" style="height:28px;flex:none;">Add</button>
        </div>
        <div class="vw-add-feedback" style="display:none;font-size:11px;color:var(--omni-warn,#eab308);"></div>
      </div>

      <div class="vw-col-headers" style="display:flex;align-items:center;padding:6px 12px;font-size:10px;font-weight:600;letter-spacing:0.06em;color:var(--omni-fg-muted,#868a96);border-bottom:1px solid var(--omni-border-subtle,rgba(255,255,255,0.06));flex:none;text-transform:uppercase;">
        <span style="flex:1;min-width:0;padding-left:16px;">Symbol</span>
        ${this.options.showPrice ? '<span style="min-width:74px;text-align:right;">Last</span>' : ''}
        ${this.options.showChange ? '<span style="min-width:58px;text-align:right;">Chg %</span>' : ''}
        <span style="width:22px;flex:none;"></span>
      </div>

      <div class="vw-list" id="vw-items-container" style="flex:1;overflow-y:auto;overflow-x:hidden;"></div>
    `;

    const closeBtn = this.dockEl.querySelector('.vw-close-btn') as HTMLButtonElement;
    closeBtn.addEventListener('click', () => this.close());

    // Options dropdown
    const gearBtn = this.dockEl.querySelector('.vw-gear-btn') as HTMLButtonElement;
    const optMenu = this.dockEl.querySelector('.vw-opt-menu') as HTMLElement;
    gearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      optMenu.style.display = optMenu.style.display === 'flex' ? 'none' : 'flex';
    });

    optMenu.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const input = e.target as HTMLInputElement;
        const key = input.dataset.opt as keyof WatchlistOptions;
        if (key) {
          this.options[key] = input.checked;
          saveWatchlistOptions(this.options);
          this.render();
        }
      });
    });

    // Add Section button
    const addSecBtn = this.dockEl.querySelector('.vw-add-sec-btn') as HTMLButtonElement;
    addSecBtn.addEventListener('click', () => {
      this.openTextInputModal({
        title: 'Add Watchlist Section',
        label: 'Section divider title',
        placeholder: 'e.g. Indices, Crypto, Metals',
        submitLabel: 'Add Section',
        onSubmit: (name) => {
          const items = getWatchlistItems();
          items.push({
            id: makeWatchlistId('sec'),
            type: 'section',
            value: name.trim(),
          });
          saveWatchlistItems(items);
          this.render();
        },
      });
    });

    // Add Symbol
    const addInput = this.dockEl.querySelector('.vw-input') as HTMLInputElement;
    const addBtn = this.dockEl.querySelector('.vw-add-btn') as HTMLButtonElement;
    const feedbackEl = this.dockEl.querySelector('.vw-add-feedback') as HTMLElement;
    const showFeedback = (msg: string) => {
      feedbackEl.textContent = msg;
      feedbackEl.style.display = 'block';
    };
    const doAdd = () => {
      const sym = normalizeSymbol(addInput.value);
      if (!sym) {
        showFeedback('Enter a valid ticker symbol (e.g. EURUSD or BTCUSDT).');
        return;
      }
      if (!/^[A-Z0-9]{2,16}$/.test(sym)) {
        showFeedback('Symbols must be 2–16 letters or digits.');
        return;
      }
      const items = getWatchlistItems();
      if (items.some((it) => it.type === 'symbol' && it.value === sym)) {
        showFeedback(`${sym} is already in your watchlist.`);
        return;
      }
      feedbackEl.style.display = 'none';
      items.push({
        id: makeWatchlistId('sym', sym),
        type: 'symbol',
        value: sym,
      });
      saveWatchlistItems(items);
      addInput.value = '';
      this.render();
    };

    addBtn.addEventListener('click', doAdd);
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doAdd();
    });

    this.renderList();
    this.setupResizer(this.dockEl);
  }

  private draggedIndex: number | null = null;

  private attachDragEvents(el: HTMLElement, index: number, container: Element): void {
    el.addEventListener('dragstart', (e: DragEvent) => {
      this.draggedIndex = index;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
      }
      setTimeout(() => el.classList.add('dragging'), 0);
    });

    el.addEventListener('dragover', (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }
      if (this.draggedIndex === null || this.draggedIndex === index) return;
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        el.classList.add('drag-over-top');
        el.classList.remove('drag-over-bottom');
      } else {
        el.classList.add('drag-over-bottom');
        el.classList.remove('drag-over-top');
      }
    });

    el.addEventListener('dragleave', () => {
      el.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    el.addEventListener('drop', (e: DragEvent) => {
      e.preventDefault();
      el.classList.remove('drag-over-top', 'drag-over-bottom');
      const rawFrom = e.dataTransfer?.getData('text/plain') || '';
      const fromIdx = this.draggedIndex ?? (rawFrom.trim() !== '' ? Number(rawFrom) : NaN);
      if (!Number.isInteger(fromIdx) || fromIdx < 0 || fromIdx === index) return;

      const rect = el.getBoundingClientRect();
      const isTop = e.clientY < (rect.top + rect.height / 2);

      const items = getWatchlistItems();
      const [movedItem] = items.splice(fromIdx, 1);
      if (!movedItem) return;

      // Calculate destination index after item removal
      let toIdx = index;
      if (fromIdx < index) {
        // Dragging downwards
        toIdx = isTop ? index - 1 : index;
      } else {
        // Dragging upwards
        toIdx = isTop ? index : index + 1;
      }
      toIdx = Math.max(0, Math.min(items.length, toIdx));

      items.splice(toIdx, 0, movedItem);
      saveWatchlistItems(items);
      this.draggedIndex = null;
      this.renderList();
    });

    el.addEventListener('dragend', () => {
      this.draggedIndex = null;
      container.querySelectorAll('.dragging, .drag-over-top, .drag-over-bottom').forEach((c) => {
        c.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
      });
    });
  }

  private renderList(): void {
    const container = this.dockEl?.querySelector('#vw-items-container');
    if (!container) return;

    container.innerHTML = '';
    const items = getWatchlistItems();
    const ws = this.getWorkspace();
    const activeSymbol = normalizeSymbol(ws?.active?.symbol || '');

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'omni-empty';
      empty.innerHTML = `<div class="omni-empty-title">No symbols yet</div><div class="omni-empty-sub">Add a ticker above to track live prices.</div>`;
      container.appendChild(empty);
      return;
    }

    items.forEach((item, index) => {
      if (item.type === 'section') {
        const sec = document.createElement('div');
        sec.className = 'vw-section-divider';
        sec.draggable = true;
        sec.dataset.index = String(index);
        sec.style.cssText = 'padding:10px 12px 4px;font-size:10px;font-weight:600;color:var(--omni-fg-muted,#868a96);text-transform:uppercase;letter-spacing:0.07em;display:flex;align-items:center;justify-content:space-between;cursor:grab;user-select:none;transition:background 100ms ease,border 100ms ease;';
        sec.innerHTML = `
          <div style="display:flex;align-items:center;gap:5px;flex:1;overflow:hidden;">
            <span class="vw-drag-handle" title="Drag to reorder" style="cursor:grab;color:var(--omni-fg-faint);opacity:0.55;user-select:none;display:inline-flex;">${omniIcon('grip', 11)}</span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.value)}</span>
          </div>
          <button type="button" class="vw-sec-more omni-icon-btn" aria-label="Section options" style="width:20px;height:20px;" title="Section Options">${omniIcon('moreVertical', 12)}</button>
        `;

        this.attachDragEvents(sec, index, container);

        sec.querySelector('.vw-sec-more')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openContextMenu(e as MouseEvent, item, index);
        });
        sec.addEventListener('contextmenu', (e) => {
          this.openContextMenu(e, item, index);
        });
        container.appendChild(sec);
      } else {
        const sym = item.value;
        const cached = this.priceCache.get(sym);
        const isActive = activeSymbol === sym;

        const row = document.createElement('div');
        row.className = `vw-row${isActive ? ' active' : ''}`;
        row.dataset.symbol = sym;
        row.dataset.index = String(index);
        row.draggable = true;
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        row.setAttribute('aria-current', isActive ? 'true' : 'false');
        row.style.cssText = `
          display: flex;
          align-items: center;
          height: 30px;
          padding: 0 12px;
          cursor: pointer;
          border-left: 2px solid ${isActive ? 'var(--omni-fg-bright, #f4f5f7)' : 'transparent'};
          font-size: 12px;
          background: ${isActive ? 'var(--omni-bg-active, rgba(255,255,255,0.09))' : 'transparent'};
          user-select: none;
        `;

        this.attachDragEvents(row, index, container);

        row.addEventListener('mouseenter', () => {
          if (!row.classList.contains('active') && !row.classList.contains('dragging')) {
            row.style.background = 'var(--omni-bg-hover, rgba(255,255,255,0.055))';
          }
        });
        row.addEventListener('mouseleave', () => {
          if (!row.classList.contains('active') && !row.classList.contains('dragging')) {
            row.style.background = 'transparent';
          }
        });

        const displaySym = escapeHtml(formatSymbol(sym, this.options.abbreviate));
        const priceStr = cached && Number.isFinite(cached.price)
          ? cached.price.toFixed(inferPriceDigits(sym, cached.price))
          : '—';
        const chgVal = cached?.change;
        const chgStr = chgVal !== undefined && Number.isFinite(chgVal)
          ? `${chgVal >= 0 ? '+' : ''}${chgVal.toFixed(2)}%`
          : '—';
        const chgCls = chgVal !== undefined && Number.isFinite(chgVal)
          ? (chgVal >= 0 ? 'color:var(--omni-pos,#10b981);' : 'color:var(--omni-neg,#ef4444);')
          : 'color:var(--omni-fg-muted,#868a96);';
        const chgState = chgVal !== undefined && Number.isFinite(chgVal)
          ? (chgVal >= 0 ? 'bull' : 'bear')
          : '';

        row.innerHTML = `
          <span class="vw-drag-handle" title="Drag to reorder" style="cursor:grab;color:var(--omni-fg-faint);opacity:0.45;padding-right:5px;user-select:none;flex:none;display:inline-flex;">${omniIcon('grip', 11)}</span>
          <span style="flex:1;min-width:0;font-weight:600;font-size:12px;color:var(--omni-fg-bright,#f4f5f7);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${displaySym}</span>
          ${this.options.showPrice ? `<span class="vcol-price-val omni-num" style="min-width:74px;text-align:right;font-size:11.5px;color:var(--omni-fg,#d1d4dc);flex:none;">${escapeHtml(priceStr)}</span>` : ''}
          ${this.options.showChange ? `<span class="vcol-chg-val omni-num ${chgState}" style="min-width:58px;text-align:right;font-size:11px;font-weight:500;flex:none;background:transparent;padding:0;${chgCls}">${escapeHtml(chgStr)}</span>` : ''}
          <button type="button" class="vcol-del-btn omni-icon-btn" aria-label="Options for ${displaySym}" style="width:22px;height:22px;flex:none;" title="Options / Remove">${omniIcon('moreVertical', 12)}</button>
        `;

        const activateSymbol = () => {
          const w = this.getWorkspace();
          if (!w) return;
          try {
            w.active.setSymbol(sym);
          } catch {
            /* ignore */
          }
          this.renderList();
        };

        row.addEventListener('click', (e) => {
          const target = e.target as HTMLElement;
          if (target.closest('.vw-drag-handle, .vcol-del-btn')) return;
          activateSymbol();
        });
        row.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            const target = e.target as HTMLElement;
            if (target.closest('.vcol-del-btn')) return;
            e.preventDefault();
            activateSymbol();
          }
        });

        row.querySelector('.vcol-del-btn')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openContextMenu(e as MouseEvent, item, index);
        });

        row.addEventListener('contextmenu', (e) => {
          this.openContextMenu(e, item, index);
        });

        container.appendChild(row);
      }
    });
  }
}
