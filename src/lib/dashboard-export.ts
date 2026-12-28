import type { jsPDF } from 'jspdf';
import type { PurchaseOrder } from '@/types';
import { formatQty, lineAmount, lineTax, roundMoney, subtractMoney, sumMoney, sumQty } from './amounts';
import { buildCsv } from './csv-export';
import {
  approvedRows,
  billRows,
  deliveryRows,
  dieselLines,
  lowStockRows,
  orderRows,
  owedAt,
  paymentRows,
  raisedRows,
  returnRows,
  stockRows,
  type DashboardData,
  type DayRange,
  type FigureRow,
} from './dashboard-rows';
import { labelSite, poLineOf, resolveMaterialCategory } from './finance';
import { creditorOwnerLookup, NO_OWNER_LABEL } from './invoice-queue-export';
import { generateListPDF, listPdfMoney } from './pdf-generator';
import { poDateOf } from './step-dates';
import { formatDate, formatINR } from './utils';
import { XLSX_TYPE, xlsxBytes, zipStored, type XlsxCell, type XlsxSheet } from './xlsx-writer';

/**
 * The Downloads screen of the Director's Home (Sunny, 25 Dec): any of its lists, for any dates, sites, parties,
 * materials and so on, added up by up to three of these, as Excel, PDF or CSV. The records are those of the End of day
 * and End of month screens (dashboard-rows.ts), so a file and a screen of the same dates agree.
 */

export type ExportListId = 'raised' | 'approved' | 'orders' | 'items' | 'deliveries' | 'bills' | 'payments' | 'owed' | 'diesel' | 'stock-out' | 'stock-in' | 'stock-low' | 'returns';
export type ExportDim = 'site' | 'party' | 'material' | 'item' | 'owner' | 'vehicle' | 'store' | 'status' | 'month' | 'day';

/** One line of a list, with everything a column, a filter or a sum can ask of it. */
export interface ExportRow {
  id: string;
  day: string;
  siteId: string;
  site: string;
  number?: string;
  party?: string;
  owner?: string;
  materials?: string[];
  item?: string;
  vehicle?: string;
  store?: string;
  po?: string;
  person?: string;
  kind?: string;
  reference?: string;
  due?: string;
  daysLate?: number;
  age?: string;
  qty?: number;
  unit?: string;
  rate?: number;
  gst?: number;
  tds?: number;
  amount?: number;
  status?: string;
}

type ColumnKind = 'text' | 'day' | 'number' | 'money';
interface ExportColumn {
  label: string;
  kind: ColumnKind;
  /** Characters wide in Excel. */
  chars: number;
  /** Share of the PDF's width; a column without one is in Excel and CSV only. */
  pdf?: number;
  value: (row: ExportRow) => string | number | undefined;
}

export interface ExportListDef {
  id: ExportListId;
  title: string;
  noun: [string, string];
  /** What the list can be filtered and added up by. */
  has: ExportDim[];
  money: boolean;
  /** Whether it shows how things stand on the last day, not what happened between the dates. */
  standing?: boolean;
  columns: ExportColumn[];
}

const text = (label: string, value: ExportColumn['value'], chars: number, pdf?: number): ExportColumn => ({ label, kind: 'text', value, chars, pdf });
const materialsOf = (r: ExportRow) => (r.materials ?? []).join(', ');

const dated = (label: string): ExportColumn => ({ label, kind: 'day', value: (r) => r.day, chars: 13, pdf: 9 });
const siteCol = text('Site', (r) => r.site, 28, 17);
const partyCol = text('Party', (r) => r.party, 30, 18);
const ownerCol = text('Creditor owner', (r) => r.owner, 18);
const materialCol = text('Material', materialsOf, 22, 12);
const poCol = text('PO', (r) => r.po, 20, 14);
const storeCol = text('Store', (r) => r.store, 13, 10);
const qtyCol: ExportColumn = { label: 'Quantity', kind: 'number', value: (r) => r.qty, chars: 12, pdf: 8 };
const unitCol = text('Unit', (r) => r.unit, 9, 6);
const moneyCol = (label: string, value: ExportColumn['value'], pdf?: number): ExportColumn => ({ label, kind: 'money', value, chars: 16, pdf });
const amountCol = moneyCol('Amount (Rs.)', (r) => r.amount, 11);
const rateCol = moneyCol('Rate before GST (Rs.)', (r) => r.rate, 9);
const statusCol = (label = 'Status') => text(label, (r) => r.status, 20, 11);

