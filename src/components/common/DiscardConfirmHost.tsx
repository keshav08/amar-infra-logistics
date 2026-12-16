'use client';

import { useEffect, useRef, useState } from 'react';
import { subscribeDiscard, type DiscardRequest } from '@/lib/modal-stack';

/**
 * The one "Discard …?" question (client 15 Dec, item 5), asked when Escape, Back or a form's X would close a form that
 * holds typing. "Keep editing" is the button that has focus, so a stray Enter never throws the work away.
 */
export function DiscardConfirmHost() {
  const [request, setRequest] = useState<DiscardRequest | null>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => subscribeDiscard(setRequest), []);
  useEffect(() => {
    if (request) keepRef.current?.focus();
  }, [request]);
  if (!request) return null;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-950/60">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="discard-confirm-title"
        data-testid="discard-confirm"
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-slate-900 dark:text-slate-100 text-sm"
      >
        <p id="discard-confirm-title" className="font-bold">
          {request.message}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">What you entered will be lost.</p>
        <div className="flex justify-end gap-2">
          <button
            ref={keepRef}
            type="button"
            onClick={request.keep}
            data-testid="discard-keep"
            className="px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold"
          >
            Keep editing
          </button>
          <button
            type="button"
            onClick={request.discard}
            data-testid="discard-yes"
            className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold"
          >
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}
