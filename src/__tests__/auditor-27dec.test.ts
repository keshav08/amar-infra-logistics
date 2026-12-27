import { beforeEach, describe, expect, it, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage: mockStorage, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return { memoryStorage: store };
});

import { allFindings, findingsFor, markedRecords, type CheckId } from '@/lib/audit-checks';
import { auditFile } from '@/lib/audit-file';
import { markKey, type HeldMark } from '@/lib/audit-marks';
import { actionWords } from '@/lib/audit-words';
import { dbStore } from '@/lib/db-store';
import { Explorer, type ExploreData } from '@/lib/explorer-sets';
import { comparePurchase } from '@/lib/purchase-compare';
import { C, authorizeWrite, filterForRead } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';

/** The Auditor's checks, marks, comparison and file (Sunny, 27 Dec). "Today" is 24 Dec 2026. */
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const at = (day: string) => `${day}T05:00:00.000Z`;
type Any = Record<string, unknown>;

const sites = [{ id: 's1', code: 'OD', name: 'Narbhangpur' }, { id: 's2', code: 'CG', name: 'Hatma' }].map((s) => ({ ...s, state: 'x', approval_status: 'Approved', active: true, allocated_budget: 0 }));
const vendors = [{ id: 'v1', name: 'Shree Cement' }, { id: 'v2', name: 'Indian Oil' }].map((v) => ({ ...v, category: 'Cement', assigned_owner: 'General' }));
const po = (id: string, site: number, vendor: number, qty: number, extra: Any = {}, category = 'Cement') => ({
  id, po_number: `PO-${id}`, po_date: '2026-12-05', created_at: at('2026-12-05'), status: 'Issued', site_id: `s${site}`, site_name: sites[site - 1].name, vendor_id: `v${vendor}`, vendor_name: vendors[vendor - 1].name,
  items: [{ id: 'a', category, item_name: category === 'Diesel' ? 'Diesel' : 'OPC 53', quantity: qty, unit: 'Bags', rate: 100, gst_percent: 0, amount: qty * 100, freight_amount: 0 }], grand_total: qty * 100, created_by_name: 'Raju', ...extra,
});
const grn = (id: string, order: Any, qty: number, day: string, by: string, entered = day) => ({ id, po_id: order.id, po_number: order.po_number, site_id: order.site_id, site_name: order.site_name, item_name: 'OPC 53', po_line_id: 'a', unit: 'Bags', qty_ordered: 10, qty_received: qty, discrepancy_flag: 'exact', received_date: day, received_by_name: by, created_at: at(entered) });
const bill = (id: string, order: Any, number: string, day: string, amount: number, extra: Any = {}) => ({ id, invoice_number: number, po_id: order.id, po_number: order.po_number, site_id: order.site_id, site_name: order.site_name, vendor_id: order.vendor_id, vendor_name: order.vendor_name, date: day, amount, status: 'Pending', files: [], uploaded_by_name: 'Raju', created_at: at(day), ...extra });
const pay = (inv: ReturnType<typeof bill>, paid: number, extra: Any = {}) => ({ id: `p${inv.id}`, po_id: inv.po_id, po_number: inv.po_number, site_id: inv.site_id, site_name: inv.site_name, vendor_id: inv.vendor_id, vendor_name: inv.vendor_name, grn_ids: [], bill_number: inv.invoice_number, invoice_number: inv.invoice_number, bill_amount: inv.amount, bill_date: inv.date, amount_to_pay: inv.amount, amount_paid: paid, paid_amount: paid, balance_outstanding: inv.amount - paid, advance_adjusted: 0, status: paid ? 'Paid' : 'Approved', payment_mode: 'UPI', payment_date: paid ? '2026-12-20' : undefined, created_at: inv.created_at, updated_at: inv.created_at, ...extra });

