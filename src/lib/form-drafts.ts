/**
 * What a person typed into a form, kept on this device until it is saved or they discard it (client 15 Dec, item 5):
 * a form closed by mistake, a reload or a crashed tab brings the same lines back when the same form is opened again.
 * One draft per form and record ("stock-issue:REQ-2026-129-BW"). Nothing here reaches the server.
 */
const PREFIX = 'siteprocure_draft:';

export interface KeptDraft<T> {
  value: T;
  /** When it was last kept (ISO). */
  at: string;
}

const storage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

export function loadDraft<T>(key: string, store: Storage | null = storage()): KeptDraft<T> | null {
  try {
    const raw = store?.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as KeptDraft<T>;
    return parsed && typeof parsed === 'object' && 'value' in parsed ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDraft<T>(key: string, value: T, store: Storage | null = storage(), now = new Date()): void {
  try {
    store?.setItem(PREFIX + key, JSON.stringify({ value, at: now.toISOString() } satisfies KeptDraft<T>));
  } catch {
    // A full device keeps no draft; the form itself still works
  }
}

export function clearDraft(key: string, store: Storage | null = storage()): void {
  try {
    store?.removeItem(PREFIX + key);
  } catch {
    // ignore
  }
}

/** "Discard 3 lines?", or "Discard what you entered?" when there are no lines but something was typed. */
export function discardQuestion(lineCount: number): string {
  return lineCount > 0 ? `Discard ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}?` : 'Discard what you entered?';
}
