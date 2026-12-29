/**
 * OmniTrading - Unified Precision Terminal Design System
 *
 * Monochrome-first visual language inspired by Orca.dev, Linear, and
 * Hyperliquid, anchored directly to Vela's native --vela-* CSS tokens.
 * Color is reserved strictly for financial meaning (bull/bear/PnL) and
 * subtle 6px status dots.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

const DESIGN_STYLE_ID = 'omni-design-system';

const DESIGN_SYSTEM_CSS = `
:root {
  --omni-bg-canvas: var(--vela-bg, #0d0e12);
  --omni-bg-surface: var(--vela-surface, #111216);
  --omni-bg-elev: var(--vela-surface-elev, #16181d);
  --omni-bg-input: rgba(255, 255, 255, 0.035);
  --omni-bg-hover: var(--vela-hover, rgba(255, 255, 255, 0.055));
  --omni-bg-active: var(--vela-active, rgba(255, 255, 255, 0.09));
  --omni-border: var(--vela-border, rgba(255, 255, 255, 0.09));
  --omni-border-subtle: rgba(255, 255, 255, 0.055);
  --omni-border-strong: var(--vela-border-strong, rgba(255, 255, 255, 0.18));
  --omni-fg: var(--vela-fg, #d1d4dc);
  --omni-fg-bright: var(--vela-fg-bright, #f4f5f7);
  --omni-fg-muted: var(--vela-fg-muted, #868a96);
  --omni-fg-faint: rgba(255, 255, 255, 0.34);
  --omni-primary-bg: #f0f3fa;
  --omni-primary-fg: #0c0d11;
  --omni-primary-hover: #ffffff;
  --omni-pos: #10b981;
  --omni-pos-soft: rgba(16, 185, 129, 0.12);
  --omni-neg: #ef4444;
  --omni-neg-soft: rgba(239, 68, 68, 0.12);
  --omni-warn: #eab308;
  --omni-warn-soft: rgba(234, 179, 8, 0.12);
  --omni-info: #60a5fa;
  --omni-info-soft: rgba(96, 165, 250, 0.12);
  --omni-radius-sm: var(--vela-radius-sm, 4px);
  --omni-radius-md: var(--vela-radius-md, 6px);
  --omni-radius-lg: var(--vela-radius-lg, 10px);
  --omni-ease: var(--vela-ease, cubic-bezier(0.22, 1, 0.36, 1));
  --omni-dur: var(--vela-dur-fast, 100ms);
  --omni-font: var(--vela-font, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
  --omni-mono: var(--vela-font-mono, 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  --omni-shadow-dialog: 0 24px 64px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.06);
  --omni-shadow-menu: 0 12px 32px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06);
  --omni-backdrop: rgba(6, 7, 10, 0.68);
  --omni-chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%23868a96' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='4 6 8 10 12 6'/%3E%3C/svg%3E");
}

[data-theme="light"] {
  --omni-bg-canvas: var(--vela-bg, #ffffff);
  --omni-bg-surface: var(--vela-surface, #f7f8fa);
  --omni-bg-elev: var(--vela-surface-elev, #ffffff);
  --omni-bg-input: rgba(15, 23, 42, 0.035);
  --omni-bg-hover: var(--vela-hover, rgba(15, 23, 42, 0.048));
  --omni-bg-active: var(--vela-active, rgba(15, 23, 42, 0.08));
  --omni-border: var(--vela-border, rgba(15, 23, 42, 0.11));
  --omni-border-subtle: rgba(15, 23, 42, 0.07);
  --omni-border-strong: var(--vela-border-strong, rgba(15, 23, 42, 0.22));
  --omni-fg: var(--vela-fg, #1f2937);
  --omni-fg-bright: var(--vela-fg-bright, #09090b);
  --omni-fg-muted: var(--vela-fg-muted, #64748b);
  --omni-fg-faint: rgba(15, 23, 42, 0.36);
  --omni-primary-bg: #111318;
  --omni-primary-fg: #ffffff;
  --omni-primary-hover: #242833;
  --omni-shadow-dialog: 0 24px 60px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(15, 23, 42, 0.08);
  --omni-shadow-menu: 0 10px 28px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.08);
  --omni-backdrop: rgba(15, 23, 42, 0.36);
  --omni-chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%2364748b' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='4 6 8 10 12 6'/%3E%3C/svg%3E");
}

/* ---- Dialogs & Overlays ---- */
.omni-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--omni-backdrop);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-family: var(--omni-font);
  color: var(--omni-fg);
}

