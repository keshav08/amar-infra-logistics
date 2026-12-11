import type {
  AdvancePaymentRecord,
  Challan,
  GoodsReceiptNote,
  Invoice,
  PaymentRecord,
  PurchaseOrder,
  PurchaseReturn,
  SiteMaster,
  SiteRequirement,
  StockLedgerEntry,
  UserProfile,
  VendorMaster,
} from '@/types';
import { CHAIN_DELETED_PO_ID, outstandingAmountOf, paidAmountOf } from './finance';
import { buildReceiptPayment } from './receipt-payment';
import { formatQty, subtractMoney, sumMoney } from './amounts';
import { requirementSubject } from './purchase-person';
import { stockChangeWithout, stockDeleteProblem, type StockChange } from './head-office-stock';
import { stockChallanValue } from './stock-issue';

/**
 * Deleting a wrong entry (Changes.pdf 3.1): the entry goes with everything after it in the chain, and what it did is
 * undone. Nothing is erased: each entry is marked deleted, with who, when and the remark, and leaves every list.
 *
 * What goes with each kind:
 *  requirement: its POs (with everything after them), its challans out of Head Office stock (with their receipts at
 *               site) and its advances
 *  PO:          its challans, GRNs, invoices, payment rows, advances and returns
 *  challan:     its GRNs (with their payment rows) and its returns
 *  GRN:         its payment row and its returns
 *  invoice:     its bill: the payment rows it billed (and a part bill's rest row) go, and their deliveries come back
 *               as new rows "waiting for an invoice"
 *  payment:     that payment only (amount, date, UTR): the row stays, and the bill is owed again
 * A payment row billed by an invoice takes the invoice with it, so the invoice's other deliveries also go back to
 * waiting for an invoice.
 * A delete that would leave Head Office having sent out stock it never held (a receipt into stock whose goods were
 * issued since) is refused: what was sent from it goes first (QA 1112, T17).
 * Money actually paid never leaves the books (QA 1112, J5; the user's choice of 11 Dec): a payment row with money paid
 * on it stays in Payments, paid, out of its chain, as what the vendor owes back; a paid advance stays, with no PO.
 */
export type DeletableKind = 'requirement' | 'po' | 'challan' | 'grn' | 'invoice' | 'payment';

export const DELETABLE_KIND_LABEL: Record<DeletableKind, string> = {
  requirement: 'Requirement',
  po: 'PO',
  challan: 'Challan',
  grn: 'GRN',
  invoice: 'Invoice',
  payment: 'Payment',
};