const [good, unreceived, diesel, elsewhere] = [po('1', 1, 1, 10, { requirement_id: 'r1', status: 'Received' }), po('2', 1, 1, 5), po('3', 2, 2, 7, {}, 'Diesel'), po('4', 2, 2, 3, { status: 'Received' })];
const invoices = [
  bill('b1', good, 'A/01', '2026-12-10', 1100, { po_amount: 1000, difference: 100, difference_reason: 'RATE' }),
  bill('b2', unreceived, 'A/02', '2026-12-12', 500),
  // The diesel PO has no GRN, which is agreed (Karan, 24 Dec)
  bill('b3', diesel, 'D-1', '2026-12-11', 700),
  // The same money under another number, and once more under the same number written differently
  bill('b4', elsewhere, 'X-1', '2026-12-09', 300),
  bill('b5', elsewhere, 'X-2', '2026-12-14', 300),
];
const data = {
  requirements: [
    { id: 'r1', site_id: 's1', site_name: 'Narbhangpur', item_category: 'Cement', categories: ['Cement'], items: [], status: 'Approved', requirement_date: '2026-12-04', requested_by_name: ' raju', reviewed_by: 'Raju', reviewed_at: at('2026-12-04'), input_mode: 'typed', created_at: at('2026-12-04') },
    { id: 'r2', site_id: 's2', site_name: 'Hatma', item_category: 'Cement', categories: ['Cement'], items: [], status: 'Approved', requirement_date: '2026-11-20', requested_by_name: 'Raju', reviewed_by: 'Karan', reviewed_at: at('2026-12-02'), input_mode: 'typed', created_at: at('2026-12-01') },
  ],
  pos: [good, unreceived, diesel, elsewhere],
  grns: [grn('g1', good, 12, '2026-12-08', 'Raju'), grn('g4', elsewhere, 3, '2026-12-08', 'Mohan', '2026-12-11')],
  challans: [], invoices, payments: [pay(invoices[0], 1100, { approved_by: 'Karan', payment_parts: [{ amount: 1100, date: '2026-12-20', at: at('2026-12-20'), paid_by: 'KARAN' }] }), ...invoices.slice(1).map((i) => pay(i, 0))],
  advances: [], returns: [], creditNotes: [], vendors, sites, stock: [], stockLevels: {}, stockCounts: [], settings: {}, awaitsOrder: () => true, users: [], vehicles: [], vehicleTotals: new Map(), revisions: [],
  audit: [
    { id: 'a1', entity_type: 'vendor', entity_id: 'v1', action: 'Bank details changed', actor_id: 'd', actor_name: 'Karan', actor_role: 'director', comment: 'Shree Cement: bank details changed, was A/c XX11 SBIN0000001, now A/c XX22 HDFC0000001', created_at: at('2026-12-15') },
    { id: 'a2', entity_type: 'vendor', entity_id: 'v2', action: 'Bank details added', actor_id: 'd', actor_name: 'Karan', actor_role: 'director', comment: 'Indian Oil: bank details added', created_at: at('2026-12-15') },
    { id: 'a3', entity_type: 'po', entity_id: 'gone', action: 'ENTRY_DELETED', actor_id: 'd', actor_name: 'Karan', actor_role: 'director', comment: 'Made twice', metadata: { kind: 'po', root: { label: 'PO-8', amount: 700 }, entries: [], remark: 'Made twice' }, created_at: at('2026-12-16') },
  ],
  stockRate: () => undefined,
} as unknown as ExploreData;
const explorer = (extra: Partial<ExploreData> = {}, range = DECEMBER) => new Explorer({ ...data, ...extra }, range, '2026-12-24');
const of = (e: Explorer, check: CheckId) => allFindings(e).filter((f) => f.check === check).map((f) => f.id);
const held = (set: string, id: string, state: 'checked' | 'question', note?: string): [string, HeldMark] => [markKey(set, id), { set, id, state, note, by: 'Asha', userId: 'me', at: at('2026-12-20') }];

