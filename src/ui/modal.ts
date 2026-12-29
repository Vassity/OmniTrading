/**
 * OmniTrading - Shared Accessible Modal Lifecycle Manager
 *
 * Provides consistent ARIA dialog semantics, Escape dismissal, backdrop click
 * dismissal, Tab focus trapping, focus restoration, and guaranteed cleanup
 * (preventing leaked window keydown listeners on modal reopen).
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

const activeModalCleanups = new Map<string, () => void>();

export interface ModalLifecycleOptions {
  id: string;
  overlay: HTMLElement;
  dialog: HTMLElement;
  titleId?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  onClose?: () => void;
  initialFocus?: HTMLElement | null;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function closeManagedModal(id: string): void {
  const cleanup = activeModalCleanups.get(id);
  if (cleanup) {
    cleanup();
  }
}

export function attachModalLifecycle(opts: ModalLifecycleOptions): () => void {
  // Always clean up any previous instance with the same ID (avoids leaked listeners/timers)
  closeManagedModal(opts.id);

  const previouslyFocused =
    typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
  const ac = new AbortController();
  let closed = false;

  opts.overlay.id = opts.id;
  opts.dialog.setAttribute('role', 'dialog');
  opts.dialog.setAttribute('aria-modal', 'true');
  if (opts.titleId) {
    opts.dialog.setAttribute('aria-labelledby', opts.titleId);
  }

  const close = () => {
    if (closed) return;
    closed = true;
    ac.abort();
    activeModalCleanups.delete(opts.id);
    opts.overlay.remove();
    try {
      opts.onClose?.();
    } catch {
      /* ignore */
    }
    try {
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    } catch {
      /* ignore */
    }
  };

  activeModalCleanups.set(opts.id, close);

  if (opts.closeOnBackdrop !== false) {
    opts.overlay.addEventListener(
      'click',
      (e) => {
        if (e.target === opts.overlay) close();
      },
      { signal: ac.signal },
    );
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (opts.closeOnEscape !== false && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === 'Tab') {
        const focusable = Array.from(
          opts.dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !opts.dialog.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !opts.dialog.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    { signal: ac.signal },
  );

  // Move focus inside dialog cleanly after mount
  requestAnimationFrame(() => {
    if (closed) return;
    const target =
      opts.initialFocus || opts.dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) || opts.dialog;
    if (target === opts.dialog && !opts.dialog.hasAttribute('tabindex')) {
      opts.dialog.setAttribute('tabindex', '-1');
    }
    try {
      target.focus();
    } catch {
      /* ignore */
    }
  });

  return close;
}
