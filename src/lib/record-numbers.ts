/**
 * Record numbers like PAY-2026-0093-RS: a prefix, a running number, and the tag of the device that made it.
 * A Site Engineer's phone holds only its own sites' records, so counting from what is on the phone repeats numbers
 * other sites have used. The server sends the highest number used so far for each prefix, and the phone counts on
 * from there.
 */

/** The collections whose records are numbered this way. */
export const NUMBERED_COLLECTIONS = [
  'siteprocure_requirements',
  'siteprocure_advance',
  'siteprocure_pos',
  'siteprocure_grns',
  'siteprocure_payments',
] as const;

const NUMBERED = /^([A-Z]+-\d{4}-)(\d+)/;

/** The highest running number per prefix among these ids or numbers: { 'PAY-2026-': 92, 'GRN-2026-': 115 }. */
export function highestRecordNumbers(keys: Iterable<string | null | undefined>): Record<string, number> {
  const highest: Record<string, number> = {};
  for (const key of keys) {
    const match = key ? NUMBERED.exec(key) : null;
    if (!match) continue;
    const n = parseInt(match[2], 10);
    if (Number.isFinite(n) && n > (highest[match[1]] ?? 0)) highest[match[1]] = n;
  }
  return highest;
}

/** Both sets of highest numbers together, keeping the larger for each prefix. */
export function mergeHighestNumbers(a: Record<string, number>, b: Record<string, number> | undefined | null): Record<string, number> {
  const out = { ...a };
  for (const [prefix, n] of Object.entries(b ?? {})) {
    if (typeof n === 'number' && Number.isFinite(n) && n > (out[prefix] ?? 0)) out[prefix] = n;
  }
  return out;
}

/**
 * The number people read for a record id, without the device tag: PO-2026-0043-K7 is PO-2026-0043 (Sunny, 21 Dec:
 * "PO ko numeric krna"). The id keeps its tag, so two phones that were offline never save over each other's record.
 */
export function plainRecordNumber(id: string): string {
  const match = NUMBERED.exec(id);
  return match ? `${match[1]}${match[2]}` : id;
}

/**
 * The PO number a new PO is saved with: as sent, unless another PO already has it (two phones offline picked the
 * same number), then the next number after every one used. Null when the sent number is free.
 */
export function freePONumber(
  sent: string,
  taken: ReadonlySet<string>,
  highest: Record<string, number>
): string | null {
  if (!sent || !taken.has(sent)) return null;
  const match = NUMBERED.exec(sent);
  if (!match) return null;
  const prefix = match[1];
  const width = match[2].length;
  let n = Math.max(highest[prefix] ?? 0, parseInt(match[2], 10)) + 1;
  while (taken.has(`${prefix}${String(n).padStart(width, '0')}`)) n++;
  return `${prefix}${String(n).padStart(width, '0')}`;
}
