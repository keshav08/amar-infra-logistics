import React from 'react';
import { roundMoney } from '@/lib/amounts';
import { formatINR, formatRate } from '@/lib/utils';

/** What `dbStore.stockRates()` answers for an item: its rate before GST and where it is from. */
export type StockRate = { rate: number; from: string } | undefined;

/**
 * The rate of an item being issued from stock, under its name (Bala's note, 19 Dec): the last purchase, else the
 * opening stock's rate. For whoever issues it to see: nothing is charged to the site and the challan does not print it.
 */
export function StockRateNote({ rate, qty, unit }: { rate: StockRate; qty: number; unit: string }) {
  return (
    <span className="block font-normal text-slate-500 dark:text-slate-400" data-testid="stock-rate">
      {rate
        ? `${formatRate(rate.rate)}${unit ? ` per ${unit}` : ''} (${rate.from === 'Opening stock' ? 'opening stock' : `PO ${rate.from}`})${qty > 0 ? `, ${formatINR(roundMoney(qty * rate.rate))}` : ''}`
        : 'No rate yet'}
    </span>
  );
}
