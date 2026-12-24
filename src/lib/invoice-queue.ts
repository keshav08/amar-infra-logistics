import type { Challan, GoodsReceiptNote, Invoice, PurchaseOrder, PurchaseReturn, UserProfile } from '@/types';
import { isPOVisibleToUser } from './access-scope';
import { deliveredValueOfPO, THREE_WAY_MATCH_TOLERANCE_PCT } from './finance';
import { formatQty, subtractMoney, sumMoney, sumQty } from './amounts';
import { closedForInvoicing, invoiceCovers } from './invoice-difference';
import { poDateOf, receivedAtOf } from './step-dates';
import { isDirectBillPO } from './diesel-po';
import { indexBy } from './index-by';

/** One PO on the Invoice tab: what has arrived at site and been kept, against what the vendor has billed so far. */
export interface InvoiceQueueRow {
  po: PurchaseOrder;
  /** What arrived, from the GRNs: "10 MT TMT Steel, 4 Nos Cover Block". */
  material: string;
  poValue: number;
  /** Value of the goods received and kept: goods sent back (debit notes) are taken off. */
  receivedValue: number;
  invoicedSoFar: number;
  /**
   * What is left to invoice: received less what the invoices cover (see invoiceCovers) and less any rest of a part
   * bill closed by hand.
   */
  balanceToInvoice: number;
  /** Invoice numbers of the part bills on this PO (Changes.pdf 5.4): the balance is what they left. */
  partBills: string[];
  /** When the latest lot was received at site. */
  lastReceivedAt?: string;
  /** When the first lot was received: how long the vendor's invoice has been awaited. */
  firstReceivedAt?: string;
  grnIds: string[];
  /** A diesel PO: no challan or GRN, so its bill is held against the PO amount from the day it is issued. */
  directBill: boolean;
}

interface QueueData {
  /** A diesel PO with a challan already raised keeps the usual way. */
  challans?: (Pick<Challan, 'po_id' | 'status'> & Partial<Pick<Challan, 'po_ids' | 'lines'>>)[];
  grns: (Pick<GoodsReceiptNote, 'id' | 'po_id' | 'item_name' | 'unit' | 'qty_received' | 'created_at'> & Partial<Pick<GoodsReceiptNote, 'received_date'>>)[];
  returns: Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'>[];
  invoices: (Pick<Invoice, 'po_id' | 'amount'> & Partial<Pick<Invoice, 'po_ids' | 'invoice_number' | 'po_amount' | 'difference' | 'difference_reason'>>)[];
}

/**
 * POs ready for the vendor's invoice: goods have been received at site (Partially Received or Received) and the
 * invoices logged so far do not cover what was received. A bill within the 3-way-match tolerance of the received
 * value counts as covering it, so a rupee of rounding does not keep a PO on the list. A part bill keeps its PO here
 * for the rest; an invoice whose difference has another reason covers what it was compared with (Changes.pdf 5.3,
 * 5.4). A diesel PO has no GRN and is listed from the day it is issued (Karan's PDF of 24 Dec, point 5). Longest
 * waiting first.
 */
export function posAwaitingInvoice(pos: PurchaseOrder[], data: QueueData): InvoiceQueueRow[] {
  const grnsByPO = indexBy(data.grns, (g) => g.po_id);
  const invoicesByPO = new Map<string, QueueData['invoices']>();
  for (const inv of data.invoices) {
    for (const poId of new Set([inv.po_id, ...(inv.po_ids ?? [])])) invoicesByPO.set(poId, [...(invoicesByPO.get(poId) ?? []), inv]);
  }
  return pos
    .map((po) => ({ po, directBill: isDirectBillPO(po, data.challans ?? []) }))
    .filter(({ po, directBill }) => directBill || po.status === 'Partially Received' || po.status === 'Received')
    .map(({ po, directBill }): InvoiceQueueRow => {
      const grns = grnsByPO.get(po.id) ?? [];
      const receivedValue = deliveredValueOfPO(po, grns, data.returns, directBill);
      const poInvoices = invoicesByPO.get(po.id) ?? [];
      const invoicedSoFar = sumMoney(poInvoices.map((inv) => inv.amount));
      const covered = sumMoney([...poInvoices.map(invoiceCovers), closedForInvoicing(po)]);
      const totals = new Map<string, { qty: number; unit: string; name: string }>();
      for (const g of grns) {
        const key = `${g.item_name}|${g.unit}`;
        const entry = totals.get(key) ?? { qty: 0, unit: g.unit, name: g.item_name };
        entry.qty = sumQty([entry.qty, g.qty_received]);
        totals.set(key, entry);
      }
      const ordered = directBill ? po.items.map((it) => `${formatQty(it.quantity)} ${it.unit} ${it.item_name}`) : [];
      const material =
        ordered.join(', ') || [...totals.values()].map((t) => `${formatQty(t.qty)} ${t.unit} ${t.name}`).join(', ') || po.items.map((it) => it.item_name).join(', ');
      // A receipt waits from the day the goods came, as dated (QA 1112, K2)
      const receivedAt = directBill ? [poDateOf(po)] : grns.map(receivedAtOf).filter(Boolean).sort();
      const lastReceivedAt = receivedAt[receivedAt.length - 1];
      return {
        po,
        material,
        poValue: po.grand_total,
        receivedValue,
        invoicedSoFar,
        balanceToInvoice: Math.max(0, subtractMoney(receivedValue, covered)),
        partBills: poInvoices.filter((inv) => inv.difference_reason === 'part_bill').map((inv) => inv.invoice_number ?? ''),
        lastReceivedAt,
        firstReceivedAt: receivedAt[0],
        grnIds: grns.map((g) => g.id),
        directBill,
      };
    })
    .filter((row) => row.balanceToInvoice > Math.max(1, (row.receivedValue * THREE_WAY_MATCH_TOLERANCE_PCT) / 100))
    .sort((a, b) => String(a.lastReceivedAt ?? '').localeCompare(String(b.lastReceivedAt ?? '')));
}

/** The Invoice tab's list for one user: the purchase team logs invoices, so Site Engineers have none. */
export function invoiceQueueFor(user: UserProfile, users: UserProfile[], pos: PurchaseOrder[], data: QueueData): InvoiceQueueRow[] {
  if (user.role === 'site_engineer') return [];
  return posAwaitingInvoice(
    pos.filter((po) => isPOVisibleToUser(po, user, users)),
    data
  );
}
