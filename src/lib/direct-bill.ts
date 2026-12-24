import type { Invoice, PaymentRecord, PurchaseOrder, VendorMaster } from '@/types';
import { subtractMoney, sumMoney } from './amounts';
import { allocateAdvance, computeThreeWayMatch } from './finance';
import { closedForInvoicing, invoiceCovers } from './invoice-difference';
import { THREE_WAY_MATCH_TOLERANCE_PCT } from './match-tolerance';

/**
 * The bill of a diesel PO, which has no GRN (see isDirectBillPO). A receipt raises the payment task an invoice bills;
 * here the PO itself stands in for it: what its invoices have not covered yet waits for the next one.
 */

type CoveringInvoice = Pick<Invoice, 'po_id' | 'amount'> & Partial<Pick<Invoice, 'po_ids' | 'po_amount' | 'difference' | 'difference_reason'>>;

const onPO = (poId: string) => (inv: CoveringInvoice) => inv.po_id === poId || Boolean(inv.po_ids?.includes(poId));

/** What is left to bill on the PO: its amount less what its invoices cover and what was closed by hand. */
export function leftToBill(
  po: Pick<PurchaseOrder, 'id' | 'grand_total'> & Partial<Pick<PurchaseOrder, 'invoicing_closures'>>,
  invoices: readonly CoveringInvoice[]
): number {
  const covered = sumMoney([...invoices.filter(onPO(po.id)).map(invoiceCovers), closedForInvoicing(po)]);
  const left = Math.max(0, subtractMoney(po.grand_total, covered));
  // A bill within the 3-way-match tolerance covers the PO, as on the Invoice tab
  return left > Math.max(1, (po.grand_total * THREE_WAY_MATCH_TOLERANCE_PCT) / 100) ? left : 0;
}

/**
 * The payment task the next invoice of a diesel PO bills, worth what is left to bill, with the advance not yet used on
 * earlier bills. Undefined once the PO is billed. It is saved only when an invoice bills it.
 */
export function directBillDelivery({
  id,
  po,
  invoices,
  paymentsOfPO,
  vendor,
  now,
}: {
  id: string;
  po: PurchaseOrder;
  /** The invoices logged before this one. */
  invoices: readonly CoveringInvoice[];
  paymentsOfPO: readonly PaymentRecord[];
  vendor?: VendorMaster;
  now: string;
}): PaymentRecord | undefined {
  const value = leftToBill(po, invoices);
  if (value <= 0) return undefined;
  const advance = allocateAdvance({
    advanceTotal: po.advance_amount_paid,
    alreadyApplied: sumMoney(paymentsOfPO.map((p) => p.advance_adjusted)),
    lotValue: value,
  });
  const netPayable = subtractMoney(value, advance);
  return {
    id,
    po_id: po.id,
    po_number: po.po_number,
    grn_ids: [],
    site_id: po.site_id,
    site_name: po.site_name,
    vendor_id: po.vendor_id,
    vendor_name: po.vendor_name,
    vendor_bank_account: vendor?.account_number,
    vendor_ifsc: vendor?.ifsc,
    po_value: po.grand_total,
    advance_adjusted: advance,
    net_payable: netPayable,
    grn_quantity_verified: 0,
    bill_number: '',
    bill_amount: 0,
    three_way_match: computeThreeWayMatch({ poAmount: po.grand_total, grnValue: value }),
    status: 'Pending',
    approval_requested_at: now,
    amount_to_pay: netPayable,
    amount_paid: 0,
    is_partial: false,
    created_at: now,
    updated_at: now,
  };
}
