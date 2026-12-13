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
