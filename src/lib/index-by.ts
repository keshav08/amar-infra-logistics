/** Rows by a key, for lists that look up the same records for every row. Rows keep their order. */
export function indexBy<T, K>(rows: readonly T[], keyOf: (row: T) => K): Map<K, T[]> {
  const index = new Map<K, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const held = index.get(key);
    if (held) held.push(row);
    else index.set(key, [row]);
  }
  return index;
}
