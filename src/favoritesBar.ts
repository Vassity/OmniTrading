import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import {
  isPlainObject,
  readJsonStorage,
  readStringStorage,
  writeJsonStorage,
  writeStringStorage,
} from './utils/storage';
import { omniIcon } from './ui/icons';

const STORAGE_FAV_OPEN = 'omni-fav-bar-open';
const STORAGE_FAV_POS = 'omni-fav-bar-pos';

// Common drawing tool icons (16x16 SVG)
const TOOL_ICONS: Record<string, string> = {
  trendline: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="2.5" y1="13.5" x2="13.5" y2="2.5"/><circle cx="2.5" cy="13.5" r="1.5" fill="currentColor"/><circle cx="13.5" cy="2.5" r="1.5" fill="currentColor"/></svg>',
  ray: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="2.5" y1="13.5" x2="14.5" y2="1.5"/><circle cx="2.5" cy="13.5" r="1.5" fill="currentColor"/><polyline points="10.5,1.5 14.5,1.5 14.5,5.5"/></svg>',
  hline: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="1" y1="8" x2="15" y2="8"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>',
  hray: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="4" y1="8" x2="15" y2="8"/><circle cx="4" cy="8" r="1.5" fill="currentColor"/><polyline points="11,5 15,8 11,11"/></svg>',
  vline: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="8" y1="1" x2="8" y2="15"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>',
  crossline: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="8" y1="1" x2="8" y2="15"/><line x1="1" y1="8" x2="15" y2="8"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>',
  fibretracement: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><line x1="1.5" y1="3" x2="14.5" y2="3"/><line x1="1.5" y1="7" x2="14.5" y2="7"/><line x1="1.5" y1="10" x2="14.5" y2="10"/><line x1="1.5" y1="13" x2="14.5" y2="13"/><line x1="2" y1="13" x2="14" y2="3" stroke-dasharray="2 2"/></svg>',
  box: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2.5" y="4" width="11" height="8" rx="1"/></svg>',
  freehand: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M12 2.5a2 2 0 0 1 2 2c0 1.5-2.5 3.5-4 4.5L7 6l2.5-3.5L12 2.5z"/><path d="M7 6 3.5 9.5a2.5 2.5 0 0 0-.5 2.5L2 14l2-.5a2.5 2.5 0 0 0 2.5-.5L10 9.5"/></svg>',
  text: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><polyline points="2.5,4 8,4 13.5,4"/><line x1="8" y1="4" x2="8" y2="13.5"/><line x1="5.5" y1="13.5" x2="10.5" y2="13.5"/></svg>',
  arrow: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="2.5" y1="13.5" x2="13.5" y2="2.5"/><polyline points="7.5,2.5 13.5,2.5 13.5,8.5"/></svg>',
  parallelchannel: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><line x1="2" y1="10" x2="14" y2="4"/><line x1="2" y1="14" x2="14" y2="8"/><line x1="2" y1="12" x2="14" y2="6" stroke-dasharray="2 2"/></svg>',
  extendedline: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><line x1="0.5" y1="14.5" x2="15.5" y2="1.5"/><circle cx="5" cy="10" r="1.5" fill="currentColor"/><circle cx="11" cy="5" r="1.5" fill="currentColor"/></svg>',
};

const TOOL_LABELS: Record<string, string> = {
  trendline: 'Trend Line',
  ray: 'Ray',
  hline: 'Horizontal Line',
  hray: 'Horizontal Ray',
  vline: 'Vertical Line',
  crossline: 'Cross Line',
  fibretracement: 'Fib Retracement',
  box: 'Rectangle',
  freehand: 'Brush',
  text: 'Text',
  arrow: 'Arrow',
  parallelchannel: 'Parallel Channel',
  extendedline: 'Extended Line',
};

const DEFAULT_FAVORITES = ['trendline', 'hline', 'ray', 'box', 'fibretracement'];

export class FavoritesBarController {
  private static instance: FavoritesBarController | null = null;
  private workspace: VelaWorkspace;
  private barEl: HTMLElement | null = null;
  private isOpen: boolean = false;
  private armedTool: string | null = null;
  private wsUnsubs: Array<() => void> = [];
  private cellUnsubs = new Map<string, Array<() => void>>();

