import { beforeEach, describe, expect, it, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage: mockStorage, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return { memoryStorage: store };
});

import { phoneNavEntries, ROLE_VISIBLE_TABS, tabsForAccount } from '@/components/layout/BottomNav';
import { sumMoney } from '@/lib/amounts';
import { exportRows, type ExportListId } from '@/lib/dashboard-export';
import { figureRows } from '@/lib/dashboard-lists';
import { totalAmount } from '@/lib/dashboard-rows';
import { dbStore } from '@/lib/db-store';
import { acrossOf, choicesOf, cellText, dimsOf, drill, exploreFile, figureText, filterText, findRows, firstHow, groupRows, howsOf, listTable, measure, readSpec, spread, startSpec, STARTER_BOARD, totalsTable, type ViewSpec } from '@/lib/explorer';
import { filesOf, historyOf, jumpsOf, linkedRecords, mastersOf, savedFields } from '@/lib/explorer-records';
import { Explorer, fieldOf, setOf, SETS, TOPICS, type ExploreData, type SetId } from '@/lib/explorer-sets';
import { C, authorizeWrite, filterForRead } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { resolveTabForRole } from '@/lib/tab-navigation';

/** The Auditor role and its Explore screen (Sunny, 25 Dec). "Today" is 24 Dec 2026. */
const TODAY = '2026-12-24';
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const ALWAYS = { from: '1900-01-01', to: '2999-12-31' };
const at = (day: string) => `${day}T05:00:00.000Z`;
type Any = Record<string, unknown>;

const sites = [{ id: 's1', code: 'OD', name: 'Narbhangpur', state: 'Odisha' }, { id: 's2', code: 'CG', name: 'Hatma', state: 'Chhattisgarh' }].map((s) => ({ ...s, approval_status: 'Approved', active: true, allocated_budget: 0 }));
const vendors = [{ id: 'v1', name: 'Shree Cement', category: 'Cement', assigned_owner: 'Yogesh', credit_days: 10, account_number: '123', ifsc: 'SBIN1' }, { id: 'v2', name: 'Indian Oil', category: 'Diesel', assigned_owner: 'General' }];
const line = (id: string, category: string, item: string, quantity: number, unit: string, rate: number, gst = 0, extra: Any = {}) => ({ id, category, item_name: item, quantity, unit, rate, gst_percent: gst, amount: quantity * rate, freight_amount: 0, ...extra });
const po = (id: string, site: number, vendor: number, day: string, items: Any[], total: number, extra: Any = {}) => ({ id, po_number: `PO-${id}`, po_date: day, created_at: at(day), status: 'Issued', site_id: `s${site}`, site_name: sites[site - 1].name, vendor_id: `v${vendor}`, vendor_name: vendors[vendor - 1].name, items, grand_total: total, created_by_name: 'Raju', ...extra });
const mixed = po('1', 1, 1, '2026-12-10', [line('a', 'Cement', 'OPC 53', 10, 'Bags', 400, 18), line('b', 'Steel', 'TMT 12mm', 2, 'MT', 50000, 18)], 123220, { requirement_id: 'r1' });
const cement = po('2', 2, 1, '2026-11-20', [line('a', 'cement', 'OPC 53', 5, 'Bags', 420)], 2100);
const diesel = po('3', 2, 2, '2026-12-12', [line('a', 'Diesel', 'Diesel', 100, 'L', 90, 0, { for_vehicle_number: 'CG-04-1' }), line('b', 'Diesel', 'Diesel', 1, 'KL', 90000, 0)], 99000);
const cancelled = po('9', 1, 1, '2026-12-10', [line('a', 'Cement', 'OPC 53', 1, 'Bags', 999)], 999, { status: 'Cancelled' });
const bill = (id: string, order: Any, day: string, amount: number) => ({ id, invoice_number: `B${id}`, po_id: order.id, po_number: order.po_number, site_id: order.site_id, site_name: order.site_name, vendor_id: order.vendor_id, vendor_name: order.vendor_name, date: day, amount, status: 'Pending', files: [{ url: '/api/files/bill.pdf', name: 'Bill' }], uploaded_by_name: 'Raju', created_at: at(day) });
const pay = (inv: Any, paid: number) => ({ id: `p${inv.id}`, po_id: inv.po_id, po_number: inv.po_number, site_id: inv.site_id, site_name: inv.site_name, vendor_id: inv.vendor_id, vendor_name: inv.vendor_name, grn_ids: [], bill_number: inv.invoice_number, invoice_number: inv.invoice_number, bill_amount: inv.amount, bill_date: inv.date, amount_to_pay: inv.amount, amount_paid: paid, paid_amount: paid, balance_outstanding: (inv.amount as number) - paid, advance_adjusted: 0, status: paid ? 'Partially Paid' : 'Approved', payment_mode: 'UPI', payment_date: '2026-12-20', utr_reference: 'UTR9', created_at: inv.created_at, updated_at: inv.created_at });
const bills = [bill('1', mixed, '2026-12-11', 100000), bill('2', cement, '2026-11-21', 2000)];
const raju = { id: 'u1', name: 'Raju', phone: '9800000001', role: 'purchaser', pin: '4821', account_status: 'Approved', assigned_site_ids: ['s1'] };

