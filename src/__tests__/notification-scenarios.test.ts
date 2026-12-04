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
import { getTabBadges } from '@/lib/badges';
import { invoiceQueueFor } from '@/lib/invoice-queue';
import { creditorsPosition, poBalancePayable } from '@/lib/finance';
import { isPaymentVisibleToUser } from '@/lib/access-scope';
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

function raisePO(status: 'Issued' | 'Pending Approval', challanRequired = true): PurchaseOrder {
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
      challan_required: challanRequired,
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

  it('receiving a challan (the GRN) asks the purchase team for the invoice, and raises Payment Due for the Director', () => {
    const challan = dispatch(raisePO('Issued'));
    const r = sent(() => receive(challan.id));
    expect(r.toFor('Upload invoice')).toEqual(['assocYogesh', 'yogesh']);
    expect(r.toFor('Payment Due')).toEqual(['director']);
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
    const ask = now.head.alerts.findIndex((title) => title.startsWith('Upload invoice'));
    expect(ask).toBeGreaterThanOrEqual(0);
    expect(now.head.tabs[ask]).toBe('invoice');
  });

  it('a Payment Due that arrives before its payment waits for it, then opens the Director\'s pop-up', () => {
    const challan = dispatch(raisePO('Issued'));
    receive(challan.id);
    const due = dbStore.getNotifications().find((n) => n.type === 'PAYMENT_DUE' && shouldDeliverNotification(n, cast.director))!;
    const others = dbStore.getNotifications().filter((n) => n.id !== due.id && shouldDeliverNotification(n, cast.director));
    // The engineer's phone sent the notice; the server's copy of the payment has not reached the Director yet
    const early = arrivalsFor(new Set(others.map((n) => n.id)), [...others, due], 'director', () => false);
    expect(early.paymentPopup).toBeNull();
    expect(early.alerts).toEqual([]);
    expect(early.waitingForPayment.map((n) => n.id)).toEqual([due.id]);
    // Once it is there, the pop-up opens
    const later = arrivalsFor(new Set(others.map((n) => n.id)), [...others, due], 'director', () => true);
    expect(later.paymentPopup?.id).toBe(due.id);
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

/** Receives material for a PO that has no challan, as the Site Engineer of its site. */
const receiveDirect = (po: PurchaseOrder, qty: number, by: UserProfile = cast.engA) =>
  dbStore.receivePODirect(po.id, {
    lines: [{ line_id: 'steel', qty_received: qty }],
    attachments: REQUIRED_PHOTOS,
    receivedById: by.id,
    receivedByName: by.name,
  });

function invoice(po: PurchaseOrder, number: string, amount: number) {
  return dbStore.addInvoice(
    {
      invoice_number: number,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      date: '2026-12-06',
      amount,
      status: 'Payment Ready',
      files: [],
      uploaded_by_id: cast.assocYogesh.id,
      uploaded_by_name: cast.assocYogesh.name,
    },
    cast.assocYogesh.name,
    'purchaser'
  );
}

describe('the whole chain, one transition at a time: who is told, and where tapping it goes', () => {
  /** Who receives the notices of one step, and the tab each of them opens for that person. */
  function step(action: () => void) {
    const r = sent(action);
    const tabs = (who: string) =>
      [...new Set(r.notes.filter((n) => shouldDeliverNotification(n, cast[who])).map((n) => notificationTab(n, cast[who].role)))];
    return { ...r, tabs };
  }

  it('1. requirement raised → the Purchase Head for the material, on Requests', () => {
    const s = step(() => raiseRequirement('Steel'));
    expect(s.to).toEqual(['yogesh']);
    expect(s.tabs('yogesh')).toEqual(['requirements']);
  });

  it('2. requirement approved → the engineer who asked, and the head\'s associates who raise the PO', () => {
    const req = raiseRequirement('Steel');
    const s = step(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(s.to).toEqual(['assocYogesh', 'engA']);
    expect(s.tabs('assocYogesh')).toEqual(['requirements']);
  });

  it('3a. PO issued, challan required → the site\'s engineer, told to wait for the challan, on POs', () => {
    const s = step(() => raisePO('Issued', true));
    expect(s.toFor('PO issued for')).toEqual(['engA']);
    expect(s.toFor('Receive at site')).toEqual([]);
    expect(notificationTab(s.notes.find((n) => n.title.startsWith('PO issued for'))!, 'site_engineer')).toBe('pos');
  });

  it('3b. PO issued, no challan → the site\'s engineer is told to receive it, and tapping opens the GRN tab', () => {
    const s = step(() => raisePO('Issued', false));
    expect(s.toFor('Receive at site')).toEqual(['engA']);
    expect(s.toFor('PO issued for')).toEqual([]);
    expect(notificationTab(s.notes.find((n) => n.title.startsWith('Receive at site'))!, 'site_engineer')).toBe('grn');
    expect(s.notes.find((n) => n.title.startsWith('Receive at site'))!.message).toMatch(/receive it on the GRN tab/);
  });

  it('3b. a PO with no challan approved by the Director also tells the site to receive it', () => {
    const po = raisePO('Pending Approval', false);
    const s = step(() => dbStore.approvePO(po.id, 'Karan', 'director'));
    expect(s.toFor('Receive at site')).toEqual(['engA']);
    expect(s.toFor('PO approved')).toEqual(['assocYogesh']);
  });

  it('3. a PO for a vendor with no rate history still sends its notices (it used to crash after saving the PO)', () => {
    const vendor = dbStore.getVendors()[0] as { last_rates?: unknown };
    delete vendor.last_rates;
    const s = step(() => raisePO('Issued', false));
    expect(s.toFor('Receive at site')).toEqual(['engA']);
    expect(dbStore.getVendors()[0].last_rates).toHaveLength(1);
  });

  it('4. challan dispatched → the destination site\'s engineer, on GRN', () => {
    const po = raisePO('Issued');
    const s = step(() => dispatch(po));
    expect(s.to).toEqual(['engA']);
    expect(s.tabs('engA')).toEqual(['grn']);
  });

  it('5a. challan received → "Upload invoice" for the purchase team (opens Invoice with that PO), Payment Due for the Director', () => {
    const po = raisePO('Issued');
    const challan = dispatch(po);
    const s = step(() => receive(challan.id));
    expect(s.toFor('Upload invoice')).toEqual(['assocYogesh', 'yogesh']);
    expect(s.tabs('yogesh')).toEqual(['invoice']);
    expect(s.notes.find((n) => n.title.startsWith('Upload invoice'))!.entity_id).toBe(po.id);
    expect(s.toFor('Payment Due')).toEqual(['director']);
    expect(s.tabs('director')).toEqual(['payments']);
    expect(s.to).not.toContain('engA');
  });

  it('5b. no-challan PO received at site → the same: invoice for the purchase team, Payment Due for the Director', () => {
    const po = raisePO('Issued', false);
    const s = step(() => receiveDirect(po, 10));
    expect(s.toFor('Upload invoice')).toEqual(['assocYogesh', 'yogesh']);
    expect(s.tabs('assocYogesh')).toEqual(['invoice']);
    expect(s.toFor('Payment Due')).toEqual(['director']);
  });

  it('6. invoice logged → the purchase team (ready to pay) and the Director (approve it), both opening that payment', () => {
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    const s = step(() => invoice(po, 'JSPL/1', 708000));
    expect(s.toFor('Ready to pay')).toEqual(['assocYogesh', 'yogesh']);
    expect(s.toFor('Approve payment')).toEqual(['director']);
    expect(s.to).not.toContain('engA');
    for (const who of ['director', 'yogesh', 'assocYogesh']) expect(s.tabs(who)).toEqual(['payments']);
    // Tapping opens the payment task itself, not just the tab
    expect(new Set(s.notes.map((n) => n.entity_id))).toEqual(new Set([payment.id]));
  });

  it('6. an invoice for a payment the Director already approved asks the purchase team to pay, and not the Director again', () => {
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(payment.id, 'Karan', 'director');
    const s = step(() => invoice(po, 'JSPL/9', 708000));
    expect(s.to).toEqual(['assocYogesh', 'yogesh']);
    expect(s.notes[0].message).toMatch(/approved: release it/);
  });

  it('7. payment approved → the purchase team; 8. payment made → the Director and the purchase team', () => {
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    invoice(po, 'JSPL/2', 708000);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(step(() => dbStore.approvePayment(payment.id, 'Karan', 'director')).to).toEqual(['assocYogesh', 'yogesh']);
    const paid = step(() => dbStore.markPaymentPaid(payment.id, payment.amount_to_pay, 'NEFT/RTGS', 'UTR123', '', false, 'Alok'));
    expect(paid.to).toEqual(['assocYogesh', 'director', 'yogesh']);
    expect(paid.tabs('director')).toEqual(['payments']);
  });
});

describe('receiving a PO that has no challan', () => {
  it('records the GRN against the PO, moves the PO to Received and raises the payment task', () => {
    const po = raisePO('Issued', false);
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).toContain(po.id);
    const [grn] = receiveDirect(po, 10);
    expect(grn.po_id).toBe(po.id);
    expect(grn.challan_id).toBeUndefined();
    expect(grn.discrepancy_flag).toBe('exact');
    expect(dbStore.getPOs().find((p) => p.id === po.id)!.status).toBe('Received');
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(1);
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).not.toContain(po.id);
  });

  it('takes a part delivery and keeps the rest outstanding for the next one', () => {
    const po = raisePO('Issued', false);
    const [first] = receiveDirect(po, 4);
    expect(first.discrepancy_flag).toBe('short');
    expect(dbStore.getPOs().find((p) => p.id === po.id)!.status).toBe('Partially Received');
    expect(dbStore.getDirectReceiptLines(po.id)[0].toReceive).toBe(6);
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).toContain(po.id);
    const [second] = receiveDirect(po, 6);
    expect(second.lot_number).toBe(2);
    expect(dbStore.getPOs().find((p) => p.id === po.id)!.status).toBe('Received');
  });

  it('is refused for a PO that has a challan, for an engineer of another site, without photos, or with nothing received', () => {
    const withChallan = raisePO('Issued', true);
    expect(() => receiveDirect(withChallan, 10)).toThrow(/has a challan/);
    const po = raisePO('Issued', false);
    expect(() => receiveDirect(po, 10, cast.engB)).toThrow(/not assigned to this site/);
    expect(() => receiveDirect(po, 0)).toThrow(/quantity that arrived/);
    expect(() =>
      dbStore.receivePODirect(po.id, { lines: [{ line_id: 'steel', qty_received: 10 }], attachments: {}, receivedById: cast.engA.id, receivedByName: cast.engA.name })
    ).toThrow(/required photos/);
    expect(() => receiveDirect(po, 10, cast.assocYogesh)).toThrow(/Only the Site Engineer/);
  });

  it('puts the PO on the site engineer\'s GRN badge, and the receipt on the purchase team\'s Invoice badge until billed', () => {
    const badges = (user: UserProfile) =>
      getTabBadges(user, {
        requirements: dbStore.getRequirements(),
        pos: dbStore.getPOs(),
        challans: dbStore.getChallans(),
        payments: dbStore.getPayments(),
        users: dbStore.getUsers(),
        grns: dbStore.getGRNs(),
        invoices: dbStore.getInvoices(),
        returns: dbStore.getPurchaseReturns(),
      });
    const po = raisePO('Issued', false);
    expect(badges(cast.engA).grn).toBe(1);
    expect(badges(cast.engB).grn).toBe(0);
    receiveDirect(po, 10);
    expect(badges(cast.engA).grn).toBe(0);
    expect(badges(cast.yogesh).invoice).toBe(1);
    expect(badges(cast.assocYogesh).invoice).toBe(1);
    expect(badges(cast.engA).invoice).toBe(0);
    const queue = () =>
      invoiceQueueFor(cast.yogesh, dbStore.getUsers(), dbStore.getPOs(), {
        grns: dbStore.getGRNs(),
        invoices: dbStore.getInvoices(),
        returns: dbStore.getPurchaseReturns(),
      });
    expect(queue().map((r) => r.po.id)).toEqual([po.id]);
    expect(queue()[0]).toMatchObject({ poValue: 708000, receivedValue: 708000, invoicedSoFar: 0, balanceToInvoice: 708000, material: '10 MT TMT Steel Fe550D' });
    expect(invoiceQueueFor(cast.engA, dbStore.getUsers(), dbStore.getPOs(), { grns: dbStore.getGRNs(), invoices: [], returns: [] })).toEqual([]);
    invoice(po, 'JSPL/3', 708000);
    expect(badges(cast.yogesh).invoice).toBe(0);
  });
});

describe('what is owed to creditors, after every step from requirement to payment', () => {
  /** The figure each screen shows: the owner dashboard over every payment, the Payments screen over those the Director can see. */
  const dashboardFigure = () => creditorsPosition(dbStore.getPayments()).total;
  const paymentsScreenFigure = () =>
    creditorsPosition(
      dbStore.getPayments('all').filter((p) => isPaymentVisibleToUser(p, cast.director, dbStore.getUsers(), dbStore.getPOs()))
    ).total;

  it('rises by what is received, does not move on the invoice, and falls by every payment, the same on both screens', () => {
    const start = dashboardFigure();
    const both = () => {
      expect(paymentsScreenFigure()).toBe(dashboardFigure());
      return dashboardFigure() - start;
    };

    const po = raisePO('Issued', false); // requirement raised and approved inside
    expect(both()).toBe(0);
    expect(poBalancePayable(po, dbStore.getPayments())).toBe(708000);

    receiveDirect(po, 4); // part delivery: 4 of 10 MT
    expect(both()).toBe(283200); // 4 × 60,000 × 1.18

    invoice(po, 'JSPL/C1', 283200);
    expect(both()).toBe(283200);

    const lot1 = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(lot1.id, 'Karan', 'director');
    expect(both()).toBe(283200);

    dbStore.markPaymentPaid(lot1.id, 100000, 'NEFT/RTGS', 'UTR-C1', '', true, 'Alok');
    expect(both()).toBe(183200);
    expect(poBalancePayable(po, dbStore.getPayments())).toBe(608000);

    dbStore.markPaymentPaid(lot1.id, 183200, 'NEFT/RTGS', 'UTR-C2', '', false, 'Alok');
    expect(both()).toBe(0);

    receiveDirect(po, 6); // the rest
    expect(both()).toBe(424800);
    invoice(po, 'JSPL/C2', 424800);
    const lot2 = dbStore.getPayments().find((p) => p.po_id === po.id && p.id !== lot1.id)!;
    dbStore.markPaymentPaid(lot2.id, lot2.amount_to_pay, 'NEFT/RTGS', 'UTR-C3', '', false, 'Alok');
    expect(both()).toBe(0);
    expect(poBalancePayable(po, dbStore.getPayments())).toBe(0);
  });
});
