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
import { pendingWork, waitBucket, type PendingPeriod } from '@/lib/pending-work';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

const STEEL_MT = 60000 * 1.18;
const DAY = 86400000;

const work = (period: PendingPeriod, now: Date) =>
  pendingWork(
    { pos: dbStore.getPOs(), grns: dbStore.getGRNs(), invoices: dbStore.getInvoices(), returns: dbStore.getPurchaseReturns(), payments: dbStore.getPayments() },
    period,
    now
  );

function invoice(po: PurchaseOrder, invoiceNumber: string, amount: number) {
  return dbStore.addInvoice(
    { invoice_number: invoiceNumber, po_id: po.id, po_number: po.po_number, site_id: po.site_id, site_name: po.site_name, vendor_id: po.vendor_id, vendor_name: po.vendor_name, date: '2026-12-08', amount, status: 'Payment Ready', files: [], uploaded_by_id: 'user-pur-1', uploaded_by_name: 'Purchaser' },
    'Purchaser',
    'purchaser'
  );
}

/** Only this test's purchases: the seed data has its own. */
const mine = (w: ReturnType<typeof work>, po: PurchaseOrder) => ({
  invoice: w.invoices.rows.find((r) => r.poId === po.id),
  payment: w.payments.rows.find((r) => r.poNumber === po.po_number),
});

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe("the Director's pending-work checklist", () => {
  it('lists a receipt with no invoice, with the days since it arrived', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]));
    const fifteenDaysOn = new Date(Date.now() + 15 * DAY);

    const row = mine(work('all', fifteenDaysOn), po).invoice;
    expect(row).toMatchObject({ poNumber: po.po_number, value: 5 * STEEL_MT, days: 15 });
    expect(waitBucket(row!.days)).toBe('8-15');
    // Received 15 days ago: not in "this week" or "today", still in "this month"
    expect(mine(work('week', fifteenDaysOn), po).invoice).toBeUndefined();
    expect(mine(work('day', fifteenDaysOn), po).invoice).toBeUndefined();
    expect(mine(work('month', fifteenDaysOn), po).invoice).toBeDefined();
    expect(mine(work('day', new Date()), po).invoice).toBeDefined();
  });

  it('once invoiced, the PO leaves the invoices list and its payment is pending until paid', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]));
    invoice(po, 'INV-PW-1', 5 * STEEL_MT);
    const now = new Date();
    expect(mine(work('all', now), po)).toMatchObject({ invoice: undefined, payment: { amount: 5 * STEEL_MT } });

    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 100000, 'NEFT/RTGS', 'UTR-1', '', true, 'Purchaser');
    expect(mine(work('all', now), po).payment?.amount).toBe(5 * STEEL_MT - 100000);
    dbStore.markPaymentPaid(task.id, 5 * STEEL_MT - 100000, 'NEFT/RTGS', 'UTR-2', '', false, 'Purchaser');
    expect(mine(work('all', now), po).payment).toBeUndefined();
  });

  it('counts and ageing buckets add up, and the payments total is what is still to pay', () => {
    const w = work('all', new Date(Date.now() + 40 * DAY));
    const sum = (b: Record<string, number>) => Object.values(b).reduce((a, n) => a + n, 0);
    expect(sum(w.invoices.buckets)).toBe(w.invoices.count);
    expect(sum(w.payments.buckets)).toBe(w.payments.count);
    expect(w.payments.amount).toBe(w.payments.rows.reduce((a, r) => a + r.amount, 0));
    // Longest waiting first
    expect(w.payments.rows.map((r) => r.days)).toEqual([...w.payments.rows.map((r) => r.days)].sort((a, b) => b - a));
  });
});
