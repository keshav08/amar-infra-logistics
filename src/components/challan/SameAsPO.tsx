'use client';

import React from 'react';
import { formatQty } from '@/lib/amounts';

/**
 * "Same as PO" (Karan, 23 and 24 Dec): ticking it fills a box with the PO's quantity, for one box or for every item,
 * instead of typing it. The tick is read from the figures, so typing another quantity clears it; unticking empties the
 * box for typing.
 */
export function SameAsPO({
  label,
  ariaLabel,
  pairs,
  onFill,
  testId,
}: {
  label: string;
  ariaLabel?: string;
  /** Each box covered: what it holds now, and what the tick fills in. */
  pairs: { value: number | undefined; target: number }[];
  onFill: (same: boolean) => void;
  testId?: string;
}) {
  const same = pairs.length > 0 && pairs.every((p) => p.value === p.target);
  return (
    <label className="inline-flex items-center gap-1.5 min-h-8 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
      <input type="checkbox" checked={same} onChange={(e) => onFill(e.target.checked)} aria-label={ariaLabel} data-testid={testId} className="w-4 h-4 accent-teal-600 shrink-0" />
      <span>{label}</span>
    </label>
  );
}

/**
 * The tick under "Rec. From Shop" and "Sent to Site" (Karan, 24 Dec). After a part delivery it fills only what is left
 * of the PO, and says so; with nothing left there is nothing to fill, so no tick. Under "Rec. From Shop", goods taken
 * earlier and still in stock are not taken again: `inStock` says how many.
 */
export function SameAsPOQty({
  box,
  itemName,
  value,
  left,
  ordered,
  inStock = 0,
  onFill,
}: {
  box: string;
  itemName: string;
  value: number;
  left: number;
  ordered: number;
  inStock?: number;
  onFill: (qty: number) => void;
}) {
  if (left <= 0) return inStock > 0 ? <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{formatQty(inStock)} already taken</span> : null;
  const label = left === ordered ? 'Same as PO' : 'Rest of PO';
  return (
    <SameAsPO
      label={label}
      ariaLabel={`${label}, ${box}: ${itemName}`}
      pairs={[{ value, target: left }]}
      onFill={(same) => onFill(same ? left : 0)}
    />
  );
}

interface ChallanQuantities {
  qty_required_po: number;
  qty_received_shop: number;
  qty_sent_site: number;
}

/** The three boxes of one item for the "all items" tick: the Requirement, what is still to take from the shop, and what is left to send. */
export function sameAsPOPairs(line: ChallanQuantities, needs: number | undefined, left: number, toTake = left): { value: number | undefined; target: number }[] {
  return [
    { value: needs, target: line.qty_required_po },
    ...(left > 0 ? [{ value: line.qty_received_shop, target: toTake }, { value: line.qty_sent_site, target: left }] : []),
  ];
}

/** The line's quantities after the "all items" tick, or after taking it off; a line with nothing left keeps its own. */
export function fillSameAsPO<T extends ChallanQuantities>(line: T, left: number, same: boolean, toTake = left): T {
  if (left <= 0) return line;
  return { ...line, qty_received_shop: same ? toTake : 0, qty_sent_site: same ? left : 0 };
}
