import { describe, expect, it } from 'vitest';
import { FIGURE_LISTS, figureListPdf, figureListSheet, filterRows, footCells, linesOf, lineText } from '@/lib/dashboard-lists';
import { orderLines, stockRows, type DashboardData, type FigureRow } from '@/lib/dashboard-rows';
import type { HeadOfficeItem } from '@/lib/head-office-stock';
import { stockListPdf, stockListSheet, stockWorth, stockWorthText } from '@/lib/stock-view';

/** Karan's recording of 28 Dec: what is in stock and what is issued has its rate and amount, in a table. */

const item = (name: string, inHand: number, movements: HeadOfficeItem['movements'] = []): HeadOfficeItem =>
  ({ key: `${name.toLowerCase()}@Main`, nameKey: name.toLowerCase(), item: name, unit: 'Nos', store: 'Main', inHand, movements }) as unknown as HeadOfficeItem;
const rates: Record<string, number> = { Belcha: 100, Tasla: 250.5 };
const rateOf = (i: HeadOfficeItem) => rates[i.item];

describe('the stock list', () => {
  const items = [item('Belcha', 20), item('Cone', 5), item('Tasla', -2)];

  it('says the rate of each item and what is in hand is worth: 20 left of 50 bought at 100', () => {
    const { rows } = stockListSheet(items, { rateOf });
    expect(rows[0]).toEqual(['Item', 'Unit', 'In hand', 'Rate before GST (Rs.)', 'Value (Rs.)', 'Last movement']);
    expect(rows[1].slice(0, 5)).toEqual(['Belcha', 'Nos', 20, 100, 2000]);
    // No rate, no value; a balance below 0 is worth nothing
    expect(rows[2].slice(3, 5)).toEqual([null, null]);
    expect(rows[3].slice(3, 5)).toEqual([250.5, null]);
  });

  it('adds them up, and says how many have no rate to count', () => {
    expect(stockWorth(items, rateOf)).toEqual({ total: 2000, noRate: 1 });
    expect(stockWorthText(stockWorth(items, rateOf))).toBe('Worth ₹2,000 before GST, 1 item without a rate not counted');
    const pdf = stockListPdf(items, { rateOf }).output();
    for (const word of ['Rate \\(Rs.\\)', 'Value \\(Rs.\\)', '2,000.00', '250.50', 'without a rate not counted']) expect(pdf).toContain(word);
  });
});

it('what a site was issued from stock has a rate and an amount, added up for the site', () => {
  const out = (qty: number, site: string) => ({ kind: 'out' as const, qty, date: '2026-12-28T10:00:00+05:30', ref: 'CHAL/HO/1', site });
  const data = {
    stock: [item('Belcha', 20, [out(30, 'A')] as HeadOfficeItem['movements']), item('Cone', 5, [out(3, 'A'), out(1, 'B')] as HeadOfficeItem['movements'])],
    sites: [{ id: 's1', code: 'A', name: 'Site A' }, { id: 's2', code: 'B', name: 'Site B' }],
    stockRate: (name: string) => (rates[name] ? { rate: rates[name], from: 'PO-1' } : undefined),
  } as unknown as DashboardData;
  const def = FIGURE_LISTS['stock-out'];
  const rows = filterRows(stockRows(data, { from: '2026-12-28', to: '2026-12-28' }, 'out'), def, { site: 's1' });
  expect(rows.map((r) => [r.entry, r.qty, r.rate, r.amount])).toEqual([['Belcha', 30, 100, 3000], ['Cone', 3, undefined, undefined]]);
  expect(footCells(def, rows)?.amount).toBe('₹3,000');
  expect(figureListSheet({ def, rows, oneDayList: true }).rows.at(-1)).toContain(3000);
  expect(def.columns.reduce((n, c) => n + c.width, 0)).toBe(100);
});

describe('the Purchase orders list, one line for each item', () => {
  const po = (id: string, names: string[]): FigureRow => ({
    id, day: '2026-12-28', entry: `${id}, ${names[0]}`, number: id, siteId: 's1', site: 'Site A', party: 'Shree', status: 'Issued', tone: 'plain', amount: 1180, paid: 0, balance: 1180,
    lines: orderLines(names.map((n, i) => ({ item_name: n, unit: 'Nos', quantity: i + 1, rate: 100 }))),
  }) as unknown as FigureRow;
  const many = po('PO-1', Array.from({ length: 15 }, (_, i) => `Item ${i + 1}`));
  const def = FIGURE_LISTS.orders;

  it('adds up lines of one item at one rate, and leaves a missing rate empty', () => {
    expect(orderLines([
      { item_name: 'Belcha', unit: 'Nos', quantity: 4, rate: 254.23 },
      { item_name: 'belcha ', unit: 'Nos', quantity: 6, rate: 254.23 },
      { item_name: 'Cone', unit: 'Nos', quantity: 2, rate: 0 },
    ])).toEqual([{ item: 'Belcha', qty: 10, unit: 'Nos', rate: 254.23, amount: 2542.3 }, { item: 'Cone', qty: 2, unit: 'Nos' }]);
    expect(lineText(orderLines([{ item_name: 'Cone', unit: 'Nos', quantity: 2, rate: 0 }])[0], 'lineRate')).toBe('');
  });

  it('gives a PO of 15 items 15 lines, in Excel and in the PDF', () => {
    expect(linesOf(many)).toHaveLength(15);
    const sheet = figureListSheet({ def, rows: [many], oneDayList: true });
    expect(sheet.rows).toHaveLength(17);
    expect(sheet.rows[15].slice(1, 9)).toEqual(['PO-1', 'Site A', 'Shree', 'Item 15', 15, 'Nos', 100, 1500]);
    expect(sheet.rows[15].slice(9).every((c) => c === undefined)).toBe(true);
    const pdf = figureListPdf({ def, title: def.title, dates: '28 Dec', rows: [many], all: [many], picks: {}, oneDayList: true }).output();
    expect(pdf.match(/Item 1?\d\)/g)?.length).toBe(15);
    expect(pdf).toContain('1,500.00');
  });

  it('is found by the name of any item on it', () => {
    expect(filterRows([many, po('PO-2', ['Cone'])], def, { search: 'item 12' }).map((r) => r.id)).toEqual(['PO-1']);
  });
});
