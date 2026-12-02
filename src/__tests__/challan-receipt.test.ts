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
import type { Challan, GRNAttachments, PurchaseOrder } from '@/types';

const PHOTO = 'data:image/jpeg;base64,AAA';
const ALL_REQUIRED_PHOTOS: GRNAttachments = { site_slip: PHOTO, bill: PHOTO, vehicle_photo_front: PHOTO };

/** Steel 10 MT (₹6.8L incl. GST) + cement 1000 bags (₹4.72L incl. GST), no advance. */
function createTwoLinePO(): PurchaseOrder {
  const site = dbStore.getSites()[0];
  const vendor = dbStore.getVendors()[0];
  const req = dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: 'Steel',
    input_mode: 'photo',
    item_details: { item_name: 'TMT Steel Fe550D', quantity: 10, unit: 'MT' },
    priority: 'normal',
    required_by_date: '2026-12-20',
    requested_by_id: 'user-se-1',
    requested_by_name: 'Raju Goyal',
    requested_by_phone: '7974261631',
    status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
  return dbStore.createPO({
    requirement_id: req.id,
    site_id: site.id,
    site_name: site.name,
    site_address: site.address,
    site_incharge_name: site.incharge_name,
    site_incharge_mobile: site.incharge_phone,
    vendor_id: vendor.id,
    vendor_name: vendor.name,
    vendor_gstin: vendor.gstin,
    vendor_phone: vendor.phone,
    vendor_address: vendor.address,
    items: [
      { id: 'steel', item_name: 'TMT Steel Fe550D', specifications: '', unit: 'MT', quantity: 10, rate: 60000, gst_percent: 18, amount: 600000, freight_amount: 0 },
      { id: 'cement', item_name: 'OPC 53 Cement', specifications: '', unit: 'Bags', quantity: 1000, rate: 400, gst_percent: 18, amount: 400000, freight_amount: 0 },
    ],
    total_base_amount: 1000000,
    total_tax_amount: 180000,
    total_freight: 0,
    grand_total: 1180000,
    advance_amount_paid: 0,
    balance_payable: 1180000,
    delivery_date: '2026-12-10',
    terms_and_conditions: '30 days net',
    status: 'Issued',
    created_by_id: 'user-pur-1',
    created_by_name: 'Purchaser',
  });
}

function dispatch(
  po: PurchaseOrder,
  sent: { lineId: 'steel' | 'cement'; qty: number }[],
  actorRole: 'purchaser' | 'director' = 'purchaser'
): Challan {
  const names = { steel: 'TMT Steel Fe550D', cement: 'OPC 53 Cement' } as const;
  const ordered = { steel: 10, cement: 1000 } as const;
  return dbStore.addChallan(
    {
      challan_number: `CHAL/${po.po_number}/${dbStore.getChallans().length + 1}`,
      po_id: po.id,
      po_number: po.po_number,
      requirement_id: po.requirement_id,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      site_from_id: 'shop-vendor',
      site_from_name: po.vendor_name,
      site_to_id: po.site_id,
      site_to_name: po.site_name,
      date: '2026-12-05',
      vehicle_number: 'CG-04-JB-8821',
      actual_qty: sent.reduce((sum, s) => sum + s.qty, 0),
      lines: sent.map((s, i) => ({
        id: `cl-${Date.now()}-${i}`,
        challan_id: '',
        po_line_id: s.lineId,
        item_name: names[s.lineId],
        qty_received_shop: s.qty,
        qty_required_po: ordered[s.lineId],
        qty_sent_site: s.qty,
        outstanding_qty: 0,
        stock_qty: 0,
      })),
      attachments: {},
      created_by_id: 'user-pur-1',
      created_by_name: 'Purchaser',
    },
    'Purchaser',
    actorRole
  );
}

const receiveAll = (challan: Challan, overrides: Record<number, number> = {}, attachments = ALL_REQUIRED_PHOTOS) =>
  dbStore.receiveChallan(challan.id, {
    lines: challan.lines.map((line, i) => ({ line_id: line.id, qty_received: overrides[i] ?? line.qty_sent_site })),
    attachments,
    receivedById: 'user-se-1',
    receivedByName: 'Raju Goyal',
  });

describe('dispatching a challan', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('starts as Dispatched and changes nothing at the site until the Site Engineer receives it', () => {
    const po = createTwoLinePO();
    const grnsBefore = dbStore.getGRNs().length;
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }]);

    expect(challan.status).toBe('Dispatched');
    expect(dbStore.getGRNs()).toHaveLength(grnsBefore);
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(0);
    // Even when everything on the PO has been sent, the PO is not received yet
    dispatch(po, [{ lineId: 'cement', qty: 1000 }]);
    expect(dbStore.getPOById(po.id)?.status).toBe('Issued');
  });
});

