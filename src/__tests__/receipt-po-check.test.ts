import { describe, it, expect } from 'vitest';
import { authorizeWrite } from '@/lib/server/access-policy';
import { receiptPOCheck } from '@/lib/server/receipt-po-check';
import type { PublicUser } from '@/lib/server/login';

/*
 * QA 1312, defect 1: a Site Engineer's short receipt closes the PO line ("Short: will not come") and moves the PO's
 * status. The server refused the whole PO ("Only the purchase team edits a PO"), so the closure and the status were
 * lost there. The engineer may now change those receipt fields, and only as the receipts the server holds say.
 */

type Rec = Record<string, unknown>;
const engineer = { id: 'user-engineer', name: 'Ramesh Mohanty', role: 'site_engineer', site_id: 'site-odi', assigned_site_ids: ['site-odi'] } as unknown as PublicUser;
const at = '2026-12-13T05:00:00.000Z';
const later = '2026-12-13T06:00:00.000Z';

// 125 Bags at ₹354, no GST: 0.22 Bags are worth ₹77.88
const po: Rec = {
  id: 'PO-0138', po_number: 'PO-2026-0138-AH', site_id: 'site-odi', status: 'Issued', challan_required: false,
  items: [{ id: 'l1', item_name: 'QA 1312 Cement B', unit: 'Bags', quantity: 125, rate: 354, gst_percent: 0, amount: 44250, freight_amount: 0 }],
  grand_total: 44250, updated_at: at,
};
const grn = (fields: Rec = {}): Rec => ({
  id: 'GRN-0217', po_id: 'PO-0138', po_line_id: 'l1', site_id: 'site-odi', item_name: 'QA 1312 Cement B', unit: 'Bags', qty_received: 124.78, ...fields,
});
const closure = (fields: Rec = {}): Rec => ({
  po_line_id: 'l1', item_name: 'QA 1312 Cement B', unit: 'Bags', qty: 0.22, value: 77.88, grn_id: 'GRN-0217',
  remark: 'Bags torn at the gate', closed_by_name: 'Ramesh Mohanty', closed_at: later, ...fields,
});
const shortClosed = (fields: Rec = {}): Rec => ({ ...po, status: 'Received', short_closures: [closure()], updated_at: later, ...fields });
const held = (grns: Rec[], challans: Rec[] = []) => ({ grns, challans });
const write = (record: Rec, existing: Rec = po) => authorizeWrite(engineer, { collection: 'siteprocure_pos', record }, existing);

