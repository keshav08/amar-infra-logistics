import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, SiteRequirement, VendorCreditNote } from '@/types';
import { creditNoteReasonLabel, isCreditNoteActive } from './credit-notes';
import { billCreditNotes, deliveredValueOfPO, isCommittedPO, outstandingAmountOf, paidAmountOf, resolveMaterialCategory, vendorOwesBackOnPO } from './finance';
import { poStage, requirementStage, type LifecycleRecords, type PoStage, type RequirementStage } from './lifecycle';
import { requirementDateOf } from './requirement-date';
import { poDateOf } from './step-dates';
import { isDirectBillPO } from './diesel-po';
import { formatDate, formatINR, toLocalDateKey } from './utils';
import { subtractMoney, sumMoney } from './amounts';
import { indexBy } from './index-by';
import { poChargesWithGst } from './po-charges';
import { billInPaymentsLedger } from './payment-ledger';
import { CLOSING_REASONS, differenceText } from './invoice-difference';
import { requirementSubject } from './purchase-person';
import { requirementServing } from './stock-issue';
import { servedStage } from './lifecycle';
import { changeText } from './po-revision';
import { referenceWord } from './payment-reference';


/** One purchase from start to finish: a requirement and everything raised against it, or a PO raised without one. */
export interface PurchaseRow {
  /** The requirement id, or the PO id for a PO raised without a requirement (in-house store purchases). */
  id: string;
  requirement?: SiteRequirement;
  pos: PurchaseOrder[];
  siteId: string;
  siteName: string;
  /** The material the purchase is for; the first one when a requirement covers several. */
  material: string;
  materials: string[];
  raisedAt: string;
  stage: RequirementStage;
  /** Still in progress or still owed: from an earlier period it is counted apart, because it still needs someone. */
  open: boolean;
  vendorNames: string[];
  ordered: number;
  /** Of what was ordered, the freight and other charges with their GST (Changes.pdf 2.6). */
  charges: number;
  received: number;
  invoiced: number;
  paid: number;
  outstanding: number;
  /** Invoices that differ from the PO amount, with the reason: "INV-7: ₹3,000 less than the PO amount (…): Discount". */
  invoiceDifferences: string[];
  /** What the vendors owe back: goods returned after the bills were paid (Changes.pdf 3.2). */
  owedBack: number;
  /**
   * Documents still missing (Karan, 3 Dec voice note): "PO-12: invoice", "PO-12: invoice file", "PO-12: challan",
   * "PO-12: payment proof".
   */
  missingDocs: string[];
  /**
   * Sent from Head Office stock for it (T.D note, cases 1 and 3): quantities only, nothing is owed or charged on these
   * (client 11 Dec, item 2.1).
   */
  stockChallans: Challan[];
}

export interface PurchaseTotals {
  count: number;
  ordered: number;
  received: number;
  invoiced: number;
  paid: number;
  outstanding: number;
}

