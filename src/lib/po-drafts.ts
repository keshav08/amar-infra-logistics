import type { AppSettings, POCharge, POLineItem, POQuote, PurchaseOrder } from '@/types';
import { quotesNeeded, quotesProblem } from './po-quotes';
import { advanceAmountFor, advanceRequestProblem } from './finance';
import { isDieselOnlyPO, poVehicleNumberProblem } from './diesel-po';
import { chargesGstProblem, chargesProblem, chargesToSave, freightRow, poTotalsFields } from './po-charges';
import { emptyPOLine, linesGstProblem, poLinesProblem, rateIncludesGst } from './po-lines';
import { sortNamesAZ } from './sort-az';
import { EMPTY_ADVANCE_DETAILS, advanceFormProblem, type AdvanceDetails } from './advance-record';
import { deliveryDateProblem } from './step-dates';

/**
 * The Issue PO form as one PO per party (Changes.pdf 2.1). "Single PO" is one draft; "Multiple POs" asks from how
 * many parties and makes a draft per party, each a whole PO: material, party, lines, charges, delivery and its own
 * grand total. The requirement, the site and its in-charge are shared. One submit issues every PO, or none.
 */

/** From how many parties one Multiple PO can be: 2 up to this. The brief's default, easy to change. */
export const MAX_PARTIES = 6;
export const MIN_PARTIES = 2;

export interface PODraft {
  key: string;
  /** The material picked first (2.2): one of the person's item heads, their Miscellaneous, or the in-house category. */
  material: string;
  vendorId: string;
  vendorSearch: string;
  showAllVendors: boolean;
  lineItems: POLineItem[];
  charges: POCharge[];
  deliveryDate: string;
  remarks: string;
  challanRequired: boolean;
  advanceWanted: boolean;
  advanceBasis: 'amount' | 'percent';
  advanceValue: string;
  /** Who approved the advance, and how and when it was paid (client 11 Dec, item 1). */
  advanceDetails: AdvanceDetails;
  vehicleNumber: string;
  terms: string;
  /**
   * The lines and charge rows whose GST has been picked (client 11 Dec, item 6). GST starts as "Select GST" and counts
   * as 0 until then; the PO is not issued while a line, or a charge with an amount, still has it to pick.
   */
  gstPicked: string[];
  /** Other parties' quotes for the same goods (enhancement 6), and why this party was chosen when not the cheapest. */
  quotes: POQuote[];
  quoteReason: string;
}

/** The terms every new PO starts with, in the client's own words (Karan, 19 Dec). */
export const DEFAULT_TERMS =
  '1. Material must conform to IS specifications.\n' +
  '2. Please send your bill along with our Purchase Order, receipted Delivery Challan, Weighbridge Slip and Mill Test Certificate (MTC).\n' +
  '3. Payment will be released 30 days after site GRN verification.';

/** The standard terms of a diesel PO, which has no challan, weighbridge slip or GRN (Karan, 25 Dec). */
export const DIESEL_TERMS =
  '1. Material must conform to IS specifications.\n' +
  '2. Please send your bill along with our Purchase Order.\n' +
  '3. Payment will be released 30 days after receipt of the bill.';

/** The standard terms of a purchase for our own store, which has no challan and no site to receive it (27 Dec). */
export const STORE_TERMS =
  '1. Material must conform to IS specifications.\n' +
  '2. Please send your bill along with our Purchase Order, Weighbridge Slip and Mill Test Certificate (MTC).\n' +
  '3. Payment will be released 30 days after our store has received the material.';

/** The standard terms for a PO of these lines; a purchase for our own store has its own, whatever it buys. */
export const standardTerms = (items: PODraft['lineItems'], forStore = false): string => (forStore ? STORE_TERMS : isDieselOnlyPO({ items }) ? DIESEL_TERMS : DEFAULT_TERMS);

/** A draft's terms: the standard ones follow its material until somebody types their own. */
export function draftTerms(draft: Pick<PODraft, 'terms' | 'lineItems'>): string {
  return draft.terms === DEFAULT_TERMS || draft.terms === DIESEL_TERMS ? standardTerms(draft.lineItems) : draft.terms;
}

