'use client';

import React from 'react';
import type { PurchaseOrder } from '@/types';
import { changeText, poLineText } from '@/lib/po-revision';
import { formatDateTime, formatINR } from '@/lib/utils';

/**
 * A PO's revisions, newest first (client 11 Dec, item 12b): who, when, why and what changed, and the lines as they
 * were before each one. The PO itself, its PDF, challans and bills always carry its latest revision.
 */
export function PORevisionHistory({ po }: { po: Pick<PurchaseOrder, 'id' | 'revisions'> }) {
  const revisions = po.revisions ?? [];
  if (revisions.length === 0) return null;
  return (
    <div data-testid={`po-revisions-${po.id}`}>
      <span className="text-slate-400 block text-xs font-bold mb-1">Revisions ({revisions.length})</span>
      <ol className="space-y-1">
        {revisions.map((rev) => {
          // The total is shown on the first line; the other changes are listed under the reason
          const changes = rev.changes_json.filter((change) => change.field !== 'Grand Total');
          return (
            <li key={rev.id} className="p-2 rounded-xl bg-teal-500/5 border border-teal-500/20 text-xs space-y-1">
              <div className="flex flex-wrap justify-between gap-x-2 font-semibold text-slate-800 dark:text-slate-200">
                <span>Rev. {rev.revision_number}</span>
                <span>
                  {formatINR(rev.previous_total)} to {formatINR(rev.new_total)}
                </span>
              </div>
              <span className="block text-slate-500 dark:text-slate-400">
                {formatDateTime(rev.revised_at)} by {rev.revised_by_name}
                {rev.required_reapproval ? ", sent for the Director's re-approval" : ''}
              </span>
              <p className="text-slate-700 dark:text-slate-300">Reason: {rev.reason}</p>
              {changes.length > 0 && (
                <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400">
                  {changes.map((change, i) => (
                    <li key={i}>{changeText(change)}</li>
                  ))}
                </ul>
              )}
              {rev.previous_items && rev.previous_items.length > 0 && (
                <details>
                  <summary className="cursor-pointer py-1 font-semibold text-teal-700 dark:text-teal-400">Lines before Rev. {rev.revision_number}</summary>
                  <ul className="mt-1 space-y-0.5 text-slate-600 dark:text-slate-400">
                    {rev.previous_items.map((line) => (
                      <li key={line.id}>{poLineText(line)}</li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