export interface DeleteData {
  requirements: SiteRequirement[];
  pos: PurchaseOrder[];
  challans: Challan[];
  grns: GoodsReceiptNote[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  advances: AdvancePaymentRecord[];
  returns: PurchaseReturn[];
  vendors: VendorMaster[];
  /** For what the delete does to Head Office stock; without them no stock change is worked out. */
  sites?: Pick<SiteMaster, 'id' | 'code' | 'name'>[];
  stock?: StockLedgerEntry[];
  aliases?: Record<string, string>;
}

/** One entry the delete removes, as the dialog lists it. */
export interface PlannedEntry {
  kind: DeletableKind | 'advance' | 'return';
  id: string;
  label: string;
  detail?: string;
  amount?: number;
}

export interface DeletePlan {
  root: PlannedEntry & { kind: DeletableKind };
  /** Everything else that goes, in chain order. */
  entries: PlannedEntry[];
  ids: {
    requirements: Set<string>;
    pos: Set<string>;
    challans: Set<string>;
    grns: Set<string>;
    invoices: Set<string>;
    payments: Set<string>;
    advances: Set<string>;
    returns: Set<string>;
  };
  /** Deliveries that stay, whose invoice goes: they come back as new rows waiting for an invoice. */
  rebuilt: PaymentRecord[];
  /** Requirement advances that stay with their requirement, unlinked from a PO that goes. */
  unlinkAdvanceIds: string[];
  /** Requirements that stay but lose a PO, and those left with none ("Awaiting PO" again). */
  requirementsLosingPO: string[];
  backToAwaitingPO: string[];
  /** Money actually paid in the chain: payment rows and advances that go, or the payment itself. */
  paid: number;
  /**
   * Payment rows with money paid that stay in Payments, paid, out of the chain: the vendor owes that money back
   * (see keptCreditRow). Not in ids.payments.
   */
  keptAsCredit: { id: string; vendorName: string; amount: number }[];
  /** Paid advances that stay in Payments, paid, no longer tied to a PO that goes. Not in ids.advances. */
  keptAdvances: { id: string; amount: number }[];
  /** What Creditors falls by: what is owed on the rows that go, less what the rebuilt rows owe. */
  creditorsFall: number;
  /** Whoever made the entry (empty for a payment, which only the Director deletes). */
  creatorId: string;
  /** How Head Office stock changes, item by item. */
  stockChanges: StockChange[];
  /** Why the delete cannot go ahead for stock's sake (refused for everyone, the Director too), or null. */
  stockProblem: string | null;
}

const short = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Who made an entry: the one person besides the Director who may delete it. */
export function entryCreatorId(kind: DeletableKind, record: Record<string, unknown>): string {
  const field = { requirement: 'requested_by_id', po: 'created_by_id', challan: 'created_by_id', grn: 'received_by_id', invoice: 'uploaded_by_id', payment: '' }[kind];
  const value = field ? record[field] : undefined;
  return typeof value === 'string' ? value : '';
}

/** The stored collection of each kind, as the server names them. */
export const DELETABLE_COLLECTION: Record<DeletableKind, string> = {
  requirement: 'siteprocure_requirements',
  po: 'siteprocure_pos',
  challan: 'siteprocure_challans',
  grn: 'siteprocure_grns',
  invoice: 'siteprocure_invoices',
  payment: 'siteprocure_payments',
};

/** A payment row billed by this invoice, or the rest a part bill of it left. */
const billedBy = (invoice: Pick<Invoice, 'po_id' | 'invoice_number'>, p: PaymentRecord) =>
  p.po_id === invoice.po_id &&
  ((p.bill_amount > 0 && (p.bill_number === invoice.invoice_number || p.invoice_number === invoice.invoice_number)) ||
    p.rest_of_bill === invoice.invoice_number);

const poOfRequirement = (req: SiteRequirement, po: PurchaseOrder) =>
  po.requirement_id === req.id || req.po_id === po.id || (req.po_ids ?? []).includes(po.id);

/**
 * What deleting one entry takes with it, and what it gives back. `newPaymentId` numbers the rows rebuilt for
 * deliveries whose invoice goes. Throws when the entry is not found.
 */
export function planEntryDeletion(
  kind: DeletableKind,
  id: string,
  data: DeleteData,
  opts: { newPaymentId: (index: number) => string; now: string }
): DeletePlan {
  const ids: DeletePlan['ids'] = {
    requirements: new Set(),
    pos: new Set(),
    challans: new Set(),
    grns: new Set(),
    invoices: new Set(),
    payments: new Set(),
    advances: new Set(),
    returns: new Set(),
  };
  const find = <T extends { id: string }>(list: T[]) => list.find((r) => r.id === id);
  const rootRecord =
    kind === 'requirement' ? find(data.requirements)
    : kind === 'po' ? find(data.pos)
    : kind === 'challan' ? find(data.challans)
    : kind === 'grn' ? find(data.grns)
    : kind === 'invoice' ? find(data.invoices)
    : find(data.payments);
  if (!rootRecord) throw new Error(`${DELETABLE_KIND_LABEL[kind]} ${id} was not found. It may already be deleted.`);

  // A payment is undone in place: only what was paid goes
  if (kind === 'payment') {
    const p = rootRecord as PaymentRecord;
    const paid = sumMoney([p.amount_paid, p.tds_amount, p.retention_amount]);
    if (!(paid > 0)) throw new Error(`Nothing has been paid on ${p.id}: there is no payment to delete.`);
    return {
      root: { kind, id: p.id, label: `Payment on ${p.id}`, detail: `${p.vendor_name}, ${p.po_number}${p.utr_number ? `, UTR ${p.utr_number}` : ''}`, amount: paid },
      entries: [],
      ids,
      rebuilt: [],
      unlinkAdvanceIds: [],
      requirementsLosingPO: [],
      backToAwaitingPO: [],
      paid,
      keptAsCredit: [],
      keptAdvances: [],
      creditorsFall: -paid,
      creatorId: '',
      stockChanges: [],
      stockProblem: null,
    };
  }

  const sets: Record<DeletableKind, Set<string>> = {
    requirement: ids.requirements,
    po: ids.pos,
    challan: ids.challans,
    grn: ids.grns,
    invoice: ids.invoices,
    payment: ids.payments,
  };
  sets[kind].add(id);

  // Follow the chain until nothing more is added
  for (let changed = true; changed; ) {
    const before = Object.values(ids).reduce((n, s) => n + s.size, 0);
    for (const req of data.requirements.filter((r) => ids.requirements.has(r.id))) {
      data.pos.filter((po) => poOfRequirement(req, po)).forEach((po) => ids.pos.add(po.id));
      // What T.D sent it from Head Office stock goes too: it went out for this requirement (QA 1112, T17)
      data.challans.filter((c) => c.stock_issue && c.requirement_id === req.id).forEach((c) => ids.challans.add(c.id));
      data.advances.filter((a) => a.requirement_id === req.id).forEach((a) => ids.advances.add(a.id));
    }
    for (const poId of ids.pos) {
      data.challans.filter((c) => c.po_id === poId).forEach((c) => ids.challans.add(c.id));
      data.grns.filter((g) => g.po_id === poId).forEach((g) => ids.grns.add(g.id));
      data.invoices.filter((i) => i.po_id === poId).forEach((i) => ids.invoices.add(i.id));
      data.payments.filter((p) => p.po_id === poId).forEach((p) => ids.payments.add(p.id));
      data.returns.filter((r) => r.po_id === poId).forEach((r) => ids.returns.add(r.id));
      // An advance asked for with the PO goes with it; a requirement's advance stays with its requirement
      data.advances.filter((a) => a.po_id === poId && !a.requirement_id).forEach((a) => ids.advances.add(a.id));
    }
    for (const challanId of ids.challans) {
      // With its site receipts, the balance it kept in Head Office stock (T.D note, case 2)
      data.grns.filter((g) => g.challan_id === challanId || g.kept_from_challan_id === challanId).forEach((g) => ids.grns.add(g.id));
      data.returns.filter((r) => r.challan_id === challanId).forEach((r) => ids.returns.add(r.id));
    }
    for (const grnId of ids.grns) {
      data.payments.filter((p) => (p.grn_ids ?? []).includes(grnId)).forEach((p) => ids.payments.add(p.id));
      data.returns.filter((r) => r.grn_id === grnId).forEach((r) => ids.returns.add(r.id));
    }
    for (const invoice of data.invoices.filter((i) => ids.invoices.has(i.id))) {
      data.payments.filter((p) => billedBy(invoice, p)).forEach((p) => ids.payments.add(p.id));
    }
    // A billed row that goes takes its invoice: the invoice's other deliveries then wait for a new one
    for (const p of data.payments.filter((r) => ids.payments.has(r.id) && r.bill_amount > 0)) {
      data.invoices.filter((i) => billedBy(i, p) && p.rest_of_bill !== i.invoice_number).forEach((i) => ids.invoices.add(i.id));
    }
    const after = Object.values(ids).reduce((n, s) => n + s.size, 0);
    changed = after !== before;
  }

  // Deliveries that stay but whose row goes come back as rows waiting for an invoice, each priced on its own
  const keptGrnIds = new Set(
    data.payments.filter((p) => ids.payments.has(p.id)).flatMap((p) => p.grn_ids ?? []).filter((g) => !ids.grns.has(g))
  );
  const rebuilt: PaymentRecord[] = [];
  const keptGrns = data.grns
    .filter((g) => keptGrnIds.has(g.id))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const grn of keptGrns) {
    const po = data.pos.find((p) => p.id === grn.po_id);
    if (!po || ids.pos.has(po.id)) continue;
    const paymentsOfPO = [...data.payments.filter((p) => p.po_id === po.id && !ids.payments.has(p.id)), ...rebuilt.filter((p) => p.po_id === po.id)];
    rebuilt.push(
      buildReceiptPayment({
        id: opts.newPaymentId(rebuilt.length),
        po,
        grn,
        grnsOfPO: data.grns.filter((g) => g.po_id === po.id && !ids.grns.has(g.id)),
        paymentsOfPO,
        invoicesOfPO: data.invoices
          .filter((i) => i.po_id === po.id && !ids.invoices.has(i.id))
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
        returnsOfPO: data.returns.filter((r) => r.po_id === po.id && !ids.returns.has(r.id)),
        vendor: data.vendors.find((v) => v.id === po.vendor_id),
        now: opts.now,
      })
    );
  }

