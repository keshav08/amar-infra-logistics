import type { AuditLog } from '@/types';
import { cellText, startSpec, type Filter, type ViewSpec } from './explorer';
import { plainWords, setOf, type Explorer, type ExploreRow, type ExploreSet, type SetId } from './explorer-sets';
import { formatDate, formatDateTime } from './utils';

/** One record of the Explore screen in full: its files, its lines, what it leads to, its history and all that is saved. */

export interface RecordRef {
  set: SetId;
  id: string;
}

/** What a record is called in a list of others. */
export function nameOfRecord(set: ExploreSet, row: ExploreRow): string {
  const field = ['number', 'po', 'item', 'party', 'site', 'vehicle', 'person'].map((id) => set.fields.find((f) => f.id === id)).find((f) => f && f.id !== (set.id === 'sites' ? 'party' : '') && cellText(row.cells[f.id], f.kind));
  const own = ({ orders: 'po', 'order-items': 'item', revisions: 'po', parties: 'party', sites: 'site', people: 'person', vehicles: 'vehicle', activity: 'number', 'bank-changes': 'party', advances: 'po', items: 'item', stock: 'item' } as Record<string, string>)[set.id];
  return String((own && row.cells[own]) || (field && row.cells[field.id]) || set.noun[0]);
}
/** The lists whose records belong to a PO or a requirement, in the order a purchase goes. */
const CHAIN: SetId[] = ['requirements', 'orders', 'revisions', 'challans', 'deliveries', 'returns', 'bills', 'advances', 'payments', 'credit-notes'];

/** The records of the same purchase, by list, without this one. */
export function linkedRecords(explorer: Explorer, set: SetId, row: ExploreRow): { set: SetId; rows: ExploreRow[] }[] {
  const pos = new Set(row.po ?? []);
  const own = set === 'requirements' || !pos.size ? row.req : undefined;
  const reqs = new Set([row.req, ...explorer.rows('orders').filter((o) => pos.has(o.id)).map((o) => o.req)].filter(Boolean));
  if (!pos.size && !reqs.size) return [];
  // Goods sent from stock name the requirement alone, so a PO's own challans do not bring in the others of its requirement
  const belongs = (r: ExploreRow, of: SetId) => (of === 'requirements' ? reqs.has(r.id) : r.po?.some((p) => pos.has(p)) || (own !== undefined && r.req === own));
  return CHAIN.map((id) => ({ set: id, rows: explorer.rows(id).filter((r) => belongs(r, id) && !(id === set && r.id === row.id)) })).filter((g) => g.rows.length);
}

/** The history of a record, the latest first. */
export function historyOf(audit: readonly AuditLog[], row: ExploreRow): AuditLog[] {
  const ids = new Set(row.ids ?? []);
  return ids.size ? audit.filter((a) => ids.has(a.entity_id)).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [];
}

export interface Jump {
  label: string;
  spec: ViewSpec;
  count: number;
}
const same = (f: string, label: string): Filter => ({ f, in: [{ value: label.trim().toLowerCase(), label }] });

