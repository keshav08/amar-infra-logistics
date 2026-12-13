import { describe, expect, it } from 'vitest';
import { isPaymentVisibleToUser, isPOVisibleToUser } from '@/lib/access-scope';
import { creditorsVisibleTo } from '@/lib/creditors-view';
import { ledgerTotals, paymentsLedgerRows } from '@/lib/payment-ledger';
import { TD_PERSON_ID } from '@/lib/transport-dept';
import type { Invoice, PaymentRecord, PurchaseOrder, UserProfile } from '@/types';

/* QA 1313: the Purchase Head's "Owed to creditors" tile left out T.D's diesel bills while the rows and Total kept them. */
const yogesh = { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head', phone: '1', account_status: 'Approved' } as UserProfile;
const users = [yogesh];
const po = (id: string, person?: string) =>
  ({ id, po_number: id, site_id: 'site-odi', status: 'Received', grand_total: 1000, items: [{ category: 'Diesel' }], ...(person ? { purchase_person_id: person } : {}) }) as unknown as PurchaseOrder;
const bill = (id: string, poId: string, amount: number) =>
  ({ id, po_id: poId, po_number: poId, site_id: 'site-odi', vendor_name: 'Fuel Co', bill_amount: amount, net_payable: amount, amount_to_pay: amount, amount_paid: 0, balance_outstanding: amount, status: 'Pending', created_at: '2026-12-10T00:00:00Z', bill_date: '2026-12-10' }) as unknown as PaymentRecord;
const invoice = (poId: string, amount: number) =>
  ({ id: `INV-${poId}`, po_id: poId, invoice_amount: amount, total_amount: amount, grand_total: amount, created_at: '2026-12-10T00:00:00Z', invoice_date: '2026-12-10' }) as unknown as Invoice;

describe('a bill goes with its PO', () => {
  const pos = [po('PO-OWN'), po('PO-TD', TD_PERSON_ID)];
  const payments = [bill('PAY-1', 'PO-OWN', 400), bill('PAY-2', 'PO-TD', 600)];

  it("a Purchase Head with no material limit does not see the bills of a PO sent to T.D", () => {
    expect(isPOVisibleToUser(pos[1], yogesh, users)).toBe(false);
    expect(isPaymentVisibleToUser(payments[1], yogesh, users, pos)).toBe(false);
    expect(isPaymentVisibleToUser(payments[0], yogesh, users, pos)).toBe(true);
  });

  it('the tile and the Total row agree', () => {
    const rows = paymentsLedgerRows(payments.filter((p) => isPaymentVisibleToUser(p, yogesh, users, pos)), []);
    const tile = creditorsVisibleTo(yogesh, users, { pos, invoices: [invoice('PO-OWN', 400), invoice('PO-TD', 600)], payments });
    expect(ledgerTotals(rows).balance).toBe(400);
    expect(tile.total).toBe(ledgerTotals(rows).balance);
  });
});

describe('goods returned after payment count in what the vendor owes back (QA 1313)', () => {
  const paid = (id: string, created: string) =>
    ({ ...bill(id, 'PO-OWN', 1000), amount_paid: 1000, balance_outstanding: 0, status: 'Paid', created_at: created }) as unknown as PaymentRecord;
  const payments = [paid('PAY-OLD', '2026-12-09T00:00:00Z'), paid('PAY-NEW', '2026-12-10T00:00:00Z')];
  const returns = [{ id: 'RET-1', po_id: 'PO-OWN', debit_note_amount: 708, debit_note_number: 'DN-2026-0004', credit_unapplied: 708 }] as never[];

  it('on the PO\'s newest bill only, and in the party row and Total', async () => {
    const { withReturnsOwedBack, partyLedgers } = await import('@/lib/payment-ledger');
    const rows = withReturnsOwedBack(paymentsLedgerRows(payments, []), returns, payments);
    const owed = rows.map((r) => (r.kind === 'bill' ? r.returnOwedBack ?? 0 : 0));
    expect(owed.sort()).toEqual([0, 708]);
    expect(ledgerTotals(rows).owesBack).toBe(708);
    expect(partyLedgers(rows)[0].totals.owesBack).toBe(708);
    expect(ledgerTotals(rows).balance).toBe(0);
  });
});
