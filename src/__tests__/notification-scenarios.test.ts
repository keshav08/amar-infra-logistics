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
import { notificationTab, notificationTarget } from '@/lib/notification-links';
import type { NotificationRecord, PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { getTabBadges } from '@/lib/badges';
import { invoiceQueueFor } from '@/lib/invoice-queue';
import { poBalancePayable } from '@/lib/finance';
import { creditorsForOwner, creditorsVisibleTo } from '@/lib/creditors-view';
import { paymentsLedgerRows } from '@/lib/payment-ledger';
import { REQUIRED_PHOTOS, addApprovedUser } from './helpers/lifecycle-fixtures';
import { dateKeyDaysFromToday } from '@/lib/utils';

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
      required_by_date: dateKeyDaysFromToday(14),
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

function raisePO(status: 'Issued' | 'Pending Approval', challanRequired = true, site = siteA): PurchaseOrder {
  const req = approvedRequirement();
  const vendor = dbStore.getVendors()[0];
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: site.id,
      site_name: site.name,
      site_address: site.address,
      site_incharge_name: site.incharge_name,
      site_incharge_mobile: site.incharge_phone,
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
      delivery_date: dateKeyDaysFromToday(10),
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
    expect(r.toFor('Requirement Approved')).toEqual(['alok', 'assocYogesh']);
  });

  it('approval goes to the head\'s associates (to raise the PO) and to the engineer who asked', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(r.toFor('Requirement Approved')).toEqual(['alok', 'assocYogesh']);
    expect(r.toFor('Your requirement')).toEqual(['engA']);
  });

  it('a query goes only to the engineer who raised the requirement', () => {
    const req = raiseRequirement('Steel');
    expect(sent(() => dbStore.updateRequirementStatus(req.id, 'Query', 'Which diameter?', 'Yogesh Sir', 'purchase_head')).to).toEqual(['engA']);
  });

  it('the engineer answers a query: the requirement goes back to Submitted and the head is told (QA 1313)', () => {
    const req = raiseRequirement('Steel');
    dbStore.updateRequirementStatus(req.id, 'Query', 'Which diameter?', 'Yogesh Sir', 'purchase_head');
    const r = sent(() => dbStore.replyToRequirementQuery(req.id, '12 mm', { id: cast.engA.id, name: cast.engA.name, role: 'site_engineer' }));
    expect(r.to).toEqual(['yogesh']);
    expect(r.notes[0].message).toContain('12 mm');
    const after = dbStore.getRequirements().find((x) => x.id === req.id)!;
    expect(after.status).toBe('Submitted');
    expect(after.approval_comment).toContain('12 mm');
  });

  it('only the engineer who raised it answers, and only while it has a query', () => {
    const req = raiseRequirement('Steel');
    expect(() => dbStore.replyToRequirementQuery(req.id, 'x', { id: cast.engA.id, name: cast.engA.name, role: 'site_engineer' })).toThrow(/query/i);
    dbStore.updateRequirementStatus(req.id, 'Query', 'Which diameter?', 'Yogesh Sir', 'purchase_head');
    expect(() => dbStore.replyToRequirementQuery(req.id, 'x', { id: cast.engB.id, name: cast.engB.name, role: 'site_engineer' })).toThrow(/raised/i);
    expect(() => dbStore.replyToRequirementQuery(req.id, '  ', { id: cast.engA.id, name: cast.engA.name, role: 'site_engineer' })).toThrow(/answer/i);
  });

  it('a Director who asked hears the answer', () => {
    const req = raiseRequirement('Steel');
    dbStore.updateRequirementStatus(req.id, 'Query', 'Is this urgent?', cast.director.name, 'director');
    const r = sent(() => dbStore.replyToRequirementQuery(req.id, 'Yes', { id: cast.engA.id, name: cast.engA.name, role: 'site_engineer' }));
    expect(r.to).toEqual(['director', 'yogesh']);
  });

  it('a queried requirement can still be approved or rejected straight away', () => {
    const req = raiseRequirement('Steel');
    dbStore.updateRequirementStatus(req.id, 'Query', 'Which diameter?', 'Yogesh Sir', 'purchase_head');
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    expect(dbStore.getRequirements().find((x) => x.id === req.id)!.status).toBe('Approved');
  });

  it('a Purchase Head gives a reason to reject, and the notice names the material (QA 1313)', () => {
    const req = raiseRequirement('Steel');
    expect(() => dbStore.updateRequirementStatus(req.id, 'Rejected', ' ', 'Yogesh Sir', 'purchase_head')).toThrow(/reason/i);
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Rejected', 'Already in stock', 'Yogesh Sir', 'purchase_head'));
    expect(r.notes[0].message).toMatch(/^Steel at /);
  });

  it('the approval notice names the Director picked, and who recorded it (QA 1313)', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(r.notes.every((n) => n.message.includes('approved by Director Karan (recorded by Yogesh Sir)'))).toBe(true);
    const own = raiseRequirement('Steel');
    const d = sent(() => dbStore.updateRequirementStatus(own.id, 'Approved', 'OK', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }));
    expect(d.notes.every((n) => n.message.includes('approved by Director Karan.'))).toBe(true);
  });

  it('a rejection goes only to the engineer who raised the requirement, with the reason', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Rejected', 'Already in stock', 'Yogesh Sir', 'purchase_head'));
    expect(r.to).toEqual(['engA']);
    expect(r.notes[0].message).toContain('Already in stock');
  });
});

describe('associates with no head (QA 1313)', () => {
  it('an associate with no head hears every head\'s team notices, the Bitumen team\'s too', () => {
    const req = dbStore.createRequirement(
      { site_id: siteA.id, site_name: siteA.name, item_category: 'Bitumen', input_mode: 'photo', item_details: { item_name: 'VG30', quantity: 5, unit: 'MT' }, priority: 'normal', required_by_date: dateKeyDaysFromToday(14), requested_by_id: cast.engA.id, requested_by_name: cast.engA.name, requested_by_phone: cast.engA.phone, status: 'Submitted' },
      'site_engineer'
    );
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Vijay Sahu Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(r.toFor('Requirement Approved')).toEqual(['alok', 'assocVijay']);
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
    expect(r.to).toEqual(['alok', 'assocYogesh', 'yogesh']);
  });

  it('receiving a challan (the GRN) asks the purchase team for the invoice and tells the Director it is due: payment waits for the invoice', () => {
    const challan = dispatch(raisePO('Issued'));
    const r = sent(() => receive(challan.id));
    expect(r.toFor('Upload invoice')).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(r.toFor('Invoice due')).toEqual(['director']);
    expect(r.to).toEqual(['alok', 'assocYogesh', 'director', 'yogesh']);
    expect(r.notes.some((n) => n.type === 'PAYMENT_DUE' || n.type === 'INVOICE_LOGGED')).toBe(false);
  });

  it('goods that arrive after their invoice was logged are due for approval at once', () => {
    const po = raisePO('Issued');
    invoice(po, 'JSPL/EARLY', 708000);
    const r = sent(() => receive(dispatch(po).id));
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.bill_amount).toBe(708000);
    expect(r.toFor('Approve payment')).toEqual(['director']);
    expect(r.notes.find((n) => n.title.startsWith('Approve payment'))!.entity_id).toBe(payment.id);
  });
});

