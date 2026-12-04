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
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { arrivalsFor } from '@/lib/notification-alerts';
import { notificationTab } from '@/lib/notification-links';
import type { NotificationRecord, PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { REQUIRED_PHOTOS, addApprovedUser } from './helpers/lifecycle-fixtures';

/*
 * Every notification the app sends, checked against one cast of people with different roles, sites and
 * materials: each scenario names exactly who must get it, and everyone else in the cast must not.
 */

type Cast = Record<string, UserProfile>;
let cast: Cast;
let siteA: { id: string; name: string; address: string; incharge_name: string; incharge_phone: string };

function buildCast(): Cast {
  const sites = dbStore.getSites();
  siteA = sites.find((s) => s.id !== 'site-odi')!;
  const siteB = sites.find((s) => s.id !== 'site-odi' && s.id !== siteA.id)!;
  const users = dbStore.getUsers();
  const pick = (id: string) => users.find((u) => u.id === id)!;
  const vijay = addApprovedUser({ name: 'Vijay Sahu Sir', phone: '9100000001', role: 'purchase_head', pin: '1111', assigned_materials: ['Bitumen'] });
  return {
    director: pick('user-karan'),
    yogesh: pick('user-yogesh'), // Purchase Head for Steel (seed item owner "YOGESH SIR")
    vijay, // Purchase Head for Bitumen
    alok: pick('user-purchaser'), // seed associate with no head assigned
    assocYogesh: addApprovedUser({ name: 'Steel Associate', phone: '9100000002', role: 'purchaser', pin: '1111', reports_to_head_id: 'user-yogesh', reports_to_head_name: 'Yogesh Sir' }),
    assocVijay: addApprovedUser({ name: 'Bitumen Associate', phone: '9100000003', role: 'purchaser', pin: '1111', reports_to_head_id: vijay.id, reports_to_head_name: vijay.name }),
    engA: addApprovedUser({ name: 'Engineer Site A', phone: '9100000004', role: 'site_engineer', pin: '1111', assigned_site_ids: [siteA.id] }),
    engB: addApprovedUser({ name: 'Engineer Site B', phone: '9100000005', role: 'site_engineer', pin: '1111', assigned_site_ids: [siteB.id] }),
    ramesh: pick('user-engineer'), // seed engineer at site-odi
  };
}

/** Runs an action and returns the notifications it created, with who in the cast receives each one. */
function sent(action: () => void): { notes: NotificationRecord[]; to: string[]; toFor: (title: string) => string[] } {
  const before = new Set(dbStore.getNotifications().map((n) => n.id));
  action();
  const notes = dbStore.getNotifications().filter((n) => !before.has(n.id));
  const receivers = (list: NotificationRecord[]) =>
    Object.entries(cast)
      .filter(([, user]) => list.some((n) => shouldDeliverNotification(n, user)))
      .map(([key]) => key)
      .sort();
  return {
    notes,
    to: receivers(notes),
    toFor: (prefix) => receivers(notes.filter((n) => n.title.startsWith(prefix))),
  };
}

function raiseRequirement(category: string, status: 'Submitted' | 'Approved' = 'Submitted', actorRole: 'site_engineer' | 'purchase_head' = 'site_engineer'): SiteRequirement {
  return dbStore.createRequirement(
    {
      site_id: siteA.id,
      site_name: siteA.name,
      item_category: category,
      input_mode: 'photo',
      item_details: { item_name: 'TMT Steel Fe550D', quantity: 10, unit: 'MT' },
      priority: 'normal',
      required_by_date: '2026-12-20',
      requested_by_id: cast.engA.id,
      requested_by_name: cast.engA.name,
      requested_by_phone: cast.engA.phone,
      status,
    },
    actorRole
  );
}

function approvedRequirement(): SiteRequirement {
  const req = raiseRequirement('Steel');
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
  return req;
}

function raisePO(status: 'Issued' | 'Pending Approval'): PurchaseOrder {
  const req = approvedRequirement();
  const vendor = dbStore.getVendors()[0];
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: siteA.id,
      site_name: siteA.name,
      site_address: siteA.address,
      site_incharge_name: siteA.incharge_name,
      site_incharge_mobile: siteA.incharge_phone,
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: [{ id: 'steel', item_name: 'TMT Steel Fe550D', category: 'Steel', specifications: '', unit: 'MT', quantity: 10, rate: 60000, gst_percent: 18, amount: 600000, freight_amount: 0 }],
      total_base_amount: 600000,
      total_tax_amount: 108000,
      total_freight: 0,
      grand_total: 708000,
      advance_amount_paid: 0,
      balance_payable: 708000,
      delivery_date: '2026-12-10',
      terms_and_conditions: '30 days net',
      status,
      challan_required: true,
      created_by_id: cast.assocYogesh.id,
      created_by_name: cast.assocYogesh.name,
    },
    cast.assocYogesh.name,
    'purchaser'
  );
}

