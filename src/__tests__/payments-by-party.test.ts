import { describe, it, expect } from 'vitest';
import type { AdvancePaymentRecord, PaymentRecord } from '@/types';
import { ledgerTotals, partyKeyOf, partyLedgers, sortPartyLedgers, type LedgerRow } from '@/lib/payment-ledger';
import { partyGrandTotals, paymentsPartyCsv, paymentsPartyPdf } from '@/lib/payments-ledger-export';

/** Client 11 Dec, item 3: the Party Wise Ledger is one row per party; a tap opens its bills. */
const bill = (id: string, vendor: string, amount: number, extra: Partial<PaymentRecord> = {}): LedgerRow => ({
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
    amount_paid: 0,
    status: 'Approved',
    created_at: '2026-12-01T06:00:00Z',
    ...extra,
  } as PaymentRecord,
});
const advance = (id: string, vendor: string, amount: number, paid: boolean): LedgerRow => ({
  kind: 'advance',
  id,
  stage: paid ? 'unbilled' : 'to_pay',
  amount,
  advance: {
    id,
    po_id: `po-${id}`,
    po_number: `PO-${id}`,
    vendor_id: `v-${vendor}`,
    vendor_name: vendor,
    site_id: 'site-rjn',
    site_name: 'Rajnandgaon',
    amount,
    status: paid ? 'Paid' : 'Approved',
    created_at: '2026-12-02T06:00:00Z',
  } as AdvancePaymentRecord,
});

// BAJAJ TRADING with two bills, one of them part paid with TDS held; SSTL with a bill carrying its advance, and an
// advance to pay; MARUTI paid in full
const rows: LedgerRow[] = [
  bill('56', 'BAJAJ TRADING', 177600, { amount_paid: 50000, tds_amount: 1000, balance_outstanding: 126600, status: 'Partially Paid' }),
  bill('70', 'SSTL', 100000, { advance_adjusted: 20000, amount_to_pay: 80000 }),
  bill('57', 'BAJAJ TRADING', 165008),
  bill('60', 'SHRI MARUTI NANDAN', 50000, { amount_paid: 50000, status: 'Paid' }),
  advance('71', 'SSTL', 25000, false),
];
const owners: Record<string, string> = { 'BAJAJ TRADING': 'Yogesh', 'SHRI MARUTI NANDAN': 'Piyush', SSTL: 'Piyush' };
const ownerOfParty = (party: { name: string }) => owners[party.name];

describe('the party-wise ledger', () => {
  it('has one entry per party, A to Z, each with its own rows in the list order', () => {
    const parties = partyLedgers(rows);
    expect(parties.map((p) => p.name)).toEqual(['BAJAJ TRADING', 'SHRI MARUTI NANDAN', 'SSTL']);
    expect(parties[0].rows.map((r) => r.id)).toEqual(['56', '57']);
    expect(parties[2].rows.map((r) => r.id)).toEqual(['70', '71']);
  });

  it("adds a party's purchase, advance, credit note, paid and balance from its bills", () => {
    const [bajaj, maruti, sstl] = partyLedgers(rows);
    expect(bajaj.totals).toMatchObject({ bills: 2, bill: 342608, advance: 0, paid: 51000, balance: 291608 });
    expect(maruti.totals).toMatchObject({ bills: 1, bill: 50000, paid: 50000, balance: 0 });
    // SSTL's bill is owed less its advance; the advance still to pay is owed too
    expect(sstl.totals).toMatchObject({ rows: 2, bills: 1, bill: 100000, advance: 45000, balance: 105000, advancesToPay: 25000 });
  });

  it('makes each party the sum of its bills, and the grand total the Total row of the list (and the tile)', () => {
    const parties = partyLedgers(rows);
    for (const party of parties) expect(party.totals).toEqual(ledgerTotals(party.rows));
    expect(partyGrandTotals(parties)).toEqual(ledgerTotals(rows));
    const sum = (field: 'bill' | 'advance' | 'creditNote' | 'paid' | 'balance') =>
      Math.round(parties.reduce((acc, p) => acc + p.totals[field], 0) * 100) / 100;
    expect([sum('bill'), sum('advance'), sum('creditNote'), sum('paid'), sum('balance')]).toEqual([
      ledgerTotals(rows).bill,
      ledgerTotals(rows).advance,
      ledgerTotals(rows).creditNote,
      ledgerTotals(rows).paid,
      ledgerTotals(rows).balance,
    ]);
  });

  it('adds to the paisa', () => {
    const [party] = partyLedgers([bill('a', 'X', 100.1), bill('b', 'X', 200.2)]);
    expect(party.totals.bill).toBe(300.3);
  });

  it('keeps one party for a vendor however its name is typed, and names a bill with no vendor', () => {
    const noId = (id: string, name: string) => bill(id, name, 10, { vendor_id: undefined });
    const parties = partyLedgers([noId('a', 'Om Traders'), noId('b', ' om traders '), bill('c', '', 5, { vendor_id: undefined, vendor_name: undefined })]);
    expect(parties.map((p) => [p.name, p.rows.length])).toEqual([
      ['Om Traders', 2],
      ['Vendor not named', 1],
    ]);
    expect(partyKeyOf({ vendor_name: ' Om Traders ' })).toBe('om traders');
    expect(partyKeyOf({ vendor_id: 'v-1', vendor_name: 'X' })).toBe('v-1');
  });

  it('sorts the parties by the total of the column the list is sorted by, else A to Z', () => {
    const parties = partyLedgers(rows);
    expect(sortPartyLedgers(parties, 'balance', 'desc').map((p) => p.name)).toEqual(['BAJAJ TRADING', 'SSTL', 'SHRI MARUTI NANDAN']);
    expect(sortPartyLedgers(parties, 'bill', 'asc').map((p) => p.name)).toEqual(['SHRI MARUTI NANDAN', 'SSTL', 'BAJAJ TRADING']);
    expect(sortPartyLedgers(parties, 'party', 'desc').map((p) => p.name)).toEqual(['SSTL', 'SHRI MARUTI NANDAN', 'BAJAJ TRADING']);
    expect(sortPartyLedgers(parties, 'date', 'desc').map((p) => p.name)).toEqual(['BAJAJ TRADING', 'SHRI MARUTI NANDAN', 'SSTL']);
  });
});

