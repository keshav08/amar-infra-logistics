import { CHECKS, WHY } from '@/lib/audit-checks';
import { MARK_WORDS, NOT_CHECKED } from '@/lib/audit-marks';
import { ALL_ACTION_WORDS } from '@/lib/audit-words';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage: mockStorage, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return { memoryStorage: store };
});

import { OWED_AGES } from '@/lib/dashboard-rows';
import { dbStore } from '@/lib/db-store';
import { cellSaid, changeOf, comparedRanges, comparesLines, exploreFile, filterText, GRAINS, HOW_LABELS, labelSaid, rowsBefore, specTitle, startSpec, STARTER_BOARD, totalsTable, type ViewSpec } from '@/lib/explorer';
import { HINDI } from '@/lib/explorer-hindi';
import { Explorer, fieldOf, hideColumns, ROLE_WORDS, setOf, SETS, TOPICS, type ExploreData } from '@/lib/explorer-sets';
import { sayIn } from '@/lib/explorer-words';
import { lifePdf, lifePdfName } from '@/lib/life-pdf';
import { morningOf } from '@/lib/morning';
import { partyPage, sitePage } from '@/lib/place-page';
import { withoutPrivate } from '@/lib/private-details';
import { rateChecks } from '@/lib/rate-check';
import { AT_WORDS, DEFAULT_STEP_DAYS, lifeRows, LIFE_STEPS, stepDaysOf } from '@/lib/requirement-lifecycle';
import { C, authorizeWrite, filterForRead } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { stepTimes, stepTimesBy } from '@/lib/step-times';

/** The thirteen additions to the Auditor's screens (Sunny, 25 Dec). "Today" is 24 Dec 2026. */
const TODAY = '2026-12-24';
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const at = (day: string) => `${day}T05:00:00.000Z`;
type Any = Record<string, unknown>;