describe('payment notifications', () => {
  it('the payment notices never reach a Site Engineer, who has no access to payments', () => {
    const po = raisePO('Issued');
    const r = sent(() => {
      receive(dispatch(po).id);
      invoice(po, 'JSPL/1', 708000);
    });
    for (const engineer of ['engA', 'engB', 'ramesh']) {
      expect(r.toFor('Approve payment')).not.toContain(engineer);
      expect(r.toFor('Ready to pay')).not.toContain(engineer);
    }
  });

  it('an approved payment goes to the Purchase Head for the material and their associates', () => {
    const challan = dispatch(raisePO('Issued'));
    receive(challan.id);
    const payment = dbStore.getPayments().find((p) => p.po_id === challan.po_id)!;
    expect(sent(() => dbStore.approvePayment(payment.id, 'Karan', 'director')).to).toEqual(['alok', 'assocYogesh', 'yogesh']);
  });
});

describe('nobody is told what they just did (QA 1313)', () => {
  it('a payment Yogesh approves on his own phone reaches his team, not him', () => {
    const challan = dispatch(raisePO('Issued'));
    receive(challan.id);
    const payment = dbStore.getPayments().find((p) => p.po_id === challan.po_id)!;
    memoryStorage.set('siteprocure_device_owner', cast.yogesh.id);
    const r = sent(() => dbStore.approvePayment(payment.id, 'Yogesh Sir', 'purchase_head'));
    expect(r.to).toEqual(['alok', 'assocYogesh']);
    expect(r.notes.every((n) => n.actor_id === cast.yogesh.id)).toBe(true);
  });

  it('a notice carries who acted, and the bell leaves it out for them alone', () => {
    const note = { targetRoles: ['purchase_head' as const], actor_id: cast.yogesh.id };
    expect(shouldDeliverNotification(note, cast.yogesh)).toBe(false);
    expect(shouldDeliverNotification(note, cast.vijay)).toBe(true);
  });
});

