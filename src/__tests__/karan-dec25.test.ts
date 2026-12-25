import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { tabsForAccount } from '@/components/layout/BottomNav';
import { posTakingAdvance, searchPOs } from '@/components/payment/RecordAdvanceModal';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { dbStore } from '@/lib/db-store';
import { DEFAULT_TERMS, DIESEL_TERMS, draftTerms, newDraft } from '@/lib/po-drafts';
import { poTakesAdvance } from '@/lib/finance';
import { resolveTabForRole } from '@/lib/tab-navigation';
import type { PurchaseOrder, UserProfile } from '@/types';
import { createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Karan's recordings of 25 Dec: the diesel person's screens, and advances recorded on a PO from Payments. */

const arvind = { id: 'a', name: 'Arvind Sir', role: 'purchase_head' as const };
const yogesh = { id: 'y', name: 'Yogesh Sir', role: 'purchase_head' as const };
const FOUR = ['requirements', 'pos', 'invoice', 'payments'];

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the person who buys only diesel', () => {
  it('is known by the materials on the account, else by the sheet', () => {
    expect(buysOnlyDiesel(arvind)).toBe(true);
    expect(buysOnlyDiesel({ ...arvind, name: 'Someone', assigned_materials: ['Diesel & Petrol', 'Biodiesel'] })).toBe(true);
    expect(buysOnlyDiesel({ ...arvind, assigned_materials: ['Diesel', 'Steel'] })).toBe(false);
    expect(buysOnlyDiesel(yogesh)).toBe(false);
    expect(buysOnlyDiesel({ id: 'p', role: 'purchaser', assigned_materials: ['Diesel'] })).toBe(true);
    expect(buysOnlyDiesel({ id: 'p', role: 'purchaser' })).toBe(false);
    expect(buysOnlyDiesel({ id: 'd', role: 'director', name: 'Arvind Sir' })).toBe(false);
    // A store keeper still needs Challan, GRN and Stock
    expect(buysOnlyDiesel({ ...arvind, may_issue_from_stock: true })).toBe(false);
    expect(buysOnlyDiesel({ ...arvind, transport_department: true })).toBe(false);
  });

  it('has only Requirement, PO, Invoice and Payment, by button or by link', () => {
    expect(tabsForAccount('purchase_head', arvind)).toEqual(FOUR);
    expect(tabsForAccount('purchase_head', yogesh)).toContain('challan');
    expect(resolveTabForRole('challan', 'purchase_head', arvind)).toBe('pos');
    expect(resolveTabForRole('grn', 'purchase_head', arvind)).toBe('pos');
    expect(resolveTabForRole('payments', 'purchase_head', arvind)).toBe('payments');
    expect(resolveTabForRole('challan', 'purchase_head', yogesh)).toBe('challan');
  });
});

describe('the standard terms', () => {
  const line = (category: string) => ({ ...newDraft('d', { material: category }).lineItems[0], item_name: category });
  it('ask for no challan or GRN on a diesel PO, and keep typed terms', () => {
    expect(draftTerms({ terms: DEFAULT_TERMS, lineItems: [line('Diesel')] })).toBe(DIESEL_TERMS);
    expect(DIESEL_TERMS).not.toMatch(/challan|GRN|weighbridge/i);
    expect(draftTerms({ terms: DEFAULT_TERMS, lineItems: [line('Steel')] })).toBe(DEFAULT_TERMS);
    expect(draftTerms({ terms: DEFAULT_TERMS, lineItems: [line('Diesel'), line('Steel')] })).toBe(DEFAULT_TERMS);
    expect(draftTerms({ terms: 'Pay in 7 days', lineItems: [line('Diesel')] })).toBe('Pay in 7 days');
  });
});

