import { describe, it, expect } from 'vitest';
import type { AdvancePaymentRecord, PaymentRecord } from '@/types';
import { ledgerTotals, type LedgerRow } from '@/lib/payment-ledger';
import { paymentsLedgerCsv, paymentsLedgerPdf } from '@/lib/payments-ledger-export';

/** Changes.pdf 6.2 and 6.3: the Payments list's Total row, and the CSV and PDF that carry it. */
const bill = (id: string, vendor: string, amount: number, paid = 0, extra: Partial<PaymentRecord> = {}): LedgerRow => ({
  kind: 'bill',
  id,
  payment: {
    id,
    po_id: `po-${id}`,
    po_number: `PO-${id}`,
    vendor_id: `v-${vendor}`,
    vendor_name: vendor,
    site_id: 'site-rjn',
    site_name: 'Rajnandgaon',
    bill_amount: amount,
    bill_number: `INV-${id}`,
    amount_to_pay: amount,
    amount_paid: paid,
    status: paid >= amount ? 'Paid' : 'Approved',
    created_at: '2026-12-01T06:00:00Z',
    ...extra,
  } as PaymentRecord,
});
const advance = (id: string, amount: number, paid: boolean): LedgerRow => ({
  kind: 'advance',
  id,
  // Client 11 Dec, item 1: one to pay is owed; a paid one shows only while no bill has taken it
  stage: paid ? 'unbilled' : 'to_pay',
  amount,
  advance: {
    id,
    po_id: `po-${id}`,
    po_number: `PO-${id}`,
    vendor_name: 'SSTL',
    site_id: 'site-rjn',
    site_name: 'Rajnandgaon',
    amount,
    status: paid ? 'Paid' : 'Approved',
    created_at: '2026-12-02T06:00:00Z',
  } as AdvancePaymentRecord,
});

// BAJAJ TRADING's two bills as live shows them, a paid bill, and an advance to pay and one paid
const rows: LedgerRow[] = [
  bill('56', 'BAJAJ TRADING', 177600),
  bill('57', 'BAJAJ TRADING', 165008),
  bill('60', 'SHRI MARUTI NANDAN', 50000, 50000),
  advance('71', 25000, false),
  advance('72', 10000, true),
];
const owners: Record<string, string> = { 'BAJAJ TRADING': 'Yogesh', 'SHRI MARUTI NANDAN': 'Piyush', SSTL: 'Piyush' };
const ownerOf = (row: LedgerRow) => owners[(row.kind === 'bill' ? row.payment : row.advance).vendor_name ?? ''];

describe('the Total row of the Payments list', () => {
  it('adds the bill, advance, credit note, paid and balance columns of the rows, advances included', () => {
    expect(ledgerTotals(rows)).toEqual({
      rows: 5, bills: 3, bill: 392608, advance: 35000, creditNote: 0, paid: 50000, balance: 367608, owesBack: 0, advancesToPay: 25000, advancesUnbilled: 10000,
    });
  });

  it('adds to the paisa', () => {
    expect(ledgerTotals([bill('a', 'X', 100.1), bill('b', 'X', 200.2)]).bill).toBe(300.3);
  });

  it('owes nothing on an empty list', () => {
    expect(ledgerTotals([])).toEqual({ rows: 0, bills: 0, bill: 0, advance: 0, creditNote: 0, paid: 0, balance: 0, owesBack: 0, advancesToPay: 0, advancesUnbilled: 0 });
  });
});

describe('the Payments CSV', () => {
  it('lists the rows in the order shown and ends with the same Total row', () => {
    const { headers, rows: lines } = paymentsLedgerCsv(rows, { ownerOf });
    const col = (name: string) => headers.indexOf(name);
    expect(lines.slice(0, -1).map((line) => line[col('Payment ID')])).toEqual(['56', '57', '60', '71', '72']);
    expect(lines[0][col('Bill Amount')]).toBe(177600);
    expect(lines[0][col('Creditor Owner')]).toBe('Yogesh');
    expect(lines[3][col('Bill Amount')]).toBe('');
    const total = lines[lines.length - 1];
    expect(total[0]).toBe('Total');
    expect([total[col('Bill Amount')], total[col('Advance Adjusted')], total[col('Credit Note')], total[col('Paid (incl. TDS, retention)')], total[col('Balance O/S')]]).toEqual([
      392608, 35000, 0, 50000, 367608,
    ]);
    expect(lines[3][col('Bill Number')]).toBe('Advance to pay (71)');
    expect(lines[4][col('Bill Number')]).toBe('Advance, not yet billed (72)');
  });
});

describe('the Payments PDF', () => {
  it('prints the letterhead, the filters, the rows and the Total row', () => {
    const pdf = paymentsLedgerPdf(rows, { ownerOf, filters: ['Period: All Time', 'Creditor owner: Piyush'] }).output();
    expect(pdf).toContain('/Subtype /Image');
    expect(pdf).toContain('PAYMENTS LEDGER');
    expect(pdf).toContain('Filters: Period: All Time; Creditor owner: Piyush');
    for (const figure of ['1,77,600.00', '3,92,608.00', '35,000.00', '50,000.00', '3,67,608.00', 'Rs. 25,000.00 of approved advances', 'Rs. 10,000.00 of advances paid is not yet billed']) {
      expect(pdf).toContain(figure);
    }
    expect(pdf).not.toContain('undefined');
    expect(pdf).not.toContain('NaN');
  });

  it('repeats the filters and the column headings on every page', () => {
    const many = Array.from({ length: 60 }, (_, i) => bill(String(100 + i), `VENDOR ${i}`, 1000));
    const doc = paymentsLedgerPdf(many, { ownerOf: () => undefined, filters: ['Period: All Time'] });
    const pages = doc.getNumberOfPages();
    expect(pages).toBeGreaterThan(1);
    const pdf = doc.output();
    expect(pdf.split('Balance O/S \\(Rs.\\)').length - 1).toBe(pages);
    expect(pdf.split('Filters: Period: All Time').length - 1).toBe(pages);
    expect(pdf).toContain(`Page ${pages} of ${pages}`);
    expect(pdf).toContain('60,000.00');
  });
});
