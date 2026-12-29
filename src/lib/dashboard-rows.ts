import type {
  AdvancePaymentRecord,
  AppSettings,
  Challan,
  GoodsReceiptNote,
  Invoice,
  PaymentRecord,
  PurchaseOrder,
  PurchaseReturn,
  SiteMaster,
  SiteRequirement,
  StockLedgerEntry,
  VendorCreditNote,
  VendorMaster,
} from '@/types';
import { formatQty, lineAmount, lineTax, rateWithGst, roundMoney, subtractMoney, sumMoney, sumQty } from './amounts';
import { creditNoteReasonLabel, isCreditNoteActive } from './credit-notes';
import { creditorsForOwner } from './creditors-view';
import { isDieselLine } from './diesel-po';
import type { purchaseRates } from './fleet';
import { computeGrnValue, isCommittedPO, labelSite, paidAmountOf, poBalancePayable, poLineOf, receivedBeforeOnLine } from './finance';
import { STORE_SHORT, type HeadOfficeItem } from './head-office-stock';
import { indexBy } from './index-by';
import { rateItemKey } from './monthly-report';
import { advanceLedgerDate } from './payment-ledger';
import { dueDateOf } from './payment-due';
import { paymentPartsOf } from './payment-parts';
import { requirementSubject } from './purchase-person';
import { requirementDateOf } from './requirement-date';
import { requirementQuantityText } from './requirement-quantity';
import { approvalDateOf, poDateOf, receivedDateOf } from './step-dates';
import { isLow, minLevelOf } from './stock-view';
import { formatDate, formatRate, toLocalDateKey } from './utils';

/**
 * The records behind the Director's End of day and End of month screens. Every figure there is the count or the sum of
 * one of these lists, so a figure and the list it opens cannot disagree. Each step counts on the day it is dated, as on
 * the rest of the app: the requirement's date, the approval, the PO's date, the day goods came, the day money went.
 * Bills, returns and credit notes carry the vendor's dates, so they count on the day they were entered here.
 */
