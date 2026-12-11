import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import { dateKeyDaysFromToday } from '@/lib/utils';
import type { POLineItem, PurchaseOrder } from '@/types';
import { DIRECTOR, REQUIRED_PHOTOS } from './helpers/lifecycle-fixtures';

/**
 * A PO can list the same material twice (two sizes or rates under one name, as on demo PO-2026-0063). Each receipt
 * must count against its own line: matched by name, every lot fell on the first line, the second never arrived, and
 * the PO stayed on the GRN tab to be received again and again.
 */
const ENGINEER = { id: 'user-engineer', name: 'Ramesh Mohanty' };
const aggregate = (id: string, rate: number): POLineItem => ({
  id,
  item_name: 'Crushed Aggregate 20mm',
  category: 'Aggregates',
  specifications: '',
  unit: 'Brass',
  quantity: 50,
  rate,
  gst_percent: 0,
  amount: 50 * rate,
  freight_amount: 0,
});
const LINES = [aggregate('agg-a', 3000), aggregate('agg-b', 3200)];

function raisePO(challanRequired: boolean): PurchaseOrder {
  const site = dbStore.getSites().find((s) => s.id === 'site-odi')!;
  const vendor = dbStore.getVendors()[0];
  const req = dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: 'Aggregates',
    input_mode: 'photo',
    item_details: { item_name: 'Crushed Aggregate 20mm', quantity: 100, unit: 'Brass' },
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: ENGINEER.id,
    requested_by_name: ENGINEER.name,
    requested_by_phone: '9826100099',
    status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director', DIRECTOR);
  const total = LINES.reduce((sum, it) => sum + it.amount, 0);
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: site.id,
      site_name: site.name,
      site_address: site.address,
      site_incharge_name: site.incharge_name || 'Store keeper',
      site_incharge_mobile: site.incharge_phone || '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: LINES,
      total_base_amount: total,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: total,
      advance_amount_paid: 0,
      balance_payable: total,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: '30 days net',
      status: 'Issued',
      challan_required: challanRequired,
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
    },
    'Alok Khandelwal',
    'purchaser'
  );
}

const po = (id: string) => dbStore.getPOs().find((p) => p.id === id)!;
const invoiceQueue = () =>
  posAwaitingInvoice(dbStore.getPOs(), { grns: dbStore.getGRNs(), invoices: dbStore.getInvoices(), returns: dbStore.getPurchaseReturns() });
const newNotes = (before: Set<string>) => dbStore.getNotifications().filter((n) => !before.has(n.id));

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('a PO listing the same material on two lines', () => {
  it('without a challan: receiving both lines moves the PO on to its invoice', () => {
    const raised = raisePO(false);
    const before = new Set(dbStore.getNotifications().map((n) => n.id));
    const grns = dbStore.receivePODirect(raised.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [
        { line_id: 'agg-a', qty_received: 50 },
        { line_id: 'agg-b', qty_received: 50 },
      ],
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });

    expect(grns.map((g) => g.po_line_id)).toEqual(['agg-a', 'agg-b']);
    expect(grns.map((g) => g.lot_number)).toEqual([1, 1]);
    expect(po(raised.id).status).toBe('Received');
    expect(dbStore.getDirectReceiptLines(raised.id).map((l) => l.toReceive)).toEqual([0, 0]);
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).not.toContain(raised.id);
    // Each lot is priced at its own line's rate
    const tasks = dbStore.getPayments().filter((p) => p.po_id === raised.id);
    expect(tasks.map((p) => p.three_way_match.grn_calculated_value).sort()).toEqual([150000, 160000]);
    // On the Invoice tab, with the purchase team asked for the invoice
    expect(invoiceQueue().find((row) => row.po.id === raised.id)?.receivedValue).toBe(310000);
    expect(newNotes(before).filter((n) => n.type === 'INVOICE_DUE').length).toBeGreaterThan(0);
  });

  it('without a challan: receiving one line leaves only the other to come', () => {
    const raised = raisePO(false);
    dbStore.receivePODirect(raised.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [
        { line_id: 'agg-a', qty_received: 0 },
        { line_id: 'agg-b', qty_received: 50 },
      ],
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    expect(po(raised.id).status).toBe('Partially Received');
    expect(dbStore.getDirectReceiptLines(raised.id).map((l) => [l.lineId, l.toReceive])).toEqual([
      ['agg-a', 50],
      ['agg-b', 0],
    ]);

    dbStore.receivePODirect(raised.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'agg-a', qty_received: 50 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    expect(po(raised.id).status).toBe('Received');
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).not.toContain(raised.id);
  });

  it('with a challan: each challan line is received against its own PO line', () => {
    const raised = raisePO(true);
    const challan = dbStore.addChallan(
      {
        challan_number: `CHAL/${raised.po_number}/1`,
        po_id: raised.id,
        po_number: raised.po_number,
        requirement_id: raised.requirement_id,
        vendor_id: raised.vendor_id,
        vendor_name: raised.vendor_name,
        site_from_id: 'shop-vendor',
        site_from_name: raised.vendor_name,
        site_to_id: raised.site_id,
        site_to_name: raised.site_name,
        date: '2026-12-05',
        vehicle_number: 'CG-04-JB-8821',
        actual_qty: 100,
        lines: LINES.map((line, i) => ({
          id: `cl-${i}`,
          challan_id: '',
          po_line_id: line.id,
          item_name: line.item_name,
          qty_received_shop: 50,
          qty_required_po: 50,
          qty_sent_site: 50,
          outstanding_qty: 0,
          stock_qty: 0,
        })),
        attachments: {},
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    const before = new Set(dbStore.getNotifications().map((n) => n.id));
    const { grns } = dbStore.receiveChallan(challan.id, {
      lines: challan.lines.map((l) => ({ line_id: l.id, qty_received: 50 })),
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });

    expect(grns.map((g) => g.po_line_id)).toEqual(['agg-a', 'agg-b']);
    expect(po(raised.id).status).toBe('Received');
    const tasks = dbStore.getPayments().filter((p) => p.po_id === raised.id);
    expect(tasks.map((p) => p.three_way_match.grn_calculated_value).sort()).toEqual([150000, 160000]);
    expect(invoiceQueue().find((row) => row.po.id === raised.id)?.receivedValue).toBe(310000);
    expect(newNotes(before).filter((n) => n.type === 'INVOICE_DUE').length).toBeGreaterThan(0);
  });

  it('older receipts with no line recorded are still matched by name', () => {
    const raised = raisePO(false);
    const [grn] = dbStore.receivePODirect(raised.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'agg-a', qty_received: 50 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    delete grn.po_line_id;
    expect(dbStore.getDirectReceiptLines(raised.id).map((l) => l.received)).toEqual([50, 0]);
  });
});