const data = {
  requirements: [{ id: 'r1', site_id: 's1', site_name: 'Narbhangpur', item_category: 'Cement, Steel', categories: ['Cement', 'Steel'], items: [line('a', 'Cement', 'OPC 53', 10, 'Bags', 0), line('b', 'Steel', 'TMT 12mm', 2, 'MT', 0)], status: 'Approved', requirement_date: '2026-12-09', requested_by_name: 'Raju', reviewed_by: 'Karan', reviewed_at: at('2026-12-10'), input_mode: 'typed', created_at: at('2026-12-09') }],
  pos: [mixed, cement, diesel, cancelled],
  grns: [{ id: 'g1', po_id: '1', po_number: 'PO-1', site_id: 's1', site_name: 'Narbhangpur', item_name: 'OPC 53', po_line_id: 'a', unit: 'Bags', qty_ordered: 10, qty_received: 10, discrepancy_flag: 'exact', received_date: '2026-12-11', received_by_name: 'Raju', created_at: at('2026-12-11') }],
  challans: [{ id: 'c1', challan_number: 'CH-1', po_id: '1', po_number: 'PO-1', vendor_name: 'Shree Cement', site_from_name: 'Shop', site_to_id: 's1', site_to_name: 'Narbhangpur', challan_date: '2026-12-11', status: 'Received', vehicle_number: 'CG-04-1', lines: [{ id: 'l', item_name: 'OPC 53', po_line_id: 'a', qty_received_shop: 10, qty_sent_site: 10, qty_received_site: 9 }], created_at: at('2026-12-11') }],
  invoices: bills, payments: [pay(bills[0], 40000), pay(bills[1], 0)],
  advances: [{ id: 'adv', po_id: '3', po_number: 'PO-3', site_id: 's2', site_name: 'Hatma', vendor_id: 'v2', vendor_name: 'Indian Oil', amount: 500, status: 'Paid', payment_mode: 'Cash', paid_on: '2026-12-13', paid_at: at('2026-12-13'), approved_at: at('2026-12-13'), created_at: at('2026-12-13') }],
  returns: [{ id: 'ret', return_number: 'RET-1', po_id: '1', po_number: 'PO-1', vendor_id: 'v1', vendor_name: 'Shree Cement', site_id: 's1', site_name: 'Narbhangpur', status: 'Raised', reason: 'DAMAGED', debit_note_amount: 472, lines: [{ id: 'x', item_name: 'OPC 53', qty_returned: 1, unit: 'Bags' }], created_at: at('2026-12-14'), created_by_name: 'Raju' }],
  creditNotes: [], vendors, sites,
  stock: [
    { key: 'k1', nameKey: 'tyre', store: 'T.D', item: 'Tyre', unit: 'Nos', inHand: 2, movements: [{ date: '2026-12-05', kind: 'in', qty: 6, ref: 'GRN-9' }, { date: '2026-12-06', kind: 'out', qty: 4, ref: 'CH-1', site: 'CG' }] },
    { key: 'k2', nameKey: 'rice', store: 'Mess', item: 'Rice', unit: 'Kg', inHand: 50, movements: [{ date: '2026-12-07', kind: 'out', qty: 5, ref: 'CH-2', site: 'OD' }] },
  ],
  stockLevels: { k1: 5 }, stockCounts: [], settings: {}, awaitsOrder: () => true,
  users: [raju], vehicles: [{ id: 'veh1', number: 'CG-04-1', type: 'Truck', active: true, created_at: at('2026-11-01') }], vehicleTotals: new Map([['veh1', { amount: 12000, noRate: 1 }]]),
  revisions: [{ id: 'rev1', po_id: '1', po_number: 'PO-1', revision_number: 1, previous_total: 120000, new_total: 123220, revised_at: at('2026-12-11'), revised_by_name: 'Raju', reason: 'Freight added', changes_json: [], required_reapproval: true }],
  audit: [
    { id: 'a1', entity_type: 'po', entity_id: '1', action: 'PO_CREATED', actor_id: 'u1', actor_name: 'Raju', actor_role: 'purchaser', created_at: at('2026-12-10') },
    { id: 'a2', entity_type: 'po', entity_id: '1', action: 'PO_REVISED', actor_id: 'u1', actor_name: 'Raju', actor_role: 'purchaser', created_at: at('2026-12-11') },
    { id: 'a3', entity_type: 'po', entity_id: 'gone', action: 'ENTRY_DELETED', actor_id: 'd1', actor_name: 'Karan', actor_role: 'director', comment: 'Made twice', metadata: { kind: 'po', root: { label: 'PO-8', amount: 700 }, entries: [], remark: 'Made twice' }, created_at: at('2026-12-15') },
    { id: 'a4', entity_type: 'vendor', entity_id: 'v1', action: 'Bank details changed', actor_id: 'd1', actor_name: 'Karan', actor_role: 'director', comment: 'Shree Cement: account ends 0123', created_at: at('2026-12-16') },
  ],
  stockRate: (item: string) => (item === 'Tyre' ? { rate: 1000, from: 'PO-7' } : undefined),
} as unknown as ExploreData;