.omni-dialog {
  display: flex;
  flex-direction: column;
  width: min(460px, 94vw);
  max-height: min(86vh, 780px);
  background: var(--omni-bg-elev);
  border: 1px solid var(--omni-border);
  border-radius: var(--omni-radius-lg);
  box-shadow: var(--omni-shadow-dialog);
  overflow: hidden;
  color: var(--omni-fg);
  font-family: var(--omni-font);
  font-size: 12.5px;
  animation: omni-fade-in 150ms var(--omni-ease);
}

.omni-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--omni-border-subtle);
  flex: none;
}

.omni-dialog-head-text {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.omni-dialog-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--omni-fg-bright);
  line-height: 1.3;
}

.omni-dialog-sub {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--omni-fg-muted);
  line-height: 1.4;
}

.omni-dialog-body {
  padding: 16px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.omni-dialog-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 18px;
  border-top: 1px solid var(--omni-border-subtle);
  background: var(--omni-bg-surface);
  flex: none;
}

.omni-dialog-foot-end {
  justify-content: flex-end;
}

.omni-dialog-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: var(--omni-radius-md);
  background: transparent;
  color: var(--omni-fg-muted);
  cursor: pointer;
  flex: none;
  transition: background var(--omni-dur) var(--omni-ease), color var(--omni-dur) var(--omni-ease);
}

.omni-dialog-close:hover {
  background: var(--omni-bg-hover);
  color: var(--omni-fg-bright);
}

/* ---- Buttons ---- */
.omni-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--omni-radius-md);
  border: 1px solid transparent;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--omni-dur) var(--omni-ease), border-color var(--omni-dur) var(--omni-ease), color var(--omni-dur) var(--omni-ease), opacity var(--omni-dur) var(--omni-ease);
}

.omni-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.omni-btn:focus-visible,
.omni-icon-btn:focus-visible,
.omni-select:focus-visible,
.omni-input:focus-visible,
.omni-tab:focus-visible,
.omni-seg-btn:focus-visible,
.omni-menu-item:focus-visible,
.omni-switch input:focus-visible + .omni-switch-track {
  outline: 1.5px solid var(--omni-border-strong);
  outline-offset: 2px;
}

.omni-btn-sm {
  height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
}

.omni-btn-xs {
  height: 22px;
  padding: 0 7px;
  font-size: 11px;
  border-radius: var(--omni-radius-sm);
}

.omni-btn-primary {
  background: var(--omni-primary-bg);
  color: var(--omni-primary-fg);
  font-weight: 600;
}

.omni-btn-primary:hover:not(:disabled) {
  background: var(--omni-primary-hover);
}

.omni-btn-secondary {
  background: transparent;
  border-color: var(--omni-border);
  color: var(--omni-fg);
}

.omni-btn-secondary:hover:not(:disabled) {
  background: var(--omni-bg-hover);
  border-color: var(--omni-border-strong);
  color: var(--omni-fg-bright);
}

.omni-btn-ghost {
  background: transparent;
  color: var(--omni-fg-muted);
}

.omni-btn-ghost:hover:not(:disabled) {
  background: var(--omni-bg-hover);
  color: var(--omni-fg-bright);
}

.omni-btn-danger {
  background: var(--omni-neg-soft);
  border-color: rgba(239, 68, 68, 0.3);
  color: var(--omni-neg);
}

.omni-btn-danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.2);
  border-color: rgba(239, 68, 68, 0.5);
}

.omni-btn-danger-solid {
  background: var(--omni-neg);
  color: #ffffff;
  font-weight: 600;
}

.omni-btn-danger-solid:hover:not(:disabled) {
  filter: brightness(1.08);
}

.omni-btn-buy {
  background: #089981;
  color: #ffffff;
  font-weight: 600;
}

.omni-btn-sell {
  background: #f23645;
  color: #ffffff;
  font-weight: 600;
}

.omni-btn-buy:hover:not(:disabled),
.omni-btn-sell:hover:not(:disabled) {
  filter: brightness(1.1);
}

.omni-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--omni-radius-sm);
  background: transparent;
  color: var(--omni-fg-muted);
  cursor: pointer;
  flex: none;
  transition: background var(--omni-dur) var(--omni-ease), color var(--omni-dur) var(--omni-ease);
}