const BY_DATE: ExportDim[] = ['month', 'day'];

export const EXPORT_LISTS: ExportListDef[] = [
  {
    id: 'raised', title: 'Requirements raised', noun: ['requirement', 'requirements'], money: false, has: ['site', 'material', 'status', ...BY_DATE],
    columns: [dated('Date'), text('Requirement', (r) => r.item, 46, 34), siteCol, materialCol, text('Raised by', (r) => r.person, 20, 14), statusCol()],
  },
  {
    id: 'approved', title: 'Requirements approved', noun: ['requirement', 'requirements'], money: false, has: ['site', 'material', 'status', ...BY_DATE],
    columns: [dated('Approved on'), text('Requirement', (r) => r.item, 46, 34), siteCol, materialCol, text('Approved by', (r) => r.person, 20, 14), statusCol('Next step')],
  },
  {
    id: 'orders', title: 'Purchase orders', noun: ['purchase order', 'purchase orders'], money: true, has: ['site', 'party', 'material', 'owner', 'status', ...BY_DATE],
    columns: [dated('PO date'), poCol, siteCol, partyCol, ownerCol, materialCol, text('Items', (r) => r.item, 46), text('Raised by', (r) => r.person, 18), amountCol, statusCol()],
  },
  {
    id: 'items', title: 'Purchase order items', noun: ['item line', 'item lines'], money: true, has: ['site', 'party', 'material', 'item', 'owner', 'vehicle', 'status', ...BY_DATE],
    columns: [dated('PO date'), poCol, siteCol, partyCol, ownerCol, materialCol, text('Item', (r) => r.item, 32, 18), text('Vehicle', (r) => r.vehicle, 15), qtyCol, unitCol, rateCol, moneyCol('GST (Rs.)', (r) => r.gst), amountCol, text('PO status', (r) => r.status, 18)],
  },
  {
    id: 'deliveries', title: 'Deliveries received', noun: ['delivery', 'deliveries'], money: true, has: ['site', 'party', 'material', 'item', 'owner', 'status', ...BY_DATE],
    columns: [dated('Received on'), poCol, siteCol, partyCol, ownerCol, materialCol, text('Item', (r) => r.item, 32, 18), qtyCol, unitCol, text('Received by', (r) => r.person, 18), amountCol, statusCol('Receipt')],
  },
  {
    id: 'bills', title: 'Bills', noun: ['bill', 'bills'], money: true, has: ['site', 'party', 'material', 'owner', 'status', ...BY_DATE],
    columns: [dated('Bill date'), text('Bill no.', (r) => r.number, 18, 12), poCol, siteCol, partyCol, ownerCol, materialCol, text('Entered by', (r) => r.person, 18), amountCol, statusCol()],
  },
  {
    id: 'payments', title: 'Payments made', noun: ['payment', 'payments'], money: true, has: ['site', 'party', 'material', 'owner', 'status', ...BY_DATE],
    columns: [dated('Paid on'), text('Type', (r) => r.kind, 13, 8), text('Bill no.', (r) => r.number, 18, 11), poCol, siteCol, partyCol, ownerCol, materialCol, text('UTR', (r) => r.reference, 22, 12), text('Paid by', (r) => r.person, 18), moneyCol('TDS (Rs.)', (r) => r.tds), amountCol, statusCol('Mode')],
  },
  {
    id: 'owed', title: 'Owed to parties', noun: ['unpaid bill', 'unpaid bills'], money: true, standing: true, has: ['site', 'party', 'material', 'owner', 'status', ...BY_DATE],
    columns: [dated('Bill date'), text('Type', (r) => r.kind, 13, 8), text('Bill no.', (r) => r.number, 18, 12), poCol, siteCol, partyCol, ownerCol, materialCol, { label: 'Due on', kind: 'day', value: (r) => r.due, chars: 13, pdf: 9 }, { label: 'Days late', kind: 'number', value: (r) => r.daysLate, chars: 10 }, amountCol, statusCol('Age')],
  },
  {
    id: 'diesel', title: 'Diesel', noun: ['diesel line', 'diesel lines'], money: true, has: ['site', 'party', 'item', 'owner', 'vehicle', 'status', ...BY_DATE],
    columns: [dated('PO date'), poCol, text('Vehicle', (r) => r.vehicle, 18, 12), siteCol, partyCol, ownerCol, text('Fuel', (r) => r.item, 18, 10), { ...qtyCol, label: 'Litres' }, amountCol, text('PO status', (r) => r.status, 18)],
  },
  {
    id: 'stock-out', title: 'Issued from Head Office stock', noun: ['issue', 'issues'], money: true, has: ['site', 'item', 'store', ...BY_DATE],
    columns: [dated('Issued on'), text('Item', (r) => r.item, 40, 26), { ...siteCol, label: 'Sent to' }, text('Challan', (r) => r.number, 20, 14), storeCol, qtyCol, unitCol, rateCol, amountCol],
  },
  {
    id: 'stock-in', title: 'Received into Head Office stock', noun: ['receipt', 'receipts'], money: false, has: ['item', 'store', 'status', ...BY_DATE],
    columns: [dated('Received on'), text('Item', (r) => r.item, 40, 32), text('GRN', (r) => r.number, 20, 14), storeCol, qtyCol, unitCol, statusCol('How it came')],
  },
  {
    id: 'stock-low', title: 'Items running low', noun: ['item', 'items'], money: false, standing: true, has: ['item', 'store'],
    columns: [text('Item', (r) => r.item, 40, 40), storeCol, { ...qtyCol, label: 'In hand' }, unitCol, text('Set minimum', (r) => r.status, 20, 16)],
  },
  {
    id: 'returns', title: 'Returns and credit notes', noun: ['entry', 'entries'], money: true, has: ['site', 'party', 'material', 'owner', 'status', ...BY_DATE],
    columns: [dated('Entered on'), text('Type', (r) => r.kind, 13, 10), text('Number', (r) => r.number, 20, 13), poCol, siteCol, partyCol, ownerCol, materialCol, text('Details', (r) => r.item, 46), amountCol, statusCol('Reason or status')],
  },
];
export const exportList = (id: ExportListId): ExportListDef => EXPORT_LISTS.find((l) => l.id === id)!;

