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
import type { VendorMaster } from '@/types';

/** Changes.pdf point 6 and 2.3: a party added from "+ Add" keeps only what was typed and links to its creditor owner. */
const YOGESH = { role: 'purchase_head' as const };

const typed = (name: string, owner = 'Yogesh'): Omit<VendorMaster, 'id' | 'last_rates'> => ({
  name,
  gstin: '22AAAAA0000A1Z5',
  contact_person: '',
  phone: '',
  email: '',
  address: '',
  bank_name: '',
  account_number: '',
  ifsc: '',
  assigned_owner: owner,
});

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('adding a party', () => {
  it('saves what was typed, with its creditor owner, and nothing made up', () => {
    const vendor = dbStore.addVendor(typed('  New   Party Traders '), YOGESH);
    const saved = dbStore.getVendors().find((v) => v.id === vendor.id)!;
    expect(saved).toMatchObject({ name: 'New Party Traders', assigned_owner: 'Yogesh', phone: '', email: '', address: '', bank_name: '', ifsc: '' });
    expect(saved.account_number).toBe('');
  });

  it('refuses a name already on the list, ignoring case and spaces', () => {
    const existing = dbStore.getVendors()[0];
    const respelled = existing.name.toUpperCase().replace(/\s+/g, '  ');
    expect(() => dbStore.addVendor(typed(respelled), YOGESH)).toThrow(/already in the party list/);
  });

  it('needs a name and a creditor owner', () => {
    expect(() => dbStore.addVendor(typed('   '), YOGESH)).toThrow(/party name/);
    expect(() => dbStore.addVendor(typed('Owner Less Co', ' '), YOGESH)).toThrow(/creditor owner/);
  });

  it('is for the purchase team and the Director, not site engineers', () => {
    expect(() => dbStore.addVendor(typed('Site Shop'), { role: 'site_engineer' })).toThrow(/Only the purchase team and the Director/);
    expect(dbStore.addVendor(typed('Associate Shop'), { role: 'purchaser' }).assigned_owner).toBe('Yogesh');
    expect(dbStore.addVendor(typed('Director Shop', 'Piyush'), { role: 'director' }).assigned_owner).toBe('Piyush');
  });
});
