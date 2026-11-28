import { DEFAULT_SETTINGS, STORAGE_KEYS } from '@/shared/constants';
import type { CaptureSessionMetadata, ExtensionSettings } from '@/shared/types';

export async function getSettings(): Promise<ExtensionSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { ...DEFAULT_SETTINGS };
  }
  const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const stored = result[STORAGE_KEYS.SETTINGS] as Partial<ExtensionSettings> | undefined;
  if (!stored) return { ...DEFAULT_SETTINGS };

  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    customSelectors: {
      ...DEFAULT_SETTINGS.customSelectors,
      ...(stored.customSelectors ?? {}),
    },
  };
}

export async function saveSettings(partial: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await getSettings();
  const next: ExtensionSettings = {
    ...current,
    ...partial,
    customSelectors: {
      ...current.customSelectors,
      ...(partial.customSelectors ?? {}),
    },
  };
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  }
  return next;
}

export async function resetSettings(): Promise<ExtensionSettings> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  return { ...DEFAULT_SETTINGS };
}

export async function getActiveSession(): Promise<CaptureSessionMetadata | null> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return null;
  }
  const result = await chrome.storage.local.get(STORAGE_KEYS.ACTIVE_SESSION);
  return (result[STORAGE_KEYS.ACTIVE_SESSION] as CaptureSessionMetadata | undefined) ?? null;
}

export async function saveActiveSession(session: CaptureSessionMetadata | null): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return;
  }
  if (!session) {
    await chrome.storage.local.remove(STORAGE_KEYS.ACTIVE_SESSION);
  } else {
    await chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_SESSION]: session });
  }
}
