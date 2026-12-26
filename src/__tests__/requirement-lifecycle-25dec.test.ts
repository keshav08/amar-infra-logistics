import { describe, expect, it } from 'vitest';
import { lifeEvents, lifeInDates, lifeItems, lifeRows, LIFE_STEPS, type LifeData } from '@/lib/requirement-lifecycle';

/** The Data explorer's Lifecycle tab (Sunny, 25 Dec): each requirement with its seven steps. "Today" is 24 Dec 2026. */
const TODAY = '2026-12-24';
const at = (day: string) => `${day}T05:00:00.000Z`;
type Any = Record<string, unknown>;

const line = (item: string, quantity: number, unit = 'Bags', category = 'Cement') => ({ id: item, category, item_name: item, quantity, unit, rate: 100, gst_percent: 0, amount: quantity * 100, freight_amount: 0 });
const req = (id: string, extra: Any = {}) => ({ id, site_id: 's1', site_name: 'Hatma', item_category: 'Cement', items: [line('OPC 53', 10)], status: 'Approved', requirement_date: '2026-12-01', required_by_date: '2026-12-10', requested_by_name: 'Raju', reviewed_by: 'Karan', reviewed_at: at('2026-12-03'), input_mode: 'typed', created_at: at('2026-12-01'), ...extra });
const po = (id: string, extra: Any = {}) => ({ id, po_number: `PO-${id}`, requirement_id: 'r', po_date: '2026-12-05', created_at: at('2026-12-05'), status: 'Issued', challan_required: true, site_id: 's1', site_name: 'Hatma', vendor_id: 'v', vendor_name: 'Shree', items: [line('OPC 53', 10)], grand_total: 1000, created_by_name: 'Raju', ...extra });
const challan = (order: string, status: string, qty = 10, extra: Any = {}) => ({ id: `c${order}`, challan_number: `CH-${order}`, po_id: order, challan_date: '2026-12-07', status, vehicle_number: 'CG-1', site_from_name: 'Shop', site_to_id: 's1', site_to_name: 'Hatma', lines: [{ id: 'l', item_name: 'OPC 53', po_line_id: 'OPC 53', qty_received_shop: qty, qty_sent_site: qty }], created_at: at('2026-12-07'), ...extra });
const grn = (order: string, qty = 10) => ({ id: `g${order}`, po_id: order, item_name: 'OPC 53', po_line_id: 'OPC 53', unit: 'Bags', qty_received: qty, received_date: '2026-12-12', received_by_name: 'Site', created_at: at('2026-12-12') });
const invoice = (order: string, amount = 1000) => ({ id: `i${order}`, invoice_number: `B-${order}`, po_id: order, date: '2026-12-14', amount, files: [{ url: '/api/files/a.pdf' }], uploaded_by_name: 'Raju', created_at: at('2026-12-14') });
const payment = (order: string, paid: number, extra: Any = {}) => ({ id: `p${order}`, po_id: order, grn_ids: [], bill_number: `B-${order}`, bill_amount: 1000, amount_to_pay: 1000, amount_paid: paid, paid_amount: paid, balance_outstanding: 1000 - paid, status: paid >= 1000 ? 'Paid' : paid ? 'Partially Paid' : 'Approved', payment_date: paid ? '2026-12-20' : undefined, created_at: at('2026-12-14'), updated_at: at('2026-12-14'), ...extra });
const data = (d: Any): LifeData => ({ requirements: [req('r')], pos: [], challans: [], grns: [], invoices: [], payments: [], advances: [], returns: [], creditNotes: [], sites: [{ id: 's1', name: 'Hatma' }], awaitsOrder: () => false, ...d }) as unknown as LifeData;
const one = (d: Any) => lifeRows(data(d), TODAY)[0];
const states = (r: ReturnType<typeof one>) => LIFE_STEPS.map((s) => r.steps[s.id].state).join(' ');

