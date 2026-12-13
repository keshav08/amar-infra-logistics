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
import { partProofFileName, paymentPartsOf, withPaymentPart } from '@/lib/payment-parts';
import { paymentsLedgerCsv } from '@/lib/payments-ledger-export';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

/** QA 1112, E6: a bill paid in parts keeps each part's UTR and proof, not only the last. */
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

describe('a bill paid in parts (QA 1112, E6)', () => {
  it('keeps every part with its own amount, UTR, proof and payer; the row shows the latest', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/E6', 708000, grns.map((g) => g.id));
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 300000, 'NEFT/RTGS', 'UTR-PART-1', 'data:image/png;base64,AAA', true, 'Alok');
    dbStore.markPaymentPaid(task.id, 408000, 'Cheque', 'UTR-PART-2', 'data:application/pdf;base64,BBB', false, 'Yogesh');

    const row = dbStore.getPayments().find((p) => p.id === task.id)!;
    expect(row).toMatchObject({ status: 'Paid', amount_paid: 708000, utr_number: 'UTR-PART-2', payment_proof_url: 'data:application/pdf;base64,BBB', paid_by: 'Yogesh' });
    expect(paymentPartsOf(row)).toMatchObject([
      { amount: 300000, mode: 'NEFT/RTGS', utr: 'UTR-PART-1', proof_url: 'data:image/png;base64,AAA', paid_by: 'Alok' },
      { amount: 408000, mode: 'Cheque', utr: 'UTR-PART-2', proof_url: 'data:application/pdf;base64,BBB', paid_by: 'Yogesh' },
    ]);
    expect(row.payment_parts!.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? ''))).toBe(true);
    // The CSV's UTR column names both
    const { headers, rows } = paymentsLedgerCsv([{ kind: 'bill', id: row.id, payment: row }], { ownerOf: () => undefined });
    expect(rows[0][headers.indexOf('UTR Reference')]).toBe('UTR-PART-1; UTR-PART-2');
  });

  it('a payment that is deleted takes its parts with it', () => {
    const po = createTwoLinePO();
    const { grns } = receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));
    logInvoice(po, 'JSPL/E6b', 708000, grns.map((g) => g.id));
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 1000, 'UPI', 'UTR-X', '', true, 'Alok');
    dbStore.setAllowDeletingEntries(true, { name: 'Karan', role: 'director' });
    dbStore.deleteEntry('payment', task.id, 'Wrong row', { id: 'user-karan', name: 'Karan', role: 'director' });
    const row = dbStore.getPayments().find((p) => p.id === task.id)!;
    expect(row.payment_parts).toBeUndefined();
    expect(paymentPartsOf(row)).toEqual([]);
  });
});

describe('parts of rows paid before parts were kept', () => {
  const old = {
    amount_paid: 80584.67,
    payment_mode: 'NEFT/RTGS' as const,
    utr_number: 'QA1112UTR001',
    payment_proof_url: 'data:image/jpeg;base64,OLD',
    paid_by: 'Karan',
    payment_date: '2026-12-11',
  };

  it('a row paid once reads as one part from its own fields; an unpaid row has none', () => {
    expect(paymentPartsOf(old)).toEqual([
      { amount: 80584.67, mode: 'NEFT/RTGS', utr: 'QA1112UTR001', proof_url: 'data:image/jpeg;base64,OLD', paid_by: 'Karan', date: '2026-12-11' },
    ]);
    expect(paymentPartsOf({ amount_paid: 0 })).toEqual([]);
  });

  it('its next part keeps the earlier one before the fields are overwritten', () => {
    const parts = withPaymentPart(old, { amount: 100000, utr: 'QA1112UTR002' });
    expect(parts.map((p) => [p.amount, p.utr])).toEqual([
      [80584.67, 'QA1112UTR001'],
      [100000, 'QA1112UTR002'],
    ]);
  });

  it('money paid on an older version between parts shows as a part of its own', () => {
    const row = { ...old, amount_paid: 180584.67, utr_number: 'OLD-APP', payment_parts: [{ amount: 80584.67, utr: 'QA1112UTR001' }] };
    expect(paymentPartsOf(row).map((p) => [p.amount, p.utr])).toEqual([
      [80584.67, 'QA1112UTR001'],
      [100000, 'OLD-APP'],
    ]);
  });

  it('names each proof file for its part', () => {
    expect(partProofFileName('PAY-1', 'data:application/pdf;base64,X', { index: 1, of: 2 })).toBe('payment-proof-PAY-1-part-2.pdf');
    expect(partProofFileName('PAY-1', 'https://x/y.png?z', { index: 0, of: 1 })).toBe('payment-proof-PAY-1.jpg');
  });
});
