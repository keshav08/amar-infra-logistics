import { describe, it, expect } from 'vitest';
import type { POCharge, POLineItem, PurchaseOrder } from '@/types';
import { chargesShareByLine, poTotals, sumMoney } from '@/lib/amounts';
import { computeGrnValue, deliveredValueOfPO, poNetPosition } from '@/lib/finance';
import {
  LINE_FREIGHT_ROW_ID,
  chargeRowsOf,
  chargesProblem,
  chargesText,
  chargesToSave,
  editedLinesAndCharges,
  freightRow,
  poTotalsFields,
} from '@/lib/po-charges';

/** Changes.pdf 2.6: freight and other charges under the lines, each with its GST, the grand total last. */
const line = (id: string, quantity: number, rate: number, gst = 18, freight = 0): POLineItem => ({
  id,
  item_name: id,
  specifications: '',
  quantity,
  unit: 'Nos',
  rate,
  gst_percent: gst,
  amount: quantity * rate,
  freight_amount: freight,
});
const freight = (amount: number, gst = 0): POCharge => ({ id: 'freight', kind: 'freight', name: 'Freight', amount, gst_percent: gst });
const other = (name: string, amount: number, gst = 0): POCharge => ({ id: `c-${name}`, kind: 'other', name, amount, gst_percent: gst });

describe('PO totals with charges', () => {
  it('add items value, GST on items, freight, other charges and GST on charges, in that order, to the grand total', () => {
    const totals = poTotals([line('a', 10, 100)], [freight(500, 5), other('Packing', 200, 18)]);
    expect(totals).toEqual({ base: 1000, tax: 180, freight: 500, otherCharges: 200, chargesTax: 61, grandTotal: 1941 });
  });

  it('keep an old PO the same: its line freights count as freight at 0% GST', () => {
    const totals = poTotals([line('a', 10, 100, 18, 300), line('b', 1, 50, 0, 20)]);
    expect(totals).toEqual({ base: 1050, tax: 180, freight: 320, otherCharges: 0, chargesTax: 0, grandTotal: 1550 });
  });

  it('are saved on the PO with the grand total last', () => {
    const { fields } = poTotalsFields([line('a', 10, 100)], [freight(500, 5)]);
    expect(fields).toEqual({
      total_base_amount: 1000,
      total_tax_amount: 180,
      total_freight: 500,
      total_other_charges: 0,
      total_charges_tax: 25,
      grand_total: 1705,
    });
  });
});

describe('sharing the charges across part deliveries (by value received)', () => {
  it('gives each line the part of the charges its items value is, to the paisa', () => {
    const shares = chargesShareByLine([line('a', 10, 100), line('b', 10, 300)], [freight(500, 5), other('Packing', 200, 18)]);
    expect(shares).toEqual([190.25, 570.75]);
    expect(sumMoney(shares)).toBe(761);
  });

  it('puts the paisa left by rounding on the last line', () => {
    const shares = chargesShareByLine([line('a', 1, 1), line('b', 1, 1), line('c', 1, 1)], [freight(100)]);
    expect(shares).toEqual([33.33, 33.33, 33.34]);
  });

  it('values a part delivery with its share of the charges, and the lots add up to the grand total', () => {
    const po = { items: [line('a', 10, 100), line('b', 10, 300)], charges: [freight(500, 5), other('Packing', 200, 18)], grand_total: 0 };
    po.grand_total = poTotals(po.items, po.charges).grandTotal;
    // Half of line a: 500 + 90 GST + half of its 190.25 share
    expect(computeGrnValue(po, 'a', 5, 'a').value).toBe(685.13);
    const rest = computeGrnValue(po, 'a', 5, 'a', 5).value;
    const lineB = computeGrnValue(po, 'b', 10, 'b').value;
    expect(sumMoney([685.13, rest, lineB])).toBe(po.grand_total);
  });

  it('counts the charges in what a partly received PO has delivered and in its net position', () => {
    const po = {
      id: 'PO-1',
      status: 'Partially Received' as const,
      items: [line('a', 10, 100), line('b', 10, 300)],
      charges: [freight(400)],
      grand_total: 0,
    };
    po.grand_total = poTotals(po.items, po.charges).grandTotal;
    const grns = [{ po_id: 'PO-1', item_name: 'b', qty_received: 10, po_line_id: 'b' }];
    // Line b: 3000 + 540 GST + 3/4 of the freight
    expect(deliveredValueOfPO(po, grns)).toBe(3840);
    const net = poNetPosition(po, { challans: [], grns, returns: [] });
    expect(net.deliveredValue).toBe(3840);
    expect(net.orderedValue).toBe(po.grand_total);
  });

  it('values an old PO as before, its freight staying with its own line', () => {
    const po = { items: [line('a', 10, 100, 18, 300), line('b', 10, 300)], grand_total: 0 };
    po.grand_total = poTotals(po.items).grandTotal;
    expect(computeGrnValue(po, 'a', 5, 'a').value).toBe(740);
    expect(computeGrnValue(po, 'b', 10, 'b').value).toBe(3540);
  });
});

