import { describe, expect, it } from 'vitest';
import type { POLineItem, PurchaseOrder } from '@/types';
import { lineValueAt, poTotals } from '@/lib/amounts';
import { emptyPOLine, linesGstProblem, poLinesProblem, withGstInRate, withLineChange } from '@/lib/po-lines';
import { draftIssues, newDraft } from '@/lib/po-drafts';
import { purchaseRowsForPeriod, type PurchaseRow } from '@/lib/purchase-trail';
import { generatePOPDF } from '@/lib/pdf-generator';

/** Karan, 23 Dec: shops quote the rate with GST in it; staff typed 118 at 0% GST. The rate box now says which it is. */
const line = (over: Partial<POLineItem> = {}): POLineItem => ({ ...emptyPOLine('l1'), item_name: 'Cement', quantity: 10, unit: 'Bags', ...over });
const typed = (rate: number, gst: number, quantity = 10) =>
  withLineChange(withLineChange(withGstInRate(line({ quantity }), true), 'rate', rate), 'gst_percent', gst);

describe('a rate with GST in it', () => {
  it('works back to the rate before GST, whichever box is filled first', () => {
    expect(typed(118, 18)).toMatchObject({ rate: 100, rate_incl_gst: 118, gst_percent: 18, amount: 1000 });
    const gstFirst = withGstInRate(withLineChange(withLineChange(line(), 'gst_percent', 18), 'rate', 118), true);
    expect(gstFirst).toMatchObject({ rate: 100, rate_incl_gst: 118, amount: 1000 });
    expect(withLineChange(gstFirst, 'gst_percent', 5).rate).toBeCloseTo(112.380952, 6);
  });

  it('the total is what the shop quoted, not a rounded rate times the quantity', () => {
    const l = typed(140, 18, 1000);
    expect(poTotals([l]).grandTotal).toBe(140000);
    expect(lineValueAt(l, 500)).toBe(70000);
    expect(poLinesProblem([l])).toBeNull();
  });

  it('marking it back as without GST keeps the figure in the box', () => {
    const back = withGstInRate(typed(118, 18), false);
    expect(back).toMatchObject({ rate: 118, amount: 1180 });
    expect('rate_incl_gst' in back).toBe(false);
  });

  it('a rate typed before GST is as before', () => {
    expect(withLineChange(line({ gst_percent: 18 }), 'rate', 100)).toEqual(line({ gst_percent: 18, rate: 100, amount: 1000 }));
  });

  it('refuses 0% GST on it, and more than 3 decimals as typed', () => {
    const zero = typed(118, 0);
    expect(linesGstProblem([zero], new Set(['l1']))).toMatch(/not 0%/);
    expect(linesGstProblem([typed(118, 18)], new Set(['l1']))).toBeNull();
    expect(draftIssues(newDraft('d', { lineItems: [zero], gstPicked: ['l1'] }), { vendorExists: () => true, needsMaterial: false }).find((i) => i.field === 'line')?.lineFields).toEqual(['gst']);
    expect(poLinesProblem([typed(118.1234, 18)])).toMatch(/3 decimals/);
  });

  it('a PO raised with GST in the rate at 0% is put right by marking it Incl. and picking the GST (Karan, 23 Dec evening)', () => {
    // His bill: 100 at 2,336 + 18%, entered as 2,756.48 at 0%
    const wrong = line({ quantity: 100, rate: 2756.48, gst_percent: 0, amount: 275648 });
    const fixed = withLineChange(withGstInRate(wrong, true), 'gst_percent', 18);
    expect(fixed).toMatchObject({ rate: 2336, rate_incl_gst: 2756.48, gst_percent: 18, amount: 233600 });
    expect(poTotals([fixed])).toMatchObject({ base: 233600, tax: 42048, grandTotal: 275648 });
  });

  it('prints the rate before GST and the rate quoted on the PO', () => {
    const text = generatePOPDF({
      id: 'P', po_number: 'PO-1', vendor_name: 'V', vendor_address: '', site_name: 'S', site_address: '', items: [typed(118, 18)],
      total_base_amount: 1000, total_tax_amount: 180, total_freight: 0, grand_total: 1180, advance_amount_paid: 0, created_by_name: 'A', created_at: '2026-12-23',
    } as unknown as PurchaseOrder).output();
    expect(text).toContain('(100.00)');
    expect(text).toContain('(118.00 incl. GST)');
  });
});

describe('"Today" on All purchases (Karan, 23 Dec)', () => {
  const row = (id: string, raisedAt: string, open: boolean, poDate?: string, status = 'Issued') =>
    ({ id, raisedAt, open, pos: poDate ? [{ po_date: poDate, created_at: poDate, status }] : [] }) as unknown as PurchaseRow;
  it('is what was raised or ordered today; the older open ones are apart', () => {
    const rows = [
      row('raised-today', '2026-12-23', true),
      row('ordered-today', '2026-12-01', true, '2026-12-23'),
      row('cancelled-today', '2026-12-01', true, '2026-12-23', 'Cancelled'),
      row('old-open', '2026-12-01', true, '2026-12-02'),
      row('old-done', '2026-12-01', false, '2026-12-02'),
    ];
    const { inPeriod, openFromOutside } = purchaseRowsForPeriod(rows, (d) => d === '2026-12-23');
    expect(inPeriod.map((r) => r.id)).toEqual(['raised-today', 'ordered-today']);
    expect(openFromOutside.map((r) => r.id)).toEqual(['cancelled-today', 'old-open']);
  });
});