  // Everything that leaves the chain, before paid money is kept back out of it
  const leavingPayments = data.payments.filter((p) => ids.payments.has(p.id));
  const leavingAdvances = data.advances.filter((a) => ids.advances.has(a.id));
  const paid = sumMoney([
    ...leavingPayments.map((p) => sumMoney([p.amount_paid, p.tds_amount, p.retention_amount])),
    ...leavingAdvances.filter((a) => a.status === 'Paid').map((a) => a.amount),
  ]);
  const creditorsFall = subtractMoney(sumMoney(leavingPayments.map(outstandingAmountOf)), sumMoney(rebuilt.map(outstandingAmountOf)));
  // Money actually paid stays: the row is kept as what the vendor owes back, the advance with no PO
  const keptAsCredit = leavingPayments
    .filter((p) => paidAmountOf(p) > 0)
    .map((p) => ({ id: p.id, vendorName: p.vendor_name, amount: paidAmountOf(p) }));
  keptAsCredit.forEach((k) => ids.payments.delete(k.id));
  const keptAdvances = leavingAdvances.filter((a) => a.status === 'Paid').map((a) => ({ id: a.id, amount: a.amount }));
  keptAdvances.forEach((a) => ids.advances.delete(a.id));

  const unlinkAdvanceIds = data.advances
    .filter((a) => a.po_id && ids.pos.has(a.po_id) && !ids.advances.has(a.id))
    .map((a) => a.id);
  const requirementsLosingPO = data.requirements
    .filter((r) => !ids.requirements.has(r.id) && data.pos.some((po) => ids.pos.has(po.id) && poOfRequirement(r, po)))
    .map((r) => r.id);
  const backToAwaitingPO = requirementsLosingPO.filter((reqId) => {
    const req = data.requirements.find((r) => r.id === reqId)!;
    return !data.pos.some((po) => !ids.pos.has(po.id) && poOfRequirement(req, po));
  });