const all = new Explorer(data, ALWAYS, TODAY);
const december = new Explorer(data, DECEMBER, TODAY);
const spec = (id: SetId, more: Partial<ViewSpec> = {}): ViewSpec => ({ ...startSpec(id), ...more });
const find = (s: ViewSpec, range = DECEMBER) => findRows(new Explorer(data, range, TODAY).rows(s.set), s, range).rows;
const amounts = (rows: { cells: Record<string, unknown> }[], f = 'amount') => sumMoney(rows.map((r) => r.cells[f] as number));

describe('the lists', () => {
  it('each can be read, has rows, and names only fields it has', () => {
    for (const set of SETS) {
      expect(all.rows(set.id).length, set.id).toBeGreaterThan(set.id === 'credit-notes' ? -1 : 0);
      for (const f of [...set.cols, set.day, set.measure, set.start?.f].filter((x) => x !== undefined)) expect(fieldOf(set, f), `${set.id}.${f}`).toBeDefined();
      expect(dimsOf(set).map((d) => d.split('@')[0]), set.id).toContain(set.by);
      expect(TOPICS.some((t) => t.id === set.topic)).toBe(true);
      // A field that no row fills is one that was forgotten, or named differently
      const ids = new Set(set.fields.map((f) => f.id));
      for (const row of all.rows(set.id)) for (const c of Object.keys(row.cells)) if (row.cells[c] !== undefined && row.cells[c] !== '') expect(ids.has(c) || SPARE.has(c), `${set.id}.${c}`).toBe(true);
      expect(new Set(all.rows(set.id).map((r) => r.id)).size, set.id).toBe(all.rows(set.id).length);
    }
  });

  it('come to the same rupees and records as the Home screen and Downloads for the same dates', () => {
    const pairs: [SetId, ExportListId][] = [['orders', 'orders'], ['order-items', 'items'], ['deliveries', 'deliveries'], ['bills', 'bills'], ['payments', 'payments'], ['owed', 'owed'], ['diesel', 'diesel']];
    for (const range of [DECEMBER, { from: '2026-11-01', to: '2026-11-30' }, ALWAYS])
      for (const [mine, theirs] of pairs) {
        const [a, b] = [find(spec(mine), range), exportRows(data, theirs, range, TODAY)];
        expect([mine, a.length, amounts(a)]).toEqual([mine, b.length, totalAmount(b)]);
      }
    expect(amounts(find(spec('orders')))).toBe(totalAmount(figureRows(data, 'orders', DECEMBER, TODAY)));
  });

  it('a cancelled PO is out of the totals until the chip is taken off', () => {
    expect(find(spec('orders')).map((r) => r.cells.po)).toEqual(['PO-1', 'PO-3']);
    expect(find(spec('orders', { filters: [] })).map((r) => r.cells.po)).toEqual(['PO-1', 'PO-3', 'PO-9']);
    expect(filterText(setOf('orders'), startSpec('orders').filters[0])).toBe('Approved POs only');
  });

  it('a PO says what was received, billed, paid and is still to pay', () => {
    expect(all.rows('orders')[0].cells).toMatchObject({ billed: 100000, paid: 40000, material: ['Cement', 'Steel'], requirement: 'r1', owner: 'Yogesh', counted: 'Yes' });
  });

  it('sites and parties add up what is in the lists', () => {
    const site = (id: string) => december.rows('sites').find((r) => r.id === id)!.cells;
    expect(site('s1')).toMatchObject({ orders: 1, ordered: 123220, billed: 100000, paid: 40000, requirements: 1, parties: 1 });
    expect(site('s2')).toMatchObject({ orders: 1, ordered: 99000, paid: 500 });
    for (const [f, id] of [['ordered', 'orders'], ['billed', 'bills'], ['paid', 'payments'], ['owed', 'owed']] as const)
      for (const places of ['sites', 'parties'] as const) expect([places, f, amounts(december.rows(places), f)]).toEqual([places, f, amounts(find(spec(id)))]);
  });

  it('an item has its lowest, average, highest and last rate; the same item in two units is two', () => {
    expect(all.rows('items').find((r) => r.cells.item === 'OPC 53')!.cells).toMatchObject({ qty: 15, lowest: 400, highest: 420, last: 400, spread: 5, lastParty: 'Shree Cement', orders: 2 });
    expect(all.rows('items').filter((r) => r.cells.item === 'Diesel').length).toBe(2);
  });

  it('stock has its worth, its level and what moved in the dates; one with no rate has no worth', () => {
    const [tyre, rice] = december.rows('stock').map((r) => r.cells);
    expect(tyre).toMatchObject({ in: 6, out: 4, value: 2000, level: 'Running low', idle: 18 });
    expect([rice.value, rice.level]).toEqual([undefined, 'In stock']);
    expect(december.rows('vehicles')[0].cells).toMatchObject({ litres: 100, dieselAmount: 9000, cost: 12000, noRate: 1 });
  });

  it('no PIN is in any cell or saved field', () => {
    for (const set of SETS) for (const row of all.rows(set.id)) expect(JSON.stringify([row.cells, row.raw]), set.id).not.toContain('4821');
    expect(JSON.stringify(savedFields(raju))).not.toContain('4821');
  });
});
/** Cells that fill more than one list's columns and are not a column of this one. */
const SPARE = new Set(['item', 'vehicle', 'status', 'number', 'owner', 'party', 'site', 'material', 'qty', 'unit', 'po', 'parties', 'sites', 'source', 'date']);