describe('where a requirement stands', () => {
  it('before a PO: draft, waiting for approval, a query, rejected, waiting for a PO, marked complete', () => {
    const of = (extra: Any) => { const r = one({ requirements: [req('r', extra)] }); return [r.at, r.where, r.waited]; };
    expect(of({ status: 'Draft', reviewed_at: undefined })).toEqual(['asked', 'Draft, not sent yet', 23]);
    expect(of({ status: 'Submitted', reviewed_at: undefined })).toEqual(['approved', 'Waiting for approval', 23]);
    expect(of({ status: 'Query' })[1]).toBe('Query waiting for an answer');
    expect(of({ status: 'Rejected' }).slice(0, 2)).toEqual(['stopped', 'Rejected']);
    expect(of({})).toEqual(['ordered', 'Waiting for a PO', 21]);
    expect(of({ served_complete_at: at('2026-12-06') }).slice(0, 2)).toEqual(['finished', 'Marked complete']);
  });

  it('follows one PO through every step, with the day of each and how long it has waited', () => {
    const steps: [Any, string, string, number | undefined, string][] = [
      [{ pos: [po('1', { status: 'Pending Approval' })] }, 'ordered', 'PO waiting for approval', 19, 'done done part later later later later'],
      [{ pos: [po('1')] }, 'sent', 'Waiting for the goods to be sent', 19, 'done done done waiting later later later'],
      [{ pos: [po('1')], challans: [challan('1', 'Rejected')] }, 'sent', 'Waiting for the goods to be sent', 19, 'done done done waiting later later later'],
      [{ pos: [po('1')], challans: [challan('1', 'Dispatched')] }, 'received', 'On the way to the site', 17, 'done done done done waiting later later'],
      [{ pos: [po('1')], challans: [challan('1', 'Dispatched', 4)] }, 'received', 'On the way to the site', 17, 'done done done part waiting later later'],
      [{ pos: [po('1', { status: 'Partially Received' })], challans: [challan('1', 'Received', 4)], grns: [grn('1', 4)] }, 'sent', 'Rest of the goods still to be sent', 17, 'done done done part part waiting later'],
      [{ pos: [po('1', { status: 'Received' })], challans: [challan('1', 'Received')], grns: [grn('1')] }, 'billed', 'Waiting for the bill', 12, 'done done done done done waiting later'],
      [{ pos: [po('1', { status: 'Received' })], challans: [challan('1', 'Received')], grns: [grn('1')], invoices: [invoice('1')], payments: [payment('1', 0)] }, 'paid', 'Bill in, not paid yet', 10, 'done done done done done done waiting'],
      [{ pos: [po('1', { status: 'Received' })], grns: [grn('1')], invoices: [invoice('1')], payments: [payment('1', 400)] }, 'paid', 'Part paid', 4, 'done done done skipped done done part'],
      [{ pos: [po('1', { status: 'Received' })], grns: [grn('1')], invoices: [invoice('1')], payments: [payment('1', 1000)] }, 'finished', 'Finished', undefined, 'done done done skipped done done done'],
    ];
    for (const [d, where, words, waited, all] of steps) {
      const r = one(d);
      expect([r.at, r.where, r.waited, states(r)]).toEqual([where, words, waited, all]);
    }
  });

  it('diesel goes from PO to bill; goods from stock need no PO and no bill', () => {
    const diesel = po('1', { items: [line('Diesel', 10, 'L', 'Diesel')] });
    expect(states(one({ pos: [diesel] }))).toBe('done done done skipped skipped waiting later');
    const stock = one({ challans: [challan('', 'Received', 10, { stock_issue: true, requirement_id: 'r', po_id: '', received_at: at('2026-12-08') })] });
    expect([states(stock), stock.at, stock.days]).toEqual(['done done skipped done done skipped skipped', 'finished', 7]);
  });

  it('with several POs it stands where the one furthest behind does; a cancelled one is left out', () => {
    const paidUp = { invoices: [invoice('1')], payments: [payment('1', 1000)], grns: [grn('1')] };
    const r = one({ pos: [po('1', { status: 'Received' }), po('2', { vendor_name: 'Kaveri' })], ...paidUp });
    expect([r.at, states(r), r.ordered, r.paid, r.parties]).toEqual(['sent', 'done done done waiting part part part', 2000, 1000, ['Shree', 'Kaveri']]);
    expect(one({ pos: [po('1', { status: 'Received' }), po('2', { status: 'Cancelled' })], ...paidUp }).at).toBe('finished');
    expect(one({ pos: [po('2', { status: 'Cancelled' })] }).where).toBe('PO cancelled, a new one is needed');
    expect(one({ pos: [po('1', { status: 'Received' })], ...paidUp, awaitsOrder: () => true }).where).toBe('The rest still to be ordered');
  });

  it('a bill for part of the goods, and an advance before any bill, do not finish it', () => {
    const received = { pos: [po('1', { status: 'Received' })], grns: [grn('1')] };
    const part = one({ ...received, invoices: [invoice('1', 400)], payments: [payment('1', 1000), payment('1', 0, { id: 'rest', bill_amount: 0, balance_outstanding: 600 })] });
    expect([part.at, part.where]).toEqual(['billed', 'Waiting for the rest of the bill']);
    const early = one({ pos: [po('1')], advances: [{ id: 'a', po_id: '1', amount: 300, status: 'Paid', paid_on: '2026-12-06', created_at: at('2026-12-06') }] });
    expect([early.at, early.steps.paid.state, early.paid, early.since]).toEqual(['sent', 'part', 300, '2026-12-05']);
  });

  it('says how late it is: past the day needed while not in, or received after it', () => {
    expect(one({ pos: [po('1')] }).lateBy).toBe(14);
    expect(one({ pos: [po('1', { status: 'Received' })], grns: [grn('1')] }).lateBy).toBe(2);
    expect(one({ requirements: [req('r', { status: 'Rejected' })] }).lateBy).toBeUndefined();
  });
});

