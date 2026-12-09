import { describe, it, expect } from 'vitest';
import { creditorBillStatus, creditorTotals, creditorsCsv, creditorsPdf, type CreditorListRow } from '@/lib/creditors-list';

/** Changes.pdf 7.2: the Creditors tab filters, totals and exports as the Payments list does. */
describe('the status of a creditor\'s bill', () => {
  const task = (status: string, invoice: string) => ({ po_id: 'po-56', status, bill_number: invoice, bill_amount: 177600 }) as never;

  it('is Paid once nothing is left on it', () => {
    expect(creditorBillStatus({ poId: 'po-56', invoiceNumber: '1274', balance: 0 }, [task('Pending', '1274')])).toBe('Paid');
  });

  it('follows the approval on its payment task, matched by invoice number on the same PO', () => {
    const bill = { poId: 'po-56', invoiceNumber: '1274', balance: 177600 };
    expect(creditorBillStatus(bill, [task('Pending', '1274')])).toBe('Pending');
    expect(creditorBillStatus(bill, [task('Approved', ' 1274')])).toBe('Approved');
    expect(creditorBillStatus(bill, [task('Partially Paid', '1274')])).toBe('Approved');
    // Another invoice's approval on the same PO does not count for this one
    expect(creditorBillStatus(bill, [task('Approved', '1281')])).toBe('Pending');
  });
});

const row = (partyName: string, owner: string | undefined, billed: number, paid: number, credit = 0): CreditorListRow => ({
  partyName,
  gstin: '',
  owner,
  material: 'Steel',
  destinationSites: ['Rajnandgaon'],
  billedAmount: billed,
  paidAmount: paid,
  balanceOS: billed - paid,
  credit,
  ageingCategory: '0-30',
});
const rows = [row('BAJAJ TRADING', 'Yogesh', 342608, 0), row('SSTL', 'Piyush', 1575300.5, 1250800.25, 4000)];

describe('the Creditors Total row and exports', () => {
  it('adds the rows shown, to the paisa', () => {
    expect(creditorTotals(rows)).toEqual({ rows: 2, billed: 1917908.5, paid: 1250800.25, balance: 667108.25, credit: 4000 });
  });

  it('ends the CSV with the same Total row', () => {
    const { headers, rows: lines } = creditorsCsv(rows);
    const total = lines[lines.length - 1];
    expect(total[0]).toBe('Total');
    expect([total[headers.indexOf('Billed')], total[headers.indexOf('Paid')], total[headers.indexOf('Balance O/S')]]).toEqual([1917908.5, 1250800.25, 667108.25]);
    expect(lines[1][headers.indexOf('Creditor Owner')]).toBe('Piyush');
  });

  it('prints the filters, the rows and the totals', () => {
    const pdf = creditorsPdf(rows, { filters: ['Creditor owner: Piyush'] }).output();
    expect(pdf).toContain('CREDITORS');
    expect(pdf).toContain('Filters: Creditor owner: Piyush');
    for (const figure of ['3,42,608.00', '19,17,908.50', '6,67,108.25', 'Rs. 4,000.00']) expect(pdf).toContain(figure);
    expect(pdf).not.toContain('undefined');
  });

  it('says when no filter is set', () => {
    expect(creditorsPdf(rows, { filters: [] }).output()).toContain('Filters: none, the whole list');
  });
});