describe('filters, dates and search', () => {
  it('any of several values, none of them, words, figures, days and what is not filled in', () => {
    const of = (f: ViewSpec['filters'][number]) => find(spec('orders', { filters: [f] }), ALWAYS).map((r) => r.id);
    expect(of({ f: 'site', in: [{ value: 'hatma', label: 'Hatma' }] })).toEqual(['2', '3']);
    expect(of({ f: 'site', in: [{ value: 'hatma', label: 'Hatma' }], not: true })).toEqual(['1', '9']);
    expect(of({ f: 'material', in: [{ value: 'steel', label: 'Steel' }, { value: 'diesel', label: 'Diesel' }] })).toEqual(['1', '3']);
    expect(of({ f: 'items', has: 'tmt opc' })).toEqual(['1']);
    expect(of({ f: 'amount', min: 2100, max: 99000 })).toEqual(['2', '3']);
    expect(of({ f: 'date', min: '2026-12-11' })).toEqual(['3']);
    expect(of({ f: 'date@month', in: [{ value: '2026-11', label: 'Nov 2026' }] })).toEqual(['2']);
    expect(of({ f: 'delivery', blank: true })).toEqual(['1', '2', '3', '9']);
    expect(of({ f: 'requirement', in: [{ value: '', label: 'No requirement' }] })).toEqual(['2', '3', '9']);
  });

  it('the dates go by the field chosen, and records without that date are counted, not hidden in silence', () => {
    const s = spec('advances', { on: 'paidOn' });
    expect(find(s).length).toBe(1);
    expect(findRows(all.rows('orders'), spec('orders', { filters: [], on: 'delivery' }), DECEMBER)).toEqual({ rows: [], undated: 4 });
    expect(findRows(all.rows('orders'), spec('orders', { filters: [], on: '' }), DECEMBER).rows.length).toBe(4);
  });

  it('the search looks in every field, shown or not', () => {
    expect(find(spec('orders', { search: 'yogesh tmt' })).map((r) => r.id)).toEqual(['1']);
    expect(find(spec('orders', { search: 'indian oil' })).map((r) => r.id)).toEqual(['3']);
  });

  it('a filter offers each value once with its count, whatever the capitals', () => {
    expect(choicesOf(all.rows('orders'), setOf('orders'), 'material').map((c) => [c.value, c.count])).toEqual([['cement', 3], ['diesel', 1], ['steel', 1]]);
  });
});

