import type { GoodsReceiptNote, PurchaseOrder } from '@/types';
import { lineAmount, lineTax, roundMoney, sumMoney } from './amounts';
import { poDateOf, receivedAtOf } from './step-dates';
import { toLocalDateKey } from './utils';
import type { XlsxSheet } from './xlsx-writer';

/**
 * The Director's monthly reports pack (enhancement 7, 15 Dec), from the POs and receipts already in the app:
 * - spend by site, by material and by party, for POs dated in the month (cancelled and unapproved POs left out);
 * - each item's average rate this month against the month before, from the PO lines;
 * - each party's deliveries: on time against the PO's delivery date, average days from PO to first receipt, and
 *   receipts that came short.
 * Amounts include GST. A material's spend is its lines with their GST; freight and charges count in the site and party
 * totals (the PO's grand total) but belong to no one material.
 */

type Order = Pick<PurchaseOrder, 'id' | 'po_number' | 'po_date' | 'created_at' | 'status' | 'site_id' | 'site_name' | 'vendor_id' | 'vendor_name' | 'grand_total' | 'delivery_date' | 'items'> &
  Partial<Pick<PurchaseOrder, 'material'>>;
type Receipt = Pick<GoodsReceiptNote, 'po_id' | 'received_date' | 'created_at' | 'discrepancy_flag'> & Partial<Pick<GoodsReceiptNote, 'short_choice'>>;

export interface SpendRow {
  name: string;
  pos: number;
  amount: number;
}

export interface PriceRow {
  item: string;
  unit: string;
  /** Average rate this month, weighted by quantity, before GST. */
  rate: number;
  quantity: number;
  /** The month before, when the item was bought then too. */
  previousRate?: number;
  /** Change from the month before, in % (rounded to 0.1). */
  changePct?: number;
}

export interface PartyDeliveryRow {
  party: string;
  pos: number;
  /** POs with a receipt so far. */
  received: number;
  /** Of those with a delivery date, the ones whose first receipt came on or before it. */
  onTime: number;
  late: number;
  /** Average days from the PO's date to its first receipt. */
  avgDays?: number;
  /** Receipts flagged short. */
  shortReceipts: number;
}

export interface MonthlyReport {
  month: string;
  previousMonth: string;
  totals: { pos: number; amount: number };
  bySite: SpendRow[];
  byMaterial: SpendRow[];
  byParty: SpendRow[];
  prices: PriceRow[];
  deliveries: PartyDeliveryRow[];
}

/** "2026-12" → "2026-11". */
export function previousMonthOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** "2026-12" → "December 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const counts = (po: Pick<PurchaseOrder, 'status'>) => po.status !== 'Cancelled' && po.status !== 'Pending Approval';
const monthOf = (po: Order) => toLocalDateKey(poDateOf(po)).slice(0, 7);
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
/** One item in one unit, however it was spaced or capitalised: what a rate is averaged over. */
export const rateItemKey = (name: string, unit: string) => `${tidy(name).toLowerCase()}|${tidy(unit).toLowerCase()}`;

