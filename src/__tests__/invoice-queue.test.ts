import { describe, expect, it } from 'vitest';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import type { PurchaseOrder } from '@/types';

const po = (over: Partial<PurchaseOrder> = {}): PurchaseOrder =>
  ({
    id: 'PO-1',
    po_number: 'PO-2026-0001',
    status: 'Partially Received',
    vendor_name: 'JSPL',
    site_name: 'OD-01',
    grand_total: 118000,
    items: [{ id: 'l1', item_name: 'TMT Steel', category: 'Steel', specifications: '', unit: 'MT', quantity: 10, rate: 10000, gst_percent: 18, amount: 100000, freight_amount: 0 }],
    ...over,
  }) as PurchaseOrder;

const grn = (qty: number, at: string, id = `GRN-${at}`) => ({ id, po_id: 'PO-1', item_name: 'TMT Steel', unit: 'MT', qty_received: qty, created_at: at });

describe('POs waiting for an invoice', () => {
  it('lists a received PO with what arrived, its value, what is invoiced and what is left to invoice', () => {
    const [row] = posAwaitingInvoice([po()], {
      grns: [grn(3, '2026-12-01T10:00:00Z'), grn(1, '2026-12-03T10:00:00Z')],
      invoices: [{ po_id: 'PO-1', amount: 35400 }],
      returns: [],
    });
    expect(row).toMatchObject({
      material: '4 MT TMT Steel',
      poValue: 118000,
      receivedValue: 47200,
      invoicedSoFar: 35400,
      balanceToInvoice: 11800,
      lastReceivedAt: '2026-12-03T10:00:00Z',
      firstReceivedAt: '2026-12-01T10:00:00Z',
      grnIds: ['GRN-2026-12-01T10:00:00Z', 'GRN-2026-12-03T10:00:00Z'],
    });
  });

  it('takes goods sent back off the received value', () => {
    const [row] = posAwaitingInvoice([po()], { grns: [grn(4, '2026-12-01')], invoices: [], returns: [{ po_id: 'PO-1', debit_note_amount: 11800 }] });
    expect(row.receivedValue).toBe(35400);
  });

  it('drops a PO once its invoices cover what was received, allowing for rounding within the match tolerance', () => {
    const data = (amount: number) => ({ grns: [grn(4, '2026-12-01')], invoices: [{ po_id: 'PO-1', amount }], returns: [] });
    expect(posAwaitingInvoice([po()], data(47200))).toEqual([]);
    expect(posAwaitingInvoice([po()], data(47000))).toEqual([]);
    expect(posAwaitingInvoice([po()], data(40000))).toHaveLength(1);
  });

  it('leaves out POs with nothing received yet, and lists the longest waiting first', () => {
    const rows = posAwaitingInvoice(
      [po({ id: 'PO-1', status: 'Issued' }), po({ id: 'PO-2', status: 'Received' }), po({ id: 'PO-3' })],
      { grns: [{ ...grn(10, '2026-12-05'), po_id: 'PO-2' }, { ...grn(2, '2026-11-20'), po_id: 'PO-3' }], invoices: [], returns: [] }
    );
    expect(rows.map((r) => r.po.id)).toEqual(['PO-3', 'PO-2']);
  });
});