export const DIM_LABELS: Record<ExportDim, string> = {
  site: 'Site', party: 'Party', material: 'Material', item: 'Item', owner: 'Creditor owner', vehicle: 'Vehicle', store: 'Store', status: 'Status', month: 'Month', day: 'Day',
};
/** What records can be picked by; items, vehicles and days are for adding up. */
export const FILTER_DIMS = ['site', 'party', 'material', 'owner', 'store', 'status'] as const;
export type FilterDim = (typeof FILTER_DIMS)[number];
export const DIM_PLURALS: Record<FilterDim, string> = { site: 'sites', party: 'parties', material: 'materials', owner: 'creditor owners', store: 'stores', status: 'statuses' };

export const FREIGHT = 'Freight and charges';
const SEVERAL = 'Several materials';

const tidy = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const materialOfLine = (po: Pick<PurchaseOrder, 'material'>, line: { category?: string; item_name: string }) => resolveMaterialCategory({ category: line.category || po.material, item_name: line.item_name });
/** Each name once, however it was capitalised, A to Z. */
const unique = (names: readonly string[]) => [...new Map(names.map(tidy).filter(Boolean).map((n) => [n.toLowerCase(), n])).values()].sort((a, b) => a.localeCompare(b));

/** The rows of a list, before any filter: by date, oldest first (what is owed: the latest first; stock running low: as the screen has it). */
export function exportRows(data: DashboardData, id: ExportListId, range: DayRange, today: string): ExportRow[] {
  const pos = new Map(data.pos.map((p) => [p.id, p]));
  const ownerOf = creditorOwnerLookup(data.vendors);
  const ofParty = (vendorId: string | undefined, party: string) => ({ party, owner: ownerOf(vendorId, party) ?? NO_OWNER_LABEL });
  const base = (r: FigureRow): ExportRow => ({ id: r.id, day: r.day, siteId: r.siteId, site: r.site, number: r.number, person: r.person, status: r.status, amount: r.amount });
  const poNumbers = (r: FigureRow) => unique((r.poIds ?? []).map((p) => pos.get(p)?.po_number ?? '')).join(', ');
  const poMaterials = (r: FigureRow) => unique((r.poIds ?? []).flatMap((p) => { const po = pos.get(p); return po ? po.items.map((l) => materialOfLine(po, l)) : []; }));
  /** A record against one or more POs. */
  const onPO = (r: FigureRow): ExportRow => ({ ...base(r), ...ofParty(r.vendorId, r.party), po: poNumbers(r), materials: poMaterials(r) });
  const byDay = (rows: ExportRow[]) => rows.sort((a, b) => a.day.localeCompare(b.day) || (a.po ?? '').localeCompare(b.po ?? '', 'en', { numeric: true }));

  switch (id) {
    case 'raised':
    case 'approved': {
      const requirements = new Map(data.requirements.map((r) => [r.id, r]));
      return byDay(
        (id === 'raised' ? raisedRows : approvedRows)(data, range).map((r) => {
          const req = requirements.get(r.id)!;
          const lines = req.items ?? [];
          const item = lines.length > 1 ? lines.map((l) => tidy(`${l.item_name} ${formatQty(l.quantity)} ${l.unit}`)).join('; ') : r.entry;
          return { ...base(r), item, materials: unique(req.categories?.length ? req.categories : lines.length ? lines.map((l) => l.category) : [req.item_category]) };
        })
      );
    }
    case 'orders':
      return byDay(orderRows(data, range).map((r) => ({ ...onPO(r), item: pos.get(r.id)!.items.map((l) => tidy(l.item_name)).join('; ') })));
    case 'items':
      return byDay(
        orderRows(data, range).flatMap((r) => {
          const po = pos.get(r.id)!;
          const common = { ...onPO(r), person: undefined };
          const lines = po.items.map((l, i): ExportRow => {
            const before = lineAmount(l.quantity, l.rate);
            const gst = lineTax(l.quantity, l.rate, l.gst_percent);
            return { ...common, id: `${r.id}#${l.id || i}`, materials: [materialOfLine(po, l)], item: tidy(l.item_name), vehicle: l.for_vehicle_number || po.vehicle_number, qty: l.quantity, unit: l.unit, rate: l.rate, gst, amount: roundMoney(before + gst) };
          });
          // What the PO's total has over its lines, so the lines of a list add up to its POs
          const rest = subtractMoney(r.amount ?? 0, sumMoney(lines.map((l) => l.amount)));
          return rest ? [...lines, { ...common, id: `${r.id}#rest`, materials: [FREIGHT], item: 'Freight, other charges and rounding', amount: rest }] : lines;
        })
      );
    case 'deliveries': {
      const grns = new Map(data.grns.map((g) => [g.id, g]));
      return byDay(
        deliveryRows(data, range).map((r) => {
          const grn = grns.get(r.id)!;
          const po = pos.get(grn.po_id);
          const line = po && poLineOf(po, grn.item_name, grn.po_line_id);
          return { ...onPO(r), po: grn.po_number, item: tidy(grn.item_name), qty: grn.qty_received, unit: grn.unit, materials: po && line ? [materialOfLine(po, line)] : poMaterials(r) };
        })
      );
    }
    case 'bills':
      return byDay(billRows(data, range, 'bill date').map(onPO));
    case 'payments':
      return byDay(paymentRows(data, range).map((r) => ({ ...onPO(r), kind: r.advance ? 'Advance' : 'Bill payment', reference: r.utr, tds: r.tds || undefined })));
    case 'owed':
      return owedAt(data, range.to, today).rows.map((r) => ({
        ...onPO(r), ...ofParty(r.poIds?.map((p) => pos.get(p)?.vendor_id).find(Boolean), r.party), kind: r.status === 'Advance to pay' ? 'Advance' : 'Bill', due: r.dueDate, daysLate: (r.daysLate ?? 0) > 0 ? r.daysLate : undefined, status: r.age,
      }));
    case 'diesel':
      return byDay(
        dieselLines(data, range).map(({ po, line, vehicle, litres, amount }, i) => ({
          id: `${po.id}#${i}`, day: poDateOf(po), siteId: po.site_id, site: labelSite(po.site_id, data.sites, po.site_name).siteName, ...ofParty(po.vendor_id, po.vendor_name),
          po: po.po_number, vehicle, item: tidy(line.item_name), qty: litres, unit: 'L', amount, status: po.status,
        }))
      );
    case 'stock-out':
    case 'stock-in':
      return byDay(stockRows(data, range, id === 'stock-out' ? 'out' : 'in').map((r) => ({ ...base(r), number: r.person, person: undefined, item: r.entry, qty: r.qty, unit: r.unit, rate: r.rate, store: r.group })));
    case 'stock-low':
      return lowStockRows(data, today).map((r) => ({ ...base(r), item: r.entry, qty: r.qty, unit: r.unit, store: r.group }));
    case 'returns':
      return byDay(returnRows(data, range).map((r) => ({ ...onPO(r), kind: r.group, item: r.entry })));
  }
}