describe("the server's check of a Site Engineer's receipt on a PO", () => {
  it('124.78 of 125, "Short: will not come": the closure and "Received" are saved, as the GRN says', () => {
    expect(write(shortClosed())).toEqual({ ok: true, checkReceipt: true });
    const withGRN = held([grn({ short_choice: 'will_not_come', short_qty: 0.22 })]);
    expect(receiptPOCheck(po, shortClosed(), withGRN)).toEqual({ ok: true });
  });

  it('124.78 of 125, "More will come later": "Partially Received" is saved, with no closure', () => {
    const record = { ...po, status: 'Partially Received', updated_at: later };
    expect(write(record)).toEqual({ ok: true, checkReceipt: true });
    expect(receiptPOCheck(po, record, held([grn({ short_choice: 'more_to_come', short_qty: 0.22 })]))).toEqual({ ok: true });
    // The GRN says more will come, so the PO is not "Received"
    expect(receiptPOCheck(po, { ...record, status: 'Received' }, held([grn({ short_choice: 'more_to_come', short_qty: 0.22 })]))).toEqual({ ok: false, retry: true });
  });

  it('a full receipt moves the status; one the server does not hold yet waits for its GRN', () => {
    const record = { ...po, status: 'Received', updated_at: later };
    expect(receiptPOCheck(po, record, held([grn({ qty_received: 125 })]))).toEqual({ ok: true });
    expect(receiptPOCheck(po, record, held([]))).toEqual({ ok: false, retry: true });
    expect(receiptPOCheck(po, shortClosed(), held([]))).toEqual({ ok: false, retry: true });
  });

  it('refuses a closure the receipt does not back: wrong quantity or value, a GRN of more to come, another PO, twice', () => {
    const withGRN = held([grn({ short_choice: 'will_not_come', short_qty: 0.22 })]);
    expect(receiptPOCheck(po, shortClosed({ short_closures: [closure({ qty: 5, value: 1770 })] }), withGRN)).toMatchObject({ ok: false, reason: expect.stringMatching(/quantity/) });
    expect(receiptPOCheck(po, shortClosed({ short_closures: [closure({ value: 1 })] }), withGRN)).toMatchObject({ ok: false, reason: expect.stringMatching(/value/) });
    expect(receiptPOCheck(po, shortClosed(), held([grn({ short_choice: 'more_to_come', short_qty: 0.22 })]))).toMatchObject({ ok: false, reason: expect.any(String) });
    expect(receiptPOCheck(po, shortClosed(), held([grn({ po_id: 'PO-OTHER', short_choice: 'will_not_come', short_qty: 0.22 })]))).toMatchObject({ ok: false, reason: expect.any(String) });
    expect(receiptPOCheck(po, shortClosed({ short_closures: [closure({ po_line_id: 'nope' })] }), withGRN)).toMatchObject({ ok: false, reason: expect.any(String) });
    expect(receiptPOCheck(po, shortClosed({ short_closures: [closure({ grn_id: undefined })] }), withGRN)).toMatchObject({ ok: false, reason: expect.any(String) });
    const once = shortClosed();
    expect(receiptPOCheck(once, { ...once, short_closures: [closure(), closure()] }, withGRN)).toMatchObject({ ok: false, reason: /already closed/ });
  });

  it("a challan's line that arrived short and will not come closes the PO line, from the challan the server holds", () => {
    const withChallan = { ...po, challan_required: true };
    const challan = (fields: Rec = {}): Rec => ({
      id: 'CH-1', po_id: 'PO-0138', site_to_id: 'site-odi', status: 'Discrepancy',
      lines: [{ po_line_id: 'l1', item_name: 'QA 1312 Cement B', qty_sent_site: 125, qty_received_site: 124.78, short_choice: 'will_not_come' }],
      ...fields,
    });
    const record = { ...withChallan, status: 'Received', short_closures: [closure({ challan_id: 'CH-1', grn_id: 'GRN-0217' })], updated_at: later };
    expect(receiptPOCheck(withChallan, record, held([grn()], [challan()]))).toEqual({ ok: true });
    // The challan's receipt has not reached the server yet: wait for it
    expect(receiptPOCheck(withChallan, record, held([grn()], [challan({ status: 'Dispatched' })]))).toEqual({ ok: false, retry: true });
    // The site said the rest will come
    const more = challan({ lines: [{ po_line_id: 'l1', item_name: 'QA 1312 Cement B', qty_sent_site: 125, qty_received_site: 124.78, short_choice: 'more_to_come' }] });
    expect(receiptPOCheck(withChallan, record, held([grn()], [more]))).toMatchObject({ ok: false, reason: expect.any(String) });
  });

  it('everything else on a PO stays the purchase team\'s, and a closure once saved is never changed or taken off', () => {
    expect(write({ ...po, grand_total: 1, updated_at: later })).toMatchObject({ ok: false, reason: 'Only the purchase team edits a PO.' });
    expect(write({ ...shortClosed(), items: [] })).toMatchObject({ ok: false, reason: 'Only the purchase team edits a PO.' });
    const once = shortClosed();
    expect(write({ ...once, short_closures: [], updated_at: '2026-12-13T07:00:00.000Z' }, once)).toMatchObject({ ok: false, reason: /stays on the PO/ });
    expect(write({ ...once, short_closures: [closure({ qty: 0.1 })], updated_at: '2026-12-13T07:00:00.000Z' }, once)).toMatchObject({ ok: false, reason: /stays on the PO/ });
    // A status a receipt never gives, or out of one the purchase team set
    expect(receiptPOCheck(po, { ...po, status: 'Cancelled' }, held([]))).toMatchObject({ ok: false, reason: /status/ });
    expect(receiptPOCheck({ ...po, status: 'Invoiced' }, { ...po, status: 'Received' }, held([grn({ qty_received: 125 })]))).toMatchObject({ ok: false, reason: /status/ });
    // A refused delivery alone is not a receipt: saved as before, with no check
    expect(write({ ...po, delivery_rejections: [{ id: 'DR-1', reason: 'Wrong grade' }], updated_at: later })).toEqual({ ok: true });
  });

  it('a PO at a site the engineer is not assigned to is refused, as before', () => {
    const elsewhere = { ...po, site_id: 'site-cg3' };
    expect(write({ ...elsewhere, status: 'Received', updated_at: later }, elsewhere)).toMatchObject({ ok: false, reason: /not assigned/ });
  });
});