function dispatch(po: PurchaseOrder, qty = 10) {
  return dbStore.addChallan(
    {
      challan_number: `CHAL/${po.po_number}/${dbStore.getChallans().length + 1}`,
      po_id: po.id,
      po_number: po.po_number,
      requirement_id: po.requirement_id,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      site_from_id: 'shop-vendor',
      site_from_name: po.vendor_name,
      site_to_id: po.site_id,
      site_to_name: po.site_name,
      date: '2026-12-05',
      vehicle_number: 'CG-04-JB-8821',
      actual_qty: qty,
      lines: [{ id: `cl-${Date.now()}`, challan_id: '', po_line_id: 'steel', item_name: 'TMT Steel Fe550D', qty_received_shop: qty, qty_required_po: 10, qty_sent_site: qty, outstanding_qty: 0, stock_qty: 0 }],
      attachments: {},
      created_by_id: cast.assocYogesh.id,
      created_by_name: cast.assocYogesh.name,
    },
    cast.assocYogesh.name,
    'purchaser'
  );
}

const receive = (challanId: string) =>
  dbStore.receiveChallan(challanId, {
    lines: dbStore.getChallanById(challanId)!.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site })),
    attachments: REQUIRED_PHOTOS,
    receivedById: cast.engA.id,
    receivedByName: cast.engA.name,
  });

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  cast = buildCast();
});

describe('requirement notifications', () => {
  it('a submitted Steel requirement goes only to the Steel Purchase Head', () => {
    expect(sent(() => raiseRequirement('Steel')).to).toEqual(['yogesh']);
  });

  it('a submitted Bitumen requirement goes only to the Bitumen Purchase Head', () => {
    expect(sent(() => raiseRequirement('Bitumen')).to).toEqual(['vijay']);
  });

  it('a requirement raised already approved also reaches the associates who raise the PO', () => {
    const r = sent(() => raiseRequirement('Steel', 'Approved', 'purchase_head'));
    expect(r.toFor('New Requirement')).toEqual(['yogesh']);
    expect(r.toFor('Requirement Approved')).toEqual(['assocYogesh']);
  });

  it('approval goes to the head\'s associates (to raise the PO) and to the engineer who asked', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(r.toFor('Requirement Approved')).toEqual(['assocYogesh']);
    expect(r.toFor('Your requirement')).toEqual(['engA']);
  });

  it('a query goes only to the engineer who raised the requirement', () => {
    const req = raiseRequirement('Steel');
    expect(sent(() => dbStore.updateRequirementStatus(req.id, 'Query', 'Which diameter?', 'Yogesh Sir', 'purchase_head')).to).toEqual(['engA']);
  });

  it('a rejection goes only to the engineer who raised the requirement, with the reason', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Rejected', 'Already in stock', 'Yogesh Sir', 'purchase_head'));
    expect(r.to).toEqual(['engA']);
    expect(r.notes[0].message).toContain('Already in stock');
  });
});

