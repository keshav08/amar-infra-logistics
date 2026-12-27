import { subtractMoney, subtractQty, sumMoney } from './amounts';
import type { Explorer, ExploreRow, SetId } from './explorer-sets';
import { poDeliveryMatrix, shortClosedValue } from './finance';

/** One PO held against its deliveries, bills and payments (Sunny, 27 Dec), with what does not agree. */
export interface ComparedStep {
  id: 'ordered' | 'received' | 'billed' | 'paid';
  amount: number;
  /** The records behind it, the earliest first. */
  rows: ExploreRow[];
  /** Above (or, for a delivery, below) the step before it. */
  off?: { by: number; way: 'above' | 'below' };
}
export interface ComparedItem {
  item: string;
  unit: string;
  ordered: number;
  received: number;
  /** Received less ordered. */
  off: number;
}
export interface ComparedPurchase {
  steps: ComparedStep[];
  /** Paid before the bill, on the PO. */
  advance: number;
  /** Taken off the delivery's money: goods sent back, and shortfalls closed because they will not come. */
  sentBack: number;
  closedShort: number;
  items: ComparedItem[];
}

export function comparePurchase(explorer: Explorer, poId: string): ComparedPurchase | undefined {
  const po = explorer.data.pos.find((p) => p.id === poId);
  const order = explorer.rows('orders').find((r) => r.id === poId);
  if (!po || !order) return undefined;
  const of = (id: SetId) => explorer.rows(id).filter((r) => r.po?.includes(poId)).sort((a, b) => String(a.cells.date ?? '').localeCompare(String(b.cells.date ?? '')));
  const [ordered, received, billed, paid] = (['amount', 'received', 'billed', 'paid'] as const).map((f) => Number(order.cells[f] ?? 0));
  const payments = of('payments');
  const advance = sumMoney(payments.filter((r) => r.cells.type === 'Advance').map((r) => Number(r.cells.amount ?? 0)));
  const off = (now: number, before: number, way: 'above' | 'below') => {
    const by = way === 'above' ? subtractMoney(now, before) : subtractMoney(before, now);
    // Paise of rounding are not a difference
    return by >= 1 ? { by, way } : undefined;
  };
  const deliveries = of('deliveries');
  const bills = of('bills');
  return {
    steps: [
      { id: 'ordered', amount: ordered, rows: [order] },
      // The money of a delivery stops at the PO's: more than was ordered shows on the item
      { id: 'received', amount: received, rows: deliveries, off: deliveries.length ? off(received, ordered, 'below') : undefined },
      { id: 'billed', amount: billed, rows: bills, off: bills.length ? off(billed, received, 'above') : undefined },
      { id: 'paid', amount: paid, rows: payments, off: off(paid, billed, 'above') },
    ],
    advance,
    sentBack: sumMoney(explorer.data.returns.filter((r) => r.po_id === poId).map((r) => r.debit_note_amount)),
    // Only a PO received in full counts the whole PO less these (deliveredValueOfPO)
    closedShort: po.status === 'Received' ? shortClosedValue(po) : 0,
    items: poDeliveryMatrix(po, explorer.data.challans, explorer.data.grns).map((l) => ({ item: l.itemName, unit: l.unit, ordered: l.ordered, received: l.received, off: subtractQty(l.received, l.ordered) })),
  };
}