describe('adding up', () => {
  it('every way of adding up comes to the same total, and each total opens exactly its records', () => {
    for (const set of SETS) {
      if (!set.measure) continue;
      const base = spec(set.id);
      const rows = findRows(all.rows(set.id), base, ALWAYS).rows;
      for (const dim of dimsOf(set)) {
        const s = { ...base, by: [dim] };
        const groups = groupRows(rows, s);
        expect(groups.reduce((n, g) => n + g.rows.length, 0), `${set.id} by ${dim}`).toBe(rows.length);
        for (const g of groups) expect(findRows(all.rows(set.id), drill(s, [g].map((x) => ({ dim: x.dim, value: x.value, label: x.label }))), ALWAYS).rows.map((r) => r.id), `${set.id} ${dim} ${g.label}`).toEqual(g.rows.map((r) => r.id));
      }
    }
  });

  it('a PO of several materials is counted once', () => {
    const groups = groupRows(find(spec('orders')), spec('orders', { by: ['material'] }));
    expect(groups.map((g) => [g.label, g.figures[0].value])).toEqual([['Several (material)', 123220], ['Diesel', 99000]]);
  });

  it('within each other, and across: the cells add up to the total', () => {
    const s = spec('orders', { by: ['site'], across: 'date@month', measures: [{ f: 'amount', how: 'sum' }] });
    const rows = find(s, ALWAYS);
    const series = acrossOf(rows, s, 6);
    expect(series.map((x) => x.label)).toEqual(['Nov 2026', 'Dec 2026']);
    const table = totalsTable(rows, s);
    expect(table.rows).toEqual([['Narbhangpur', undefined, 123220, 123220], ['Hatma', 2100, 99000, 101100]]);
    expect(table.total).toEqual(['Total', 2100, 222220, 224320]);
    const two = spec('orders', { by: ['party', 'site'], measures: [{ f: 'amount', how: 'sum' }] });
    expect(totalsTable(rows, two).rows).toEqual([['Shree Cement', 'Narbhangpur', 123220], ['Shree Cement', 'Hatma', 2100], ['Indian Oil', 'Hatma', 99000]]);
  });

  it('too many to spread are folded into Other, and nothing is lost', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `${i}`, cells: { party: `P${i}`, amount: i + 1, site: 'A' } }));
    const s = spec('orders', { by: ['site'], across: 'party' });
    const series = acrossOf(rows, s, 6);
    expect(series.map((x) => x.label)).toEqual(['P19', 'P18', 'P17', 'P16', 'P15', 'Other (15)']);
    expect(spread(rows, s, series).reduce((n, f) => n + f.value!, 0)).toBe(210);
  });

  it('bags and tonnes are never added together', () => {
    const set = setOf('order-items');
    const rows = all.rows('order-items');
    expect(figureText(measure(rows, set, { f: 'qty', how: 'sum' }), 'qty')).toBe('Mixed units');
    expect(figureText(measure(rows.filter((r) => r.cells.unit === 'Bags'), set, { f: 'qty', how: 'sum' }), 'qty')).toBe('16 Bags');
  });

  it('rates and days are averaged, not summed', () => {
    expect(howsOf(fieldOf(setOf('order-items'), 'rate')!)).not.toContain('sum');
    expect(firstHow(fieldOf(setOf('owed'), 'daysLate')!)).toBe('avg');
  });

  it('weeks start on Monday, quarters and years in April', () => {
    const label = (dim: string, day: string) => groupRows([{ id: '1', cells: { date: day } }], spec('orders', { by: [dim] }))[0].label;
    expect(label('date@week', '2026-12-27')).toBe(`Week of ${cellText('2026-12-21', 'day')}`);
    expect(label('date@quarter', '2027-02-01')).toBe('Jan to Mar 2027');
    expect(label('date@fy', '2027-03-31')).toBe('FY 2026-27');
    expect(label('date@fy', '2027-04-01')).toBe('FY 2027-28');
  });
});

