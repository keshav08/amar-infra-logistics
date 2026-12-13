/**
 * A notice or history line written beside a record the server may yet refuse waits for that record (12 Dec): a
 * challan sending stock someone else has just sent is refused, and its "Challan dispatched" notice must not reach the
 * site engineers, nor its history line the server. The device sends such a record only once the server holds the one
 * it waits for, and the server keeps it back until then.
 */
import type { WaitsFor } from '@/types';

/** The record this one waits for, if it names one. */
export function waitingOn(record: unknown): WaitsFor | null {
  const w = (record as { waits_for?: { collection?: unknown; id?: unknown } } | null | undefined)?.waits_for;
  if (!w || typeof w.collection !== 'string' || !w.collection || typeof w.id !== 'string' || !w.id) return null;
  return { collection: w.collection, id: w.id };
}

/** `${collection}|${id}`, the key records go by in sync. */
export const recordKey = (w: WaitsFor) => `${w.collection}|${w.id}`;

/**
 * Whether a record is held back from sending: it waits for a record the server does not hold, and has never been
 * saved itself. Only the first save waits: once the server holds the record, changes to it (a payment approved on a
 * phone that never downloaded the challan) go as any other.
 */
export function waitsToSend(record: unknown, serverHolds: (record: WaitsFor) => boolean, savedBefore: boolean): boolean {
  const awaited = waitingOn(record);
  return Boolean(awaited && !savedBefore && !serverHolds(awaited));
}
