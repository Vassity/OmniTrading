/**
 * OmniTrading - TradingView-Style Bottom Trading Panel & Trade Manager
 *
 * Provides a persistent docked bottom panel for managing live positions,
 * viewing real-time PnL, 1-click break-even & close actions, and order history.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { BrokerRegistry } from '../brokers/registry';
import type { OrderHistoryEntry, Position } from '../brokers/types';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { escapeHtml } from '../utils/html';
import { roundVolumeToStep } from '../utils/symbol';
import { attachModalLifecycle } from './modal';

function formatMoney(amount: number, currency = 'USD'): string {
  const prefix =
    currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : currency === 'USDT' ? 'USDT ' : '$';
  return `${prefix}${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export class TradingPanel {
  private panelEl: HTMLElement | null = null;
  private resizerEl: HTMLElement | null = null;
  private contentEl: HTMLElement | null = null;
  private isExpanded: boolean = true;
  private activeTab: 'positions' | 'history' | 'analytics' = 'positions';
  private positions: Position[] = [];
  private history: OrderHistoryEntry[] = [];
  private unsubs: Array<() => void> = [];
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private animateTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRefresh = false;
  private pendingHistoryRefresh = true;
  private closeAllConfirming = false;
  private refreshSeq = 0;
  private lastStructureKey = '';
  private preferredHeight = 240;
  private isResizing = false;
  private resizeRaf: number | null = null;
  private pendingResizeH: number | null = null;
  private startY = 0;
  private startHeight = 240;

  constructor(
    private readonly getWorkspace: () => VelaWorkspace | null,
    private readonly toast: (msg: string) => void,
  ) {
    this.preferredHeight = this.loadPreferredHeight();
    this.initPanel();
    this.bindEvents();
    this.refresh();
  }

  private loadPreferredHeight(): number {
    try {
      const stored = localStorage.getItem('omni-trade-panel-height');
      if (stored) {
        const val = parseInt(stored, 10);
        if (Number.isFinite(val) && val >= 100 && val <= (window.innerHeight * 0.85)) {
          return val;
        }
      }
    } catch {}
    return 240;
  }

  private initPanel(): void {
    const existing = document.getElementById('omni-bottom-trading-panel');
    if (existing) existing.remove();

    try {
      const savedExpanded = localStorage.getItem('omni-trade-panel-expanded');
      if (savedExpanded !== null) {
        this.isExpanded = savedExpanded === 'true';
      }
    } catch {}

    const panel = document.createElement('div');
    panel.id = 'omni-bottom-trading-panel';
    panel.className = 'omni-trading-panel';
    panel.style.cssText = `
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 900;
      background: var(--vela-surface, #12161c);
      border-top: 1px solid var(--vela-border, #263039);
      box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.5);
      display: flex;
      flex-direction: column;
      font-family: Inter, ui-sans-serif, system-ui, sans-serif;
      user-select: none;
      transition: height 0.2s ease;
      overflow: hidden;
    `;

    // Resizer handle at top edge
    const resizer = document.createElement('div');
    resizer.className = 'omni-panel-resizer';
    resizer.style.cssText = `
      position: absolute;
      top: -3px;
      left: 0;
      right: 0;
      height: 7px;
      cursor: ns-resize;
      z-index: 50;
      background: transparent;
      display: ${this.isExpanded ? 'flex' : 'none'};
      justify-content: center;
      align-items: center;
    `;
    resizer.title = 'Drag to resize Trade Manager height';
    resizer.innerHTML = `<div class="omni-resizer-grip" style="width: 40px; height: 3px; border-radius: 2px; background: var(--vela-border, #334155); opacity: 0.7; pointer-events: none; transition: all 0.15s ease;"></div>`;

    resizer.addEventListener('mouseenter', () => {
      const grip = resizer.querySelector('.omni-resizer-grip') as HTMLElement;
      if (grip) {
        grip.style.background = 'var(--vela-accent, #22d3a5)';
        grip.style.opacity = '1';
        grip.style.width = '60px';
      }
    });
    resizer.addEventListener('mouseleave', () => {
      if (!this.isResizing) {
        const grip = resizer.querySelector('.omni-resizer-grip') as HTMLElement;
        if (grip) {
          grip.style.background = 'var(--vela-border, #334155)';
          grip.style.opacity = '0.7';
          grip.style.width = '40px';
        }
      }
    });

    resizer.addEventListener('pointerdown', this.onResizerPointerDown);
    panel.appendChild(resizer);
    this.resizerEl = resizer;

    // Dedicated inner content container
    const content = document.createElement('div');
    content.className = 'omni-panel-inner';
    content.style.cssText = 'display:flex; flex-direction:column; height:100%; width:100%; overflow:hidden;';
    panel.appendChild(content);
    this.contentEl = content;

    document.body.appendChild(panel);
    this.panelEl = panel;
    this.syncWorkspaceOffset(this.isExpanded ? this.preferredHeight : 36, false);
    this.render();
  }

  private syncWorkspaceOffset(height: number, animate: boolean): void {
    const appEl = document.getElementById('app');
    if (appEl) {
      appEl.style.transition = animate ? 'bottom 0.2s ease' : 'none';
      appEl.style.bottom = `${height}px`;
    }
    const ws = this.getWorkspace();
    if (ws) {
      try {
        ws.resize();
      } catch {}
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('resize'));
    }
    if (animate) {
      if (this.animateTimer !== null) clearTimeout(this.animateTimer);
      this.animateTimer = setTimeout(() => {
        this.animateTimer = null;
        const wsLater = this.getWorkspace();
        if (wsLater) {
          try {
            wsLater.resize();
          } catch {}
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('resize'));
        }
      }, 220);
    }
  }

  private onResizerPointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    this.isResizing = true;
    this.startY = e.clientY;
    this.startHeight = this.panelEl ? this.panelEl.offsetHeight : this.preferredHeight;
    if (!this.isExpanded) {
      this.isExpanded = true;
      this.render();
    }
    if (this.panelEl) {
      this.panelEl.style.transition = 'none';
    }
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    window.addEventListener('pointermove', this.onResizerPointerMove);
    window.addEventListener('pointerup', this.onResizerPointerUp);
    window.addEventListener('pointercancel', this.onResizerPointerUp);
    window.addEventListener('blur', this.onResizerPointerUp);
  };

  private onResizerPointerMove = (e: PointerEvent): void => {
    if (!this.isResizing || !this.panelEl) return;
    const dy = this.startY - e.clientY;
    const maxH = Math.floor(window.innerHeight * 0.85);
    this.pendingResizeH = Math.min(maxH, Math.max(100, this.startHeight + dy));
    if (this.resizeRaf !== null) return;
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = null;
      if (!this.isResizing || !this.panelEl || this.pendingResizeH === null) return;
      this.preferredHeight = this.pendingResizeH;
      this.panelEl.style.height = `${this.preferredHeight}px`;
      this.syncWorkspaceOffset(this.preferredHeight, false);
    });
  };

  private onResizerPointerUp = (): void => {
    if (!this.isResizing) return;
    this.isResizing = false;
    if (this.resizeRaf !== null) {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = null;
    }
    if (this.pendingResizeH !== null) {
      this.preferredHeight = this.pendingResizeH;
      this.pendingResizeH = null;
    }
    if (this.panelEl) {
      this.panelEl.style.transition = 'height 0.2s ease';
      const grip = this.panelEl.querySelector('.omni-resizer-grip') as HTMLElement | null;
      if (grip) {
        grip.style.background = 'var(--vela-border, #334155)';
        grip.style.opacity = '0.7';
        grip.style.width = '40px';
      }
    }
    this.syncWorkspaceOffset(this.preferredHeight, true);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.removeEventListener('pointermove', this.onResizerPointerMove);
    window.removeEventListener('pointerup', this.onResizerPointerUp);
    window.removeEventListener('pointercancel', this.onResizerPointerUp);
    window.removeEventListener('blur', this.onResizerPointerUp);
    try {
      localStorage.setItem('omni-trade-panel-height', String(Math.round(this.preferredHeight)));
    } catch {}
  };

  private bindEvents(): void {
    const onStructuralChange = () => {
      this.pendingHistoryRefresh = true;
      this.queueRefresh();
    };
    const onTickUpdate = () => this.queueRefresh();
    const onWindowResize = () => {
      const maxH = Math.floor(window.innerHeight * 0.85);
      if (this.preferredHeight > maxH) {
        this.preferredHeight = Math.max(100, maxH);
        if (this.isExpanded && this.panelEl) {
          this.panelEl.style.height = `${this.preferredHeight}px`;
          this.syncWorkspaceOffset(this.preferredHeight, false);
        }
      }
    };

    window.addEventListener('omni:position-change', onStructuralChange);
    window.addEventListener('omni:order-placed', onStructuralChange);
    window.addEventListener('omni:price-tick', onTickUpdate);
    window.addEventListener('vela:price-tick', onTickUpdate);
    window.addEventListener('resize', onWindowResize);

    this.unsubs.push(() => window.removeEventListener('omni:position-change', onStructuralChange));
    this.unsubs.push(() => window.removeEventListener('omni:order-placed', onStructuralChange));
    this.unsubs.push(() => window.removeEventListener('omni:price-tick', onTickUpdate));
    this.unsubs.push(() => window.removeEventListener('vela:price-tick', onTickUpdate));
    this.unsubs.push(() => window.removeEventListener('resize', onWindowResize));

    const registry = BrokerRegistry.getInstance();
    const unsubReg = registry.subscribe(onStructuralChange);
    this.unsubs.push(unsubReg);
  }

  public queueRefresh(): void {
    if (this.refreshTimer !== null) {
      this.pendingRefresh = true;
      return;
    }
    void this.refresh();
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (this.pendingRefresh) {
        this.pendingRefresh = false;
        void this.refresh();
      }
    }, 250);
  }

  public async refresh(): Promise<void> {
    const seq = ++this.refreshSeq;
    const registry = BrokerRegistry.getInstance();
    try {
      const nextPositions = await registry.getPositions();
      const shouldFetchHistory =
        this.isExpanded && (this.pendingHistoryRefresh || this.activeTab === 'history' || this.activeTab === 'analytics');
      let nextHistory = this.history;
      if (shouldFetchHistory) {
        nextHistory = await registry.getOrdersHistory();
        this.pendingHistoryRefresh = false;
      }
      if (seq !== this.refreshSeq) return; // Discard stale response
      this.positions = nextPositions;
      this.history = nextHistory;
      this.render();
    } catch {
      /* ignore */
    }
  }

  public toggle(): void {
    this.isExpanded = !this.isExpanded;
    try {
      localStorage.setItem('omni-trade-panel-expanded', String(this.isExpanded));
    } catch {}
    const currentH = this.isExpanded ? this.preferredHeight : 36;
    if (this.panelEl) {
      this.panelEl.style.height = `${currentH}px`;
      this.panelEl.dataset.collapsed = String(!this.isExpanded);
    }
    if (this.resizerEl) {
      this.resizerEl.style.display = this.isExpanded ? 'flex' : 'none';
    }
    this.syncWorkspaceOffset(currentH, true);
    this.render();
  }

  private render(): void {
    if (!this.panelEl || !this.contentEl) return;

    const registry = BrokerRegistry.getInstance();
    const adapter = registry.getActiveAdapter();
    const account = registry.getActiveAccount();

    const brokerName = adapter?.name.split('(')[0].trim() || 'Broker';
    const accNum = account?.accountNumber ? `#${account.accountNumber}` : 'Account';
    const env = account?.environment || 'paper';
    const currency = account?.currency || 'USD';

    let totalUnrealizedPnL = 0;
    for (const p of this.positions) {
      totalUnrealizedPnL += p.unrealizedPnL || 0;
    }
    const pnlFormatted = `${totalUnrealizedPnL >= 0 ? '+' : '-'}${formatMoney(Math.abs(totalUnrealizedPnL), currency)}`;
    const pnlColor = totalUnrealizedPnL >= 0 ? '#4ade80' : '#f87171';

    // Use nullish coalescing so a real $0.00 balance is never replaced by $50,000
    const balanceVal = account?.balance ?? 0;
    const balanceText = account?.balanceFormatted || formatMoney(balanceVal, currency);
    const equityVal = balanceVal + totalUnrealizedPnL;
    const equityText = formatMoney(equityVal, currency);

    const posCount = this.positions.length;
    const histCount = this.history.length;

    const currentH = this.isExpanded ? this.preferredHeight : 36;
    this.panelEl.style.height = `${currentH}px`;
    this.panelEl.dataset.collapsed = String(!this.isExpanded);
    if (this.resizerEl) {
      this.resizerEl.style.display = this.isExpanded ? 'flex' : 'none';
    }

    const structureKey = `${this.isExpanded}|${this.activeTab}|${brokerName}|${accNum}|${env}|${histCount}|${this.positions.map((p) => `${p.id}:${p.volume}:${p.stopLoss ?? ''}:${p.takeProfit ?? ''}`).join(',')}`;

    // Fast-path: patch KPI numbers and position cells in place (preserves hover, focus, and Close All confirmation!)
    const canPatchInPlace =
      this.closeAllConfirming ||
      (this.lastStructureKey === structureKey &&
        this.contentEl.querySelector('.omni-panel-unrealized-pnl') !== null);
    if (canPatchInPlace) {
      const pnlEl = this.contentEl.querySelector('.omni-panel-unrealized-pnl') as HTMLElement | null;
      const eqEl = this.contentEl.querySelector('.omni-panel-equity-val') as HTMLElement | null;
      const balEl = this.contentEl.querySelector('.omni-panel-balance-val') as HTMLElement | null;
      if (pnlEl && eqEl && balEl) {
        pnlEl.textContent = pnlFormatted;
        pnlEl.style.color = pnlColor;
        eqEl.textContent = equityText;
        eqEl.style.color = pnlColor;
        balEl.textContent = balanceText;
      }
      if (this.isExpanded && this.activeTab === 'positions') {
        for (const pos of this.positions) {
          const row = this.contentEl.querySelector(`tr[data-pos-id="${CSS.escape(pos.id)}"]`);
          if (!row) continue;
          const curEl = row.querySelector('.omni-pos-cur');
          const pEl = row.querySelector('.omni-pos-pnl') as HTMLElement | null;
          if (curEl) curEl.textContent = String(pos.currentPrice);
          if (pEl) {
            const p = pos.unrealizedPnL || 0;
            pEl.textContent = `${p >= 0 ? '+' : '-'}${formatMoney(Math.abs(p), currency)}`;
            pEl.style.color = p >= 0 ? '#4ade80' : '#f87171';
          }
        }
      }
      return;
    }

    this.lastStructureKey = structureKey;
    const prevBody = this.contentEl.querySelector('.omni-panel-body') as HTMLElement | null;
    const prevScrollTop = prevBody ? prevBody.scrollTop : 0;
    const prevScrollLeft = prevBody ? prevBody.scrollLeft : 0;

    this.contentEl.innerHTML = `
      <!-- Docked Header Bar -->
      <div class="omni-panel-docked-header" style="height: 38px; min-height: 38px; padding: 0 16px; background: var(--vela-surface, #10151c); border-bottom: ${this.isExpanded ? '1px solid var(--vela-border, #1f2a38)' : 'none'}; display: flex; align-items: center; justify-content: space-between; cursor: ${this.isExpanded ? 'default' : 'pointer'}; gap: 12px; overflow-x: auto;">

        <!-- Left: Title, Tabs -->
        <div style="display: flex; align-items: center; gap: 12px; min-width: 0; flex-shrink: 0;">
          <button type="button" class="btn-toggle-expand" aria-expanded="${this.isExpanded ? 'true' : 'false'}" title="${this.isExpanded ? 'Collapse Trade Manager' : 'Expand Trade Manager'}" style="background: none; border: none; color: var(--vela-fg-muted, #8b98a5); cursor: pointer; font-size: 12px; padding: 4px 6px; border-radius: 5px; display: flex; align-items: center; gap: 7px; white-space: nowrap;">
            <span style="display:inline-flex;width:18px;height:18px;border-radius:4px;background:rgba(34,211,165,0.12);color:var(--vela-accent, #22d3a5);align-items:center;justify-content:center;font-size:10px;">${this.isExpanded ? '▾' : '▸'}</span>
            <strong style="color: var(--vela-fg-bright, var(--ct-text)); font-size: 11.5px; letter-spacing: 0.06em;">TRADE MANAGER</strong>
          </button>

          ${
            this.isExpanded
              ? `
            <div role="tablist" style="display: flex; align-items: center; gap: 2px; background: var(--vela-surface-sunken, var(--ct-bg)); padding: 3px; border-radius: 7px; border: 1px solid var(--vela-border, var(--ct-border));">
              <button type="button" role="tab" aria-selected="${this.activeTab === 'positions'}" class="tab-btn" data-tab="positions" style="background: ${this.activeTab === 'positions' ? 'rgba(34, 211, 165, 0.16)' : 'transparent'}; color: ${this.activeTab === 'positions' ? 'var(--vela-accent, #22d3a5)' : 'var(--vela-fg-muted, var(--ct-muted))'}; border: ${this.activeTab === 'positions' ? '1px solid rgba(34, 211, 165, 0.35)' : '1px solid transparent'}; border-radius: 5px; padding: 3px 10px; font-size: 11px; font-weight: 700; cursor: pointer; transition: all 0.15s ease; white-space: nowrap;">
                Positions <span style="opacity:0.8;margin-left:3px;">${posCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${this.activeTab === 'history'}" class="tab-btn" data-tab="history" style="background: ${this.activeTab === 'history' ? 'rgba(34, 211, 165, 0.16)' : 'transparent'}; color: ${this.activeTab === 'history' ? 'var(--vela-accent, #22d3a5)' : 'var(--vela-fg-muted, var(--ct-muted))'}; border: ${this.activeTab === 'history' ? '1px solid rgba(34, 211, 165, 0.35)' : '1px solid transparent'}; border-radius: 5px; padding: 3px 10px; font-size: 11px; font-weight: 700; cursor: pointer; transition: all 0.15s ease; white-space: nowrap;">
                History <span style="opacity:0.8;margin-left:3px;">${histCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${this.activeTab === 'analytics'}" class="tab-btn" data-tab="analytics" style="background: ${this.activeTab === 'analytics' ? 'rgba(34, 211, 165, 0.16)' : 'transparent'}; color: ${this.activeTab === 'analytics' ? 'var(--vela-accent, #22d3a5)' : 'var(--vela-fg-muted, var(--ct-muted))'}; border: ${this.activeTab === 'analytics' ? '1px solid rgba(34, 211, 165, 0.35)' : '1px solid transparent'}; border-radius: 5px; padding: 3px 10px; font-size: 11px; font-weight: 700; cursor: pointer; transition: all 0.15s ease; white-space: nowrap;">
                Analytics
              </button>
            </div>
          `
              : ''
          }
        </div>

        <!-- Right: Compact Account KPI Strip & Close All -->
        <div style="display: flex; align-items: center; gap: 10px; white-space: nowrap; flex-shrink: 0;">
          <div style="display: flex; align-items: center; gap: 8px; font-size: 11px; background: var(--vela-surface-elev, var(--ct-panel)); padding: 3px 10px; border-radius: 6px; border: 1px solid var(--vela-border, var(--ct-border));">
            <span style="width:6px;height:6px;border-radius:50%;background:${env === 'live' ? '#ef4444' : 'var(--vela-accent, #22d3a5)'};"></span>
            <span style="color: var(--vela-fg-bright, var(--ct-text)); font-weight: 650;">${escapeHtml(brokerName)}</span>
            <span style="color: var(--vela-fg-muted, var(--ct-muted)); font-size: 10.5px;">${escapeHtml(accNum)}</span>
            <span style="background: ${env === 'live' ? 'rgba(239,68,68,0.16)' : 'rgba(34,211,165,0.14)'}; color: ${env === 'live' ? '#ef4444' : 'var(--vela-accent, #22d3a5)'}; font-size: 9px; font-weight: 800; padding: 1px 5px; border-radius: 3px; letter-spacing: 0.04em;">
              ${escapeHtml(env.toUpperCase())}
            </span>
            <span style="color: var(--vela-border, var(--ct-border));">│</span>
            <span style="color: var(--vela-fg-muted, var(--ct-muted));">Bal <strong class="omni-panel-balance-val" style="color: var(--vela-fg-bright, var(--ct-text)); font-variant-numeric: tabular-nums;">${escapeHtml(balanceText)}</strong></span>
            <span style="color: var(--vela-border, var(--ct-border));">│</span>
            <span style="color: var(--vela-fg-muted, var(--ct-muted));">Eq <strong class="omni-panel-equity-val" style="color: ${pnlColor}; font-variant-numeric: tabular-nums;">${escapeHtml(equityText)}</strong></span>
            <span style="color: var(--vela-border, var(--ct-border));">│</span>
            <span style="color: var(--vela-fg-muted, var(--ct-muted));">PnL <strong class="omni-panel-unrealized-pnl" style="color: ${pnlColor}; font-family: ui-monospace, monospace; font-variant-numeric: tabular-nums;">${escapeHtml(pnlFormatted)}</strong></span>
          </div>

          ${
            posCount > 0
              ? `
            <span class="omni-close-all-wrap">
              <button type="button" class="btn-close-all" style="background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.45); color: #ef4444; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 6px; cursor: pointer;">
                Close All (${posCount})
              </button>
            </span>
          `
              : ''
          }
        </div>
      </div>

      <!-- Drawer Body (when expanded) -->
      ${
        this.isExpanded
          ? `
        <div class="omni-panel-body" style="flex: 1; overflow-y: auto; overflow-x: auto; padding: 10px 16px; background: var(--vela-surface-sunken, var(--ct-bg));">
          ${this.renderActiveTabContent()}
        </div>
      `
          : ''
      }
    `;

    // Wire events
    const toggleBtn = this.contentEl.querySelector('.btn-toggle-expand');
    toggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    const headerBar = this.contentEl.querySelector('.omni-panel-docked-header');
    headerBar?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!this.isExpanded && !target.closest('button') && !target.closest('.btn-close-all')) {
        this.toggle();
      }
    });

    this.contentEl.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tab = btn.getAttribute('data-tab') as any;
        if (tab) {
          this.activeTab = tab;
          this.render();
        }
      });
    });

    const closeAllWrap = this.contentEl.querySelector('.omni-close-all-wrap') as HTMLElement | null;
    closeAllWrap?.querySelector('.btn-close-all')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeAllConfirming = true;
      closeAllWrap.innerHTML = `
        <span style="font-size:11px;color:#ef4444;margin-right:4px;">Close ${posCount}?</span>
        <button type="button" class="btn-confirm-close-all" style="background:#ef4444;color:#fff;border:none;border-radius:4px;padding:3px 8px;font-size:11px;font-weight:700;cursor:pointer;">Yes</button>
        <button type="button" class="btn-abort-close-all" style="background:none;border:1px solid var(--vela-border, var(--ct-border));color:var(--vela-fg-muted, var(--ct-muted));border-radius:4px;padding:3px 8px;font-size:11px;cursor:pointer;">No</button>
      `;
      closeAllWrap.querySelector('.btn-abort-close-all')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.closeAllConfirming = false;
        this.lastStructureKey = '';
        this.render();
      });
      closeAllWrap.querySelector('.btn-confirm-close-all')?.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const btn = ev.currentTarget as HTMLButtonElement;
        btn.disabled = true;
        try {
          await registry.closeAllPositions();
          this.toast(`Closed all ${posCount} positions at market.`);
        } catch (err: any) {
          this.toast(`Close all failed: ${err?.message || String(err)}`);
        } finally {
          this.closeAllConfirming = false;
          this.pendingHistoryRefresh = true;
          this.lastStructureKey = '';
          void this.refresh();
        }
      });
    });

    this.wireTableActions();

    if (this.isExpanded) {
      const newBody = this.contentEl.querySelector('.omni-panel-body') as HTMLElement | null;
      if (newBody) {
        if (prevScrollTop > 0) newBody.scrollTop = prevScrollTop;
        if (prevScrollLeft > 0) newBody.scrollLeft = prevScrollLeft;
      }
    }
  }

  private renderActiveTabContent(): string {
    if (this.activeTab === 'positions') {
      return this.renderPositionsTable();
    }
    if (this.activeTab === 'history') {
      return this.renderHistoryTable();
    }
    return this.renderAnalytics();
  }

  private renderPositionsTable(): string {
    if (this.positions.length === 0) {
      return `
        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 140px; color: var(--vela-fg-muted, var(--ct-muted)); gap: 8px; border: 1px dashed var(--vela-border, var(--ct-border)); border-radius: 10px; background: var(--vela-surface, var(--ct-panel));">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="var(--vela-accent, #22d3a5)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.85;">
            <path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/>
          </svg>
          <div style="font-size: 13px; font-weight: 650; color: var(--vela-fg-bright, var(--ct-text));">No open positions</div>
          <div style="font-size: 11.5px; color: var(--vela-fg-muted, var(--ct-muted));">Use the floating <strong style="color: var(--vela-fg, var(--ct-text));">Quick Trade</strong> bar on any chart to place a simulated or live order.</div>
        </div>
      `;
    }

    const currency = BrokerRegistry.getInstance().getActiveAccount()?.currency || 'USD';
    return `
      <table style="width: 100%; min-width: 720px; table-layout: fixed; border-collapse: collapse; font-size: 11.5px; text-align: left;">
        <thead>
          <tr style="color: var(--vela-fg-muted, #94a3b8); border-bottom: 1px solid var(--vela-border, var(--ct-border)); text-transform: uppercase; font-size: 10px; letter-spacing: 0.06em;">
            <th style="width: 12%; padding: 7px 10px;">Symbol</th>
            <th style="width: 8%; padding: 7px 10px;">Side</th>
            <th style="width: 8%; padding: 7px 10px;">Volume</th>
            <th style="width: 12%; padding: 7px 10px;">Entry Price</th>
            <th style="width: 12%; padding: 7px 10px;">Current Price</th>
            <th style="width: 10%; padding: 7px 10px;">Stop Loss</th>
            <th style="width: 10%; padding: 7px 10px;">Take Profit</th>
            <th style="width: 12%; padding: 7px 10px;">PnL</th>
            <th style="width: 16%; padding: 7px 10px; text-align: right;">Manage</th>
          </tr>
        </thead>
        <tbody>
          ${this.positions
            .map((pos) => {
              const isBuy = pos.side === 'buy';
              const sideColor = isBuy ? '#22c55e' : '#ef4444';
              const pnl = pos.unrealizedPnL || 0;
              const pnlColor = pnl >= 0 ? '#4ade80' : '#f87171';
              const pnlFormatted = `${pnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(pnl), currency)}`;
              const safeId = escapeHtml(pos.id);
              const safeSym = escapeHtml(pos.symbol);
              const safeSl = pos.stopLoss ? escapeHtml(String(pos.stopLoss)) : '';
              const safeTp = pos.takeProfit ? escapeHtml(String(pos.takeProfit)) : '';

              return `
                <tr class="omni-pos-row" data-pos-id="${safeId}" style="border-bottom: 1px solid rgba(255,255,255,0.04); transition: background 0.15s ease;">
                  <td style="padding: 8px 10px; font-weight: 700; color: var(--vela-fg-bright, #f8fafc); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${safeSym}</td>
                  <td style="padding: 8px 10px; overflow: hidden; white-space: nowrap;">
                    <span style="background: ${isBuy ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)'}; color: ${sideColor}; font-weight: 800; padding: 2px 6px; border-radius: 4px; font-size: 10px;">
                      ${isBuy ? 'BUY' : 'SELL'}
                    </span>
                  </td>
                  <td style="padding: 8px 10px; color: var(--vela-fg, #cbd5e1); font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">${escapeHtml(pos.volume)}</td>
                  <td style="padding: 8px 10px; color: var(--vela-fg, #cbd5e1); font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">${escapeHtml(pos.entryPrice)}</td>
                  <td class="omni-pos-cur" style="padding: 8px 10px; color: var(--vela-accent, #22d3a5); font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">${escapeHtml(pos.currentPrice)}</td>
                  <td style="padding: 8px 10px; color: ${pos.stopLoss ? '#f87171' : 'var(--vela-fg-muted, #94a3b8)'}; font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">
                    ${safeSl || 'None'}
                  </td>
                  <td style="padding: 8px 10px; color: ${pos.takeProfit ? '#4ade80' : 'var(--vela-fg-muted, #94a3b8)'}; font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">
                    ${safeTp || 'None'}
                  </td>
                  <td class="omni-pos-pnl" style="padding: 8px 10px; font-weight: 700; color: ${pnlColor}; font-family: monospace; font-variant-numeric: tabular-nums; font-size: 12px; overflow: hidden; white-space: nowrap;">
                    ${escapeHtml(pnlFormatted)}
                  </td>
                  <td style="padding: 8px 10px; text-align: right; overflow: hidden; white-space: nowrap;">
                    <div style="display: inline-flex; align-items: center; gap: 6px;">
                      <button type="button" class="btn-be" data-id="${safeId}" data-entry="${escapeHtml(pos.entryPrice)}" title="Set Stop Loss to Entry Price (Break-Even)" style="background: rgba(34, 211, 165, 0.12); border: 1px solid var(--vela-accent, #22d3a5); color: var(--vela-accent, #22d3a5); font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 4px; cursor: pointer;">
                        BE
                      </button>
                      <button type="button" class="btn-edit-sl-tp" data-id="${safeId}" data-sym="${safeSym}" data-sl="${safeSl}" data-tp="${safeTp}" title="Edit Stop Loss and Take Profit" style="background: var(--vela-surface-elev, #1a1d24); border: 1px solid var(--vela-border, #263039); color: var(--vela-fg, #cbd5e1); font-size: 10px; font-weight: 600; padding: 3px 6px; border-radius: 4px; cursor: pointer;">
                        ✏️ SL/TP
                      </button>
                      <button type="button" class="btn-partial-close" data-id="${safeId}" data-sym="${safeSym}" data-vol="${escapeHtml(pos.volume)}" title="Close 50% of position" style="background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.3); color: #fbbf24; font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 4px; cursor: pointer;">
                        50%
                      </button>
                      <button type="button" class="btn-close-single" data-id="${safeId}" aria-label="Close ${safeSym} position" title="Close position" style="background: rgba(239, 68, 68, 0.18); border: 1px solid #ef4444; color: #f87171; font-size: 10px; font-weight: 700; padding: 3px 7px; border-radius: 4px; cursor: pointer;">
                        ✕
                      </button>
                    </div>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }

  private renderHistoryTable(): string {
    if (this.history.length === 0) {
      return `
        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 140px; color: var(--vela-fg-muted, var(--ct-muted)); gap: 8px; border: 1px dashed var(--vela-border, var(--ct-border)); border-radius: 10px; background: var(--vela-surface, var(--ct-panel));">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="var(--vela-accent, #22d3a5)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.85;">
            <path d="M9 12h6m-6 4h6M7 4h10a2 2 0 0 1 2 2v14l-3-2-3 2-3-2-3 2V6a2 2 0 0 1 2-2z"/>
          </svg>
          <div style="font-size: 13px; font-weight: 650; color: var(--vela-fg-bright, var(--ct-text));">No trade history yet</div>
          <div style="font-size: 11.5px; color: var(--vela-fg-muted, var(--ct-muted));">Filled orders and closed positions will appear here automatically.</div>
        </div>
      `;
    }

    const currency = BrokerRegistry.getInstance().getActiveAccount()?.currency || 'USD';
    const truncatedNotice =
      this.history.length > 50
        ? `<div style="font-size:11px; color:var(--vela-fg-muted, #94a3b8); padding:4px 10px 6px;">Showing latest 50 of ${this.history.length} entries</div>`
        : '';

    return `
      ${truncatedNotice}
      <table style="width: 100%; min-width: 700px; table-layout: fixed; border-collapse: collapse; font-size: 11px; text-align: left;">
        <thead>
          <tr style="color: var(--vela-fg-muted, #94a3b8); border-bottom: 1px solid var(--vela-border, #1e293b); text-transform: uppercase; font-size: 10px; letter-spacing: 0.5px;">
            <th style="width: 11%; padding: 6px 10px;">Time</th>
            <th style="width: 12%; padding: 6px 10px;">Order ID</th>
            <th style="width: 12%; padding: 6px 10px;">Symbol</th>
            <th style="width: 8%; padding: 6px 10px;">Side</th>
            <th style="width: 10%; padding: 6px 10px;">Action</th>
            <th style="width: 10%; padding: 6px 10px;">Volume</th>
            <th style="width: 12%; padding: 6px 10px;">Exec Price</th>
            <th style="width: 11%; padding: 6px 10px;">Status</th>
            <th style="width: 14%; padding: 6px 10px; text-align: right;">Realized PnL</th>
          </tr>
        </thead>
        <tbody>
          ${this.history
            .slice(0, 50)
            .map((h) => {
              const timeStr = new Date(h.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
              const isBuy = h.side === 'buy';
              const pnl = h.realizedPnL;
              const hasPnl = typeof pnl === 'number';
              const pnlColor = hasPnl ? (pnl >= 0 ? '#4ade80' : '#f87171') : '#94a3b8';
              const pnlText = hasPnl ? `${pnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(pnl), currency)}` : '--';

              const orderIdStr = String(h.orderId || '');
              const execPrice = h.fillPrice || 0;

              return `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.03);">
                  <td style="padding: 6px 10px; color: var(--vela-fg-muted, #94a3b8); font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">${escapeHtml(timeStr)}</td>
                  <td style="padding: 6px 10px; color: var(--vela-fg-muted, #94a3b8); font-family: monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(orderIdStr.slice(-10))}</td>
                  <td style="padding: 6px 10px; font-weight: 700; color: var(--vela-fg-bright, #f8fafc); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(h.symbol)}</td>
                  <td style="padding: 6px 10px; overflow: hidden; white-space: nowrap;">
                    <span style="color: ${isBuy ? '#22c55e' : '#ef4444'}; font-weight: 700;">${escapeHtml(String(h.side || '').toUpperCase())}</span>
                  </td>
                  <td style="padding: 6px 10px; color: var(--vela-fg-muted, #94a3b8); overflow: hidden; white-space: nowrap;">${escapeHtml(h.action || 'TRADE')}</td>
                  <td style="padding: 6px 10px; color: var(--vela-fg, #cbd5e1); font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">${escapeHtml(h.volume)}</td>
                  <td style="padding: 6px 10px; color: var(--vela-accent, #22d3a5); font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">${escapeHtml(execPrice)}</td>
                  <td style="padding: 6px 10px; overflow: hidden; white-space: nowrap;">
                    <span style="background: rgba(34,211,165,0.15); color:var(--vela-accent, #22d3a5); font-size:9.5px; padding:1px 5px; border-radius:3px; font-weight:700;">
                      ${escapeHtml(h.status || 'FILLED')}
                    </span>
                  </td>
                  <td style="padding: 6px 10px; text-align: right; font-weight: 700; color: ${pnlColor}; font-family: monospace; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap;">
                    ${escapeHtml(pnlText)}
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  }

  private renderAnalytics(): string {
    const currency = BrokerRegistry.getInstance().getActiveAccount()?.currency || 'USD';
    const closedTrades = this.history.filter((h) => typeof h.realizedPnL === 'number');
    const winningTrades = closedTrades.filter((h) => (h.realizedPnL as number) > 0);
    const losingTrades = closedTrades.filter((h) => (h.realizedPnL as number) < 0);
    const decisiveCount = winningTrades.length + losingTrades.length;
    const winRate = decisiveCount > 0 ? ((winningTrades.length / decisiveCount) * 100).toFixed(1) : '0.0';

    let grossProfit = 0;
    let grossLoss = 0;
    for (const h of closedTrades) {
      const p = h.realizedPnL as number;
      if (p > 0) grossProfit += p;
      else if (p < 0) grossLoss += Math.abs(p);
    }
    const totalRealized = grossProfit - grossLoss;
    const profitFactor =
      grossLoss > 0 ? (grossProfit / grossLoss).toFixed(2) : grossProfit > 0 ? '∞' : '--';

    return `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; padding: 10px 0;">
        <div style="background: var(--vela-surface-elev, #1a1d24); border: 1px solid var(--vela-border, #263039); border-radius: 8px; padding: 12px 16px;">
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); font-weight: 600;">WIN RATE</div>
          <div style="font-size: 20px; font-weight: 800; color: var(--vela-accent, #22d3a5); margin-top: 4px;">${winRate}%</div>
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); margin-top: 2px;">${winningTrades.length}W / ${losingTrades.length}L (${closedTrades.length} closed)</div>
        </div>

        <div style="background: var(--vela-surface-elev, #1a1d24); border: 1px solid var(--vela-border, #263039); border-radius: 8px; padding: 12px 16px;">
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); font-weight: 600;">NET REALIZED PNL</div>
          <div style="font-size: 20px; font-weight: 800; color: ${totalRealized >= 0 ? '#4ade80' : '#f87171'}; margin-top: 4px;">
            ${totalRealized >= 0 ? '+' : '-'}${escapeHtml(formatMoney(Math.abs(totalRealized), currency))}
          </div>
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); margin-top: 2px;">Cumulative profits</div>
        </div>

        <div style="background: var(--vela-surface-elev, #1a1d24); border: 1px solid var(--vela-border, #263039); border-radius: 8px; padding: 12px 16px;">
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); font-weight: 600;">OPEN TRADES COUNT</div>
          <div style="font-size: 20px; font-weight: 800; color: var(--vela-fg-bright, #f8fafc); margin-top: 4px;">${this.positions.length}</div>
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); margin-top: 2px;">Active in market</div>
        </div>

        <div style="background: var(--vela-surface-elev, #1a1d24); border: 1px solid var(--vela-border, #263039); border-radius: 8px; padding: 12px 16px;">
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); font-weight: 600;">PROFIT FACTOR</div>
          <div style="font-size: 20px; font-weight: 800; color: var(--vela-accent, #22d3a5); margin-top: 4px;">
            ${profitFactor}
          </div>
          <div style="font-size: 11px; color: var(--vela-fg-muted, #94a3b8); margin-top: 2px;">Gross Profit / Gross Loss</div>
        </div>
      </div>
    `;
  }

  private wireTableActions(): void {
    if (!this.panelEl) return;
    const registry = BrokerRegistry.getInstance();

    // 1. Break-Even Button
    this.panelEl.querySelectorAll<HTMLButtonElement>('.btn-be').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const entry = parseFloat(btn.getAttribute('data-entry') || '0');
        if (id && Number.isFinite(entry) && entry > 0) {
          btn.disabled = true;
          try {
            await registry.modifyPosition({ positionId: id, stopLoss: entry });
            this.toast(`🛡️ Position moved to Break-Even (SL: ${entry})`);
            this.pendingHistoryRefresh = true;
            void this.refresh();
          } catch (err: any) {
            btn.disabled = false;
            this.toast(`❌ Break-Even failed: ${err.message}`);
          }
        }
      });
    });

    // 2. Close Single Position
    this.panelEl.querySelectorAll<HTMLButtonElement>('.btn-close-single').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (id) {
          btn.disabled = true;
          try {
            await registry.closePosition(id);
            this.toast('✅ Position closed at market price.');
            this.pendingHistoryRefresh = true;
            void this.refresh();
          } catch (err: any) {
            btn.disabled = false;
            this.toast(`❌ Close failed: ${err.message}`);
          }
        }
      });
    });

    // 3. Partial Close (50%) using symbol stepVolume / minVolume
    this.panelEl.querySelectorAll<HTMLButtonElement>('.btn-partial-close').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const sym = btn.getAttribute('data-sym') || '';
        const vol = parseFloat(btn.getAttribute('data-vol') || '0');
        if (id && Number.isFinite(vol) && vol > 0) {
          btn.disabled = true;
          try {
            const spec = await registry.getActiveAdapter().getSymbolSpec(sym);
            const halfVol = roundVolumeToStep(vol / 2, spec.stepVolume, 0, vol);
            if (halfVol < spec.minVolume || halfVol >= vol) {
              btn.disabled = false;
              this.toast(`⚠️ Volume ${vol} is too small to split by 50% (min ${spec.minVolume}).`);
              return;
            }
            await registry.closePosition(id, halfVol);
            this.toast(`✅ Closed 50% (${halfVol}) of position.`);
            this.pendingHistoryRefresh = true;
            void this.refresh();
          } catch (err: any) {
            btn.disabled = false;
            this.toast(`❌ Partial close failed: ${err.message}`);
          }
        }
      });
    });

    // 4. Edit SL/TP Modal
    this.panelEl.querySelectorAll('.btn-edit-sl-tp').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const sym = btn.getAttribute('data-sym') || '';
        const curSl = btn.getAttribute('data-sl') || '';
        const curTp = btn.getAttribute('data-tp') || '';
        if (id) {
          this.openEditPositionModal(id, sym, curSl, curTp);
        }
      });
    });
  }

  private openEditPositionModal(positionId: string, symbol: string, currentSl: string, currentTp: string): void {
    const modal = document.createElement('div');
    modal.className = 'ct-overlay';
    modal.style.zIndex = '1000';

    const card = document.createElement('div');
    card.className = 'ct-card';
    card.style.cssText =
      'max-width: 400px; padding: 22px; background: var(--vela-surface-elev, #1a1d24); border: 1px solid var(--vela-border, #263039); border-radius: 12px; box-shadow: 0 25px 60px rgba(0,0,0,0.65); font-family: system-ui, sans-serif;';

    card.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--vela-border, #263039); padding-bottom: 12px;">
          <h3 id="omni-edit-pos-title" style="margin: 0; font-size: 16px; color: var(--vela-fg-bright, #f8fafc); font-weight: 700;">Manage Trade: ${escapeHtml(symbol)}</h3>
          <button type="button" class="btn-cancel" aria-label="Close dialog" style="background:none; border:none; color:var(--vela-fg-muted, #94a3b8); font-size:18px; cursor:pointer;">✕</button>
        </div>

        <form class="edit-pos-form" style="display: flex; flex-direction: column; gap: 14px; margin-top: 16px;">
          <div style="display: flex; flex-direction: column; gap: 4px;">
            <label for="omni-edit-pos-sl" style="font-size: 12px; color: #f87171; font-weight: 600;">Stop Loss (SL Price)</label>
            <input id="omni-edit-pos-sl" type="number" step="any" min="0" name="sl" value="${escapeHtml(currentSl)}" placeholder="Leave empty for None" style="padding: 8px 12px; background: var(--vela-surface-sunken, #0b0e11); border: 1px solid var(--vela-border, #263039); border-radius: 6px; color: var(--vela-fg-bright, #f8fafc); font-size: 13px;" />
          </div>

          <div style="display: flex; flex-direction: column; gap: 4px;">
            <label for="omni-edit-pos-tp" style="font-size: 12px; color: #4ade80; font-weight: 600;">Take Profit (TP Price)</label>
            <input id="omni-edit-pos-tp" type="number" step="any" min="0" name="tp" value="${escapeHtml(currentTp)}" placeholder="Leave empty for None" style="padding: 8px 12px; background: var(--vela-surface-sunken, #0b0e11); border: 1px solid var(--vela-border, #263039); border-radius: 6px; color: var(--vela-fg-bright, #f8fafc); font-size: 13px;" />
          </div>

          <div class="edit-pos-error" role="alert" style="font-size: 11px; color: #ef4444; min-height: 0;"></div>

          <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 6px;">
            <button type="button" class="btn-cancel" style="background: var(--vela-surface, #12161c); border: 1px solid var(--vela-border, #263039); color: var(--vela-fg, #cbd5e1); padding: 8px 14px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer;">Cancel</button>
            <button type="submit" style="background: var(--vela-accent, #22d3a5); color: #0b0e11; border: none; padding: 8px 18px; border-radius: 6px; font-size: 12px; font-weight: 700; cursor: pointer;">Save Protection</button>
          </div>
        </form>
    `;

    modal.appendChild(card);
    document.body.appendChild(modal);

    const closeModal = attachModalLifecycle({
      id: 'omni-edit-pos-modal',
      overlay: modal,
      dialog: card,
      titleId: 'omni-edit-pos-title',
    });

    card.querySelectorAll('.btn-cancel').forEach((b) => b.addEventListener('click', closeModal));

    const form = card.querySelector('.edit-pos-form') as HTMLFormElement;
    const errEl = card.querySelector('.edit-pos-error') as HTMLElement;
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const rawSl = String(fd.get('sl') ?? '').trim();
      const rawTp = String(fd.get('tp') ?? '').trim();
      const slVal = rawSl ? parseFloat(rawSl) : undefined;
      const tpVal = rawTp ? parseFloat(rawTp) : undefined;

      if (slVal !== undefined && (!Number.isFinite(slVal) || slVal <= 0)) {
        errEl.textContent = 'Stop Loss must be a positive number.';
        return;
      }
      if (tpVal !== undefined && (!Number.isFinite(tpVal) || tpVal <= 0)) {
        errEl.textContent = 'Take Profit must be a positive number.';
        return;
      }
      errEl.textContent = '';

      try {
        const registry = BrokerRegistry.getInstance();
        await registry.modifyPosition({
          positionId,
          stopLoss: slVal,
          takeProfit: tpVal,
        });
        this.toast(`✅ Updated protection for ${symbol}`);
        closeModal();
        void this.refresh();
      } catch (err: any) {
        errEl.textContent = `Failed to update position: ${err?.message || String(err)}`;
      }
    });
  }

  public destroy(): void {
    this.onResizerPointerUp();
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.animateTimer !== null) {
      clearTimeout(this.animateTimer);
      this.animateTimer = null;
    }
    if (this.resizeRaf !== null) {
      cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = null;
    }
    if (this.panelEl) {
      this.panelEl.remove();
      this.panelEl = null;
    }
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }
}