describe('receiving a challan at site', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('creates one GRN per line, marks the challan Received and raises the payment tasks', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [
      { lineId: 'steel', qty: 5 },
      { lineId: 'cement', qty: 200 },
    ]);

    const { challan: received, grns } = receiveAll(challan);

    expect(received.status).toBe('Received');
    expect(received.received_by_name).toBe('Raju Goyal');
    expect(grns).toHaveLength(2);
    expect(grns.every((g) => g.challan_id === challan.id && g.site_validation_status === 'Validated')).toBe(true);
    // 5 MT * 60,000 * 1.18 and 200 bags * 400 * 1.18
    const payments = dbStore.getPayments().filter((p) => p.po_id === po.id);
    expect(payments.map((p) => p.net_payable).sort((a, b) => a - b)).toEqual([94400, 354000]);
  });

  it('flags a short delivery and marks the challan as having a discrepancy', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }]);

    const { challan: received, grns } = receiveAll(challan, { 0: 8 });

    expect(received.status).toBe('Discrepancy');
    expect(grns[0].qty_received).toBe(8);
    expect(grns[0].discrepancy_flag).toBe('short');
    expect(received.lines[0].qty_received_site).toBe(8);
  });

  it('only records the quantity that actually arrived', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [
      { lineId: 'steel', qty: 5 },
      { lineId: 'cement', qty: 200 },
    ]);
    const { grns } = receiveAll(challan, { 1: 0 });
    expect(grns).toHaveLength(1);
    expect(grns[0].item_name).toBe('TMT Steel Fe550D');
  });

  it('requires the three mandatory photos', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }]);
    expect(() => receiveAll(challan, {}, { site_slip: PHOTO })).toThrow(/photo/i);
    expect(dbStore.getChallans().find((c) => c.id === challan.id)?.status).toBe('Dispatched');
    expect(dbStore.getGRNs().some((g) => g.challan_id === challan.id)).toBe(false);
  });

  it('cannot be received twice', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }]);
    receiveAll(challan);
    expect(() => receiveAll(challan)).toThrow(/already/i);
    expect(dbStore.getGRNs().filter((g) => g.challan_id === challan.id)).toHaveLength(1);
  });

  it('rejects negative or non-numeric quantities', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 10 }]);
    expect(() => receiveAll(challan, { 0: -1 })).toThrow(/quantity/i);
    expect(() => receiveAll(challan, { 0: Number.NaN })).toThrow(/quantity/i);
  });
});

describe('PO status follows what was received, line by line', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('is Partially Received until every line has arrived in full, across several challans', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    expect(dbStore.getPOById(po.id)?.status).toBe('Partially Received');

    receiveAll(dispatch(po, [{ lineId: 'cement', qty: 600 }]));
    expect(dbStore.getPOById(po.id)?.status).toBe('Partially Received');

    receiveAll(dispatch(po, [{ lineId: 'cement', qty: 400 }]));
    expect(dbStore.getPOById(po.id)?.status).toBe('Received');
  });

  it('is not Received just because one item was over-supplied while another is still short', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 14 }], 'director')); // 4 MT over the ordered 10 (Director override)
    expect(dbStore.getPOById(po.id)?.status).toBe('Partially Received');
  });
});

describe('delivery matrix of a PO', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('tracks ordered, sent, received and what is still to send for every line', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 6 }])); // received
    dispatch(po, [{ lineId: 'steel', qty: 2 }, { lineId: 'cement', qty: 300 }]); // still on the road

    const matrix = dbStore.getPODeliveryMatrix(po.id);
    const steel = matrix.find((l) => l.itemName === 'TMT Steel Fe550D')!;
    const cement = matrix.find((l) => l.itemName === 'OPC 53 Cement')!;

    expect(steel).toMatchObject({ ordered: 10, sent: 8, received: 6, inTransit: 2, outstandingToSend: 2 });
    expect(cement).toMatchObject({ ordered: 1000, sent: 300, received: 0, inTransit: 300, outstandingToSend: 700 });
  });
});

describe('invoice settlement follows the payments', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  const uploadInvoice = (po: PurchaseOrder, invoiceNumber: string, amount: number) =>
    dbStore.addInvoice(
      {
        invoice_number: invoiceNumber,
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-12-06',
        amount,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-pur-1',
        uploaded_by_name: 'Purchaser',
      },
      'Purchaser',
      'purchaser'
    );

  it('moves the invoice to Partially Paid and then Paid as the payment is settled', () => {
    const po = createTwoLinePO();
    uploadInvoice(po, 'INV-STEEL-1', 354000);
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }])); // delivered value 354,000

    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.bill_number).toBe('INV-STEEL-1');

    dbStore.markPaymentPaid(payment.id, 150000, 'NEFT/RTGS', 'UTR-1', '', true, 'Purchaser');
    expect(dbStore.getInvoices().find((i) => i.invoice_number === 'INV-STEEL-1')?.status).toBe('Partially Paid');

    dbStore.markPaymentPaid(payment.id, 204000, 'NEFT/RTGS', 'UTR-2', '', false, 'Purchaser');
    expect(dbStore.getInvoices().find((i) => i.invoice_number === 'INV-STEEL-1')?.status).toBe('Paid');
  });
});