describe('what to check', () => {
  const e = explorer();
  it('a bill with nothing received on its PO, but not diesel', () => expect(of(e, 'no-delivery')).toEqual(['b2']));
  it('a bill above its PO', () => expect(allFindings(e).filter((f) => f.check === 'above-po').map((f) => [f.id, f.amount])).toEqual([['b1', 100]]));
  it('the later of two bills of one party and amount within 30 days', () => {
    expect(allFindings(e).filter((f) => f.check === 'same-amount').map((f) => [f.id, f.other?.id])).toEqual([['b5', 'b4']]);
    const late = explorer({ invoices: data.invoices.map((i) => (i.id === 'b4' ? { ...i, date: '2026-11-01' } : i)), payments: data.payments.map((p) => (p.id === 'pb4' ? { ...p, bill_date: '2026-11-01' } : p)) });
    expect(of(late, 'same-amount')).toEqual([]);
    const sameNumber = explorer({ invoices: data.invoices.map((i) => (i.id === 'b5' ? { ...i, invoice_number: 'x-1' } : i)), payments: data.payments.map((p) => (p.id === 'pb5' ? { ...p, bill_number: 'x-1', invoice_number: 'x-1' } : p)) });
    expect(of(sameNumber, 'same-amount')).toEqual([]);
  });
  it('an entry made more than 3 days after its date, on the day it was made', () => {
    // g4 was entered 3 days later, which is not more than 3
    expect(allFindings(e).filter((f) => f.check === 'back-dated').map((f) => [f.id, f.day, f.fill?.n])).toEqual([['r2', '2026-12-01', 11]]);
  });
  it('one person on two steps, whatever the capitals and spaces', () => {
    expect(allFindings(e).filter((f) => f.check === 'same-person').map((f) => f.set).sort()).toEqual(['deliveries', 'payments', 'requirements']);
  });
  it('changed bank details but not new ones, and deleted entries', () => {
    expect(allFindings(e).filter((f) => f.check === 'bank-changed').map((f) => [f.id, f.why])).toEqual([['a1', 'was A/c XX11 SBIN0000001, now A/c XX22 HDFC0000001']]);
    expect(of(e, 'deleted')).toEqual(['a3']);
  });
  it('one person on two steps comes after everything else', () => {
    const same = allFindings(e).map((f) => f.check === 'same-person');
    expect(same.indexOf(true)).toBe(same.filter((x) => !x).length);
  });
  it('keeps to the dates, the site and the party', () => {
    expect(findingsFor(explorer({}, { from: '2026-12-15', to: '2026-12-16' })).map((f) => f.id)).toEqual(['a3', 'a1']);
    expect(new Set(findingsFor(e, { site: 'Hatma' }).map((f) => f.id))).toEqual(new Set(['b5', 'r2']));
    // A requirement is of the parties of its POs
    expect(findingsFor(e, { party: 'Shree Cement' }).map((f) => f.id)).toContain('r1');
    expect(findingsFor(e, { party: 'Indian Oil' }).map((f) => f.id)).not.toContain('r1');
  });
});

describe('a purchase side by side', () => {
  it('says what does not agree', () => {
    // The money of a delivery stops at the PO; the two bags too many show on their line
    const c = comparePurchase(explorer(), '1')!;
    expect(c.steps.map((s) => [s.id, s.amount, s.off?.way, s.off?.by])).toEqual([['ordered', 1000, undefined, undefined], ['received', 1000, undefined, undefined], ['billed', 1100, 'above', 100], ['paid', 1100, undefined, undefined]]);
    expect(c.items).toEqual([{ item: 'OPC 53', unit: 'Bags', ordered: 10, received: 12, off: 2 }]);
  });
  it('says what was taken off the delivery', () => {
    const closed = { ...good, short_closures: [{ item_name: 'OPC 53', po_line_id: 'a', qty: 1, unit: 'Bags', value: 50 }] };
    const e = explorer({ pos: [closed, ...data.pos.slice(1)] as never, returns: [{ id: 'ret', return_number: 'RET-1', po_id: '1', vendor_id: 'v1', site_id: 's1', status: 'Raised', debit_note_amount: 100, lines: [], created_at: at('2026-12-14') }] as never });
    const c = comparePurchase(e, '1')!;
    expect([c.sentBack, c.closedShort]).toEqual([100, 50]);
    expect(c.steps[1]).toMatchObject({ amount: 850, off: { by: 150, way: 'below' } });
  });
  it('a step not done yet is not a difference, a bill with no delivery is', () => {
    const c = comparePurchase(explorer(), '2')!;
    expect(c.steps[1]).toMatchObject({ amount: 0, rows: [], off: undefined });
    expect(c.steps[2].off).toEqual({ by: 500, way: 'above' });
    expect(comparePurchase(explorer(), 'nope')).toBeUndefined();
  });
});

describe('the audit file', () => {
  const text = (e: Explorer, where = {}) => {
    const file = auditFile(e, where, new Date('2026-12-24T06:00:00Z'));
    return { name: file.name, body: new TextDecoder().decode(file.bytes) };
  };
  const marks = new Map([held('bills', 'b1', 'question', 'Why is the rate higher?'), held('bills', 'b5', 'checked')]);
  it('has what to check, the questions and the records', () => {
    const { name, body } = text(explorer({ marks }));
    expect(name).toBe('AmarInfra_Audit_All_sites_and_parties.xlsx');
    for (const word of ['name="To check"', 'name="Questions"', 'name="Bills"', 'name="Deleted entries"', 'name="Bank detail changes"', 'Why is the rate higher?', 'Same amount as bill X-1', 'PO-8']) expect(body, word).toContain(word);
  });
  it('for one site has that site alone', () => {
    const { name, body } = text(explorer({ marks }), { site: 'Hatma' });
    expect(name).toBe('AmarInfra_Audit_Hatma.xlsx');
    expect(body).toContain('X-2');
    for (const word of ['A/02', 'Why is the rate higher?', 'name="Deleted entries"']) expect(body, word).not.toContain(word);
  });
});

