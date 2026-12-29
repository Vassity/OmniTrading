// Save Template Modal
import { isPlainObject, readJsonStorage, writeJsonStorage } from './utils/storage';
import { attachModalLifecycle } from './ui/modal';
import { omniIcon } from './ui/icons';

export interface ChartTemplate {
  name: string;
  config: any;
  builtin?: boolean;
  rememberSymbol?: boolean;
  rememberInterval?: boolean;
  symbol?: string;
  timeframe?: string;
}

const TEMPLATES_KEY = 'omni-chart-templates-v2';

export const BUILTIN_TEMPLATES: ChartTemplate[] = [
  {
    name: 'Clean View',
    builtin: true,
    config: {
      series: { spacing: 0.6, style: 'candles' },
      candles: {
        bodyVisible: true,
        borderVisible: true,
        wickVisible: true,
        upColor: '#22d3a5',
        downColor: '#ef4444',
        borderUpColor: '#22d3a5',
        borderDownColor: '#ef4444',
        wickUpColor: '#22d3a5',
        wickDownColor: '#ef4444',
      },
      grid: {
        horizontal: { visible: false },
        vertical: { visible: false },
      },
    },
  },
  {
    name: 'Obsidian Black',
    builtin: true,
    config: {
      series: { spacing: 0.6, style: 'candles' },
      candles: {
        bodyVisible: true,
        borderVisible: true,
        wickVisible: true,
        upColor: '#22d3a5',
        downColor: '#ff4d4f',
        borderUpColor: '#22d3a5',
        borderDownColor: '#ff4d4f',
        wickUpColor: '#22d3a5',
        wickDownColor: '#ff4d4f',
      },
      grid: {
        horizontal: { visible: true, color: 'rgba(255, 255, 255, 0.04)' },
        vertical: { visible: true, color: 'rgba(255, 255, 255, 0.04)' },
      },
    },
  },
  {
    name: 'Pure Light (Red & Gray)',
    builtin: true,
    config: {
      series: { spacing: 0.6, style: 'candles' },
      candles: {
        bodyVisible: true,
        borderVisible: true,
        wickVisible: true,
        upColor: '#64748b', // Gray up candles
        downColor: '#ef4444', // Red down candles
        borderUpColor: '#475569',
        borderDownColor: '#dc2626',
        wickUpColor: '#475569',
        wickDownColor: '#dc2626',
      },
      grid: {
        horizontal: { visible: true, color: '#f1f5f9' },
        vertical: { visible: true, color: '#f1f5f9' },
      },
    },
  },
  {
    name: 'Order Flow Quad (4-in-1)',
    builtin: true,
    config: {
      series: { spacing: 0.6, style: 'footprint' },
      grid: {
        horizontal: { visible: false },
        vertical: { visible: false },
      },
    },
  },
];

function isTemplateArray(value: unknown): value is ChartTemplate[] {
  return (
    Array.isArray(value) &&
    value.every((it) => isPlainObject(it) && typeof it.name === 'string' && 'config' in it)
  );
}

export function getChartTemplates(): ChartTemplate[] {
  const userTemplates = readJsonStorage<ChartTemplate[]>(TEMPLATES_KEY, [], isTemplateArray);
  return [...BUILTIN_TEMPLATES, ...userTemplates];
}

export function saveUserTemplate(template: ChartTemplate): void {
  const list = readJsonStorage<ChartTemplate[]>(TEMPLATES_KEY, [], isTemplateArray);
  const filtered = list.filter((t) => t.name.toLowerCase() !== template.name.toLowerCase());
  filtered.push(template);
  writeJsonStorage(TEMPLATES_KEY, filtered);
}

export function deleteUserTemplate(name: string): void {
  const list = readJsonStorage<ChartTemplate[]>(TEMPLATES_KEY, [], isTemplateArray);
  const filtered = list.filter((t) => t.name.toLowerCase() !== name.toLowerCase());
  writeJsonStorage(TEMPLATES_KEY, filtered);
}

/**
 * Open "Save template as" modal dialog
 */
export function openSaveChartTemplateModal(currentConfig: any, onSaved?: (name: string) => void): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'omni-overlay omni-modal';

  const modal = document.createElement('div');
  modal.className = 'omni-dialog';
  modal.style.width = 'min(380px, 94vw)';

  modal.innerHTML = `
    <div class="omni-dialog-head">
      <h2 id="vela-save-template-title" class="omni-dialog-title">Save template</h2>
      <button type="button" class="omni-dialog-close btn-close" aria-label="Close">${omniIcon('close', 14)}</button>
    </div>

    <div class="omni-dialog-body">
      <div class="omni-field">
        <label for="vela-template-name-input" class="omni-field-label">Name</label>
        <input id="vela-template-name-input" type="text" class="omni-input input-name" placeholder="e.g. Clean View" style="width: 100%;" />
      </div>

      <div class="omni-rows" style="margin-top: 4px;">
        <div class="omni-row">
          <label for="vela-tpl-sym" class="omni-row-label">Remember symbol</label>
          <label class="omni-switch">
            <input id="vela-tpl-sym" type="checkbox" class="chk-symbol" />
            <span class="omni-switch-track"><span class="omni-switch-thumb"></span></span>
          </label>
        </div>
        <div class="omni-row">
          <label for="vela-tpl-int" class="omni-row-label">Remember interval</label>
          <label class="omni-switch">
            <input id="vela-tpl-int" type="checkbox" class="chk-interval" />
            <span class="omni-switch-track"><span class="omni-switch-thumb"></span></span>
          </label>
        </div>
      </div>
    </div>

    <div class="omni-dialog-foot omni-dialog-foot-end">
      <button type="button" class="omni-btn omni-btn-secondary btn-cancel">Cancel</button>
      <button type="button" class="omni-btn omni-btn-primary btn-save">Save</button>
    </div>
  `;

  const inputName = modal.querySelector('.input-name') as HTMLInputElement;
  const chkSymbol = modal.querySelector('.chk-symbol') as HTMLInputElement;
  const chkInterval = modal.querySelector('.chk-interval') as HTMLInputElement;
  const btnClose = modal.querySelector('.btn-close') as HTMLButtonElement;
  const btnCancel = modal.querySelector('.btn-cancel') as HTMLButtonElement;
  const btnSave = modal.querySelector('.btn-save') as HTMLButtonElement;

  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const close = attachModalLifecycle({
    id: 'vela-save-template-modal',
    overlay: backdrop,
    dialog: modal,
    titleId: 'vela-save-template-title',
    initialFocus: inputName,
  });

  btnClose.onclick = close;
  btnCancel.onclick = close;

  inputName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      btnSave.click();
    }
  });

  btnSave.onclick = () => {
    const name = inputName.value.trim();
    if (!name) {
      inputName.focus();
      inputName.style.borderColor = '#ef4444';
      return;
    }

    saveUserTemplate({
      name,
      config: currentConfig,
      rememberSymbol: chkSymbol.checked,
      rememberInterval: chkInterval.checked,
    });

    close();
    onSaved?.(name);
  };
}

// Bind to window for patched Vela SettingsDialog access
(window as any).__getChartTemplates = getChartTemplates;
(window as any).__deleteChartTemplate = deleteUserTemplate;
(window as any).__openSaveChartTemplateModal = openSaveChartTemplateModal;
