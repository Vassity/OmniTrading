import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import * as api from './api';
import { escapeHtml } from './utils/html';
import { attachModalLifecycle, closeManagedModal } from './ui/modal';
import { omniIcon } from './ui/icons';

const DEFAULT_PINE_TEMPLATE = `//@version=5
indicator("My Custom Indicator", overlay=true)

// Inputs
len = input.int(20, "Length", minval=1)
src = input.source(close, "Source")
col = input.color(#38bdf8, "Line Color")

// Calculations
val = ta.sma(src, len)

// Plots
plot(val, "SMA", color=col, linewidth=2)
`;

export class PineScriptEditor {
  private modal: HTMLElement | null = null;
  private currentFilename: string = 'new_indicator.pine';
  private codeCache: Map<string, string> = new Map();
  private activeAbort: AbortController | null = null;
  private lastLineCount = 0;

  constructor(
    private readonly getWorkspace: () => VelaWorkspace | null,
    private readonly toast: (msg: string) => void,
  ) {}

  public async open(initialCode?: string, initialName?: string): Promise<void> {
    this.activeAbort?.abort();
    closeManagedModal('vela-pine-editor-modal');

    const modalAbort = new AbortController();
    this.activeAbort = modalAbort;
    this.lastLineCount = 0;

    let isDirty = false;
    let resetConfirmTimer: ReturnType<typeof setTimeout> | null = null;
    let closeConfirmTimer: ReturnType<typeof setTimeout> | null = null;
    let closeConfirmArmed = false;
    let lastSelectVal = 'new';
    let switchConfirmTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingSwitchVal: string | null = null;

    const modal = document.createElement('div');
    modal.className = 'vela-pine-editor-overlay omni-overlay omni-modal';

    const card = document.createElement('div');
    card.className = 'vela-pine-editor-card omni-dialog';
    card.style.cssText = 'width: min(1000px, 95vw); height: 84vh; max-height: 84vh;';

    // Header
    const head = document.createElement('div');
    head.className = 'omni-dialog-head';
    head.innerHTML = `
      <div class="omni-dialog-head-text">
        <span style="color: var(--omni-fg-muted); display: inline-flex;">${omniIcon('code', 15)}</span>
        <div style="display: flex; align-items: center; gap: 8px;">
          <h2 id="vela-pine-editor-title" class="omni-dialog-title">Pine Editor</h2>
          <span class="omni-tag">v5 / v6</span>
        </div>
      </div>
      <button type="button" class="btn-close omni-dialog-close" aria-label="Close Pine Script Editor">${omniIcon('close', 14)}</button>
    `;

    // Script selector / toolbar
    const toolbar = document.createElement('div');
    toolbar.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 18px;
      background: var(--omni-bg-surface);
      border-bottom: 1px solid var(--omni-border-subtle);
      flex: none;
    `;
    toolbar.innerHTML = `
      <div style="display: flex; align-items: center; gap: 10px; flex: 1; flex-wrap: wrap;">
        <label for="pine-sel-indicator" class="omni-field-label">Script</label>
        <select id="pine-sel-indicator" class="sel-indicator omni-select" style="min-width: 190px;">
          <option value="new">+ New indicator</option>
        </select>
        <label for="pine-input-name" class="omni-field-label" style="margin-left: 6px;">Name</label>
        <input id="pine-input-name" type="text" class="input-name omni-input" placeholder="Indicator Name" value="${escapeHtml(initialName || 'My Custom Indicator')}" style="width: 220px;" />
      </div>
      <div style="display: flex; align-items: center; gap: 6px;">
        <button type="button" class="btn-template omni-btn omni-btn-ghost omni-btn-sm">${omniIcon('rotateCcw', 12)} Reset</button>
      </div>
    `;

    // Editor Area with Line Numbers
    const isPineInstalled = typeof (window as any).PineWorkerEngine === 'function';

    const addonBanner = document.createElement('div');
    addonBanner.className = 'omni-pine-addon-banner';
    addonBanner.style.cssText = `
      padding: 8px 18px;
      background: var(--omni-bg-input);
      border-bottom: 1px solid var(--omni-border-subtle);
      display: ${isPineInstalled ? 'none' : 'flex'};
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex: none;
    `;
    addonBanner.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--omni-fg-muted);">
        <span class="omni-dot omni-dot-info"></span>
        <span>Run <code class="omni-num" style="color: var(--omni-fg-bright);">npm run add:pine</code> to enable execution.</span>
      </div>
      <a href="https://github.com/Vassity/OmniTrading#optional-pine-script-add-on" target="_blank" rel="noopener noreferrer" class="omni-btn omni-btn-secondary omni-btn-xs" style="text-decoration: none;">Setup ${omniIcon('externalLink', 11)}</a>
    `;

    const editorContainer = document.createElement('div');
    editorContainer.style.cssText = `
      flex: 1;
      display: flex;
      overflow: hidden;
      background: var(--omni-bg-canvas);
      position: relative;
    `;

    const lineNumbers = document.createElement('div');
    lineNumbers.style.cssText = `
      width: 46px;
      padding: 12px 8px;
      background: var(--omni-bg-surface);
      border-right: 1px solid var(--omni-border-subtle);
      color: var(--omni-fg-faint);
      font-family: var(--omni-mono);
      font-size: 12px;
      line-height: 20px;
      text-align: right;
      user-select: none;
      overflow: hidden;
      box-sizing: border-box;
    `;

    const textarea = document.createElement('textarea');
    textarea.setAttribute('aria-label', 'Pine Script source code');
    textarea.style.cssText = `
      flex: 1;
      background: transparent;
      color: var(--omni-fg-bright);
      border: none;
      outline: none;
      resize: none;
      padding: 12px 16px;
      font-family: var(--omni-mono);
      font-size: 12.5px;
      line-height: 20px;
      tab-size: 4;
      white-space: pre;
      overflow: auto;
      box-sizing: border-box;
    `;
    textarea.value = initialCode || DEFAULT_PINE_TEMPLATE;
    textarea.spellcheck = false;

    const updateLineNumbers = () => {
      const lines = textarea.value.split('\n').length;
      if (lines === this.lastLineCount) return;
      this.lastLineCount = lines;
      let nums = '';
      for (let i = 1; i <= lines; i++) {
        nums += i + '\n';
      }
      lineNumbers.textContent = nums;
    };

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value = textarea.value.substring(0, start) + '    ' + textarea.value.substring(end);
        textarea.selectionStart = textarea.selectionEnd = start + 4;
        isDirty = true;
        updateLineNumbers();
      }
    });

    textarea.addEventListener('input', () => {
      isDirty = true;
      updateLineNumbers();
    });
    textarea.addEventListener('scroll', () => {
      lineNumbers.scrollTop = textarea.scrollTop;
    });

    editorContainer.append(lineNumbers, textarea);

    // Status / Console Output
    const consoleBox = document.createElement('div');
    consoleBox.style.cssText = `
      height: 36px;
      background: var(--omni-bg-surface);
      border-top: 1px solid var(--omni-border-subtle);
      padding: 0 18px;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11.5px;
      color: var(--omni-fg-muted);
      flex: none;
    `;
    consoleBox.innerHTML = `
      <span class="console-dot omni-dot omni-dot-pos"></span>
      <span class="console-msg omni-num" style="color: var(--omni-fg-muted);">Ready</span>
    `;

    // Footer actions
    const footer = document.createElement('div');
    footer.className = 'omni-dialog-foot';
    footer.innerHTML = `
      <div style="font-size: 11px; color: var(--omni-fg-muted);">
        <kbd class="omni-tag omni-num" style="font-size: 10px;">Ctrl+S</kbd> Save &amp; apply
      </div>
      <div style="display: flex; align-items: center; gap: 8px;">
        <button type="button" class="btn-cancel omni-btn omni-btn-secondary">Close</button>
        <button type="button" class="btn-save-file omni-btn omni-btn-secondary">${omniIcon('save', 12)} Save</button>
        <button type="button" class="btn-apply-chart omni-btn omni-btn-primary">${omniIcon('play', 11)} Add to chart</button>
      </div>
    `;

    card.append(head, toolbar, addonBanner, editorContainer, consoleBox, footer);
    modal.appendChild(card);
    document.body.appendChild(modal);
    this.modal = modal;

    updateLineNumbers();

    const nameInput = toolbar.querySelector('.input-name') as HTMLInputElement;
    const indSelect = toolbar.querySelector('.sel-indicator') as HTMLSelectElement;
    const consoleMsg = consoleBox.querySelector('.console-msg') as HTMLElement;
    const resetBtn = toolbar.querySelector('.btn-template') as HTMLButtonElement;
    const cancelBtn = footer.querySelector('.btn-cancel') as HTMLButtonElement;

    const consoleDot = consoleBox.querySelector('.console-dot') as HTMLElement;
    const setStatus = (msg: string, isError = false) => {
      consoleMsg.textContent = msg;
      consoleMsg.style.color = isError ? 'var(--omni-neg)' : 'var(--omni-fg-muted)';
      consoleDot.className = `console-dot omni-dot ${isError ? 'omni-dot-neg' : 'omni-dot-pos'}`;
    };

    const forceClose = attachModalLifecycle({
      id: 'vela-pine-editor-modal',
      overlay: modal,
      dialog: card,
      titleId: 'vela-pine-editor-title',
      closeOnBackdrop: false,
      closeOnEscape: false,
      initialFocus: textarea,
      onClose: () => {
        modalAbort.abort();
        if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
        if (closeConfirmTimer) clearTimeout(closeConfirmTimer);
        if (switchConfirmTimer) clearTimeout(switchConfirmTimer);
        if (this.activeAbort === modalAbort) this.activeAbort = null;
        this.modal = null;
      },
    });

    const requestClose = () => {
      if (isDirty && !closeConfirmArmed) {
        closeConfirmArmed = true;
        cancelBtn.textContent = 'Discard & Close?';
        setStatus('Unsaved changes — click Close again (or press Escape) to discard.', true);
        if (closeConfirmTimer) clearTimeout(closeConfirmTimer);
        closeConfirmTimer = setTimeout(() => {
          closeConfirmArmed = false;
          cancelBtn.textContent = 'Close';
        }, 4000);
        return;
      }
      forceClose();
    };

    head.querySelector('.btn-close')?.addEventListener('click', requestClose);
    cancelBtn.addEventListener('click', requestClose);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) requestClose();
    });

    nameInput.addEventListener('input', () => {
      isDirty = true;
    });

    // Load available indicators list from server
    try {
      const list = await api.getIndicators();
      if (modalAbort.signal.aborted) return;
      for (const item of list) {
        const opt = document.createElement('option');
        opt.value = item.url;
        opt.textContent = item.name;
        indSelect.appendChild(opt);
      }
    } catch {
      /* ignore */
    }

    indSelect.addEventListener('change', async () => {
      const val = indSelect.value;
      if (isDirty && pendingSwitchVal !== val) {
        pendingSwitchVal = val;
        indSelect.value = lastSelectVal;
        setStatus('Unsaved changes — select that indicator again within 4s to discard and switch.', true);
        if (switchConfirmTimer) clearTimeout(switchConfirmTimer);
        switchConfirmTimer = setTimeout(() => {
          pendingSwitchVal = null;
        }, 4000);
        return;
      }
      pendingSwitchVal = null;
      lastSelectVal = val;

      if (val === 'new') {
        textarea.value = DEFAULT_PINE_TEMPLATE;
        nameInput.value = 'My Custom Indicator';
        this.currentFilename = 'new_indicator.pine';
        isDirty = false;
        updateLineNumbers();
        setStatus('Loaded blank indicator template.');
        return;
      }

      const selectedName = indSelect.selectedOptions[0]?.textContent || '';
      nameInput.value = selectedName;
      this.currentFilename = val.split('/').pop() || 'indicator.pine';

      if (this.codeCache.has(val)) {
        textarea.value = this.codeCache.get(val)!;
        isDirty = false;
        updateLineNumbers();
        setStatus(`Loaded cached ${selectedName}.`);
        return;
      }

      setStatus(`Loading ${selectedName}...`);
      try {
        const text = await api.getIndicatorSource(val, modalAbort.signal);
        if (modalAbort.signal.aborted || indSelect.value !== val) return;
        this.codeCache.set(val, text);
        textarea.value = text;
        isDirty = false;
        updateLineNumbers();
        setStatus(`Loaded ${selectedName} (${text.split('\n').length} lines).`);
      } catch (err: any) {
        if (err?.name === 'AbortError' || modalAbort.signal.aborted) return;
        setStatus(`Error loading file: ${err?.message || err}`, true);
      }
    });

    const resetBtnHtml = `${omniIcon('rotateCcw', 12)} Reset`;
    resetBtn.addEventListener('click', () => {
      if (resetBtn.dataset.confirm !== '1') {
        resetBtn.dataset.confirm = '1';
        resetBtn.textContent = 'Confirm Reset?';
        if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
        resetConfirmTimer = setTimeout(() => {
          resetBtn.dataset.confirm = '0';
          resetBtn.innerHTML = resetBtnHtml;
        }, 3000);
        return;
      }
      if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
      resetBtn.dataset.confirm = '0';
      resetBtn.innerHTML = resetBtnHtml;
      textarea.value = DEFAULT_PINE_TEMPLATE;
      isDirty = true;
      updateLineNumbers();
      setStatus('Template reset.');
    });

    // Apply to chart
    const applyToChart = async () => {
      const code = textarea.value.trim();
      if (!code) {
        setStatus('Code is empty. Please enter Pine Script code.', true);
        return;
      }

      if (!isPineInstalled) {
        setStatus('Optional Pine add-on is not installed. Run `npm run add:pine` in terminal to enable execution.', true);
        this.toast('⚠️ Pine add-on not installed. Run `npm run add:pine` in terminal.');
        return;
      }

      const ws = this.getWorkspace();
      const activeCell = ws?.active;
      if (!activeCell || !activeCell.chart) {
        setStatus('No active chart available.', true);
        this.toast('❌ No active chart found to add indicator.');
        return;
      }

      const indName = nameInput.value.trim() || 'Custom Indicator';
      setStatus('Compiling and running Pine Script...');
      try {
        // Remove existing indicator with same name on this chart to avoid duplicates
        const existing = activeCell.chart?.indicators?.()?.find((h: any) => (h.title || h.name) === indName);
        if (existing) {
          try { existing.remove(); } catch {}
        }

        if (typeof (activeCell as any).addManifestInstance === 'function') {
          await (activeCell as any).addManifestInstance({ name: indName, script: code, language: 'pine' });
        } else {
          await activeCell.chart.addIndicator(code, { language: 'pine', title: indName });
        }
        this.toast(`✅ Indicator '${indName}' added to chart!`);
        setStatus('Successfully added to active chart!');

        if (typeof (ws as any).markStateDirty === 'function') {
          (ws as any).markStateDirty();
        }
        if (typeof (ws as any).persistNow === 'function') {
          (ws as any).persistNow();
        }
      } catch (err: any) {
        console.error('[vela] Pine script compile error:', err);
        setStatus(`Compilation Error: ${err?.message || err}`, true);
        this.toast(`❌ Compile error: ${err?.message || 'Check console'}`);
      }
    };

    // Save to server (returns true on success so Ctrl+S only applies when saved)
    const saveToFile = async (): Promise<boolean> => {
      const code = textarea.value.trim();
      const name = nameInput.value.trim() || 'Custom Indicator';
      if (!code) {
        setStatus('Code is empty. Please enter Pine Script code.', true);
        return false;
      }

      const filename =
        this.currentFilename && this.currentFilename !== 'new_indicator.pine'
          ? this.currentFilename
          : name.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_') + '.pine';

      setStatus(`Saving ${name} to server...`);
      try {
        const data = await api.saveIndicator({ name, code, filename });
        if (modalAbort.signal.aborted) return true;
        this.currentFilename = data.filename || filename;
        this.codeCache.set(data.url, code);
        isDirty = false;
        this.toast(`💾 '${name}' saved to indicators catalog!`);
        setStatus(`Saved to ${data.url}! It is now permanently in the Indicators dialog.`);

        let found = false;
        for (let i = 0; i < indSelect.options.length; i++) {
          if (indSelect.options[i].value === data.url) {
            found = true;
            indSelect.selectedIndex = i;
            break;
          }
        }
        if (!found) {
          const opt = document.createElement('option');
          opt.value = data.url;
          opt.textContent = name;
          indSelect.appendChild(opt);
          indSelect.value = data.url;
        }
        lastSelectVal = data.url;

        // Refresh workspace manifest in parallel so dialog includes it immediately
        try {
          const ws = this.getWorkspace();
          const list = await api.getIndicators();
          const settled = await Promise.allSettled(
            list.map(async (item) => ({
              name: item.name,
              script: await api.getIndicatorSource(item.url, modalAbort.signal),
              language: item.language || 'pine',
              enabled: item.enabled,
            })),
          );
          if (modalAbort.signal.aborted) return true;
          const fullList = settled
            .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
            .map((r) => r.value);

          if (typeof (ws as any)?.setManifest === 'function') {
            (ws as any).setManifest(fullList);
          } else if ((ws as any)?.cellsById) {
            for (const c of (ws as any).cellsById.values()) {
              c.setManifest?.(fullList, false);
            }
          }
          if ((ws as any)?.indicatorPicker?.sync) {
            (ws as any).indicatorPicker.sync();
          }
        } catch (mErr) {
          console.warn('[vela] manifest refresh error:', mErr);
        }
        return true;
      } catch (err: any) {
        if (!modalAbort.signal.aborted) {
          setStatus(`Save failed: ${err?.message || err}`, true);
        }
        return false;
      }
    };

    footer.querySelector('.btn-apply-chart')?.addEventListener('click', applyToChart);
    footer.querySelector('.btn-save-file')?.addEventListener('click', saveToFile);

    // Keyboard shortcuts active even before focusing inside the textarea
    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void saveToFile().then((saved) => {
            if (saved && !modalAbort.signal.aborted) void applyToChart();
          });
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          requestClose();
        }
      },
      { signal: modalAbort.signal },
    );
  }
}