function grouped(entries: { name: string; po: string; amount: number }[]): SpendRow[] {
  const map = new Map<string, { name: string; pos: Set<string>; amounts: number[] }>();
  for (const e of entries) {
    const k = e.name.toLowerCase();
    const row = map.get(k) ?? { name: e.name, pos: new Set<string>(), amounts: [] };
    row.pos.add(e.po);
    row.amounts.push(e.amount);
    map.set(k, row);
  }
  return [...map.values()]
    .map((r) => ({ name: r.name, pos: r.pos.size, amount: sumMoney(r.amounts) }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

function averageRates(pos: readonly Order[]): Map<string, { item: string; unit: string; qty: number; value: number }> {
  const map = new Map<string, { item: string; unit: string; qty: number; value: number }>();
  for (const po of pos) {
    for (const line of po.items) {
      if (!(line.quantity > 0) || !(line.rate > 0) || !tidy(line.item_name)) continue;
      const k = rateItemKey(line.item_name, line.unit);
      const row = map.get(k) ?? { item: tidy(line.item_name), unit: tidy(line.unit), qty: 0, value: 0 };
      row.qty += line.quantity;
      row.value += lineAmount(line.quantity, line.rate);
      map.set(k, row);
    }
  }
  return map;
}

/** The pack for one month ("YYYY-MM"). */
export function monthlyReport(data: { pos: readonly Order[]; grns: readonly Receipt[] }, month: string): MonthlyReport {
  const previousMonth = previousMonthOf(month);
  const live = data.pos.filter(counts);
  const inMonth = live.filter((po) => monthOf(po) === month);
  const inPrevious = live.filter((po) => monthOf(po) === previousMonth);

  const bySite = grouped(inMonth.map((po) => ({ name: po.site_name || 'No site', po: po.id, amount: po.grand_total || 0 })));
  const byParty = grouped(inMonth.map((po) => ({ name: po.vendor_name || 'No party', po: po.id, amount: po.grand_total || 0 })));
  const byMaterial = grouped(
    inMonth.flatMap((po) =>
      po.items.map((line) => ({
        name: tidy(line.category || po.material || 'Other') || 'Other',
        po: po.id,
        amount: roundMoney(lineAmount(line.quantity, line.rate) + lineTax(line.quantity, line.rate, line.gst_percent)),
      }))
    )
  );

  const now = averageRates(inMonth);
  const before = averageRates(inPrevious);
  const prices: PriceRow[] = [...now.entries()]
    .map(([k, r]) => {
      const rate = roundMoney(r.value / r.qty);
      const prev = before.get(k);
      const previousRate = prev ? roundMoney(prev.value / prev.qty) : undefined;
      const changePct = previousRate ? Math.round(((rate - previousRate) / previousRate) * 1000) / 10 : undefined;
      return { item: r.item, unit: r.unit, rate, quantity: Math.round(r.qty * 1000) / 1000, previousRate, changePct };
    })
    .sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0) || a.item.localeCompare(b.item));

  const receiptsByPO = new Map<string, Receipt[]>();
  for (const g of data.grns) receiptsByPO.set(g.po_id, [...(receiptsByPO.get(g.po_id) ?? []), g]);
  const parties = new Map<string, PartyDeliveryRow & { days: number[] }>();
  for (const po of inMonth) {
    const name = po.vendor_name || 'No party';
    const row = parties.get(name.toLowerCase()) ?? { party: name, pos: 0, received: 0, onTime: 0, late: 0, shortReceipts: 0, days: [] };
    row.pos++;
    const receipts = receiptsByPO.get(po.id) ?? [];
    row.shortReceipts += receipts.filter((g) => g.discrepancy_flag === 'short').length;
    const first = receipts.map((g) => toLocalDateKey(receivedAtOf(g))).filter(Boolean).sort()[0];
    if (first) {
      row.received++;
      const poDay = toLocalDateKey(poDateOf(po));
      row.days.push(Math.max(0, Math.round((Date.parse(`${first}T00:00:00Z`) - Date.parse(`${poDay}T00:00:00Z`)) / 86_400_000)));
      const due = po.delivery_date ? toLocalDateKey(po.delivery_date) : '';
      if (due) {
        if (first <= due) row.onTime++;
        else row.late++;
      }
    }
    parties.set(name.toLowerCase(), row);
  }
  const deliveries = [...parties.values()]
    .map(({ days, ...r }) => ({ ...r, avgDays: days.length ? Math.round((days.reduce((s, d) => s + d, 0) / days.length) * 10) / 10 : undefined }))
    .sort((a, b) => b.pos - a.pos || a.party.localeCompare(b.party));

  return {
    month,
    previousMonth,
    totals: { pos: inMonth.length, amount: sumMoney(inMonth.map((po) => po.grand_total || 0)) },
    bySite,
    byMaterial,
    byParty,
    prices,
    deliveries,
  };
}

/** The pack as an Excel workbook: one sheet per part. */
export function monthlyReportSheets(report: MonthlyReport): XlsxSheet[] {
  const title = monthLabel(report.month);
  const spend = (name: string, heading: string, rows: SpendRow[]): XlsxSheet => ({
    name,
    rows: [
      [`${heading}, ${title} (with GST)`],
      [heading.replace('Spend by ', ''), 'POs', 'Amount (Rs.)'],
      ...rows.map((r) => [r.name, r.pos, r.amount]),
      ['Total', '', sumMoney(rows.map((r) => r.amount))],
    ],
    widths: [40, 8, 16],
    boldRows: [0, 1, rows.length + 2],
  });
  return [
    spend('By site', 'Spend by site', report.bySite),
    spend('By material', 'Spend by material', report.byMaterial),
    spend('By party', 'Spend by party', report.byParty),
    {
      name: 'Rates',
      rows: [
        [`Average rate per item, ${title} against ${monthLabel(report.previousMonth)} (before GST)`],
        ['Item', 'Unit', 'Quantity', 'Rate (Rs.)', 'Previous rate (Rs.)', 'Change %'],
        ...report.prices.map((p) => [p.item, p.unit, p.quantity, p.rate, p.previousRate ?? '', p.changePct ?? '']),
      ],
      widths: [40, 10, 12, 14, 18, 10],
      boldRows: [0, 1],
    },
    {
      name: 'Party deliveries',
      rows: [
        [`Deliveries on POs dated in ${title}`],
        ['Party', 'POs', 'Received', 'On time', 'Late', 'Avg days to first receipt', 'Short receipts'],
        ...report.deliveries.map((d) => [d.party, d.pos, d.received, d.onTime, d.late, d.avgDays ?? '', d.shortReceipts]),
      ],
      widths: [40, 8, 10, 10, 8, 22, 14],
      boldRows: [0, 1],
    },
  ];
}
