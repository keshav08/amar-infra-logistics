import { describe, it, expect } from 'vitest';
import { compareAZ, sortAZ, sortNamesAZ } from '@/lib/sort-az';
import { canAddParty, creditorOwnerFor, creditorOwners, findSameParty, tidyPartyName } from '@/lib/party-add';

/** Changes.pdf point 6: dropdowns A to Z, and "+ Add" a party that links to its creditor owner. */
describe('A to Z', () => {
  it('ignores case and spaces at the ends', () => {
    expect(sortNamesAZ(['steel', 'Bitumen', ' cement', 'Aggregate'])).toEqual(['Aggregate', 'Bitumen', ' cement', 'steel']);
  });

  it('puts numbers in number order', () => {
    expect(sortNamesAZ(['PO-2026-0010', 'PO-2026-0009', 'PO-2026-0100'])).toEqual(['PO-2026-0009', 'PO-2026-0010', 'PO-2026-0100']);
    expect(compareAZ('Site 2', 'Site 10')).toBeLessThan(0);
  });

  it('sorts a copy by the text shown, and leaves the list passed in as it was', () => {
    const sites = [{ code: 'OD-01', name: 'Narbhangpur' }, { code: 'CG-03', name: 'Hatma' }];
    expect(sortAZ(sites, (s) => `${s.code} - ${s.name}`).map((s) => s.code)).toEqual(['CG-03', 'OD-01']);
    expect(sites[0].code).toBe('OD-01');
  });
});

describe('adding a party', () => {
  it('is for the purchase team and the Director; site engineers add nothing', () => {
    expect(canAddParty({ role: 'director' })).toBe(true);
    expect(canAddParty({ role: 'purchase_head' })).toBe(true);
    expect(canAddParty({ role: 'purchaser' })).toBe(true);
    expect(canAddParty({ role: 'site_engineer' })).toBe(false);
    expect(canAddParty(null)).toBe(false);
  });

  it('finds the same party ignoring case and spaces', () => {
    const vendors = [{ name: 'Bajaj Trading Co.' }, { name: 'Shree Cement' }];
    expect(findSameParty(vendors, '  bajaj   tradingco. ')?.name).toBe('Bajaj Trading Co.');
    expect(findSameParty(vendors, 'Bajaj Traders')).toBeUndefined();
    expect(findSameParty(vendors, '   ')).toBeUndefined();
    expect(tidyPartyName('  Bajaj   Trading ')).toBe('Bajaj Trading');
  });

  it('lists the creditor owners A to Z, each once, without "General"', () => {
    expect(creditorOwners([{ assigned_owner: 'Yogesh' }, { assigned_owner: 'General' }, { assigned_owner: 'anay Sir' }, { assigned_owner: 'Yogesh ' }, {}])).toEqual([
      'anay Sir',
      'Yogesh',
    ]);
  });

  describe('gets its creditor owner', () => {
    const owners = ['Piyush', 'Raghav Sir', 'Vijay Sir', 'Yogesh', 'Hire Of Vehicle & Machine, Yogesh'];
    const users = [
      { id: 'user-yogesh', name: 'Yogesh Sir' },
      { id: 'user-piyush', name: 'Piyush Agrawal' },
    ];

    it('from the Purchase Head adding it, written as the vendor master writes that person', () => {
      expect(creditorOwnerFor({ id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' }, users, owners)).toBe('Yogesh');
      expect(creditorOwnerFor({ id: 'user-piyush', name: 'Piyush Agrawal', role: 'purchase_head' }, users, owners)).toBe('Piyush');
      expect(creditorOwnerFor({ id: 'u-v', name: 'Vijay Sahu Sir', role: 'purchase_head' }, users, owners)).toBe('Vijay Sir');
    });

    it("from an associate's Purchase Head", () => {
      expect(
        creditorOwnerFor({ id: 'u-a', name: 'Alok Khandelwal', role: 'purchaser', reports_to_head_id: 'user-yogesh' }, users, owners)
      ).toBe('Yogesh');
      expect(
        creditorOwnerFor({ id: 'u-a', name: 'Alok Khandelwal', role: 'purchaser', reports_to_head_name: 'Piyush Agrawal' }, users, owners)
      ).toBe('Piyush');
    });

    it('as the person is named, when the vendor master has no such owner yet', () => {
      expect(creditorOwnerFor({ id: 'u-n', name: 'Naveen  Gupta', role: 'purchase_head' }, users, owners)).toBe('Naveen Gupta');
      expect(creditorOwnerFor({ id: 'u-a', name: 'Alok Khandelwal', role: 'purchaser' }, users, owners)).toBe('Alok Khandelwal');
    });

    it('blank for the Director, who picks it', () => {
      expect(creditorOwnerFor({ id: 'user-karan', name: 'Karan', role: 'director' }, users, owners)).toBe('');
    });
  });
});