/** The lists of what belongs to a site, a party, an item, a vehicle or a person, whatever the dates. */
export function jumpsOf(explorer: Explorer, set: SetId, row: ExploreRow): Jump[] {
  const word = (f: string) => String(row.cells[f] ?? '');
  const to = (id: SetId, ...filters: Filter[]): Jump => {
    const wanted = filters.map((f) => [f.f, f.in![0].value] as const);
    const count = explorer.rows(id).filter((r) => wanted.every(([f, v]) => [r.cells[f] ?? ''].flat().some((c) => String(c).trim().toLowerCase() === v))).length;
    return { label: setOf(id).title, count, spec: { ...startSpec(id), filters, on: setOf(id).day ? '' : undefined } };
  };
  const many = (ids: SetId[], f: string, of: string) => ids.map((id) => to(id, same(f, word(of))));
  const all = (() => {
    switch (set) {
      case 'sites':
        return many(['requirements', 'orders', 'order-items', 'challans', 'deliveries', 'bills', 'payments', 'owed', 'returns', 'diesel'], 'site', 'site');
      case 'parties':
        return many(['orders', 'order-items', 'challans', 'deliveries', 'bills', 'payments', 'advances', 'owed', 'returns', 'credit-notes'], 'party', 'party');
      case 'items':
        return (['order-items', 'requirement-items', 'deliveries', 'challan-items', 'stock'] as const).map((id) => to(id, same('item', word('item')), ...(id === 'order-items' ? [same('unit', word('unit'))] : [])));
      case 'stock':
        return [to('stock-moves', same('item', word('item')), same('store', word('store'))), to('order-items', same('item', word('item')))];
      case 'vehicles':
        return [to('diesel', same('vehicle', word('vehicle'))), to('order-items', same('vehicle', word('vehicle'))), to('challan-items', same('forVehicle', word('vehicle'))), to('challans', same('vehicle', word('vehicle')))];
      case 'people':
        return [to('activity', same('person', word('person'))), to('requirements', same('raisedBy', word('person'))), to('orders', same('raisedBy', word('person'))), to('deliveries', same('receivedBy', word('person')))];
      default:
        return [];
    }
  })();
  return all.filter((j) => j.count > 0);
}

/** The site and the party of a record, to look at in full. */
export function mastersOf(explorer: Explorer, set: SetId, row: ExploreRow): { set: SetId; row: ExploreRow; label: string }[] {
  return (['sites', 'parties'] as const).flatMap((id) => {
    const field = id === 'sites' ? 'site' : 'party';
    const name = row.cells[field];
    if (id === set || typeof name !== 'string' || !name) return [];
    const master = explorer.rows(id).find((r) => String(r.cells[field]).toLowerCase() === name.toLowerCase());
    return master ? [{ set: id, row: master, label: name }] : [];
  });
}

/* ---------- the saved record ---------- */

const FILE = /^(\/api\/files\/|data:(image|application\/pdf)|blob:|https?:\/\/\S+\.(jpe?g|png|webp|gif|pdf|heic)(\?|$)|https?:\/\/(firebasestorage|storage)\.googleapis)/i;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every photo and paper kept on the record, each once, under what it is. */
export function filesOf(raw: readonly object[] = []): { url: string; label: string }[] {
  const found = new Map<string, string>();
  const walk = (v: unknown, label: string) => {
    if (typeof v === 'string') {
      if (FILE.test(v) && !found.has(v)) found.set(v, label);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, label));
    else if (isObject(v)) for (const [k, x] of Object.entries(v)) walk(x, /^(url|src|data)$/.test(k) ? label : plainWords(k.replace(/_(urls?|json)$/, '')));
  };
  raw.forEach((r) => walk(r, 'File'));
  return [...found].map(([url, label]) => ({ url, label }));
}

export interface SavedField {
  label: string;
  value?: string;
  inner?: SavedField[];
}
const DAY = /^\d{4}-\d\d-\d\d$/;
const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/;

/** Everything saved on a record in the order it was saved, empty ones left out. A PIN is never shown. */
export function savedFields(value: object): SavedField[] {
  return Object.entries(value).flatMap(([k, v]): SavedField[] => {
    if (v === null || v === undefined || v === '' || /(^|_)pin($|_)|password|secret|token/i.test(k)) return [];
    const label = plainWords(k);
    if (Array.isArray(v)) {
      if (!v.length) return [];
      if (v.every((x) => !isObject(x))) return [{ label, value: v.map(said).join(', ') }];
      return [{ label, inner: v.map((x, i) => (isObject(x) ? { label: String(x.item_name ?? x.name ?? `${i + 1}`), inner: savedFields(x) } : { label: `${i + 1}`, value: said(x) })) }];
    }
    if (isObject(v)) {
      const inner = savedFields(v);
      return inner.length ? [{ label, inner }] : [];
    }
    return [{ label, value: said(v) }];
  });
}
function said(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v !== 'string') return String(v);
  if (FILE.test(v)) return 'A file, shown under Files';
  return DAY.test(v) ? formatDate(v) : TIME.test(v) ? formatDateTime(v) : v;
}