.omni-icon-btn:hover:not(:disabled) {
  background: var(--omni-bg-hover);
  color: var(--omni-fg-bright);
}

/* ---- Inputs & Custom-Chevron Selects (zero truncation) ---- */
.omni-input,
.omni-select {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--omni-radius-md);
  border: 1px solid var(--omni-border);
  background: var(--omni-bg-input);
  color: var(--omni-fg-bright);
  font-family: inherit;
  font-size: 12px;
  outline: none;
  box-sizing: border-box;
  transition: border-color var(--omni-dur) var(--omni-ease), background var(--omni-dur) var(--omni-ease);
}

.omni-input:hover,
.omni-select:hover {
  border-color: var(--omni-border-strong);
}

.omni-input:focus,
.omni-select:focus {
  border-color: var(--omni-border-strong);
  background: var(--omni-bg-hover);
}

.omni-input::placeholder {
  color: var(--omni-fg-faint);
}

.omni-select {
  appearance: none;
  -webkit-appearance: none;
  padding-right: 28px;
  background-image: var(--omni-chevron);
  background-repeat: no-repeat;
  background-position: right 9px center;
  background-size: 12px 12px;
  cursor: pointer;
}

.omni-select option {
  background: #16181d;
  color: #f4f5f7;
}

[data-theme="light"] .omni-select option {
  background: #ffffff;
  color: #09090b;
}

.omni-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.omni-field-label {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--omni-fg-muted);
}

.omni-field-help {
  font-size: 11px;
  color: var(--omni-fg-muted);
  opacity: 0.85;
  line-height: 1.4;
}

/* ---- Minimalist Pill Toggle Switch ---- */
.omni-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  flex: none;
  line-height: 0;
}

.omni-switch input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
  pointer-events: none;
}

.omni-switch-track {
  position: relative;
  display: inline-block;
  width: 30px;
  height: 16px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.08);
  transition: background 140ms var(--omni-ease), border-color 140ms var(--omni-ease);
}

[data-theme="light"] .omni-switch-track {
  background: rgba(15, 23, 42, 0.16);
  border-color: rgba(15, 23, 42, 0.08);
}

.omni-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #a1a1aa;
  transition: transform 140ms var(--omni-ease), background 140ms var(--omni-ease);
}

[data-theme="light"] .omni-switch-thumb {
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
}

.omni-switch input:checked + .omni-switch-track {
  background: var(--omni-primary-bg);
  border-color: var(--omni-primary-bg);
}

.omni-switch input:checked + .omni-switch-track .omni-switch-thumb {
  transform: translateX(14px);
  background: var(--omni-primary-fg);
}

/* ---- Settings Sections & Rows ---- */
.omni-section-label {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--omni-fg-muted);
  margin: 4px 0 2px;
}

.omni-rows {
  display: flex;
  flex-direction: column;
}

.omni-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 40px;
  padding: 6px 0;
  border-bottom: 1px solid var(--omni-border-subtle);
}

.omni-row:last-child {
  border-bottom: none;
}

.omni-row-label {
  font-size: 12.5px;
  color: var(--omni-fg);
  line-height: 1.35;
}

.omni-row-desc {
  font-size: 11px;
  color: var(--omni-fg-muted);
  margin-top: 1px;
  line-height: 1.35;
}

.omni-row-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/* ---- Quiet Dot Tags (replaces rainbow neon badges) ---- */
.omni-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--omni-radius-sm);
  background: var(--omni-bg-hover);
  border: 1px solid var(--omni-border-subtle);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.01em;
  color: var(--omni-fg-muted);
  white-space: nowrap;
  flex: none;
}

.omni-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  display: inline-block;
}

.omni-dot-pos { background: var(--omni-pos); }
.omni-dot-neg { background: var(--omni-neg); }
.omni-dot-warn { background: var(--omni-warn); }
.omni-dot-info { background: var(--omni-info); }
.omni-dot-muted { background: var(--omni-fg-muted); }

/* ---- Hairline Left-Edge Callout ---- */
.omni-callout {
  padding: 9px 12px;
  border-left: 2px solid var(--omni-border-strong);
  background: var(--omni-bg-input);
  border-radius: 0 var(--omni-radius-md) var(--omni-radius-md) 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--omni-fg-muted);
}

.omni-callout strong {
  color: var(--omni-fg-bright);
  font-weight: 600;
}

