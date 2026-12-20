import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const m = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', m);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage: m, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { todayDateKey } from '@/lib/utils';
import type { NotificationRecord, PurchaseOrder } from '@/types';
import { dispatchLines, line, raisePOWith, receiveLines } from './helpers/lifecycle-fixtures';

/* Notification gaps found in the 20 Dec check of every step: who is told, and how often. */

function sent(action: () => unknown): NotificationRecord[] {
  const before = new Set(dbStore.getNotifications().map((n) => n.id));
  action();
  return dbStore.getNotifications().filter((n) => !before.has(n.id));
}
const toNames = (notes: NotificationRecord[]) =>
  dbStore
    .getUsers()
    .filter((u) => notes.some((n) => shouldDeliverNotification(n, u)))
    .map((u) => u.name)
    .sort();

function receivedPO(bags: number): PurchaseOrder {
  const po = raisePOWith([line('cem', 'Cement', 'Bags', bags, 400)]);
  receiveLines(dispatchLines(po, [{ lineId: 'cem', qty: bags }]));
  return dbStore.getPOs().find((p) => p.id === po.id)!;
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('a PO revised past the re-approval threshold', () => {
  it('asks the Director to re-approve it, once, and tells the purchase team when it is re-approved', () => {
    const po = raisePOWith([line('cem', 'Cement', 'Bags', 100, 400)]);
    const ask = sent(() => dbStore.editPO(po.id, { grand_total: Math.round(po.grand_total * 1.2) }, 'rate up', 'user-purchaser', 'Alok Khandelwal', 'purchaser'));
    expect(ask.map((n) => n.title)).toEqual([`Re-approve PO: ${po.po_number}`]);
    expect(toNames(ask)).toEqual(['Karan']);
    // A second edit while it still waits does not ask again
    expect(sent(() => dbStore.editPO(po.id, { terms_and_conditions: '45 days' }, 'terms', 'user-purchaser', 'Alok Khandelwal', 'purchaser'))).toHaveLength(0);

    const done = sent(() => dbStore.reapproveRevisedPO(po.id, 'Karan'));
    expect(done.every((n) => n.title === `PO re-approved: ${po.po_number}`)).toBe(true);
    expect(toNames(done)).not.toContain('Karan');
    expect(toNames(done).length).toBeGreaterThan(0);
  });

  it('is re-approved by the Director only', () => {
    const po = raisePOWith([line('cem', 'Cement', 'Bags', 100, 400)]);
    dbStore.editPO(po.id, { grand_total: Math.round(po.grand_total * 1.2) }, 'rate up', 'user-purchaser', 'Alok Khandelwal', 'purchaser');
    expect(() => dbStore.reapproveRevisedPO(po.id, 'Yogesh Sir', undefined, 'purchase_head')).toThrow(/Only the Director/);
    expect(dbStore.getPOById(po.id)?.requires_director_reapproval).toBe(true);
  });
});

describe('one bill for several POs', () => {
  it('is one approval notice and one payment notice per person, not one per PO', () => {
    const pos = [receivedPO(100), receivedPO(300), receivedPO(50)];
    const amount = 450 * 400 * 1.18;
    const groupId = dbStore.addInvoiceGroup(
      { invoice_number: 'VB/1', date: todayDateKey(), amount, files: [], uploaded_by_id: 'user-purchaser', uploaded_by_name: 'Alok' },
      pos.map((po) => ({ po_id: po.id, grn_ids: dbStore.getDeliveriesAwaitingInvoice(po.id).flatMap((d) => d.grn_ids ?? []) })),
      'Alok',
      'purchaser'
    )[0].bill_group_id!;

    const approved = sent(() => dbStore.approveBillGroup(groupId, 'Karan', 'director'));
    for (const user of dbStore.getUsers()) expect(approved.filter((n) => shouldDeliverNotification(n, user)).length).toBeLessThanOrEqual(1);
    expect(approved[0].title).toBe(`Payment Approved: ${pos.map((p) => p.po_number).join(', ')}`);
    expect(approved[0].message).toContain('bill VB/1 (3 POs)');
    expect(dbStore.getBillGroupRows(groupId).every((r) => r.status === 'Approved')).toBe(true);

    const paid = sent(() => dbStore.payBillGroup(groupId, amount, 'NEFT/RTGS', 'UTRG', '', 'Alok', undefined, { actorRole: 'purchaser', actorId: 'user-purchaser' }));
    for (const user of dbStore.getUsers()) expect(paid.filter((n) => shouldDeliverNotification(n, user)).length).toBeLessThanOrEqual(1);
    expect(paid[0].title).toBe(`Payment made: ${pos.map((p) => p.po_number).join(', ')}`);
    expect(paid[0].message).toContain('UTR UTRG');
    expect(toNames(paid)).toContain('Karan');
  });
});

describe('steps that told nobody', () => {
  it('goods returned to the vendor tell the Director of the debit note', () => {
    const po = receivedPO(100);
    const notes = sent(() =>
      dbStore.addPurchaseReturn(
        {
          return_number: 'R1', po_id: po.id, po_number: po.po_number, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
          site_id: po.site_id, site_name: po.site_name, date: todayDateKey(), reason: 'damaged', status: 'Raised', photos: [],
          debit_note_amount: 4720,
          lines: [{ id: 'l1', return_id: '', item_name: 'Cement', qty_returned: 10, unit: 'Bags', unit_rate: 400, total_deduction: 4720 }],
          created_by_id: 'user-purchaser', created_by_name: 'Alok Khandelwal',
        },
        'Alok Khandelwal',
        'purchaser'
      )
    );
    expect(notes.map((n) => n.title)).toEqual([`Goods returned on ${po.po_number}`]);
    expect(toNames(notes)).toEqual(['Karan']);
  });

  it("the Director's checklist override tells the purchase team the payment can go", () => {
    const po = raisePOWith([line('cem', 'Cement', 'Bags', 100, 400)]);
    const notes = sent(() => dbStore.overrideFinalChecklist(po.id, 'urgent', 'Karan'));
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((n) => n.title === `Checklist overridden: ${po.po_number}`)).toBe(true);
    expect(toNames(notes)).not.toContain('Karan');
  });
});

describe('a deleted entry', () => {
  it('takes the notices about it, and about what went with it, off the bell', () => {
    const po = raisePOWith([line('cem', 'Cement', 'Bags', 100, 400)]);
    dispatchLines(po, [{ lineId: 'cem', qty: 100 }]);
    const other = raisePOWith([line('cem', 'Cement', 'Bags', 50, 400)]);
    const about = (id: string) => dbStore.getNotifications().filter((n) => n.po_id === id || n.entity_id === id);
    expect(about(po.id).length).toBeGreaterThan(0);
    expect(about(po.id).some((n) => dbStore.isAboutDeletedRecord(n))).toBe(false);

    dbStore.setAllowDeletingEntries(true, { name: 'Karan', role: 'director' });
    dbStore.deleteEntry('po', po.id, 'raised twice', { id: 'user-karan', name: 'Karan', role: 'director' });
    expect(about(po.id).every((n) => dbStore.isAboutDeletedRecord(n))).toBe(true);
    expect(about(other.id).some((n) => dbStore.isAboutDeletedRecord(n))).toBe(false);
  });
});
