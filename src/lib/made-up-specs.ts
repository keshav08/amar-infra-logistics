/**
 * Texts the PO form once wrote beside a line by itself ("Cement Standard Spec", "Machine Crushed Basalt",
 * "Spare Parts (In-House Store Stock)"), which nobody typed (client item 56). They are never shown or printed, and
 * scripts/clear-made-up-specs.mjs clears them from saved POs. This file imports nothing, so that script can load it.
 */
export const MADE_UP_SPECIFICATIONS: readonly RegExp[] = [/^.+ standard spec$/i, /^machine crushed basalt$/i, /^.+ \(in-house store stock\)$/i];

export function isMadeUpSpecification(text: string | undefined): boolean {
  const value = (text ?? '').trim();
  return Boolean(value) && MADE_UP_SPECIFICATIONS.some((pattern) => pattern.test(value));
}
