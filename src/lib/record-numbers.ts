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
