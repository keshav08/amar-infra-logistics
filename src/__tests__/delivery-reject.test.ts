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
import { notificationTab } from '@/lib/notification-links';
import { purchaseTimeline } from '@/lib/purchase-trail';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { ENGINEER, REQUIRED_PHOTOS, line, raisePOWith } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 8: a PO without a challan is received with "Verify & receive", and the site can refuse the
 * delivery with a reason, as it can a challan. Nothing is received, the quantity stays open, and the purchase person
 * is told.
 */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const CEMENT = () => line('cem', 'Cement OPC 53', 'Bags', 125, 300);
const poNow = (id: string) => dbStore.getPOById(id)!;
const reject = (poId: string, reason: string, vehicleNumber?: string) =>
  dbStore.rejectDirectDelivery(poId, {
    reason,
    vehicleNumber,
    rejectedById: ENGINEER.id,
    rejectedByName: ENGINEER.name,
    actorRole: 'site_engineer',
  });

describe('rejecting a delivery on a PO without a challan', () => {
  it('needs a reason, receives nothing and keeps the whole quantity open', () => {
    const po = raisePOWith([CEMENT()], false);
    expect(() => reject(po.id, '   ')).toThrow('Enter the reason for rejecting this delivery.');
    expect(poNow(po.id).delivery_rejections ?? []).toEqual([]);

    reject(po.id, 'Wet bags, cement set hard', 'cg07 ly 4441');
    const saved = poNow(po.id);
    expect(saved.status).toBe('Issued');
    expect(saved.delivery_rejections).toHaveLength(1);
    expect(saved.delivery_rejections![0]).toMatchObject({
      reason: 'Wet bags, cement set hard',
      vehicle_number: 'CG-07-LY-4441',
      rejected_by_id: ENGINEER.id,
      rejected_by_name: ENGINEER.name,
    });
    expect(dbStore.getGRNs().filter((g) => g.po_id === po.id)).toHaveLength(0);
    expect(dbStore.getDirectReceiptLines(po.id)[0].toReceive).toBe(125);
    expect(dbStore.getPayments('all').filter((p) => p.po_id === po.id)).toHaveLength(0);
  });

  it('tells the purchase person, and the notice opens the PO for them and Receive for the site', () => {
    const po = raisePOWith([CEMENT()], false);
    reject(po.id, 'Wrong grade: PPC sent');
    const notices = dbStore.getNotifications().filter((n) => n.title === `Delivery rejected: ${po.po_number}`);
    expect(notices.length).toBeGreaterThan(0);
    expect(notices[0].message).toContain('Wrong grade: PPC sent');
    expect(notices[0].message).toContain('Nothing was received');
    expect(notices.some((n) => n.targetRoles?.includes('purchase_head') || n.targetRoles?.includes('purchaser'))).toBe(true);
    expect(notificationTab({ type: 'GRN_CREATED', title: notices[0].title }, 'purchase_head')).toBe('pos');
    expect(notificationTab({ type: 'GRN_CREATED', title: notices[0].title }, 'purchaser')).toBe('pos');
    expect(notificationTab({ type: 'GRN_CREATED', title: notices[0].title }, 'site_engineer')).toBe('grn');
  });

  it('leaves the PO open for the next truck: a later delivery is received as before', () => {
    const po = raisePOWith([CEMENT()], false);
    reject(po.id, 'Torn bags');
    reject(po.id, 'Torn bags again');
    dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4442',
      lines: [{ line_id: 'cem', qty_received: 125 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    const saved = poNow(po.id);
    expect(saved.status).toBe('Received');
    expect(saved.delivery_rejections!.map((r) => r.reason)).toEqual(['Torn bags', 'Torn bags again']);
    expect(() => reject(po.id, 'Too late')).toThrow('Everything on this PO has already been received.');
  });

  it('is not how a challan is refused: a PO with a challan says so', () => {
    const po = raisePOWith([CEMENT()], true);
    expect(() => reject(po.id, 'Wrong material')).toThrow('This PO has a challan');
  });

  it('shows in the purchase history as a refused step', () => {
    const po = raisePOWith([CEMENT()], false);
    reject(po.id, 'Wet bags', 'CG07LY4441');
    const saved = poNow(po.id);
    const events = purchaseTimeline(
      { requirement: undefined, pos: [saved] },
      { requirements: [], pos: [saved], challans: [], grns: [], invoices: [], payments: [] }
    );
    const refused = events.find((e) => e.title === 'Delivery refused at site');
    expect(refused).toMatchObject({ by: ENGINEER.name, failed: true, ref: po.po_number });
    expect(refused!.detail).toBe('Wet bags (vehicle CG-07-LY-4441). Nothing was received');
  });
});

describe('the server', () => {
  const engineer = { id: 'u-se', name: 'Raju', phone: '9826100001', role: 'site_engineer', site_id: 'site-1', assigned_site_ids: ['site-1'] } as PublicUser;
  const refusal = (reason: string) => ({ id: `DR-${reason}`, reason, rejected_by_id: 'u-se', rejected_by_name: 'Raju', rejected_at: '2026-12-11T10:00:00.000Z' });
  const po = (extra: Record<string, unknown> = {}) => ({ id: 'PO-1', po_number: 'PO-2026-0001', site_id: 'site-1', status: 'Issued', grand_total: 37500, ...extra });
  const write = (record: Record<string, unknown>, existing: Record<string, unknown>) =>
    authorizeWrite(engineer, { collection: 'siteprocure_pos', record }, existing).ok;

  it('lets a site engineer add a refusal to a PO of their site, and nothing else', () => {
    expect(write(po({ delivery_rejections: [refusal('a')] }), po())).toBe(true);
    expect(write(po({ delivery_rejections: [refusal('a'), refusal('b')] }), po({ delivery_rejections: [refusal('a')] }))).toBe(true);
    // A refusal stays as it was recorded: not edited, not taken off
    expect(write(po({ delivery_rejections: [{ ...refusal('a'), reason: 'changed' }] }), po({ delivery_rejections: [refusal('a')] }))).toBe(false);
    expect(write(po({ delivery_rejections: [] }), po({ delivery_rejections: [refusal('a')] }))).toBe(false);
    // The rest of the PO is the purchase team's
    expect(write(po({ grand_total: 1, delivery_rejections: [refusal('a')] }), po())).toBe(false);
    // Another site's PO is not theirs
    expect(write(po({ site_id: 'site-2', delivery_rejections: [refusal('a')] }), po({ site_id: 'site-2' }))).toBe(false);
  });
});
