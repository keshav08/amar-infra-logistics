import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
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
import { deliveryDateProblem } from '@/lib/step-dates';
import { draftProblem, newDraft } from '@/lib/po-drafts';
import { emptyPOLine } from '@/lib/po-lines';
import { dateKeyDaysFromToday, formatDate, todayDateKey } from '@/lib/utils';
import { DIRECTOR } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 9 (the rest of it is held): the expected delivery date cannot be before the PO's date, on a new
 * PO, on each PO of a set, and when Edit PO changes it. An older PO whose saved date is earlier still opens and edits.
 */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const today = todayDateKey();
const refusal = (poDate: string) => `Pick an expected delivery date on or after the PO date (${formatDate(poDate)}).`;

function poData(deliveryDate: string) {
  const site = dbStore.getSites()[0];
  const vendor = dbStore.getVendors()[0];
  const req = dbStore.createRequirement({
    site_id: site.id, site_name: site.name, item_category: 'Cement', input_mode: 'photo',
    item_details: { item_name: 'OPC 53 Cement', quantity: 10, unit: 'Bags' }, priority: 'normal', required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-se-1', requested_by_name: 'Raju Goyal', requested_by_phone: '7974261631', status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director', DIRECTOR);
  return {
    requirement_id: req.id, site_id: site.id, site_name: site.name, site_address: site.address,
    site_incharge_name: site.incharge_name, site_incharge_mobile: site.incharge_phone,
    vendor_id: vendor.id, vendor_name: vendor.name, vendor_gstin: vendor.gstin, vendor_phone: vendor.phone, vendor_address: vendor.address,
    items: [{ id: 'cem', item_name: 'OPC 53 Cement', specifications: '', unit: 'Bags', quantity: 10, rate: 400, gst_percent: 18, amount: 4000, freight_amount: 0 }],
    total_base_amount: 4000, total_tax_amount: 720, total_freight: 0, grand_total: 4720, advance_amount_paid: 0, balance_payable: 4720,
    delivery_date: deliveryDate, terms_and_conditions: '', status: 'Issued' as const, created_by_id: 'user-pur-1', created_by_name: 'Purchaser',
  };
}

describe('the rule', () => {
  it('refuses a day before the PO date, naming it; the same day or later, or no date yet, passes', () => {
    expect(deliveryDateProblem('2026-12-10', '2026-12-11')).toBe(refusal('2026-12-11'));
    expect(deliveryDateProblem('2026-12-11', '2026-12-11')).toBeNull();
    expect(deliveryDateProblem('2026-12-20', '2026-12-11')).toBeNull();
    expect(deliveryDateProblem('', '2026-12-11')).toBeNull();
    // A back-dated PO (the Director entering an old purchase) takes a delivery date after its own date
    expect(deliveryDateProblem('2026-11-25', '2026-11-20')).toBeNull();
  });

  it('stops a draft on the PO form, against the date the PO is issued on', () => {
    const draft = newDraft('po-1', {
      vendorId: 'v1', deliveryDate: '2026-11-19', lineItems: [{ ...emptyPOLine('l1'), item_name: 'Cement', unit: 'Bags', quantity: 1, rate: 10, gst_percent: 18 }], gstPicked: ['l1'],
    });
    const opts = { vendorExists: () => true, needsMaterial: false };
    expect(draftProblem(draft, { ...opts, poDate: '2026-11-20' })).toBe('pick an expected delivery date on or after the PO date (20 Nov 2026).');
    expect(draftProblem({ ...draft, deliveryDate: '2026-11-20' }, { ...opts, poDate: '2026-11-20' })).toBeNull();
  });
});

describe('the store', () => {
  it('refuses a new PO due before today, and takes one due today', () => {
    expect(() => dbStore.createPO(poData(dateKeyDaysFromToday(-1)), 'Purchaser', 'purchaser')).toThrow(refusal(today));
    expect(dbStore.createPO(poData(today), 'Purchaser', 'purchaser').delivery_date).toBe(today);
  });

  it('refuses a set when any PO is due before its date, naming the PO, and issues none', () => {
    const before = dbStore.getPOs().length;
    expect(() => dbStore.createPOSet([poData(dateKeyDaysFromToday(3)), poData(dateKeyDaysFromToday(-2))], 'Purchaser', 'purchaser')).toThrow(
      `PO 2: ${refusal(today)}`
    );
    expect(dbStore.getPOs()).toHaveLength(before);
  });

  it('refuses Edit PO moving the date before the PO date, and leaves an older earlier date alone when it is not changed', () => {
    const po = dbStore.createPO(poData(dateKeyDaysFromToday(5)), 'Purchaser', 'purchaser');
    const edit = (patch: { delivery_date?: string; remarks?: string }) =>
      dbStore.editPO(po.id, patch, 'Vendor asked', 'user-karan', 'Karan', 'director');
    expect(() => edit({ delivery_date: dateKeyDaysFromToday(-1) })).toThrow(refusal(today));
    expect(edit({ delivery_date: dateKeyDaysFromToday(2) }).delivery_date).toBe(dateKeyDaysFromToday(2));

    // An older PO saved with a delivery date before its own date
    const saved = dbStore.getPOs().find((p) => p.id === po.id)!;
    saved.delivery_date = dateKeyDaysFromToday(-4);
    expect(edit({ delivery_date: saved.delivery_date, remarks: 'Unload at gate 2' }).remarks).toBe('Unload at gate 2');
  });
});

describe('the date boxes', () => {
  it('do not offer a day before the PO date', () => {
    expect(readFileSync('src/components/po/POPartyTerms.tsx', 'utf8')).toContain('min={poDate}');
    expect(readFileSync('src/components/po/POCreateForm.tsx', 'utf8')).toMatch(/poDate=\{issueDate\}/);
    expect(readFileSync('src/components/po/POEditModal.tsx', 'utf8')).toContain('min={poDateOf(po)}');
  });
});
