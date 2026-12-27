import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
import { creditNoteRoom, creditNoteTooBig, type CreditNoteInput } from '@/lib/credit-notes';
import { deliveryValueOf } from '@/lib/invoice-billing';
import { sumMoney } from '@/lib/amounts';
import { defaultSiteNeeds, tdChallanFigures } from '@/lib/td-challan';
import { SCREENS, fetchScreens, screensFor } from '@/lib/offline-screens';
import { filterForRead } from '@/lib/server/access-policy';
import { tdApprovers, transportAccounts } from '@/lib/transport-dept';
import { todayDateKey } from '@/lib/utils';
import type { Challan, PaymentRecord, PurchaseOrder, UserProfile } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/** The five problems the demo test of 23 Dec found (round QA2312C). */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const PURCHASER = { id: 'user-purchaser', name: 'Purchaser', role: 'purchaser' as const };
const KARAN = { id: 'user-karan', name: 'Karan', role: 'director' as const };

function receivedPO(bags: number): PurchaseOrder {
  const po = raisePOWith([line('cem', 'Cement', 'Bags', bags, 400)]);
  receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: bags }]));
  return dbStore.getPOs().find((p) => p.id === po.id)!;
}
const waiting = (po: PurchaseOrder) => dbStore.getDeliveriesAwaitingInvoice(po.id);
/** One invoice for two POs, 10 and 30 bags. */
function groupBill(): PaymentRecord[] {
  const pos = [receivedPO(10), receivedPO(30)];
  const amount = sumMoney(pos.flatMap((po) => waiting(po).map(deliveryValueOf)));
  const saved = dbStore.addInvoiceGroup(
    { invoice_number: 'QA/1', date: todayDateKey(), amount, files: [], uploaded_by_id: PURCHASER.id, uploaded_by_name: PURCHASER.name },
    pos.map((po) => ({ po_id: po.id, grn_ids: waiting(po).flatMap((d) => d.grn_ids ?? []) })),
    PURCHASER.name,
    PURCHASER.role
  );
  return dbStore.getBillGroupRows(saved[0].bill_group_id!);
}
const note = (paymentId: string, amount: number, number = 'CN/1'): CreditNoteInput => ({
  paymentId, number, date: todayDateKey(), amount, reason: 'rate_difference', fileUrl: '/api/files/cn.pdf',
});

describe('1. a credit note is never more than its bill', () => {
  const bill = [{ id: 'p', bill_amount: 11800 }];

  it('counts the notes already on the bill, not deleted ones or other bills\'', () => {
    expect(creditNoteTooBig(99999, creditNoteRoom(bill, []))).toMatch(/cannot be more than the bill, ₹11,800/);
    expect(creditNoteTooBig(11800, creditNoteRoom(bill, []))).toBeNull();
    const notes = [
      { payment_id: 'p', amount: 1800, status: 'Active' as const },
      { payment_id: 'p', amount: 5000, status: 'Deleted' as const },
      { payment_id: 'q', amount: 5000, status: 'Active' as const },
    ];
    expect(creditNoteRoom(bill, notes)).toEqual({ bill: 11800, credited: 1800, room: 10000 });
    expect(creditNoteTooBig(10002, creditNoteRoom(bill, notes))).toMatch(/₹1,800 are already on it.*at most ₹10,000/);
  });

  it('the store refuses one and leaves the bill as it was', () => {
    const [row] = groupBill();
    const total = dbStore.creditNoteRoomOf(row).room;
    const before = JSON.stringify(row);
    expect(() => dbStore.addVendorCreditNote(note(row.id, total + 100), PURCHASER)).toThrow(/cannot be more than the bill/);
    expect(dbStore.getCreditNotes()).toHaveLength(0);
    expect(JSON.stringify(dbStore.getPayments().find((p) => p.id === row.id))).toBe(before);
  });

  it('on one invoice for several POs the limit is the whole invoice, across its POs', () => {
    const rows = groupBill();
    const total = sumMoney(rows.map((r) => r.bill_amount));
    expect(dbStore.creditNoteRoomOf(rows[0]).room).toBe(total);
    dbStore.addVendorCreditNote(note(rows[0].id, total - 500), PURCHASER);
    expect(() => dbStore.addVendorCreditNote(note(rows[1].id, 600, 'CN/2'), PURCHASER)).toThrow(/at most ₹500/);
  });
});