describe('the charge rows of a PO', () => {
  it('show an old PO its line freights as one freight row at 0% GST', () => {
    const rows = chargeRowsOf({ items: [line('a', 10, 100, 18, 300), line('b', 1, 50, 0, 20)] });
    expect(rows).toEqual([{ id: LINE_FREIGHT_ROW_ID, kind: 'freight', name: 'Freight', amount: 320, gst_percent: 0 }]);
  });

  it('start a PO with an empty freight row, then its other charges', () => {
    expect(chargeRowsOf({ items: [line('a', 1, 1)] })).toEqual([freightRow()]);
    expect(chargeRowsOf({ items: [line('a', 1, 1)], charges: [other('Packing', 200), freight(50, 5)] }).map((r) => r.name)).toEqual(['Freight', 'Packing']);
  });

  it('need a name and an amount for another charge, and refuse negative amounts', () => {
    expect(chargesProblem([freightRow(), other('', 200)])).toBe('Other charge 1: type what the charge is for, as "Packing".');
    expect(chargesProblem([freightRow(), other('Loading', 0)])).toBe('Other charge 1 (Loading): enter its amount, or remove the row.');
    expect(chargesProblem([freight(-5)])).toBe('Freight: the amount cannot be negative.');
    expect(chargesProblem([freight(10.555)])).toBe('Freight: the amount can have up to 2 decimals.');
    expect(chargesProblem([freight(500, 5), other('Packing', 200, 18)])).toBeNull();
  });

  it('save only the rows with an amount, names trimmed', () => {
    expect(chargesToSave([freightRow(), { ...other('Packing', 200), name: ' Packing ' }, other('', 0)])).toEqual([other('Packing', 200)]);
  });

  it('read as words for a revision', () => {
    expect(chargesText({ items: [line('a', 1, 1)], charges: [freight(500, 5), other('Packing', 200)] })).toBe('Freight ₹500 + 5% GST; Packing ₹200');
    expect(chargesText({ items: [line('a', 1, 1)] })).toBe('None');
  });
});

describe('editing an old PO', () => {
  const items = [line('a', 10, 100, 18, 300), line('b', 1, 50, 0, 20)];

  it('keeps the freight on its lines while the freight row is left as it showed', () => {
    const rows = [...chargeRowsOf({ items }), other('Packing', 100)];
    const edited = editedLinesAndCharges(items, rows);
    expect(edited.items).toBe(items);
    expect(edited.charges).toEqual([other('Packing', 100)]);
    expect(poTotals(edited.items, edited.charges).grandTotal).toBe(1650);
  });

  it('moves the freight under the lines once it is changed', () => {
    const rows = chargeRowsOf({ items }).map((r) => ({ ...r, gst_percent: 5 }));
    const edited = editedLinesAndCharges(items, rows);
    expect(edited.items.map((it) => it.freight_amount)).toEqual([0, 0]);
    expect(edited.charges).toEqual([freight(320, 5)]);
    expect(poTotals(edited.items, edited.charges)).toMatchObject({ freight: 320, chargesTax: 16, grandTotal: 1566 });
  });
});

describe('the PO PDF', () => {
  it('ends each line at GST and prints the charges under the lines, the grand total last', async () => {
    const { generatePOPDF } = await import('@/lib/pdf-generator');
    const items = [line('Cement', 10, 100)];
    const charges = [freight(500, 5), other('Packing', 200, 18)];
    const po = {
      id: 'PO-1', po_number: 'PO-2026-0101-AB', created_at: '2026-12-10T06:00:00Z', vendor_name: 'V', vendor_gstin: '', vendor_phone: '', vendor_address: '',
      site_name: 'S', site_incharge_name: 'I', site_incharge_mobile: '1', delivery_date: '2026-12-12', items, charges,
      ...poTotalsFields(items, charges).fields, advance_amount_paid: 0, terms_and_conditions: '', created_by_name: 'A',
    } as unknown as PurchaseOrder;
    // The PDF escapes brackets in its text
    const text = generatePOPDF(po).output().replace(/\\([()])/g, '$1');
    const order = ['Items value:', 'GST on items:', 'Freight (GST 5%):', 'Packing (GST 18%):', 'GST on charges:', 'Grand Total:'].map((t) => text.indexOf(t));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain('Rs. 1,941.00');
  });
});
