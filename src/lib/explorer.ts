import type { jsPDF } from 'jspdf';
import { formatQty, roundMoney, roundQty, sumMoney, sumQty } from './amounts';
import { buildCsv } from './csv-export';
import type { DayRange } from './dashboard-rows';
import { inEnglish, type Say } from './explorer-words';
import { fieldOf, setOf, SETS, type Cell, type ExploreRow, type ExploreSet, type Field, type FieldKind, type SetId } from './explorer-sets';
import { generateListPDF, listPdfMoney } from './pdf-generator';
import { formatDate, formatINR } from './utils';
import { XLSX_TYPE, xlsxBytes, type XlsxCell, type XlsxSheet } from './xlsx-writer';

/**
 * How the Explore screen cuts a list of explorer-sets.ts: which columns, filters and dates, what it is added up by and
 * how it is drawn. The whole choice is one plain object, so a view can be saved, put on the board and opened again.
 */

export type Grain = 'day' | 'week' | 'month' | 'quarter' | 'fy';
export const GRAINS: { id: Grain; label: string }[] = [
  { id: 'day', label: 'day' },
  { id: 'week', label: 'week' },
  { id: 'month', label: 'month' },
  { id: 'quarter', label: 'quarter' },
  { id: 'fy', label: 'financial year' },
];

export interface NamedValue {
  /** What is compared: the same name however it was typed; empty for none. */
  value: string;
  label: string;
}

export interface Filter {
  /** A field, or a day field by its month and so on: "date@month". */
  f: string;
  /** Any of these values; with `not`, none of them. */
  in?: NamedValue[];
  not?: boolean;
  /** The row counts under this value alone, as it does in a total: a PO of cement and steel is not one of cement. */
  only?: boolean;
  has?: string;
  /** Figures and days, both ends counted in. */
  min?: number | string;
  max?: number | string;
  /** True: only where there is none. False: only where there is one. */
  blank?: boolean;
  /** What the chip says instead of the values. */
  label?: string;
}

