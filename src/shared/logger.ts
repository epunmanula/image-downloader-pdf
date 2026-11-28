import { MAX_LOG_ENTRIES, STORAGE_KEYS } from './constants';
import type { LogEntry } from './types';

function createLogId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function appendLog(
  level: LogEntry['level'],
  source: string,
  message: string,
  details?: string
): Promise<void> {
  const entry: LogEntry = {
    id: createLogId(),
    timestamp: Date.now(),
    level,
    source,
    message,
    details,
  };

  if (level === 'error') {
    console.error(`[LMS Slide Saver][${source}] ${message}`, details ?? '');
  } else if (level === 'warn') {
    console.warn(`[LMS Slide Saver][${source}] ${message}`, details ?? '');
  } else {
    console.info(`[LMS Slide Saver][${source}] ${message}`, details ?? '');
  }

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const existing = await chrome.storage.local.get(STORAGE_KEYS.LOGS);
      const logs: LogEntry[] = Array.isArray(existing[STORAGE_KEYS.LOGS])
        ? (existing[STORAGE_KEYS.LOGS] as LogEntry[])
        : [];
      const nextLogs = [entry, ...logs].slice(0, MAX_LOG_ENTRIES);
      await chrome.storage.local.set({ [STORAGE_KEYS.LOGS]: nextLogs });
    }
  } catch {
    // Ignore storage logging failures so they never break capture flow.
  }
}

export async function getLogs(): Promise<LogEntry[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return [];
  const data = await chrome.storage.local.get(STORAGE_KEYS.LOGS);
  return Array.isArray(data[STORAGE_KEYS.LOGS]) ? (data[STORAGE_KEYS.LOGS] as LogEntry[]) : [];
}

export async function clearLogs(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  await chrome.storage.local.remove(STORAGE_KEYS.LOGS);
}
