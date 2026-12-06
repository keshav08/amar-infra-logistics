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
