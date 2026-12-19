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
import { bankDetailsProblem, hasBankDetails, maskedAccount, mayEditPartyBank } from '@/lib/party-bank';
import { vendorWrite } from '@/lib/server/access-policy';
import { buildBankBatch } from '@/lib/bank-batch';
import type { PaymentRecord, UserRole } from '@/types';

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const as = (role: UserRole) => ({ id: `user-${role}`, name: role, role });
const good = { bank_name: 'State Bank of India', account_number: '1234 5678 9012', ifsc: 'sbin0001234' };

describe("a party's bank details (QA 1812; Sunny, 19 Dec: Director only)", () => {
  it('checks the account number, the IFSC and the account typed twice; all empty takes them off', () => {
    expect(bankDetailsProblem(good, '123456789012')).toBeNull();
    expect(bankDetailsProblem({ ...good, account_number: 'NA' })).toMatch(/9 to 18 digits/);
    expect(bankDetailsProblem(good, '123456789013')).toMatch(/do not match/);
    expect(bankDetailsProblem({ ...good, ifsc: 'SBIN1001234' })).toMatch(/IFSC/);
    expect(bankDetailsProblem({ bank_name: '', account_number: '', ifsc: '' })).toBeNull();
    expect(maskedAccount('123456789012')).toBe('••••9012');
    expect(hasBankDetails({ account_number: 'NA', ifsc: 'NA' })).toBe(false);
  });

  it('only the Director saves them, tidied', () => {
    expect(mayEditPartyBank(as('director'))).toBe(true);
    const vendor = dbStore.getVendors()[0];
    for (const role of ['purchase_head', 'purchaser', 'site_engineer'] as UserRole[]) {
      expect(() => dbStore.setPartyBankDetails(vendor.id, good, as(role))).toThrow(/Only the Director/);
    }
    const saved = dbStore.setPartyBankDetails(vendor.id, good, as('director'));
    expect(saved).toMatchObject({ bank_name: 'State Bank of India', account_number: '123456789012', ifsc: 'SBIN0001234' });
    expect(dbStore.getVendors().find((v) => v.id === vendor.id)).toMatchObject({ account_number: '123456789012' });
    expect(() => dbStore.setPartyBankDetails(vendor.id, { ...good, ifsc: 'BAD' }, as('director'))).toThrow(/IFSC/);
  });

  it('the server refuses a bank detail change, or a new party with bank details, from anyone but the Director', () => {
    const existing = { id: 'v-1', name: 'Shree Steel', bank_name: '', account_number: '', ifsc: '', credit_days: 30 };
    expect(vendorWrite({ ...existing, credit_days: 45 }, existing).ok).toBe(true);
    expect(vendorWrite({ ...existing, account_number: '123456789012' }, existing).ok).toBe(false);
    expect(vendorWrite({ ...existing, ifsc: 'SBIN0001234' }, existing).ok).toBe(false);
    expect(vendorWrite({ id: 'v-2', name: 'New Co', bank_name: '', account_number: '', ifsc: '' }, undefined).ok).toBe(true);
    expect(vendorWrite({ id: 'v-3', name: 'New Co', account_number: '123456789012', ifsc: 'SBIN0001234' }, undefined).ok).toBe(false);
  });

  it("the bank file uses the party's current details over an old copy on the bill", () => {
    const bill = {
      id: 'P1', po_id: 'PO-1', po_number: 'PO-1', vendor_id: 'v-1', vendor_name: 'Shree Steel', bill_number: 'INV-1', bill_amount: 1000,
      amount_to_pay: 1000, amount_paid: 0, status: 'Approved', vendor_bank_account: '11112222333', vendor_ifsc: 'HDFC0000001',
    } as PaymentRecord;
    const batch = buildBankBatch([bill], [], () => ({ account_number: '123456789012', ifsc: 'SBIN0001234' }));
    expect(batch.lines[0]).toContain('123456789012,SBIN0001234');
  });
});