describe('the list and one in full', () => {
  it('has POs raised without a requirement, and those still open from before the dates apart', () => {
    const d = data({ requirements: [req('r'), req('old', { requirement_date: '2026-10-01' }), req('gone', { requirement_date: '2026-10-01', status: 'Rejected' })], pos: [po('9', { requirement_id: '', status: 'Cancelled' })] });
    const rows = lifeRows(d, TODAY);
    expect(rows.map((r) => [r.id, r.at])).toEqual([['9', 'stopped'], ['r', 'ordered'], ['old', 'ordered'], ['gone', 'stopped']]);
    const { inDates, openBefore } = lifeInDates(rows, { from: '2026-12-01', to: '2026-12-31' });
    expect([inDates.map((r) => r.id), openBefore.map((r) => r.id)]).toEqual([['9', 'r'], ['old']]);
  });

  it('puts every event under its step, and one PO alone when asked', () => {
    const d = data({ pos: [po('1', { status: 'Received' }), po('2')], challans: [challan('1', 'Received')], grns: [grn('1')], invoices: [invoice('1')], payments: [payment('1', 1000)], advances: [{ id: 'a', po_id: '2', po_number: 'PO-2', amount: 300, status: 'Paid', paid_on: '2026-12-06', created_at: at('2026-12-06') }] });
    const [r] = lifeRows(d, TODAY);
    const all = lifeEvents(r, d);
    expect(LIFE_STEPS.map((s) => all[s.id].length)).toEqual([1, 1, 2, 1, 1, 1, 2]);
    expect(lifeEvents(r, d, '1').paid.map((e) => e.title)).toEqual(['Paid in full']);
    expect(lifeEvents(r, d, '2').paid.map((e) => e.title)).toEqual(['Advance paid']);
  });

  it('adds up each item as asked, ordered, sent and received', () => {
    const d = data({ requirements: [req('r', { items: [line('OPC 53', 10), line('Sand', 5, 'CFT')] })], pos: [po('1', { status: 'Partially Received', items: [line('opc  53', 8)] })], challans: [challan('1', 'Received', 6, { lines: [{ id: 'l', item_name: 'opc  53', po_line_id: 'opc  53', qty_sent_site: 6 }] })], grns: [{ ...grn('1', 6), po_line_id: 'opc  53' }] });
    expect(lifeItems(lifeRows(d, TODAY)[0], d)).toEqual([
      { item: 'OPC 53', unit: 'Bags', asked: 10, ordered: 8, sent: 6, received: 6, left: 2 },
      { item: 'Sand', unit: 'CFT', asked: 5, ordered: 0, sent: 0, received: 0, left: 5 },
    ]);
  });
});