export function newDraft(key: string, init: Partial<PODraft> = {}): PODraft {
  const material = init.material ?? '';
  return {
    key,
    material,
    vendorId: '',
    vendorSearch: '',
    showAllVendors: false,
    lineItems: [{ ...emptyPOLine(`${key}-line-1`), ...(material ? { category: material } : {}) }],
    charges: [freightRow()],
    deliveryDate: '',
    remarks: '',
    challanRequired: true,
    advanceWanted: false,
    advanceBasis: 'percent',
    advanceValue: '',
    // Only money that has gone is put on a new PO (Karan, 25 Dec evening); one still to pay is recorded in Payments
    advanceDetails: { ...EMPTY_ADVANCE_DETAILS, paidState: 'paid' },
    vehicleNumber: '',
    terms: DEFAULT_TERMS,
    gstPicked: [],
    quotes: [],
    quoteReason: '',
    ...init,
  };
}

/** The lines with the draft's material on each, so a diesel PO asks for its vehicle and the PO routes by its material. */
export function withMaterial(lines: POLineItem[], material: string): POLineItem[] {
  return lines.map((line) => (material ? { ...line, category: material } : line));
}

/**
 * The drafts for a new number of parties: the drafts already typed stay as they are, new ones start from `make`, and
 * the last ones go when the number falls.
 */
export function resizeDrafts(drafts: PODraft[], count: number, make: (index: number) => PODraft): PODraft[] {
  const n = Math.max(1, Math.min(MAX_PARTIES, Math.round(count)));
  if (n <= drafts.length) return drafts.slice(0, n);
  return [...drafts, ...Array.from({ length: n - drafts.length }, (_, i) => make(drafts.length + i))];
}

/** Whether a draft has anything typed that would be lost if it went. */
export function draftHasWork(draft: PODraft): boolean {
  return Boolean(
    draft.vendorId ||
      draft.lineItems.some((l) => l.item_name.trim() || l.quantity > 0 || l.rate > 0) ||
      chargesToSave(draft.charges).length > 0
  );
}

export function draftTotals(draft: Pick<PODraft, 'lineItems' | 'charges'>) {
  return poTotalsFields(draft.lineItems, chargesToSave(draft.charges));
}

function advanceAsk(draft: Pick<PODraft, 'advanceBasis' | 'advanceValue'>) {
  return draft.advanceBasis === 'percent' ? { percent: Number(draft.advanceValue) } : { amount: Number(draft.advanceValue) };
}

/** The advance a draft asks the Director for, or undefined when it asks none. */
export function draftAdvanceAsk(draft: PODraft): { percent?: number; amount?: number } | undefined {
  return draft.advanceWanted ? advanceAsk(draft) : undefined;
}

export interface DraftCheckOptions {
  vendorExists: (id: string) => boolean;
  needsMaterial: boolean;
  /** The PO's date (today, or the day the Director back-dates it to): the delivery date cannot be before it (item 9). */
  poDate?: string;
  /** The Director's quote rule (enhancement 6) and the party's name, to check a draft's quotes. */
  quoteSettings?: Pick<AppSettings, 'quotes_required_above'>;
  vendorName?: (id: string) => string;
}

/** What stops one draft being issued, or null when it is complete. */
export function draftProblem(draft: PODraft, opts: DraftCheckOptions): string | null {
  if (opts.needsMaterial && !draft.material) return 'pick the material.';
  if (!draft.vendorId || !opts.vendorExists(draft.vendorId)) return 'pick the party.';
  // The delivery date is optional (Karan, 16-17 Dec): checked only when entered
  const dateProblem = opts.poDate ? deliveryDateProblem(draft.deliveryDate, opts.poDate) : null;
  if (dateProblem) return dateProblem.charAt(0).toLowerCase() + dateProblem.slice(1);
  if (draft.lineItems.length === 0) return 'add at least one line.';
  const lines = poLinesProblem(draft.lineItems);
  if (lines) return lines;
  const picked = new Set(draft.gstPicked);
  const linesGst = linesGstProblem(draft.lineItems, picked);
  if (linesGst) return linesGst;
  const charges = chargesProblem(draft.charges) ?? chargesGstProblem(draft.charges, picked);
  if (charges) return charges;
  const vehicle = poVehicleNumberProblem({ items: withMaterial(draft.lineItems, draft.material), vehicle_number: draft.vehicleNumber });
  if (vehicle) return vehicle;
  return advanceOrQuotesProblem(draft, opts);
}