const line = (item: string, quantity: number, rate: number, extra: Any = {}) => ({ id: item, category: 'Cement', item_name: item, quantity, unit: 'Bags', rate, gst_percent: 0, amount: quantity * rate, freight_amount: 0, ...extra });
const VENDORS = [{ id: 'v1', name: 'Shree Cement', category: 'Cement', credit_days: 5, account_number: '12345678', ifsc: 'SBIN0001234', contact_phone: '9826100001' }, { id: 'v2', name: 'Kaveri', category: 'Cement' }];
const SITES = [{ id: 's1', code: 'OD', name: 'Hatma', state: 'Odisha', approval_status: 'Approved', active: true, allocated_budget: 10_000 }, { id: 's2', code: 'CG', name: 'Raipur', state: 'CG', approval_status: 'Approved', active: true, allocated_budget: 0 }];
const po = (id: string, day: string, vendor: number, rate: number, extra: Any = {}) => ({ id, po_number: `PO-${id}`, requirement_id: `r${id}`, po_date: day, created_at: at(day), status: 'Issued', challan_required: true, site_id: 's1', site_name: 'Hatma', vendor_id: `v${vendor}`, vendor_name: VENDORS[vendor - 1].name, items: [line('OPC 53', 10, rate)], grand_total: 10 * rate, created_by_name: 'Raju', ...extra });
const req = (id: string, day: string, extra: Any = {}) => ({ id, site_id: 's1', site_name: 'Hatma', item_category: 'Cement', items: [line('OPC 53', 10, 0)], status: 'Approved', requirement_date: day, requested_by_name: 'Raju', reviewed_by: 'Karan', reviewed_at: at(day), input_mode: 'typed', created_at: at(day), ...extra });
const POS = [
  po('1', '2026-11-10', 1, 400, { status: 'Received', delivery_date: '2026-11-15' }),
  po('2', '2026-12-10', 1, 440, { delivery_date: '2026-12-15' }),
  po('3', '2026-12-05', 2, 410),
  po('4', '2026-12-20', 2, 410, { status: 'Pending Approval' }),
];
const data = {
  requirements: [req('r1', '2026-11-08'), req('r2', '2026-12-08'), req('r3', '2026-12-01'), req('r4', '2026-12-19'), req('r5', '2026-12-23', { status: 'Submitted', reviewed_at: undefined })],
  pos: POS,
  challans: [{ id: 'c1', challan_number: 'CH-1', po_id: '1', po_number: 'PO-1', site_from_name: 'Shop', site_to_id: 's1', site_to_name: 'Hatma', challan_date: '2026-11-12', status: 'Received', driver_name: 'Mohan', lines: [{ id: 'l', item_name: 'OPC 53', po_line_id: 'OPC 53', qty_received_shop: 10, qty_sent_site: 10 }], created_at: at('2026-11-12') }],
  grns: [{ id: 'g1', po_id: '1', po_number: 'PO-1', site_id: 's1', site_name: 'Hatma', item_name: 'OPC 53', po_line_id: 'OPC 53', unit: 'Bags', qty_ordered: 10, qty_received: 9, short_qty: 1, received_date: '2026-11-18', received_by_name: 'Site', created_at: at('2026-11-18') }],
  invoices: [{ id: 'i1', invoice_number: 'B-1', po_id: '1', po_number: 'PO-1', site_id: 's1', site_name: 'Hatma', vendor_id: 'v1', vendor_name: 'Shree Cement', date: '2026-11-20', amount: 4000, status: 'Pending', files: [{ url: '/api/files/a.pdf' }], uploaded_by_name: 'Raju', created_at: at('2026-11-20') }],
  payments: [{ id: 'p1', po_id: '1', po_number: 'PO-1', site_id: 's1', site_name: 'Hatma', vendor_id: 'v1', vendor_name: 'Shree Cement', grn_ids: [], bill_number: 'B-1', invoice_number: 'B-1', bill_amount: 4000, bill_date: '2026-11-20', amount_to_pay: 4000, amount_paid: 1000, paid_amount: 1000, balance_outstanding: 3000, advance_adjusted: 0, status: 'Partially Paid', payment_mode: 'UPI', payment_date: '2026-12-23', created_at: at('2026-11-20'), updated_at: at('2026-12-23') }],
  advances: [], returns: [], creditNotes: [], vendors: VENDORS, sites: SITES, stock: [], stockLevels: {}, stockCounts: [], settings: {}, awaitsOrder: () => false,
  users: [], vehicles: [], vehicleTotals: new Map(), revisions: [], audit: [], stockRate: () => undefined, stepDays: DEFAULT_STEP_DAYS,
} as unknown as ExploreData;
const explorer = (range = DECEMBER, more: Any = {}) => new Explorer({ ...data, ...more } as ExploreData, range, TODAY);
const spec = (id: Parameters<typeof startSpec>[0], more: Partial<ViewSpec> = {}): ViewSpec => ({ ...startSpec(id), ...more });

describe('time limits and where time is lost', () => {
  const rows = lifeRows(data, TODAY);
  const row = (id: string) => rows.find((r) => r.id === id)!;

  it('what waits longer than its step may is over by the days past it; a step with no limit never is', () => {
    // Ordered on the 10th, not sent: 14 days, of which 5 are allowed
    expect([row('r2').at, row('r2').waited, row('r2').over]).toEqual(['sent', 14, 9]);
    expect(row('r5').over).toBeUndefined();
    expect(lifeRows({ ...data, stepDays: { sent: 0 } }, TODAY).find((r) => r.id === 'r2')!.over).toBeUndefined();
    expect(stepDaysOf({ step_days: { sent: 9 } } as never)).toEqual({ ...DEFAULT_STEP_DAYS, sent: 9 });
  });

  it('a step takes from the one before it to its own day, for the one who did it', () => {
    expect(row('r1').spans.map((s) => [s.step, s.days, s.person])).toEqual([['approved', 0, 'Karan'], ['ordered', 2, 'Raju'], ['sent', 2, expect.any(String)], ['received', 6, 'Site'], ['billed', 2, 'Raju']]);
    const t = stepTimes(rows);
    // r1: 2 days, r2: 2 days, r3: 4 days; the PO not approved yet is not done
    expect(t.steps.ordered).toMatchObject({ done: 3, average: 2.7, longest: 4 });
    expect(t.steps.sent).toMatchObject({ done: 1, waiting: 2, over: 2 });
    expect(stepTimesBy(rows, 'party').map((l) => l.name)).toEqual(['Shree Cement', 'Kaveri']);
    expect(stepTimesBy(rows, 'site')).toHaveLength(1);
  });

  it('only the Director sets them, in whole days', () => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    dbStore.setStepDays({ sent: 7 }, { name: 'Karan', role: 'director' });
    expect(stepDaysOf(dbStore.getAppSettings())).toEqual({ ...DEFAULT_STEP_DAYS, sent: 7 });
    expect(() => dbStore.setStepDays({ sent: 1.5 }, { name: 'Karan', role: 'director' })).toThrow(/whole days/);
    expect(() => dbStore.setStepDays({ sent: 3 }, { name: 'Raju', role: 'purchaser' })).toThrow();
  });
});