.omni-callout-warn { border-left-color: var(--omni-warn); }
.omni-callout-neg { border-left-color: var(--omni-neg); }
.omni-callout-pos { border-left-color: var(--omni-pos); }

/* ---- Underline Tabs ---- */
.omni-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 100%;
}

.omni-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 10px;
  border: none;
  background: transparent;
  color: var(--omni-fg-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--omni-dur) var(--omni-ease);
}

.omni-tab:hover {
  color: var(--omni-fg-bright);
}

.omni-tab[aria-selected="true"] {
  color: var(--omni-fg-bright);
  font-weight: 600;
}

.omni-tab[aria-selected="true"]::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 0;
  height: 1.5px;
  background: var(--omni-fg-bright);
  border-radius: 2px 2px 0 0;
}

.omni-tab-count {
  font-size: 10.5px;
  font-family: var(--omni-mono);
  font-variant-numeric: tabular-nums;
  color: var(--omni-fg-muted);
  background: var(--omni-bg-hover);
  padding: 1px 5px;
  border-radius: var(--omni-radius-sm);
  line-height: 1.3;
}

/* ---- Segmented Control ---- */
.omni-segmented {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  gap: 2px;
  border-radius: var(--omni-radius-md);
  background: var(--omni-bg-input);
  border: 1px solid var(--omni-border-subtle);
}

.omni-seg-btn {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: var(--omni-radius-sm);
  background: transparent;
  color: var(--omni-fg-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--omni-dur) var(--omni-ease), color var(--omni-dur) var(--omni-ease);
}

.omni-seg-btn:hover {
  color: var(--omni-fg-bright);
}

.omni-seg-btn[aria-pressed="true"] {
  background: var(--omni-bg-active);
  color: var(--omni-fg-bright);
  font-weight: 600;
}

/* ---- Data Tables & Numerics ---- */
.omni-num {
  font-family: var(--omni-mono);
  font-variant-numeric: tabular-nums;
}

.omni-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  text-align: left;
}

.omni-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 7px 12px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--omni-fg-muted);
  background: var(--omni-bg-surface);
  border-bottom: 1px solid var(--omni-border);
  white-space: nowrap;
}

.omni-table tbody td {
  padding: 7px 12px;
  border-bottom: 1px solid var(--omni-border-subtle);
  color: var(--omni-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.omni-table tbody tr:hover td {
  background: var(--omni-bg-hover);
}

/* ---- Borderless Empty State ---- */
.omni-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 132px;
  padding: 20px;
  text-align: center;
  color: var(--omni-fg-muted);
}

.omni-empty-icon {
  color: var(--omni-fg-faint);
  margin-bottom: 2px;
}

.omni-empty-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--omni-fg);
}

.omni-empty-sub {
  font-size: 11.5px;
  color: var(--omni-fg-muted);
}

/* ---- Floating Menus / Popovers ---- */
.omni-menu {
  position: fixed;
  z-index: 10000;
  min-width: 168px;
  padding: 4px;
  background: var(--omni-bg-elev);
  border: 1px solid var(--omni-border);
  border-radius: var(--omni-radius-md);
  box-shadow: var(--omni-shadow-menu);
  font-family: var(--omni-font);
  font-size: 12px;
  color: var(--omni-fg);
  display: flex;
  flex-direction: column;
  gap: 1px;
  animation: omni-fade-in 100ms var(--omni-ease);
}

.omni-menu-title {
  padding: 5px 8px 4px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--omni-fg-muted);
}

.omni-menu-sep {
  height: 1px;
  background: var(--omni-border-subtle);
  margin: 4px 2px;
}

.omni-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: var(--omni-radius-sm);
  background: transparent;
  color: var(--omni-fg);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background var(--omni-dur) var(--omni-ease), color var(--omni-dur) var(--omni-ease);
}

.omni-menu-item:hover {
  background: var(--omni-bg-hover);
  color: var(--omni-fg-bright);
}

.omni-menu-item.active {
  background: var(--omni-bg-active);
  color: var(--omni-fg-bright);
  font-weight: 500;
}

.omni-menu-item.danger {
  color: var(--omni-neg);
}

.omni-menu-item.danger:hover {
  background: var(--omni-neg-soft);
  color: var(--omni-neg);
}

