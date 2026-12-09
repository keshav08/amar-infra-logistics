import { describe, it, expect } from 'vitest';
import { emptyPOLine, poLinesProblem } from '@/lib/po-lines';
import { pastRateFor, sameItemName } from '@/lib/past-rate';
import type { POLineItem, PurchaseOrder } from '@/types';

/**
 * Item 39 of the client's list: a new PO line came pre-filled with made-up values (Gitti, 10 Nos at ₹385, freight
 * ₹8,000) and "Past Rate History" showed another item's rate. A line now starts empty, a PO cannot be issued with a
 * line missing its name, quantity, unit or rate, and the past rate is this vendor's for this item only.
 */
describe('a new PO line', () => {
  it('starts empty: no name, quantity, unit, rate or freight', () => {
    expect(emptyPOLine('l1')).toEqual({ id: 'l1', item_name: '', specifications: '', quantity: 0, unit: '', rate: 0, gst_percent: 18, amount: 0, freight_amount: 0 });
    expect(emptyPOLine('l2', 0).gst_percent).toBe(0);
  });
});

describe('issuing a PO', () => {
  const complete = { item_name: 'Gitti 20mm', quantity: 111.72, unit: 'CUM', rate: 1250.5, freight_amount: 0 };

  it('is allowed when every line has its name, quantity, unit and rate', () => {
    expect(poLinesProblem([complete])).toBeNull();
  });

  it('is refused for an empty line, saying which line and what is missing', () => {
    expect(poLinesProblem([complete, { ...emptyPOLine('x') }])).toBe('Line 2: enter the material name, quantity, unit and rate.');
    expect(poLinesProblem([{ ...complete, rate: 0 }])).toBe('Line 1 (Gitti 20mm): enter the rate.');
    expect(poLinesProblem([{ ...complete, quantity: 0, rate: 0 }])).toBe('Line 1 (Gitti 20mm): enter the quantity and rate.');
  });

  it('refuses more decimals than are kept, instead of rounding them away', () => {
    expect(poLinesProblem([{ ...complete, quantity: 111.7205 }])).toMatch(/Line 1 \(Gitti 20mm\): the quantity can have up to 3 decimals/);
    expect(poLinesProblem([{ ...complete, rate: 15.125 }])).toMatch(/the rate can have up to 2 decimals/);
    expect(poLinesProblem([{ ...complete, quantity: 0.025, rate: 15.12 }])).toBeNull();
  });
});

describe('the past rate beside the rate box', () => {
  const line = (item_name: string, rate: number, unit: string): POLineItem => ({
    id: item_name, item_name, specifications: '', quantity: 1, unit, rate, gst_percent: 18, amount: rate, freight_amount: 0,
  });
  const po = (id: string, vendor_id: string, created_at: string, items: POLineItem[], status: PurchaseOrder['status'] = 'Issued') =>
    ({ id, po_number: id, vendor_id, status, created_at, items });
  const pos = [
    po('PO-1', 'v-badri', '2026-11-02T10:00:00Z', [line('Gitti 20mm', 1100, 'CUM'), line('Cement OPC 53', 385, 'Bag')]),
    po('PO-2', 'v-badri', '2026-12-03T10:00:00Z', [line('Gitti  20MM', 1066.25, 'CUM')]),
    po('PO-3', 'v-other', '2026-12-05T10:00:00Z', [line('Gitti 20mm', 990, 'CUM')]),
    po('PO-4', 'v-badri', '2026-12-06T10:00:00Z', [line('Gitti 20mm', 2000, 'CUM')], 'Pending Approval'),
    po('PO-5', 'v-badri', '2026-12-07T10:00:00Z', [line('Gitti 20mm', 3000, 'CUM')], 'Cancelled'),
  ];

  it("is this vendor's latest agreed rate for this item, with its unit and date", () => {
    expect(pastRateFor(pos, 'v-badri', 'gitti 20mm')).toEqual({ rate: 1066.25, unit: 'CUM', date: '2026-12-03T10:00:00Z', poNumber: 'PO-2' });
    expect(pastRateFor(pos, 'v-badri', 'Cement OPC 53')).toMatchObject({ rate: 385, unit: 'Bag', poNumber: 'PO-1' });
  });

  it('shows nothing for another item, another vendor with no history, or an empty name', () => {
    expect(pastRateFor(pos, 'v-badri', 'Sand')).toBeUndefined();
    expect(pastRateFor(pos, 'v-new', 'Gitti 20mm')).toBeUndefined();
    expect(pastRateFor(pos, 'v-badri', '  ')).toBeUndefined();
  });

  it('compares names as people type them', () => {
    expect(sameItemName('TMT Steel 12 mm', 'tmt  steel 12 mm')).toBe(true);
    expect(sameItemName('Gitti 10mm', 'Gitti 20mm')).toBe(false);
    expect(sameItemName('', '')).toBe(false);
  });
});