describe('rates', () => {
  it('an item is held against its last purchase and against other parties', () => {
    const checks = rateChecks(data.pos);
    expect(checks.get('1|0')).toEqual({ id: '1|0' });
    // Kaveri on the 5th: 410 after 400
    expect(checks.get('3|0')).toMatchObject({ rise: 2.5, extra: 100, last: { po: 'PO-1' }, cheaper: { rate: 400, party: 'Shree Cement' } });
    expect(checks.get('2|0')).toMatchObject({ rise: 7.3, extra: 300, last: { party: 'Kaveri' }, cheaper: { rate: 410 }, saving: 300 });
    expect(explorer().rows('rate-check').find((r) => r.cells.po === 'PO-4')?.cells.result).toEqual(['Below the last rate']);
  });
});

describe('two periods', () => {
  it('a month is held against the same days of the month before, other dates against as many days', () => {
    expect(comparedRanges(DECEMBER, TODAY, 'before')).toEqual({ now: { from: '2026-12-01', to: TODAY }, before: { from: '2026-11-01', to: '2026-11-24' } });
    expect(comparedRanges({ from: '2026-11-01', to: '2026-11-30' }, TODAY, 'before')!.before).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(comparedRanges({ from: '2026-12-15', to: '2026-12-21' }, TODAY, 'before')!.before).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(comparedRanges(DECEMBER, TODAY, 'year')!.before).toEqual({ from: '2025-12-01', to: '2025-12-24' });
    expect(comparedRanges({ from: '1900-01-01', to: '2999-12-31' }, TODAY, 'before')).toBeUndefined();
  });

  it('the totals say what each was, and what was there only before', () => {
    const s = spec('orders', { compare: 'before', show: 'totals', by: ['party'], measures: [{ f: 'amount', how: 'sum' }] });
    const e = explorer();
    const all = e.rows('orders');
    const before = rowsBefore(all, s, DECEMBER, TODAY)!;
    expect(before.rows.map((r) => r.id)).toEqual(['1']);
    const now = all.filter((r) => ['2', '3'].includes(r.id));
    const table = totalsTable(now, s, before.rows);
    expect(table.rows).toEqual([['Shree Cement', 4400, 4000, 10], ['Kaveri', 4100, undefined, undefined]]);
    expect(table.total).toEqual(['Total', 8500, 4000, 112.5]);
    expect(totalsTable([], s, before.rows).rows).toEqual([['Shree Cement', undefined, 4000, -100]]);
    expect(changeOf({ value: 5 }, { value: undefined })).toEqual({ way: 'up' });
    expect([comparesLines(s), comparesLines({ ...s, by: ['date@month'] }), comparesLines({ ...s, across: 'site' })]).toEqual([true, false, false]);
    expect(new TextDecoder().decode(exploreFile(now, s, 'December', 'csv', new Date(), { rows: before.rows, dates: 'November' }).bytes)).toContain('before');
  });

  it('a list with no day of its own has nothing to compare', () => {
    expect(rowsBefore(explorer().rows('sites'), spec('sites', { compare: 'before' }), DECEMBER, TODAY)).toBeUndefined();
  });
});

