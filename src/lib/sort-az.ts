/**
 * Dropdowns list their names A to Z, ignoring case (Changes.pdf point 6). Numbers inside a name sort as numbers,
 * so PO-2026-0009 comes before PO-2026-0010 and "Site 2" before "Site 10".
 */
export function compareAZ(a: string | undefined | null, b: string | undefined | null): number {
  return (a ?? '').trim().localeCompare((b ?? '').trim(), 'en', { sensitivity: 'base', numeric: true });
}

/** A sorted copy, A to Z by the text each item shows. The list passed in is left as it was. */
export function sortAZ<T>(items: readonly T[], textOf: (item: T) => string | undefined | null): T[] {
  return [...items].sort((a, b) => compareAZ(textOf(a), textOf(b)));
}

/** Plain strings A to Z, ignoring case. */
export function sortNamesAZ(names: readonly string[]): string[] {
  return sortAZ(names, (name) => name);
}
