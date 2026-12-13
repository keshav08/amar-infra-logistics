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
import type { PurchaseOrder } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/** Steel 10 MT (₹6.8L incl. GST) + cement 1000 bags (₹4.72L incl. GST), with a ₹4L advance. */
function createMultiItemPO(advance: number, vendorIndex = 0): PurchaseOrder {
  const sites = dbStore.getSites();
  const vendors = dbStore.getVendors();
  const vendor = vendors[vendorIndex];
  const req = dbStore.createRequirement({
    site_id: sites[0].id,
    site_name: sites[0].name,
    item_category: 'Steel',
    input_mode: 'typed',
    item_details: { item_name: 'TMT Steel Fe550D', quantity: 10, unit: 'MT' },
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-se-1',
    requested_by_name: 'Raju Goyal',
    requested_by_phone: '7974261631',
    status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });

  return dbStore.createPO({
    requirement_id: req.id,
    site_id: sites[0].id,
    site_name: sites[0].name,
    site_address: sites[0].address,
    site_incharge_name: sites[0].incharge_name,
    site_incharge_mobile: sites[0].incharge_phone,
    vendor_id: vendor.id,
    vendor_name: vendor.name,
    vendor_gstin: vendor.gstin,
    vendor_phone: vendor.phone,
    vendor_address: vendor.address,
    items: [
      {
        id: 'steel',
        item_name: 'TMT Steel Fe550D',
        specifications: '',
        unit: 'MT',
        quantity: 10,
        rate: 60000,
        gst_percent: 18,
        amount: 600000,
        freight_amount: 0,
      },
      {
        id: 'cement',
        item_name: 'OPC 53 Cement',
        specifications: '',
        unit: 'Bags',
        quantity: 1000,
        rate: 400,
        gst_percent: 18,
        amount: 400000,
        freight_amount: 0,
      },
    ],
    total_base_amount: 1000000,
    total_tax_amount: 180000,
    total_freight: 0,
    grand_total: 1180000,
    advance_amount_paid: advance,
    balance_payable: 1180000 - advance,
    delivery_date: dateKeyDaysFromToday(10),
    terms_and_conditions: '30 days net',
    status: 'Issued',
    created_by_id: 'user-pur-1',
    created_by_name: 'Purchaser',
  });
}

function receive(po: PurchaseOrder, itemName: string, unit: string, qty: number, lot: number, ordered: number) {
  return dbStore.createGRN({
    po_id: po.id,
    po_number: po.po_number,
    site_id: po.site_id,
    site_name: po.site_name,
    item_name: itemName,
    unit,
    lot_number: lot,
    qty_ordered: ordered,
    qty_received: qty,
    cumulative_received_so_far: qty,
    balance_remaining: ordered - qty,
    discrepancy_flag: 'exact',
    vehicle_number: `CG-04-AB-${1000 + lot}`,
    received_by_id: 'user-se-1',
    received_by_name: 'Raju Goyal',
    attachments: {},
    attachment_timestamps: {},
  });
}

describe('GRN-driven payment tasks', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('values a GRN against its own PO line, not the first line of the PO', () => {
    const po = createMultiItemPO(0);
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000);

    const [payment] = dbStore.getPayments().filter((p) => p.po_id === po.id);
    // 200 bags * 400 * 1.18
    expect(payment.net_payable).toBe(94400);
    expect(Number.isFinite(payment.net_payable)).toBe(true);
  });

  it('creates a separate payment task for every lot, not only the first GRN', () => {
    const po = createMultiItemPO(0);
    receive(po, 'TMT Steel Fe550D', 'MT', 5, 1, 10);
    receive(po, 'TMT Steel Fe550D', 'MT', 5, 2, 10);

    const payments = dbStore.getPayments().filter((p) => p.po_id === po.id);
    expect(payments).toHaveLength(2);
    expect(payments.reduce((sum, p) => sum + p.net_payable, 0)).toBe(708000);
  });

  it('carries the unused advance forward instead of wiping it on the first lot', () => {
    const po = createMultiItemPO(400000);
    receive(po, 'OPC 53 Cement', 'Bags', 250, 1, 1000); // 250 * 400 * 1.18 = 118,000
    receive(po, 'TMT Steel Fe550D', 'MT', 5, 2, 10); // 354,000

    const payments = dbStore.getPayments().filter((p) => p.po_id === po.id);
    const cement = payments.find((p) => p.grn_quantity_verified === 250)!;
    const steel = payments.find((p) => p.grn_quantity_verified === 5)!;

    expect(cement.advance_adjusted).toBe(118000);
    expect(cement.net_payable).toBe(0);
    // 400,000 advance - 118,000 already used = 282,000 left for the steel lot
    expect(steel.advance_adjusted).toBe(282000);
    expect(steel.net_payable).toBe(72000);
    expect(payments.reduce((sum, p) => sum + p.advance_adjusted, 0)).toBe(400000);
  });

  it('copies the vendor bank details from the vendor master instead of a fixed account', () => {
    const po = createMultiItemPO(0, 1);
    const vendor = dbStore.getVendors().find((v) => v.id === po.vendor_id)!;
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000);

    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.vendor_bank_account).toBe(vendor.account_number);
    expect(payment.vendor_ifsc).toBe(vendor.ifsc);
    expect(payment.vendor_bank_account).not.toBe('50200012345678');
  });

  it('is not auto-matched before a vendor invoice exists', () => {
    const po = createMultiItemPO(0);
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000);

    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.three_way_match.is_matched).toBe(false);
    expect(payment.bill_amount).toBe(0);
  });

  it('re-runs the 3-way match when the vendor invoice is uploaded', () => {
    const po = createMultiItemPO(0);
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000); // delivered value 94,400

    dbStore.addInvoice(
      {
        invoice_number: 'INV-OVERBILL',
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-12-02',
        amount: 141600,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-pur-1',
        uploaded_by_name: 'Purchaser',
      },
      'Purchaser',
      'purchaser'
    );

    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.bill_amount).toBe(141600);
    expect(payment.three_way_match.is_matched).toBe(false);
    expect(payment.three_way_match.variance_percentage).toBe(50);

    // A second invoice must not overwrite the already-billed lot
    expect(payment.bill_number).toBe('INV-OVERBILL');
  });
});