describe('an advance on an existing PO, from Payments', () => {
  const director = () => dbStore.getUsers().find((u) => u.role === 'director') as UserProfile;
  const actor = () => ({ id: director().id, name: director().name, role: 'director' as const });
  const key = () => dbStore.getDirectorChoices()[0].key;
  const now = (po: PurchaseOrder) => dbStore.getPOs().find((p) => p.id === po.id)!;
  const listed = (po: PurchaseOrder, site?: string) => posTakingAdvance(dbStore.getPOs(), director(), dbStore.getUsers(), site).some((p) => p.id === po.id);
  const raise = (over: Partial<PurchaseOrder> = {}) => dbStore.createPO({ ...createTwoLinePO({ category: 'Steel' }), ...over }, 'Purchase Head', 'director');
  const paid = (utr: string, datePaid = '2026-12-01') => ({ directorKey: key(), paid: true, mode: 'NEFT/RTGS' as const, utr, datePaid });

  it('lists the POs with every site chosen, and only its own site otherwise', () => {
    const po = raise();
    expect(listed(po, 'all')).toBe(true);
    expect(listed(po)).toBe(true);
    expect(listed(po, po.site_id)).toBe(true);
    expect(listed(po, 'another-site')).toBe(false);
  });

  it('finds a PO by its number, party, site, item or amount, in any order of words', () => {
    const po = raise({ vendor_name: 'Shree Nakoda Traders' });
    const other = raise({ vendor_name: 'Ajay Gupta' });
    const ids = (search: string) => searchPOs([po, other], search).map((p) => p.id);
    expect(ids('  ')).toEqual([po.id, other.id]);
    expect(ids('nakoda')).toEqual([po.id]);
    expect(ids(`traders ${po.po_number.slice(-4)}`)).toEqual([po.id]);
    expect(ids(po.items[0].item_name.toUpperCase())).toEqual([po.id, other.id]);
    expect(ids(po.site_name)).toHaveLength(2);
    expect(ids(String(po.grand_total))).toHaveLength(2);
    expect(ids('nakoda gupta')).toEqual([]);
  });

  it('records a second payment after the first, up to the PO value', () => {
    const po = raise();
    dbStore.recordPOAdvance(po.id, { amount: 50000, ...paid('U1') }, actor());
    expect(listed(po, 'all')).toBe(true);
    dbStore.recordPOAdvance(po.id, { amount: 25000, ...paid('U2') }, actor());
    expect(now(po).advance_amount_paid).toBe(75000);
    expect(() => dbStore.recordPOAdvance(po.id, { amount: po.grand_total, ...paid('U3') }, actor())).toThrow(/more than its value/);
  });

  it('still lists a PO whose advance waits to be paid, so its payment can be entered', () => {
    const po = raise();
    const adv = dbStore.recordPOAdvance(po.id, { amount: 50000, directorKey: key(), paid: false }, actor());
    expect(listed(po, 'all')).toBe(true);
    expect(() => dbStore.recordPOAdvance(po.id, { amount: 1000, ...paid('U1') }, actor())).toThrow(/waiting/);
    dbStore.payPOAdvance(adv.id, { payment_mode: 'NEFT/RTGS', utr_reference: 'U1' }, actor());
    dbStore.recordPOAdvance(po.id, { amount: 1000, ...paid('U2') }, actor());
    expect(now(po).advance_amount_paid).toBe(51000);
  });

  it('goes on after all the goods have come, until the bill', () => {
    expect(poTakesAdvance({ status: 'Received' }, { directBill: false, awaitsBill: true })).toBe(true);
    expect(poTakesAdvance({ status: 'Received' }, { directBill: false, awaitsBill: false })).toBe(false);
    expect(poTakesAdvance({ status: 'Cancelled' }, { directBill: false, awaitsBill: true })).toBe(false);
    // A diesel PO stays Issued once billed: it takes no more
    expect(poTakesAdvance({ status: 'Issued' }, { directBill: true, awaitsBill: false })).toBe(false);
    expect(poTakesAdvance({ status: 'Issued' }, { directBill: false, awaitsBill: false })).toBe(true);
  });
});
