'use client';

import React, { useMemo } from 'react';
import { noteClass } from '@/components/dashboard/DashboardParts';
import { formatQty } from '@/lib/amounts';
import type { Explorer, ExploreRow } from '@/lib/explorer-sets';
import { comparePurchase, type ComparedStep } from '@/lib/purchase-compare';
import { formatDate, formatINR } from '@/lib/utils';
import { useSay } from './use-say';

const red = 'text-rose-700 dark:text-rose-400';
/** Who did the step, by the list its records are in. */
const WHO: Record<ComparedStep['id'], string> = { ordered: 'raisedBy', received: 'receivedBy', billed: 'enteredBy', paid: 'paidBy' };
const NUMBER: Record<ComparedStep['id'], string> = { ordered: 'po', received: 'number', billed: 'number', paid: 'utr' };
const SHOWN = 3;

/** The PO, its deliveries, bills and payments side by side, with what does not agree in red. */
export function PurchaseCompare({ explorer, poId }: { explorer: Explorer; poId: string }) {
  const say = useSay();
  const compared = useMemo(() => comparePurchase(explorer, poId), [explorer, poId]);
  if (!compared) return null;
  const { steps, items, advance, sentBack, closedShort } = compared;
  const hasExtra = items.some((l) => l.off > 0);
  const title: Record<ComparedStep['id'], string> = { ordered: say('PO'), received: say('Delivery'), billed: say('Bill'), paid: say('Payment') };
  const none: Record<ComparedStep['id'], string> = { ordered: '', received: say('Nothing received'), billed: say('No bill yet'), paid: say('Nothing paid') };
  const offSaid = ({ id, off }: ComparedStep) => {
    if (!off) return '';
    const by = formatINR(off.by);
    if (id === 'received') return say('{amount} below the PO', { amount: by });
    return id === 'billed' ? say('{amount} above the delivery', { amount: by }) : say('{amount} above the bill', { amount: by });
  };
  const line = (step: ComparedStep, row: ExploreRow) => [row.cells[NUMBER[step.id]], row.cells.date ? formatDate(String(row.cells.date)) : '', row.cells[WHO[step.id]]].filter(Boolean).join(', ');
  return (
    <section aria-label={say('Side by side')} data-testid="purchase-compare">
      <h3 className="text-sm font-extrabold text-fg mb-2">{say('Side by side')}</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 rounded-xl border border-line divide-x divide-line-subtle max-sm:[&>*:nth-child(n+3)]:border-t max-sm:[&>*:nth-child(n+3)]:border-line-subtle">
        {steps.map((step) => (
          <div key={step.id} className="p-3 min-w-0" data-testid={`compare-${step.id}`}>
            <p className="text-xs font-bold text-fg-muted">{title[step.id]}</p>
            <p className={`text-sm font-extrabold tabular-nums break-words ${step.off ? red : 'text-fg'}`}>{step.rows.length ? formatINR(step.amount) : '–'}</p>
            {step.off && <p className={`text-xs font-bold ${red}`}>{offSaid(step)}</p>}
            {step.id === 'received' && sentBack > 0 && <p className="text-xs text-fg">{say('{amount} of goods sent back is taken off', { amount: formatINR(sentBack) })}</p>}
            {step.id === 'received' && closedShort > 0 && <p className="text-xs text-fg">{say('{amount} that will not come is taken off', { amount: formatINR(closedShort) })}</p>}
            {step.id === 'paid' && advance > 0 && <p className="text-xs text-fg">{say('and {amount} in advance', { amount: formatINR(advance) })}</p>}
            {step.rows.length === 0 && <p className={noteClass}>{none[step.id]}</p>}
            {step.rows.slice(0, SHOWN).map((row) => (
              <p key={row.id} className={`${noteClass} break-words mt-1`}>{line(step, row)}</p>
            ))}
            {step.rows.length > SHOWN && <p className={noteClass}>{say('and {n} more', { n: step.rows.length - SHOWN })}</p>}
          </div>
        ))}
      </div>
      <table className="w-full mt-3 text-xs">
        <caption className="sr-only">{say('Ordered and received, item by item')}</caption>
        <thead>
          <tr className="text-fg-muted">
            <th scope="col" className="py-1.5 pr-2 text-left font-bold">{say('Item')}</th>
            <th scope="col" className="py-1.5 px-2 text-right font-bold">{say('Ordered')}</th>
            <th scope="col" className="py-1.5 px-2 text-right font-bold">{say('Received')}</th>
            <th scope="col" className="py-1.5 pl-2 text-right font-bold">{say('Difference')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((l, i) => {
            const isOff = steps[1].rows.length > 0 && l.off !== 0;
            return (
              <tr key={i} className="border-t border-line-subtle align-top">
                <th scope="row" className="py-1.5 pr-2 text-left font-semibold text-fg break-words">{l.item}</th>
                <td className="py-1.5 px-2 text-right tabular-nums text-fg">{formatQty(l.ordered)} {l.unit}</td>
                <td className="py-1.5 px-2 text-right tabular-nums text-fg">{formatQty(l.received)} {l.unit}</td>
                <td className={`py-1.5 pl-2 text-right tabular-nums ${isOff ? `font-bold ${red}` : 'text-fg-muted'}`}>{isOff ? `${l.off > 0 ? '+' : ''}${formatQty(l.off)} ${l.unit}` : '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hasExtra && <p className={`${noteClass} mt-2`}>{say('More came than was ordered. The delivery’s amount stops at the PO’s, so the extra goods are not in it.')}</p>}
    </section>
  );
}
