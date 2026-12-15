import type { AppSettings, POCharge, POLineItem, POQuote, PurchaseOrder } from '@/types';
import { quotesNeeded, quotesProblem } from './po-quotes';
import { advanceAmountFor, advanceRequestProblem } from './finance';
import { poVehicleNumberProblem } from './diesel-po';
import { chargesGstProblem, chargesProblem, chargesToSave, freightRow, poTotalsFields } from './po-charges';
import { emptyPOLine, linesGstProblem, poLinesProblem } from './po-lines';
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
  /** Who approved the advance, and whether it is paid already (client 11 Dec, item 1). */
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

export const DEFAULT_TERMS =
  '1. Material must conform to IS specifications.\n2. GST Invoice, Weighbridge kata slip and Mill Test Certificate mandatory with delivery.\n3. Payment release 30 days after site GRN verification.';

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
    advanceDetails: EMPTY_ADVANCE_DETAILS,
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
  if (!draft.deliveryDate) return 'enter the delivery date.';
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