describe('the party-wise CSV', () => {
  it('has one row per party with its totals, then the Total row of the screen', () => {
    const parties = partyLedgers(rows);
    const { headers, rows: lines } = paymentsPartyCsv(parties, { ownerOfParty });
    const col = (name: string) => headers.indexOf(name);
    expect(lines.map((l) => l[col('Party')])).toEqual(['BAJAJ TRADING', 'SHRI MARUTI NANDAN', 'SSTL', 'Total']);
    expect(lines[0][col('Creditor Owner')]).toBe('Yogesh');
    expect(lines[0][col('Bills')]).toBe(2);
    expect(lines[2][col('Balance O/S')]).toBe(105000);
    const total = lines[lines.length - 1];
    const t = ledgerTotals(rows);
    expect([total[col('Purchase')], total[col('Advance')], total[col('Credit Note')], total[col('Paid (incl. TDS, retention)')], total[col('Balance O/S')]]).toEqual([
      t.bill, t.advance, t.creditNote, t.paid, t.balance,
    ]);
    expect(total[col('Creditor Owner')]).toBe('3 parties');
  });
});

describe('the party-wise PDF', () => {
  it('prints one row per party with the filters and the Total row', () => {
    const pdf = paymentsPartyPdf(partyLedgers(rows), { ownerOfParty, withBills: false, filters: ['Period: All Time', 'Site: Rajnandgaon'] }).output();
    expect(pdf).toContain('PAYMENTS LEDGER BY PARTY');
    expect(pdf).not.toContain('WITH BILLS');
    expect(pdf).toContain('Filters: Period: All Time; Site: Rajnandgaon');
    // BAJAJ's purchase, SSTL's balance, and the grand totals
    for (const figure of ['3,42,608.00', '1,05,000.00', '4,92,608.00', '3,96,608.00', 'Total, 3 parties']) expect(pdf).toContain(figure);
    expect(pdf).not.toContain('INV-56');
    expect(pdf).not.toContain('undefined');
    expect(pdf).not.toContain('NaN');
  });

  it('"with bills" puts each party\'s bills under it, with the party as a subtotal', () => {
    const pdf = paymentsPartyPdf(partyLedgers(rows), { ownerOfParty, withBills: true, filters: ['Period: All Time'] }).output();
    expect(pdf).toContain('PAYMENTS LEDGER BY PARTY, WITH BILLS');
    expect(pdf).toContain('INV-56');
    expect(pdf).toContain('INV-57');
    expect(pdf).toContain('BAJAJ TRADING: 2 bills');
    expect(pdf).toContain('1,77,600.00');
    expect(pdf).not.toContain('undefined');
  });
});
