import type { POCharge, POLineItem, PurchaseOrder } from '@/types';
import { poTotals, roundMoney, sumMoney } from './amounts';
import { formatINR } from './utils';

/**
 * Freight and other charges under a PO's lines (Changes.pdf 2.6). The PO form and the edit form show one Freight row
 * and any number of Other charges rows, each with an amount and its own GST; the totals print in the order items
 * value, GST on items, freight, other charges, GST on charges, and the grand total last.
 */

/** The GST rates a charge can carry: the same as on the lines. No GST is picked as 0%. */
export const CHARGE_GST_OPTIONS = [0, 5, 12, 18, 28] as const;

/** The id of the freight row an old PO shows: the sum of the freight typed on its lines. */
export const LINE_FREIGHT_ROW_ID = 'line-freight';

export function freightRow(id = 'freight'): POCharge {
  return { id, kind: 'freight', name: 'Freight', amount: 0, gst_percent: 0 };
}

export function otherChargeRow(id: string): POCharge {
  return { id, kind: 'other', name: '', amount: 0, gst_percent: 0 };
}

/** Freight an old PO typed on its lines, in all. */
export function lineFreightOf(items: Pick<POLineItem, 'freight_amount'>[]): number {
  return sumMoney(items.map((it) => it.freight_amount));
}

/**
 * The charge rows to show for a PO: its freight row (on an old PO, the sum of its line freights at 0% GST) first,
 * then its other charges. A PO with no freight still shows an empty Freight row to fill in.
 */
export function chargeRowsOf(po: Pick<PurchaseOrder, 'items'> & Partial<Pick<PurchaseOrder, 'charges'>>): POCharge[] {
  const charges = po.charges ?? [];
  const lineFreight = lineFreightOf(po.items);
  const freight =
    charges.find((c) => c.kind === 'freight') ??
    (lineFreight > 0 ? { ...freightRow(LINE_FREIGHT_ROW_ID), amount: lineFreight } : freightRow());
  return [freight, ...charges.filter((c) => c.kind === 'other')];
}

/** What stops the charges being saved, row by row; null when they are fine. */
export function chargesProblem(rows: Pick<POCharge, 'kind' | 'name' | 'amount'>[]): string | null {
  const problems: string[] = [];
  let other = 0;
  for (const row of rows) {
    const label = row.kind === 'freight' ? 'Freight' : `Other charge ${++other}${row.name.trim() ? ` (${row.name.trim()})` : ''}`;
    if ((row.amount || 0) < 0) problems.push(`${label}: the amount cannot be negative.`);
    else if (row.amount > 0 && roundMoney(row.amount) !== row.amount) problems.push(`${label}: the amount can have up to 2 decimals.`);
    if (row.kind === 'other' && row.amount > 0 && !row.name.trim()) problems.push(`${label}: type what the charge is for, as "Packing".`);
    if (row.kind === 'other' && row.name.trim() && !(row.amount > 0)) problems.push(`${label}: enter its amount, or remove the row.`);
  }
  return problems.length > 0 ? problems.join(' ') : null;
}

/**
 * The charge rows with an amount whose GST is still "Select GST" (client 11 Dec, item 6): a charge's GST is picked, never
 * assumed. A row left empty needs none. Null when every charge with an amount has its GST picked.
 */
export function chargesGstProblem(rows: Pick<POCharge, 'id' | 'kind' | 'name' | 'amount'>[], picked: ReadonlySet<string>): string | null {
  const problems: string[] = [];
  let other = 0;
  for (const row of rows) {
    const label = row.kind === 'freight' ? 'Freight' : `Other charge ${++other}${row.name.trim() ? ` (${row.name.trim()})` : ''}`;
    if (row.amount > 0 && !picked.has(row.id)) problems.push(`${label}: select the GST.`);
  }
  return problems.length > 0 ? problems.join(' ') : null;
}

/** The charges as saved: rows with no amount are left out, names are trimmed. */
export function chargesToSave(rows: POCharge[]): POCharge[] {
  return rows
    .filter((row) => row.amount > 0)
    .map((row) => ({ ...row, name: row.kind === 'freight' ? 'Freight' : row.name.trim(), gst_percent: row.gst_percent || 0 }));
}

/**
 * The lines and charges an edited PO saves. An old PO whose freight row was left as it showed (its line freights at
 * 0% GST) keeps that freight on its lines, so its deliveries are valued as before; once the freight row is changed,
 * the freight moves under the lines and the lines carry none.
 */
export function editedLinesAndCharges(items: POLineItem[], rows: POCharge[]): { items: POLineItem[]; charges: POCharge[] } {
  const lineFreight = lineFreightOf(items);
  const freight = rows.find((r) => r.kind === 'freight');
  const keptOnLines = lineFreight > 0 && freight?.id === LINE_FREIGHT_ROW_ID && freight.amount === lineFreight && !(freight.gst_percent > 0);
  if (keptOnLines) return { items, charges: chargesToSave(rows.filter((r) => r.kind !== 'freight')) };
  const charges = chargesToSave(rows.map((r) => (r.id === LINE_FREIGHT_ROW_ID ? { ...r, id: 'freight' } : r)));
  return { items: lineFreight > 0 ? items.map((it) => ({ ...it, freight_amount: 0 })) : items, charges };
}

/** The PO's totals fields, from its lines and charges, as saved. */
export function poTotalsFields(items: POLineItem[], charges: POCharge[]) {
  const totals = poTotals(items, charges);
  return {
    totals,
    fields: {
      total_base_amount: totals.base,
      total_tax_amount: totals.tax,
      total_freight: totals.freight,
      total_other_charges: totals.otherCharges,
      total_charges_tax: totals.chargesTax,
      grand_total: totals.grandTotal,
    },
  };
}

/** A PO's freight and other charges in words, for a revision's record: "Freight ₹500 + 5% GST; Packing ₹200". */
export function chargesText(po: Pick<PurchaseOrder, 'items'> & Partial<Pick<PurchaseOrder, 'charges'>>): string {
  const rows = chargeRowsOf(po).filter((c) => c.amount > 0);
  return rows.map((c) => `${c.name} ${formatINR(c.amount)}${c.gst_percent > 0 ? ` + ${c.gst_percent}% GST` : ''}`).join('; ') || 'None';
}

/** What a PO's freight and other charges come to with their GST (an old PO's line freights included). */
export function poChargesWithGst(po: Pick<PurchaseOrder, 'total_freight'> & Partial<Pick<PurchaseOrder, 'total_other_charges' | 'total_charges_tax'>>): number {
  return sumMoney([po.total_freight, po.total_other_charges, po.total_charges_tax]);
}
