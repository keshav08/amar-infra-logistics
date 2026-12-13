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
import { headsToSave, isPartyOf, itemHeadsOf, materialChoicesFor, miscellaneousOf, partiesOf } from '@/lib/item-heads';

/** Changes.pdf point 7 and 2.3: each person's item heads and Miscellaneous, and their own parties. */
describe("a purchase person's item heads", () => {
  it("are the client's sheet until the Director sets them, A to Z", () => {
    expect(itemHeadsOf({ name: 'Yogesh Sir' })).toEqual(['Cement', 'Concrete', 'Gitti', 'Hume Pipe', 'Murum', 'Rental Vehicle', 'Sand', 'Steel']);
    expect(itemHeadsOf({ name: 'Piyush Sir' })).toEqual(['Site Maintenance Items']);
    expect(itemHeadsOf({ name: 'Raghav Sir' })).toEqual([]);
  });

  it("are the Director's list once set", () => {
    expect(itemHeadsOf({ name: 'Yogesh Sir', assigned_materials: ['Steel', 'Sand', 'Gitti', 'Cement'] })).toEqual(['Cement', 'Gitti', 'Sand', 'Steel']);
  });

  it('end with the person\'s own Miscellaneous on the PO form', () => {
    const choices = materialChoicesFor({ name: 'Piyush Sir' });
    expect(choices.map((c) => c.value)).toEqual(['Site Maintenance Items', 'Miscellaneous (Piyush Sir)']);
    expect(choices[0].label).toBe('Site Maintenance Items + Shuttering Plates');
    expect(materialChoicesFor({ name: 'Raghav Sir' }).map((c) => c.value)).toEqual([miscellaneousOf('Raghav Sir')]);
  });

  it('are saved without repeats, spelling variants or Miscellaneous', () => {
    expect(headsToSave(['Steel', ' steel ', 'Bitumin', 'Bitumen', 'Miscellaneous (Yogesh Sir)', '  Electrical   items ', ''])).toEqual(['Steel', 'Bitumen', 'Electrical items']);
  });
});

describe("a purchase person's parties", () => {
  const vendors = [
    { name: 'BAJAJ TRADING', assigned_owner: 'YOGESH SIR' },
    { name: 'Ambuja Cements', assigned_owner: 'Yogesh' },
    { name: 'Raghav Steel', assigned_owner: 'Raghav Sir' },
    { name: 'Diesel Depot', assigned_owner: 'Diesel And Petrol' },
    { name: 'General Store', assigned_owner: 'General' },
    { name: 'No Owner', assigned_owner: undefined },
  ];

  it('are the parties whose creditor owner is that person, however the register writes them', () => {
    expect(partiesOf(vendors, 'Yogesh Sir').map((v) => v.name)).toEqual(['Ambuja Cements', 'BAJAJ TRADING']);
    expect(isPartyOf({ assigned_owner: 'Yogesh Kumar' }, 'Yogesh Sir')).toBe(false);
    expect(partiesOf(vendors, 'Piyush Sir')).toEqual([]);
  });
});

describe('the Director sets the item heads', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('saves them on the account, with an audit entry, and only the Director may', () => {
    const director = dbStore.getUsers().find((u) => u.id === 'user-karan')!;
    const yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
    expect(() => dbStore.setItemHeads(yogesh.id, ['Steel'], yogesh)).toThrow('Only the Director');
    dbStore.setItemHeads(yogesh.id, ['Steel', 'Sand', 'Gitti', 'Cement'], director);
    const saved = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
    expect(itemHeadsOf(saved)).toEqual(['Cement', 'Gitti', 'Sand', 'Steel']);
    expect(dbStore.getAuditLogs('user', yogesh.id)[0]?.comment).toContain('Item heads of Yogesh Sir: Cement, Gitti, Sand, Steel');
  });

  it('finds the person a requirement without one is for, from its material', () => {
    const req = { item_category: 'Steel' };
    expect(dbStore.getPurchasePersonForRequirement(req)?.id).toBe('user-yogesh');
    expect(dbStore.getPurchasePersonForRequirement({ item_category: 'Diesel' })).toBeUndefined();
  });
});