  const goingPayments = data.payments.filter((p) => ids.payments.has(p.id));

  // The list the dialog shows, in chain order, the entry itself first
  const entries: PlannedEntry[] = [];
  const add = (e: PlannedEntry) => {
    if (!(e.kind === kind && e.id === id)) entries.push(e);
  };
  data.requirements.filter((r) => ids.requirements.has(r.id)).forEach((r) =>
    add({ kind: 'requirement', id: r.id, label: `Requirement ${r.id}`, detail: `${requirementSubject(r)}, ${r.site_name}` })
  );
  data.pos.filter((p) => ids.pos.has(p.id)).forEach((p) =>
    add({ kind: 'po', id: p.id, label: p.po_number || p.id, detail: `${p.vendor_name}, ${p.site_name}`, amount: p.grand_total })
  );
  data.advances.filter((a) => ids.advances.has(a.id)).forEach((a) =>
    add({ kind: 'advance', id: a.id, label: `Advance ${a.id}`, detail: a.status === 'Paid' ? 'paid' : a.status.toLowerCase(), amount: a.amount })
  );
  data.challans.filter((c) => ids.challans.has(c.id)).forEach((c) => {
    const charged = stockChallanValue(c);
    add({
      kind: 'challan',
      id: c.id,
      label: `Challan ${c.challan_number}`,
      detail: `${c.lines.map((l) => `${l.item_name} ${l.qty_sent_site}`).join(', ')}${c.stock_issue ? `, from Head Office stock${charged > 0 ? `, charged to ${c.site_to_name}` : ''}` : ''}`,
      ...(charged > 0 ? { amount: charged } : {}),
    });
  });
  data.grns.filter((g) => ids.grns.has(g.id)).forEach((g) =>
    add({ kind: 'grn', id: g.id, label: g.id, detail: `${g.item_name} ${g.qty_received} ${g.unit}` })
  );
  data.invoices.filter((i) => ids.invoices.has(i.id)).forEach((i) =>
    add({ kind: 'invoice', id: i.id, label: `Invoice ${i.invoice_number}`, detail: i.vendor_name, amount: i.amount })
  );
  goingPayments.forEach((p) => {
    const paidOn = sumMoney([p.amount_paid, p.tds_amount, p.retention_amount]);
    add({
      kind: 'payment',
      id: p.id,
      label: `Payment row ${p.id}`,
      detail: paidOn > 0 ? `${short(paidOn)} paid` : 'nothing paid',
      amount: p.bill_amount > 0 ? p.bill_amount : p.amount_to_pay,
    });
  });
  data.returns.filter((r) => ids.returns.has(r.id)).forEach((r) =>
    add({ kind: 'return', id: r.id, label: `Return ${r.return_number || r.id}`, detail: r.debit_note_number ? `debit note ${r.debit_note_number}` : undefined, amount: r.debit_note_amount })
  );