/** The advance asked with the PO, then the other parties' quotes: what draftProblem checks last. */
function advanceOrQuotesProblem(draft: PODraft, opts: DraftCheckOptions): string | null {
  if (draft.advanceWanted) {
    const grandTotal = draftTotals(draft).totals.grandTotal;
    const ask = advanceAsk(draft);
    const problem = advanceRequestProblem(
      { id: 'new', po_number: 'This PO', status: 'Issued', grand_total: grandTotal },
      advanceAmountFor({ grand_total: grandTotal }, ask),
      [],
      ask.percent
    );
    if (problem) return `Advance: ${problem}`;
    const details = advanceFormProblem(draft.advanceDetails);
    if (details) return `Advance: ${details}`;
  }
  if (opts.quoteSettings) {
    const grandTotal = draftTotals(draft).totals.grandTotal;
    const quotes = quotesProblem({
      quotes: draft.quotes ?? [],
      chosenName: opts.vendorName?.(draft.vendorId) ?? '',
      grandTotal,
      needed: quotesNeeded(grandTotal, opts.quoteSettings),
      reason: draft.quoteReason ?? '',
    });
    if (quotes) return `Quotes: ${quotes}`;
  }
  return null;
}

/** "PO 2" in a set of several, "" for a single PO. */
export function draftLabel(index: number, count: number): string {
  return count > 1 ? `PO ${index + 1}` : '';
}

/** The first draft that cannot be issued, with what it needs, or null when every one can. */
export function firstDraftProblem(drafts: PODraft[], opts: DraftCheckOptions): { index: number; message: string } | null {
  for (let i = 0; i < drafts.length; i++) {
    const problem = draftProblem(drafts[i], opts);
    if (problem) {
      const label = draftLabel(i, drafts.length);
      const message = problem.charAt(0).toUpperCase() + problem.slice(1);
      return { index: i, message: label ? `${label}: ${problem}` : message };
    }
  }
  return null;
}

/** The parties picked on more than one draft, by name, A to Z: asked about before issuing. */
export function repeatedParties(drafts: Pick<PODraft, 'vendorId'>[], nameOf: (vendorId: string) => string): string[] {
  const seen = new Map<string, number>();
  for (const d of drafts) if (d.vendorId) seen.set(d.vendorId, (seen.get(d.vendorId) ?? 0) + 1);
  return sortNamesAZ([...seen.entries()].filter(([, n]) => n > 1).map(([id]) => nameOf(id)));
}

/**
 * What the screen says once POs are raised (QA 1313): issued, or waiting for approval, as each one is. It said "PO
 * submitted to Approve PO queue" even for a PO issued straight away.
 */
export function poRaisedToast(created: Pick<PurchaseOrder, 'po_number' | 'status'>[]): string {
  const waiting = created.filter((po) => po.status === 'Pending Approval');
  const issued = created.filter((po) => po.status !== 'Pending Approval');
  const names = (list: typeof created) => list.map((po) => po.po_number).join(', ');
  const parts = [
    issued.length > 0 && `${issued.length === 1 ? 'PO' : 'POs'} ${names(issued)} issued.`,
    waiting.length > 0 && `${names(waiting)} ${waiting.length === 1 ? 'waits' : 'wait'} for approval.`,
  ].filter(Boolean);
  return parts.join(' ') || 'PO saved.';
}


/** The boxes of a PO line that can be missing (client 15 Dec, item 8). */
export type LineField = 'name' | 'qty' | 'unit' | 'rate' | 'gst';

/** One thing that stops a PO of the set, tied to the box that shows it red. */
export interface DraftIssue {
  /** material, vendor, deliveryDate, line, charges, vehicle, advance, quotes, other */
  field: 'material' | 'vendor' | 'deliveryDate' | 'line' | 'charges' | 'vehicle' | 'advance' | 'quotes' | 'other';
  /** For a line: its index, and which of its boxes are missing. */
  line?: number;
  lineFields?: LineField[];
  /** Short, as the summary lists it: "vendor missing", "line 1: rate missing". */
  message: string;
}

