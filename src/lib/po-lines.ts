import type { POLineItem } from '@/types';
import { formatQty, lineAmount, rateBeforeGst, roundQty, roundRate } from './amounts';
import { isMadeUpSpecification } from './made-up-specs';

export { isMadeUpSpecification };

/**
 * A new PO line with nothing filled in: no material, quantity, unit, rate, GST or freight. The GST shows "Select GST"
 * and counts as 0 until it is picked (client 11 Dec, item 6): the form keeps which lines have had it picked.
 */
export function emptyPOLine(id: string): POLineItem {
  return { id, item_name: '', specifications: '', quantity: 0, unit: '', rate: 0, gst_percent: 0, amount: 0, freight_amount: 0 };
}

/** Whether the line's rate was typed with GST in it. */
export const rateIncludesGst = (line: Pick<POLineItem, 'rate_incl_gst'>): boolean => line.rate_incl_gst !== undefined;

/** The rate as it was typed: with GST in it on an inclusive line, before GST on any other. */
export const typedRate = (line: Pick<POLineItem, 'rate' | 'rate_incl_gst'>): number => line.rate_incl_gst ?? line.rate;

/**
 * A line with one box changed, and its rate and amount worked out again. On a line whose rate includes GST, the rate
 * typed is kept as `rate_incl_gst` and the rate before GST is worked back from it at the line's GST (Karan, 23 Dec).
 */
export function withLineChange(line: POLineItem, field: keyof POLineItem, value: unknown): POLineItem {
  const next = { ...line, [field]: value } as POLineItem;
  if (rateIncludesGst(line)) {
    if (field === 'rate') next.rate_incl_gst = Number(value) || 0;
    next.rate = rateBeforeGst(next.rate_incl_gst ?? 0, next.gst_percent);
  }
  next.amount = lineAmount(next.quantity, next.rate);
  return next;
}

/** Marks a line's rate as with or without GST. The figure typed stays in the box; only what it means changes. */
export function withGstInRate(line: POLineItem, included: boolean): POLineItem {
  const typed = typedRate(line);
  const next: POLineItem = { ...line, rate: included ? rateBeforeGst(typed, line.gst_percent) : typed };
  if (included) next.rate_incl_gst = typed;
  else delete next.rate_incl_gst;
  next.amount = lineAmount(next.quantity, next.rate);
  return next;
}

/**
 * The lines whose GST is still "Select GST", named: "Line 2 (Cement): select the GST." A rate said to include GST needs
 * the GST that is in it, so 0% is refused there. Null when every one is picked.
 */
export function linesGstProblem(lines: Pick<POLineItem, 'id' | 'item_name' | 'rate_incl_gst' | 'gst_percent'>[], picked: ReadonlySet<string>): string | null {
  const problems = lines.flatMap((line, i) => {
    const label = `Line ${i + 1}${line.item_name.trim() ? ` (${line.item_name.trim()})` : ''}`;
    if (!picked.has(line.id)) return [`${label}: select the GST.`];
    return rateIncludesGst(line) && !(line.gst_percent > 0) ? [`${label}: the rate includes GST, so select the GST % that is in it, not 0%.`] : [];
  });
  return problems.length > 0 ? problems.join(' ') : null;
}

/** A line's specification as someone typed it, or '' when there is none (or only made-up text). */
export function typedSpecification(line: Pick<POLineItem, 'specifications'>): string {
  const value = (line.specifications ?? '').trim();
  return isMadeUpSpecification(value) ? '' : value;
}

/**
 * What stops a PO being issued, line by line: a line needs its material name, quantity, unit and rate, with the
 * quantity to 3 decimals and the rate to the paisa. Null when every line is complete.
 */
export function poLinesProblem(lines: Pick<POLineItem, 'item_name' | 'quantity' | 'unit' | 'rate' | 'rate_incl_gst' | 'freight_amount'>[]): string | null {
  const problems = lines.flatMap((line, i) => {
    const missing: string[] = [];
    if (!line.item_name.trim()) missing.push('material name');
    if (!(line.quantity > 0)) missing.push('quantity');
    if (!line.unit.trim()) missing.push('unit');
    if (!(line.rate > 0)) missing.push('rate');
    const name = line.item_name.trim() ? ` (${line.item_name.trim()})` : '';
    const out: string[] = [];
    if (missing.length > 0) {
      const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
      out.push(`Line ${i + 1}${name}: enter the ${list}.`);
    }
    if (line.quantity > 0 && roundQty(line.quantity) !== line.quantity) {
      out.push(`Line ${i + 1}${name}: the quantity can have up to 3 decimals (${formatQty(line.quantity)}).`);
    }
    if (line.rate > 0 && roundRate(typedRate(line)) !== typedRate(line)) out.push(`Line ${i + 1}${name}: the rate can have up to 2 decimals.`);
    if ((line.freight_amount || 0) < 0) out.push(`Line ${i + 1}${name}: freight cannot be negative.`);
    return out;
  });
  return problems.length > 0 ? problems.join(' ') : null;
}