export type How = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'distinct';
export interface Measure {
  /** A field; empty for the count of rows. */
  f: string;
  how: How;
}
export const HOW_LABELS: Record<How, string> = { count: 'Count', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest', distinct: 'How many different' };

export type Show = 'list' | 'totals' | 'chart';
export type ChartKind = 'bars' | 'columns' | 'line';
export type Compared = 'before' | 'year';

export interface ViewSpec {
  set: SetId;
  show: Show;
  cols: string[];
  sort?: { f: string; down: boolean };
  filters: Filter[];
  search: string;
  /** Added up by up to three of these, each within the one before. */
  by: string[];
  /** One more, spread over columns or over the colours of a chart. */
  across?: string;
  measures: Measure[];
  /** Totals by name, or by one of the measures (its place in `measures`). */
  order?: { m: number | 'name'; down: boolean };
  /** The day field the dates at the top apply to; empty: none. Unset: the list's own. */
  on?: string;
  chart?: ChartKind;
  /** Each figure beside the same one for the dates before, or for the same dates a year before. */
  compare?: Compared;
}

export const MAX_BY = 3;
export const MAX_MEASURES = 4;

const COUNT: Measure = { f: '', how: 'count' };

export function startSpec(id: SetId): ViewSpec {
  const set = setOf(id);
  return {
    set: id,
    show: 'list',
    cols: set.cols,
    sort: set.day ? { f: set.day, down: true } : { f: set.measure ?? set.cols[0], down: true },
    filters: set.start ? [{ f: set.start.f, in: set.start.values.map((value) => ({ value, label: value })), label: set.start.label }] : [],
    search: '',
    by: [set.by],
    measures: set.measure ? [{ f: set.measure, how: 'sum' }, COUNT] : [COUNT],
  };
}

/* ---------- fields ---------- */

const isFigure = (kind: FieldKind) => kind === 'number' || kind === 'qty' || kind === 'rate' || kind === 'money';
/** Figures that are also names of a kind: "GST 18%". */
const FIGURES_TO_GROUP = new Set(['gstPercent', 'creditDays', 'lines']);

export function dimOf(set: ExploreSet, dim: string): { field: Field; grain?: Grain } | undefined {
  const [id, grain] = dim.split('@');
  const field = fieldOf(set, id);
  if (!field || (grain && (field.kind !== 'day' || !GRAINS.some((g) => g.id === grain)))) return undefined;
  if (field.long || (isFigure(field.kind) && !FIGURES_TO_GROUP.has(field.id))) return undefined;
  return { field, grain: field.kind === 'day' ? ((grain as Grain) ?? 'month') : undefined };
}
export function dimLabel(set: ExploreSet, dim: string, say: Say = inEnglish): string {
  const d = dimOf(set, dim);
  if (!d) return dim;
  return d.grain ? say(`{field}, by ${GRAINS.find((g) => g.id === d.grain)!.label}`, { field: say(d.field.label) }) : say(d.field.label);
}
/** What a set can be added up by; a day once, by month to start with. */
export const dimsOf = (set: ExploreSet): string[] => set.fields.filter((f) => dimOf(set, f.id)).map((f) => (f.kind === 'day' ? `${f.id}@month` : f.id));

/** The ways a field can be measured. */
export function howsOf(field: Field): How[] {
  if (field.kind === 'rate') return ['avg', 'min', 'max'];
  if (isFigure(field.kind)) return ['sum', 'avg', 'min', 'max'];
  return field.long || field.kind === 'day' ? [] : ['distinct'];
}
export const firstHow = (field: Field): How => (field.kind === 'rate' || /^days/.test(field.id) || /percent|spread|idle|rise/i.test(field.id) ? 'avg' : howsOf(field)[0]);
export function measureLabel(set: ExploreSet, m: Measure, say: Say = inEnglish): string {
  if (m.how === 'count') return say(set.noun[1]).replace(/^./, (c) => c.toUpperCase());
  const label = say(fieldOf(set, m.f)?.label ?? m.f);
  return m.how === 'sum' ? label : m.how === 'distinct' ? `${say('Different')}: ${label}` : `${say(HOW_LABELS[m.how])}: ${label}`;
}
export const measureKind = (set: ExploreSet, m: Measure): FieldKind => (m.how === 'count' || m.how === 'distinct' ? 'number' : (fieldOf(set, m.f)?.kind ?? 'number'));

/* ---------- a saved choice, read back ---------- */

const isText = (v: unknown): v is string => typeof v === 'string';
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A saved choice, with whatever the app no longer knows left out. Nothing when its list is gone. */
export function readSpec(saved: unknown): ViewSpec | undefined {
  const s = (saved ?? {}) as Partial<ViewSpec>;
  if (!SETS.some((x) => x.id === s.set)) return undefined;
  const set = setOf(s.set!);
  const start = startSpec(set.id);
  const known = (id: string) => Boolean(fieldOf(set, id));
  const cols = [...new Set(list(s.cols).filter(isText).filter(known))];
  const by = [...new Set(list(s.by).filter(isText).filter((d) => dimOf(set, d)))].slice(0, MAX_BY);
  const measures = (list(s.measures) as Measure[]).filter((m) => m && (m.how === 'count' || (fieldOf(set, m.f) && howsOf(fieldOf(set, m.f)!).includes(m.how)))).slice(0, MAX_MEASURES);
  const order = s.order && (s.order.m === 'name' || (typeof s.order.m === 'number' && s.order.m < measures.length)) ? { m: s.order.m, down: Boolean(s.order.down) } : undefined;
  return {
    set: set.id,
    show: s.show === 'totals' || s.show === 'chart' ? s.show : 'list',
    cols: cols.length ? cols : start.cols,
    sort: s.sort && known(s.sort.f) ? { f: s.sort.f, down: Boolean(s.sort.down) } : start.sort,
    filters: (list(s.filters) as Filter[]).filter((f) => f && isText(f.f) && (f.f.includes('@') ? dimOf(set, f.f) : known(f.f))),
    search: isText(s.search) ? s.search : '',
    by: by.length ? by : start.by,
    across: isText(s.across) && dimOf(set, s.across) && !by.includes(s.across) ? s.across : undefined,
    measures: measures.length ? measures : start.measures,
    order,
    on: isText(s.on) && (s.on === '' || fieldOf(set, s.on)?.kind === 'day') ? s.on : undefined,
    chart: s.chart === 'bars' || s.chart === 'columns' || s.chart === 'line' ? s.chart : undefined,
    compare: s.compare === 'before' || s.compare === 'year' ? s.compare : undefined,
  };
}

/* ---------- values ---------- */

const collate = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** A day under its week (from Monday), month, quarter or April-to-March year. */
function grained(day: string, grain: Grain): NamedValue {
  if (!day) return { value: '', label: 'No date' };
  const [y, m] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))];
  const fy = m >= 4 ? y : y - 1;
  const years = `${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
  switch (grain) {
    case 'day':
      return { value: day, label: formatDate(day) };
    case 'week': {
      const at = utc(day);
      const monday = new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
      return { value: monday, label: `Week of ${formatDate(monday)}` };
    }
    case 'month':
      return { value: day.slice(0, 7), label: monthFormat.format(utc(`${day.slice(0, 7)}-01`)) };
    case 'quarter': {
      const q = Math.floor(((m + 8) % 12) / 3) + 1;
      return { value: `${fy}-Q${q}`, label: `${['Apr to Jun', 'Jul to Sep', 'Oct to Dec', 'Jan to Mar'][q - 1]} ${q === 4 ? fy + 1 : fy}` };
    }
    case 'fy':
      return { value: String(fy), label: `FY ${years}` };
  }
}

/** For the middle of a sentence: "PO date" and "UTR" keep their capitals. */
export const inWords = (label: string) => label.replace(/^(?![A-Z]{2})./, (c) => c.toLowerCase());
const NONE = (field: Field) => `No ${inWords(field.label)}`;
const named = (v: string | number | undefined, field: Field): NamedValue => {
  const label = v === undefined ? '' : String(v).trim();
  return { value: label.toLowerCase(), label: label || NONE(field) };
};

/** Everything a row counts under: one value, or each of the materials of a PO. */
export function picksOf(row: ExploreRow, { field, grain }: { field: Field; grain?: Grain }): NamedValue[] {
  const v = row.cells[field.id];
  if (grain) return [grained(typeof v === 'string' ? v : '', grain)];
  if (Array.isArray(v)) return v.length ? v.map((x) => named(x, field)) : [named(undefined, field)];
  return [named(v, field)];
}
const SEVERAL = '~several';
/** The one value a row is added up under, so that nothing is counted twice. */
function placeOf(row: ExploreRow, dim: { field: Field; grain?: Grain }): NamedValue {
  const all = picksOf(row, dim);
  return all.length > 1 ? { value: SEVERAL, label: `Several (${dim.field.label.toLowerCase()})` } : all[0];
}

/* ---------- filters ---------- */

const isEmpty = (v: Cell) => v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function test(set: ExploreSet, filter: Filter): ((row: ExploreRow) => boolean) | undefined {
  const dim = dimOf(set, filter.f);
  const field = fieldOf(set, filter.f.split('@')[0]);
  if (!field) return undefined;
  const tests: ((row: ExploreRow) => boolean)[] = [];
  if (filter.in?.length) {
    const wanted = new Set(filter.in.map((p) => p.value));
    const of = dim ?? { field };
    const hit = filter.only ? (row: ExploreRow) => wanted.has(placeOf(row, of).value) : (row: ExploreRow) => picksOf(row, of).some((p) => wanted.has(p.value));
    tests.push(filter.not ? (row) => !hit(row) : hit);
  }
  if (filter.has?.trim()) {
    const words = filter.has.toLowerCase().split(/\s+/).filter(Boolean);
    tests.push((row) => {
      const v = String(row.cells[field.id] ?? '').toLowerCase();
      return words.every((w) => v.includes(w)) !== Boolean(filter.not);
    });
  }
  const [min, max] = [filter.min, filter.max];
  if (min !== undefined && min !== '') tests.push((row) => !isEmpty(row.cells[field.id]) && (row.cells[field.id] as number | string) >= min);
  if (max !== undefined && max !== '') tests.push((row) => !isEmpty(row.cells[field.id]) && (row.cells[field.id] as number | string) <= max);
  if (filter.blank !== undefined) tests.push((row) => isEmpty(row.cells[field.id]) === filter.blank);
  return tests.length ? (row) => tests.every((t) => t(row)) : undefined;
}

/** What a chip says: "Site: Hatma, Narbhangpur", "Amount: from ₹1,00,000". */
export function filterText(set: ExploreSet, filter: Filter, say: Say = inEnglish): string {
  if (filter.label) return say(filter.label);
  const field = fieldOf(set, filter.f.split('@')[0]);
  const label = say(field?.label ?? filter.f);
  const said = (v: number | string) => (field ? cellText(v, field.kind) : String(v));
  if (filter.in?.length) {
    const names = filter.in.map((p) => labelSaid(say, set, filter.f, p));
    const shown = names.length > 3 ? `${names.slice(0, 2).join(', ')} ${say('and {n} more', { n: names.length - 2 })}` : names.join(', ');
    return `${label}: ${filter.not ? say('not {names}', { names: shown }) : shown}`;
  }
  if (filter.has?.trim()) return say(filter.not ? '{field} without "{words}"' : '{field} has "{words}"', { field: label, words: filter.has.trim() });
  if (filter.blank !== undefined) return `${label}: ${say(filter.blank ? 'none' : 'any')}`;
  const [min, max] = [filter.min, filter.max];
  if (min !== undefined && max !== undefined) return `${label}: ${say('{from} to {to}', { from: said(min), to: said(max) })}`;
  return `${label}: ${min !== undefined ? say('from {value}', { value: said(min) }) : say('up to {value}', { value: said(max ?? '') })}`;
}

const haystacks = new WeakMap<ExploreRow, string>();
function haystack(set: ExploreSet, row: ExploreRow): string {
  const known = haystacks.get(row);
  if (known !== undefined) return known;
  const words = set.fields.map((f) => { const v = row.cells[f.id]; return v === undefined ? '' : f.kind === 'day' ? `${v} ${formatDate(String(v))}` : Array.isArray(v) ? v.join(' ') : String(v); }).join(' ').toLowerCase();
  haystacks.set(row, words);
  return words;
}

export interface Found {
  rows: ExploreRow[];
  /** Left out only because they have no such date. */
  undated: number;
}

/** The day field the dates at the top apply to, if any. */
export const dayField = (set: ExploreSet, spec: Pick<ViewSpec, 'on'>): string | undefined => (set.day ? (spec.on ?? set.day) || undefined : undefined);

/** The rows that match the dates, the filters and the search. `skip` leaves one filter out, for its own choices. */
export function findRows(all: readonly ExploreRow[], spec: ViewSpec, range: DayRange, skip?: string): Found {
  const set = setOf(spec.set);
  const tests = spec.filters.filter((f) => f.f !== skip).map((f) => test(set, f)).filter((t) => t !== undefined);
  const words = spec.search.toLowerCase().split(/\s+/).filter(Boolean);
  const day = dayField(set, spec);
  const everyDay = range.from <= '1900-01-01' && range.to >= '2999-12-31';
  let undated = 0;
  const rows = all.filter((row) => {
    if (!tests.every((t) => t(row))) return false;
    if (words.length && !words.every((w) => haystack(set, row).includes(w))) return false;
    if (!day || everyDay) return true;
    const d = row.cells[day];
    if (typeof d !== 'string' || !d) {
      undated++;
      return false;
    }
    return d >= range.from && d <= range.to;
  });
  return { rows, undated };
}

export interface Choice extends NamedValue {
  count: number;
}
/** The values a filter offers, with how many rows each would show. Days latest first, names A to Z. */
export function choicesOf(rows: readonly ExploreRow[], set: ExploreSet, dimId: string): Choice[] {
  const dim = dimOf(set, dimId) ?? { field: fieldOf(set, dimId)! };
  const found = new Map<string, Choice>();
  for (const row of rows)
    for (const p of picksOf(row, dim)) {
      const held = found.get(p.value);
      if (held) held.count++;
      else found.set(p.value, { ...p, count: 1 });
    }
  return [...found.values()].sort((a, b) => Number(a.value === '') - Number(b.value === '') || (dim.grain ? b.value.localeCompare(a.value) : collate.compare(a.label, b.label)));
}

/** The rows in the order chosen; where there is no value, last either way. */
export function sortRows(rows: readonly ExploreRow[], sort: ViewSpec['sort']): ExploreRow[] {
  if (!sort) return [...rows];
  const way = sort.down ? -1 : 1;
  return [...rows].sort((a, b) => {
    const [x, y] = [a.cells[sort.f], b.cells[sort.f]];
    if (isEmpty(x) || isEmpty(y)) return Number(isEmpty(x)) - Number(isEmpty(y));
    return typeof x === 'number' && typeof y === 'number' ? (x - y) * way : collate.compare(String(x), String(y)) * way;
  });
}

/* ---------- adding up ---------- */

export interface Figure {
  value?: number;
  unit?: string;
  /** Quantities in several units, which have no total. */
  mixed?: boolean;
}

export function measure(rows: readonly ExploreRow[], set: ExploreSet, m: Measure): Figure {
  if (m.how === 'count') return { value: rows.length };
  if (m.how === 'distinct') {
    const field = fieldOf(set, m.f)!;
    return { value: new Set(rows.flatMap((r) => picksOf(r, { field }).map((p) => p.value)).filter(Boolean)).size };
  }
  const kind = fieldOf(set, m.f)?.kind;
  const having = rows.filter((r) => typeof r.cells[m.f] === 'number');
  if (!having.length) return {};
  let unit: string | undefined;
  if (kind === 'qty' || kind === 'rate') {
    const units = new Map(having.map((r) => [String(r.cells.unit ?? '').toLowerCase(), String(r.cells.unit ?? '')]));
    if (units.size > 1) return { mixed: true };
    if (kind === 'qty') unit = [...units.values()][0] || undefined;
  }
  const values = having.map((r) => r.cells[m.f] as number);
  const total = () => (kind === 'money' ? sumMoney(values) : sumQty(values));
  const round = kind === 'money' || kind === 'rate' ? roundMoney : roundQty;
  switch (m.how) {
    case 'sum':
      return { value: total(), unit };
    case 'avg':
      return { value: round((kind === 'rate' ? values.reduce((a, b) => a + b, 0) : total()) / values.length), unit };
    case 'min':
      return { value: values.reduce((a, b) => Math.min(a, b)), unit };
    case 'max':
      return { value: values.reduce((a, b) => Math.max(a, b)), unit };
  }
}

export interface Group extends NamedValue {
  dim: string;
  rows: ExploreRow[];
  figures: Figure[];
  inner: Group[];
}

/** The rows under each value of the first `by`, and within it of the next. */
export function groupRows(rows: readonly ExploreRow[], spec: ViewSpec, by: readonly string[] = spec.by): Group[] {
  const set = setOf(spec.set);
  const [dimId, ...rest] = by;
  const dim = dimId ? dimOf(set, dimId) : undefined;
  if (!dim) return [];
  const held = new Map<string, Group>();
  for (const row of rows) {
    const at = placeOf(row, dim);
    const g = held.get(at.value);
    if (g) g.rows.push(row);
    else held.set(at.value, { ...at, dim: dimId, rows: [row], figures: [], inner: [] });
  }
  const groups = [...held.values()];
  for (const g of groups) {
    g.figures = spec.measures.map((m) => measure(g.rows, set, m));
    g.inner = groupRows(g.rows, spec, rest);
  }
  // Months in their order unless asked otherwise; anything else by the first figure, the largest first
  const order = spec.order ?? (dim.grain ? { m: 'name' as const, down: false } : { m: 0, down: true });
  const way = order.down ? -1 : 1;
  const byName = (a: Group, b: Group) => (dim.grain ? a.value.localeCompare(b.value) : collate.compare(a.label, b.label));
  return groups.sort((a, b) => {
    if (order.m === 'name') return Number(a.value === '') - Number(b.value === '') || byName(a, b) * way;
    const [x, y] = [a.figures[order.m]?.value, b.figures[order.m]?.value];
    if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined) || byName(a, b);
    return (x - y) * way || byName(a, b);
  });
}

/** The filters that show the rows behind a total. */
export const drillFilters = (path: readonly { dim: string; value: string; label: string }[]): Filter[] => path.map(({ dim, value, label }) => ({ f: dim, in: [{ value, label }], only: true }));

/** The list behind a total, a cell of a table or a bar: the same view, with those filters on it. */
export function drill(spec: ViewSpec, path: readonly { dim: string; value: string; label: string }[]): ViewSpec {
  const added = drillFilters(path);
  return { ...spec, show: 'list', filters: [...spec.filters.filter((f) => !added.some((a) => a.f === f.f && f.only)), ...added] };
}

export interface Series extends NamedValue {
  /** Folded into one because there are too many: it has no filter of its own. */
  rest?: string[];
}
/** The values spread across, by the first figure, the largest first, days in their order; what is over the limit is one "Other". */
export function acrossOf(rows: readonly ExploreRow[], spec: ViewSpec, limit: number): Series[] {
  if (!spec.across) return [];
  const set = setOf(spec.set);
  const grain = dimOf(set, spec.across)?.grain;
  const groups = groupRows(rows, { ...spec, order: undefined, measures: [spec.measures[0]] }, [spec.across]);
  const pick = ({ value, label }: Group): Series => ({ value, label });
  if (groups.length <= limit) return groups.map(pick);
  // The latest months, or the largest
  const [kept, rest] = grain ? [groups.slice(-(limit - 1)), groups.slice(0, -(limit - 1))] : [groups.slice(0, limit - 1), groups.slice(limit - 1)];
  const other: Series = { value: '~other', label: grain ? 'Earlier' : `Other (${rest.length})`, rest: rest.map((g) => g.value) };
  return grain ? [other, ...kept.map(pick)] : [...kept.map(pick), other];
}
/** The first figure of a group's rows under each value across. */
export function spread(rows: readonly ExploreRow[], spec: ViewSpec, series: readonly Series[]): (Figure & { count: number })[] {
  const set = setOf(spec.set);
  const dim = spec.across ? dimOf(set, spec.across) : undefined;
  if (!dim) return [];
  const at = new Map<string, number>();
  series.forEach((s, i) => (s.rest ?? [s.value]).forEach((v) => at.set(v, i)));
  const held: ExploreRow[][] = series.map(() => []);
  for (const row of rows) held[at.get(placeOf(row, dim).value) ?? -1]?.push(row);
  return held.map((r) => ({ ...(r.length ? measure(r, set, spec.measures[0]) : {}), count: r.length }));
}

/* ---------- two periods side by side ---------- */

const monthsOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const lastDayOf = (month: number) => new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).getUTCDate();
/** The day so many months earlier; the end of a month stays the end of one. */
function monthsBack(day: string, months: number, keepEnd: boolean): string {
  const from = monthsOf(day);
  const to = from - months;
  const d = Number(day.slice(8, 10));
  const end = lastDayOf(to);
  return `${Math.floor(to / 12)}-${String((to % 12) + 1).padStart(2, '0')}-${String(keepEnd && d === lastDayOf(from) ? end : Math.min(d, end)).padStart(2, '0')}`;
}
const daysOn = (day: string, n: number) => new Date(utc(day) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The two periods compared: the dates chosen, only as far as today, and as many days before them. Dates from the 1st
 * go back by whole months, so 1 to 25 December is held against 1 to 25 November. None for all dates.
 */
export function comparedRanges(range: DayRange, today: string, with_: Compared): { now: DayRange; before: DayRange } | undefined {
  if (range.from <= '1900-01-01' || range.from > today) return undefined;
  const now = { from: range.from, to: range.to < today ? range.to : today };
  if (with_ === 'year') return { now, before: { from: monthsBack(now.from, 12, false), to: monthsBack(now.to, 12, true) } };
  if (now.from.endsWith('-01')) {
    const months = monthsOf(now.to) - monthsOf(now.from) + 1;
    return { now, before: { from: monthsBack(now.from, months, false), to: monthsBack(now.to, months, true) } };
  }
  const days = Math.round((utc(now.to) - utc(now.from)) / 86_400_000) + 1;
  return { now, before: { from: daysOn(now.from, -days), to: daysOn(now.from, -1) } };
}

export interface Change {
  /** Up or down by, in percent; none when there was nothing before. */
  percent?: number;
  way: 'up' | 'down' | 'same';
}
export function changeOf(now: Figure | undefined, before: Figure | undefined): Change | undefined {
  if (now?.mixed || before?.mixed || (now?.unit ?? before?.unit) !== (before?.unit ?? now?.unit)) return undefined;
  const [a, b] = [now?.value ?? 0, before?.value ?? 0];
  if (a === b) return { way: 'same', ...(b ? { percent: 0 } : {}) };
  return { way: a > b ? 'up' : 'down', ...(b ? { percent: Math.round(Math.abs((a - b) / b) * 1000) / 10 } : {}) };
}

export interface ComparedGroup {
  /** Without its rows when it was there only before. */
  now?: Group;
  before?: Group;
  value: string;
  label: string;
  dim: string;
  inner: ComparedGroup[];
}
/** The groups of both periods, matched by name: those of now in their order, then those there were only before. */
export function comparedGroups(now: readonly Group[], before: readonly Group[]): ComparedGroup[] {
  const held = new Map(before.map((g) => [g.value, g]));
  const pair = (a: Group | undefined, b: Group | undefined): ComparedGroup => {
    const { value, label, dim } = (a ?? b)!;
    return { now: a, before: b, value, label, dim, inner: comparedGroups(a?.inner ?? [], b?.inner ?? []) };
  };
  const names = new Set(now.map((g) => g.value));
  return [...now.map((g) => pair(g, held.get(g.value))), ...before.filter((g) => !names.has(g.value)).map((g) => pair(undefined, g))];
}

/* ---------- in words ---------- */

export function cellText(v: Cell, kind: FieldKind): string {
  if (isEmpty(v)) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'string') return kind === 'day' ? formatDate(v) : v;
  return kind === 'money' || kind === 'rate' ? formatINR(v!) : formatQty(v);
}
export function figureText(f: Figure | undefined, kind: FieldKind, say: Say = inEnglish): string {
  if (!f || (f.value === undefined && !f.mixed)) return '–';
  if (f.mixed) return say('Mixed units');
  return `${cellText(f.value, kind)}${f.unit ? ` ${f.unit}` : ''}`;
}
/** "₹1.2 Cr", for an axis. */
export function shortFigure(v: number, kind: FieldKind): string {
  const sign = kind === 'money' || kind === 'rate' ? '₹' : '';
  const size = Math.abs(v);
  const [by, unit] = size >= 1e7 ? [1e7, ' Cr'] : size >= 1e5 ? [1e5, ' L'] : size >= 1e3 ? [1e3, 'k'] : [1, ''];
  return `${v < 0 ? '-' : ''}${sign}${Number((size / by).toFixed(size / by >= 100 ? 0 : 1))}${unit}`;
}
/** Fields whose words are the app's own: a status, a step, yes or no. Any other cell is as people typed it. */
const APP_WORDS = new Set(['status', 'next', 'stage', 'standsAt', 'counted', 'priority', 'how', 'from', 'challan', 'source', 'rest', 'proof', 'file', 'type', 'mode', 'age', 'reason', 'level', 'rateFrom', 'kind', 'active', 'listed', 'bankSaved', 'role', 'account', 'on', 'result', 'mark', 'store', 'again', 'action', 'owner']);
/** A cell on the screen, in its language. */
export function cellSaid(say: Say, value: Cell, field: Pick<Field, 'id' | 'kind'>): string {
  if (!APP_WORDS.has(field.id) || value === undefined) return cellText(value, field.kind);
  return Array.isArray(value) ? value.map((v) => say(v)).join(', ') : typeof value === 'string' ? say(value) : cellText(value, field.kind);
}

/** The name of a group or of a choice: a status in the language of the screen, a site as it is. */
export function labelSaid(say: Say, set: ExploreSet, dim: string, { value, label }: NamedValue): string {
  const of = dimOf(set, dim);
  if (say === inEnglish || !of || of.grain) return value === '' && of?.grain ? say(label) : label;
  if (value === '') return say('No {field}', { field: say(of.field.label) });
  if (value === SEVERAL) return `${say('Several')} (${say(of.field.label)})`;
  return APP_WORDS.has(of.field.id) ? say(label) : label;
}

/** Whether each line of the totals can be held against the same line of the period before: not months, which have none. */
export const comparesLines = (spec: ViewSpec): boolean => !spec.across && (spec.show === 'chart' ? spec.by.slice(0, 1) : spec.by).every((d) => !dimOf(setOf(spec.set), d)?.grain);

export interface ComparedRows {
  now: DayRange;
  before: DayRange;
  rows: ExploreRow[];
}
/** The rows of the period a view is compared with. Lists of things with no day of their own have none. */
export function rowsBefore(all: readonly ExploreRow[], spec: ViewSpec, range: DayRange, today: string): ComparedRows | undefined {
  const at = spec.compare && dayField(setOf(spec.set), spec) ? comparedRanges(range, today, spec.compare) : undefined;
  return at && { ...at, rows: findRows(all, spec, at.before).rows };
}

export const countText = (n: number, [one, many]: [string, string]) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** What a view is, for a name to save it under and for the board: "Purchase orders by site". */
export function specTitle(spec: ViewSpec, say: Say = inEnglish): string {
  const set = setOf(spec.set);
  if (spec.show === 'list') return say(set.title);
  const name = (d: string) => { const x = dimOf(set, d)!; return x.grain ? say(GRAINS.find((g) => g.id === x.grain)!.label) : inWords(say(x.field.label)); };
  const by = [...(spec.show === 'chart' ? spec.by.slice(0, 1) : spec.by), ...(spec.across ? [spec.across] : [])].map(name).reduce((a, b) => say('{a} and {b}', { a, b }));
  const first = spec.measures[0];
  return say('{what} by {names}', { what: `${say(set.title)}${first.how === 'count' ? '' : `, ${inWords(measureLabel(set, first, say))}`}`, names: by });
}

/* ---------- the table on screen and in a file ---------- */

export interface Table {
  columns: { label: string; kind: FieldKind }[];
  rows: Cell[][];
  total?: Cell[];
}

const totalled = (field: Field) => firstHow(field) === 'sum' && (field.kind === 'money' || field.kind === 'qty');

/** The foot of a list: its money, and its quantities where they are all in one unit. */
export const listTotals = (rows: readonly ExploreRow[], set: ExploreSet, cols: readonly string[]): (Figure | undefined)[] =>
  cols.map((c) => { const field = fieldOf(set, c)!; return totalled(field) && c !== 'balance' ? measure(rows, set, { f: c, how: 'sum' }) : undefined; });

export function listTable(rows: readonly ExploreRow[], spec: ViewSpec): Table {
  const set = setOf(spec.set);
  const totals = listTotals(rows, set, spec.cols);
  return {
    columns: spec.cols.map((c) => { const f = fieldOf(set, c)!; return { label: f.label, kind: f.kind }; }),
    rows: sortRows(rows, spec.sort).map((r) => spec.cols.map((c) => r.cells[c])),
    ...(totals.some((t) => t?.value !== undefined) ? { total: totals.map((t, i) => (t?.value !== undefined ? t.value : i === 0 ? 'Total' : undefined)) } : {}),
  };
}

const ACROSS_IN_FILE = 60;
export function totalsTable(rows: readonly ExploreRow[], spec: ViewSpec, before?: readonly ExploreRow[]): Table {
  const set = setOf(spec.set);
  if (before && comparesLines(spec)) return comparedTable(rows, before, spec);
  const series = acrossOf(rows, spec, ACROSS_IN_FILE);
  const columns: Table['columns'] = spec.by.map((d) => ({ label: dimLabel(set, d), kind: 'text' }));
  const withUnit = !spec.across && spec.measures.some((m) => measureKind(set, m) === 'qty');
  if (spec.across) columns.push(...series.map((s) => ({ label: s.label, kind: measureKind(set, spec.measures[0]) })), { label: 'Total', kind: measureKind(set, spec.measures[0]) });
  else columns.push(...spec.measures.map((m) => ({ label: measureLabel(set, m), kind: measureKind(set, m) })), ...(withUnit ? [{ label: 'Unit', kind: 'text' as const }] : []));
  const said = (f: Figure): Cell => (f.mixed ? 'Mixed units' : f.value);
  const figures = (of: readonly ExploreRow[]): Cell[] => {
    const all = spec.measures.map((m) => measure(of, set, m));
    return spec.across ? [...spread(of, spec, series).map(said), said(all[0])] : [...all.map(said), ...(withUnit ? [all.find((f) => f.unit)?.unit] : [])];
  };
  const lines: Cell[][] = [];
  const walk = (groups: Group[], path: string[]) => {
    for (const g of groups) {
      if (g.inner.length) walk(g.inner, [...path, g.label]);
      else lines.push([...path, g.label, ...figures(g.rows)]);
    }
  };
  walk(groupRows(rows, spec), []);
  return { columns, rows: lines, total: [...spec.by.map((_, i) => (i === 0 ? 'Total' : undefined)), ...figures(rows)] };
}

/** Each figure, what it was before and the change in percent. */
function comparedTable(rows: readonly ExploreRow[], before: readonly ExploreRow[], spec: ViewSpec): Table {
  const set = setOf(spec.set);
  const said = (f: Figure | undefined): Cell => (f?.mixed ? 'Mixed units' : f?.value);
  const cells = (now: Figure[] | undefined, then: Figure[] | undefined): Cell[] => spec.measures.flatMap((_, i) => { const c = changeOf(now?.[i], then?.[i]); return [said(now?.[i]), said(then?.[i]), c?.percent === undefined ? undefined : c.way === 'down' ? -c.percent : c.percent]; });
  const lines: Cell[][] = [];
  const walk = (groups: ComparedGroup[], path: string[]) => {
    for (const g of groups) {
      if (g.inner.length) walk(g.inner, [...path, g.label]);
      else lines.push([...path, g.label, ...cells(g.now?.figures, g.before?.figures)]);
    }
  };
  walk(comparedGroups(groupRows(rows, spec), groupRows(before, spec)), []);
  const all = (of: readonly ExploreRow[]) => spec.measures.map((m) => measure(of, set, m));
  return {
    columns: [...spec.by.map((d) => ({ label: dimLabel(set, d), kind: 'text' as const })), ...spec.measures.flatMap((m) => { const label = measureLabel(set, m); const kind = measureKind(set, m); return [{ label, kind }, { label: `${label}, before`, kind }, { label: 'Change %', kind: 'number' as const }]; })],
    rows: lines,
    total: [...spec.by.map((_, i) => (i === 0 ? 'Total' : undefined)), ...cells(all(rows), all(before))],
  };
}

export type FileFormat = 'xlsx' | 'pdf' | 'csv';

/** What is on the screen as a file: the totals with the records behind them in Excel, the one table shown in PDF and CSV. */
export function exploreFile(rows: readonly ExploreRow[], spec: ViewSpec, dates: string, format: FileFormat, at = new Date(), before?: { rows: readonly ExploreRow[]; dates: string }): { name: string; type: string; bytes: Uint8Array } {
  const set = setOf(spec.set);
  const title = specTitle(spec);
  const main = spec.show === 'list' ? listTable(rows, spec) : totalsTable(rows, spec.show === 'chart' ? { ...spec, by: spec.by.slice(0, 1) } : spec, before?.rows);
  const filters = [...(before && spec.show !== 'list' && comparesLines(spec) ? [`Compared with: ${before.dates}`] : []), ...spec.filters.map((f) => filterText(set, { ...f, label: undefined })), ...(spec.search.trim() ? [`Search: ${spec.search.trim()}`] : [])];
  const name = `AmarInfra_${title.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 70)}`;
  if (format === 'csv') return { name: `${name}.csv`, type: 'text/csv;charset=utf-8', bytes: new TextEncoder().encode(`\uFEFF${buildCsv(main.columns.map((c) => c.label), [...main.rows].map((r) => r.map(flat)))}`) };
  if (format === 'pdf') return { name: `${name}.pdf`, type: 'application/pdf', bytes: new Uint8Array(explorePdf(main, { title, dates, filters, count: countText(rows.length, set.noun), note: set.note, at }).output('arraybuffer')) };
  const about: XlsxCell[][] = [
    ['Amar Infra, data from Explore'],
    ['View', title],
    ['Records', countText(rows.length, set.noun)],
    ['Dates', dates],
    ['Filters', filters.length ? filters.join('; ') : 'None'],
    ['Taken on', at.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })],
    ...(set.note ? [['Note', set.note]] : []),
  ];
  const sheets = [{ name: 'About', rows: about, widths: [16, 90], boldRows: [0] }, ...(spec.show === 'list' ? [] : [tableSheet('Added up', main)]), tableSheet('Records', listTable(rows, spec))];
  return { name: `${name}.xlsx`, type: XLSX_TYPE, bytes: xlsxBytes(sheets, at) };
}
/** A table as a sheet: its heads and total in bold, days as dates. */
export const tableSheet = (name: string, t: Table): XlsxSheet => ({
  name,
  rows: [t.columns.map((c) => c.label), ...t.rows.map((r) => r.map((v, i): XlsxCell => (t.columns[i].kind === 'day' && typeof v === 'string' && v ? { day: v } : flat(v)))), ...(t.total ? [t.total.map(flat)] : [])] as XlsxCell[][],
  widths: t.columns.map((c, i) => Math.min(48, Math.max(11, c.label.length + 3, ...t.rows.slice(0, 200).map((r) => cellText(r[i], c.kind).length + 2)))),
  boldRows: [0, ...(t.total ? [t.rows.length + 1] : [])],
  filterRows: t.rows.length + 1,
});
const flat = (v: Cell): string | number | undefined => (Array.isArray(v) ? v.join(', ') : v);

/** As many columns as a page across holds and can be read. */
const PDF_COLUMNS = 12;
function explorePdf(t: Table, about: { title: string; dates: string; filters: string[]; count: string; note?: string; at: Date }): jsPDF {
  const shown = t.columns.slice(0, PDF_COLUMNS);
  // Room for the longest word as well: a number cut in two cannot be read
  const room = (said: string) => Math.max(said.length * 0.8, ...said.split(' ').map((w) => w.length * 1.1));
  const width = (i: number) => Math.min(30, Math.max(8, t.columns[i].label.length, ...t.rows.slice(0, 100).map((r) => (t.columns[i].kind === 'day' ? 11 : room(cellText(r[i], t.columns[i].kind))))));
  const print = (row: Cell[]) => shown.map((c, i) => (typeof row[i] === 'number' && (c.kind === 'money' || c.kind === 'rate') ? listPdfMoney(row[i] as number) : cellText(row[i], typeof row[i] === 'string' && c.kind !== 'day' ? 'text' : c.kind)));
  return generateListPDF({
    title: about.title.toUpperCase(),
    subtitle: about.dates,
    filters: about.filters,
    plain: { heading: about.count, intro: `Filters: ${about.filters.length ? about.filters.join('; ') : 'none'}.` },
    columns: shown.map((c, i) => ({ header: c.label, width: width(i), align: isFigure(c.kind) ? 'right' : 'left' })),
    rows: t.rows.map(print),
    ...(t.total ? { totals: print(t.total) } : {}),
    notes: [...(t.columns.length > PDF_COLUMNS ? [`The first ${PDF_COLUMNS} of ${t.columns.length} columns. Excel has them all.`] : []), ...(about.note ? [about.note] : [])],
    printedAt: about.at,
  });
}

/** The board of a login that has not made its own. */
export const STARTER_BOARD: { name: string; spec: ViewSpec }[] = [
  view('Ordered by month', 'orders', { by: ['date@month'], show: 'chart', chart: 'columns' }),
  view('Spend by site', 'orders', { by: ['site'], show: 'chart' }),
  view('Owed by party', 'owed', { by: ['party'], show: 'chart' }),
  view('Paid by month', 'payments', { by: ['date@month'], show: 'chart', chart: 'columns' }),
  view('Buying by material', 'order-items', { by: ['material'], show: 'chart' }),
  view('POs by where they stand', 'orders', { by: ['stage'], show: 'totals' }),
  view('Site by party, ordered', 'orders', { by: ['site'], across: 'party', show: 'totals', measures: [{ f: 'amount', how: 'sum' }] }),
  view('Dearer than the last rate', 'rate-check', { by: ['party'], show: 'chart' }),
  view('Stock running low', 'stock', { filters: [{ f: 'level', in: [{ value: 'running low', label: 'Running low' }, { value: 'below zero', label: 'Below zero' }] }], cols: ['item', 'store', 'inHand', 'unit', 'minimum'], sort: { f: 'inHand', down: false } }),
];
function view(name: string, id: SetId, more: Partial<ViewSpec>): { name: string; spec: ViewSpec } {
  return { name, spec: { ...startSpec(id), ...more } };
}