  constructor(workspace: VelaWorkspace) {
    this.workspace = workspace;
    if (FavoritesBarController.instance) {
      FavoritesBarController.instance.updateWorkspace(workspace);
      return FavoritesBarController.instance;
    }
    this.isOpen = readStringStorage(STORAGE_FAV_OPEN, 'false') === 'true';
    FavoritesBarController.instance = this;
  }

  public updateWorkspace(ws: VelaWorkspace): void {
    this.workspace = ws;
    this.bindWorkspaceListeners();
    this.syncArmedTool();
    if (this.isOpen) this.render();
    this.updateSidebarStar();
  }

  private clearCellListeners(): void {
    for (const unsubs of this.cellUnsubs.values()) {
      for (const off of unsubs) {
        try { off(); } catch {}
      }
    }
    this.cellUnsubs.clear();
  }

  private bindCellListeners(cell: any): void {
    if (!cell?.id || !cell.chart?.on) return;
    const prev = this.cellUnsubs.get(cell.id);
    if (prev) {
      for (const off of prev) {
        try { off(); } catch {}
      }
    }
    const unsubs: Array<() => void> = [];
    const safeOn = (event: string, cb: (payload?: any) => void) => {
      try {
        const off = cell.chart.on(event, cb);
        if (typeof off === 'function') unsubs.push(off);
      } catch {
        /* ignore */
      }
    };
    safeOn('drawing:favorites', () => {
      if (this.isOpen) this.render();
    });
    safeOn('drawing:tool', ({ type }: { type?: string | null } = {}) => {
      const ws = this.workspace as any;
      if (ws.active?.id === cell.id) {
        this.armedTool = type ?? null;
        if (this.isOpen) this.render();
      }
    });
    safeOn('theme:changed', () => {
      this.updateSidebarStar();
    });
    this.cellUnsubs.set(cell.id, unsubs);
  }

  private syncAllCellListeners(): void {
    const ws = this.workspace as any;
    const liveIds = new Set<string>();
    const cells: any[] = typeof ws.cells === 'function' ? ws.cells() : [];
    for (const cell of cells) {
      if (!cell?.id) continue;
      liveIds.add(cell.id);
      if (!this.cellUnsubs.has(cell.id)) {
        this.bindCellListeners(cell);
      }
    }
    for (const [id, unsubs] of this.cellUnsubs.entries()) {
      if (!liveIds.has(id)) {
        for (const off of unsubs) {
          try { off(); } catch {}
        }
        this.cellUnsubs.delete(id);
      }
    }
  }

  private syncArmedTool(): void {
    const ws = this.workspace as any;
    try {
      const activeChart = ws.active?.chart;
      if (typeof activeChart?.drawings?.getTool === 'function') {
        this.armedTool = activeChart.drawings.getTool() ?? null;
      }
    } catch {
      /* ignore */
    }
  }

  private bindWorkspaceListeners(): void {
    this.wsUnsubs.forEach((off) => {
      try { off(); } catch {}
    });
    this.wsUnsubs = [];
    this.clearCellListeners();

    const ws = this.workspace as any;
    const safeWsOn = (event: string, cb: (payload?: any) => void) => {
      try {
        const off = ws.on?.(event, cb);
        if (typeof off === 'function') this.wsUnsubs.push(off);
      } catch {
        /* ignore */
      }
    };

    safeWsOn('cell:active', () => {
      this.syncAllCellListeners();
      this.syncArmedTool();
      if (this.isOpen) this.render();
    });
    safeWsOn('cell:created', ({ id }: { id?: string } = {}) => {
      const cell = id ? ws.cell?.(id) : null;
      if (cell) this.bindCellListeners(cell);
      else this.syncAllCellListeners();
    });
    safeWsOn('cell:destroyed', () => {
      this.syncAllCellListeners();
      this.syncArmedTool();
      if (this.isOpen) this.render();
    });
    safeWsOn('layout:changed', () => {
      this.syncAllCellListeners();
      this.syncArmedTool();
      if (this.isOpen) this.render();
      this.updateSidebarStar();
    });

    this.syncAllCellListeners();
  }

