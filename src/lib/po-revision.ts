import type { POLineItem, PORevision } from '@/types';
import type { DeliveryMatrixLine } from './finance';
import { formatQty } from './amounts';
import { formatDate, formatINR, formatRate } from './utils';

/**
 * Edit PO as a whole revision (client 11 Dec, item 12b): a line can be added at the shop ("bring this too"), a line
 * nothing has arrived on can be taken off, and every revision keeps who, when, why and what changed, with the lines as
 * they were before it.
 */

type LineText = Pick<POLineItem, 'item_name' | 'quantity' | 'unit' | 'rate' | 'gst_percent'>;

/** "Cement OPC 53: 10 Bags at ₹354, GST 18%". */
export function poLineText(line: LineText): string {
  return `${line.item_name.trim()}: ${formatQty(line.quantity)} ${line.unit} at ${formatRate(line.rate)}, GST ${line.gst_percent}%`;
}

/**
 * Why a line cannot be taken off the PO, or null. A line with goods received, dispatched on a challan or closed short
 * at a receipt stays: the GRN, challan and bill point at it.
 */
export function lineRemovalProblem(
  line: Pick<POLineItem, 'item_name' | 'unit'>,
  row: Pick<DeliveryMatrixLine, 'received' | 'sent' | 'closedShort'> | undefined
): string | null {
  if (!row) return null;
  const name = line.item_name.trim();
  if (row.received > 0) return `${name}: ${formatQty(row.received)} ${line.unit} already received, so the line stays on the PO.`;
  if (row.sent > 0) return `${name}: ${formatQty(row.sent)} ${line.unit} already sent on a challan, so the line stays on the PO.`;
  if (row.closedShort > 0) return `${name}: closed short at a receipt, so the line stays on the PO.`;
  return null;
}

/** What a revision did to the lines: each line added, taken off, or with a new quantity, unit, rate or GST. */
export function lineChanges(before: POLineItem[], after: POLineItem[]): PORevision['changes_json'] {
  const changes: PORevision['changes_json'] = [];
  const kept = new Map(after.map((line) => [line.id, line]));
  for (const old of before) {
    const now = kept.get(old.id);
    if (!now) {
      changes.push({ field: 'Line removed', old_value: poLineText(old), new_value: '' });
      continue;
    }
    const oldText = poLineText(old);
    const newText = poLineText(now);
    if (oldText !== newText) changes.push({ field: 'Line changed', old_value: oldText, new_value: newText });
  }
  const earlier = new Set(before.map((line) => line.id));
  for (const line of after.filter((l) => !earlier.has(l.id))) {
    changes.push({ field: 'Line added', old_value: '', new_value: poLineText(line) });
  }
  return changes;
}

/** One change as a sentence for the history and the audit log. */
export function changeText(change: PORevision['changes_json'][number]): string {
  const value = (v: unknown) => {
    if (typeof v === 'number') return formatINR(v);
    const text = String(v ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatDate(text) : text;
  };
  const before = value(change.old_value);
  const after = value(change.new_value);
  if (change.field === 'Line added') return `Added ${after}`;
  if (change.field === 'Line removed') return `Removed ${before}`;
  // "Changed Cement: 125 Bags at ₹300, GST 18% to 130 Bags at ₹354, GST 18%"
  if (change.field === 'Line changed') {
    const name = before.slice(0, before.indexOf(': ') + 2);
    return `Changed ${before} to ${name && after.startsWith(name) ? after.slice(name.length) : after}`;
  }
  if (!before) return `${change.field}: ${after}`;
  if (!after) return `${change.field}: ${before} removed`;
  return `${change.field}: ${before} to ${after}`;
}
