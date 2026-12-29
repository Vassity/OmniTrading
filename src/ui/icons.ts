/**
 * OmniTrading - Crisp Monochrome Stroke Icon Kit
 *
 * Minimalist geometric SVG icons matching Vela's native 1.4-1.6px stroke
 * aesthetic. Replaces emojis across all modals, panels, menus, and controls.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

export type OmniIconName =
  | 'bolt'
  | 'shield'
  | 'sliders'
  | 'close'
  | 'check'
  | 'chevronDown'
  | 'chevronRight'
  | 'bell'
  | 'clock'
  | 'code'
  | 'plus'
  | 'trash'
  | 'edit'
  | 'externalLink'
  | 'chartLine'
  | 'history'
  | 'analytics'
  | 'tag'
  | 'info'
  | 'refresh'
  | 'warning'
  | 'link'
  | 'palette'
  | 'layers'
  | 'play'
  | 'pause'
  | 'stepForward'
  | 'jump'
  | 'volume'
  | 'save'
  | 'rotateCcw'
  | 'moreVertical'
  | 'arrowUp'
  | 'arrowDown'
  | 'grip'
  | 'settings';

const ICON_PATHS: Record<OmniIconName, string> = {
  bolt: '<path d="M9.5 1.5L3.5 9h4.2l-.7 5.5 6-7.5H8.8l.7-5.5z"/>',
  shield: '<path d="M8 1.75L2.75 3.9v3.6c0 3.35 2.2 5.95 5.25 6.75 3.05-.8 5.25-3.4 5.25-6.75V3.9L8 1.75z"/><path d="M5.75 8.1l1.5 1.5 3-3.2"/>',
  sliders: '<line x1="2.5" y1="4.5" x2="13.5" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.5" fill="var(--omni-bg-elev, #16181d)"/><line x1="2.5" y1="8" x2="13.5" y2="8"/><circle cx="10.5" cy="8" r="1.5" fill="var(--omni-bg-elev, #16181d)"/><line x1="2.5" y1="11.5" x2="13.5" y2="11.5"/><circle cx="6.5" cy="11.5" r="1.5" fill="var(--omni-bg-elev, #16181d)"/>',
  close: '<line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/><line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/>',
  check: '<polyline points="3.2 8.4 6.5 11.7 12.8 4.4"/>',
  chevronDown: '<polyline points="4 6 8 10 12 6"/>',
  chevronRight: '<polyline points="6 4 10 8 6 12"/>',
  bell: '<path d="M4.2 10.6V6.4a3.8 3.8 0 0 1 7.6 0v4.2l1.2 1.8H3l1.2-1.8z"/><path d="M6.6 13.6a1.5 1.5 0 0 0 2.8 0"/>',
  clock: '<circle cx="8" cy="8" r="6"/><polyline points="8 4.8 8 8.2 10.4 9.6"/>',
  code: '<polyline points="5.2 4.5 2 8 5.2 11.5"/><polyline points="10.8 4.5 14 8 10.8 11.5"/><line x1="9.2" y1="3" x2="6.8" y2="13"/>',
  plus: '<line x1="8" y1="3" x2="8" y2="13"/><line x1="3" y1="8" x2="13" y2="8"/>',
  trash: '<polyline points="3 4.5 13 4.5"/><path d="M5.5 4.5V3.1a.6.6 0 0 1 .6-.6h3.8a.6.6 0 0 1 .6.6v1.4"/><path d="M4.3 4.5l.6 8.3a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.6-8.3"/>',
  edit: '<path d="M11.2 2.4a1.5 1.5 0 0 1 2.1 2.1L5.8 12l-3 .8.8-3 7.6-7.4z"/>',
  externalLink: '<path d="M9.5 2.5h4v4"/><line x1="13.2" y1="2.8" x2="7.2" y2="8.8"/><path d="M12.5 9.2v3.3a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3.3"/>',
  chartLine: '<path d="M2.5 2.5v11h11"/><polyline points="5 10.2 7.5 7.4 9.8 9.2 13 5"/>',
  history: '<path d="M3 8a5 5 0 1 0 1.4-3.5L3 6"/><polyline points="3 3.2 3 6 5.8 6"/><polyline points="8 5.2 8 8.2 10.2 9.4"/>',
  analytics: '<line x1="3" y1="13" x2="13" y2="13"/><rect x="3.5" y="7.5" width="2.2" height="5.5" rx=".4"/><rect x="6.9" y="4.5" width="2.2" height="8.5" rx=".4"/><rect x="10.3" y="6.2" width="2.2" height="6.8" rx=".4"/>',
  tag: '<path d="M2.5 8.4L8.4 2.5h5.1v5.1l-5.9 5.9a1.1 1.1 0 0 1-1.6 0L2.5 10a1.1 1.1 0 0 1 0-1.6z"/><circle cx="10.7" cy="5.3" r=".9" fill="currentColor" stroke="none"/>',
  info: '<circle cx="8" cy="8" r="6"/><line x1="8" y1="7.5" x2="8" y2="11"/><circle cx="8" cy="5.1" r=".7" fill="currentColor" stroke="none"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.5L13 6"/><polyline points="13 3.1 13 6 10.1 6"/>',
  warning: '<path d="M8 2.4L14 13H2L8 2.4z"/><line x1="8" y1="6.4" x2="8" y2="9.4"/><circle cx="8" cy="11.3" r=".6" fill="currentColor" stroke="none"/>',
  link: '<path d="M6.6 9.4a2.8 2.8 0 0 1 0-4l1.4-1.4a2.8 2.8 0 1 1 4 4l-.8.8"/><path d="M9.4 6.6a2.8 2.8 0 0 1 0 4L8 12a2.8 2.8 0 1 1-4-4l.8-.8"/>',
  palette: '<circle cx="8" cy="8" r="6"/><circle cx="6" cy="6" r=".8" fill="currentColor" stroke="none"/><circle cx="9.8" cy="5.8" r=".8" fill="currentColor" stroke="none"/><circle cx="10.6" cy="9" r=".8" fill="currentColor" stroke="none"/><circle cx="6.6" cy="10.3" r=".8" fill="currentColor" stroke="none"/>',
  layers: '<polygon points="8 2.4 13.8 5.6 8 8.8 2.2 5.6 8 2.4"/><polyline points="2.2 8.2 8 11.4 13.8 8.2"/><polyline points="2.2 10.8 8 14 13.8 10.8"/>',
  play: '<polygon points="4.5 3.2 12.6 8 4.5 12.8" fill="currentColor" stroke="none"/>',
  pause: '<rect x="4.2" y="3.2" width="2.6" height="9.6" rx=".6" fill="currentColor" stroke="none"/><rect x="9.2" y="3.2" width="2.6" height="9.6" rx=".6" fill="currentColor" stroke="none"/>',
  stepForward: '<polygon points="3.5 3.2 9.8 8 3.5 12.8" fill="currentColor" stroke="none"/><line x1="11.8" y1="3.2" x2="11.8" y2="12.8"/>',
  jump: '<line x1="3.2" y1="2.8" x2="3.2" y2="13.2"/><line x1="12.8" y1="2.8" x2="12.8" y2="13.2"/><polygon points="5.2 8 10.8 4.4 10.8 11.6" fill="currentColor" stroke="none"/>',
  volume: '<polygon points="2.6 6.2 5.4 6.2 8.8 3.4 8.8 12.6 5.4 9.8 2.6 9.8" fill="none"/><path d="M11 5.6a3.4 3.4 0 0 1 0 4.8"/><path d="M12.7 3.9a5.8 5.8 0 0 1 0 8.2"/>',
  save: '<path d="M3 3h8.2L13 4.8V13H3V3z"/><polyline points="5.5 3 5.5 6.4 10 6.4 10 3"/><rect x="5" y="9" width="6" height="4" rx=".4"/>',
  rotateCcw: '<polyline points="3 4.2 3 7.2 6 7.2"/><path d="M4.1 10.3a4.7 4.7 0 1 0 .3-4.9L3 7.2"/>',
  moreVertical: '<circle cx="8" cy="3.6" r=".95" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r=".95" fill="currentColor" stroke="none"/><circle cx="8" cy="12.4" r=".95" fill="currentColor" stroke="none"/>',
  arrowUp: '<line x1="8" y1="12.5" x2="8" y2="3.5"/><polyline points="4.5 7 8 3.5 11.5 7"/>',
  arrowDown: '<line x1="8" y1="3.5" x2="8" y2="12.5"/><polyline points="4.5 9 8 12.5 11.5 9"/>',
  grip: '<circle cx="5.6" cy="4" r=".9" fill="currentColor" stroke="none"/><circle cx="10.4" cy="4" r=".9" fill="currentColor" stroke="none"/><circle cx="5.6" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="10.4" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="5.6" cy="12" r=".9" fill="currentColor" stroke="none"/><circle cx="10.4" cy="12" r=".9" fill="currentColor" stroke="none"/>',
  settings: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.9v1.6M8 12.5v1.6M1.9 8h1.6M12.5 8h1.6M3.7 3.7l1.1 1.1M11.2 11.2l1.1 1.1M3.7 12.3l1.1-1.1M11.2 4.8l1.1-1.1"/>',
};

export function omniIcon(name: OmniIconName, size = 14, className = ''): string {
  const cls = className ? ` class="${className}"` : '';
  return `<svg${cls} viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;flex:none;">${ICON_PATHS[name]}</svg>`;
}
