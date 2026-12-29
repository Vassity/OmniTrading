/**
 * OmniTrading - Local Device Preferences
 *
 * Stores user preferences (default symbol, active broker) locally on device.
 *
 * Copyright (c) 2026 Vassity
 * Licensed under the MIT License.
 */

import { isPlainObject, readJsonStorage, writeJsonStorage } from './utils/storage';

export interface OmniPreferences {
  activeBrokerId?: string;
  activeHandle?: string;
  defaultSymbol?: string;
}

const PREFS_KEY = 'omni.preferences';

function isPrefsObject(value: unknown): value is OmniPreferences {
  return isPlainObject(value);
}

export function loadPrefs(): OmniPreferences {
  return readJsonStorage<OmniPreferences>(PREFS_KEY, {}, isPrefsObject);
}

export function savePrefs(prefs: OmniPreferences): void {
  writeJsonStorage(PREFS_KEY, prefs);
}

export function clearPrefs(): void {
  try {
    localStorage.removeItem(PREFS_KEY);
  } catch {
    /* ignore */
  }
}