describe('stock ledger stays balanced (Opening + Received - Issued = Closing)', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('raises closing stock when a GRN is recorded', () => {
    const seeded = dbStore.getStockLedger().find((s) => s.item_category === 'Steel')!;
    const closingBefore = seeded.closing_stock;

    dbStore.createGRN({
      po_id: 'PO-UNLINKED',
      po_number: 'PO-UNLINKED',
      site_id: seeded.site_id,
      site_name: seeded.site_name,
      item_name: seeded.item_name,
      unit: seeded.unit,
      lot_number: 1,
      qty_ordered: 10,
      qty_received: 5,
      cumulative_received_so_far: 5,
      balance_remaining: 5,
      discrepancy_flag: 'exact',
      vehicle_number: 'CG-04-AB-1234',
      received_by_id: 'user-se-1',
      received_by_name: 'Raju Goyal',
      attachments: {},
      attachment_timestamps: {},
    });

    const after = dbStore.getStockLedger().find((s) => s.id === seeded.id)!;
    expect(after.closing_stock).toBeCloseTo(closingBefore + 5, 5);
    expect(after.closing_stock).toBeCloseTo(after.opening_stock + after.received_qty - after.issued_qty, 5);
  });

  it('lowers closing stock when diesel is issued to a machine', () => {
    const seeded = dbStore.getStockLedger().find((s) => s.item_category === 'Diesel')!;
    const closingBefore = seeded.closing_stock;

    dbStore.addDieselLog({
      site_id: seeded.site_id,
      site_name: seeded.site_name,
      vehicle_or_machine_id: 'EX-210',
      vehicle_name: 'Volvo Excavator',
      vehicle_type: 'Excavator',
      hours_run_or_km: 8,
      litres_filled: 100,
      date: '2026-12-01',
      driver_operator: 'Operator',
      slip_no: 'SLIP-1',
      kmpl_or_lph: 12.5,
      fuel_type: 'Diesel',
    });

    const after = dbStore.getStockLedger().find((s) => s.id === seeded.id)!;
    expect(after.closing_stock).toBeCloseTo(closingBefore - 100, 5);
    expect(after.closing_stock).toBeCloseTo(after.opening_stock + after.received_qty - after.issued_qty, 5);
  });
});

describe('purchase return credit', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  const raiseReturn = (po: PurchaseOrder, creditAmount: number) =>
    dbStore.addPurchaseReturn(
      {
        return_number: `RET-TEST-${creditAmount}`,
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-12-03',
        reason: 'damaged',
        photos: [],
        lines: [],
        debit_note_amount: creditAmount,
        status: 'Raised',
        created_by_id: 'user-pur-1',
        created_by_name: 'Purchaser',
      },
      'Purchaser',
      'purchaser'
    );

  it('spreads a credit across the open payment tasks of the PO instead of losing the excess', () => {
    const po = createMultiItemPO(0);
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000); // 94,400
    receive(po, 'OPC 53 Cement', 'Bags', 100, 2, 1000); // 47,200

    const ret = raiseReturn(po, 120000);
    const payments = dbStore.getPayments().filter((p) => p.po_id === po.id);
    expect(payments.reduce((sum, p) => sum + p.amount_to_pay, 0)).toBe(94400 + 47200 - 120000);
    expect(ret.credit_applied).toBe(120000);
    expect(ret.credit_unapplied).toBe(0);
  });

  it('records the part of a credit that exceeds everything payable as a vendor receivable', () => {
    const po = createMultiItemPO(0);
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000); // 94,400

    const ret = raiseReturn(po, 150000);
    const [payment] = dbStore.getPayments().filter((p) => p.po_id === po.id);
    expect(payment.amount_to_pay).toBe(0);
    expect(payment.net_payable).toBe(0);
    expect(ret.credit_applied).toBe(94400);
    expect(ret.credit_unapplied).toBe(55600);
  });

  it('leaves already paid payment tasks untouched', () => {
    const po = createMultiItemPO(0);
    receive(po, 'OPC 53 Cement', 'Bags', 200, 1, 1000);
    const [payment] = dbStore.getPayments().filter((p) => p.po_id === po.id);
    payment.status = 'Paid';
    payment.amount_paid = payment.amount_to_pay;

    const ret = raiseReturn(po, 10000);
    expect(payment.amount_to_pay).toBe(94400);
    expect(ret.credit_unapplied).toBe(10000);
  });
});

describe('GRN recorded while offline', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('is stored immediately with its payment task and flagged as pending sync', () => {
    const po = createMultiItemPO(0);
    const grn = dbStore.createGRN({
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      item_name: 'OPC 53 Cement',
      unit: 'Bags',
      lot_number: 1,
      qty_ordered: 1000,
      qty_received: 200,
      cumulative_received_so_far: 200,
      balance_remaining: 800,
      discrepancy_flag: 'short',
      vehicle_number: 'CG-04-AB-1234',
      received_by_id: 'user-se-1',
      received_by_name: 'Raju Goyal',
      attachments: {},
      attachment_timestamps: {},
      is_offline_pending: true,
    });

    expect(dbStore.getGRNs().find((g) => g.id === grn.id)?.is_offline_pending).toBe(true);
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(1);
  });
});