interface DimValue {
  /** What is compared: the same site, party or item however it was typed; days and months in their order. */
  key: string;
  label: string;
}
const named = (name: string | undefined, none: string): DimValue => ({ key: tidy(name).toLowerCase(), label: tidy(name) || none });
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Everything a row counts under: one value, or for the materials of a bill or PO each of them. */
function valuesOf(row: ExportRow, dim: ExportDim): DimValue[] {
  switch (dim) {
    case 'site':
      return [{ key: row.siteId || tidy(row.site).toLowerCase(), label: tidy(row.site) || 'No site' }];
    case 'material':
      return row.materials?.length ? row.materials.map((m) => named(m, '')) : [named('', 'No material')];
    case 'month':
      return [{ key: row.day.slice(0, 7), label: row.day ? monthFormat.format(Date.parse(`${row.day.slice(0, 7)}-01T00:00:00Z`)) : 'No date' }];
    case 'day':
      return [{ key: row.day, label: row.day ? formatDate(row.day) : 'No date' }];
    case 'vehicle':
      return [named(row.vehicle, 'No vehicle named')];
    default:
      return [named(row[dim], `No ${DIM_LABELS[dim].toLowerCase()}`)];
  }
}

export interface ExportPick {
  value: string;
  label: string;
}
export type ExportPicks = Partial<Record<FilterDim, ExportPick[]>>;