describe('the bell keeps the reader\'s own notices (QA 1313)', () => {
  it('others\' notices sent from this phone do not push the reader\'s own out of the newest 150', () => {
    memoryStorage.set('siteprocure_device_owner', cast.yogesh.id);
    dbStore.broadcastNotification({ type: 'PAYMENT_APPROVED', title: 'Mine', message: 'for Yogesh', data: {}, targetRoles: ['purchase_head'], targetUserIds: [cast.yogesh.id], actorId: cast.director.id });
    for (let i = 0; i < 200; i++) {
      dbStore.broadcastNotification({ type: 'PAYMENT_APPROVED', title: `Theirs ${i}`, message: 'for the engineer', data: {}, targetRoles: ['site_engineer'], targetUserIds: [cast.engA.id] });
    }
    const all = dbStore.getNotifications();
    expect(all.some((n) => n.title === 'Mine')).toBe(true);
    expect(all.filter((n) => n.title.startsWith('Theirs')).length).toBe(150);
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

  it('an issued PO pops up for the site\'s engineer and opens GRN, where it is received (no POs tab for a site login)', () => {
    const look = phones();
    raisePO('Issued');
    const now = look();
    const poAlert = now.engineer.alerts.findIndex((title) => title.startsWith('PO issued for'));
    expect(poAlert).toBeGreaterThanOrEqual(0);
    expect(now.engineer.tabs[poAlert]).toBe('grn');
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

  it('a receipt pops up "Upload invoice" for the purchase team and "Invoice due" for the Director', () => {
    const look = phones();
    const challan = dispatch(raisePO('Issued'));
    look();
    receive(challan.id);
    const now = look();
    expect(now.director.paymentPopup).toBeNull();
    expect(now.director.alerts).toEqual([expect.stringMatching(/^Invoice due: /)]);
    expect(now.head.paymentPopup).toBeNull();
    const ask = now.head.alerts.findIndex((title) => title.startsWith('Upload invoice'));
    expect(ask).toBeGreaterThanOrEqual(0);
    expect(now.head.tabs[ask]).toBe('invoice');
  });

  it('the invoice opens the Director\'s approval pop-up, and it is not shown twice as an alert', () => {
    const look = phones();
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    look();
    invoice(po, 'JSPL/1', 708000);
    const now = look();
    expect(now.director.paymentPopup).toMatch(/^Approve payment/);
    expect(now.director.alerts.some((title) => title.startsWith('Approve payment'))).toBe(false);
    expect(now.head.paymentPopup).toBeNull();
  });

  it('an approval notice that arrives before its payment waits for it, then opens the Director\'s pop-up', () => {
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    invoice(po, 'JSPL/1', 708000);
    const due = dbStore.getNotifications().find((n) => n.type === 'INVOICE_LOGGED' && shouldDeliverNotification(n, cast.director))!;
    const others = dbStore.getNotifications().filter((n) => n.id !== due.id && shouldDeliverNotification(n, cast.director));
    // The notice is here; the payment it names has not reached the Director's phone yet
    const early = arrivalsFor(new Set(others.map((n) => n.id)), [...others, due], 'director', () => false);
    expect(early.paymentPopup).toBeNull();
    expect(early.alerts).toEqual([]);
    expect(early.waitingForPayment.map((n) => n.id)).toEqual([due.id]);
    // Once it is there, the pop-up opens
    const later = arrivalsFor(new Set(others.map((n) => n.id)), [...others, due], 'director', () => true);
    expect(later.paymentPopup?.id).toBe(due.id);
    // Approved already (on another phone, say): it stays on the bell and is not asked about again (demo test, 23 Dec)
    const approved = arrivalsFor(new Set(others.map((n) => n.id)), [...others, due], 'director', () => true, undefined, () => false);
    expect([approved.paymentPopup, approved.alerts, approved.waitingForPayment]).toEqual([null, [], []]);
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
/** A delivery of `qty`; when that is short of what is due, the rest will come (item 10b), with the remark. */
const receiveDirect = (po: PurchaseOrder, qty: number, by: UserProfile = cast.engA) =>
  dbStore.receivePODirect(po.id, {
    vehicleNumber: 'CG07LY4441',
    lines: [{ line_id: 'steel', qty_received: qty, short_choice: 'more_to_come' }],
    remarks: 'Rest on the next truck',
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
    expect(s.to).toEqual(['alok', 'assocYogesh', 'engA']);
    expect(s.tabs('assocYogesh')).toEqual(['requirements']);
  });

  it('3a. PO issued, challan required → the site\'s engineer, told to wait for the challan, on POs', () => {
    const s = step(() => raisePO('Issued', true));
    expect(s.toFor('PO issued for')).toEqual(['engA']);
    expect(s.toFor('Receive at site')).toEqual([]);
    expect(notificationTab(s.notes.find((n) => n.title.startsWith('PO issued for'))!, 'site_engineer')).toBe('grn');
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

  it('5a. challan received → "Upload invoice" for the purchase team (opens Invoice with that PO), "Invoice due" for the Director', () => {
    const po = raisePO('Issued');
    const challan = dispatch(po);
    const s = step(() => receive(challan.id));
    expect(s.toFor('Upload invoice')).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(s.tabs('yogesh')).toEqual(['invoice']);
    expect(s.notes.find((n) => n.title.startsWith('Upload invoice'))!.entity_id).toBe(po.id);
    expect(s.toFor('Invoice due')).toEqual(['director']);
    expect(s.tabs('director')).toEqual(['invoice']);
    expect(s.to).not.toContain('engA');
  });

  it('5b. no-challan PO received at site → the same: invoice for the purchase team, "Invoice due" for the Director', () => {
    const po = raisePO('Issued', false);
    const s = step(() => receiveDirect(po, 10));
    expect(s.toFor('Upload invoice')).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(s.tabs('assocYogesh')).toEqual(['invoice']);
    expect(s.toFor('Invoice due')).toEqual(['director']);
    expect(s.tabs('director')).toEqual(['invoice']);
  });

  it('6. invoice logged → the purchase team (ready to pay) and the Director (approve it), both opening that payment', () => {
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    const s = step(() => invoice(po, 'JSPL/1', 708000));
    expect(s.toFor('Ready to pay')).toEqual(['alok', 'assocYogesh', 'yogesh']);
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
    expect(s.to).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(s.notes[0].message).toMatch(/approved: release it/);
  });

  it('7. payment approved → the purchase team; 8. payment made → the Director, the purchase team and the site', () => {
    const po = raisePO('Issued');
    receive(dispatch(po).id);
    invoice(po, 'JSPL/2', 708000);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(step(() => dbStore.approvePayment(payment.id, 'Karan', 'director')).to).toEqual(['alok', 'assocYogesh', 'yogesh']);
    const paid = step(() => dbStore.markPaymentPaid(payment.id, payment.amount_to_pay, 'NEFT/RTGS', 'UTR123', '', false, 'Alok'));
    expect(paid.to).toEqual(['alok', 'assocYogesh', 'director', 'engA', 'yogesh']);
    expect(paid.tabs('director')).toEqual(['payments']);
    expect(paid.tabs('engA')).toEqual(['requirements']);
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
      dbStore.receivePODirect(po.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'steel', qty_received: 10 }], attachments: {}, receivedById: cast.engA.id, receivedByName: cast.engA.name })
    ).toThrow(/required photos/);
    // A Purchase Associate receives it as well (Sunny, 28 Dec)
    expect(receiveDirect(po, 10, cast.assocYogesh)[0].discrepancy_flag).toBe('exact');
  });

  it('puts the PO on the site engineer\'s GRN badge, and the receipt on the purchase team\'s Invoice badge until billed', () => {
    // The seeded diesel PO is on the Invoice list from its issue (Karan's PDF of 24 Dec): left out here
    const pos = () => dbStore.getPOs().filter((p) => !dbStore.isDirectBill(p));
    const badges = (user: UserProfile) =>
      getTabBadges(user, {
        requirements: dbStore.getRequirements(),
        pos: pos(),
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
      invoiceQueueFor(cast.yogesh, dbStore.getUsers(), pos(), {
        grns: dbStore.getGRNs(),
        invoices: dbStore.getInvoices(),
        returns: dbStore.getPurchaseReturns(),
      });
    expect(queue().map((r) => r.po.id)).toEqual([po.id]);
    expect(queue()[0]).toMatchObject({ poValue: 708000, receivedValue: 708000, invoicedSoFar: 0, balanceToInvoice: 708000, material: '10 MT TMT Steel Fe550D' });
    expect(invoiceQueueFor(cast.engA, dbStore.getUsers(), pos(), { grns: dbStore.getGRNs(), invoices: [], returns: [] })).toEqual([]);
    invoice(po, 'JSPL/3', 708000);
    expect(badges(cast.yogesh).invoice).toBe(0);
  });
});

describe('end to end, requirement → PO → GRN → invoice → payment: what is owed, who is told, and every screen agrees', () => {
  const records = () => ({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments('all') });
  /** Owner dashboard total, the Creditors tab's vendor rows, and the Payments screen as the Director and as Yogesh see it. */
  const screens = () => {
    const owner = creditorsForOwner(records());
    return {
      dashboard: owner.total,
      creditorsTab: owner.vendors.reduce((sum, v) => sum + v.balance, 0),
      paymentsDirector: creditorsVisibleTo(cast.director, dbStore.getUsers(), records(), 'all').total,
      paymentsYogesh: creditorsVisibleTo(cast.yogesh, dbStore.getUsers(), records(), 'all').total,
      vendor: (vendorId: string) => owner.vendors.find((v) => v.vendorKey === vendorId)?.balance ?? 0,
    };
  };

  it('owes nothing until the invoice, then the invoice; payments take it down, a second invoice adds on top', () => {
    const start = screens();
    const vendorId = dbStore.getVendors()[0].id;
    /** The rise in what is owed since the start, after checking that every screen shows the same rise. */
    const owed = () => {
      const now = screens();
      expect(now.paymentsDirector).toBe(now.dashboard);
      expect(now.creditorsTab).toBe(now.dashboard);
      const rise = now.dashboard - start.dashboard;
      expect(now.paymentsDirector - start.paymentsDirector).toBe(rise);
      expect(now.paymentsYogesh - start.paymentsYogesh).toBe(rise); // the Steel head sees this Steel PO too
      expect(now.vendor(vendorId) - start.vendor(vendorId)).toBe(rise);
      return rise;
    };

    // Requirement
    let req!: SiteRequirement;
    const raised = sent(() => {
      req = raiseRequirement('Steel');
    });
    expect(raised.to).toEqual(['yogesh']);
    expect(owed()).toBe(0);
    const approved = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(approved.to).toEqual(['alok', 'assocYogesh', 'engA']);
    expect(owed()).toBe(0);

    // PO: 10 MT at ₹60,000 + 18% GST = ₹7,08,000. A PO is an order, not a bill
    let po!: PurchaseOrder;
    const issued = sent(() => {
      po = raisePO('Issued', true);
    });
    expect(issued.toFor('PO issued for')).toEqual(['engA']);
    expect(owed()).toBe(0);

    // GRN for the first 4 MT: a payment task appears, waiting for the invoice, but the vendor is not yet a creditor
    const challan1 = dispatch(po, 4);
    const grn1 = sent(() => receive(challan1.id));
    expect(grn1.to).toEqual(['alok', 'assocYogesh', 'director', 'yogesh']); // asked for the invoice; payment waits for it
    const lot1 = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(lot1.bill_amount || 0).toBe(0); // shown on Payments as "awaiting invoice"
    expect(owed()).toBe(0);

    // Invoice for those 4 MT (4 × 60,000 × 1.18): now the vendor is owed it
    const inv1 = sent(() => invoice(po, 'JSPL/E1', 283200));
    expect(inv1.toFor('Approve payment')).toEqual(['director']);
    expect(inv1.toFor('Ready to pay')).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(new Set(inv1.notes.map((n) => n.entity_id))).toEqual(new Set([lot1.id])); // tapping opens that payment
    expect(owed()).toBe(283200);

    // Director approves: nothing is paid yet
    const approval = sent(() => dbStore.approvePayment(lot1.id, 'Karan', 'director'));
    expect(approval.to).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(owed()).toBe(283200);

    // Part payment of ₹1,00,000: the Director, the purchase team and the site are told
    const part = sent(() => dbStore.markPaymentPaid(lot1.id, 100000, 'NEFT/RTGS', 'UTR-E1', '', true, 'Alok'));
    expect(part.toFor('Part payment made')).toEqual(['alok', 'assocYogesh', 'director', 'engA', 'yogesh']);
    expect(owed()).toBe(183200);

    // The other 6 MT arrive: received, not billed, so still nothing more is owed
    receive(dispatch(po, 6).id);
    expect(owed()).toBe(183200);

    // Their invoice adds on top of what is still open on the first one; it does not replace or reset it
    invoice(po, 'JSPL/E2', 424800);
    expect(owed()).toBe(183200 + 424800);

    // 1 MT sent back: its debit note (₹70,800) comes off what is owed
    dbStore.addPurchaseReturn(
      {
        return_number: 'RET-E2E-1',
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-12-07',
        reason: 'damaged',
        photos: [],
        lines: [],
        debit_note_amount: 70800,
        status: 'Raised',
        created_by_id: cast.assocYogesh.id,
        created_by_name: cast.assocYogesh.name,
      },
      cast.assocYogesh.name,
      'purchaser'
    );
    expect(owed()).toBe(183200 + 424800 - 70800);

    // The rest of the first bill, then the second bill in full: nothing is owed
    const rest = sent(() => dbStore.markPaymentPaid(lot1.id, 183200, 'NEFT/RTGS', 'UTR-E2', '', false, 'Alok'));
    expect(rest.toFor('Payment made')).toEqual(['alok', 'assocYogesh', 'director', 'engA', 'yogesh']);
    expect(owed()).toBe(424800 - 70800);
    const lot2 = dbStore.getPayments().find((p) => p.po_id === po.id && p.id !== lot1.id)!;
    dbStore.approvePayment(lot2.id, 'Karan', 'director');
    const final = sent(() => dbStore.markPaymentPaid(lot2.id, lot2.amount_to_pay, 'NEFT/RTGS', 'UTR-E3', '', false, 'Alok'));
    expect(final.toFor('Payment made')).toEqual(['alok', 'assocYogesh', 'director', 'engA', 'yogesh']);
    expect(owed()).toBe(0);
    expect(poBalancePayable(po, dbStore.getPayments())).toBe(0);
  });

  /** 1 MT of the 10 MT received goes back before the vendor bills: a debit note of ₹70,800. */
  const returnOneTonne = (po: PurchaseOrder) =>
    dbStore.addPurchaseReturn(
      {
        return_number: 'RET-PRE-1',
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-12-07',
        reason: 'damaged',
        photos: [],
        lines: [],
        debit_note_amount: 70800,
        status: 'Raised',
        created_by_id: cast.assocYogesh.id,
        created_by_name: cast.assocYogesh.name,
      },
      cast.assocYogesh.name,
      'purchaser'
    );

  it('goods sent back before the bill come off once, whether the vendor bills them or leaves them out', () => {
    for (const vendorBills of ['what was kept', 'everything delivered'] as const) {
      memoryStorage.clear();
      dbStore.resetToDefaults();
      cast = buildCast();
      const start = screens();
      const po = raisePO('Issued', false);
      receiveDirect(po, 10); // ₹7,08,000 received
      returnOneTonne(po);
      expect(screens().dashboard - start.dashboard).toBe(0); // still not billed
      const queued = invoiceQueueFor(cast.yogesh, dbStore.getUsers(), dbStore.getPOs(), {
        grns: dbStore.getGRNs(),
        invoices: dbStore.getInvoices(),
        returns: dbStore.getPurchaseReturns(),
      }).find((r) => r.po.id === po.id)!;
      expect(queued.balanceToInvoice).toBe(637200); // the invoice screen offers what was kept

      invoice(po, 'JSPL/R1', vendorBills === 'what was kept' ? 637200 : 708000);
      const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
      const now = screens();
      expect(now.dashboard - start.dashboard, vendorBills).toBe(637200); // owed: the kept goods, once
      expect(now.paymentsDirector - start.paymentsDirector, vendorBills).toBe(637200);
      expect(task.amount_to_pay, vendorBills).toBe(637200); // and the task asks for the same
      expect(task.three_way_match.is_matched, vendorBills).toBe(true); // the bill net of what is still to come off matches the goods kept

      dbStore.approvePayment(task.id, 'Karan', 'director');
      dbStore.markPaymentPaid(task.id, 600000, 'NEFT/RTGS', 'UTR-R1', '', true, 'Alok');
      expect(screens().dashboard - start.dashboard, vendorBills).toBe(37200);
      expect(dbStore.getInvoices().find((i) => i.po_id === po.id)?.status, vendorBills).toBe('Partially Paid');
      dbStore.markPaymentPaid(task.id, 37200, 'NEFT/RTGS', 'UTR-R2', '', false, 'Alok');
      expect(screens().dashboard - start.dashboard, vendorBills).toBe(0);
      expect(dbStore.getInvoices().find((i) => i.po_id === po.id)?.status, vendorBills).toBe('Paid');
    }
  });

  it('a site engineer told of a payment opens Requirements (they cannot open Payments); everyone else opens Payments', () => {
    const po = raisePO('Issued', false);
    receiveDirect(po, 10);
    invoice(po, 'JSPL/E9', 708000);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(payment.id, 'Karan', 'director');
    const r = sent(() => dbStore.markPaymentPaid(payment.id, 708000, 'NEFT/RTGS', 'UTR-E9', '', false, 'Alok'));
    const note = r.notes.find((n) => shouldDeliverNotification(n, cast.engA))!;
    expect(notificationTab(note, 'site_engineer')).toBe('requirements');
    expect(notificationTab(note, 'director')).toBe('payments');
    expect(r.to).not.toContain('engB'); // another site's engineer is not told
  });
});

describe('tapping a notice opens the record it is about', () => {
  /** What the given person's tap opens, with the records their own phone holds. */
  const tap = (note: NotificationRecord, user: UserProfile, holdsPayments = true) =>
    notificationTarget(
      { type: note.type, title: note.title, entityId: note.entity_id, poId: note.po_id, requirementId: note.requirement_id },
      user.role,
      { pos: dbStore.getPOs(), payments: holdsPayments ? dbStore.getPayments() : [], invoices: dbStore.getInvoices() }
    );

  it('a PO sent for approval opens that PO (listed under Approve PO)', () => {
    const s = sent(() => raisePO('Pending Approval'));
    const note = s.notes.find((n) => n.type === 'PO_SUBMITTED')!;
    const target = tap(note, cast.yogesh);
    expect(target).toMatchObject({ tab: 'pos', poId: note.entity_id });
    expect(dbStore.getPOs().find((p) => p.id === target.poId)?.status).toBe('Pending Approval');
  });

  it('receiving at site opens that PO or challan on the GRN tab; a refused challan opens it on the Challan tab', () => {
    const direct = raisePO('Issued', false);
    const receiveNote = dbStore.getNotifications().find((n) => n.type === 'RECEIVE_AT_SITE' && n.entity_id === direct.id)!;
    expect(tap(receiveNote, cast.engA)).toEqual({ tab: 'grn', receiveItemId: direct.id });

    const po = raisePO('Issued', true);
    let challanId = '';
    const dispatched = sent(() => {
      challanId = dispatch(po, 10).id;
    });
    expect(tap(dispatched.notes.find((n) => n.title.startsWith('Challan dispatched'))!, cast.engA)).toEqual({ tab: 'grn', receiveItemId: challanId });

    const refused = sent(() => dbStore.rejectChallan(challanId, { reason: 'Wrong grade', rejectedById: cast.engA.id, rejectedByName: cast.engA.name }));
    expect(tap(refused.notes.find((n) => n.title.startsWith('Challan rejected'))!, cast.assocYogesh)).toEqual({ tab: 'challan', challanId });
  });

  it('a payment made opens the requirement it paid for on the site engineer\'s phone, which holds no payments', () => {
    const po = raisePO('Issued', false);
    receiveDirect(po, 10);
    invoice(po, 'JSPL/T1', 708000);
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    const paid = sent(() => dbStore.markPaymentPaid(task.id, 708000, 'NEFT/RTGS', 'UTR-T1', '', false, 'Alok'));
    const siteNote = paid.notes.find((n) => shouldDeliverNotification(n, cast.engA))!;
    expect(siteNote).toMatchObject({ entity_id: task.id, po_id: po.id, requirement_id: po.requirement_id });
    expect(tap(siteNote, cast.engA, false)).toEqual({ tab: 'requirements', requirementId: po.requirement_id });
    expect(tap(paid.notes.find((n) => shouldDeliverNotification(n, cast.director))!, cast.director)).toEqual({ tab: 'payments', paymentId: task.id });
  });

  it('an invoice logged with no payment task left to bill opens the PO\'s payment task', () => {
    const po = raisePO('Issued', false);
    receiveDirect(po, 10);
    invoice(po, 'JSPL/T2', 708000);
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    const second = sent(() => invoice(po, 'JSPL/T3', 1000)); // nothing left unbilled: the notice names the invoice
    const note = second.notes.find((n) => n.type === 'PAYMENT_READY')!;
    expect(note.entity_id).toMatch(/^INV-/);
    expect(tap(note, cast.yogesh)).toEqual({ tab: 'payments', paymentId: task.id });
  });
});

describe('notices for a site reach only the people at that site', () => {
  const headOffice = () => {
    const site = dbStore.getSites().find((s) => s.id === 'site-head-office')!;
    return { id: site.id, name: site.name, address: site.address, incharge_name: site.incharge_name, incharge_phone: site.incharge_phone };
  };

  it('a site with no engineer: the Director, who may receive anywhere, is told to receive; no other site\'s engineer is', () => {
    const roaming = addApprovedUser({ name: 'Engineer No Site', phone: '9100000006', role: 'site_engineer', pin: '1111' });
    const others = [cast.engA, cast.engB, cast.ramesh, roaming];

    let directPO!: PurchaseOrder;
    const direct = sent(() => {
      directPO = raisePO('Issued', false, headOffice());
    });
    const receiveNotes = direct.notes.filter((n) => n.type === 'RECEIVE_AT_SITE');
    expect(receiveNotes).toHaveLength(1);
    expect(shouldDeliverNotification(receiveNotes[0], cast.director)).toBe(true);
    for (const engineer of others) expect(shouldDeliverNotification(receiveNotes[0], engineer)).toBe(false);
    expect(notificationTab(receiveNotes[0], 'director')).toBe('grn');

    const po = raisePO('Issued', true, headOffice());
    const dispatched = sent(() => dispatch(po, 10));
    const note = dispatched.notes.find((n) => n.title.startsWith('Challan dispatched'))!;
    expect(shouldDeliverNotification(note, cast.director)).toBe(true);
    for (const engineer of others) expect(shouldDeliverNotification(note, engineer)).toBe(false);
    expect(notificationTab(note, 'director')).toBe('grn');

    receiveDirect(directPO, 10, cast.director); // the Director receives at Head Office
    invoice(directPO, 'HO/1', 708000);
    const task = dbStore.getPayments().find((p) => p.po_id === directPO.id)!;
    dbStore.approvePayment(task.id, 'Karan', 'director');
    const paid = sent(() => dbStore.markPaymentPaid(task.id, 708000, 'NEFT/RTGS', 'UTR-HO', '', false, 'Alok'));
    for (const engineer of others) {
      expect(paid.notes.some((n) => shouldDeliverNotification(n, engineer))).toBe(false); // amounts stay with the people paying
    }
  });

  it('an engineer with no site assigned gets no site\'s notices', () => {
    const roaming = addApprovedUser({ name: 'Engineer No Site', phone: '9100000006', role: 'site_engineer', pin: '1111' });
    const s = sent(() => raisePO('Issued', false));
    expect(s.notes.some((n) => shouldDeliverNotification(n, roaming))).toBe(false);
    expect(s.notes.some((n) => shouldDeliverNotification(n, cast.engA))).toBe(true);
  });
});

describe('receiving with one PDF of the documents, or none with a reason', () => {
  const receiveWith = (challanId: string, proof: Record<string, unknown>) =>
    dbStore.receiveChallan(challanId, {
      lines: dbStore.getChallanById(challanId)!.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site })),
      attachments: {},
      ...proof,
      receivedById: cast.engA.id,
      receivedByName: cast.engA.name,
    });
  const audit = (action: string) => dbStore.getAuditLogs().filter((a) => a.action === action);

  it('one PDF of the documents is kept on the receipt and its payment, with no audit entry as it is the usual way', () => {
    const po = raisePO('Issued');
    const challan = dispatch(po);
    const file = '/api/files/grn-evidence/2026-12/documents.pdf';
    const { grns } = receiveWith(challan.id, { proof: 'one_file', documentsFile: file });
    expect(grns[0]).toMatchObject({ receipt_proof: 'one_file', documents_file: file, attachments: {} });
    expect(dbStore.getPayments().find((p) => p.po_id === po.id)!.bill_photo_url).toBe(file);
    expect(audit('RECEIVED_WITH_ONE_FILE')).toEqual([]);
    expect(audit('RECEIVED_WITHOUT_PHOTO')).toEqual([]);
  });

  it('cannot be saved without the PDF while the Director requires it, even with a reason (nor, from an older phone, without the separate photos)', () => {
    const challan = dispatch(raisePO('Issued'));
    expect(() => receiveWith(challan.id, {})).toThrow(/required photos/);
    expect(() => receiveWith(challan.id, { proof: 'one_file' })).toThrow(/one PDF/);
    // "Required means required" (QA 1112, C5): a reason does not stand in for the document
    expect(() => receiveWith(challan.id, { proof: 'none', noPhotoReason: 'Driver had no bill copy' })).toThrow(/The Director requires the receipt document/);
    const direct = raisePO('Issued', false);
    expect(() =>
      dbStore.receivePODirect(direct.id, {
        vehicleNumber: 'CG07LY4441',
        lines: [{ line_id: 'steel', qty_received: 10 }],
        attachments: {},
        proof: 'none',
        noPhotoReason: 'Camera not working at site',
        receivedById: cast.engA.id,
        receivedByName: cast.engA.name,
      })
    ).toThrow(/The Director requires the receipt document/);
    expect(dbStore.getChallanById(challan.id)!.status).toBe('Dispatched');
    expect(audit('RECEIVED_WITHOUT_PHOTO')).toEqual([]);
  });

  it('with the document optional, no document needs a reason of a few words', () => {
    dbStore.setGrnPhotosRequired(false, cast.director);
    const challan = dispatch(raisePO('Issued'));
    expect(() => receiveWith(challan.id, { proof: 'none' })).toThrow(/why there is no document/);
    expect(() => receiveWith(challan.id, { proof: 'none', noPhotoReason: ' na ' })).toThrow(/why there is no document/);
    expect(dbStore.getChallanById(challan.id)!.status).toBe('Dispatched');
  });

  it('no photo: the reason is recorded in the audit log, kept on the payment, and put to the Director with the invoice', () => {
    dbStore.setGrnPhotosRequired(false, cast.director);
    const po = raisePO('Issued');
    const challan = dispatch(po);
    const { grns } = receiveWith(challan.id, { proof: 'none', noPhotoReason: 'Driver had no bill copy' });
    expect(grns[0]).toMatchObject({ receipt_proof: 'none', no_photo_reason: 'Driver had no bill copy', attachments: {} });
    const [logged] = audit('RECEIVED_WITHOUT_PHOTO');
    expect(logged.actor_name).toBe(cast.engA.name);
    expect(logged.comment).toContain('Driver had no bill copy');
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(payment.receipt_without_photo).toBe('Driver had no bill copy');
    const told = sent(() => invoice(po, 'JSPL/NP', 708000));
    expect(told.notes.find((n) => n.title.startsWith('Approve payment'))!.message).toContain('without documents: Driver had no bill copy');
  });

  it('a PO without a challan can be received without photos too, with the document optional', () => {
    dbStore.setGrnPhotosRequired(false, cast.director);
    const po = raisePO('Issued', false);
    const grns = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'steel', qty_received: 10 }],
      attachments: {},
      proof: 'none',
      noPhotoReason: 'Camera not working at site',
      receivedById: cast.engA.id,
      receivedByName: cast.engA.name,
    });
    expect(grns[0].no_photo_reason).toBe('Camera not working at site');
    expect(audit('RECEIVED_WITHOUT_PHOTO')).toHaveLength(1);
  });

  it("the Director's switch makes the PDF optional, for challans and POs without one", () => {
    expect(dbStore.getAppSettings().grn_photos_required).toBe(true);
    for (const someone of [cast.engA, cast.yogesh]) {
      expect(() => dbStore.setGrnPhotosRequired(false, someone)).toThrow(/Only the Director/);
    }
    dbStore.setGrnPhotosRequired(false, cast.director);

    const po = raisePO('Issued');
    const { grns } = receiveWith(dispatch(po).id, { proof: 'one_file' });
    expect(grns[0]).toMatchObject({ receipt_proof: 'one_file', attachments: {} });
    expect(grns[0].documents_file).toBeUndefined();
    expect(dbStore.getPayments().find((p) => p.po_id === po.id)!.receipt_without_photo).toBeUndefined();
    const direct = dbStore.receivePODirect(raisePO('Issued', false).id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'steel', qty_received: 10 }],
      attachments: {},
      proof: 'one_file',
      receivedById: cast.engA.id,
      receivedByName: cast.engA.name,
    });
    expect(direct).toHaveLength(1);

    // Turned on again, the PDF is needed again
    dbStore.setGrnPhotosRequired(true, cast.director);
    expect(() => receiveWith(dispatch(raisePO('Issued')).id, { proof: 'one_file' })).toThrow(/one PDF/);
  });

  it('a receipt goes to the Invoice tab only; the Payments tab lists it once its invoice is logged', () => {
    const po = raisePO('Issued');
    const ledger = () =>
      paymentsLedgerRows(dbStore.getPayments(), dbStore.getAdvancePayments()).filter((r) => r.kind === 'bill' && r.payment.po_id === po.id);
    const received = sent(() => receive(dispatch(po).id));
    // The purchase team is asked for the invoice, and the notice opens the Invoice tab
    const asked = received.notes.find((n) => n.type === 'INVOICE_DUE')!;
    expect(notificationTab(asked, 'purchaser')).toBe('invoice');
    expect(received.notes.map((n) => n.type)).not.toContain('PAYMENT_DUE');
    expect(ledger()).toEqual([]);

    const logged = sent(() => invoice(po, 'JSPL/LEDGER', 708000));
    expect(ledger()).toHaveLength(1);
    expect(logged.notes.map((n) => notificationTab(n, 'director'))).toEqual(expect.arrayContaining(['payments']));
  });

  it('payment still needs the receipt: an invoice alone raises no payment task', () => {
    const po = raisePO('Issued');
    invoice(po, 'JSPL/ONLY', 708000);
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toEqual([]);
  });
});