describe('saved views', () => {
  it('a view comes back as it was; what the app no longer knows is dropped', () => {
    for (const { name, spec: s } of STARTER_BOARD) expect(readSpec(JSON.parse(JSON.stringify(s))), name).toEqual(JSON.parse(JSON.stringify(s)));
    expect(readSpec({ set: 'gone' })).toBeUndefined();
    expect(readSpec(null)).toBeUndefined();
    expect(readSpec({ set: 'orders', cols: ['nope', 'po'], by: ['remarks'], measures: [{ f: 'nope', how: 'sum' }], filters: [{ f: 'nope' }, { f: 'site', has: 'x' }], sort: { f: 'nope' }, show: 'pie' })).toMatchObject({ show: 'list', cols: ['po'], by: ['site'], filters: [{ f: 'site', has: 'x' }], sort: { f: 'date' } });
  });

  it('the server lets an Auditor keep its own views and write nothing else', () => {
    const user = (id: string, role: string) => ({ id, name: id, phone: '9826100055', role, account_status: 'Approved' }) as unknown as PublicUser;
    const me = user('me', 'explorer');
    const view = { id: 'v', user_id: 'me', name: 'Mine', spec: {} };
    const may = (who: PublicUser, record: Any, existing?: Any) => authorizeWrite(who, { collection: C.VIEWS, record }, existing).ok;
    expect(may(me, view)).toBe(true);
    expect(may(me, { ...view, deleted_at: at(TODAY) }, view)).toBe(true);
    expect(may(me, { ...view, user_id: 'other' })).toBe(false);
    expect(may(me, view, { ...view, user_id: 'other' })).toBe(false);
    expect(may(me, { ...view, spec: { x: 'x'.repeat(60_000) } })).toBe(false);
    for (const role of ['viewer', 'director', 'purchaser']) expect(may(user('me', role), view), role).toBe(false);
    for (const collection of Object.values(C).filter((c) => c !== C.VIEWS)) expect(authorizeWrite(me, { collection, record: { id: 'new' } }, undefined).ok, collection).toBe(false);
    const rows = [{ collection: C.VIEWS, payload: view }, { collection: C.PAYMENTS, payload: { id: 'p', site_id: 'any' } }];
    expect(Object.keys(filterForRead(me, rows)).sort()).toEqual([C.PAYMENTS, C.VIEWS].sort());
    expect(Object.keys(filterForRead(user('boss', 'director'), rows))).toEqual([C.PAYMENTS]);
  });
});

describe('the login', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('opens on To check, and has that, Explore and Lifecycle alone', () => {
    expect(resolveTabForRole(undefined as never, 'explorer')).toBe('checks');
    expect(resolveTabForRole('lifecycle', 'explorer')).toBe('lifecycle');
    expect(resolveTabForRole('payments', 'explorer')).toBe('checks');
    expect(resolveTabForRole('users', 'explorer')).toBe('checks');
    for (const role of ['viewer', 'purchaser'] as const) for (const tab of ['explore', 'lifecycle'] as const) expect(ROLE_VISIBLE_TABS[role]).not.toContain(tab);
    // The Director has Lifecycle beside the requirements, and Home in place of Explore
    expect(ROLE_VISIBLE_TABS.director).toContain('lifecycle');
    expect(ROLE_VISIBLE_TABS.director).not.toContain('explore');
    expect(tabsForAccount('explorer')).toEqual(['checks', 'explore', 'lifecycle']);
    expect(phoneNavEntries(tabsForAccount('explorer')).entries.map((e) => e.key)).toEqual(['checks', 'explore', 'lifecycle']);
  });

  it('changes nothing on its device but its own views', () => {
    const user = dbStore.registerUser({ name: 'Owner', phone: '9826100055', role: 'explorer', pin: '4821' });
    dbStore.approveUser(user.id, 'Karan', 'director');
    memoryStorage.set('siteprocure_device_owner', user.id);
    expect(() => dbStore.addSite({} as never)).toThrow(/view only/);
    const a = dbStore.saveView(user.id, { name: 'Spend', spec: { set: 'orders' } });
    const b = dbStore.saveView(user.id, { name: 'Owed', spec: { set: 'owed' } });
    dbStore.setBoard(user.id, [b.id, a.id]);
    expect(dbStore.getViews(user.id).map((v) => [v.name, v.board])).toEqual([['Owed', 0], ['Spend', 1]]);
    // The same name is the same view, still on the board
    expect(dbStore.saveView(user.id, { name: 'spend', spec: { set: 'bills' } })).toMatchObject({ id: a.id, board: 1 });
    dbStore.deleteView(user.id, b.id);
    expect(dbStore.getViews(user.id).map((v) => v.name)).toEqual(['spend']);
    expect(dbStore.getViews('someone else')).toEqual([]);
  });
});

