import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { bankDetailsProblem, hasBankDetails, maskAccount, tidyBankDetails } from '@/lib/party-bank';
import { authorizeWrite } from '@/lib/server/access-policy';
import { buildBankBatch } from '@/lib/bank-batch';
import { INITIAL_VENDORS } from '@/lib/seed-data';
import type { PublicUser } from '@/lib/server/login';
import type { PaymentRecord } from '@/types';

const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const yogesh = { id: 'user-yogesh', name: 'Yogesh', role: 'purchase_head' as const };
const asha = { id: 'user-asha', name: 'Asha', role: 'purchaser' as const };

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('checking what the Director types', () => {
  it('needs digits for the account, the same account twice, and an 11-character IFSC', () => {
    const d = (account_number: string, ifsc: string) => ({ bank_name: '', account_number, ifsc });
    expect(bankDetailsProblem(d('', ''))).toBeNull();
    expect(bankDetailsProblem(d('', 'SBIN0001234'))).toMatch(/account number/);
    expect(bankDetailsProblem(d('12AB5678', 'SBIN0001234'))).toMatch(/digits only/);
    expect(bankDetailsProblem(d('12345678901', 'SBIN0001234'), '12345678900')).toMatch(/do not match/);
    expect(bankDetailsProblem(d('1234 5678 901', 'sbin0001234'), '12345678901')).toBeNull();
    expect(bankDetailsProblem(d('12345678901', 'SBIN1001234'))).toMatch(/IFSC/);
    expect(bankDetailsProblem(d('12345678901', ''))).toMatch(/Type the IFSC/);
    expect(tidyBankDetails({ bank_name: ' SBI  Raipur ', account_number: '1234 5678-901', ifsc: ' sbin0001234' })).toEqual({
      bank_name: 'SBI Raipur',
      account_number: '12345678901',
      ifsc: 'SBIN0001234',
    });
    expect(maskAccount('50100099887766')).toBe('•••• 7766');
    expect(hasBankDetails({ account_number: 'NA', ifsc: 'NA' })).toBe(false);
  });
});

describe('saving a party’s bank details', () => {
  it('only the Director saves them, and each change is in the history with the last 4 digits only', () => {
    const v = dbStore.getVendors().find((x) => !hasBankDetails(x))!;
    expect(() => dbStore.setPartyBankDetails(v.id, { bank_name: '', account_number: '12345678901', ifsc: 'SBIN0001234' }, yogesh)).toThrow(/Only the Director/);
    expect(() => dbStore.setPartyBankDetails(v.id, { bank_name: '', account_number: '12345678901', ifsc: 'SBIN0001234' }, asha)).toThrow(/Only the Director/);
    expect(() => dbStore.setPartyBankDetails(v.id, { bank_name: '', account_number: '1234', ifsc: 'SBIN0001234' }, karan)).toThrow(/digits only/);

    const saved = dbStore.setPartyBankDetails(v.id, { bank_name: 'SBI Raipur', account_number: '1234 5678 901', ifsc: 'sbin0001234' }, karan);
    expect(saved).toMatchObject({ account_number: '12345678901', ifsc: 'SBIN0001234', bank_name: 'SBI Raipur' });
    expect(dbStore.getVendors().find((x) => x.id === v.id)).toMatchObject({ account_number: '12345678901' });
    const [log] = dbStore.getAuditLogs('vendor', v.id);
    expect(log).toMatchObject({ action: 'Bank details added', actor_name: 'Karan' });
    expect(log.comment).toContain('•••• 8901');
    expect(log.comment).not.toContain('12345678901');

    dbStore.setPartyBankDetails(v.id, { bank_name: '', account_number: '', ifsc: '' }, karan);
    expect(hasBankDetails(dbStore.getVendors().find((x) => x.id === v.id))).toBe(false);
    expect(dbStore.getAuditLogs('vendor', v.id)[0].action).toBe('Bank details removed');
  });
});

describe('the server keeps bank details the Director’s', () => {
  const head = { id: 'u-head', name: 'Yogesh', phone: '9000000001', role: 'purchase_head' } as PublicUser;
  const director = { id: 'u-dir', name: 'Karan', phone: '9000000004', role: 'director' } as PublicUser;
  const stored = { id: 'vendor-x', name: 'X Traders', bank_name: '', account_number: '', ifsc: '', credit_days: 30 };
  const write = (user: PublicUser, record: Record<string, unknown>, existing?: Record<string, unknown>) =>
    authorizeWrite(user, { collection: 'siteprocure_vendors', record }, existing);

  it('refuses a bank change from the purchase team, and lets their other changes through', () => {
    expect(write(head, { ...stored, account_number: '99999999999', ifsc: 'HDFC0000001' }, stored)).toMatchObject({ ok: false });
    expect(write(head, { ...stored, credit_days: 45 }, stored).ok).toBe(true);
    expect(write(head, { ...stored, account_number: 'NA' }, stored).ok).toBe(true);
    expect(write(director, { ...stored, account_number: '99999999999', ifsc: 'HDFC0000001' }, stored).ok).toBe(true);
  });

  it('a new party from the purchase team comes with no bank details, unless it is a starting party as shipped', () => {
    expect(write(head, { ...stored, id: 'vendor-new' }).ok).toBe(true);
    expect(write(head, { ...stored, id: 'vendor-new', account_number: '99999999999', ifsc: 'HDFC0000001' }).ok).toBe(false);
    const seed = INITIAL_VENDORS.find((v) => hasBankDetails(v))!;
    expect(write(head, { ...seed }).ok).toBe(true);
    expect(write(head, { ...seed, account_number: '99999999999' }).ok).toBe(false);
  });
});

describe('the bank file pays into the Director’s saved account', () => {
  it('uses the party master over the copy on an older payment row', () => {
    const row = {
      id: 'P1', po_id: 'PO-1', po_number: 'PO-1', vendor_id: 'v-1', vendor_name: 'Shree Steel', status: 'Approved',
      bill_amount: 1000, amount_to_pay: 1000, amount_paid: 0, bill_number: 'INV-1', invoice_number: 'INV-1',
      vendor_bank_account: '11111111111', vendor_ifsc: 'SBIN0000001',
    } as unknown as PaymentRecord;
    const corrected = buildBankBatch([row], [], () => ({ account_number: '22222222222', ifsc: 'HDFC0000002' }));
    const none = buildBankBatch([row], [], () => ({ account_number: '', ifsc: '' }));
    expect(corrected.lines[0]).toContain('22222222222,HDFC0000002');
    expect(none.lines[0]).toContain('11111111111,SBIN0000001');
  });
});