  init(): void {
    if ((window as any).__velaFavToggleHandler) {
      window.removeEventListener('vela:toggle-favorites-bar', (window as any).__velaFavToggleHandler);
    }
    const handler = () => this.toggle();
    (window as any).__velaFavToggleHandler = handler;
    window.addEventListener('vela:toggle-favorites-bar', handler);

    this.bindWorkspaceListeners();
    this.syncArmedTool();

    if (this.isOpen) {
      this.show();
    }
    this.updateSidebarStar();
  }

  destroy(): void {
    this.wsUnsubs.forEach((off) => {
      try { off(); } catch {}
    });
    this.wsUnsubs = [];
    this.clearCellListeners();
    if ((window as any).__velaFavToggleHandler) {
      window.removeEventListener('vela:toggle-favorites-bar', (window as any).__velaFavToggleHandler);
      delete (window as any).__velaFavToggleHandler;
    }
    this.barEl?.remove();
    this.barEl = null;
    if (FavoritesBarController.instance === this) {
      FavoritesBarController.instance = null;
    }
  }

  toggle(): void {
    if (this.isOpen) {
      this.hide();
    } else {
      this.show();
    }
  }

  show(): void {
    this.isOpen = true;
    writeStringStorage(STORAGE_FAV_OPEN, 'true');
    this.syncAllCellListeners();
    this.syncArmedTool();
    this.ensureBar();
    this.render();
    if (this.barEl) this.barEl.style.display = 'flex';
    this.updateSidebarStar();
  }

  hide(): void {
    this.isOpen = false;
    writeStringStorage(STORAGE_FAV_OPEN, 'false');
    if (this.barEl) this.barEl.style.display = 'none';
    this.updateSidebarStar();
  }

  private updateSidebarStar(): void {
    const starBtns = document.querySelectorAll('.vela-dtb-fav-bar-btn, .vela-dtb-fav-toggle');
    starBtns.forEach((btn) => {
      if (this.isOpen) {
        btn.classList.add('active');
        (btn as HTMLElement).style.color = '#eab308'; // Gold star
      } else {
        btn.classList.remove('active');
        (btn as HTMLElement).style.color = '';
      }
    });
  }

  private getFavorites(): string[] {
    const ws = this.workspace as any;
    try {
      const activeChart = ws.active?.chart;
      if (activeChart && typeof activeChart.drawings?.favorites === 'function') {
        const favs = activeChart.drawings.favorites();
        if (Array.isArray(favs) && favs.length > 0) return favs;
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_FAVORITES;
  }

  private ensureBar(): void {
    // Clean up any stale or orphaned duplicate bars in DOM
    const existingBars = document.querySelectorAll('.vela-floating-fav-bar');
    if (existingBars.length > 1) {
      existingBars.forEach((b, idx) => {
        if (idx > 0) b.remove();
      });
    }

    const existing = document.getElementById('vela-floating-fav-bar');
    if (existing) {
      this.barEl = existing;
      return;
    }

    const el = document.createElement('div');
    el.className = 'vela-floating-fav-bar';
    el.id = 'vela-floating-fav-bar';

    // Position restoration
    const parsedPos = readJsonStorage<unknown>(STORAGE_FAV_POS, null);
    let left = 80;
    let top = window.innerHeight - 80;
    if (isPlainObject(parsedPos) && Number.isFinite(parsedPos.x) && Number.isFinite(parsedPos.y)) {
      left = Math.max(10, Math.min(window.innerWidth - 200, Number(parsedPos.x)));
      top = Math.max(10, Math.min(window.innerHeight - 60, Number(parsedPos.y)));
    }

    el.style.cssText = `
      position: fixed;
      left: ${left}px;
      top: ${top}px;
      z-index: 1000;
      display: flex;
      align-items: center;
      background: var(--omni-bg-elev, rgba(22, 24, 29, 0.94));
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid var(--omni-border, rgba(255, 255, 255, 0.09));
      border-radius: 8px;
      box-shadow: var(--omni-shadow-menu, 0 12px 32px rgba(0, 0, 0, 0.5));
      padding: 3px 5px;
      gap: 2px;
      user-select: none;
      font-family: var(--omni-font, inherit);
    `;

    // Make Draggable
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('button')) return; // Allow clicking buttons
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const rect = el.getBoundingClientRect();
      origX = rect.left;
      origY = rect.top;
      el.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const newX = Math.max(10, Math.min(window.innerWidth - el.offsetWidth - 10, origX + dx));
      const newY = Math.max(10, Math.min(window.innerHeight - el.offsetHeight - 10, origY + dy));
      el.style.left = `${newX}px`;
      el.style.top = `${newY}px`;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      const rect = el.getBoundingClientRect();
      writeJsonStorage(STORAGE_FAV_POS, { x: rect.left, y: rect.top });
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);

    document.body.appendChild(el);
    this.barEl = el;
  }

