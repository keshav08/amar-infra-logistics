import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn } from '@/types';
import { deliveredValueOfPO, outstandingAmountOf, paidAmountOf, poDeliveryMatrix, type DeliveryMatrixLine } from './finance';
import { isDirectBillPO } from './diesel-po';
import { subtractMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { THREE_WAY_MATCH_TOLERANCE_PCT } from './match-tolerance';
import { formatINR } from './utils';

/**
 * One screen to check a PO end to end (Sunny, 20 Dec): the PO, its challans, what the site received, what came back,
 * the vendor's invoices and the payments, line by line and in money, with each check passed, to look at, or wrong.
 */

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'na';

export interface POCheck {
  step: 'PO' | 'Challan' | 'Receipt' | 'Invoice' | 'Payment';
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface POCheckLine extends DeliveryMatrixLine {
  returned: number;
  /** Received less returned. */
  kept: number;
}

export interface POEndToEnd {
  po: PurchaseOrder;
  lines: POCheckLine[];
  challans: Challan[];
  grns: GoodsReceiptNote[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  returns: PurchaseReturn[];
  money: { ordered: number; received: number; invoiced: number; paid: number; owed: number; returned: number };
  checks: POCheck[];
}

export interface POCheckData {
  challans: Challan[];
  grns: GoodsReceiptNote[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  returns: PurchaseReturn[];
}

const live = <T extends object>(r: T) => !(r as { deleted_at?: string }).deleted_at;
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

export function poEndToEnd(po: PurchaseOrder, data: POCheckData): POEndToEnd {
  const challans = data.challans.filter(live).filter((c) => c.po_id === po.id || c.po_ids?.includes(po.id));
  const grns = data.grns.filter(live).filter((g) => g.po_id === po.id);
  const invoices = data.invoices.filter(live).filter((i) => i.po_id === po.id || i.po_ids?.includes(po.id));
  const payments = data.payments.filter(live).filter((p) => p.po_id === po.id && !p.chain_deleted);
  const returns = data.returns.filter(live).filter((r) => r.po_id === po.id);
  const matrix = poDeliveryMatrix(po, challans, grns);
  const lines: POCheckLine[] = matrix.map((row) => {
    const returned = sumQty(returns.flatMap((r) => r.lines).filter((l) => l.item_name === row.itemName).map((l) => l.qty_returned));
    return { ...row, returned, kept: subtractQty(row.received, returned) };
  });

  const directBill = isDirectBillPO(po, challans);
  const received = deliveredValueOfPO(po, grns, returns, directBill);
  const invoiced = sumMoney(invoices.map((i) => i.amount));
  const paid = sumMoney(payments.map(paidAmountOf));
  const owed = sumMoney(payments.map(outstandingAmountOf));
  const returnedValue = sumMoney(returns.map((r) => r.debit_note_amount));
  const money = { ordered: po.grand_total, received, invoiced, paid, owed, returned: returnedValue };

  const checks: POCheck[] = [];
  const add = (step: POCheck['step'], label: string, status: CheckStatus, detail: string) => checks.push({ step, label, status, detail });

  // PO
  if (po.status === 'Cancelled') add('PO', 'PO status', 'warn', 'The PO is cancelled.');
  else if (po.status === 'Pending Approval') add('PO', 'PO approved', 'warn', 'Waiting for approval: nothing can move on it yet.');
  else add('PO', 'PO approved', 'ok', `${po.status}${po.approved_by_name ? `, approved by ${po.approved_by_name}` : ''}.`);

  // Challans
  const needsChallan = po.challan_required !== false;
  const sentChallans = challans.filter((c) => c.status !== 'Rejected');
  const inTransit = challans.filter((c) => c.status === 'Dispatched');
  const waitingEdit = challans.filter((c) => c.pending_edit);
  if (directBill) add('Challan', 'Challan', 'na', 'A diesel PO takes no challan.');
  else if (!needsChallan) add('Challan', 'Challan', 'na', 'Challan not required: received straight against the PO.');
  else if (sentChallans.length === 0) add('Challan', 'Challan entered', po.status === 'Pending Approval' ? 'na' : 'warn', 'No challan yet.');
  else {
    const over = lines.find((l) => l.sent > l.ordered + 1e-9);
    add('Challan', 'Sent within the PO', over ? 'fail' : 'ok', over ? `${over.itemName}: ${fmt(over.sent)} sent of ${fmt(over.ordered)} ordered.` : `${sentChallans.length} challan(s), nothing above the PO.`);
    add('Challan', 'Everything sent', lines.every((l) => l.outstandingToSend <= 1e-9) ? 'ok' : 'warn', lines.every((l) => l.outstandingToSend <= 1e-9) ? 'Every line is sent.' : lines.filter((l) => l.outstandingToSend > 1e-9).map((l) => `${l.itemName}: ${fmt(l.outstandingToSend)} ${l.unit} still to send`).join('; '));
    add('Challan', 'Received at site', inTransit.length === 0 ? 'ok' : 'warn', inTransit.length === 0 ? 'No challan on its way.' : `${inTransit.map((c) => c.challan_number).join(', ')} still on its way.`);
  }
  if (waitingEdit.length > 0) add('Challan', 'Challan change waiting', 'warn', `${waitingEdit.map((c) => `${c.challan_number}: ${c.pending_edit?.summary ?? ''}`).join('; ')} (waiting for the Director).`);
  const rejected = challans.filter((c) => c.status === 'Rejected');
  if (rejected.length > 0) add('Challan', 'Refused at site', 'warn', rejected.map((c) => `${c.challan_number}: ${c.rejection_reason ?? ''}`).join('; '));

  // Receipt
  const anyReceived = lines.some((l) => l.received > 0);
  if (directBill) add('Receipt', 'Goods received', 'na', 'A diesel PO takes no GRN: its invoice is held against the PO amount.');
  else if (!anyReceived) add('Receipt', 'Goods received', po.status === 'Pending Approval' || po.status === 'Cancelled' ? 'na' : 'warn', 'Nothing received at site yet.');
  else {
    const short = lines.filter((l) => subtractQty(l.ordered, sumQty([l.received, l.closedShort])) > 1e-9);
    const over = lines.filter((l) => l.received > l.ordered + 1e-9);
    add('Receipt', 'Received against the PO', over.length > 0 ? 'fail' : short.length > 0 ? 'warn' : 'ok', over.length > 0 ? over.map((l) => `${l.itemName}: ${fmt(l.received)} received of ${fmt(l.ordered)} ordered`).join('; ') : short.length > 0 ? short.map((l) => `${l.itemName}: ${fmt(subtractQty(l.ordered, sumQty([l.received, l.closedShort])))} ${l.unit} not received yet`).join('; ') : 'Everything ordered is received.');
    const disc = challans.filter((c) => c.status === 'Discrepancy');
    if (disc.length > 0) add('Receipt', 'Site received what was sent', 'warn', `${disc.map((c) => c.challan_number).join(', ')}: the site received a different quantity than the challan sent.`);
    else if (needsChallan && sentChallans.some((c) => c.status === 'Received')) add('Receipt', 'Site received what was sent', 'ok', 'Every received challan matched what was sent.');
    if (returns.length > 0) add('Receipt', 'Returned to vendor', 'warn', `${returns.length} return(s), ${formatINR(returnedValue)} debit note(s).`);
  }

  // Invoice
  if (!anyReceived && !directBill) add('Invoice', 'Invoice', 'na', 'Comes after the goods are received.');
  else if (invoices.length === 0) add('Invoice', 'Invoice uploaded', 'warn', directBill ? 'PO issued, no invoice yet.' : 'Goods received, no invoice yet.');
  else {
    const noFile = invoices.filter((i) => !i.files || i.files.length === 0);
    add('Invoice', 'Invoice file attached', noFile.length > 0 ? 'warn' : 'ok', noFile.length > 0 ? `${noFile.map((i) => i.invoice_number).join(', ')}: no file.` : `${invoices.length} invoice(s), each with its file.`);
    const against = directBill ? 'on the PO' : 'received';
    const diff = subtractMoney(invoiced, received);
    const pct = received > 0 ? (Math.abs(diff) / received) * 100 : 0;
    add(
      'Invoice',
      directBill ? 'Invoice matches the PO' : 'Invoice matches what was received',
      pct <= THREE_WAY_MATCH_TOLERANCE_PCT ? 'ok' : diff > 0 ? 'fail' : 'warn',
      pct <= THREE_WAY_MATCH_TOLERANCE_PCT
        ? `Invoiced ${formatINR(invoiced)} for ${formatINR(received)} ${against}.`
        : `Invoiced ${formatINR(invoiced)} for ${formatINR(received)} ${against}: ${formatINR(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} (${pct.toFixed(1)}%).`
    );
  }

  // Payment
  const billed = payments.filter((p) => p.bill_amount > 0);
  if (invoices.length === 0 && paid === 0) add('Payment', 'Payment', 'na', 'Comes after the invoice.');
  else {
    const waiting = billed.filter((p) => p.status === 'Pending');
    add('Payment', 'Approved by the Director', waiting.length > 0 ? 'warn' : 'ok', waiting.length > 0 ? `${waiting.length} bill(s) waiting for the Director's approval.` : 'Every bill is approved.');
    const overpaid = paid > invoiced + 0.5 && invoiced > 0;
    add('Payment', 'Paid', overpaid ? 'fail' : owed > 0.5 ? 'warn' : 'ok', overpaid ? `Paid ${formatINR(paid)} against ${formatINR(invoiced)} invoiced.` : owed > 0.5 ? `${formatINR(paid)} paid, ${formatINR(owed)} still owed.` : `${formatINR(paid)} paid, nothing owed.`);
  }

  return { po, lines, challans, grns, invoices, payments, returns, money, checks };
}

/** "3 ok, 2 to look at, 1 wrong": the screen's headline. */
export function checkTally(checks: readonly POCheck[]): Record<Exclude<CheckStatus, 'na'>, number> {
  return {
    ok: checks.filter((c) => c.status === 'ok').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
  };
}