const picked = (picks: ExportPicks) => FILTER_DIMS.filter((d) => picks[d]?.length);

/** The filters in use that a list knows nothing of: it is then left out, never downloaded unfiltered. */
export const missingDims = (def: ExportListDef, picks: ExportPicks): FilterDim[] => picked(picks).filter((d) => !def.has.includes(d));

export function filterExport(rows: readonly ExportRow[], picks: ExportPicks): ExportRow[] {
  const sets = picked(picks).map((d) => [d, new Set(picks[d]!.map((p) => p.value))] as const);
  return rows.filter((row) => sets.every(([d, set]) => valuesOf(row, d).some((v) => set.has(v.key))));
}

/** The values these rows can be picked by, A to Z. */
export function exportChoices(rows: readonly ExportRow[], dim: FilterDim): ExportPick[] {
  const found = new Map<string, string>();
  for (const row of rows) for (const v of valuesOf(row, dim)) if (!found.has(v.key)) found.set(v.key, v.label);
  return [...found].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true, sensitivity: 'base' }));
}

export interface SumRow {
  labels: string[];
  count: number;
  /** Only when every row that has a quantity has it in the same unit. */
  qty?: number;
  unit?: string;
  amount: number;
}

function addUp(rows: readonly ExportRow[]): Omit<SumRow, 'labels'> {
  const withQty = rows.filter((r) => r.qty !== undefined);
  const units = new Set(withQty.map((r) => tidy(r.unit).toLowerCase()));
  return { count: rows.length, amount: sumMoney(rows.map((r) => r.amount)), ...(units.size === 1 ? { qty: sumQty(withQty.map((r) => r.qty)), unit: tidy(withQty[0].unit) } : {}) };
}

/** The dims a list can be added up by, of those asked for. */
export const dimsFor = (def: ExportListDef, by: readonly ExportDim[]) => by.filter((d) => def.has.includes(d));

