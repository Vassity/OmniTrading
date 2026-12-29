import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { registerTheme } from '@luxalgo/vela';
import { escapeHtml, sanitizeCssColor } from './utils/html';
import {
  isPlainObject,
  readJsonStorage,
  readStringStorage,
  writeJsonStorage,
  writeStringStorage,
} from './utils/storage';
import { attachModalLifecycle } from './ui/modal';

export interface ChartThemePreset {
  id: string;
  name: string;
  background: string;
  textColor: string;
  gridColor: string;
  borderColor: string;
  upColor: string;
  downColor: string;
  fontFamily: string;
  isCustom?: boolean;
}

export const BUILTIN_THEMES: ChartThemePreset[] = [
  // 1. Light Theme 1: Slate Light (Slate Blue / Dark Charcoal on Light Gray) - Chart 0 (Top-Left)
  {
    id: 'slate-light',
    name: 'Slate Light',
    background: '#ddddde',
    textColor: '#1e293b',
    gridColor: 'rgba(203, 213, 225, 0.55)',
    borderColor: '#cbd5e1',
    upColor: '#7a8798',   // Elegant slate gray-blue bull candles
    downColor: '#4c4c4d', // Refined dark charcoal bear candles
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  // 2. Light Theme 2: Purple Light (Vivid Violet / Dark Gray on Light Gray) - Chart 1 (Top-Right)
  {
    id: 'purple-light',
    name: 'Purple Light',
    background: '#dededf',
    textColor: '#1e293b',
    gridColor: 'rgba(203, 213, 225, 0.55)',
    borderColor: '#cbd5e1',
    upColor: '#8f68b7',   // Vibrant purple bull candles
    downColor: '#424242', // Crisp dark graphite bear candles
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  // 3. Dark Theme 1: Crimson Dark (Crimson / Deep Wine on Obsidian Black) - Chart 2 (Bottom-Left)
  {
    id: 'crimson-dark',
    name: 'Crimson Dark',
    background: '#0c0f13',
    textColor: '#94a3b8',
    gridColor: 'rgba(30, 41, 59, 0.4)',
    borderColor: '#1e293b',
    upColor: '#cf382f',   // Vibrant crimson bull candles
    downColor: '#9b2925', // Deep red bear candles
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  // 4. Dark Theme 2: Amber Dark (Warm Amber / Bronze on Obsidian Black) - Chart 3 (Bottom-Right)
  {
    id: 'amber-dark',
    name: 'Amber Dark',
    background: '#0c0f13',
    textColor: '#94a3b8',
    gridColor: 'rgba(30, 41, 59, 0.4)',
    borderColor: '#1e293b',
    upColor: '#cb782f',   // Radiant amber orange bull candles
    downColor: '#51351e', // Rich deep bronze bear candles
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  // Classic themes
  {
    id: 'obsidian',
    name: 'Obsidian Emerald',
    background: '#0b0e11',
    textColor: '#94a3b8',
    gridColor: 'rgba(30, 41, 59, 0.4)',
    borderColor: '#1e293b',
    upColor: '#10b981',
    downColor: '#f43f5e',
    fontFamily: 'Inter, system-ui, sans-serif',
  },
  {
    id: 'minimal-light',
    name: 'Minimal Light (Red & Gray)',
    background: '#ffffff',
    textColor: '#1e293b',
    gridColor: 'rgba(226, 232, 240, 0.65)',
    borderColor: '#cbd5e1',
    upColor: '#64748b',   // Elegant slate gray bull candles
    downColor: '#dc2626', // Clean crimson red bear candles
    fontFamily: 'Inter, system-ui, sans-serif',
  },
];

const THEME_STORAGE_KEY = 'omni-active-theme';
const CUSTOM_THEMES_STORAGE_KEY = 'omni-custom-themes';

function sanitizeThemePreset(raw: unknown): ChartThemePreset | null {
  if (!isPlainObject(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  const fallback = BUILTIN_THEMES[4];
  return {
    id: raw.id,
    name: raw.name,
    background: sanitizeCssColor(raw.background, fallback.background),
    textColor: sanitizeCssColor(raw.textColor, fallback.textColor),
    gridColor: sanitizeCssColor(raw.gridColor, fallback.gridColor),
    borderColor: sanitizeCssColor(raw.borderColor, fallback.borderColor),
    upColor: sanitizeCssColor(raw.upColor, fallback.upColor),
    downColor: sanitizeCssColor(raw.downColor, fallback.downColor),
    fontFamily: typeof raw.fontFamily === 'string' && !/[;{}]/.test(raw.fontFamily)
      ? raw.fontFamily
      : fallback.fontFamily,
    isCustom: Boolean(raw.isCustom),
  };
}

export function getCustomThemes(): ChartThemePreset[] {
  const raw = readJsonStorage<unknown>(CUSTOM_THEMES_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.map(sanitizeThemePreset).filter((t): t is ChartThemePreset => t !== null);
}

export function saveCustomTheme(theme: ChartThemePreset): void {
  const sanitized = sanitizeThemePreset({ ...theme, isCustom: true });
  if (!sanitized) return;
  const custom = getCustomThemes().filter((t) => t.id !== sanitized.id);
  custom.unshift(sanitized);
  writeJsonStorage(CUSTOM_THEMES_STORAGE_KEY, custom);

  // Register with Vela so it appears immediately in Chart Settings -> Canvas -> Theme
  try {
    registerTheme({
      id: sanitized.id,
      label: sanitized.name,
      theme: {
        background: sanitized.background,
        textColor: sanitized.textColor,
        gridColor: sanitized.gridColor,
        borderColor: sanitized.borderColor,
        upColor: sanitized.upColor,
        downColor: sanitized.downColor,
        fontFamily: sanitized.fontFamily,
      },
    });
  } catch {
    /* ignore if already registered */
  }
}

export function deleteCustomTheme(themeId: string): void {
  const custom = getCustomThemes().filter((t) => t.id !== themeId);
  writeJsonStorage(CUSTOM_THEMES_STORAGE_KEY, custom);
}

export function isThemeLight(theme: ChartThemePreset): boolean {
  const bg = String(theme.background || '').trim().toLowerCase();
  const shortHex = bg.match(/^#([0-9a-f]{3})$/i);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split('').map((ch) => parseInt(ch + ch, 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128;
  }
  const longHex = bg.match(/^#([0-9a-f]{6})/i);
  if (longHex) {
    const r = parseInt(longHex[1].substring(0, 2), 16);
    const g = parseInt(longHex[1].substring(2, 4), 16);
    const b = parseInt(longHex[1].substring(4, 6), 16);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128;
  }
  const rgbMatch = bg.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128;
  }
  return bg === '#ffffff' || bg === '#f8fafc';
}

export function getAllThemes(): ChartThemePreset[] {
  return [...BUILTIN_THEMES, ...getCustomThemes()];
}

export function getSavedThemeId(): string {
  return readStringStorage(THEME_STORAGE_KEY, 'obsidian') || 'obsidian';
}

export function getSavedThemePreset(): ChartThemePreset {
  const id = getSavedThemeId();
  const all = getAllThemes();
  return all.find((t) => t.id === id) || all.find((t) => t.id === 'obsidian') || BUILTIN_THEMES[0];
}

/**
 * Register themes into Vela so they populate directly in Chart Settings -> Canvas -> Theme
 */
export function registerAllThemes(): void {
  getAllThemes().forEach((t) => {
    try {
      registerTheme({
        id: t.id,
        label: t.name,
        theme: {
          background: t.background,
          textColor: t.textColor,
          gridColor: t.gridColor,
          borderColor: t.borderColor,
          upColor: t.upColor,
          downColor: t.downColor,
          fontFamily: t.fontFamily,
        },
      });
    } catch {
      /* ignore if already registered */
    }
  });
}

export function applyTheme(workspace: VelaWorkspace, themeId: string): void {
  const all = getAllThemes();
  const preset = all.find((t) => t.id === themeId) || all.find((t) => t.id === 'obsidian') || BUILTIN_THEMES[0];
  try {
    // Re-enable global theme cascading if Quad Theme Palette previously disabled it
    (workspace as any).disableThemeCascade = false;
    workspace.setTheme(preset);
    writeStringStorage(THEME_STORAGE_KEY, preset.id);

    const isLight = isThemeLight(preset);
    document.documentElement.style.setProperty('--ct-bg', preset.background);
    document.documentElement.style.setProperty('--ct-panel', isLight ? '#f8fafc' : '#12161c');
    document.documentElement.style.setProperty('--ct-text', preset.textColor);
    document.documentElement.style.setProperty('--ct-muted', isLight ? '#64748b' : '#8b98a5');
    document.documentElement.style.setProperty('--ct-border', preset.borderColor);

    document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');

    if (typeof (window as any).__omniAutoSave === 'function') {
      (window as any).__omniAutoSave();
    }
  } catch (err) {
    console.error('[vela] Failed to set theme', err);
  }
}

/**
 * Dedicated Theme Settings & Management Modal.
 * Allows picking Obsidian Black, Minimal Light (Red & Gray), Custom Themes, or creating new ones.
 */
export function openThemeSettingsModal(
  workspace: VelaWorkspace,
  onApplied?: (theme: ChartThemePreset) => void,
): void {
  const modal = document.createElement('div');
  modal.className = 'ct-overlay omni-modal';

  const card = document.createElement('div');
  card.className = 'ct-card';
  card.style.maxWidth = '500px';
  modal.appendChild(card);

  const close = attachModalLifecycle({
    id: 'vela-theme-picker-modal',
    overlay: modal,
    dialog: card,
    titleId: 'vela-theme-picker-title',
  });

  const renderContent = () => {
    const all = getAllThemes();
    const activeId = getSavedThemeId();

    card.innerHTML = `
      <header class="ct-head">
        <div class="ct-mark" style="background: linear-gradient(135deg, #22d3a5, #4f8bff);">🎨</div>
        <div>
          <h1 id="vela-theme-picker-title">Chart Color Themes</h1>
          <p>Pick a pre-configured theme or build your own custom color scheme.</p>
        </div>
      </header>

      <div style="display:flex; flex-direction:column; gap:8px; margin: 16px 0;">
        ${all
          .map((t) => {
            const isActive = t.id === activeId;
            const safeId = escapeHtml(t.id);
            const safeName = escapeHtml(t.name);
            const safeBg = escapeHtml(sanitizeCssColor(t.background, '#0b0e11'));
            const safeBorder = escapeHtml(sanitizeCssColor(t.borderColor, '#1e293b'));
            const safeUp = escapeHtml(sanitizeCssColor(t.upColor, '#10b981'));
            const safeDown = escapeHtml(sanitizeCssColor(t.downColor, '#f43f5e'));
            return `
            <div class="theme-choice-card" data-id="${safeId}" style="
              display:flex; align-items:center; justify-content:space-between;
              padding: 10px 14px; border-radius: 8px; cursor: pointer;
              background: ${isActive ? 'rgba(34, 211, 165, 0.12)' : 'var(--vela-surface-sunken, var(--ct-bg))'};
              border: 1px solid ${isActive ? 'var(--vela-accent, #22d3a5)' : 'var(--vela-border, var(--ct-border))'};
              transition: all 0.15s ease;
            ">
              <div style="display:flex; align-items:center; gap:12px;">
                <div style="
                  width: 32px; height: 32px; border-radius: 6px;
                  background: ${safeBg};
                  border: 1px solid ${safeBorder};
                  display:flex; align-items:center; justify-content:center;
                  gap: 3px; overflow:hidden;
                ">
                  <span style="width:4px; height:18px; background:${safeUp}; border-radius:1px;"></span>
                  <span style="width:4px; height:14px; background:${safeDown}; border-radius:1px;"></span>
                </div>

                <div>
                  <div style="font-weight: 600; font-size: 13px; color: var(--vela-fg-bright, var(--ct-text));">
                    ${safeName} ${isActive ? '<span style="color:var(--vela-accent, #22d3a5); font-size:11px; margin-left:6px;">✓ Active</span>' : ''}
                  </div>
                  <div style="font-size: 11px; color: var(--vela-fg-muted, var(--ct-muted)); display:flex; gap:8px; margin-top:2px;">
                    <span>Bg: ${safeBg}</span>
                    <span>• Bull: <span style="color:${safeUp}">■</span></span>
                    <span>• Bear: <span style="color:${safeDown}">■</span></span>
                  </div>
                </div>
              </div>

              <div style="display:flex; align-items:center; gap:8px;">
                <button type="button" class="ct-btn ct-btn-sm" data-select="${safeId}" aria-pressed="${isActive ? 'true' : 'false'}" style="
                  font-size: 11px; padding: 4px 10px;
                  background: ${isActive ? 'var(--vela-accent, #22d3a5)' : 'var(--vela-surface, var(--ct-panel))'};
                  color: ${isActive ? '#0b0e11' : 'var(--vela-fg, var(--ct-text))'};
                  border: 1px solid var(--vela-border, var(--ct-border));
                  font-weight: 600;
                ">
                  ${isActive ? 'Applied' : 'Apply'}
                </button>
                ${
                  t.isCustom
                    ? `<button type="button" class="ct-btn-del" data-del="${safeId}" aria-label="Delete ${safeName}" title="Delete custom theme" style="
                        background: transparent; border:none; color: #ef4444; cursor: pointer; padding: 4px 6px; font-size: 13px;
                      ">✕</button>`
                    : ''
                }
              </div>
            </div>
          `;
          })
          .join('')}
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; margin-top: 16px; border-top: 1px solid var(--vela-border, var(--ct-border)); padding-top: 14px;">
        <button type="button" class="ct-btn ct-btn-ghost" data-action="custom" style="color: var(--vela-accent, #22d3a5); font-weight: 500;">
          + Create Custom Theme...
        </button>
        <button type="button" class="ct-btn ct-btn-ghost" data-action="close">Close</button>
      </div>
    `;

    card.querySelectorAll('[data-select]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = (btn as HTMLElement).dataset.select!;
        applyTheme(workspace, id);
        const chosen = getAllThemes().find((t) => t.id === id);
        if (chosen && onApplied) onApplied(chosen);
        renderContent();
      });
    });

    card.querySelectorAll('.theme-choice-card').forEach((el) => {
      el.addEventListener('click', () => {
        const id = (el as HTMLElement).dataset.id!;
        applyTheme(workspace, id);
        const chosen = getAllThemes().find((t) => t.id === id);
        if (chosen && onApplied) onApplied(chosen);
        renderContent();
      });
    });

    card.querySelectorAll('[data-del]').forEach((delBtn) => {
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = (delBtn as HTMLElement).dataset.del!;
        deleteCustomTheme(id);
        renderContent();
      });
    });

    card.querySelector('[data-action="custom"]')?.addEventListener('click', () => {
      close();
      openCustomThemeModal(workspace, (newTheme) => {
        if (onApplied) onApplied(newTheme);
      });
    });

    card.querySelector('[data-action="close"]')?.addEventListener('click', close);
  };

  renderContent();
  document.body.appendChild(modal);
}

export function openCustomThemeModal(
  workspace: VelaWorkspace,
  onThemeSaved: (theme: ChartThemePreset) => void,
): void {
  const modal = document.createElement('div');
  modal.className = 'ct-overlay omni-modal';

  const card = document.createElement('div');
  card.className = 'ct-card';
  card.style.maxWidth = '520px';
  card.innerHTML = `
    <header class="ct-head">
      <div class="ct-mark" style="background: linear-gradient(135deg, #ec4899, #8b5cf6);">🎨</div>
      <div>
        <h1 id="vela-custom-theme-title">Create Custom Theme</h1>
        <p>Customize your chart colors and save your own personalized theme.</p>
      </div>
    </header>

    <div class="ct-grid">
      <label class="ct-field ct-span" for="omni-ct-name">
        <span>Theme Name</span>
        <input id="omni-ct-name" type="text" name="themeName" placeholder="e.g. Clean Slate" value="My Custom Palette" required />
      </label>

      <div class="ct-field">
        <label for="omni-ct-bg-text">Background</label>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="color" name="bgPick" aria-label="Background color picker" value="#ffffff" style="width:40px; height:36px; padding:0; cursor:pointer;" />
          <input id="omni-ct-bg-text" type="text" name="bgText" value="#ffffff" style="flex:1;" />
        </div>
      </div>

      <div class="ct-field">
        <label for="omni-ct-txt-text">Text &amp; Axis</label>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="color" name="textPick" aria-label="Text color picker" value="#1e293b" style="width:40px; height:36px; padding:0; cursor:pointer;" />
          <input id="omni-ct-txt-text" type="text" name="textText" value="#1e293b" style="flex:1;" />
        </div>
      </div>

      <div class="ct-field">
        <label for="omni-ct-up-text">Bull Candle (Up)</label>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="color" name="upPick" aria-label="Bull candle color picker" value="#64748b" style="width:40px; height:36px; padding:0; cursor:pointer;" />
          <input id="omni-ct-up-text" type="text" name="upText" value="#64748b" style="flex:1;" />
        </div>
      </div>

      <div class="ct-field">
        <label for="omni-ct-down-text">Bear Candle (Down)</label>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="color" name="downPick" aria-label="Bear candle color picker" value="#dc2626" style="width:40px; height:36px; padding:0; cursor:pointer;" />
          <input id="omni-ct-down-text" type="text" name="downText" value="#dc2626" style="flex:1;" />
        </div>
      </div>

      <div class="ct-field">
        <label for="omni-ct-grid-text">Grid Lines</label>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="color" name="gridPick" aria-label="Grid color picker" value="#e2e8f0" style="width:40px; height:36px; padding:0; cursor:pointer;" />
          <input id="omni-ct-grid-text" type="text" name="gridText" value="#e2e8f0" style="flex:1;" />
        </div>
      </div>

      <div class="ct-field">
        <label for="omni-ct-border-text">Borders</label>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="color" name="borderPick" aria-label="Border color picker" value="#cbd5e1" style="width:40px; height:36px; padding:0; cursor:pointer;" />
          <input id="omni-ct-border-text" type="text" name="borderText" value="#cbd5e1" style="flex:1;" />
        </div>
      </div>
    </div>

    <div class="ct-theme-error" style="min-height:16px;font-size:12px;color:#ef4444;margin-top:10px;"></div>

    <footer class="ct-actions" style="margin-top:12px; display:flex; justify-content:flex-end; gap:10px;">
      <button type="button" class="ct-btn ct-btn-ghost" data-action="cancel">Cancel</button>
      <button type="button" class="ct-btn ct-btn-primary" data-action="save">Save &amp; Apply Theme</button>
    </footer>
  `;

  modal.appendChild(card);

  const pairs = [
    ['bgPick', 'bgText'],
    ['textPick', 'textText'],
    ['upPick', 'upText'],
    ['downPick', 'downText'],
    ['gridPick', 'gridText'],
    ['borderPick', 'borderText'],
  ];

  pairs.forEach(([p, t]) => {
    const pickEl = card.querySelector(`input[name="${p}"]`) as HTMLInputElement;
    const textEl = card.querySelector(`input[name="${t}"]`) as HTMLInputElement;
    pickEl.addEventListener('input', () => (textEl.value = pickEl.value));
    textEl.addEventListener('input', () => {
      if (/^#[0-9A-Fa-f]{6}$/.test(textEl.value.trim())) {
        pickEl.value = textEl.value.trim();
      }
    });
  });

  const close = attachModalLifecycle({
    id: 'vela-theme-modal',
    overlay: modal,
    dialog: card,
    titleId: 'vela-custom-theme-title',
  });

  card.querySelector('[data-action="cancel"]')?.addEventListener('click', close);

  const errorEl = card.querySelector('.ct-theme-error') as HTMLElement;
  card.querySelector('[data-action="save"]')?.addEventListener('click', () => {
    const nameInput = card.querySelector('input[name="themeName"]') as HTMLInputElement;
    const name = nameInput.value.trim() || 'My Custom Theme';
    const id = `custom-${Date.now()}`;

    const readColor = (textName: string, pickName: string, label: string): string | null => {
      const raw = (card.querySelector(`input[name="${textName}"]`) as HTMLInputElement).value.trim();
      const validated = sanitizeCssColor(raw, '');
      if (!validated) {
        errorEl.textContent = `Invalid CSS color for ${label}. Use hex (#rrggbb), rgb(), or hsl().`;
        return null;
      }
      return validated || (card.querySelector(`input[name="${pickName}"]`) as HTMLInputElement).value;
    };

    const bg = readColor('bgText', 'bgPick', 'Background');
    const txt = readColor('textText', 'textPick', 'Text & Axis');
    const up = readColor('upText', 'upPick', 'Bull Candle');
    const down = readColor('downText', 'downPick', 'Bear Candle');
    const grid = readColor('gridText', 'gridPick', 'Grid Lines');
    const border = readColor('borderText', 'borderPick', 'Borders');
    if (!bg || !txt || !up || !down || !grid || !border) return;

    errorEl.textContent = '';
    const customTheme: ChartThemePreset = {
      id,
      name,
      background: bg,
      textColor: txt,
      gridColor: grid,
      borderColor: border,
      upColor: up,
      downColor: down,
      fontFamily: 'Inter, system-ui, sans-serif',
      isCustom: true,
    };

    saveCustomTheme(customTheme);
    applyTheme(workspace, customTheme.id);
    onThemeSaved(customTheme);
    close();
  });

  document.body.appendChild(modal);
}