  private render(): void {
    if (!this.barEl) return;
    this.barEl.innerHTML = '';

    // Drag Handle
    const handle = document.createElement('div');
    handle.className = 'vela-fav-handle';
    handle.title = 'Drag toolbar';
    handle.style.cssText = 'cursor: grab; display: flex; align-items: center; padding: 4px 2px; color: var(--omni-fg-faint, rgba(255,255,255,0.34));';
    handle.innerHTML = omniIcon('grip', 11);
    this.barEl.appendChild(handle);

    // Favorite Tool Buttons
    const favs = this.getFavorites();
    favs.forEach((toolType) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vela-fav-tool-btn${this.armedTool === toolType ? ' active' : ''}`;
      btn.title = formatToolTitle(toolType);
      btn.setAttribute('aria-label', formatToolTitle(toolType));
      btn.setAttribute('aria-pressed', this.armedTool === toolType ? 'true' : 'false');
      btn.style.cssText = `
        width: 28px;
        height: 28px;
        border-radius: 5px;
        border: none;
        background: ${this.armedTool === toolType ? 'var(--omni-bg-active, rgba(255,255,255,0.12))' : 'transparent'};
        color: ${this.armedTool === toolType ? 'var(--omni-fg-bright, #f4f5f7)' : 'var(--omni-fg-muted, #868a96)'};
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 5px;
        transition: background 100ms ease, color 100ms ease;
      `;
      btn.innerHTML = TOOL_ICONS[toolType] || '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor"><circle cx="8" cy="8" r="3"/></svg>';

      btn.addEventListener('mouseenter', () => {
        if (this.armedTool !== toolType) {
          btn.style.background = 'var(--omni-bg-hover, rgba(255,255,255,0.06))';
          btn.style.color = 'var(--omni-fg-bright, #f4f5f7)';
        }
      });
      btn.addEventListener('mouseleave', () => {
        if (this.armedTool !== toolType) {
          btn.style.background = 'transparent';
          btn.style.color = 'var(--omni-fg-muted, #868a96)';
        }
      });

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.armTool(toolType);
      });

      this.barEl?.appendChild(btn);
    });

    // Divider
    const div = document.createElement('div');
    div.style.cssText = 'width: 1px; height: 16px; background: var(--omni-border-subtle, rgba(255,255,255,0.08)); margin: 0 3px;';
    this.barEl.appendChild(div);

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vela-fav-close-btn omni-icon-btn';
    closeBtn.title = 'Hide favorite drawings bar';
    closeBtn.setAttribute('aria-label', 'Hide favorite drawings bar');
    closeBtn.innerHTML = omniIcon('close', 12);
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
    });
    this.barEl.appendChild(closeBtn);
  }

  private armTool(type: string): void {
    const ws = this.workspace as any;
    const activeChart = ws.active?.chart;
    const currentTool = typeof activeChart?.drawings?.getTool === 'function'
      ? (activeChart.drawings.getTool() ?? null)
      : this.armedTool;
    const nextTool = currentTool === type ? null : type;

    try {
      if (typeof activeChart?.drawings?.setTool === 'function') {
        activeChart.drawings.setTool(nextTool);
        this.armedTool = typeof activeChart.drawings.getTool === 'function'
          ? (activeChart.drawings.getTool() ?? null)
          : nextTool;
      }
      if (typeof activeChart?.renderer?.focus === 'function') {
        activeChart.renderer.focus();
      }
    } catch (err) {
      console.warn('[vela] arm drawing tool error', err);
      this.syncArmedTool();
    }
    this.render();
  }
}

function formatToolTitle(type: string): string {
  if (TOOL_LABELS[type]) return TOOL_LABELS[type];
  return type
    .split('-')
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ');
}