describe('the morning, and a site or a party on one screen', () => {
  it('says what moved yesterday, what is stuck and what is due', () => {
    const m = morningOf(data, explorer().life(), TODAY);
    expect(m.yesterday).toBe('2026-12-23');
    expect(m.moved).toEqual([{ id: 'raised', count: 1 }, { id: 'paid', count: 1, amount: 1000 }]);
    // PO-3 has waited 19 days for its goods, PO-2 14; five are allowed
    expect(m.stuck.map((r) => r.id).slice(0, 2)).toEqual(['r3', 'r2']);
    expect(m.overdue).toEqual({ count: 1, amount: 3000 });
  });

  it('a site: its budget, what it spent, owes and waits for', () => {
    const p = sitePage(explorer(), 's1')!;
    expect([p.budget, p.spend, p.owes.total, p.owes.overdue]).toEqual([10_000, 12_500, 3000, 3000]);
    expect(p.parties).toEqual([{ name: 'Shree Cement', amount: 8400, orders: 2 }, { name: 'Kaveri', amount: 4100, orders: 1 }]);
    expect(p.waiting.every((r) => r.at !== 'finished')).toBe(true);
    expect(sitePage(explorer(), 'gone')).toBeUndefined();
  });

  it('a party: its rates in order, what came late and what came short', () => {
    const p = partyPage(explorer(), 'v1')!;
    expect(p.rates).toEqual([expect.objectContaining({ item: 'OPC 53', points: [expect.objectContaining({ rate: 400, day: '2026-11-10' }), expect.objectContaining({ rate: 440 })] })]);
    expect(p.late.map((l) => [l.po.id, l.came, l.days])).toEqual([['2', undefined, 9], ['1', '2026-11-18', 3]]);
    expect([p.due, p.receipts, p.short.length, p.dearer.length]).toEqual([2, 1, 1, 1]);
  });

  it('a requirement as a PDF', () => {
    const row = explorer().life().find((r) => r.id === 'r1')!;
    const file = Buffer.from(lifePdf(row, data).output('arraybuffer'));
    expect(file.subarray(0, 5).toString()).toBe('%PDF-');
    expect(lifePdfName({ number: 'REQ/2026-1' })).toBe('AmarInfra_REQ_2026_1.pdf');
  });
});