  const root = rootRecord as unknown as Record<string, unknown>;
  const rootEntry: DeletePlan['root'] = (() => {
    switch (kind) {
      case 'requirement': {
        const r = rootRecord as SiteRequirement;
        return { kind, id, label: `Requirement ${r.id}`, detail: `${requirementSubject(r)}, ${r.site_name}` };
      }
      case 'po': {
        const p = rootRecord as PurchaseOrder;
        return { kind, id, label: p.po_number || p.id, detail: `${p.vendor_name}, ${p.site_name}`, amount: p.grand_total };
      }
      case 'challan': {
        const c = rootRecord as Challan;
        const charged = stockChallanValue(c);
        return {
          kind,
          id,
          label: `Challan ${c.challan_number}`,
          detail: `${c.stock_issue ? 'From Head Office stock' : c.po_number}, to ${c.site_to_name}${charged > 0 ? `, charged to the site` : ''}`,
          ...(charged > 0 ? { amount: charged } : {}),
        };
      }
      case 'grn': {
        const g = rootRecord as GoodsReceiptNote;
        return { kind, id, label: g.id, detail: `${g.item_name} ${g.qty_received} ${g.unit}, ${g.po_number}` };
      }
      default: {
        const i = rootRecord as Invoice;
        return { kind, id, label: `Invoice ${i.invoice_number}`, detail: `${i.vendor_name}, ${i.po_number}`, amount: i.amount };
      }
    }
  })();

  const stockChanges =
    data.sites && data.stock
      ? stockChangeWithout({ sites: data.sites, grns: data.grns, pos: data.pos, challans: data.challans, stock: data.stock, aliases: data.aliases }, { grns: ids.grns, challans: ids.challans })
      : [];

  return {
    root: rootEntry,
    entries,
    ids,
    rebuilt,
    unlinkAdvanceIds,
    requirementsLosingPO,
    backToAwaitingPO,
    paid,
    keptAsCredit,
    keptAdvances,
    creditorsFall,
    creatorId: entryCreatorId(kind, root),
    stockChanges,
    stockProblem: stockDeleteProblem(stockChanges, formatQty),
  };
}

/**
 * Why this person may not delete this entry now, or null when they may. The Director may delete anything while the
 * switch is on; whoever made the entry may too, unless money has been paid in the chain, which only the Director
 * confirms (3.1 default). A site engineer cannot delete what is already invoiced: the purchase team or the Director
 * does that.
 */
export function deleteRefusal(
  plan: Pick<DeletePlan, 'root' | 'paid' | 'creatorId' | 'ids' | 'rebuilt'> & Partial<Pick<DeletePlan, 'stockProblem'>>,
  user: Pick<UserProfile, 'id' | 'role'>,
  switchOn: boolean
): string | null {
  if (!switchOn) return 'Deleting is off. The Director turns it on in Settings.';
  // Stock sent out must have been held: not even the Director deletes the receipt it came from
  if (plan.stockProblem) return plan.stockProblem;
  if (user.role === 'director') return null;
  if (plan.root.kind === 'payment') return 'Only the Director can delete a payment.';
  if (!plan.creatorId || plan.creatorId !== user.id) return 'Only whoever made this entry, or the Director, can delete it.';
  if (plan.paid > 0) return `Money has been paid in this chain (${short(plan.paid)}). Only the Director can delete it.`;
  if (user.role === 'site_engineer' && (plan.ids.invoices.size > 0 || plan.rebuilt.length > 0)) {
    return 'This delivery is already invoiced. Ask the purchase team or the Director to delete it.';
  }
  return null;
}

/**
 * A payment row with money paid, kept when the Director deletes its chain (QA 1112, J5): paid and closed, its bill
 * gone with the chain, no longer tied to the PO or its deliveries (po_id becomes CHAIN_DELETED_PO_ID), so it is never
 * set against the PO's bills. What was paid stays in Paid, and the vendor owes it back. The old PO and bill are kept
 * in chain_deleted.
 */
export function keptCreditRow(
  payment: PaymentRecord,
  deleted: { rootLabel: string; remark: string; at: string; byName: string }
): PaymentRecord {
  const owed = paidAmountOf(payment);
  return {
    ...payment,
    po_id: CHAIN_DELETED_PO_ID,
    grn_ids: [],
    status: 'Paid',
    bill_amount: 0,
    amount_to_pay: owed,
    amount_paid: owed,
    paid_amount: owed,
    balance_outstanding: 0,
    retention_amount: 0,
    is_partial: false,
    chain_deleted: {
      po_id: payment.po_id,
      bill_amount: payment.bill_amount,
      ...(payment.bill_number || payment.invoice_number ? { bill_number: payment.bill_number || payment.invoice_number } : {}),
      owed_back: owed,
      root_label: deleted.rootLabel,
      remark: deleted.remark,
      at: deleted.at,
      by_name: deleted.byName,
    },
    updated_at: deleted.at,
  };
}
