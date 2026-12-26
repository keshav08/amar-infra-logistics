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
import { cleanDirectorNames, defaultDirectorKey, directorChoices } from '@/lib/directors';
import { generatePOPDF } from '@/lib/pdf-generator';
import type { SiteRequirement } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';
import { DIRECTOR } from './helpers/lifecycle-fixtures';

/** Changes.pdf 2.0: Approve asks, with a dropdown, which Director approved; from the Director login too. */
const KARAN = { name: 'Karan', role: 'director' as const };

function submitted(): SiteRequirement {
  const site = dbStore.getSites()[0];
  return dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: 'Steel',
    input_mode: 'photo',
    item_details: { item_name: 'TMT Steel', quantity: 10, unit: 'MT' },
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-se-1',
    requested_by_name: 'Raju Goyal',
    requested_by_phone: '7974261631',
    status: 'Submitted',
  });
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the Directors to pick from', () => {
  const users = [
    { id: 'u-k', name: 'Karan', role: 'director' as const, account_status: 'Approved' as const },
    { id: 'u-a', name: 'Authoriser', role: 'director' as const },
    { id: 'u-p', name: 'Pending Person', role: 'director' as const, account_status: 'Pending' as const },
    { id: 'u-h', name: 'Piyush', role: 'purchase_head' as const },
  ];

  it('are the approved Director accounts and the Settings list, A to Z, each once', () => {
    const choices = directorChoices(users, { director_names: ['Sushil B.', ' karan ', 'Amar  Singh', ''] });
    expect(choices.map((d) => d.name)).toEqual(['Amar Singh', 'Authoriser', 'Karan', 'Sushil B.']);
    expect(choices.find((d) => d.name === 'Karan')?.userId).toBe('u-k');
    expect(choices.find((d) => d.name === 'Sushil B.')).toEqual({ key: 'name:Sushil B.', name: 'Sushil B.' });
  });

  it("are Karan's nine names until a Director saves the list, which then stands (24 and 26 Dec)", () => {
    const names = ['Aditya Sir', 'C.B Sir', 'Deven Sir', 'Mondal Sir', 'Narendra Sir', 'Raghav Sir', 'Surendra Sir', 'Sushil Sir', 'Yash Sir'];
    const listed = () => dbStore.getDirectorChoices().filter((d) => !d.userId).map((d) => d.name);
    expect(listed()).toEqual(names);
    const req = submitted();
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { name: 'Surendra Sir' });
    expect(dbStore.getRequirementById(req.id)?.confirmed_with_director_name).toBe('Surendra Sir');
    dbStore.setDirectorNames(names.filter((n) => n !== 'Mondal Sir'), KARAN);
    expect(listed()).not.toContain('Mondal Sir');
    dbStore.setDirectorNames([], KARAN);
    expect(listed()).toEqual([]);
  });

  it('open on the Director signed in, and on nobody for anyone else', () => {
    const choices = directorChoices(users, {});
    expect(defaultDirectorKey(choices, { id: 'u-k', role: 'director' })).toBe('u-k');
    expect(defaultDirectorKey(choices, { id: 'u-h', role: 'purchase_head' })).toBe('');
  });

  it('are kept tidy: no blanks, no repeats', () => {
    expect(cleanDirectorNames([' Sushil  B. ', 'sushil b.', '', 'Raghav B.'])).toEqual(['Sushil B.', 'Raghav B.']);
  });

  it('only the Director changes the list', () => {
    expect(() => dbStore.setDirectorNames(['Sushil B.'], { name: 'Piyush', role: 'purchase_head' })).toThrow(/Only the Director/);
    dbStore.setDirectorNames(['Sushil B.'], KARAN);
    expect(dbStore.getDirectorChoices().some((d) => d.name === 'Sushil B.' && !d.userId)).toBe(true);
  });
});

describe('approving a requirement', () => {
  it('records the Director a Purchase Head picks, and needs one', () => {
    const req = submitted();
    expect(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head')).toThrow(/Select the director/);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
    expect(dbStore.getRequirementById(req.id)).toMatchObject({ confirmed_with_director_id: 'user-karan', confirmed_with_director_name: 'Karan' });
  });

  it('from the Director login records the Director picked, who may be another one on the list', () => {
    dbStore.setDirectorNames(['Sushil B.'], KARAN);
    const req = submitted();
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved by Director Sushil B., recorded by Karan', 'Karan', 'director', { name: 'Sushil B.' });
    const saved = dbStore.getRequirementById(req.id)!;
    expect(saved.confirmed_with_director_name).toBe('Sushil B.');
    expect(saved.confirmed_with_director_id).toBeUndefined();
    // A name that is not on the list is refused
    const other = submitted();
    expect(() => dbStore.updateRequirementStatus(other.id, 'Approved', 'OK', 'Karan', 'director', { name: 'Somebody Else' })).toThrow(/Select the director/);
  });

  it('from the Director login with nobody picked is the Director signed in', () => {
    const req = submitted();
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director');
    expect(dbStore.getRequirementById(req.id)).toMatchObject({ confirmed_with_director_id: 'user-karan', confirmed_with_director_name: 'Karan' });
  });

  it('names the Director in the audit log, whatever the note says', () => {
    const req = submitted();
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Sanctioned for site budget', 'Yogesh Sir', 'purchase_head', DIRECTOR);
    const entry = dbStore.getAuditLogs().find((a) => a.entity_id === req.id && a.to_status === 'Approved');
    expect(entry?.comment).toBe('Sanctioned for site budget (Director: Karan)');
  });
});

describe('the PO', () => {
  it('carries the Director who approved its requirement, and prints the name on its PDF', () => {
    const req = submitted();
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
    const site = dbStore.getSites()[0];
    const vendor = dbStore.getVendors()[0];
    const po = dbStore.createPO({
      requirement_id: req.id,
      site_id: site.id,
      site_name: site.name,
      site_address: '',
      site_incharge_name: 'Raju',
      site_incharge_mobile: '7974261631',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: [{ id: 'l1', item_name: 'TMT Steel', specifications: '', unit: 'MT', quantity: 10, rate: 60000, gst_percent: 18, amount: 600000, freight_amount: 0 }],
      total_base_amount: 600000,
      total_tax_amount: 108000,
      total_freight: 0,
      grand_total: 708000,
      advance_amount_paid: 0,
      balance_payable: 708000,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: '',
      status: 'Issued',
      created_by_id: 'user-pur-1',
      created_by_name: 'Purchaser',
    });
    expect(po.approving_director_name).toBe('Karan');
    expect(generatePOPDF(po).output()).toContain('Approved by Karan');
    // A PO from before POs kept it prints the name its requirement holds
    expect(generatePOPDF({ ...po, approving_director_name: undefined }, { directorName: 'Karan' }).output()).toContain('Approved by Karan');
  });
});