/** The rows added up by each dim within the one before it: every site, in it every party, in that every month. */
export function sumExport(rows: readonly ExportRow[], by: readonly ExportDim[]): SumRow[] {
  const groups = new Map<string, { values: DimValue[]; rows: ExportRow[] }>();
  for (const row of rows) {
    const values = by.map((d) => {
      const all = valuesOf(row, d);
      // Counted once: a bill of cement and steel is under neither alone
      return all.length > 1 ? { key: '~', label: SEVERAL } : all[0];
    });
    const key = JSON.stringify(values.map((v) => v.key));
    const held = groups.get(key);
    if (held) held.rows.push(row);
    else groups.set(key, { values, rows: [row] });
  }
  const dated = by.map((d) => d === 'month' || d === 'day');
  return [...groups.values()]
    .sort((a, b) => {
      for (let i = 0; i < by.length; i++) {
        const [x, y] = [a.values[i], b.values[i]];
        const order = dated[i] ? x.key.localeCompare(y.key) : x.label.localeCompare(y.label, 'en', { numeric: true, sensitivity: 'base' }) || x.key.localeCompare(y.key);
        if (order) return order;
      }
      return 0;
    })
    .map((g) => ({ labels: g.values.map((v) => v.label), ...addUp(g.rows) }));
}

export interface ExportRequest {
  lists: ExportListId[];
  range: DayRange;
  picks: ExportPicks;
  /** Up to three, the outermost first; empty for the records alone. */
  by: ExportDim[];
}

export interface ExportPart {
  def: ExportListDef;
  /** Before the filters. */
  all: ExportRow[];
  rows: ExportRow[];
  /** Filters the list knows nothing of. Not empty: the list is left out. */
  missing: FilterDim[];
  /** What it is added up by. */
  by: ExportDim[];
}

export const exportParts = (data: DashboardData, request: ExportRequest, today: string): ExportPart[] => partsOf((id) => exportRows(data, id, request.range, today), request);

/** The same from rows already read, so a tick on the screen does not read every record again. */
export function partsOf(rowsOf: (id: ExportListId) => ExportRow[], { lists, picks, by }: Omit<ExportRequest, 'range'>): ExportPart[] {
  return EXPORT_LISTS.filter((l) => lists.includes(l.id)).map((def) => {
    const all = rowsOf(def.id);
    const missing = missingDims(def, picks);
    return { def, all, rows: missing.length ? [] : filterExport(all, picks), missing, by: dimsFor(def, by) };
  });
}

const countOf = (n: number, [one, many]: [string, string]) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** "12 purchase orders, ₹5,12,400". */
export const partText = ({ def, rows }: { def: ExportListDef; rows: readonly ExportRow[] }): string => `${countOf(rows.length, def.noun)}${def.money ? `, ${formatINR(sumMoney(rows.map((r) => r.amount)))}` : ''}`;

export function rangeText({ from, to }: DayRange): string {
  if (from <= '1900-01-01') return to >= '2999-12-31' ? 'All dates' : `Up to ${formatDate(to)}`;
  return from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;
}
const asOf = (range: DayRange, today: string) => `As of ${formatDate(range.to < today ? range.to : today)}`;
/** The dates of one list: a list of how things stand has only the last. Low stock is always today's. */
export const datesOf = (def: ExportListDef, range: DayRange, today: string) => (def.id === 'stock-low' ? asOf({ from: today, to: today }, today) : def.standing ? asOf(range, today) : rangeText(range));

/** "Site: Hatma, Narbhangpur". */
export const picksText = (picks: ExportPicks): string[] => picked(picks).map((d) => `${DIM_LABELS[d]}: ${picks[d]!.map((p) => p.label).join(', ')}`);

const byText = (by: readonly ExportDim[]) => by.map((d) => DIM_LABELS[d].toLowerCase()).join(', then ');
const NOTES: Partial<Record<ExportListId, string>> = {
  orders: 'A PO of several materials is shown whole. Purchase order items has the amount of each material.',
  items: 'Freight, other charges and rounding are a line of their own, so the lines add up to the POs.',
  bills: 'By the date on the bill. A bill for several materials is shown whole.',
  payments: 'Part payments one by one, and advances. A payment for several materials is shown whole.',
  owed: 'What was unpaid on that day, whatever the date of the bill. What vendors owe back is not taken off.',
};

interface Table {
  title: string;
  dates: string;
  def: ExportListDef;
  columns: { label: string; kind: ColumnKind; chars: number; pdf?: number }[];
  rows: (string | number | undefined)[][];
  total?: (string | number | undefined)[];
  note?: string;
}