const LINE_FIELD_NAME: Record<LineField, string> = { name: 'item name', qty: 'quantity', unit: 'unit', rate: 'rate', gst: 'GST' };
const listOf = (words: string[]) => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Which boxes of each line are missing: index → boxes. */
export function lineFieldProblems(lines: POLineItem[], gstPicked: ReadonlySet<string>): Map<number, LineField[]> {
  const out = new Map<number, LineField[]>();
  lines.forEach((line, i) => {
    const missing: LineField[] = [];
    if (!(line.item_name ?? '').trim()) missing.push('name');
    if (!(line.quantity > 0)) missing.push('qty');
    if (!(line.unit ?? '').trim()) missing.push('unit');
    if (!(line.rate > 0)) missing.push('rate');
    if (!gstPicked.has(line.id) || (rateIncludesGst(line) && !(line.gst_percent > 0))) missing.push('gst');
    if (missing.length > 0) out.set(i, missing);
  });
  return out;
}

/**
 * Everything that stops this PO, not just the first thing (client 15 Dec, item 8: "I can't see where I'm making the
 * mistake"). Each issue names the box to show red. The order is the order of the form.
 */
export function draftIssues(draft: PODraft, opts: DraftCheckOptions): DraftIssue[] {
  const issues: DraftIssue[] = [];
  if (opts.needsMaterial && !draft.material) issues.push({ field: 'material', message: 'material missing' });
  if (!draft.vendorId || !opts.vendorExists(draft.vendorId)) issues.push({ field: 'vendor', message: 'vendor missing' });
  if (draft.lineItems.length === 0) issues.push({ field: 'line', message: 'no line' });
  lineFieldProblems(draft.lineItems, new Set(draft.gstPicked)).forEach((fields, i) => {
    issues.push({ field: 'line', line: i, lineFields: fields, message: `line ${i + 1}: ${listOf(fields.map((f) => LINE_FIELD_NAME[f]))} missing` });
  });
  // Decimals and the like: what poLinesProblem says beyond missing boxes
  if (!issues.some((i) => i.field === 'line')) {
    const lines = poLinesProblem(draft.lineItems);
    if (lines) issues.push({ field: 'line', message: lines });
  }
  const picked = new Set(draft.gstPicked);
  const charges = chargesProblem(draft.charges) ?? chargesGstProblem(draft.charges, picked);
  if (charges) issues.push({ field: 'charges', message: charges });
  const vehicle = poVehicleNumberProblem({ items: withMaterial(draft.lineItems, draft.material), vehicle_number: draft.vehicleNumber });
  if (vehicle) issues.push({ field: 'vehicle', message: vehicle });
  if (draft.deliveryDate) {
    const dateProblem = opts.poDate ? deliveryDateProblem(draft.deliveryDate, opts.poDate) : null;
    if (dateProblem) issues.push({ field: 'deliveryDate', message: dateProblem });
  }
  const rest = advanceOrQuotesProblem(draft, opts);
  if (rest) issues.push({ field: rest.startsWith('Advance') ? 'advance' : 'quotes', message: rest });
  // Anything else draftProblem refuses (it stays the one gate) is still listed
  const gate = draftProblem(draft, opts);
  if (gate && issues.length === 0) issues.push({ field: 'other', message: gate });
  return issues;
}

/** The summary at the top: "PO 2: vendor missing; PO 3, line 1: rate missing". */
export function issuesSummary(issuesByDraft: DraftIssue[][]): { index: number; issue: DraftIssue; text: string }[] {
  const many = issuesByDraft.length > 1;
  return issuesByDraft.flatMap((issues, index) =>
    issues.map((issue) => {
      const label = many ? `PO ${index + 1}` : '';
      const text =
        issue.field === 'line' && issue.line !== undefined && label
          ? `${label}, ${issue.message}`
          : label
            ? `${label}: ${issue.message}`
            : issue.message.charAt(0).toUpperCase() + issue.message.slice(1);
      return { index, issue, text };
    })
  );
}