describe('2. one invoice for several POs is approved whole from the pop-up', () => {
  it('approves every PO of the bill, and the pop-up asks for that', () => {
    const rows = groupBill();
    dbStore.approveBillGroup(rows[0].bill_group_id!, KARAN.name, KARAN.role);
    expect(dbStore.getBillGroupRows(rows[0].bill_group_id!).map((r) => r.status)).toEqual(['Approved', 'Approved']);
    const popup = fs.readFileSync(path.join(process.cwd(), 'src/components/layout/DirectorApprovalPopup.tsx'), 'utf8');
    expect(popup).toMatch(/dbStore\.approveBillGroup\(pay\.bill_group_id!/);
    expect(popup).toContain('approval-bill-group');
  });
});

describe('3. what stock sent is not still outstanding on the challan of the PO for the rest', () => {
  const req = (qty: number, more: number[] = []) => ({
    id: 'REQ-1',
    items: [qty, ...more].map((q, i) => ({ id: `r${i}`, category: 'Spare Parts', item_name: 'QA Belt', quantity: q, unit: 'Nos' })),
  });
  const stock = (qty: number, over: Record<string, unknown> = {}) =>
    ({ id: `S${qty}`, po_id: '', status: 'Dispatched', stock_issue: true, requirement_id: 'REQ-1', lines: [{ id: 'l', item_name: 'QA Belt', qty_sent_site: qty }], ...over }) as unknown as Challan;
  const belt = { po_line_id: 'b', item_name: 'QA Belt' };

  it('5 asked, 3 from stock, 2 bought and sent: outstanding 0', () => {
    const needs = defaultSiteNeeds(belt, [stock(3)], 'PO-1', req(5));
    expect(needs).toBe(2);
    expect(tdChallanFigures({ siteNeeds: needs!, receivedShop: 2, sentSite: 2, sentToSiteBefore: 0 }).outstanding).toBe(0);
  });

  it('a refused stock challan, or one for another requirement, takes nothing off', () => {
    expect(defaultSiteNeeds(belt, [stock(3, { status: 'Rejected' })], 'PO-1', req(5))).toBe(5);
    expect(defaultSiteNeeds(belt, [stock(3, { requirement_id: 'REQ-2' })], 'PO-1', req(5))).toBe(5);
  });

  it('never goes below nothing, and an item asked on two lines is counted together', () => {
    expect(defaultSiteNeeds(belt, [stock(9)], 'PO-1', req(5))).toBe(0);
    expect(defaultSiteNeeds(belt, [stock(3)], 'PO-1', req(2, [3]))).toBe(2);
  });
});

describe('4. a tab not opened before works with no signal', () => {
  it('fetches every screen the app loads on demand, with the same functions the screens use', () => {
    const all = screensFor(['checks', 'explore', 'lifecycle', 'dashboard', 'requirements', 'pos', 'challan', 'grn', 'stock', 'invoice', 'payments', 'users']);
    // The sign-in window is of no use without signal
    const missing = Object.entries(SCREENS).filter(([name, load]) => name !== 'LoginModal' && !all.includes(load)).map(([name]) => name);
    expect(missing).toEqual([]);
    // An import() of its own in a dynamic() is a second set of files that is never fetched ahead
    for (const file of ['src/app/page.tsx', 'src/components/dashboard/OwnerDashboard.tsx', 'src/components/dashboard/OwnerPurchasesTab.tsx']) {
      const text = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(text, file).toMatch(/dynamic\(\s*SCREENS\./);
      expect(text, file).not.toMatch(/import\('@?[./]/);
    }
  });

  it('an engineer\'s phone does not fetch the Director\'s screens', () => {
    expect(screensFor(['requirements', 'grn']).length).toBeLessThan(screensFor(['dashboard', 'requirements', 'pos', 'challan', 'grn', 'invoice', 'payments', 'users']).length);
  });

  it('stops when the signal drops and says what is left for the next try', async () => {
    const ok = vi.fn(async () => {});
    const drop = vi.fn(async () => { throw new Error('offline'); });
    expect(await fetchScreens([ok, drop, ok])).toEqual([drop, ok]);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(await fetchScreens([ok, ok])).toEqual([]);
  });
});

describe('5. the engineer\'s phone knows who to tell about a requirement for T.D', () => {
  const user = (id: string, over: Partial<UserProfile>) => ({ id, name: id, phone: '9000000000', role: 'purchaser', account_status: 'Approved', ...over }) as UserProfile;

  it('its copy of a colleague says who is in T.D and who approves for it, and still no phone number', () => {
    const engineer = user('eng', { role: 'site_engineer', site_id: 'site-odi', assigned_site_ids: ['site-odi'] });
    const rows = [user('td', { transport_department: true, approves_td_requirements: true }), user('other', {})].map((u) => ({
      collection: 'siteprocure_users',
      payload: u as unknown as Record<string, unknown>,
    }));
    const seen = filterForRead(engineer as unknown as Parameters<typeof filterForRead>[0], rows as Parameters<typeof filterForRead>[1]).siteprocure_users as unknown as UserProfile[];
    expect(transportAccounts(seen).map((u) => u.id)).toEqual(['td']);
    expect(tdApprovers(seen).map((u) => u.id)).toEqual(['td']);
    expect(JSON.stringify(seen)).not.toMatch(/9000000000/);
    expect(seen.find((u) => u.id === 'other')).not.toHaveProperty('transport_department');
  });
});
