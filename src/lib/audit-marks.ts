import type { AuditMark } from '@/types';

/** An Auditor's marks on records (Sunny, 27 Dec): checked, or a question with its note. */
export interface HeldMark extends AuditMark {
  by: string;
  userId: string;
  /** When it was marked. */
  at: string;
}
export const MARK_NOTE_MAX = 500;
export const markKey = (set: string, id: string): string => `${set}|${id}`;
export const MARK_WORDS: Record<AuditMark['state'], string> = { checked: 'Checked', question: 'Question' };
export const NOT_CHECKED = 'Not checked';