describe('purchase order notifications', () => {
  it('a PO raised for approval goes to the Director and the Purchase Head for the material', () => {
    const r = sent(() => raisePO('Pending Approval'));
    expect(r.toFor('PO waiting for approval')).toEqual(['director', 'yogesh']);
  });

  it('approving it tells the associate who raised it and the engineer of the site', () => {
    const po = raisePO('Pending Approval');
    const r = sent(() => dbStore.approvePO(po.id, 'Karan', 'director'));
    expect(r.toFor('PO approved')).toEqual(['assocYogesh']);
    expect(r.toFor('PO issued for')).toEqual(['engA']);
  });

  it('a PO issued directly (no approval needed) tells the engineer of the site', () => {
    const r = sent(() => raisePO('Issued'));
    expect(r.toFor('PO issued for')).toEqual(['engA']);
    expect(r.toFor('PO waiting for approval')).toEqual([]);
  });
});

describe('challan and GRN notifications', () => {
  it('a dispatched challan goes only to the engineer of the destination site', () => {
    const po = raisePO('Issued');
    expect(sent(() => dispatch(po)).to).toEqual(['engA']);
  });

  it('a rejected challan goes to the Purchase Head for the material and their associates', () => {
    const challan = dispatch(raisePO('Issued'));
    const r = sent(() => dbStore.rejectChallan(challan.id, { reason: 'Wrong grade', rejectedById: cast.engA.id, rejectedByName: cast.engA.name }));
    expect(r.to).toEqual(['assocYogesh', 'yogesh']);
  });

  it('receiving a challan (the GRN) tells the purchase team, and raises Payment Due for the Director too', () => {
    const challan = dispatch(raisePO('Issued'));
    const r = sent(() => receive(challan.id));
    expect(r.toFor('Challan received')).toEqual(['assocYogesh', 'yogesh']);
    expect(r.toFor('Payment Due')).toEqual(['assocYogesh', 'director', 'yogesh']);
    expect(r.to).not.toContain('engA');
  });
});

describe('payment notifications', () => {
  it('Payment Due never reaches a Site Engineer, who has no access to payments', () => {
    const challan = dispatch(raisePO('Issued'));
    const r = sent(() => receive(challan.id));
    for (const engineer of ['engA', 'engB', 'ramesh']) expect(r.toFor('Payment Due')).not.toContain(engineer);
  });

  it('an approved payment goes to the Purchase Head for the material and their associates', () => {
    const challan = dispatch(raisePO('Issued'));
    receive(challan.id);
    const payment = dbStore.getPayments().find((p) => p.po_id === challan.po_id)!;
    expect(sent(() => dbStore.approvePayment(payment.id, 'Karan', 'director')).to).toEqual(['assocYogesh', 'yogesh']);
  });
});

describe('account and site notifications', () => {
  it('a new Site Engineer account goes only to the Director', () => {
    expect(sent(() => dbStore.registerUser({ name: 'New Engineer', phone: '9100000009', role: 'site_engineer', pin: '1111', assigned_site_ids: [siteA.id] })).to).toEqual(['director']);
  });

  it('a new Purchase Associate account goes to the Director and the head they report to', () => {
    const r = sent(() => dbStore.registerUser({ name: 'New Associate', phone: '9100000010', role: 'purchaser', pin: '1111', reports_to_head_id: cast.vijay.id, reports_to_head_name: cast.vijay.name }));
    expect(r.to).toEqual(['director', 'vijay']);
  });

  it('a proposed site goes only to the Director', () => {
    const r = sent(() =>
      dbStore.addSite({ name: 'Test Site', code: 'TS-01', address: 'x', incharge_name: 'x', incharge_phone: '9000000000', status: 'Active' } as never, 'Karan', 'director', false)
    );
    expect(r.to).toEqual(['director']);
  });
});

describe('every notification', () => {
  it('names a recipient, so none is broadcast to every user', () => {
    const po = raisePO('Pending Approval');
    dbStore.approvePO(po.id, 'Karan', 'director');
    const challan = dispatch(po, 5);
    receive(challan.id);
    dbStore.rejectChallan(dispatch(po, 5).id, { reason: 'Damaged', rejectedById: cast.engA.id, rejectedByName: cast.engA.name });
    dbStore.registerUser({ name: 'Another', phone: '9100000011', role: 'purchaser', pin: '1111' });
    const unaddressed = dbStore
      .getNotifications()
      .filter((n) => !n.targetRoles?.length && !n.targetUserIds?.length && !n.targetNames?.length);
    expect(unaddressed.map((n) => n.title)).toEqual([]);
  });
});

