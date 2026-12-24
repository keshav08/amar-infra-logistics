import React from 'react';
import { formatQty } from '@/lib/amounts';

/** Goods bought over the requirement go into our store's stock when the challan is saved (Sunny, 24 Dec): says how many. */
export function ExtraToStore({ qty }: { qty: number }) {
  if (!(qty > 0)) return null;
  return (
    <span className="block text-xs font-semibold text-teal-700 dark:text-teal-300" data-testid="challan-line-extra">
      {formatQty(qty)} extra: goes into store stock
    </span>
  );
}