describe('sharing, following and hiding', () => {
  const user = (id: string, role: string, more: Any = {}) => ({ id, name: id, phone: '9826100055', role, account_status: 'Approved', ...more }) as unknown as PublicUser;
  const view = { id: 'v', user_id: 'me', name: 'Mine', spec: { set: 'orders' }, created_at: at(TODAY), updated_at: at(TODAY) };
  const sent = (to: PublicUser, payload: Any) => (filterForRead(to, [{ collection: C.VIEWS, payload }])[C.VIEWS] ?? []) as Any[];

  it('a shared view reaches the logins it is sent to and no other; taken back, it leaves them', () => {
    const other = user('other', 'explorer');
    expect(sent(other, view)).toEqual([]);
    expect(sent(other, { ...view, shared_with: ['other'] })).toHaveLength(1);
    expect(sent(user('third', 'explorer'), { ...view, shared_with: ['other'] })).toEqual([]);
    expect(sent(user('boss', 'director'), { ...view, shared_with: ['boss'] })).toEqual([]);
    const [gone] = sent(other, { ...view, shared_with: [], shared_before: ['other'] });
    expect(gone).toMatchObject({ id: 'v', name: '', spec: {}, deleted_at: expect.any(String) });
    // Only its owner changes it
    expect(authorizeWrite(other, { collection: C.VIEWS, record: { ...view, shared_with: ['other'], name: 'x' } }, { ...view, shared_with: ['other'] }).ok).toBe(false);
  });

  it('what is followed is the login’s own, and a Director may follow', () => {
    const star = { ...view, id: 'FOLLOW-boss-r1', user_id: 'boss', follow: { id: 'r1', at: 'sent', moves: [] } };
    expect(authorizeWrite(user('boss', 'director'), { collection: C.VIEWS, record: star }, undefined).ok).toBe(true);
    expect(authorizeWrite(user('boss', 'director'), { collection: C.VIEWS, record: { ...view, user_id: 'boss' } }, undefined).ok).toBe(false);
    expect(authorizeWrite(user('raju', 'purchaser'), { collection: C.VIEWS, record: { ...star, user_id: 'raju' } }, undefined).ok).toBe(false);
    expect(sent(user('boss', 'director'), star)).toHaveLength(1);
    expect(sent(user('other', 'explorer'), { ...star, shared_with: ['other'] })).toEqual([]);
  });

  it('hidden bank details and phone numbers are not sent, except the login’s own number', () => {
    const rows = [{ collection: C.VENDORS, payload: { ...VENDORS[0] } as Any }, { collection: C.PAYMENTS, payload: { id: 'pay', vendor_bank_account: '99912345678', vendor_ifsc: 'SBIN0001234' } as Any }, { collection: C.USERS, payload: { id: 'me', name: 'Me', phone: '9826100055' } }, { collection: C.USERS, payload: { id: 'x', name: 'X', phone: '9826100066' } }];
    const text = (more: Any) => JSON.stringify(filterForRead(user('me', 'explorer', more), rows));
    expect(text({})).toMatch(/12345678.*9826100066|9826100066.*12345678/);
    expect(text({ hide_bank: true })).not.toMatch(/12345678|SBIN0001234/);
    expect(text({ hide_bank: true })).toContain('9826100001');
    expect(text({ hide_phones: true })).not.toMatch(/9826100001|9826100066/);
    expect(text({ hide_phones: true })).toMatch(/9826100055.*12345678|12345678.*9826100055/);
    // It is for this role alone
    expect(JSON.stringify(filterForRead(user('v', 'viewer', { hide_bank: true, hide_phones: true }), rows))).toContain('12345678');
  });

  it('numbers inside a sentence go too; a UTR and a bill number stay', () => {
    const record = { comment: 'Call 98261 00066, A/c ••••5678 SBIN0001234', utr_reference: '9826100066', bill_number: '9826100066' };
    expect(withoutPrivate(record, { bank: true, phones: true })).toEqual({ comment: 'Call number hidden, bank details hidden', utr_reference: '9826100066', bill_number: '9826100066' });
  });

  it('their columns are out of every list', () => {
    explorer(DECEMBER, { hide: { bank: true, phones: true } });
    expect([fieldOf(setOf('parties'), 'phone'), fieldOf(setOf('parties'), 'ifsc'), fieldOf(setOf('people'), 'phone')]).toEqual([undefined, undefined, undefined]);
    explorer();
    expect(fieldOf(setOf('parties'), 'phone')).toBeDefined();
  });
  afterEach(() => hideColumns({ bank: false, phones: false }));

  describe('on the device', () => {
    beforeEach(() => {
      memoryStorage.clear();
      dbStore.resetToDefaults();
    });
    it('a view is shared by its owner, and taken back', () => {
      const mine = dbStore.saveView('a', { name: 'Spend', spec: { set: 'orders' } });
      dbStore.shareView({ id: 'a', name: 'Asha' }, mine.id, ['b', 'a']);
      expect(dbStore.getSharedViews('b').map((v) => [v.name, v.owner_name])).toEqual([['Spend', 'Asha']]);
      expect(dbStore.getViews('b')).toEqual([]);
      dbStore.shareView({ id: 'b', name: 'B' }, mine.id, ['c']);
      expect(dbStore.getSharedViews('c')).toEqual([]);
      dbStore.shareView({ id: 'a', name: 'Asha' }, mine.id, []);
      expect(dbStore.getSharedViews('b')).toEqual([]);
      expect(dbStore.getViews('a')[0].shared_before).toEqual(['b']);
    });

    it('a followed requirement gives one notice for each step it moves', () => {
      const [r] = dbStore.getRequirements();
      dbStore.followRequirement('a', { id: r.id, number: r.id, at: 'nowhere' }, true);
      expect(dbStore.getViews('a')).toEqual([]);
      dbStore.noteFollowedMoves('a', TODAY);
      dbStore.noteFollowedMoves('a', TODAY);
      expect(dbStore.getFollowNotices('a')).toMatchObject([{ type: 'FOLLOWED_MOVED', requirement_id: r.id, targetUserIds: ['a'] }]);
      dbStore.followRequirement('a', { id: r.id, number: r.id, at: 'sent' }, false);
      expect([dbStore.getFollowed('a'), dbStore.getFollowNotices('a')]).toEqual([[], []]);
    });

    it('only a Director hides details, and only from an Auditor', () => {
      const who = dbStore.registerUser({ name: 'Owner', phone: '9826100055', role: 'explorer', pin: '4821' });
      const boss = { id: 'd', name: 'Karan', role: 'director' as const };
      expect(dbStore.setHiddenDetails(who.id, { bank: true, phones: false }, boss)).toMatchObject({ hide_bank: true, hide_phones: false });
      expect(() => dbStore.setHiddenDetails(who.id, { bank: true, phones: true }, { ...boss, role: 'purchase_head' })).toThrow(/Only the Director/);
      expect(() => dbStore.setHiddenDetails(dbStore.getUsers().find((u) => u.role === 'purchaser')!.id, { bank: true, phones: true }, boss)).toThrow(/Auditor/);
    });
  });
});

