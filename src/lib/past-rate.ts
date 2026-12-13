import type { PurchaseOrder } from '@/types';
import { isCommittedPO } from './finance';

/** The rate a vendor last charged for an item, from an earlier PO. */
export interface PastRate {
  rate: number;
  unit: string;
  /** When that PO was raised (ISO). */
  date: string;
  poNumber: string;
}

/** Item names compared as people type them: case, extra spaces and the spaces around punctuation do not matter. */
export const sameItemName = (a: string, b: string): boolean => {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/\s*([-/().,])\s*/g, '$1').trim();
  return norm(a) !== '' && norm(a) === norm(b);
};

/**
 * The last rate THIS vendor charged for THIS item, from its latest issued PO with a line of the same name: a hint
 * beside the rate box, never a pre-filled value. A PO still waiting for approval, or cancelled, is not a rate that
 * was agreed, so it does not count. Nothing known: undefined.
 */
export function pastRateFor(
  pos: Pick<PurchaseOrder, 'id' | 'po_number' | 'vendor_id' | 'status' | 'created_at' | 'items'>[],
  vendorId: string,
  itemName: string,
  excludePoId?: string
): PastRate | undefined {
  if (!vendorId || !itemName.trim()) return undefined;
  let best: PastRate | undefined;
  for (const po of pos) {
    if (po.vendor_id !== vendorId || po.id === excludePoId || !isCommittedPO(po)) continue;
    const line = po.items.find((it) => it.rate > 0 && sameItemName(it.item_name, itemName));
    if (!line) continue;
    if (!best || String(po.created_at) > best.date) {
      best = { rate: line.rate, unit: line.unit, date: String(po.created_at), poNumber: po.po_number };
    }
  }
  return best;
}