describe('on screen: three phones (site engineer, Purchase Head, Director)', () => {
  /** Each phone remembers what it has already shown, as the app does, and reports what pops up after each step. */
  function phones() {
    const people = { engineer: cast.engA, head: cast.yogesh, director: cast.director };
    const seen: Record<string, Set<string> | null> = { engineer: null, head: null, director: null };
    const look = () => {
      const out: Record<string, { alerts: string[]; tabs: string[]; paymentPopup: string | null }> = {};
      for (const [key, user] of Object.entries(people)) {
        const mine = dbStore.getNotifications().filter((n) => shouldDeliverNotification(n, user));
        const r = arrivalsFor(seen[key], mine, user.role, (id) => dbStore.getPayments().some((p) => p.id === id));
        seen[key] = r.seen;
        out[key] = {
          alerts: r.alerts.map((n) => n.title),
          tabs: r.alerts.map((n) => notificationTab(n, user.role)),
          paymentPopup: r.paymentPopup?.title ?? null,
        };
      }
      return out;
    };
    look(); // first look after sign-in: nothing pops up
    return look;
  }

  it('a new requirement pops up on the Purchase Head\'s screen and opens the Requests tab', () => {
    const look = phones();
    raiseRequirement('Steel');
    const now = look();
    expect(now.head.alerts).toEqual(['New Requirement: Steel']);
    expect(now.head.tabs).toEqual(['requirements']);
    expect(now.engineer.alerts).toEqual([]);
    expect(now.director.alerts).toEqual([]);
  });

  it('approving it pops up for the engineer who asked, on the Requests tab', () => {
    const look = phones();
    const req = raiseRequirement('Steel');
    look();
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    const now = look();
    expect(now.engineer.alerts).toHaveLength(1);
    expect(now.engineer.tabs).toEqual(['requirements']);
    expect(now.head.alerts).toEqual([]);
  });

  it('an issued PO pops up for the site\'s engineer and opens the POs tab', () => {
    const look = phones();
    raisePO('Issued');
    const now = look();
    const poAlert = now.engineer.alerts.findIndex((title) => title.startsWith('PO issued for'));
    expect(poAlert).toBeGreaterThanOrEqual(0);
    expect(now.engineer.tabs[poAlert]).toBe('pos');
  });

  it('a PO waiting for approval pops up for the Director and the Purchase Head, on the POs tab', () => {
    const look = phones();
    raisePO('Pending Approval');
    const now = look();
    for (const who of ['director', 'head'] as const) {
      const i = now[who].alerts.findIndex((title) => title.startsWith('PO waiting for approval'));
      expect(i).toBeGreaterThanOrEqual(0);
      expect(now[who].tabs[i]).toBe('pos');
    }
  });

  it('Payment Due opens the Director\'s approval pop-up and is not shown twice as an alert', () => {
    const look = phones();
    const challan = dispatch(raisePO('Issued'));
    look();
    receive(challan.id);
    const now = look();
    expect(now.director.paymentPopup).toMatch(/^Payment Due/);
    expect(now.director.alerts.some((title) => title.startsWith('Payment Due'))).toBe(false);
    expect(now.head.paymentPopup).toBeNull();
    expect(now.head.alerts.some((title) => title.startsWith('Payment Due'))).toBe(true);
  });

  it('nothing pops up for notifications that were already there when the phone signed in', () => {
    raiseRequirement('Steel');
    const look = phones();
    expect(look().head.alerts).toEqual([]);
  });

  it('older notifications brought in by a first download wait on the bell instead of popping up', () => {
    raiseRequirement('Steel');
    const mine = dbStore.getNotifications().filter((n) => shouldDeliverNotification(n, cast.yogesh));
    const later = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(arrivalsFor(new Set(), mine, 'purchase_head', () => false, later).alerts).toEqual([]);
    expect(arrivalsFor(new Set(), mine, 'purchase_head', () => false).alerts).toHaveLength(mine.length);
  });
});
