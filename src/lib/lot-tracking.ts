import type { Challan, GoodsReceiptNote, PurchaseOrder, POLineItem } from '@/types';
import { subtractQty, sumQty } from './amounts';

export interface LineLot {
  ordered: number;
  /** "Sent" from the shop on a challan PO; "Received" at site on a PO with no challan. */
  movedLabel: 'Sent' | 'Received';
  moved: number;
  outstanding: number;
  stock: number;
}

const sameItem = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase());

/**
 * A PO line's Items & Lot Tracking. With challans: sent from the shop, still to send, and held at the shop. With no
 * challan the goods go straight to site, so it is what the site received, and what is still to come less any
 * shortfall closed at receipt (QA 1313: a received no-challan PO showed "Sent 0, Outstanding 125 Bags").
 */
export function lineLotTracking(
  po: Pick<PurchaseOrder, 'id'> & Partial<Pick<PurchaseOrder, 'challan_required' | 'short_closures'>>,
  line: Pick<POLineItem, 'id' | 'item_name' | 'quantity'>,
  challans: Pick<Challan, 'po_id' | 'lines'>[],
  grns: (Pick<GoodsReceiptNote, 'po_id' | 'item_name' | 'qty_received'> & Partial<Pick<GoodsReceiptNote, 'po_line_id'>>)[]
): LineLot {
  if (po.challan_required === false) {
    const received = sumQty(
      grns.filter((g) => g.po_id === po.id && (g.po_line_id ? g.po_line_id === line.id : sameItem(g.item_name, line.item_name))).map((g) => g.qty_received)
    );
    const closedShort = sumQty((po.short_closures ?? []).filter((c) => c.po_line_id === line.id).map((c) => c.qty));
    return { ordered: line.quantity, movedLabel: 'Received', moved: received, outstanding: Math.max(0, subtractQty(line.quantity, sumQty([received, closedShort]))), stock: 0 };
  }
  const lines = challans.filter((c) => c.po_id === po.id).flatMap((c) => c.lines).filter((l) => sameItem(l.item_name, line.item_name));
  // Summed in thousandths, so 111.72 − 111.7 shows 0.02 and never 0.0199999 (client 11 Dec, item 10a)
  const sent = sumQty(lines.map((l) => l.qty_sent_site));
  const stock = subtractQty(sumQty(lines.map((l) => l.qty_received_shop)), sent);
  return { ordered: line.quantity, movedLabel: 'Sent', moved: sent, outstanding: Math.max(0, subtractQty(line.quantity, sent)), stock: Math.max(0, stock) };
}
