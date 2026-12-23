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
import { generatePOPDF } from '@/lib/pdf-generator';
import { invoiceQueueCsv } from '@/lib/invoice-queue-export';
import type { InvoiceQueueRow } from '@/lib/invoice-queue';
import type { PurchaseOrder } from '@/types';
import { createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Sunny, 23 Dec: the company a vendor bills, on the PO, its print and the invoice list. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const A = { id: 'a', name: 'Amar Infrastructure Ltd.' };
const B = { id: 'b', name: ' Second   Company ', address: 'Raipur' };
const again = (po: PurchaseOrder, over: Partial<PurchaseOrder>) => {
  const { id, po_number, created_at, updated_at, ...data } = po;
  void [id, po_number, created_at, updated_at];
  return dbStore.createPO({ ...data, ...over }, 'Karan', 'director');
};

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the billing company', () => {
  it('is the Director’s list, tidied; a name twice or a wrong GSTIN is refused, no GSTIN is fine', () => {
    expect(() => dbStore.setBillingCompanies([A], { name: 'Yogesh', role: 'purchase_head' })).toThrow(/Director/);
    expect(() => dbStore.setBillingCompanies([A, { id: 'c', name: 'amar infrastructure ltd.' }], karan)).toThrow(/already/);
    expect(() => dbStore.setBillingCompanies([{ ...A, gstin: '123' }], karan)).toThrow(/GSTIN/);
    expect(dbStore.setBillingCompanies([A, B], karan).billing_companies).toEqual([A, { id: 'b', name: 'Second Company', address: 'Raipur' }]);
  });

  it('is not asked with one company, and needed on every new PO with two', () => {
    dbStore.setBillingCompanies([A], karan);
    const po = createTwoLinePO();
    expect(po.billing_company_id).toBeUndefined();
    dbStore.setBillingCompanies([A, B], karan);
    expect(() => again(po, {})).toThrow(/company/);
    expect(() => again(po, { billing_company_id: 'gone' })).toThrow(/company/);
    expect(again(po, { billing_company_id: 'b' })).toMatchObject({ billing_company_name: 'Second Company', billing_company_address: 'Raipur' });
  });

  it('prints as Bill to only when chosen, and a revision can set it on an older PO', () => {
    const po = createTwoLinePO();
    expect(generatePOPDF(po).output()).not.toContain('BILL TO');
    dbStore.setBillingCompanies([A, B], karan);
    const revised = dbStore.editPO(po.id, { billing_company_id: 'b' }, 'company', karan.id, karan.name, 'director');
    expect(revised.billing_company_name).toBe('Second Company');
    const pdf = generatePOPDF(revised).output();
    expect(pdf).toContain('BILL TO');
    expect(pdf).toContain('Second Company, Raipur');
    // Renamed later: the PO keeps what it was sent with
    dbStore.setBillingCompanies([A, { ...B, name: 'Renamed' }], karan);
    expect(dbStore.getPOById(po.id)?.billing_company_name).toBe('Second Company');
  });

  it('is a last column of the invoice list export, once used', () => {
    const row = { po: { id: 'p', po_number: 'PO-1', vendor_name: 'V', site_name: 'S' }, material: 'M', balanceToInvoice: 5 } as unknown as InvoiceQueueRow;
    const { headers, rows } = invoiceQueueCsv([row], () => undefined, new Date(), () => 'Second Company');
    expect(headers.at(-1)).toBe('Billed To');
    expect(rows.every((l) => l.length === headers.length)).toBe(true);
    expect(rows[0].at(-1)).toBe('Second Company');
  });
});
