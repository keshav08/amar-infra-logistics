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
import type { Challan, GRNAttachments, PurchaseOrder, ShortReceiptChoice } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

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
    required_by_date: dateKeyDaysFromToday(14),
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
    delivery_date: dateKeyDaysFromToday(10),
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

/** Receives a challan as sent, or with the quantities given; a short line says the rest will come (item 10b). */
const receiveAll = (challan: Challan, overrides: Record<number, number> = {}, attachments = ALL_REQUIRED_PHOTOS, short: ShortReceiptChoice = 'more_to_come') => {
  const lines = challan.lines.map((line, i) => {
    const qty = overrides[i] ?? line.qty_sent_site;
    return { line_id: line.id, qty_received: qty, ...(qty < line.qty_sent_site ? { short_choice: short } : {}) };
  });
  return dbStore.receiveChallan(challan.id, {
    lines,
    attachments,
    ...(lines.some((l) => l.short_choice) ? { remarks: 'Truck came part loaded' } : {}),
    receivedById: 'user-se-1',
    receivedByName: 'Raju Goyal',
  });
};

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

    dbStore.approvePayment(payment.id, 'Karan', 'director');
    dbStore.markPaymentPaid(payment.id, 150000, 'NEFT/RTGS', 'UTR-1', '', true, 'Purchaser');
    expect(dbStore.getInvoices().find((i) => i.invoice_number === 'INV-STEEL-1')?.status).toBe('Partially Paid');

    dbStore.markPaymentPaid(payment.id, 204000, 'NEFT/RTGS', 'UTR-2', '', false, 'Purchaser');
    expect(dbStore.getInvoices().find((i) => i.invoice_number === 'INV-STEEL-1')?.status).toBe('Paid');
  });
});

describe('goods sent back to the vendor after delivery', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  const CEMENT_BAG = 400 * 1.18; // rate + 18% GST

  /** Records the return of some cement bags that came on a challan, as the Return to vendor dialog does. */
  const returnCement = (po: PurchaseOrder, bags: number, challanId?: string) =>
    dbStore.addPurchaseReturn(
      {
        return_number: `RET-TEST-${bags}`,
        po_id: po.id,
        po_number: po.po_number,
        challan_id: challanId,
        vendor_return_challan_number: 'VRC-118',
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_id: po.site_id,
        site_name: po.site_name,
        date: '2026-12-08',
        reason: 'damaged',
        status: 'Raised',
        photos: [],
        debit_note_amount: Math.round(bags * CEMENT_BAG),
        lines: [{ id: 'rl-1', return_id: '', item_name: 'OPC 53 Cement', qty_returned: bags, unit: 'Bags', unit_rate: 400, total_deduction: Math.round(bags * CEMENT_BAG) }],
        created_by_id: 'user-pur-1',
        created_by_name: 'Purchaser',
      },
      'Purchaser',
      'purchaser'
    );
  const outstandingOnPO = (poId: string) =>
    dbStore.getPayments().filter((p) => p.po_id === poId).reduce((sum, p) => sum + (p.balance_outstanding ?? p.amount_to_pay), 0);

  it('shows the PO as ordered, delivered, returned and net, and the bill, stock and 3-way match use the net', () => {
    const po = createTwoLinePO();
    dbStore.getStockLedger().push({
      id: 'stock-test-cement', site_id: po.site_id, site_name: po.site_name, item_category: 'Cement', item_name: 'OPC 53 Cement',
      unit: 'Bags', opening_stock: 0, received_qty: 0, issued_qty: 0, closing_stock: 0, minimum_threshold: 0, updated_at: '',
    });
    const challan = dispatch(po, [{ lineId: 'cement', qty: 1000 }]);
    receiveAll(challan);
    const stockOf = () => dbStore.getStockLedger(po.site_id).find((s) => s.id === 'stock-test-cement')!.closing_stock;
    expect(stockOf()).toBe(1000);

    const ret = returnCement(po, 100, challan.id);
    expect(ret.challan_id).toBe(challan.id);
    expect(ret.vendor_return_challan_number).toBe('VRC-118');

    const net = dbStore.getPONetPosition(po.id)!;
    const cement = net.lines.find((l) => l.lineId === 'cement')!;
    expect(cement).toMatchObject({ ordered: 1000, delivered: 1000, returned: 100, net: 900 });
    expect(net.returnedValue).toBe(47200);
    expect(net.netValue).toBe(472000 - 47200);

    // The bill for the delivery now pays only for the 900 bags kept
    expect(outstandingOnPO(po.id)).toBe(424800);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.debit_note_adjusted).toBe(47200);
    expect(payment.debit_note_numbers).toEqual([ret.debit_note_number]);
    expect(payment.three_way_match.grn_calculated_value).toBe(424800);
    expect(payment.three_way_match.debit_note_amount).toBe(47200);

    expect(stockOf()).toBe(900);
  });

  it('takes credit left over after the bill was paid off the next delivery’s bill, so returned goods are never paid for', () => {
    const po = createTwoLinePO();
    const first = dispatch(po, [{ lineId: 'cement', qty: 500 }]);
    receiveAll(first);
    const firstBill = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(firstBill.id, 'Karan', 'director');
    dbStore.markPaymentPaid(firstBill.id, firstBill.amount_to_pay, 'NEFT/RTGS', 'UTR-1', '', false, 'Purchaser');

    const ret = returnCement(po, 100, first.id);
    expect(ret.credit_unapplied).toBe(47200);
    expect(dbStore.getPONetPosition(po.id)!.creditOwedByVendor).toBe(47200);

    const second = dispatch(po, [{ lineId: 'cement', qty: 500 }]);
    receiveAll(second);
    const secondBill = dbStore.getPayments().find((p) => p.po_id === po.id && p.id !== firstBill.id)!;
    expect(secondBill.amount_to_pay).toBe(236000 - 47200);
    expect(secondBill.debit_note_adjusted).toBe(47200);
    expect(dbStore.getPONetPosition(po.id)!.creditOwedByVendor).toBe(0);
    expect(dbStore.getPONetPosition(po.id)!.lines.find((l) => l.lineId === 'cement')).toMatchObject({ delivered: 1000, returned: 100, net: 900 });
  });

  it('cannot send back goods that are still in transit or were refused at site', async () => {
    const { returnableQty } = await import('@/lib/finance');
    const po = createTwoLinePO();
    dispatch(po, [{ lineId: 'cement', qty: 300 }]);
    const args = { poId: po.id, itemName: 'OPC 53 Cement', grns: dbStore.getGRNs(), challans: dbStore.getChallans(), priorReturns: [] };
    expect(returnableQty(args)).toBe(0);
    expect(dbStore.getPONetPosition(po.id)!.lines.find((l) => l.lineId === 'cement')?.delivered).toBe(0);
  });
});