export interface DashboardData {
  requirements: readonly SiteRequirement[];
  pos: PurchaseOrder[];
  grns: GoodsReceiptNote[];
  challans: Challan[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  advances: AdvancePaymentRecord[];
  returns: PurchaseReturn[];
  creditNotes: VendorCreditNote[];
  vendors: VendorMaster[];
  sites: SiteMaster[];
  /** Head Office stock, as far as the account sees it. */
  stock: HeadOfficeItem[];
  stockLevels: Record<string, number>;
  /** What stock is issued at, before GST: the item's last purchase, else its opening stock's rate. */
  stockRate?: ReturnType<typeof purchaseRates>;
  stockCounts: StockLedgerEntry[];
  settings: Pick<AppSettings, 'grn_verifier_ids' | 'grn_verify_from'>;
  /** Whether an approved requirement still waits for a PO (the store's rule). */
  awaitsOrder: (req: SiteRequirement) => boolean;
}

/** Days, both included (YYYY-MM-DD). */
export interface DayRange {
  from: string;
  to: string;
}
export const oneDay = (day: string): DayRange => ({ from: day, to: day });
const within = (day: string, { from, to }: DayRange) => Boolean(day) && day >= from && day <= to;

export type Tone = 'plain' | 'good' | 'wait' | 'bad';

/** One item of a purchase order, in columns of its own beside the order (Karan, 28 Dec: "thoda tabular, jaise Excel"). */
export interface OrderLine {
  item: string;
  /** None on the line for the PO's freight and charges. */
  qty?: number;
  unit: string;
  /** With GST; none when the PO gives no rate. */
  rate?: number;
  /** With GST, so a PO's lines add up to its amount. */
  amount?: number;
}

export interface FigureRow {
  id: string;
  /** The day it counts on (YYYY-MM-DD). */
  day: string;
  /** When it was entered, if that was on the same day: a step dated earlier than it was entered has no time. */
  at?: string;
  entry: string;
  siteId: string;
  site: string;
  party: string;
  /** The party's creditor owner; the lists that filter by it fill it in. */
  owner?: string;
  person?: string;
  amount?: number;
  qty?: number;
  unit?: string;
  rate?: number;
  /** The rate of each item, with GST, in words: "₹360 per Bag", or on a PO "150 Bags at ₹360"; with the item's name where there are several. */
  rates?: string;
  /** On a PO: its items, one line each. */
  lines?: OrderLine[];
  /** On a PO: the money given so far, advance and bills, and what is still to be paid on it. */
  paid?: number;
  balance?: number;
  status: string;
  tone: Tone;
  /** Material, store, kind of return: what the list's third filter looks at. */
  group?: string;
  /** The record's own number and the POs and party it belongs to, for the Downloads screen's columns. */
  number?: string;
  poIds?: string[];
  vendorId?: string;
}

const momentOn = (iso: string | undefined, day: string) => (iso && iso.length > 10 && toLocalDateKey(iso) === day ? iso : undefined);
const joined = (names: readonly string[], most = 2) => {
  const all = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  return all.length > most ? `${all.slice(0, most).join(', ')} and ${all.length - most} more` : all.join(', ');
};
/** By the moment each happened, oldest first; a step with no time comes after those of its day that have one. */
export const inTimeOrder = (a: FigureRow, b: FigureRow) => a.day.localeCompare(b.day) || (a.at ?? '~').localeCompare(b.at ?? '~') || a.id.localeCompare(b.id);

/**
 * The rates of PO lines in words (Karan, 26 Dec evening: "End of the day vaale mein rate zarur show ho, report mein").
 * With GST, as the amount beside them is (Karan, 29 Dec). One item: "₹360 per Bag"; several: each with its name.
 */
export function ratesText(lines: readonly { item_name: string; unit: string; rate: number; gst_percent?: number; rate_incl_gst?: number }[]): string {
  const priced = lines.filter((l) => l.rate > 0);
  const oneItem = new Set(lines.map((l) => l.item_name.trim().toLowerCase())).size === 1;
  return [...new Set(priced.map((l) => `${oneItem ? '' : `${l.item_name.trim()} `}${formatRate(rateWithGst(l))} per ${l.unit}`))].join('; ');
}

type PricedItem = { item_name: string; unit: string; quantity: number; rate: number; gst_percent?: number; rate_incl_gst?: number };

/**
 * A PO's quantities, each beside its own rate (Sunny, 28 Dec: "Qty bhi lana hai"): "150 Bags at ₹360", with the item's
 * name where there are several. Lines of one item at one rate are added up; an item with no rate still has its quantity.
 */
export function qtyRatesText(lines: readonly PricedItem[]): string {
  const nameOf = (l: { item_name: string }) => l.item_name.trim().toLowerCase();
  const oneItem = new Set(lines.map(nameOf)).size === 1;
  return [...indexBy(lines.filter((l) => l.quantity > 0), (l) => JSON.stringify([nameOf(l), l.unit, rateWithGst(l)]))]
    .map(([, [first, ...rest]]) => {
      const quantity = `${formatQty(sumQty([first, ...rest].map((l) => l.quantity)))} ${first.unit}`.trim();
      return `${oneItem ? '' : `${first.item_name.trim()} `}${quantity}${first.rate > 0 ? ` at ${formatRate(rateWithGst(first))}` : ''}`;
    })
    .join('; ');
}

/**
 * A PO's items as a table's lines, with GST. Lines of one item at one rate are added up, as in `qtyRatesText`. Given the
 * PO's total, what it has over its items (freight, charges, rounding) is a last line, so the lines add up to it.
 */
export function orderLines(lines: readonly PricedItem[], total?: number): OrderLine[] {
  const items = [...indexBy(lines.filter((l) => l.quantity > 0), (l) => JSON.stringify([l.item_name.trim().toLowerCase(), l.unit, rateWithGst(l)]))].map(([, same]): OrderLine => {
    const [first] = same;
    const priced = first.rate > 0;
    return {
      item: first.item_name.trim(), qty: sumQty(same.map((l) => l.quantity)), unit: first.unit,
      ...(priced ? { rate: rateWithGst(first), amount: sumMoney(same.flatMap((l) => [lineAmount(l.quantity, l.rate), lineTax(l.quantity, l.rate, l.gst_percent ?? 0)])) } : {}),
    };
  });
  const rest = total === undefined ? 0 : subtractMoney(total, sumMoney(items.map((l) => l.amount)));
  return rest === 0 ? items : [...items, { item: Math.abs(rest) < 1 ? 'Rounding' : 'Freight and other charges', unit: '', amount: rest }];
}

const siteLabel = (data: Pick<DashboardData, 'sites'>, id: string, saved?: string) => labelSite(id, data.sites, saved).siteName;

function requirementEntry(req: SiteRequirement): string {
  const items = req.items ?? [];
  const quantity = requirementQuantityText(req);
  if (items.length > 1) return quantity;
  // A slip photo sent to a person has no item and no material: "For Yogesh Sir, Quantity on the slip photo"
  return `${req.item_details?.item_name?.trim() || items[0]?.item_name?.trim() || requirementSubject(req)}, ${quantity}`;
}
const materialOfRequirement = (req: SiteRequirement) => ((req.categories?.length ?? 0) > 1 ? 'Several materials' : req.categories?.[0] || req.item_category);

const REQUIREMENT_STATUS: Record<SiteRequirement['status'], [string, Tone]> = {
  Draft: ['Draft', 'plain'],
  Submitted: ['Waiting for approval', 'wait'],
  Approved: ['Approved', 'good'],
  Rejected: ['Rejected', 'bad'],
  Query: ['Query raised', 'wait'],
};

export function raisedRows(data: DashboardData, range: DayRange): FigureRow[] {
  return data.requirements.flatMap((req): FigureRow[] => {
    const day = requirementDateOf(req);
    if (req.status === 'Draft' || !within(day, range)) return [];
    const [status, tone] = REQUIREMENT_STATUS[req.status];
    return [{ id: req.id, day, at: momentOn(req.created_at, day), entry: requirementEntry(req), siteId: req.site_id, site: siteLabel(data, req.site_id, req.site_name), party: '', person: req.requested_by_name, status, tone, group: materialOfRequirement(req) }];
  });
}

export function approvedRows(data: DashboardData, range: DayRange): FigureRow[] {
  return data.requirements.flatMap((req): FigureRow[] => {
    if (req.status !== 'Approved') return [];
    const day = approvalDateOf(req);
    if (!within(day, range)) return [];
    const ordered = Boolean(req.po_id || req.po_ids?.length);
    const waits = data.awaitsOrder(req);
    return [{
      id: req.id, day, at: momentOn(req.reviewed_at, day), entry: requirementEntry(req), siteId: req.site_id, site: siteLabel(data, req.site_id, req.site_name), party: '',
      person: req.confirmed_with_director_name || req.reviewed_by || '', status: waits ? 'No PO yet' : ordered ? 'PO raised' : 'Served', tone: waits ? 'wait' : 'good', group: materialOfRequirement(req),
    }];
  });
}

/** Approved POs only, as on every spend figure: one waiting for approval is under "still waiting" until it is approved. */
export function orderRows(data: DashboardData, range: DayRange): FigureRow[] {
  return data.pos.flatMap((po): FigureRow[] => {
    const day = poDateOf(po);
    if (!isCommittedPO(po) || !within(day, range)) return [];
    return [{
      id: po.id, day, at: momentOn(po.created_at, day), entry: `${po.po_number}, ${joined(po.items.map((i) => i.item_name))}`, siteId: po.site_id, site: siteLabel(data, po.site_id, po.site_name),
      party: po.vendor_name, person: po.created_by_name, amount: po.grand_total || 0, status: po.status, tone: po.status === 'Received' ? 'good' : 'plain', rates: qtyRatesText(po.items), lines: orderLines(po.items, po.grand_total || 0), number: po.po_number, poIds: [po.id], vendorId: po.vendor_id,
    }];
  });
}

/** The POs with what has been paid on each and what is still outstanding, as things stand now (Karan, 26 Dec). */
export function orderRowsWithBalance(data: DashboardData, range: DayRange): FigureRow[] {
  const paymentsOf = indexBy(data.payments, (p) => p.po_id);
  const pos = new Map(data.pos.map((po) => [po.id, po]));
  return orderRows(data, range).map((row) => {
    const po = pos.get(row.id)!;
    const payments = paymentsOf.get(po.id) ?? [];
    return { ...row, paid: sumMoney([po.advance_amount_paid, ...payments.map(paidAmountOf)]), balance: poBalancePayable(po, payments) };
  });
}

/** One row per receipt (GRN), at its PO's prices with GST, freight and charges. */
export function deliveryRows(data: DashboardData, range: DayRange): FigureRow[] {
  const byPO = indexBy(data.grns, (g) => g.po_id);
  const pos = new Map(data.pos.map((p) => [p.id, p]));
  return data.grns.flatMap((grn): FigureRow[] => {
    const day = receivedDateOf(grn);
    if (!within(day, range)) return [];
    const po = pos.get(grn.po_id);
    const amount = po ? computeGrnValue(po, grn.item_name, grn.qty_received, grn.po_line_id, receivedBeforeOnLine(po, grn, byPO.get(grn.po_id) ?? [])).value : 0;
    const line = po && poLineOf(po, grn.item_name, grn.po_line_id);
    const [status, tone]: [string, Tone] =
      grn.discrepancy_flag === 'short' ? ['Came short', 'bad'] : grn.discrepancy_flag === 'excess' ? ['Came in excess', 'wait'] : ['Received in full', 'good'];
    return [{
      id: grn.id, day, at: momentOn(grn.created_at, day), entry: `${formatQty(grn.qty_received)} ${grn.unit} ${grn.item_name}, ${grn.po_number}`, siteId: grn.site_id, site: siteLabel(data, grn.site_id, grn.site_name),
      party: po?.vendor_name ?? '', person: grn.received_by_name, amount, status, tone, rates: line && ratesText([line]), poIds: [grn.po_id], vendorId: po?.vendor_id,
    }];
  });
}

const billKey = (poId: string, number: string | undefined) => `${poId}|${number ?? ''}`;
const billNumberOf = (p: PaymentRecord) => p.invoice_number || p.bill_number || '';

const BILL_STATUS: Record<string, [string, Tone]> = {
  Pending: ['Waiting for approval', 'wait'],
  Approved: ['Approved, to pay', 'plain'],
  'Partially Paid': ['Part paid', 'plain'],
  Paid: ['Paid', 'good'],
};

/** The bill's own date, as the Reports tab reads it; the day it was entered when no date was given. */
const billDayOf = (invoice: Pick<Invoice, 'date' | 'created_at'> | undefined, payment: Pick<PaymentRecord, 'bill_date' | 'created_at'> | undefined): string =>
  toLocalDateKey(payment?.bill_date || invoice?.date || payment?.created_at || invoice?.created_at || '');

/**
 * One row per vendor bill: on the day it was entered in the app for a day's work, or on the bill's own date for a month,
 * which is how the Monthly report on the Reports tab counts it. One bill for several POs is one row for each site it covers, for
 * that site's share. A payment row that carries a bill with no invoice record (from before those were kept) counts too,
 * on its bill date, as on the Creditors ledger.
 */
export function billRows(data: DashboardData, range: DayRange, on: 'entered' | 'bill date' = 'entered'): FigureRow[] {
  const paymentOf = new Map(data.payments.filter((p) => (p.bill_amount || 0) > 0).map((p) => [billKey(p.po_id, billNumberOf(p)), p]));
  const recorded = new Set(data.invoices.map((i) => billKey(i.po_id, i.invoice_number)));
  const bills = [
    ...data.invoices
      .filter((i) => i.amount > 0)
      .map((i) => ({
        key: i.bill_group_id ? `${i.bill_group_id}|${i.site_id}` : i.id, day: on === 'entered' ? toLocalDateKey(i.created_at) : billDayOf(i, paymentOf.get(billKey(i.po_id, i.invoice_number))), at: i.created_at as string | undefined, number: i.invoice_number, date: i.date, po: i.po_number, poId: i.po_id, vendorId: i.vendor_id,
        siteId: i.site_id, site: i.site_name, party: i.vendor_name, person: i.uploaded_by_name, amount: i.amount,
        status: paymentOf.get(billKey(i.po_id, i.invoice_number))?.status ?? (i.status === 'Payment Ready' ? 'Approved' : i.status),
      })),
    ...data.payments
      .filter((p) => (p.bill_amount || 0) > 0 && !p.chain_deleted && !recorded.has(billKey(p.po_id, billNumberOf(p))))
      .map((p) => ({
        key: p.id, day: toLocalDateKey(p.bill_date || p.created_at), at: undefined, number: billNumberOf(p), date: p.bill_date ?? '', po: p.po_number, poId: p.po_id, vendorId: p.vendor_id,
        siteId: p.site_id, site: p.site_name, party: p.vendor_name, person: '', amount: p.bill_amount, status: p.status as string,
      })),
  ].filter((b) => within(b.day, range));
  return [...indexBy(bills, (b) => b.key)].map(([key, parts]): FigureRow => {
    const first = parts[0];
    // Of a bill's POs, one still waiting makes the whole bill wait
    const worst = ['Pending', 'Approved', 'Partially Paid', 'Paid'].find((s) => parts.some((p) => p.status === s)) ?? 'Pending';
    const [status, tone] = BILL_STATUS[worst];
    return {
      id: key, day: first.day, at: momentOn(first.at, first.day), entry: `Bill ${first.number || 'with no number'}${first.date ? ` of ${formatDate(first.date)}` : ''}, ${joined(parts.map((p) => p.po))}`,
      siteId: first.siteId, site: siteLabel(data, first.siteId, first.site), party: first.party, person: first.person, amount: sumMoney(parts.map((p) => p.amount)), status, tone,
      number: first.number, poIds: parts.map((p) => p.poId), vendorId: first.vendorId,
    };
  });
}

/** The bills dated in a month ("YYYY-MM"), all of it even while it runs: the bills of the Monthly report on the Reports tab. */
export const monthBillRows = (data: DashboardData, month: string): FigureRow[] => billRows(data, { from: `${month}-01`, to: `${month}-31` }, 'bill date');

export interface PaymentRow extends FigureRow {
  advance: boolean;
  tds: number;
  utr?: string;
}

/** Money that went out: each payment on a bill (part payments one by one), and each advance paid. */
export function paymentRows(data: DashboardData, range: DayRange): PaymentRow[] {
  const parts = data.payments.flatMap((p) => {
    const paid = paidAmountOf(p);
    if (!(paid > 0)) return [];
    return paymentPartsOf({ ...p, amount_paid: paid }).map((part, i) => {
      const day = toLocalDateKey(part.date || part.at || p.payment_date || p.updated_at);
      return { p, part, day, key: p.bill_group_id ? `${p.bill_group_id}|${p.site_id}|${day}|${part.utr ?? ''}|${part.mode ?? ''}` : `${p.id}#${i}` };
    });
  });
  const onBills = [...indexBy(parts.filter((x) => within(x.day, range)), (x) => x.key)].map(([key, group]): PaymentRow => {
    const { p, part, day } = group[0];
    const bill = p.chain_deleted ? 'Payment kept from a deleted purchase' : billNumberOf(p) ? `Bill ${billNumberOf(p)}` : 'Payment';
    return {
      id: key, day, at: momentOn(part.at, day), entry: p.chain_deleted ? bill : `${bill}, ${joined(group.map((g) => g.p.po_number))}`, siteId: p.site_id, site: siteLabel(data, p.site_id, p.site_name),
      party: p.vendor_name, person: part.paid_by, amount: sumMoney(group.map((g) => g.part.amount)), status: part.mode ?? 'Not recorded', tone: 'plain', advance: false, tds: sumMoney(group.map((g) => g.part.tds_amount)),
      utr: part.utr, number: billNumberOf(p), poIds: group.map((g) => g.p.po_id), vendorId: p.vendor_id,
    };
  });
  const advances = data.advances.flatMap((a): PaymentRow[] => {
    const day = toLocalDateKey(advanceLedgerDate(a));
    if (a.status !== 'Paid' || !(a.amount > 0) || !within(day, range)) return [];
    return [{
      id: a.id, day, at: momentOn(a.paid_at, day), entry: `Advance${a.po_number ? ` on ${a.po_number}` : ''}`, siteId: a.site_id, site: siteLabel(data, a.site_id, a.site_name), party: a.vendor_name ?? '', person: a.paid_by,
      amount: a.amount, status: a.payment_mode || 'Not recorded', tone: 'plain', advance: true, tds: 0,
      utr: a.utr_reference, poIds: a.po_id ? [a.po_id] : [], vendorId: a.vendor_id,
    }];
  });
  return [...onBills, ...advances];
}

/** Returns raised and vendors' credit notes, on the day entered. A note that replaces a return's debit note counts only what it adds. */
export function returnRows(data: DashboardData, range: DayRange): FigureRow[] {
  const returns = data.returns.flatMap((r): FigureRow[] => {
    const day = toLocalDateKey(r.created_at);
    if (!within(day, range)) return [];
    return [{
      id: r.id, day, at: momentOn(r.created_at, day), entry: `${r.return_number}, ${joined(r.lines.map((l) => `${formatQty(l.qty_returned)} ${l.unit} ${l.item_name}`))}, ${r.po_number}`, siteId: r.site_id,
      site: siteLabel(data, r.site_id, r.site_name), party: r.vendor_name, person: r.created_by_name, amount: r.debit_note_amount || 0, status: r.status, tone: r.status === 'Credit received' ? 'good' : 'plain', group: 'Return',
      number: r.return_number, poIds: [r.po_id], vendorId: r.vendor_id,
    }];
  });
  const notes = data.creditNotes.filter(isCreditNoteActive).flatMap((n): FigureRow[] => {
    const day = toLocalDateKey(n.created_at);
    if (!within(day, range)) return [];
    const replaced = n.replaces_debit_note || 0;
    return [{
      id: n.id, day, at: momentOn(n.created_at, day), entry: `Credit note ${n.credit_note_number}${n.bill_number ? ` on bill ${n.bill_number}` : ''}${replaced ? ', less the return already counted' : ''}`, siteId: n.site_id,
      site: siteLabel(data, n.site_id, n.site_name), party: n.vendor_name, person: n.created_by_name, amount: subtractMoney(n.amount, replaced), status: creditNoteReasonLabel(n.reason), tone: 'plain', group: 'Credit note',
      number: n.credit_note_number, poIds: [n.po_id], vendorId: n.vendor_id,
    }];
  });
  return [...returns, ...notes];
}

/** The PO lines of one item, as the "Rates against last month" row averages them: before GST. */
export function rateRows(data: DashboardData, range: DayRange, item: string, unit: string): FigureRow[] {
  const key = rateItemKey(item, unit);
  return data.pos.flatMap((po) => {
    const day = poDateOf(po);
    if (!isCommittedPO(po) || !within(day, range)) return [];
    return po.items
      .filter((l) => l.quantity > 0 && l.rate > 0 && rateItemKey(l.item_name, l.unit) === key)
      .map((l, i): FigureRow => ({
        id: `${po.id}#${l.id || i}`, day, at: momentOn(po.created_at, day), entry: po.po_number, siteId: po.site_id, site: siteLabel(data, po.site_id, po.site_name), party: po.vendor_name,
        qty: l.quantity, unit: l.unit, rate: l.rate, amount: lineAmount(l.quantity, l.rate), status: po.status, tone: 'plain',
      }));
  });
}

export const NO_VEHICLE = 'No vehicle named';
const litresOf = (line: { quantity: number; unit: string }) => (/^\s*(kl|kilo\s?lit)/i.test(line.unit) ? line.quantity * 1000 : line.quantity);

/** The PO lines for diesel, petrol and bio-diesel, each with its vehicle, its litres and its amount with GST. */
export function dieselLines(data: DashboardData, range: DayRange) {
  return data.pos
    .filter((po) => isCommittedPO(po) && within(poDateOf(po), range))
    .flatMap((po) =>
      po.items.filter(isDieselLine).map((line) => ({
        po, line, vehicle: line.for_vehicle_number || po.vehicle_number || NO_VEHICLE, litres: litresOf(line),
        amount: sumMoney([lineAmount(line.quantity, line.rate), lineTax(line.quantity, line.rate, line.gst_percent)]),
      }))
    );
}

/** Diesel, petrol and bio-diesel ordered on POs, one row per vehicle, most litres first; amounts with GST. */
export function dieselRows(data: DashboardData, range: DayRange): FigureRow[] {
  return [...indexBy(dieselLines(data, range), (l) => l.vehicle)]
    .map(([vehicle, held]): FigureRow => {
      const sites = [...new Set(held.map((h) => h.po.site_id))];
      const fills = new Set(held.map((h) => h.po.id)).size;
      return {
        id: vehicle, day: held.map((h) => poDateOf(h.po)).sort().at(-1)!, entry: vehicle, siteId: sites.length === 1 ? sites[0] : '', site: joined(held.map((h) => siteLabel(data, h.po.site_id, h.po.site_name))),
        party: joined(held.map((h) => h.po.vendor_name)), qty: sumQty(held.map((h) => h.litres)), unit: 'L',
        amount: sumMoney(held.map((h) => h.amount)),
        rates: ratesText(held.map((h) => h.line)),
        status: `${fills} ${fills === 1 ? 'PO' : 'POs'}`, tone: vehicle === NO_VEHICLE ? 'wait' : 'plain',
      };
    })
    .sort((a, b) => (b.qty ?? 0) - (a.qty ?? 0));
}

/**
 * What went out of Head Office stock to sites, or came into it. What went out is valued at the rate the item was last
 * bought at, before GST, so a site's use of stock can be read in rupees (Karan, 28 Dec). It is shown beside a site's spend, not in it.
 */
export function stockRows(data: Pick<DashboardData, 'stock' | 'sites' | 'stockRate'>, range: DayRange, way: 'out' | 'in'): FigureRow[] {
  // A movement names its site by code
  const byCode = new Map(data.sites.map((s) => [s.code, s]));
  return data.stock.flatMap((item) =>
    item.movements.flatMap((m, i): FigureRow[] => {
      const day = toLocalDateKey(m.date);
      if ((way === 'out' ? m.kind !== 'out' : m.kind !== 'in' && m.kind !== 'kept') || !within(day, range)) return [];
      const rate = way === 'out' ? data.stockRate?.(item.item, item.unit, m.date, item.store)?.rate : undefined;
      return [{
        id: `${item.key}#${i}`, day, at: momentOn(m.date, day), entry: item.item, siteId: byCode.get(m.site ?? '')?.id ?? '', site: way === 'out' ? byCode.get(m.site ?? '')?.name ?? m.site ?? '' : 'Head Office', party: '', person: m.ref,
        qty: m.qty, unit: item.unit, ...(rate === undefined ? {} : { rate, amount: roundMoney(m.qty * rate) }), status: way === 'out' ? 'Sent to site' : m.kind === 'kept' ? 'Kept from a challan' : 'Received', tone: 'plain', group: STORE_SHORT[item.store],
      }];
    })
  );
}

/**
 * What each site was given from our stores, in rupees, by site id (Karan, 29 Dec: "store ka jo consumption hai, us site
 * mein add hona chahiye"). Kept apart from the site's POs: the goods were already paid for on the store's own PO, so
 * adding both into one company total would count them twice.
 */
export interface StoreUse {
  site: string;
  amount: number;
  /** Issues whose item has no rate, and so are not in the amount. */
  noRate: number;
}
export function storeUseBySite(rows: readonly FigureRow[]): Map<string, StoreUse> {
  return new Map(
    [...indexBy(rows.filter((r) => r.siteId), (r) => r.siteId)].map(([id, held]) => [id, { site: held[0].site, amount: totalAmount(held), noRate: held.filter((r) => r.amount === undefined).length }])
  );
}

/** Items at or below the minimum level the Director set. */
export function lowStockRows(data: Pick<DashboardData, 'stock' | 'stockLevels'>, today: string): FigureRow[] {
  return data.stock
    .filter((i) => isLow(i, data.stockLevels))
    .map((i): FigureRow => ({
      id: i.key, day: today, entry: i.item, siteId: '', site: 'Head Office', party: '', qty: i.inHand, unit: i.unit, status: `Minimum ${formatQty(minLevelOf(i, data.stockLevels))} ${i.unit}`.trim(), tone: 'wait', group: STORE_SHORT[i.store],
    }));
}

export const OWED_AGES = ['Not yet due', '1 to 30 days late', '31 to 60 days late', '61 to 90 days late', 'Over 90 days late', 'No due date'] as const;
export type OwedAge = (typeof OWED_AGES)[number];

export interface OwedRow extends FigureRow {
  age: OwedAge;
  dueDate?: string;
  daysLate?: number;
}

function ageOf(daysLate: number | undefined): OwedAge {
  if (daysLate === undefined) return 'No due date';
  if (daysLate <= 0) return 'Not yet due';
  if (daysLate <= 30) return '1 to 30 days late';
  if (daysLate <= 60) return '31 to 60 days late';
  if (daysLate <= 90) return '61 to 90 days late';
  return 'Over 90 days late';
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * The records as they stood at the end of `day`, for what was owed then: bills dated by then, less what had been paid,
 * deducted, returned and credited by then. Worked out from the records as they are now, so a bill or payment deleted
 * since is not in it.
 */
export function recordsAsOf(data: DashboardData, day: string): Pick<DashboardData, 'pos' | 'invoices' | 'payments' | 'returns' | 'advances' | 'creditNotes'> {
  const by = (iso: string | undefined) => Boolean(iso) && toLocalDateKey(iso!) <= day;
  const invoiceOf = new Map(data.invoices.map((i) => [billKey(i.po_id, i.invoice_number), i]));
  const paymentOf = new Map(data.payments.filter((p) => (p.bill_amount || 0) > 0).map((p) => [billKey(p.po_id, billNumberOf(p)), p]));
  const laterNotes = indexBy(data.creditNotes.filter((n) => isCreditNoteActive(n) && !by(n.created_at)), (n) => n.payment_id);
  const laterReturns = indexBy(data.returns.filter((r) => !by(r.created_at)), (r) => r.po_id);
  const payments = data.payments.flatMap((p): PaymentRecord[] => {
    if (p.chain_deleted) return [];
    if (!((p.bill_amount || 0) > 0)) return [p];
    // The bill is dated later: nothing owed on it yet, and nothing set against it
    if (billDayOf(invoiceOf.get(billKey(p.po_id, billNumberOf(p))), p) > day) return [{ ...p, bill_amount: 0, bill_number: '', invoice_number: undefined, status: 'Pending', amount_paid: 0, paid_amount: 0, tds_amount: 0, retention_amount: 0, credit_note_adjusted: 0, debit_note_adjusted: 0 }];
    const paid = paidAmountOf(p);
    const parts = paid > 0 ? paymentPartsOf({ ...p, amount_paid: paid }) : [];
    const then = parts.filter((part) => by(part.date || part.at || p.payment_date || p.updated_at));
    const row = { ...p };
    if (then.length < parts.length) {
      const sum = sumMoney(then.map((x) => x.amount));
      row.status = sum > 0 ? 'Partially Paid' : 'Approved';
      row.amount_paid = sum;
      row.paid_amount = sum;
      row.tds_amount = sumMoney(then.map((x) => x.tds_amount));
      row.retention_amount = sumMoney(then.map((x) => x.retention_amount));
    }
    const notes = laterNotes.get(p.id);
    if (notes) row.credit_note_adjusted = subtractMoney(p.credit_note_adjusted || 0, sumMoney(notes.map((n) => n.applied)));
    const returned = laterReturns.get(p.po_id);
    if (returned && p.debit_note_adjusted) row.debit_note_adjusted = Math.max(0, subtractMoney(p.debit_note_adjusted, sumMoney(returned.map((r) => r.credit_applied))));
    return [row];
  });
  return {
    pos: data.pos,
    invoices: data.invoices.filter((i) => billDayOf(i, paymentOf.get(billKey(i.po_id, i.invoice_number))) <= day),
    payments,
    returns: data.returns.filter((r) => by(r.created_at)),
    creditNotes: data.creditNotes.filter((n) => by(n.created_at)),
    advances: data.advances.flatMap((a): AdvancePaymentRecord[] => {
      if (a.status === 'Paid') return by(advanceLedgerDate(a)) || !by(a.approved_at) ? [a] : [{ ...a, status: 'Approved' }];
      return a.status === 'Approved' && !by(a.approved_at || a.created_at) ? [] : [a];
    }),
  };
}

export interface Owed {
  total: number;
  /** What vendors owe back. */
  owedBack: number;
  parties: number;
  rows: OwedRow[];
}

/** What is owed at the end of `day`. Today it is the Creditors ledger's own figure, the one on Home and Payments. */
export function owedAt(data: DashboardData, day: string, today: string): Owed {
  const ledger = creditorsForOwner(day >= today ? data : recordsAsOf(data, day));
  const poSite = new Map(data.pos.map((p) => [p.id, p.site_id]));
  const site = (poId: string, saved: string) => ({ siteId: poSite.get(poId) ?? '', site: siteLabel(data, poSite.get(poId) ?? '', saved) });
  const bills = ledger.bills
    .filter((b) => b.balance > 0)
    .map((b, i): OwedRow => {
      const billDay = toLocalDateKey(b.date);
      const dueDate = dueDateOf({ vendor_id: b.vendorKey, vendor_name: b.vendorName, bill_date: billDay, created_at: b.date, bill_amount: b.amount, status: 'Approved', amount_to_pay: b.balance, amount_paid: 0 }, data.vendors);
      const daysLate = dueDate ? daysBetween(dueDate, day) : undefined;
      const late = (daysLate ?? 0) > 0;
      return {
        id: `${b.poId}|${b.invoiceNumber}|${i}`, day: billDay, entry: `Bill ${b.invoiceNumber || 'with no number'}, ${b.poNumber}`, ...site(b.poId, b.siteName), party: b.vendorName, amount: b.balance, age: ageOf(daysLate), dueDate, daysLate,
        number: b.invoiceNumber, poIds: [b.poId],
        status: late ? `${daysLate} ${daysLate === 1 ? 'day' : 'days'} late` : dueDate ? (daysLate === 0 ? 'Due today' : `Due ${formatDate(dueDate)}`) : 'No due date', tone: late ? 'bad' : 'plain',
      };
    });
  const advances = ledger.vendors.flatMap((v) =>
    v.advancesDue.map((a): OwedRow => ({
      id: a.advanceId, day: toLocalDateKey(a.date), entry: `Advance on ${a.poNumber || 'a PO'}`, ...site(a.poId, a.siteName), party: a.vendorName, amount: a.amount, age: 'No due date', status: 'Advance to pay', tone: 'wait', poIds: [a.poId],
    }))
  );
  const rows = [...bills, ...advances].sort((a, b) => (b.daysLate ?? -Infinity) - (a.daysLate ?? -Infinity) || a.day.localeCompare(b.day));
  return { total: ledger.total, owedBack: ledger.credit, parties: new Set(rows.map((r) => r.party.trim().toLowerCase())).size, rows };
}

export const totalAmount = (rows: readonly Pick<FigureRow, 'amount'>[]): number => sumMoney(rows.map((r) => r.amount));
export const totalQty = (rows: readonly Pick<FigureRow, 'qty'>[]): number => sumQty(rows.map((r) => r.qty));
