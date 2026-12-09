import type { GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, VendorMaster } from '@/types';
import { allocateAdvance, applyDebitNote, availableReturnCredit, computeGrnValue, computeThreeWayMatch, receivedBeforeOnLine } from './finance';
import { subtractMoney, sumMoney } from './amounts';
import { billPayment } from './invoice-billing';

export interface ReceiptPaymentInput {
  id: string;
  po: PurchaseOrder;
  grn: Pick<
    GoodsReceiptNote,
    'id' | 'item_name' | 'qty_received' | 'site_id' | 'site_name' | 'vehicle_number' | 'attachments' | 'balance_remaining'
  > &
    Partial<Pick<GoodsReceiptNote, 'receipt_proof' | 'documents_file' | 'no_photo_reason' | 'po_line_id' | 'created_at'>>;
  /** The PO's receipts (this one may be among them): what its line received before this lot sets the lot's value. */
  grnsOfPO?: (Pick<GoodsReceiptNote, 'id' | 'item_name' | 'qty_received'> & Partial<Pick<GoodsReceiptNote, 'po_line_id' | 'created_at'>>)[];
  /** Payments already raised on this PO (not including this one). */
  paymentsOfPO: PaymentRecord[];
  /** Invoices on this PO, newest first as stored. */
  invoicesOfPO: Invoice[];
  /** Purchase returns on this PO: debit-note credit no earlier bill absorbed comes off this one. */
  returnsOfPO?: Pick<PurchaseReturn, 'debit_note_amount' | 'debit_note_number'>[];
  vendor?: Pick<VendorMaster, 'account_number' | 'ifsc'>;
  now: string;
}

/** Oldest invoice on the PO that no payment task has been billed with yet (invoices are stored newest first). */
export function unbilledInvoice(paymentsOfPO: PaymentRecord[], invoicesOfPO: Invoice[]): Invoice | undefined {
  const billed = new Set(paymentsOfPO.filter((p) => p.bill_amount > 0).map((p) => p.bill_number));
  return [...invoicesOfPO].reverse().find((inv) => !billed.has(inv.invoice_number));
}

/**
 * The payment task a received lot creates: its value priced against its own PO line, less the part of the PO's
 * advance not yet used and any debit-note credit from returns that earlier bills could not absorb, billed against
 * the oldest unbilled invoice, with the vendor's bank details.
 *
 * Shared by the device that records the receipt and by the server, which rebuilds it from its own records
 * when a Site Engineer (who cannot see payments, invoices or vendor bank details) records the receipt.
 */
export function buildReceiptPayment({ id, po, grn, grnsOfPO = [], paymentsOfPO, invoicesOfPO, returnsOfPO = [], vendor, now }: ReceiptPaymentInput): PaymentRecord {
  const receivedBefore = receivedBeforeOnLine(po, grn, grnsOfPO);
  const { value: lotValue, matched: poLineFound } = computeGrnValue(po, grn.item_name, grn.qty_received, grn.po_line_id, receivedBefore);
  const advanceApplied = allocateAdvance({
    advanceTotal: po.advance_amount_paid,
    alreadyApplied: sumMoney(paymentsOfPO.map((p) => p.advance_adjusted)),
    lotValue,
  });
  const invoice = unbilledInvoice(paymentsOfPO, invoicesOfPO);
  const match = computeThreeWayMatch({ poAmount: po.grand_total, grnValue: lotValue });
  const netPayable = subtractMoney(lotValue, advanceApplied);

  const payment: PaymentRecord = {
    id,
    po_id: po.id,
    po_number: po.po_number,
    grn_ids: [grn.id],
    site_id: grn.site_id,
    site_name: grn.site_name,
    vendor_id: po.vendor_id,
    vendor_name: po.vendor_name,
    vendor_bank_account: vendor?.account_number,
    vendor_ifsc: vendor?.ifsc,
    po_value: po.grand_total,
    advance_adjusted: advanceApplied,
    net_payable: netPayable,
    grn_quantity_verified: grn.qty_received,
    bill_number: '', // filled in when the vendor's invoice is uploaded (or below, by one already logged)
    bill_amount: 0,
    // The vendor bill photo, or the one file that holds all the documents
    bill_photo_url: grn.attachments.bill ?? grn.documents_file,
    ...(grn.receipt_proof === 'none' ? { receipt_without_photo: grn.no_photo_reason || 'No reason given' } : {}),
    three_way_match: match,
    status: 'Pending',
    approval_requested_at: now,
    amount_to_pay: netPayable,
    amount_paid: 0,
    is_partial: grn.balance_remaining > 0,
    created_at: now,
    updated_at: now,
  };

  const carriedCredit = Math.min(availableReturnCredit(returnsOfPO, paymentsOfPO), payment.amount_to_pay);
  const debitNotes = returnsOfPO.map((r) => r.debit_note_number).filter((n): n is string => Boolean(n));
  const credited = carriedCredit > 0 ? applyDebitNote(payment, carriedCredit, debitNotes) : payment;
  // An invoice logged before the goods arrived bills them now: the row owes the invoice, as one logged after would
  const result = invoice ? billPayment(credited, invoice, now) : credited;
  if (!poLineFound) {
    result.three_way_match = {
      ...result.three_way_match,
      warnings: [...result.three_way_match.warnings, `"${grn.item_name}" is not a line on ${po.po_number}; delivered value could not be priced`],
    };
  }
  return result;
}
