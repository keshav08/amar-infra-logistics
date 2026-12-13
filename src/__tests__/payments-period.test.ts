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
import { creditorsForOwner, creditorsVisibleTo } from '@/lib/creditors-view';
import { isPaymentOpen, outstandingAmountOf, paymentAgeDays, paymentShownInPeriod } from '@/lib/finance';
import { todayDateKey } from '@/lib/utils';

/** A period as the period filter checks it: whole days, inclusive. */
const period = (from: string, to: string) => (date: string) => date.slice(0, 10) >= from && date.slice(0, 10) <= to;
const LONG_AGO = period('2020-01-01', '2020-01-31');
const THIS_DAY = period(todayDateKey(), todayDateKey());

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('which payment tasks the Payments list shows for a period', () => {
  const task = { created_at: '2026-10-02T09:00:00.000Z' };

  it('anything still owed shows whatever the period: awaiting the bill, pending, approved or part paid', () => {
    for (const status of ['Not Due', 'Pending', 'Approved', 'Partially Paid'] as const) {
      expect(isPaymentOpen({ status }), status).toBe(true);
      expect(paymentShownInPeriod({ ...task, status }, LONG_AGO), status).toBe(true);
    }
  });

  it('a paid task shows in the period it was paid in, not the one it was raised in', () => {
    const paid = { ...task, status: 'Paid' as const, payment_date: '2026-11-15' };
    expect(paymentShownInPeriod(paid, period('2026-11-01', '2026-11-30'))).toBe(true);
    expect(paymentShownInPeriod(paid, period('2026-10-01', '2026-10-31'))).toBe(false);
    expect(paymentShownInPeriod(paid, LONG_AGO)).toBe(false);
  });

  it('ages a billed task from the bill date, and an unbilled one from the receipt', () => {
    const now = new Date('2026-12-06T10:00:00.000Z');
    expect(paymentAgeDays({ created_at: '2026-11-01T09:00:00.000Z', bill_amount: 1000, bill_date: '2026-11-20' }, now)).toBe(16);
    expect(paymentAgeDays({ created_at: '2026-11-01T09:00:00.000Z' }, now)).toBe(35);
  });
});

describe('the Director sees one figure owed to creditors, whatever the period', () => {
  const figures = () => {
    const data = { pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments('all') };
    const director = dbStore.getUsers().find((u) => u.role === 'director')!;
    return {
      dashboard: creditorsForOwner(data).total,
      payments: creditorsVisibleTo(director, dbStore.getUsers(), data, 'all').total,
      // The balances on the rows the Payments list shows for a period with no activity at all
      rowsLongAgo: data.payments.filter((p) => paymentShownInPeriod(p, LONG_AGO)).reduce((s, p) => s + outstandingAmountOf(p), 0),
    };
  };

  it('the dashboard, the Payments total and the open rows agree, and an old unpaid bill still shows', () => {
    const owed = figures();
    expect(owed.dashboard).toBeGreaterThan(0);
    expect(owed).toEqual({ dashboard: owed.dashboard, payments: owed.dashboard, rowsLongAgo: owed.dashboard });
  });

  it('a part payment keeps the task in every period; paid in full, it moves to the period it was paid in', () => {
    const before = figures().dashboard;
    const task = dbStore.getPayments('all').find((p) => isPaymentOpen(p) && outstandingAmountOf(p) > 100000)!;

    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 100000, 'NEFT/RTGS', 'UTR-PART', '', true, 'Purchaser');
    const part = dbStore.getPayments('all').find((p) => p.id === task.id)!;
    expect(part.status).toBe('Partially Paid');
    expect(paymentShownInPeriod(part, LONG_AGO)).toBe(true);
    expect(figures()).toEqual({ dashboard: before - 100000, payments: before - 100000, rowsLongAgo: before - 100000 });

    dbStore.markPaymentPaid(task.id, outstandingAmountOf(part), 'NEFT/RTGS', 'UTR-REST', '', false, 'Purchaser');
    const paid = dbStore.getPayments('all').find((p) => p.id === task.id)!;
    expect(paid.status).toBe('Paid');
    expect(paymentShownInPeriod(paid, LONG_AGO)).toBe(false);
    expect(paymentShownInPeriod(paid, THIS_DAY)).toBe(true);
    expect(figures()).toEqual({ dashboard: before - task.amount_to_pay, payments: before - task.amount_to_pay, rowsLongAgo: before - task.amount_to_pay });
  });
});

describe("the client's LDO purchase (7 Dec): 1,000 litres for ₹86,700, no challan", () => {
  it('owes nothing at the receipt, then the dashboard and Payments both rise by the invoice, and the row is listed', () => {
    const director = dbStore.getUsers().find((u) => u.role === 'director')!;
    const site = dbStore.getSites()[0];
    const vendor = dbStore.getVendors()[0];
    const owed = () => {
      const data = { pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments('all') };
      return { dashboard: creditorsForOwner(data).total, payments: creditorsVisibleTo(director, dbStore.getUsers(), data, 'all').total };
    };
    const start = owed();
    const req = dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: 'LDO',
      input_mode: 'typed',
      item_details: { item_name: 'LDO Material', quantity: 1000, unit: 'Litres' },
      priority: 'urgent',
      required_by_date: todayDateKey(),
      requested_by_id: 'user-karan',
      requested_by_name: 'Karan',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director');
    // As on the client's PO: 1,000 L at ₹65 + 18% GST, with ₹10,000 freight
    const po = dbStore.createPO({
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
      items: [{ id: 'ldo', item_name: 'LDO Material', category: 'LDO', specifications: '', unit: 'Litres', quantity: 1000, rate: 65, gst_percent: 18, amount: 65000, freight_amount: 10000 }],
      total_base_amount: 65000,
      total_tax_amount: 11700,
      total_freight: 10000,
      grand_total: 86700,
      advance_amount_paid: 0,
      balance_payable: 86700,
      delivery_date: todayDateKey(),
      terms_and_conditions: '',
      status: 'Issued',
      challan_required: false,
      created_by_id: 'user-karan',
      created_by_name: 'Karan',
    });

    dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'ldo', qty_received: 1000 }],
      attachments: { site_slip: 'x', bill: 'x', vehicle_photo_front: 'x' },
      receivedById: 'user-karan',
      receivedByName: 'Karan',
      actorRole: 'director',
    });
    expect(owed()).toEqual(start);

    dbStore.addInvoice(
      {
        invoice_number: '6516165',
        po_id: po.id,
        po_number: po.po_number,
        site_id: site.id,
        site_name: site.name,
        vendor_id: vendor.id,
        vendor_name: vendor.name,
        date: todayDateKey(),
        amount: 86700,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-yogesh',
        uploaded_by_name: 'Yogesh Sir',
      },
      'Yogesh Sir',
      'purchase_head'
    );
    expect(owed()).toEqual({ dashboard: start.dashboard + 86700, payments: start.payments + 86700 });
    const row = dbStore.getPayments('all').find((p) => p.po_id === po.id)!;
    expect(row).toMatchObject({ bill_number: '6516165', bill_amount: 86700 });
    expect(outstandingAmountOf(row)).toBe(86700);
    expect(paymentShownInPeriod(row, THIS_DAY) && paymentShownInPeriod(row, LONG_AGO)).toBe(true);
  });
});
