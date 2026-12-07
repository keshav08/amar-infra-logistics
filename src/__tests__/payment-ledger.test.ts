import { describe, it, expect } from 'vitest';
import { advanceInPaymentsLedger, advanceLedgerDate, advanceShownInPeriod, billInPaymentsLedger, paymentsLedgerRows } from '@/lib/payment-ledger';
import type { AdvancePaymentRecord, PaymentRecord } from '@/types';

const bill = (id: string, bill_amount: number) => ({ id, bill_amount }) as PaymentRecord;
const advance = (id: string, status: AdvancePaymentRecord['status'], dates: Partial<AdvancePaymentRecord> = {}) =>
  ({ id, status, amount: 50000, created_at: '2026-12-01T09:00:00Z', ...dates }) as AdvancePaymentRecord;

describe('what the Payments tab lists', () => {
  it('a receipt only once its invoice is logged', () => {
    expect(billInPaymentsLedger({ bill_amount: 0 })).toBe(false);
    expect(billInPaymentsLedger({})).toBe(false);
    expect(billInPaymentsLedger({ bill_amount: 23600 })).toBe(true);
  });

  it('an advance once the Director approves it, to pay and then paid; never asked-for or rejected ones', () => {
    expect((['Requested', 'Rejected', 'Approved', 'Paid'] as const).map((status) => advanceInPaymentsLedger({ status }))).toEqual([false, false, true, true]);
  });

  it('bills and advances as one list', () => {
    const rows = paymentsLedgerRows(
      [bill('PAY-1', 0), bill('PAY-2', 1000)],
      [advance('ADV-1', 'Requested'), advance('ADV-2', 'Approved'), advance('ADV-3', 'Paid')]
    );
    expect(rows.map((r) => `${r.kind}:${r.id}`)).toEqual(['bill:PAY-2', 'advance:ADV-2', 'advance:ADV-3']);
  });

  it('an advance dates from its payment, else its approval; one still to pay shows whatever the period', () => {
    const approved = advance('ADV-2', 'Approved', { approved_at: '2026-12-02T10:00:00Z' });
    const paid = advance('ADV-3', 'Paid', { approved_at: '2026-12-02T10:00:00Z', paid_at: '2026-12-04T10:00:00Z' });
    expect(advanceLedgerDate(approved)).toBe('2026-12-02T10:00:00Z');
    expect(advanceLedgerDate(paid)).toBe('2026-12-04T10:00:00Z');
    const onlyDec5 = (d: string) => d.startsWith('2026-12-05');
    expect(advanceShownInPeriod(approved, onlyDec5)).toBe(true);
    expect(advanceShownInPeriod(paid, onlyDec5)).toBe(false);
    expect(advanceShownInPeriod(paid, (d) => d.startsWith('2026-12-04'))).toBe(true);
  });
});