describe('an advance on a PO: asked for by the purchase team, approved by the Director, then paid', () => {
  const as = (who: UserProfile) => ({ id: who.id, name: who.name, role: who.role });
  const owed = () => creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments('all') }).total;

  it('is asked for as an amount or a percentage, and the Director is asked to approve it', () => {
    const po = raisePO('Issued');
    const r = sent(() => dbStore.requestPOAdvance(po.id, { percent: 20, notes: 'Booking advance' }, as(cast.assocYogesh)));
    const [advance] = dbStore.getAdvancesForPO(po.id);
    expect(advance).toMatchObject({ amount: 141600, percent_of_po: 20, status: 'Requested', po_number: po.po_number, utr_reference: '' });
    expect(r.to).toEqual(['director']);
    expect(r.notes[0].title).toBe(`Approve advance: ${po.po_number}`);
    // Tapping it opens that PO, where the advance is approved
    expect(notificationTarget({ ...r.notes[0], entityId: r.notes[0].entity_id, poId: r.notes[0].po_id }, 'director', { pos: dbStore.getPOs(), payments: [], invoices: [] })).toEqual({ tab: 'pos', poId: po.id });
    // Not yet paid: nothing comes off the PO
    expect(dbStore.getPOs().find((p) => p.id === po.id)!.advance_amount_paid).toBe(0);
  });

  it('cannot be asked for beyond the PO value, twice at once, by a Site Engineer, or once the goods are all in', () => {
    const po = raisePO('Issued');
    expect(() => dbStore.requestPOAdvance(po.id, { amount: 708001 }, as(cast.assocYogesh))).toThrow(/more than its value/);
    expect(() => dbStore.requestPOAdvance(po.id, { amount: 0 }, as(cast.assocYogesh))).toThrow(/amount/);
    expect(() => dbStore.requestPOAdvance(po.id, { percent: 120 }, as(cast.assocYogesh))).toThrow(/percentage/);
    expect(() => dbStore.requestPOAdvance(po.id, { amount: 1000 }, as(cast.engA))).toThrow(/purchase team/);
    dbStore.requestPOAdvance(po.id, { amount: 100000 }, as(cast.assocYogesh));
    expect(() => dbStore.requestPOAdvance(po.id, { amount: 1000 }, as(cast.assocYogesh))).toThrow(/already has an advance waiting/);
    const received = raisePO('Issued');
    receive(dispatch(received).id);
    expect(() => dbStore.requestPOAdvance(received.id, { amount: 1000 }, as(cast.assocYogesh))).toThrow(/fully received/);
  });

  it('only the Director approves or rejects it, and it is paid only once approved, with its UTR', () => {
    const po = raisePO('Issued');
    const advance = dbStore.requestPOAdvance(po.id, { amount: 100000 }, as(cast.assocYogesh));
    const pay = () => dbStore.payPOAdvance(advance.id, { payment_mode: 'NEFT/RTGS', utr_reference: 'UTR-ADV-1' }, as(cast.assocYogesh));
    expect(pay).toThrow(/waiting for the Director/);
    expect(() => dbStore.approvePOAdvance(advance.id, as(cast.yogesh))).toThrow(/Only the Director/);
    const approved = sent(() => dbStore.approvePOAdvance(advance.id, as(cast.director)));
    expect(approved.to).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(() => dbStore.payPOAdvance(advance.id, { payment_mode: 'NEFT/RTGS', utr_reference: ' ' }, as(cast.assocYogesh))).toThrow(/UTR/);
    const paid = sent(pay);
    expect(paid.to).toEqual(['director']);
    expect(dbStore.getAdvancesForPO(po.id)[0]).toMatchObject({ status: 'Paid', utr_reference: 'UTR-ADV-1', paid_by: cast.assocYogesh.name });
    expect(dbStore.getPOs().find((p) => p.id === po.id)).toMatchObject({ advance_amount_paid: 100000, balance_payable: 608000 });
    const trail = dbStore.getAuditLogs('advance_payment', advance.id).map((a) => a.action);
    expect(trail).toEqual(expect.arrayContaining(['ADVANCE_REQUESTED', 'APPROVED', 'PAID']));
  });

  it('shows on the Payments tab once approved, to pay there, then as paid; its notices open it there', () => {
    const po = raisePO('Issued');
    const advance = dbStore.requestPOAdvance(po.id, { amount: 100000 }, as(cast.assocYogesh));
    const row = () =>
      paymentsLedgerRows(dbStore.getPayments(), dbStore.getAdvancePayments()).find((r) => r.kind === 'advance' && r.id === advance.id);
    const target = (n: NotificationRecord, role: UserProfile['role']) =>
      notificationTarget({ ...n, entityId: n.entity_id, poId: n.po_id }, role, { pos: dbStore.getPOs(), payments: [], invoices: [] });
    // Waiting for the Director: on the PO only
    expect(row()).toBeUndefined();

    const approved = sent(() => dbStore.approvePOAdvance(advance.id, as(cast.director)));
    expect(row()).toMatchObject({ kind: 'advance', advance: { status: 'Approved' } });
    expect(target(approved.notes[0], 'purchaser')).toEqual({ tab: 'payments', paymentId: advance.id });

    const paid = sent(() => dbStore.payPOAdvance(advance.id, { payment_mode: 'UPI', utr_reference: 'UTR-ADV-9' }, as(cast.assocYogesh)));
    expect(row()).toMatchObject({ kind: 'advance', advance: { status: 'Paid', utr_reference: 'UTR-ADV-9' } });
    expect(target(paid.notes[0], 'director')).toEqual({ tab: 'payments', paymentId: advance.id });
  });

  it('a rejected advance needs a reason, tells whoever asked, and frees the PO for another', () => {
    const po = raisePO('Issued');
    const advance = dbStore.requestPOAdvance(po.id, { amount: 100000 }, as(cast.alok));
    expect(() => dbStore.rejectPOAdvance(advance.id, '  ', as(cast.director))).toThrow(/why/);
    const r = sent(() => dbStore.rejectPOAdvance(advance.id, 'Vendor has 30 days credit', as(cast.director)));
    // Alok reports to no head: he is told directly, besides the Steel team
    expect(r.to).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(() => dbStore.requestPOAdvance(po.id, { amount: 50000 }, as(cast.alok))).not.toThrow();
  });

  it('before any invoice, an advance is not a creditor; with the bill, it comes off what is owed and off the final payment', () => {
    const start = owed();
    const po = raisePO('Issued');
    const advance = dbStore.requestPOAdvance(po.id, { amount: 200000 }, as(cast.assocYogesh));
    dbStore.approvePOAdvance(advance.id, as(cast.director));
    dbStore.payPOAdvance(advance.id, { payment_mode: 'NEFT/RTGS', utr_reference: 'UTR-ADV-2' }, as(cast.assocYogesh));
    expect(owed() - start).toBe(0);

    receive(dispatch(po).id);
    const task = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(task).toMatchObject({ advance_adjusted: 200000, amount_to_pay: 508000 });
    expect(owed() - start).toBe(0); // no bill yet
    invoice(po, 'JSPL/ADV', 708000);
    expect(owed() - start).toBe(508000);
    dbStore.approvePayment(task.id, 'Karan', 'director');
    dbStore.markPaymentPaid(task.id, 508000, 'NEFT/RTGS', 'UTR-FINAL', '', false, 'Alok');
    expect(owed() - start).toBe(0);
  });

  it('paid after the goods arrived, it comes off the payment task they raised', () => {
    const po = raisePO('Issued');
    receive(dispatch(po, 4).id); // 4 MT: ₹2,83,200
    const advance = dbStore.requestPOAdvance(po.id, { amount: 300000 }, as(cast.assocYogesh));
    dbStore.approvePOAdvance(advance.id, as(cast.director));
    dbStore.payPOAdvance(advance.id, { payment_mode: 'NEFT/RTGS', utr_reference: 'UTR-ADV-3' }, as(cast.assocYogesh));
    const first = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(first).toMatchObject({ advance_adjusted: 283200, amount_to_pay: 0 });
    // The rest of the advance (₹16,800) comes off the next lot
    receive(dispatch(po, 6).id); // 6 MT: ₹4,24,800
    const second = dbStore.getPayments().filter((p) => p.po_id === po.id).find((p) => p.id !== first.id)!;
    expect(second).toMatchObject({ advance_adjusted: 16800, amount_to_pay: 408000 });
  });
});

