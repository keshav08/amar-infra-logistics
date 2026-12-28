import React from 'react';
import { roundMoney } from '@/lib/amounts';
import { formatINR, formatRate } from '@/lib/utils';

/** What `dbStore.stockRates()` answers for an item: its rate before GST and where it is from. */
export type StockRate = { rate: number; from: string } | undefined;

/** Where a stock rate is from, in the reader's words. */
export const stockRateSource = (rate: NonNullable<StockRate>) => (rate.from === 'Opening stock' ? 'opening stock' : `PO ${rate.from}`);

/**
 * The rate of an item being issued from stock (Bala's note, 19 Dec), in a column of its own (Karan, 28 Dec: "tabular,
 * jaise Excel"): the last purchase, else the opening stock's rate, with where it is from below it. For whoever issues
 * it to see: nothing is charged to the site and the challan does not print it.
 */
export function StockRateCell({ rate, unit }: { rate: StockRate; unit: string }) {
  if (!rate) return <span className="text-slate-500 dark:text-slate-400" data-testid="stock-rate">No rate</span>;
  return (
    <span className="block" data-testid="stock-rate">
      <span className="font-mono">{formatRate(rate.rate)}</span>
      <span className="sr-only">{unit ? ` per ${unit}` : ''}, </span>
      <span className="block text-[11px] leading-tight break-words font-sans font-normal text-slate-500 dark:text-slate-400">{stockRateSource(rate)}</span>
    </span>
  );
}

/** Quantity times rate, or a dash with no rate. */
export function StockAmountCell({ rate, qty }: { rate: StockRate; qty: number }) {
  return (
    <span className="font-mono font-bold" data-testid="stock-amount">
      {rate ? formatINR(roundMoney(qty * rate.rate)) : '—'}
    </span>
  );
}
