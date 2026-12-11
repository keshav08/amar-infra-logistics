'use client';

import React from 'react';
import type { GoodsReceiptNote, PaymentRecord } from '@/types';
import { formatDate, formatINR } from '@/lib/utils';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { formatQty, sumMoney } from '@/lib/amounts';

/** What a delivery was worth as received: the figure the vendor's invoice is checked against. */
export function deliveryValue(delivery: PaymentRecord): number {
  return deliveryValueOf(delivery);
}

/**
 * The deliveries of a PO still waiting for the vendor's invoice, each with a tick: the ones ticked are the ones this
 * invoice covers, and they become one row on the Payments tab.
 */
export function InvoiceDeliveriesPicker({
  deliveries,
  grnsById,
  unticked,
  onToggle,
}: {
  deliveries: PaymentRecord[];
  grnsById: Map<string, GoodsReceiptNote>;
  unticked: ReadonlySet<string>;
  onToggle: (paymentId: string) => void;
}) {
  const ticked = deliveries.filter((d) => !unticked.has(d.id));
  const total = sumMoney(ticked.map(deliveryValue));

  return (
    <fieldset className="space-y-1.5" data-testid="invoice-deliveries">
      <legend className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Deliveries this invoice covers *</legend>
      <ul className="space-y-1.5">
        {deliveries.map((delivery) => {
          const grns = delivery.grn_ids.map((id) => grnsById.get(id)).filter((g): g is GoodsReceiptNote => Boolean(g));
          const what = grns.map((g) => `${formatQty(g.qty_received)} ${g.unit} ${g.item_name.trim()}`).join(', ') || delivery.grn_ids.join(', ');
          const receivedOn = grns[0]?.created_at ?? delivery.created_at;
          const inputId = `invoice-delivery-${delivery.id}`;
          return (
            <li key={delivery.id}>
              <label
                htmlFor={inputId}
                className="flex items-start gap-2.5 p-2.5 rounded-xl border border-line bg-white dark:bg-slate-900 cursor-pointer has-[:checked]:border-teal-500/60 has-[:checked]:bg-teal-500/5"
              >
                <input
                  id={inputId}
                  type="checkbox"
                  checked={!unticked.has(delivery.id)}
                  onChange={() => onToggle(delivery.id)}
                  className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-slate-900 dark:text-slate-100">
                    {/* What a part bill left of these deliveries (Changes.pdf 5.4) */}
                    {delivery.rest_of_bill ? `Rest after part bill ${delivery.rest_of_bill}: ${what}` : what}
                  </span>
                  <span className="block text-slate-500 dark:text-slate-400">
                    Received {formatDate(receivedOn)} • {delivery.grn_ids.join(', ')}
                  </span>
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100 shrink-0">{formatINR(deliveryValue(delivery))}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-600 dark:text-slate-300">
        {ticked.length === 0
          ? 'Tick the deliveries on this invoice.'
          : `${ticked.length} of ${deliveries.length} ticked, received value ${formatINR(total)}${
              ticked.some((d) => (d.debit_note_adjusted || 0) > 0) ? ' after goods returned' : ''
            }. They become one payment.`}
      </p>
    </fieldset>
  );
}