/*
 * Item 42 of the client's list (C5): approving a request must reach the PO side, and issuing a PO the Challan side.
 * Nobody is told what they just did themselves.
 */
describe('the PO side is told of an approval, and the Challan side of a PO', () => {
  it('a requirement the Director approves reaches the Purchase Head and their associates', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director'));
    expect(r.toFor('Requirement Approved')).toEqual(['alok', 'assocYogesh', 'yogesh']);
    expect(r.toFor('Your requirement')).toEqual(['engA']);
  });

  it('a requirement the Purchase Head approves reaches their associates, not the head who approved it', () => {
    const req = raiseRequirement('Steel');
    const r = sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(r.toFor('Requirement Approved')).toEqual(['alok', 'assocYogesh']);
  });

  it('a PO that takes a challan tells the purchase team a challan is due, except whoever issued it', () => {
    const r = sent(() => raisePO('Issued', true));
    expect(r.toFor('Challan due')).toEqual(['alok', 'yogesh']);
    expect(r.toFor('PO issued')).toEqual(['engA']);
    const note = r.notes.find((n) => n.title.startsWith('Challan due'))!;
    expect(note.type).toBe('CHALLAN_DUE');
    // Tapping it opens the Challan tab on that PO
    expect(notificationTarget({ type: note.type, title: note.title, entityId: note.entity_id, poId: note.po_id }, 'purchase_head', { pos: dbStore.getPOs(), payments: [], invoices: [] })).toEqual({
      tab: 'challan',
      challanId: note.entity_id,
    });
  });

  it('a PO with no challan asks for no challan', () => {
    const r = sent(() => raisePO('Issued', false));
    expect(r.toFor('Challan due')).toEqual([]);
    expect(r.toFor('Receive at site')).toEqual(['engA']);
  });
});
