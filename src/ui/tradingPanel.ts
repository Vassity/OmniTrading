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
import { omniIcon } from './icons';

function formatMoney(amount: number, currency = 'USD'): string {
  const abs = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = amount < 0 ? '-' : '';
  if (currency === 'USDT') return `${sign}${abs} USDT`;
  const prefix = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${sign}${prefix}${abs}`;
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
      background: var(--vela-surface, var(--omni-bg-surface));
      border-top: 1px solid var(--omni-border);
      display: flex;
      flex-direction: column;
      font-family: var(--omni-font);
      color: var(--omni-fg);
      user-select: none;
      transition: height 0.18s var(--omni-ease);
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
    resizer.innerHTML = `<div class="omni-resizer-grip" style="width: 36px; height: 2px; border-radius: 2px; background: transparent; pointer-events: none; transition: all 0.14s var(--omni-ease);"></div>`;

    resizer.addEventListener('mouseenter', () => {
      const grip = resizer.querySelector('.omni-resizer-grip') as HTMLElement;
      if (grip) {
        grip.style.background = 'var(--vela-accent, var(--omni-fg-muted))';
        grip.style.opacity = '0.85';
        grip.style.width = '56px';
      }
    });
    resizer.addEventListener('mouseleave', () => {
      if (!this.isResizing) {
        const grip = resizer.querySelector('.omni-resizer-grip') as HTMLElement;
        if (grip) {
          grip.style.background = 'transparent';
          grip.style.opacity = '1';
          grip.style.width = '36px';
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
        grip.style.background = 'transparent';
        grip.style.opacity = '1';
        grip.style.width = '36px';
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
    const pnlColor = totalUnrealizedPnL > 0 ? 'var(--omni-pos)' : totalUnrealizedPnL < 0 ? 'var(--omni-neg)' : 'var(--omni-fg)';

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
      this.lastStructureKey === structureKey &&
      this.contentEl.querySelector('.omni-panel-unrealized-pnl') !== null;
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
        const escapeId = (val: string) =>
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(val)
            : val.replace(/["\\]/g, '\\$&');
        for (const pos of this.positions) {
          const row = this.contentEl.querySelector(`tr[data-pos-id="${escapeId(pos.id)}"]`);
          if (!row) continue;
          const curEl = row.querySelector('.omni-pos-cur');
          const pEl = row.querySelector('.omni-pos-pnl') as HTMLElement | null;
          if (curEl) curEl.textContent = String(pos.currentPrice);
          if (pEl) {
            const p = pos.unrealizedPnL || 0;
            pEl.textContent = `${p >= 0 ? '+' : '-'}${formatMoney(Math.abs(p), currency)}`;
            pEl.style.color = p > 0 ? 'var(--omni-pos)' : p < 0 ? 'var(--omni-neg)' : 'var(--omni-fg)';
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
      <div class="omni-panel-docked-header" style="height: 36px; min-height: 36px; padding: 0 14px; background: var(--vela-surface, var(--omni-bg-surface)); border-bottom: ${this.isExpanded ? '1px solid var(--omni-border-subtle)' : 'none'}; display: flex; align-items: center; justify-content: space-between; cursor: ${this.isExpanded ? 'default' : 'pointer'}; gap: 16px; overflow-x: auto;">

        <!-- Left: Collapse Toggle & Underline Tabs -->
        <div style="display: flex; align-items: center; gap: 14px; height: 100%; min-width: 0; flex-shrink: 0;">
          <button type="button" class="btn-toggle-expand omni-btn omni-btn-ghost omni-btn-sm" aria-expanded="${this.isExpanded ? 'true' : 'false'}" title="${this.isExpanded ? 'Collapse Trade Manager' : 'Expand Trade Manager'}" style="padding: 0 4px; gap: 6px; color: var(--omni-fg-muted);">
            ${omniIcon(this.isExpanded ? 'chevronDown' : 'chevronRight', 13)}
            <span style="color: var(--omni-fg); font-size: 11px; font-weight: 600; letter-spacing: 0.05em;">POSITIONS</span>
          </button>

          ${
            this.isExpanded
              ? `
            <div role="tablist" class="omni-tabs">
              <button type="button" role="tab" aria-selected="${this.activeTab === 'positions'}" class="tab-btn omni-tab" data-tab="positions">
                Open <span class="omni-tab-count">${posCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${this.activeTab === 'history'}" class="tab-btn omni-tab" data-tab="history">
                History <span class="omni-tab-count">${histCount}</span>
              </button>
              <button type="button" role="tab" aria-selected="${this.activeTab === 'analytics'}" class="tab-btn omni-tab" data-tab="analytics">
                Analytics
              </button>
            </div>
          `
              : ''
          }
        </div>

        <!-- Right: Calm Flat Inline Metrics -->
        <div style="display: flex; align-items: center; gap: 14px; white-space: nowrap; flex-shrink: 0; font-size: 11.5px;">
          <div style="display: flex; align-items: center; gap: 6px; color: var(--omni-fg-muted);">
            <span class="omni-dot ${env === 'live' ? 'omni-dot-neg' : env === 'demo' ? 'omni-dot-warn' : 'omni-dot-pos'}"></span>
            <span style="color: var(--omni-fg); font-weight: 500;">${escapeHtml(brokerName)}</span>
            <span class="omni-num" style="font-size: 11px;">${escapeHtml(accNum)}</span>
          </div>
          <span style="width: 1px; height: 12px; background: var(--omni-border);"></span>
          <div style="display: flex; align-items: center; gap: 14px;">
            <span style="color: var(--omni-fg-muted);">Bal <strong class="omni-panel-balance-val omni-num" style="color: var(--omni-fg-bright); font-weight: 550; margin-left: 3px;">${escapeHtml(balanceText)}</strong></span>
            <span style="color: var(--omni-fg-muted);">Eq <strong class="omni-panel-equity-val omni-num" style="color: var(--omni-fg-bright); font-weight: 550; margin-left: 3px;">${escapeHtml(equityText)}</strong></span>
            <span style="color: var(--omni-fg-muted);">PnL <strong class="omni-panel-unrealized-pnl omni-num" style="color: ${pnlColor}; font-weight: 600; margin-left: 3px;">${escapeHtml(pnlFormatted)}</strong></span>
          </div>

          ${
            posCount > 0
              ? `
            <span style="width: 1px; height: 12px; background: var(--omni-border);"></span>
            <span class="omni-close-all-wrap">
              <button type="button" class="btn-close-all omni-btn omni-btn-danger omni-btn-xs">
                Close all (${posCount})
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
        <div class="omni-panel-body" style="flex: 1; overflow-y: auto; overflow-x: auto; padding: 0; background: var(--omni-bg-canvas);">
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
          this.closeAllConfirming = false;
          this.render();
        }
      });
    });

    const closeAllWrap = this.contentEl.querySelector('.omni-close-all-wrap') as HTMLElement | null;
    closeAllWrap?.querySelector('.btn-close-all')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeAllConfirming = true;
      closeAllWrap.innerHTML = `
        <span style="font-size:11px;color:var(--omni-neg);margin-right:4px;">Close ${posCount}?</span>
        <button type="button" class="btn-confirm-close-all omni-btn omni-btn-danger-solid omni-btn-xs">Yes</button>
        <button type="button" class="btn-abort-close-all omni-btn omni-btn-ghost omni-btn-xs">No</button>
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
        <div class="omni-empty" style="height: 100%; min-height: 148px;">
          <div class="omni-empty-icon">${omniIcon('chartLine', 18)}</div>
          <div class="omni-empty-title">No open positions</div>
          <div class="omni-empty-sub">Use Quick Trade on any chart to enter.</div>
        </div>
      `;
    }

    const currency = BrokerRegistry.getInstance().getActiveAccount()?.currency || 'USD';
    return `
      <table class="omni-table" style="min-width: 720px; table-layout: fixed;">
        <thead>
          <tr>
            <th style="width: 12%;">Symbol</th>
            <th style="width: 7%;">Side</th>
            <th style="width: 8%; text-align: right;">Volume</th>
            <th style="width: 12%; text-align: right;">Entry</th>
            <th style="width: 12%; text-align: right;">Mark</th>
            <th style="width: 10%; text-align: right;">SL</th>
            <th style="width: 10%; text-align: right;">TP</th>
            <th style="width: 13%; text-align: right;">Unrealized</th>
            <th style="width: 16%; text-align: right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${this.positions
            .map((pos) => {
              const isBuy = pos.side === 'buy';
              const sideColor = isBuy ? 'var(--omni-pos)' : 'var(--omni-neg)';
              const pnl = pos.unrealizedPnL || 0;
              const pnlColor = pnl > 0 ? 'var(--omni-pos)' : pnl < 0 ? 'var(--omni-neg)' : 'var(--omni-fg)';
              const pnlFormatted = `${pnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(pnl), currency)}`;
              const safeId = escapeHtml(pos.id);
              const safeSym = escapeHtml(pos.symbol);
              const safeSl = pos.stopLoss ? escapeHtml(String(pos.stopLoss)) : '';
              const safeTp = pos.takeProfit ? escapeHtml(String(pos.takeProfit)) : '';

              return `
                <tr class="omni-pos-row" data-pos-id="${safeId}">
                  <td style="font-weight: 600; color: var(--omni-fg-bright);">${safeSym}</td>
                  <td><span style="color: ${sideColor}; font-weight: 600; font-size: 10.5px;">${isBuy ? 'LONG' : 'SHORT'}</span></td>
                  <td class="omni-num" style="text-align: right;">${escapeHtml(pos.volume)}</td>
                  <td class="omni-num" style="text-align: right;">${escapeHtml(pos.entryPrice)}</td>
                  <td class="omni-pos-cur omni-num" style="text-align: right; color: var(--omni-fg-bright);">${escapeHtml(pos.currentPrice)}</td>
                  <td class="omni-num" style="text-align: right; color: ${pos.stopLoss ? 'var(--omni-neg)' : 'var(--omni-fg-faint)'};">${safeSl || '—'}</td>
                  <td class="omni-num" style="text-align: right; color: ${pos.takeProfit ? 'var(--omni-pos)' : 'var(--omni-fg-faint)'};">${safeTp || '—'}</td>
                  <td class="omni-pos-pnl omni-num" style="text-align: right; font-weight: 600; color: ${pnlColor};">${escapeHtml(pnlFormatted)}</td>
                  <td style="text-align: right;">
                    <div style="display: inline-flex; align-items: center; gap: 4px;">
                      <button type="button" class="btn-be omni-btn omni-btn-secondary omni-btn-xs" data-id="${safeId}" data-entry="${escapeHtml(pos.entryPrice)}" title="Move stop loss to entry (Break-Even)">BE</button>
                      <button type="button" class="btn-edit-sl-tp omni-btn omni-btn-secondary omni-btn-xs" data-id="${safeId}" data-sym="${safeSym}" data-sl="${safeSl}" data-tp="${safeTp}" title="Edit SL/TP">SL/TP</button>
                      <button type="button" class="btn-partial-close omni-btn omni-btn-secondary omni-btn-xs" data-id="${safeId}" data-sym="${safeSym}" data-vol="${escapeHtml(pos.volume)}" title="Close 50% of position">50%</button>
                      <button type="button" class="btn-close-single omni-icon-btn" data-id="${safeId}" aria-label="Close ${safeSym} position" title="Close position" style="color: var(--omni-fg-muted);">${omniIcon('close', 12)}</button>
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
        <div class="omni-empty" style="height: 100%; min-height: 148px;">
          <div class="omni-empty-icon">${omniIcon('history', 18)}</div>
          <div class="omni-empty-title">No trade history</div>
          <div class="omni-empty-sub">Filled and closed orders appear here.</div>
        </div>
      `;
    }

    const currency = BrokerRegistry.getInstance().getActiveAccount()?.currency || 'USD';
    const truncatedNotice =
      this.history.length > 50
        ? `<div style="font-size:11px; color:var(--omni-fg-muted); padding:6px 12px; border-bottom:1px solid var(--omni-border-subtle);">Showing latest 50 of ${this.history.length} entries</div>`
        : '';

    return `
      ${truncatedNotice}
      <table class="omni-table" style="min-width: 700px; table-layout: fixed;">
        <thead>
          <tr>
            <th style="width: 11%;">Time</th>
            <th style="width: 12%;">Order ID</th>
            <th style="width: 12%;">Symbol</th>
            <th style="width: 8%;">Side</th>
            <th style="width: 10%;">Action</th>
            <th style="width: 10%; text-align: right;">Volume</th>
            <th style="width: 12%; text-align: right;">Fill</th>
            <th style="width: 11%;">Status</th>
            <th style="width: 14%; text-align: right;">Realized</th>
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
              const pnlColor = hasPnl ? (pnl > 0 ? 'var(--omni-pos)' : pnl < 0 ? 'var(--omni-neg)' : 'var(--omni-fg-muted)') : 'var(--omni-fg-faint)';
              const pnlText = hasPnl ? `${pnl >= 0 ? '+' : '-'}${formatMoney(Math.abs(pnl), currency)}` : '—';
              const orderIdStr = String(h.orderId || '');
              const execPrice = h.fillPrice || 0;

              return `
                <tr>
                  <td class="omni-num" style="color: var(--omni-fg-muted);">${escapeHtml(timeStr)}</td>
                  <td class="omni-num" style="color: var(--omni-fg-muted);">${escapeHtml(orderIdStr.slice(-10))}</td>
                  <td style="font-weight: 600; color: var(--omni-fg-bright);">${escapeHtml(h.symbol)}</td>
                  <td style="color: ${isBuy ? 'var(--omni-pos)' : 'var(--omni-neg)'}; font-weight: 600; font-size: 10.5px;">${escapeHtml(String(h.side || '').toUpperCase())}</td>
                  <td style="color: var(--omni-fg-muted); font-size: 11px;">${escapeHtml(h.action || 'TRADE')}</td>
                  <td class="omni-num" style="text-align: right;">${escapeHtml(h.volume)}</td>
                  <td class="omni-num" style="text-align: right; color: var(--omni-fg-bright);">${escapeHtml(execPrice)}</td>
                  <td><span class="omni-tag">${escapeHtml(h.status || 'FILLED')}</span></td>
                  <td class="omni-num" style="text-align: right; font-weight: 600; color: ${pnlColor};">${escapeHtml(pnlText)}</td>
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
      grossLoss > 0 ? (grossProfit / grossLoss).toFixed(2) : grossProfit > 0 ? '∞' : '—';

    return `
      <div class="omni-kpi-grid">
        <div class="omni-kpi-cell">
          <div class="omni-section-label" style="margin: 0;">Win Rate</div>
          <div class="omni-num" style="font-size: 20px; font-weight: 600; color: var(--omni-fg-bright); margin-top: 6px;">${winRate}%</div>
          <div style="font-size: 11px; color: var(--omni-fg-muted); margin-top: 3px;">${winningTrades.length}W · ${losingTrades.length}L</div>
        </div>

        <div class="omni-kpi-cell">
          <div class="omni-section-label" style="margin: 0;">Realized PnL</div>
          <div class="omni-num" style="font-size: 20px; font-weight: 600; color: ${totalRealized > 0 ? 'var(--omni-pos)' : totalRealized < 0 ? 'var(--omni-neg)' : 'var(--omni-fg-bright)'}; margin-top: 6px;">
            ${totalRealized >= 0 ? '+' : '-'}${escapeHtml(formatMoney(Math.abs(totalRealized), currency))}
          </div>
          <div style="font-size: 11px; color: var(--omni-fg-muted); margin-top: 3px;">${closedTrades.length} closed</div>
        </div>

        <div class="omni-kpi-cell">
          <div class="omni-section-label" style="margin: 0;">Open</div>
          <div class="omni-num" style="font-size: 20px; font-weight: 600; color: var(--omni-fg-bright); margin-top: 6px;">${this.positions.length}</div>
          <div style="font-size: 11px; color: var(--omni-fg-muted); margin-top: 3px;">Active positions</div>
        </div>

        <div class="omni-kpi-cell">
          <div class="omni-section-label" style="margin: 0;">Profit Factor</div>
          <div class="omni-num" style="font-size: 20px; font-weight: 600; color: var(--omni-fg-bright); margin-top: 6px;">${profitFactor}</div>
          <div style="font-size: 11px; color: var(--omni-fg-muted); margin-top: 3px;">Gross W / L</div>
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
            this.toast(`Break-even set (SL: ${entry})`);
            this.pendingHistoryRefresh = true;
            void this.refresh();
          } catch (err: any) {
            btn.disabled = false;
            this.toast(`Break-even failed: ${err.message}`);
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
            this.toast('Position closed at market.');
            this.pendingHistoryRefresh = true;
            void this.refresh();
          } catch (err: any) {
            btn.disabled = false;
            this.toast(`Close failed: ${err.message}`);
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
              this.toast(`Volume ${vol} too small to split (min ${spec.minVolume}).`);
              return;
            }
            await registry.closePosition(id, halfVol);
            this.toast(`Closed 50% (${halfVol}).`);
            this.pendingHistoryRefresh = true;
            void this.refresh();
          } catch (err: any) {
            btn.disabled = false;
            this.toast(`Partial close failed: ${err.message}`);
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
    modal.className = 'omni-overlay';

    const card = document.createElement('div');
    card.className = 'omni-dialog';
    card.style.width = 'min(380px, 94vw)';

    card.innerHTML = `
      <div class="omni-dialog-head">
        <div>
          <h3 id="omni-edit-pos-title" class="omni-dialog-title">Edit Protection</h3>
          <p class="omni-dialog-sub">${escapeHtml(symbol)}</p>
        </div>
        <button type="button" class="omni-dialog-close btn-cancel" aria-label="Close dialog">${omniIcon('close', 14)}</button>
      </div>

      <form class="edit-pos-form" style="display: flex; flex-direction: column;">
        <div class="omni-dialog-body">
          <div class="omni-field">
            <label for="omni-edit-pos-sl" class="omni-field-label">Stop Loss</label>
            <input id="omni-edit-pos-sl" type="number" step="any" min="0" name="sl" value="${escapeHtml(currentSl)}" placeholder="None" class="omni-input omni-num" style="width: 100%;" />
          </div>

          <div class="omni-field">
            <label for="omni-edit-pos-tp" class="omni-field-label">Take Profit</label>
            <input id="omni-edit-pos-tp" type="number" step="any" min="0" name="tp" value="${escapeHtml(currentTp)}" placeholder="None" class="omni-input omni-num" style="width: 100%;" />
          </div>

          <div class="edit-pos-error" role="alert" style="font-size: 11.5px; color: var(--omni-neg);"></div>
        </div>

        <div class="omni-dialog-foot omni-dialog-foot-end">
          <button type="button" class="omni-btn omni-btn-secondary btn-cancel">Cancel</button>
          <button type="submit" class="omni-btn omni-btn-primary">Save</button>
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
        this.toast(`Protection updated for ${symbol}`);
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
