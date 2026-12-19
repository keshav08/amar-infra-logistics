import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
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
import { buildBankBatch } from '@/lib/bank-batch';
import type { AdvancePaymentRecord, PaymentRecord, PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

const logInvoice = (po: PurchaseOrder, number: string, amount: number, grnIds: string[]) =>
  dbStore.addInvoice(
    {
      invoice_number: number,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: '2026-12-06',
      amount,
      status: 'Payment Ready',
      grn_ids: grnIds,
      uploaded_by_id: 'user-pur-1',
      uploaded_by_name: 'Purchaser',
    } as never,
    'Purchaser',
    'purchaser'
  );

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const approvedBill = () => {
  const po = createTwoLinePO();
  const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
  logInvoice(po, 'JSPL/1812', 708000, grns.map((g) => g.id));
  const task = dbStore.getPayments().find((p) => p.po_id === po.id && p.bill_number === 'JSPL/1812')!;
  dbStore.approvePayment(task.id, 'Karan', 'director');
  return task.id;
};

describe('Release Pay never pays more than the bill owes (QA 1812, fault 1)', () => {
  it('refuses a payment above what is owed and records nothing', () => {
    const id = approvedBill();
    expect(() => dbStore.markPaymentPaid(id, 800000, 'NEFT/RTGS', 'UTR-OVER', '', false, 'Alok')).toThrow(/owes ₹7,08,000/);
    const row = dbStore.getPayments().find((p) => p.id === id)!;
    expect(row).toMatchObject({ status: 'Approved', amount_paid: 0 });
    expect(row.payment_parts ?? []).toHaveLength(0);
  });

  it('counts TDS and retention towards the bill, and refuses a second part above the balance', () => {
    const id = approvedBill();
    // 7,00,000 paid with 2% TDS settles 7,14,000: more than the bill
    expect(() => dbStore.markPaymentPaid(id, 700000, 'NEFT/RTGS', 'UTR-TDS', '', false, 'Alok', undefined, { tdsRate: 2 })).toThrow(/TDS and retention/);
    dbStore.markPaymentPaid(id, 500000, 'NEFT/RTGS', 'UTR-1', '', true, 'Alok');
    expect(() => dbStore.markPaymentPaid(id, 208001.5, 'NEFT/RTGS', 'UTR-2', '', false, 'Alok')).toThrow(/owes ₹2,08,000/);
    // The exact balance, and a rupee's rounding over it, still go through
    const row = dbStore.markPaymentPaid(id, 208000.5, 'NEFT/RTGS', 'UTR-2', '', false, 'Alok')!;
    expect(row.status).toBe('Paid');
  });
});

const bill = (over: Partial<PaymentRecord>): PaymentRecord =>
  ({
    id: 'PAY-X',
    po_id: 'PO-X',
    po_number: 'PO-X',
    vendor_id: 'v-1',
    vendor_name: 'Shree Steel',
    bill_number: 'INV-1',
    bill_amount: 100000,
    amount_to_pay: 100000,
    amount_paid: 0,
    status: 'Approved',
    ...over,
  }) as PaymentRecord;

const advance = (over: Partial<AdvancePaymentRecord>): AdvancePaymentRecord =>
  ({ id: 'ADV-X', po_number: 'PO-A', vendor_id: 'v-1', vendor_name: 'Shree Steel', amount: 50000, status: 'Approved', ...over }) as AdvancePaymentRecord;

const vendors = {
  'v-1': { account_number: '123456789012', ifsc: 'sbin0001234' },
  'v-2': { account_number: 'NA', ifsc: 'NA' },
} as Record<string, { account_number: string; ifsc: string }>;
const vendorOf = (r: { vendor_id?: string }) => (r.vendor_id ? vendors[r.vendor_id] : undefined);

describe('the bank NEFT file holds only what the bank may pay (QA 1812, fault 2)', () => {
  it('leaves out bills and advances the Director has not approved, and bills with no invoice', () => {
    const batch = buildBankBatch(
      [
        bill({ id: 'P1', po_number: 'PO-OK' }),
        bill({ id: 'P2', po_number: 'PO-2026-0117-BW', status: 'Pending', amount_to_pay: 1980000, bill_amount: 1980000 }),
        bill({ id: 'P3', po_number: 'PO-NOBILL', bill_amount: 0, bill_number: '' }),
        bill({ id: 'P4', po_number: 'PO-PAID', status: 'Paid', amount_paid: 100000 }),
      ],
      [advance({ id: 'A1' }), advance({ id: 'A2', po_number: 'PO-REQ', status: 'Requested' }), advance({ id: 'A3', status: 'Paid' })],
      vendorOf
    );
    expect(batch.lines).toEqual([
      'NEFT,123456789012,SBIN0001234,"Shree Steel",100000.00,INR,"PO-OK INV-1"',
      'NEFT,123456789012,SBIN0001234,"Shree Steel",50000.00,INR,"PO-A Advance"',
    ]);
    expect(batch.total).toBe(150000);
    expect(batch.notApproved.map((e) => e.reference)).toEqual(['PO-2026-0117-BW INV-1', 'PO-NOBILL', 'PO-REQ Advance']);
  });

  it('pays what is still owed on a part-paid bill, and leaves out a party with no account or IFSC', () => {
    const batch = buildBankBatch(
      [
        bill({ id: 'P1', status: 'Partially Paid', amount_paid: 40000, balance_outstanding: 60000 }),
        bill({ id: 'P2', vendor_id: 'v-2', vendor_name: 'No Bank Co', po_number: 'PO-NB' }),
        bill({ id: 'P3', vendor_id: 'v-9', vendor_name: 'Own Row Bank', po_number: 'PO-ROW', vendor_bank_account: '99887766', vendor_ifsc: 'HDFC0000001', amount_to_pay: 250000 }),
      ],
      [],
      vendorOf
    );
    expect(batch.lines).toEqual([
      'NEFT,123456789012,SBIN0001234,"Shree Steel",60000.00,INR,"PO-X INV-1"',
      'RTGS,99887766,HDFC0000001,"Own Row Bank",250000.00,INR,"PO-ROW INV-1"',
    ]);
    expect(batch.noBankDetails).toEqual([{ vendor: 'No Bank Co', reference: 'PO-NB INV-1', amount: 100000 }]);
  });
});