/* ---- Subtle Custom Scrollbars (replaces chunky browser defaults) ---- */
.omni-dialog,
.omni-dialog *,
.omni-panel-body,
.omni-panel-docked-header,
.vw-list,
.omni-broker-sidebar,
.omni-broker-list-scroll,
.omni-adapter-detail {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.14) transparent;
}

[data-theme="light"] .omni-dialog,
[data-theme="light"] .omni-dialog *,
[data-theme="light"] .omni-panel-body,
[data-theme="light"] .omni-panel-docked-header,
[data-theme="light"] .vw-list,
[data-theme="light"] .omni-broker-sidebar,
[data-theme="light"] .omni-broker-list-scroll,
[data-theme="light"] .omni-adapter-detail {
  scrollbar-color: rgba(15, 23, 42, 0.18) transparent;
}

.omni-dialog::-webkit-scrollbar,
.omni-dialog *::-webkit-scrollbar,
.omni-panel-body::-webkit-scrollbar,
.omni-panel-docked-header::-webkit-scrollbar,
.vw-list::-webkit-scrollbar,
.omni-broker-sidebar::-webkit-scrollbar,
.omni-broker-list-scroll::-webkit-scrollbar,
.omni-adapter-detail::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.omni-dialog::-webkit-scrollbar-track,
.omni-dialog *::-webkit-scrollbar-track,
.omni-panel-body::-webkit-scrollbar-track,
.omni-panel-docked-header::-webkit-scrollbar-track,
.vw-list::-webkit-scrollbar-track,
.omni-broker-sidebar::-webkit-scrollbar-track,
.omni-broker-list-scroll::-webkit-scrollbar-track,
.omni-adapter-detail::-webkit-scrollbar-track {
  background: transparent;
}

.omni-dialog::-webkit-scrollbar-thumb,
.omni-dialog *::-webkit-scrollbar-thumb,
.omni-panel-body::-webkit-scrollbar-thumb,
.omni-panel-docked-header::-webkit-scrollbar-thumb,
.vw-list::-webkit-scrollbar-thumb,
.omni-broker-sidebar::-webkit-scrollbar-thumb,
.omni-broker-list-scroll::-webkit-scrollbar-thumb,
.omni-adapter-detail::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.12);
  border-radius: 999px;
}

.omni-dialog::-webkit-scrollbar-thumb:hover,
.omni-dialog *::-webkit-scrollbar-thumb:hover,
.omni-panel-body::-webkit-scrollbar-thumb:hover,
.vw-list::-webkit-scrollbar-thumb:hover,
.omni-broker-list-scroll::-webkit-scrollbar-thumb:hover,
.omni-adapter-detail::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.24);
}

[data-theme="light"] .omni-dialog::-webkit-scrollbar-thumb,
[data-theme="light"] .omni-dialog *::-webkit-scrollbar-thumb,
[data-theme="light"] .omni-panel-body::-webkit-scrollbar-thumb,
[data-theme="light"] .vw-list::-webkit-scrollbar-thumb,
[data-theme="light"] .omni-broker-list-scroll::-webkit-scrollbar-thumb,
[data-theme="light"] .omni-adapter-detail::-webkit-scrollbar-thumb {
  background: rgba(15, 23, 42, 0.16);
}

[data-theme="light"] .omni-dialog::-webkit-scrollbar-thumb:hover,
[data-theme="light"] .omni-dialog *::-webkit-scrollbar-thumb:hover,
[data-theme="light"] .omni-panel-body::-webkit-scrollbar-thumb:hover,
[data-theme="light"] .vw-list::-webkit-scrollbar-thumb:hover,
[data-theme="light"] .omni-broker-list-scroll::-webkit-scrollbar-thumb:hover,
[data-theme="light"] .omni-adapter-detail::-webkit-scrollbar-thumb:hover {
  background: rgba(15, 23, 42, 0.28);
}

/* ---- Broker Modal Specific Layout ---- */
.omni-broker-card {
  width: min(740px, 94vw);
  max-height: min(620px, 88vh);
  min-height: 440px;
}

.omni-broker-body {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.omni-broker-sidebar {
  width: 216px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--omni-bg-surface);
  border-right: 1px solid var(--omni-border-subtle);
  overflow: hidden;
}

.omni-broker-list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 8px;
}

.omni-broker-guardrails {
  flex: none;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--omni-border-subtle);
  font-size: 11px;
  color: var(--omni-fg-muted);
  line-height: 1.4;
}