function sumTable(part: ExportPart, dates: string): Table {
  const { def, by } = part;
  const sums = sumExport(part.rows, by);
  const qty = sums.some((s) => s.qty !== undefined);
  const all = addUp(part.rows);
  const cells = (s: Omit<SumRow, 'labels'>) => [s.count, ...(qty ? [s.qty, s.unit] : []), ...(def.money ? [s.amount] : [])];
  const noun = def.noun[1].replace(/^./, (c) => c.toUpperCase());
  return {
    title: `${def.title} by ${byText(by)}`,
    dates,
    def,
    columns: [
      ...by.map((d) => ({ label: DIM_LABELS[d], kind: 'text' as const, chars: 30, pdf: 24 })),
      { label: noun, kind: 'number', chars: Math.max(10, noun.length + 2), pdf: 12 },
      ...(qty ? [{ label: 'Quantity', kind: 'number' as const, chars: 12, pdf: 11 }, { label: 'Unit', kind: 'text' as const, chars: 9, pdf: 7 }] : []),
      ...(def.money ? [{ label: 'Amount (Rs.)', kind: 'money' as const, chars: 16, pdf: 15 }] : []),
    ],
    rows: sums.map((s) => [...s.labels, ...cells(s)]),
    total: [...by.map((_, i) => (i === 0 ? 'Total' : undefined)), ...cells(all)],
    note: NOTES[def.id],
  };
}

function listTable({ def, rows }: ExportPart, dates: string): Table {
  const amount = def.columns.findIndex((c) => c.label === amountCol.label);
  return {
    title: def.title,
    dates,
    def,
    columns: def.columns,
    rows: rows.map((r) => def.columns.map((c) => c.value(r))),
    ...(def.money ? { total: def.columns.map((_, i) => (i === 0 ? 'Total' : i === amount ? sumMoney(rows.map((r) => r.amount)) : undefined)) } : {}),
    note: NOTES[def.id],
  };
}

/** The tables of a file, the sums of a list before its records. A list with no records is not in it. */
export function exportTables(parts: readonly ExportPart[], range: DayRange, today: string): Table[] {
  return parts
    .filter((p) => p.rows.length > 0)
    .flatMap((p) => {
      const dates = datesOf(p.def, range, today);
      return [...(p.by.length ? [sumTable(p, dates)] : []), listTable(p, dates)];
    });
}

/** Up to 31 characters, which is what Excel shows on a tab. */
const TAB: Record<ExportListId, string> = {
  raised: 'Raised', approved: 'Approved', orders: 'POs', items: 'PO items', deliveries: 'Deliveries', bills: 'Bills', payments: 'Payments', owed: 'Owed', diesel: 'Diesel', 'stock-out': 'Stock issued', 'stock-in': 'Stock received', 'stock-low': 'Running low', returns: 'Returns',
};

export interface ExportFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/** What the file holds, in words: its first sheet in Excel. */
function aboutRows(parts: readonly ExportPart[], request: ExportRequest, today: string, printedAt: Date): XlsxCell[][] {
  const { range, picks, by } = request;
  const filters = picksText(picks);
  return [
    ['Amar Infra, data from the dashboard'],
    ['Dates', rangeText(range)],
    ['Filters', filters.length ? filters.join('; ') : 'None'],
    ['Added up by', by.length ? byText(by) : 'Nothing, the records alone'],
    ['Taken on', printedAt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })],
    ['Amounts', 'In rupees with GST, unless a heading says otherwise'],
    [],
    ['List', 'Records', 'Amount (Rs.)', 'Dates', 'Note'],
    ...parts.map((p): XlsxCell[] =>
      p.missing.length
        ? [p.def.title, 'Left out', '', '', `It has no ${p.missing.map((d) => DIM_LABELS[d].toLowerCase()).join(' or ')} to filter by`]
        : [p.def.title, p.rows.length, p.def.money ? sumMoney(p.rows.map((r) => r.amount)) : '', datesOf(p.def, range, today), NOTES[p.def.id] ?? '']
    ),
  ];
}

