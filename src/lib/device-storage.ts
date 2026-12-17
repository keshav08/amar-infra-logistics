/**
 * How the two largest collections are kept in this device's storage, which browsers limit to about 5 million
 * characters: the stock list packed (its field names and repeated values written once), and the history's newest
 * lines only. What the server does not hold yet is always kept, whole.
 */

/** Newest history lines a device keeps; older ones are loaded from the server each time the app opens. */
export const MAX_DEVICE_AUDIT = 500;

interface PackedShape {
  /** The field names, in the records' own order. */
  k: string[];
  /** By field: the distinct values when they repeat (a row then holds the value's place in it), else 0. */
  d: Array<unknown[] | 0>;
}

export interface PackedRecords {
  v: 1;
  shapes: PackedShape[];
  /** Each record: its shape, then its values. */
  rows: unknown[][];
}

type Rec = Record<string, unknown>;

/** Packs records without losing anything: unpackRecords gives back the same JSON, fields in the same order. */
export function packRecords(records: readonly object[]): PackedRecords {
  const shapes: PackedShape[] = [];
  const byShape = new Map<string, { index: number; members: number[] }>();
  const keysOf = records.map((record) => Object.keys(record).filter((k) => (record as Rec)[k] !== undefined));
  keysOf.forEach((keys, i) => {
    const name = JSON.stringify(keys);
    let shape = byShape.get(name);
    if (!shape) {
      shape = { index: shapes.length, members: [] };
      byShape.set(name, shape);
      shapes.push({ k: keys, d: [] });
    }
    shape.members.push(i);
  });
  const rows: unknown[][] = records.map(() => []);
  for (const { index, members } of byShape.values()) {
    for (const i of members) rows[i].push(index);
    for (const key of shapes[index].k) {
      const places = new Map<string, number>();
      const distinct: unknown[] = [];
      const placeOf = members.map((i) => {
        const value = (records[i] as Rec)[key];
        const json = JSON.stringify(value);
        let place = places.get(json);
        if (place === undefined) {
          place = distinct.length;
          places.set(json, place);
          distinct.push(value);
        }
        return place;
      });
      const repeats = distinct.length * 2 <= members.length;
      shapes[index].d.push(repeats ? distinct : 0);
      members.forEach((i, n) => rows[i].push(repeats ? placeOf[n] : (records[i] as Rec)[key]));
    }
  }
  return { v: 1, shapes, rows };
}

export function unpackRecords<T>(packed: PackedRecords): T[] {
  return packed.rows.map((row) => {
    const shape = packed.shapes[row[0] as number];
    const record: Rec = {};
    shape.k.forEach((key, n) => {
      const repeated = shape.d[n];
      const value = row[n + 1];
      // A repeated object is copied, so changing one record never changes another
      const kept = repeated ? repeated[value as number] : value;
      record[key] = repeated && kept !== null && typeof kept === 'object' ? JSON.parse(JSON.stringify(kept)) : kept;
    });
    return record as T;
  });
}

/** The history lines a device keeps: every one the server does not hold, and the newest `max` of the rest. */
export function auditToKeep<T extends { created_at: string }>(logs: readonly T[], isSaved: (log: T) => boolean, max = MAX_DEVICE_AUDIT): T[] {
  if (logs.length <= max) return [...logs];
  const newest = new Set([...logs].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')).slice(0, max));
  return logs.filter((log) => newest.has(log) || !isSaved(log));
}