describe('Hindi', () => {
  /** Every word handed to say() in the screens and the lib they use. */
  const spoken = () => {
    const out = new Set<string>();
    const dir = join(process.cwd(), 'src/components/explorer');
    for (const file of [...readdirSync(dir).map((f) => join(dir, f)), join(process.cwd(), 'src/lib/explorer.ts'), join(process.cwd(), 'src/lib/explorer-words.ts')]) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const literal = (n: ts.Node): void => {
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.add(n.text);
        else if (ts.isConditionalExpression(n)) [n.whenTrue, n.whenFalse].forEach(literal);
        else if (ts.isParenthesizedExpression(n)) literal(n.expression);
      };
      const walk = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && n.expression.getText() === 'say') literal(n.arguments[0]);
        ts.forEachChild(n, walk);
      };
      walk(source);
    }
    return out;
  };

  it('has every word of both screens', () => {
    const words = spoken();
    expect(words.size).toBeGreaterThan(250);
    for (const t of TOPICS) words.add(t.label);
    for (const s of SETS) for (const w of [s.title, ...s.noun, s.note, s.start?.label, ...s.fields.map((f) => f.label)]) if (w) words.add(w);
    for (const w of [...Object.values(AT_WORDS), ...LIFE_STEPS.flatMap((s) => [s.label, s.short]), ...Object.values(HOW_LABELS), ...Object.values(ROLE_WORDS), ...STARTER_BOARD.map((b) => b.name)]) words.add(w);
    for (const g of GRAINS) [g.label, `By ${g.label}`, `{field}, by ${g.label}`].forEach((w) => words.add(w));
    for (const r of explorer().life()) words.add(r.where);
    for (const w of OWED_AGES) words.add(w);
    for (const w of [...CHECKS.flatMap((c) => [c.label, c.note]), ...Object.values(WHY), ...ALL_ACTION_WORDS, ...Object.values(MARK_WORDS), NOT_CHECKED]) words.add(w);
    expect([...words].filter((w) => !(w in HINDI))).toEqual([]);
  });

  it('keeps every blank of the English', () => {
    const blanks = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
    for (const [english, hindi] of Object.entries(HINDI)) expect([english, blanks(hindi)]).toEqual([english, blanks(english)]);
  });

  it('says statuses and labels, and leaves names as people typed them', () => {
    const say = sayIn('hi');
    const orders = setOf('orders');
    expect(cellSaid(say, 'Issued', fieldOf(orders, 'status')!)).toBe('जारी');
    expect(cellSaid(say, 'Open', fieldOf(orders, 'site')!)).toBe('Open');
    expect(cellSaid(say, 'Over 90 days late', fieldOf(setOf('owed'), 'age')!)).toBe('90 दिन से ज़्यादा देर');
    expect(filterText(orders, { f: 'site', in: [{ value: 'hatma', label: 'Hatma' }] }, say)).toBe('साइट: Hatma');
    expect(labelSaid(say, orders, 'party', { value: '', label: 'No party' })).toBe('पार्टी नहीं');
    expect(specTitle(spec('orders', { show: 'chart', by: ['site'], measures: [{ f: '', how: 'count' }] }), say)).toBe('परचेज ऑर्डर, साइट के हिसाब से');
    expect(specTitle(spec('orders', { show: 'chart', by: ['site'], measures: [{ f: '', how: 'count' }] }))).toBe('Purchase orders by site');
  });
});
