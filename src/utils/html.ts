/**
 * OmniTrading - HTML, CSS & URL Sanitization Utilities
 *
 * Shared helpers to prevent DOM XSS, CSS property injection, and
 * cross-origin URL fetches across the frontend.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape untrusted text before interpolating into HTML content or quoted attributes. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] || ch);
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_COLOR_RE = /^rgba?\(\s*(?:\d{1,3}\s*,\s*){2}\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i;
const HSL_COLOR_RE = /^hsla?\(\s*\d{1,3}(?:\.\d+)?(?:deg)?\s*,\s*\d{1,3}(?:\.\d+)?%\s*,\s*\d{1,3}(?:\.\d+)?%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i;

/**
 * Validate a CSS color literal before saving or interpolating into style attributes.
 * Rejects semicolons, `url(...)`, `var(...)`, or arbitrary CSS declarations.
 */
export function sanitizeCssColor(value: unknown, fallback: string): string {
  const s = String(value ?? '').trim();
  if (!s) return fallback;
  if (HEX_COLOR_RE.test(s) || RGB_COLOR_RE.test(s) || HSL_COLOR_RE.test(s)) {
    return s;
  }
  return fallback;
}

/**
 * Verify a URL resolves to the current origin and starts with an allowed path prefix.
 */
export function isSameOriginUrl(rawUrl: string, allowedPrefixes: string[]): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin !== window.location.origin) return false;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return allowedPrefixes.some((prefix) => parsed.pathname.startsWith(prefix));
  } catch {
    return false;
  }
}

/** Validate an external docs/OAuth URL allows only http(s) (or strictly https). */
export function isSafeHttpUrl(rawUrl: unknown, httpsOnly = false): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (httpsOnly) return parsed.protocol === 'https:';
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
