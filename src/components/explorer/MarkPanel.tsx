'use client';

import React, { useState } from 'react';
import { Check, CircleHelp } from 'lucide-react';
import { mainButton, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { useAuth } from '@/context/AuthContext';
import { MARK_NOTE_MAX, MARK_WORDS, markKey } from '@/lib/audit-marks';
import { dbStore } from '@/lib/db-store';
import type { Cell, SetId } from '@/lib/explorer-sets';
import { formatDateTime } from '@/lib/utils';
import { linkClass } from './ExploreParts';
import { useSay } from './use-say';

/** The sign of a mark beside a record's name in a list. */
export function MarkSign({ mark }: { mark: Cell }) {
  const say = useSay();
  if (mark === MARK_WORDS.checked) return <Check className="inline w-4 h-4 mr-1 -mt-0.5 text-emerald-700 dark:text-emerald-400" role="img" aria-label={say('Checked')} />;
  if (mark === MARK_WORDS.question) return <CircleHelp className="inline w-4 h-4 mr-1 -mt-0.5 text-lane-fg" role="img" aria-label={say('Question')} />;
  return null;
}

/**
 * An Auditor's mark on a record (Sunny, 27 Dec): checked, or a question with its words. Every Auditor and Director sees
 * it; the record itself is not changed.
 */
export function MarkPanel({ set, id, name, changedOn }: { set: SetId; id: string; name: string; changedOn?: string }) {
  const { currentUser } = useAuth();
  const say = useSay();
  const mark = dbStore.getAuditMarks().get(markKey(set, id));
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const mayMark = currentUser?.role === 'explorer';
  if (!mayMark && !mark) return null;
  const put = (state?: 'checked' | 'question', words = '') => {
    try {
      dbStore.setAuditMark(currentUser, { set, id, name }, state, words);
      setAsking(false);
      setNote('');
      setProblem('');
    } catch (err) {
      setProblem(err instanceof Error ? say(err.message) : say('It could not be saved.'));
    }
  };
  const isQuestion = mark?.state === 'question';
  return (
    <section aria-label={say('Audit')} className={`rounded-xl border p-3 space-y-3 ${isQuestion ? 'border-lane bg-lane/10' : mark ? 'border-emerald-600/50 bg-emerald-500/5' : 'border-line'}`} data-testid="mark-panel">
      {mark ? (
        <div>
          <p className="text-sm font-extrabold text-fg" data-testid="mark-state">
            <MarkSign mark={MARK_WORDS[mark.state]} />
            {say(isQuestion ? 'Question' : 'Checked')}
          </p>
          {mark.note && <p className="text-sm text-fg break-words whitespace-pre-line">{mark.note}</p>}
          <p className={noteClass}>
            {mark.by}, {formatDateTime(mark.at)}
          </p>
          {changedOn && changedOn > mark.at && <p className="text-xs font-bold text-rose-700 dark:text-rose-400">{say('The record has changed since then.')}</p>}
        </div>
      ) : (
        <p className="text-sm font-bold text-fg">{say('Not checked yet')}</p>
      )}
      {mayMark && !asking && (
        <div className="flex flex-wrap items-center gap-2">
          {mark?.state !== 'checked' && (
            <button type="button" onClick={() => put('checked')} className={mainButton} data-testid="mark-checked">
              <Check className="w-4 h-4" aria-hidden="true" /> {say(isQuestion ? 'Answered, mark as checked' : 'Mark as checked')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setNote(isQuestion ? (mark.note ?? '') : '');
              setAsking(true);
            }}
            className={plainButton}
            data-testid="mark-ask"
          >
            <CircleHelp className="w-4 h-4" aria-hidden="true" /> {say(isQuestion ? 'Change the question' : 'Ask a question')}
          </button>
          {mark?.userId === currentUser.id && (
            <button type="button" onClick={() => put()} className={linkClass} data-testid="mark-off">
              {say('Take the mark off')}
            </button>
          )}
        </div>
      )}
      {mayMark && asking && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            put('question', note);
          }}
        >
          <label className="block">
            <span className="block text-xs font-bold text-fg-muted mb-1">{say('What is the question?')}</span>
            <textarea autoFocus rows={3} maxLength={MARK_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className={`${filterFieldClass} py-2 font-medium`} data-testid="mark-note" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={!note.trim()} className={mainButton} data-testid="mark-ask-go">
              {say('Save the question')}
            </button>
            <button type="button" onClick={() => setAsking(false)} className={plainButton}>
              {say('Cancel')}
            </button>
          </div>
        </form>
      )}
      {problem && <p role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-400">{problem}</p>}
      {mayMark && !mark && <p className={noteClass}>{say('The Directors and the other Auditors see your mark. The record is not changed.')}</p>}
    </section>
  );
}