export interface PurchaseData {
  requirements: readonly SiteRequirement[];
  pos: PurchaseOrder[];
  challans: Challan[];
  grns: GoodsReceiptNote[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  /** Goods sent back to vendors: what was received is shown net of them. */
  returns?: PurchaseReturn[];
  /** The vendors' credit notes against their bills (client 11 Dec, item 11). */
  creditNotes?: VendorCreditNote[];
}

export function requirementMaterials(req: SiteRequirement): string[] {
  const named = [
    ...(req.categories || []),
    ...(req.items || []).map((it) => it.category),
    ...(req.item_category ? req.item_category.split(',') : []),
  ]
    .map((c) => c?.trim())
    .filter((c): c is string => Boolean(c));
  const materials = Array.from(new Set(named.map((c) => resolveMaterialCategory({ category: c, item_name: '' }))));
  return materials.length > 0 ? materials : ['Miscellaneous'];
}

export function poMaterials(po: PurchaseOrder): string[] {
  const materials = Array.from(new Set(po.items.map((it) => resolveMaterialCategory(it))));
  return materials.length > 0 ? materials : ['Miscellaneous'];
}

/** Money figures for a set of POs: what was ordered, received, billed, paid and is still owed. */
function moneyFor(pos: PurchaseOrder[], data: PurchaseData) {
  const ids = new Set(pos.map((po) => po.id));
  const payments = data.payments.filter((p) => ids.has(p.po_id));
  return {
    ordered: sumMoney(pos.filter(isCommittedPO).map((po) => po.grand_total)),
    charges: sumMoney(pos.filter(isCommittedPO).map(poChargesWithGst)),
    received: sumMoney(pos.map((po) => deliveredValueOfPO(po, data.grns, data.returns, isDirectBillPO(po, data.challans)))),
    // Net of goods sent back and the vendors' credit notes that came off the bills, as received is: invoiced less paid
    // is what is still to pay
    invoiced: subtractMoney(
      sumMoney(data.invoices.filter((inv) => ids.has(inv.po_id)).map((inv) => inv.amount)),
      sumMoney(payments.filter((p) => p.bill_amount > 0).map(billCreditNotes))
    ),
    paid: sumMoney(payments.map(paidAmountOf)),
    // What is owed comes from the vendor's invoices (Changes.pdf 5.3): a delivery still waiting for its invoice owes
    // nothing yet, as on Payments and Creditors
    outstanding: sumMoney(payments.filter(billInPaymentsLedger).map(outstandingAmountOf)),
    owedBack: sumMoney([
      ...pos.map((po) => vendorOwesBackOnPO(po.id, data.returns ?? [], data.payments).amount),
      ...(data.creditNotes ?? []).filter((n) => ids.has(n.po_id) && isCreditNoteActive(n)).map((n) => n.owes_back),
    ]),
    invoiceDifferences: data.invoices
      .filter((inv) => ids.has(inv.po_id) && differenceText(inv))
      .map((inv) => `${inv.invoice_number}: ${differenceText(inv)}`),
    missingDocs: missingDocsOf(pos, data),
  };
}

/** The money and missing papers of one PO at a time, its records found once for the whole list. */
export function purchaseMoney(data: PurchaseData): (po: PurchaseOrder) => ReturnType<typeof moneyFor> {
  const byPO = <T extends { po_id: string }>(rows: T[] = []) => indexBy(rows, (r) => r.po_id);
  const [grns, invoices, payments, returns, notes] = [byPO(data.grns), byPO(data.invoices), byPO(data.payments), byPO(data.returns), byPO(data.creditNotes)];
  // A challan of the 17 Dec interim build, and its invoice, names several POs
  const several = { challans: data.challans.filter((c) => c.po_ids?.length || c.lines.some((l) => l.po_id)), invoices: data.invoices.filter((i) => i.po_ids?.length) };
  const challans = byPO(data.challans);
  const withSeveral = <T>(own: T[] = [], more: T[]) => (more.length ? [...new Set([...own, ...more])] : own);
  return (po) =>
    moneyFor([po], {
      requirements: [], pos: [po], grns: grns.get(po.id) ?? [], payments: payments.get(po.id) ?? [], returns: returns.get(po.id) ?? [], creditNotes: notes.get(po.id) ?? [],
      challans: withSeveral(challans.get(po.id), several.challans), invoices: withSeveral(invoices.get(po.id), several.invoices),
    });
}

/** The documents a purchase's POs still lack: each received PO's invoice and its file, its challan, and payment proofs. */
export function missingDocsOf(pos: PurchaseOrder[], data: Pick<PurchaseData, 'grns' | 'invoices' | 'challans' | 'payments'>): string[] {
  const missing: string[] = [];
  for (const po of pos) {
    if (po.status === 'Cancelled') continue;
    const received = data.grns.some((g) => g.po_id === po.id);
    const invoices = data.invoices.filter((inv) => inv.po_id === po.id || inv.po_ids?.includes(po.id));
    const directBill = isDirectBillPO(po, data.challans);
    if ((received || directBill) && invoices.length === 0) missing.push(`${po.po_number}: invoice`);
    if (invoices.some((inv) => !inv.files || inv.files.length === 0)) missing.push(`${po.po_number}: invoice file`);
    const hasChallan = data.challans.some((c) => c.po_id === po.id || c.po_ids?.includes(po.id) || c.lines.some((l) => l.po_id === po.id));
    if (received && po.challan_required === true && !hasChallan) missing.push(`${po.po_number}: challan`);
    if (data.payments.some((p) => p.po_id === po.id && paidAmountOf(p) > 0 && !p.chain_deleted && !p.payment_proof_url && !(p.payment_parts ?? []).some((part) => part.proof_url))) missing.push(`${po.po_number}: payment proof`);
  }
  return missing;
}

const FINISHED_PO_STAGES: ReadonlySet<PoStage> = new Set(['Settled', 'Cancelled']);

/**
 * Whether a purchase is still open. It is finished once nothing is owed and either its requirement was rejected, or
 * every PO raised for it is settled or cancelled. A requirement whose every PO was cancelled still needs a PO, so it
 * stays open; anything else still needs someone too.
 */
export function isPurchaseOpen(
  requirement: Pick<SiteRequirement, 'status'> | undefined,
  pos: Pick<PurchaseOrder, 'id' | 'status'>[],
  records: LifecycleRecords,
  outstanding: number
): boolean {
  if (outstanding > 0) return true;
  if (requirement?.status === 'Rejected' && pos.every((po) => po.status === 'Cancelled')) return false;
  if (pos.length === 0) return true;
  const stages = pos.map((po) => poStage(po, records));
  if (!stages.every((stage) => FINISHED_PO_STAGES.has(stage))) return true;
  return Boolean(requirement) && !stages.includes('Settled');
}

/**
 * The purchases of a period: raised in it, or with a PO dated in it, so "Today" is what was bought today even for an
 * older requirement. Those still open from outside it are apart: with them in the list, "Today" showed every open
 * purchase and today's were lost among them (Karan, 23 Dec).
 */
export function purchaseRowsForPeriod(rows: PurchaseRow[], isDateInRange: (date: string) => boolean): { inPeriod: PurchaseRow[]; openFromOutside: PurchaseRow[] } {
  const inPeriod = rows.filter((row) => isDateInRange(row.raisedAt) || row.pos.some((po) => po.status !== 'Cancelled' && isDateInRange(poDateOf(po))));
  const shown = new Set(inPeriod);
  return { inPeriod, openFromOutside: rows.filter((row) => row.open && !shown.has(row)) };
}

/** Every purchase, newest first: each requirement with its POs, then POs raised without a requirement. */
export function buildPurchaseRows(data: PurchaseData): PurchaseRow[] {
  const records: LifecycleRecords = data;
  const posByRequirement = new Map<string, PurchaseOrder[]>();
  data.pos.forEach((po) => {
    if (!po.requirement_id) return;
    posByRequirement.set(po.requirement_id, [...(posByRequirement.get(po.requirement_id) || []), po]);
  });

  const requirementRows: PurchaseRow[] = data.requirements.map((req) => {
    const pos = posByRequirement.get(req.id) || [];
    // The PO the requirement points to decides its stage; otherwise the latest one raised against it
    const mainPO = pos.find((po) => po.id === req.po_id) ?? [...pos].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const materials = requirementMaterials(req);
    const money = moneyFor(pos, data);
    // Served from Head Office stock, with no PO or before one: "from stock", nothing owed (T.D note)
    const serving = req.status === 'Approved' ? requirementServing(req, data) : null;
    const stockChallans = serving?.stockChallans ?? [];
    const fromStock = servedStage(serving);
    return {
      id: req.id,
      requirement: req,
      pos,
      siteId: req.site_id,
      siteName: req.site_name,
      material: materials[0],
      materials,
      raisedAt: requirementDateOf(req), // the day it is for, which may be earlier than when it was entered
      stage: fromStock ?? requirementStage(req, mainPO, records),
      vendorNames: Array.from(new Set(pos.map((po) => po.vendor_name))),
      ...money,
      open: pos.length === 0 && serving?.complete ? money.outstanding > 0 : isPurchaseOpen(req, pos, records, money.outstanding),
      stockChallans,
    };
  });

  const requirementIds = new Set(data.requirements.map((r) => r.id));
  const standaloneRows: PurchaseRow[] = data.pos
    .filter((po) => !po.requirement_id || !requirementIds.has(po.requirement_id))
    .map((po) => {
      const materials = poMaterials(po);
      const money = moneyFor([po], data);
      return {
        id: po.id,
        pos: [po],
        siteId: po.site_id,
        siteName: po.site_name,
        material: materials[0],
        materials,
        // An old entry made without a requirement belongs to the day of its PO, not the day it was typed in
        raisedAt: po.without_requirement ? poDateOf(po) : po.created_at,
        stage: poStage(po, records),
        vendorNames: [po.vendor_name],
        ...money,
        open: isPurchaseOpen(undefined, [po], records, money.outstanding),
        stockChallans: [],
      };
    });

  return [...requirementRows, ...standaloneRows].sort((a, b) => b.raisedAt.localeCompare(a.raisedAt));
}

export function totalsOf(rows: PurchaseRow[]): PurchaseTotals {
  return rows.reduce<PurchaseTotals>(
    (t, r) => ({
      count: t.count + 1,
      ordered: sumMoney([t.ordered, r.ordered]),
      received: sumMoney([t.received, r.received]),
      invoiced: sumMoney([t.invoiced, r.invoiced]),
      paid: sumMoney([t.paid, r.paid]),
      outstanding: sumMoney([t.outstanding, r.outstanding]),
    }),
    { count: 0, ordered: 0, received: 0, invoiced: 0, paid: 0, outstanding: 0 }
  );
}

export interface PurchaseGroup {
  key: string;
  label: string;
  rows: PurchaseRow[];
  totals: PurchaseTotals;
}

/** Purchases grouped by site or by material, largest order value first. */
export function groupPurchaseRows(rows: PurchaseRow[], by: 'site' | 'material'): PurchaseGroup[] {
  const groups = new Map<string, PurchaseGroup>();
  rows.forEach((row) => {
    const key = by === 'site' ? row.siteId : row.material;
    const label = by === 'site' ? row.siteName : row.material;
    const group = groups.get(key) ?? { key, label, rows: [], totals: totalsOf([]) };
    group.rows.push(row);
    groups.set(key, group);
  });
  return Array.from(groups.values())
    .map((g) => ({ ...g, totals: totalsOf(g.rows) }))
    .sort((a, b) => b.totals.ordered - a.totals.ordered || a.label.localeCompare(b.label));
}

export interface PurchaseFilter {
  siteId: string;
  material: string;
  stage: string;
  search: string;
}

export function filterPurchaseRows(rows: PurchaseRow[], filter: PurchaseFilter): PurchaseRow[] {
  const query = filter.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter.siteId !== 'all' && row.siteId !== filter.siteId) return false;
    if (filter.material !== 'all' && !row.materials.includes(filter.material)) return false;
    if (filter.stage !== 'all' && row.stage !== filter.stage) return false;
    if (!query) return true;
    const haystack = [
      row.id,
      row.siteName,
      ...row.materials,
      ...row.vendorNames,
      ...row.pos.map((po) => po.po_number),
      ...row.pos.flatMap((po) => po.items.map((it) => it.item_name)),
      row.requirement?.requested_by_name,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

/** The step of a purchase an event belongs to, in the order a purchase moves through them. */
export type TrailStep = 'requirement' | 'approval' | 'po' | 'challan' | 'grn' | 'return' | 'invoice' | 'payment';

/** One thing that happened to a purchase: what, when, who did it, and on which record. */
export interface TrailEvent {
  step: TrailStep;
  title: string;
  /** When it happened: an ISO time, or a YYYY-MM-DD date where only the day is known. */
  at: string;
  by?: string;
  detail: string;
  /** The record's own number (PO, challan, GRN, invoice or payment), to find it elsewhere in the app. */
  ref?: string;
  /** A step that went wrong (a requirement or challan refused). */
  failed?: boolean;
}

const rupees = (n: number) => formatINR(n);

/**
 * Everything that happened to one purchase, oldest first, each with who did it and when: the requirement and its
 * approval, then for every PO raised for it, the PO and its approval, challans, receipts at site, goods sent back,
 * the vendor's invoices and the payments. A PO raised without a requirement (an in-house store purchase) starts at
 * the PO.
 */
export function purchaseTimeline(row: Pick<PurchaseRow, 'requirement' | 'pos'>, data: PurchaseData): TrailEvent[] {
  const events: TrailEvent[] = [];
  const req = row.requirement;
  if (req) {
    const dated = requirementDateOf(req);
    const entered = req.created_at?.slice(0, 10);
    events.push({
      step: 'requirement',
      title: 'Requirement raised',
      at: dated,
      by: req.requested_by_name,
      detail: `${requirementSubject(req)} for ${req.site_name}, needed by ${formatDate(req.required_by_date)}${
        entered && entered !== dated ? `. Entered on ${formatDate(entered)}` : ''
      }`,
      ref: req.id,
    });
    if (req.reviewed_at && req.status !== 'Submitted' && req.status !== 'Draft') {
      const refused = req.status === 'Rejected';
      events.push({
        step: 'approval',
        title: refused ? 'Requirement rejected' : req.status === 'Query' ? 'Query raised on the requirement' : 'Requirement approved',
        at: req.reviewed_at,
        by: req.reviewed_by,
        detail: req.approval_comment || '',
        failed: refused,
      });
    }
  }

  // Sent from Head Office stock (T.D note, case 1): the challan, the site's receipt, a refusal back into stock
  for (const challan of req ? data.challans.filter((c) => c.stock_issue && c.requirement_id === req.id) : []) {
    events.push({
      step: 'challan',
      title: 'Sent from Head Office stock',
      at: challan.created_at,
      by: challan.created_by_name,
      detail: `${challan.lines.map((l) => `${l.qty_sent_site} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' ')).join(', ')} on vehicle ${
        challan.vehicle_number
      }, issued by the ${challan.issued_by_department ?? 'Transport Department'}. Quantity only; nothing to pay`,
      ref: challan.challan_number,
    });
    if (challan.status === 'Rejected' && challan.rejected_at) {
      events.push({
        step: 'challan',
        title: 'Refused at site, back in stock',
        at: challan.rejected_at,
        by: challan.received_by_name,
        detail: challan.rejection_reason || '',
        ref: challan.challan_number,
        failed: true,
      });
    }
    for (const grn of data.grns.filter((g) => g.challan_id === challan.id)) {
      events.push({
        step: 'grn',
        title: 'Received at site from stock',
        at: grn.created_at,
        by: grn.received_by_name,
        detail: `${grn.qty_received} ${grn.unit} ${grn.item_name}, against challan ${challan.challan_number}`,
        ref: grn.id,
      });
    }
  }
  if (req?.served_complete_at) {
    events.push({ step: 'approval', title: 'Marked complete', at: req.served_complete_at, by: req.served_complete_by, detail: req.served_complete_note ?? '' });
  }

  for (const po of row.pos) {
    events.push({
      step: 'po',
      title: po.status === 'Pending Approval' ? 'PO raised, waiting for approval' : 'PO raised',
      at: po.created_at,
      by: po.created_by_name,
      detail: `${po.vendor_name}, ${rupees(po.grand_total)}${po.vehicle_number ? `, vehicle ${po.vehicle_number}` : ''}${
        isDirectBillPO(po, data.challans) ? ', diesel: no challan or GRN' : po.challan_required === false ? ', no challan' : ''
      }`,
      ref: po.po_number,
    });
    if (po.approved_at && po.approved_by_name) {
      events.push({ step: 'po', title: 'PO approved', at: po.approved_at, by: po.approved_by_name, detail: po.po_number, ref: po.po_number });
    }
    if (po.rejected_at) {
      events.push({ step: 'po', title: 'PO rejected', at: po.rejected_at, by: po.rejected_by_name ?? '', detail: po.rejection_reason ?? '', ref: po.po_number });
    }
    // Each revision of the PO, with why and what changed (client 11 Dec, item 12b)
    for (const rev of po.revisions ?? []) {
      const changes = rev.changes_json.filter((change) => change.field !== 'Grand Total').map(changeText);
      events.push({
        step: 'po',
        title: `PO revised (Rev. ${rev.revision_number})`,
        at: rev.revised_at,
        by: rev.revised_by_name,
        detail: `${rev.reason}. ${rupees(rev.previous_total)} to ${rupees(rev.new_total)}${changes.length ? `. ${changes.join('; ')}` : ''}`,
        ref: po.po_number,
      });
    }
    for (const challan of data.challans.filter((c) => c.po_id === po.id)) {
      const qty = challan.lines.map((l) => `${l.qty_sent_site} ${l.item_name}`).join(', ');
      events.push({
        step: 'challan',
        title: 'Challan dispatched',
        at: challan.created_at,
        by: challan.created_by_name,
        detail: `${qty} on vehicle ${challan.vehicle_number}`,
        ref: challan.challan_number,
      });
      if (challan.status === 'Rejected' && challan.rejected_at) {
        events.push({
          step: 'challan',
          title: 'Challan refused at site',
          at: challan.rejected_at,
          by: challan.received_by_name,
          detail: challan.rejection_reason || '',
          ref: challan.challan_number,
          failed: true,
        });
      }
    }
    // A delivery without a challan the site refused (client 11 Dec, item 8): nothing was received
    for (const refused of po.delivery_rejections ?? []) {
      events.push({
        step: 'grn',
        title: 'Delivery refused at site',
        at: refused.rejected_at,
        by: refused.rejected_by_name,
        detail: `${refused.reason}${refused.vehicle_number ? ` (vehicle ${refused.vehicle_number})` : ''}. Nothing was received`,
        ref: po.po_number,
        failed: true,
      });
    }
    for (const grn of data.grns.filter((g) => g.po_id === po.id)) {
      const challan = grn.challan_id ? data.challans.find((c) => c.id === grn.challan_id) : undefined;
      const kept = grn.kept_from_challan_id ? data.challans.find((c) => c.id === grn.kept_from_challan_id) : undefined;
      if (kept) {
        events.push({
          step: 'grn',
          title: 'Balance kept in Head Office stock',
          at: grn.created_at,
          by: grn.received_by_name,
          detail: `${grn.qty_received} ${grn.unit} ${grn.item_name} from challan ${kept.challan_number}: came from the vendor, not sent on to the site`,
          ref: grn.id,
        });
        continue;
      }
      events.push({
        step: 'grn',
        title: (grn.short_qty ?? 0) > 0 ? 'Received at site, short' : 'Received at site',
        at: grn.created_at,
        by: grn.received_by_name,
        // A short receipt tells the purchase person and the Director (item 10c); the vendor's credit note may follow
        detail: `${grn.qty_received} ${grn.unit} ${grn.item_name}, ${challan ? `against challan ${challan.challan_number}` : 'without a challan'}${
          (grn.short_qty ?? 0) > 0 ? `. ${grn.short_qty} ${grn.unit} short: the purchase person and the Director were told` : ''
        }`,
        ref: grn.id,
      });
    }
    for (const ret of (data.returns ?? []).filter((r) => r.po_id === po.id)) {
      events.push({
        step: 'return',
        title: 'Goods sent back to the vendor',
        at: ret.created_at,
        by: ret.created_by_name,
        detail: `Debit note ${ret.debit_note_number ?? ''} for ${rupees(ret.debit_note_amount)}${ret.reason ? `: ${ret.reason}` : ''}${
          (ret.credit_unapplied ?? 0) > 0
            ? `. ${(ret.credit_applied ?? 0) > 0 ? `${rupees(ret.credit_applied ?? 0)} came off the bills; ` : ''}the vendor owes back ${rupees(ret.credit_unapplied ?? 0)}`
            : (ret.credit_applied ?? 0) > 0
              ? `. Taken off the bills`
              : ''
        }`.replace('  ', ' '),
        ref: ret.return_number,
      });
    }
    for (const inv of data.invoices.filter((i) => i.po_id === po.id)) {
      events.push({
        step: 'invoice',
        title: 'Vendor invoice uploaded',
        at: inv.created_at,
        by: inv.uploaded_by_name,
        detail: `Invoice ${inv.invoice_number} dated ${formatDate(inv.date)}, ${rupees(inv.amount)}${
          differenceText(inv) ? `. ${differenceText(inv)}` : ''
        }`,
        ref: inv.invoice_number,
      });
    }
    // The vendor's credit notes: what each took off the payable, and the short receipt or return it covers (item 11)
    for (const note of (data.creditNotes ?? []).filter((n) => n.po_id === po.id)) {
      const covers = note.short_grn_id ? ` for short receipt ${note.short_grn_id}` : note.return_id ? ' for the goods sent back' : '';
      events.push({
        step: 'invoice',
        title: "Vendor's credit note",
        at: note.created_at,
        by: note.created_by_name,
        detail: `Credit note ${note.credit_note_number} dated ${formatDate(note.credit_note_date)}, ${rupees(note.amount)}, ${creditNoteReasonLabel(note.reason)}${covers}${
          note.bill_number ? ` on bill ${note.bill_number}` : ''
        }. Payable reduced by ${rupees(note.applied)}${note.owes_back > 0 ? `; the vendor owes back ${rupees(note.owes_back)}` : ''}`,
        ref: note.credit_note_number,
      });
      if (!isCreditNoteActive(note) && note.removed_at) {
        events.push({
          step: 'invoice',
          title: 'Credit note deleted',
          at: note.removed_at,
          by: note.removed_by_name,
          detail: `${note.credit_note_number}: ${note.removed_reason ?? ''}. The bill is owed as before it`,
          ref: note.credit_note_number,
          failed: true,
        });
      }
    }
    for (const closure of po.invoicing_closures ?? []) {
      const reason = [CLOSING_REASONS.find((r) => r.value === closure.reason)?.label, closure.note].filter(Boolean).join(', ');
      events.push({
        step: 'invoice',
        title: 'Closed for invoicing',
        at: closure.closed_at,
        by: closure.closed_by_name,
        detail: `${rupees(closure.amount)} the part bills left will not be billed${reason ? `: ${reason}` : ''}`,
        ref: po.po_number,
      });
    }
    for (const pay of data.payments.filter((p) => p.po_id === po.id)) {
      if (pay.approved_at) {
        events.push({ step: 'payment', title: 'Payment approved', at: pay.approved_at, by: pay.approved_by, detail: pay.id, ref: pay.id });
      }
      const paid = paidAmountOf(pay);
      if (paid > 0) {
        events.push({
          step: 'payment',
          title: pay.status === 'Paid' ? 'Paid in full' : 'Part paid',
          // The payment date is a (local) day; the task's last change on that day gives its time, to order it after the
          // approval. The change is stored in UTC, so it is compared as a local day.
          at: pay.updated_at && toLocalDateKey(pay.updated_at) === pay.payment_date ? pay.updated_at : pay.payment_date || pay.updated_at,
          by: pay.paid_by,
          detail: `${rupees(paid)} paid${pay.utr_number ? `, ${referenceWord(pay.payment_mode)} ${pay.utr_number}` : ''}${
            pay.status === 'Paid' ? '' : `; ${rupees(outstandingAmountOf(pay))} still to pay`
          }`,
          ref: pay.id,
        });
      }
    }
  }
  // Oldest first; a date-only event sorts before the times on its day
  return events.sort(trailOrder);
}

/**
 * The trail's order, oldest first. The requirement carries only its day; every other step an exact time (UTC). A day
 * counts from its local midnight, so a requirement raised after midnight is not put after its own approval.
 */
export function trailOrder(a: Pick<TrailEvent, 'at'>, b: Pick<TrailEvent, 'at'>): number {
  const instant = (at: string) => (at.length <= 10 ? new Date(`${at}T00:00:00`).toISOString() : at);
  return instant(a.at).localeCompare(instant(b.at));
}
