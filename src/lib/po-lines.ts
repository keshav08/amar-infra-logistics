import type { POLineItem } from '@/types';
import { formatQty, roundQty, roundRate } from './amounts';
import { isMadeUpSpecification } from './made-up-specs';

export { isMadeUpSpecification };

/**
 * A new PO line with nothing filled in: no material, quantity, unit, rate, GST or freight. The GST shows "Select GST"
 * and counts as 0 until it is picked (client 11 Dec, item 6): the form keeps which lines have had it picked.
 */
export function emptyPOLine(id: string): POLineItem {
  return { id, item_name: '', specifications: '', quantity: 0, unit: '', rate: 0, gst_percent: 0, amount: 0, freight_amount: 0 };
}

/** The lines whose GST is still "Select GST", named: "Line 2 (Cement): select the GST." Null when every one is picked. */
export function linesGstProblem(lines: Pick<POLineItem, 'id' | 'item_name'>[], picked: ReadonlySet<string>): string | null {
  const problems = lines.flatMap((line, i) =>
    picked.has(line.id) ? [] : [`Line ${i + 1}${line.item_name.trim() ? ` (${line.item_name.trim()})` : ''}: select the GST.`]
  );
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
export function poLinesProblem(lines: Pick<POLineItem, 'item_name' | 'quantity' | 'unit' | 'rate' | 'freight_amount'>[]): string | null {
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
    if (line.rate > 0 && roundRate(line.rate) !== line.rate) out.push(`Line ${i + 1}${name}: the rate can have up to 2 decimals.`);
    if ((line.freight_amount || 0) < 0) out.push(`Line ${i + 1}${name}: freight cannot be negative.`);
    return out;
  });
  return problems.length > 0 ? problems.join(' ') : null;
}