export function exportSheets(parts: readonly ExportPart[], request: ExportRequest, today: string, printedAt = new Date()): XlsxSheet[] {
  const cell = (value: string | number | undefined, kind: ColumnKind): XlsxCell => (kind === 'day' && value ? { day: String(value) } : value);
  return [
    { name: 'About', rows: aboutRows(parts, request, today, printedAt), widths: [32, 22, 18, 30, 80], boldRows: [0, 7] },
    ...exportTables(parts, request.range, today).map((t): XlsxSheet => {
      const isSum = t.columns !== t.def.columns;
      return {
        name: isSum ? `${TAB[t.def.id]} added up` : TAB[t.def.id],
        rows: [t.columns.map((c) => c.label), ...t.rows.map((r) => r.map((v, i) => cell(v, t.columns[i].kind))), ...(t.total ? [t.total] : [])],
        widths: t.columns.map((c) => c.chars),
        boldRows: [0, ...(t.total ? [t.rows.length + 1] : [])],
        filterRows: t.rows.length + 1,
      };
    }),
  ];
}

export function exportPdf(parts: readonly ExportPart[], request: ExportRequest, today: string, printedAt = new Date()): jsPDF | undefined {
  const filters = picksText(request.picks);
  const tables = exportTables(parts, request.range, today);
  const print = (value: string | number | undefined, kind: ColumnKind) =>
    value === undefined ? '' : kind === 'money' ? listPdfMoney(Number(value)) : kind === 'number' ? formatQty(Number(value)) : kind === 'day' ? formatDate(String(value)) : String(value);
  return tables.reduce<jsPDF | undefined>((into, t, n) => {
    const shown = t.columns.flatMap((c, i) => (c.pdf ? [{ ...c, i, pdf: c.pdf }] : []));
    const line = (cells: (string | number | undefined)[]) => shown.map((c) => (typeof cells[c.i] === 'string' && c.kind !== 'day' ? String(cells[c.i]) : print(cells[c.i], c.kind)));
    return generateListPDF({
      title: t.title.toUpperCase(),
      subtitle: t.dates,
      filters,
      plain: { heading: countOf(t.rows.length, t.columns === t.def.columns ? t.def.noun : ['line', 'lines']), intro: `Filters: ${filters.length ? filters.join('; ') : 'none'}.` },
      columns: shown.map((c) => ({ header: c.label, width: c.pdf, align: c.kind === 'money' || c.kind === 'number' ? 'right' : 'left' })),
      rows: t.rows.map(line),
      ...(t.total ? { totals: line(t.total) } : {}),
      notes: t.note ? [t.note] : [],
      printedAt,
      into,
      more: n < tables.length - 1,
    });
  }, undefined);
}

const safe = (name: string) => name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** "AmarInfra_Purchase_orders_2026-12-01_to_2026-12-31", or "AmarInfra_Data_…" for several lists. */
export function exportName(parts: readonly ExportPart[], range: DayRange): string {
  const held = parts.filter((p) => p.rows.length > 0);
  const dates = range.from <= '1900-01-01' ? 'all_dates' : range.from === range.to ? range.from : `${range.from}_to_${range.to}`;
  return `AmarInfra_${held.length === 1 ? safe(held[0].def.title) : 'Data'}_${dates}`;
}

export type ExportFormat = 'xlsx' | 'pdf' | 'csv';

/** The file to save, or nothing when no list has a record. CSV holds one table: more than one come as a zip of them. */
export function exportFile(parts: readonly ExportPart[], request: ExportRequest, format: ExportFormat, today: string, at = new Date()): ExportFile | undefined {
  const tables = exportTables(parts, request.range, today);
  if (tables.length === 0) return undefined;
  const name = exportName(parts, request.range);
  if (format === 'xlsx') return { name: `${name}.xlsx`, type: XLSX_TYPE, bytes: xlsxBytes(exportSheets(parts, request, today, at), at) };
  if (format === 'pdf') return { name: `${name}.pdf`, type: 'application/pdf', bytes: new Uint8Array(exportPdf(parts, request, today, at)!.output('arraybuffer')) };
  const encoder = new TextEncoder();
  const files = tables.map((t) => ({ path: `${safe(t.title)}.csv`, data: encoder.encode(`\uFEFF${buildCsv(t.columns.map((c) => c.label), t.rows)}`) }));
  return files.length === 1 ? { name: `${name}.csv`, type: 'text/csv;charset=utf-8', bytes: files[0].data } : { name: `${name}.zip`, type: 'application/zip', bytes: zipStored(files, at) };
}
