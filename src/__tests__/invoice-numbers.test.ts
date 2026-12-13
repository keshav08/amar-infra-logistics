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
import { financialYearOf, findDuplicateInvoice, invoiceNumberKey, loggedBills } from '@/lib/invoice-numbers';
import type { PurchaseOrder } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/** Client item 58 (Changes.pdf 5.1): the same invoice number from the same party was accepted on another PO. */
function logInvoice(po: PurchaseOrder, invoiceNumber: string, date = '2026-11-23') {
  return dbStore.addInvoice(
    {
      invoice_number: invoiceNumber,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date,
      amount: 1000,
      status: 'Payment Ready',
      files: [],
      uploaded_by_id: 'user-purchaser',
      uploaded_by_name: 'Alok Khandelwal',
    },
    'Alok Khandelwal',
    'purchaser'
  );
}
const deliveredPO = () => {
  const po = raisePOWith([line('c', 'Cement OPC 53', 'Bags', 10, 100, 0)]);
  receiveLines(dispatchLines(po, [{ lineId: 'c', qty: 10 }]));
  return po;
};

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('an invoice number', () => {
  it('is compared without spaces or case', () => {
    expect(invoiceNumberKey(' INV / 12 ')).toBe(invoiceNumberKey('inv/12'));
    expect(invoiceNumberKey('8920452009')).not.toBe(invoiceNumberKey('8920452008'));
  });

  it('belongs to the financial year of its date, April to March', () => {
    expect(financialYearOf('2026-04-01')).toBe(2026);
    expect(financialYearOf('2027-03-31')).toBe(2026);
    expect(financialYearOf('2026-03-31')).toBe(2025);
  });

  it('matches an earlier bill of the same vendor on any PO, in the same year only', () => {
    const logged = loggedBills([
      { po_id: 'po-66', po_number: 'PO-2026-0066-9F', vendor_id: 'v-ultratech', vendor_name: 'ULTRATECH CEMENT LIMITED', invoice_number: '8920452009', date: '2026-11-23' },
    ]);
    const again = { vendor_id: 'v-ultratech', vendor_name: 'ULTRATECH CEMENT LIMITED', invoice_number: ' 8920452009', date: '2026-11-23' };
    expect(findDuplicateInvoice(again, logged)?.po_number).toBe('PO-2026-0066-9F');
    expect(findDuplicateInvoice({ ...again, vendor_id: 'v-acc', vendor_name: 'ACC LIMITED' }, logged)).toBeUndefined();
    expect(findDuplicateInvoice({ ...again, date: '2027-04-02' }, logged)).toBeUndefined();
  });

  it('counts a bill kept only on a payment row, from before invoices were recorded', () => {
    const logged = loggedBills([], [
      { po_id: 'po-1', po_number: 'PO-1', vendor_id: 'v-1', vendor_name: 'A', bill_amount: 500, bill_number: 'B/7', created_at: '2026-10-01T10:00:00Z' },
    ]);
    expect(findDuplicateInvoice({ vendor_id: 'v-1', invoice_number: 'b/7', date: '2026-12-01' }, logged)?.po_number).toBe('PO-1');
  });
});

describe('logging an invoice', () => {
  it('refuses the same number from the same vendor on another PO, naming the earlier PO and date', () => {
    const first = deliveredPO();
    const second = deliveredPO();
    expect(second.vendor_id).toBe(first.vendor_id);
    logInvoice(first, '8920452009');

    expect(() => logInvoice(second, '8920 452009')).toThrow(new RegExp(`already logged on ${first.po_number}, dated 23 Nov 2026`));
    expect(dbStore.getInvoices().filter((inv) => inv.invoice_number.replace(/\s/g, '') === '8920452009')).toHaveLength(1);
  });

  it('takes the number again in the next financial year', () => {
    const first = deliveredPO();
    const second = deliveredPO();
    logInvoice(first, '001', '2026-11-23');
    expect(() => logInvoice(second, '001', '2027-04-05')).not.toThrow();
  });
});