.omni-broker-item {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: var(--omni-radius-md);
  background: transparent;
  color: var(--omni-fg);
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: background var(--omni-dur) var(--omni-ease);
}

.omni-broker-item:hover {
  background: var(--omni-bg-hover);
}

.omni-broker-item[aria-pressed="true"] {
  background: var(--omni-bg-active);
  color: var(--omni-fg-bright);
}

.omni-broker-item[aria-pressed="true"]::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  bottom: 7px;
  width: 2px;
  border-radius: 2px;
  background: var(--omni-fg-bright);
}

.omni-adapter-detail {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 20px 24px 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.omni-acc-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 78px;
  align-items: center;
  gap: 14px;
  padding: 11px 0;
  border-bottom: 1px solid var(--omni-border-subtle);
}

.omni-acc-row:last-child {
  border-bottom: none;
}

/* ---- Trade Manager KPI Grid ---- */
.omni-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  border-top: 1px solid var(--omni-border-subtle);
  border-bottom: 1px solid var(--omni-border-subtle);
}

.omni-kpi-cell {
  padding: 14px 16px;
  border-right: 1px solid var(--omni-border-subtle);
}

.omni-kpi-cell:last-child {
  border-right: none;
}

/* ---- Subtle Toast ---- */
.vela-alert-toast {
  position: fixed;
  bottom: 44px;
  right: 20px;
  z-index: 10000;
  background: var(--omni-bg-elev);
  border: 1px solid var(--omni-border-strong);
  box-shadow: var(--omni-shadow-menu);
  color: var(--omni-fg-bright);
  padding: 9px 14px;
  border-radius: var(--omni-radius-md);
  font-family: var(--omni-font);
  font-size: 12px;
  font-weight: 500;
  animation: toast-in 160ms var(--omni-ease);
}

/* ---- Legacy Class Compatibility Bridge (ct-overlay / ct-card / ct-btn) ---- */
.ct-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--omni-backdrop);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  font-family: var(--omni-font);
}

.ct-card {
  width: min(560px, 94vw);
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: 20px 22px;
  border: 1px solid var(--omni-border);
  border-radius: var(--omni-radius-lg);
  background: var(--omni-bg-elev);
  color: var(--omni-fg);
  box-shadow: var(--omni-shadow-dialog);
  font-family: var(--omni-font);
}

.ct-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 13px;
  border: 1px solid transparent;
  border-radius: var(--omni-radius-md);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background var(--omni-dur) var(--omni-ease), border-color var(--omni-dur) var(--omni-ease), color var(--omni-dur) var(--omni-ease);
}

.ct-btn-primary {
  background: var(--omni-primary-bg);
  color: var(--omni-primary-fg);
  font-weight: 600;
}

.ct-btn-primary:hover {
  background: var(--omni-primary-hover);
}

.ct-btn-secondary {
  background: transparent;
  border-color: var(--omni-border);
  color: var(--omni-fg);
}

.ct-btn-secondary:hover {
  background: var(--omni-bg-hover);
  border-color: var(--omni-border-strong);
  color: var(--omni-fg-bright);
}

.ct-btn-ghost {
  background: transparent;
  color: var(--omni-fg-muted);
}

.ct-btn-ghost:hover {
  background: var(--omni-bg-hover);
  color: var(--omni-fg-bright);
}

.ct-btn-danger {
  background: var(--omni-neg-soft);
  border: 1px solid rgba(239, 68, 68, 0.32);
  color: var(--omni-neg);
}

.ct-btn-danger:hover {
  background: rgba(239, 68, 68, 0.2);
}

/* ---- Watchlist refinements ---- */
.vw-row {
  border-bottom: 1px solid var(--omni-border-subtle) !important;
  transition: background var(--omni-dur) var(--omni-ease);
}

.vw-row:hover {
  background: var(--omni-bg-hover) !important;
}

.vw-row.active {
  background: var(--omni-bg-active) !important;
  border-left: 2px solid var(--omni-fg-bright) !important;
}

.vw-row .vcol-del-btn {
  opacity: 0;
  transition: opacity var(--omni-dur) var(--omni-ease);
}

.vw-row:hover .vcol-del-btn,
.vw-row:focus-within .vcol-del-btn {
  opacity: 0.85;
}
`;

export function installOmniDesignSystem(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(DESIGN_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DESIGN_STYLE_ID;
  style.textContent = DESIGN_SYSTEM_CSS;
  document.head.appendChild(style);
}
