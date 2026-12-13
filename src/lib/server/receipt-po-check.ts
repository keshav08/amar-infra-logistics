import type { POLineItem, POShortClosure } from '@/types';
import { lineValueAt } from '@/lib/amounts';
import { poDeliveryMatrix, poReceiptStatus } from '@/lib/finance';
import { shortBy } from '@/lib/short-receipt';

type Rec = Record<string, unknown> & { id?: unknown };

/**
 * The fields of a PO that a receipt at site moves (client 11 Dec, items 8 and 10b): its status, a delivery refused on a
 * PO with no challan, and a line the site closed short ("Short: will not come"). Nothing else on a PO is the site's.
 */
export const RECEIPT_PO_FIELDS: readonly string[] = ['status', 'updated_at', 'delivery_rejections', 'short_closures'];

/** The statuses a receipt moves a PO between (refreshPOReceiptStatus): any other status is the purchase team's. */
const RECEIPT_STATUSES: readonly string[] = ['Issued', 'Partially Received', 'Received'];

/** What the server holds of a PO's receipts: its GRNs and challans, deleted ones left out. */
export interface HeldReceipts {
  grns: Rec[];
  challans: Rec[];
}

/**
 * Saved, refused, or waiting for a receipt the server does not hold yet (the GRN or challan the change comes from is
 * sent just before the PO, and is sent again with it).
 */
export type ReceiptPOCheck = { ok: true } | { ok: false; reason: string } | { ok: false; retry: true };

const QTY_EPSILON = 0.0005;
const MONEY_EPSILON = 0.01;
const RETRY: ReceiptPOCheck = { ok: false, retry: true };
const refuse = (reason: string): ReceiptPOCheck => ({ ok: false, reason });
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

function closuresOf(record: Rec): POShortClosure[] {
  return Array.isArray(record.short_closures) ? (record.short_closures as POShortClosure[]) : [];
}

/** One shortfall closes once: the GRN it came from, or the challan line where an empty line made no GRN. */
function closureKey(c: POShortClosure): string {
  return c.challan_id ? `challan|${c.challan_id}|${c.po_line_id}` : `grn|${c.grn_id ?? ''}`;
}

/** The quantity the site recorded as "will not come" on the receipt a closure names, or why it cannot be checked. */
function recordedShortfall(
  poId: string,
  line: POLineItem,
  closure: POShortClosure,
  held: HeldReceipts
): { qty: number } | ReceiptPOCheck {
  if (closure.challan_id) {
    const challan = held.challans.find((c) => c.id === closure.challan_id);
    if (!challan || str(challan.status) === 'Dispatched') return RETRY;
    if (challan.po_id !== poId) return refuse('A line closed short must come from a challan of this PO.');
    const lines = Array.isArray(challan.lines) ? (challan.lines as Rec[]) : [];
    const challanLine =
      lines.find((l) => l.po_line_id === line.id) ?? lines.find((l) => !l.po_line_id && l.item_name === line.item_name);
    if (!challanLine || challanLine.short_choice !== 'will_not_come') {
      return refuse('The challan does not say this shortfall will not come.');
    }
    return { qty: shortBy(num(challanLine.qty_sent_site), Number(challanLine.qty_received_site ?? 0)) };
  }
  if (!closure.grn_id) return refuse('A line closed short names the receipt it came from.');
  const grn = held.grns.find((g) => g.id === closure.grn_id);
  if (!grn) return RETRY;
  if (grn.po_id !== poId || (grn.po_line_id !== undefined && grn.po_line_id !== line.id)) {
    return refuse('A line closed short must come from a receipt of that PO line.');
  }
  if (grn.short_choice !== 'will_not_come') return refuse('The receipt does not say this shortfall will not come.');
  return { qty: num(grn.short_qty) };
}

/**
 * A Site Engineer's receipt-driven change to a PO (QA 1312, defect 1): the status, and any line closed short, must
 * agree with the GRNs and challans the server holds. Only the fields in RECEIPT_PO_FIELDS may differ (checked before
 * this), and closures and refused deliveries are only added to.
 */
export function receiptPOCheck(existing: Rec, record: Rec, held: HeldReceipts): ReceiptPOCheck {
  const poId = String(existing.id);
  const items = Array.isArray(existing.items) ? (existing.items as POLineItem[]) : [];
  const before = closuresOf(existing);
  const after = closuresOf(record);
  const added = after.slice(before.length);
  const statusChanged = record.status !== existing.status;

  if (statusChanged && !(RECEIPT_STATUSES.includes(String(existing.status)) && RECEIPT_STATUSES.includes(String(record.status)))) {
    return refuse("Only the purchase team changes this PO's status.");
  }

  const seen = new Set(before.map(closureKey));
  for (const closure of added) {
    const line = items.find((it) => it.id === closure.po_line_id);
    if (!line) return refuse('A line closed short must be a line of the PO.');
    const qty = num(closure.qty);
    if (!(qty > 0)) return refuse('A line closed short needs the quantity that will not come.');
    const key = closureKey(closure);
    if (seen.has(key)) return refuse('That shortfall is already closed on the PO.');
    seen.add(key);
    const recorded = recordedShortfall(poId, line, closure, held);
    if ('ok' in recorded) return recorded;
    if (!(Math.abs(recorded.qty - qty) < QTY_EPSILON)) return refuse('The quantity closed short differs from the receipt.');
    if (!(Math.abs(num(closure.value) - lineValueAt(line, qty)) < MONEY_EPSILON)) {
      return refuse('The value closed short differs from the PO line.');
    }
  }

  // The status a receipt gives the PO, from what the server holds; a receipt not saved yet is waited for
  if (statusChanged || (added.length > 0 && RECEIPT_STATUSES.includes(String(record.status)))) {
    const matrix = poDeliveryMatrix(
      { id: poId, items, short_closures: after },
      held.challans.map((c) => ({ ...c, lines: Array.isArray(c.lines) ? c.lines : [] })) as unknown as Parameters<typeof poDeliveryMatrix>[1],
      held.grns as unknown as Parameters<typeof poDeliveryMatrix>[2]
    );
    const expected = poReceiptStatus(matrix) ?? 'Issued';
    if (record.status !== expected) return RETRY;
  }
  return { ok: true };
}