describe('marks', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });
  const auditor = { id: 'me', name: 'Asha', role: 'explorer' as const };
  const on = { set: 'bills', id: 'b1', name: 'A/01' };

  it('are kept, changed and taken off, and are not among the saved views', () => {
    dbStore.setAuditMark(auditor, on, 'question', ' Why? ');
    expect(dbStore.getAuditMarks().get('bills|b1')).toMatchObject({ state: 'question', note: 'Why?', by: 'Asha' });
    dbStore.setAuditMark(auditor, on, 'checked');
    expect(dbStore.getAuditMarks().get('bills|b1')).toMatchObject({ state: 'checked' });
    expect(dbStore.getAuditMarks().get('bills|b1')!.note).toBeUndefined();
    expect(dbStore.getViews('me')).toEqual([]);
    dbStore.setAuditMark(auditor, on);
    expect(dbStore.getAuditMarks().size).toBe(0);
  });
  it('are for an Auditor alone, and a question needs its words', () => {
    expect(() => dbStore.setAuditMark({ ...auditor, role: 'director' }, on, 'checked')).toThrow(/Auditor/);
    expect(() => dbStore.setAuditMark(auditor, on, 'question', '  ')).toThrow(/question/);
    expect(() => dbStore.setAuditMark(auditor, on, 'question', 'x'.repeat(501))).toThrow(/long/);
  });
  it('stand on the record in its list and among the marked records', () => {
    const e = explorer({ marks: new Map([held('bills', 'b1', 'question', 'Why?'), held('bills', 'gone', 'question', 'Old')]) });
    expect(e.rows('bills').find((r) => r.id === 'b1')!.cells).toMatchObject({ mark: 'Question', markNote: 'Why?', markBy: 'Asha' });
    expect(e.rows('bills').find((r) => r.id === 'b2')!.cells.mark).toBe('Not checked');
    expect(markedRecords(e, 'question').map((m) => m.id)).toEqual(['b1']);
    expect(markedRecords(e, 'question', { site: 'Hatma' })).toEqual([]);
  });
  it('the server keeps an Auditor’s own marks and shows them to the Auditors and Directors alone', () => {
    const user = (id: string, role: string) => ({ id, name: id, phone: '9826100055', role, account_status: 'Approved' }) as unknown as PublicUser;
    const mark = { id: 'm', user_id: 'me', name: 'Mark on A/01', spec: {}, mark: { set: 'bills', id: 'b1', state: 'question', note: 'Why?' } };
    const may = (who: PublicUser, record: Any, existing?: Any) => authorizeWrite(who, { collection: C.VIEWS, record }, existing).ok;
    expect(may(user('me', 'explorer'), mark)).toBe(true);
    expect(may(user('other', 'explorer'), mark, mark)).toBe(false);
    for (const bad of [{ set: 'bills', id: 'b1', state: 'paid' }, { set: 'bills', state: 'checked' }, { set: 'bills', id: 'b1', state: 'question', note: 'x'.repeat(501) }, null]) expect(may(user('me', 'explorer'), { ...mark, mark: bad })).toBe(false);
    for (const role of ['director', 'viewer', 'purchaser']) expect(may(user('me', role), mark), role).toBe(false);
    const sees = (role: string) => Boolean(filterForRead(user('other', role), [{ collection: C.VIEWS, payload: mark }])[C.VIEWS]?.length);
    expect([sees('explorer'), sees('director'), sees('viewer'), sees('purchaser'), sees('purchase_head'), sees('site_engineer')]).toEqual([true, true, false, false, false, false]);
  });
});

describe('the history in plain words', () => {
  it('says what was done', () => {
    expect(actionWords({ action: 'STATUS_CHANGED', entity_type: 'payment', to_status: 'Paid' })).toBe('Bill paid');
    expect(actionWords({ action: 'CREATED', entity_type: 'grn' })).toBe('Delivery received');
    expect(actionWords({ action: 'ENTRY_DELETED', entity_type: 'po' })).toBe('Entry deleted');
    expect(actionWords({ action: 'SOMETHING_NEW_po', entity_type: 'po' })).toBe('Something new PO');
  });
  it('names a payment by its bill, with its party', () => {
    const e = explorer({ audit: [{ id: 'x', entity_type: 'payment', entity_id: 'pb1', action: 'PAID', actor_id: 'd', actor_name: 'Karan', actor_role: 'director', created_at: at('2026-12-20') }] as never });
    expect(e.rows('activity')[0].cells).toMatchObject({ action: 'Bill paid', number: 'Bill A/01', party: 'Shree Cement', site: 'Narbhangpur' });
  });
});