describe('one record', () => {
  const row = (id: SetId, key: string) => all.rows(id).find((r) => r.id === key)!;

  it('leads to the rest of its purchase, whichever step it is opened from', () => {
    const chain = (id: SetId, key: string) => Object.fromEntries(linkedRecords(all, id, row(id, key)).map((g) => [g.set, g.rows.map((r) => r.id)]));
    expect(chain('orders', '1')).toEqual({ requirements: ['r1'], revisions: ['rev1'], challans: ['c1'], deliveries: ['g1'], returns: ['ret'], bills: ['1'], payments: [expect.stringContaining('p1')] });
    expect(Object.keys(chain('bills', '1'))).toEqual(['requirements', 'orders', 'revisions', 'challans', 'deliveries', 'returns', 'payments']);
    expect(chain('requirements', 'r1').orders).toEqual(['1']);
  });

  it('a site, a party and a vehicle lead to their lists, with a count that the list then has', () => {
    for (const [id, key] of [['sites', 's1'], ['parties', 'v1'], ['vehicles', 'veh1'], ['people', 'u1'], ['stock', 'k1']] as const) {
      const jumps = jumpsOf(all, id, row(id, key));
      expect(jumps.length, id).toBeGreaterThan(0);
      for (const j of jumps) expect([j.label, find(j.spec, ALWAYS).length]).toEqual([j.label, j.count]);
    }
    expect(mastersOf(all, 'orders', row('orders', '1')).map((m) => m.label)).toEqual(['Narbhangpur', 'Shree Cement']);
  });

  it('has its files, its history latest first, and all that is saved on it', () => {
    expect(filesOf(row('bills', '1').raw)).toEqual([{ url: '/api/files/bill.pdf', label: 'Files' }]);
    expect(historyOf(data.audit, row('orders', '1')).map((a) => a.id)).toEqual(['a2', 'a1']);
    expect(savedFields({ po_number: 'PO-1', empty: '', paid: true, at: '2026-12-10', lines: [{ item_name: 'OPC 53', qty: 2 }] })).toEqual([
      { label: 'PO number', value: 'PO-1' }, { label: 'Paid', value: 'Yes' }, { label: 'At', value: cellText('2026-12-10', 'day') }, { label: 'Lines', inner: [{ label: 'OPC 53', inner: [{ label: 'Item name', value: 'OPC 53' }, { label: 'Qty', value: '2' }] }] },
    ]);
  });
});

describe('files', () => {
  it('hold what is on the screen: every row, the columns chosen and the total', async () => {
    const s = spec('orders', { cols: ['date', 'po', 'amount'], sort: { f: 'amount', down: false } });
    const rows = find(s);
    expect(listTable(rows, s)).toMatchObject({ rows: [['2026-12-12', 'PO-3', 99000], ['2026-12-10', 'PO-1', 123220]], total: ['Total', undefined, 222220] });
    const csv = new TextDecoder().decode(exploreFile(rows, s, 'December', 'csv').bytes);
    expect(csv).toContain('PO date,PO,Amount');
    expect(csv).toContain('2026-12-12,PO-3,99000');
    for (const set of SETS)
      for (const show of ['list', 'totals'] as const) {
        const of = { ...startSpec(set.id), show };
        const file = exploreFile(all.rows(set.id), of, 'All dates', 'xlsx');
        expect(file.name).toMatch(/^AmarInfra_\w+\.xlsx$/);
        expect(new TextDecoder().decode(exploreFile(all.rows(set.id), of, 'All dates', 'pdf').bytes.slice(0, 4)), set.id).toBe('%PDF');
      }
  });
});
