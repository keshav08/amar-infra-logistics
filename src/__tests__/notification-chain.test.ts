import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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
import { DIRECTOR_NOTICES } from '@/lib/notice-routing';
import { isRequirementVisibleToUser } from '@/lib/access-scope';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { notificationTab } from '@/lib/notification-links';
import type { NotificationRecord, PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { REQUIRED_PHOTOS } from './helpers/lifecycle-fixtures';
import { dateKeyDaysFromToday } from '@/lib/utils';

/*
 * The whole purchase, step by step, with the people on the live system: Karan (Owner/Director), Yogesh
 * (Purchase Head; the only head with an account), Alok (Purchase Associate, no head assigned) and Ramesh
 * (Site Engineer at OD-01). Each step must reach the people who act next, and nobody else.
 */
type Person = 'karan' | 'yogesh' | 'alok' | 'ramesh';
let people: Record<Person, UserProfile>;

function sent(action: () => unknown): { to: Person[]; notes: NotificationRecord[] } {
  const before = new Set(dbStore.getNotifications().map((n) => n.id));
  action();
  const notes = dbStore.getNotifications().filter((n) => !before.has(n.id));
  const to = (Object.keys(people) as Person[]).filter((p) => notes.some((n) => shouldDeliverNotification(n, people[p]))).sort();
  return { to, notes };
}

function raise(category: string): SiteRequirement {
  return dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: category,
    categories: [category],
    items: [],
    input_mode: 'photo',
    media_url: 'data:image/jpeg;base64,AAA',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
  });
}

function issuePO(req: SiteRequirement): PurchaseOrder {
  return dbStore.createPO(
    { ...issuePOData(req), created_by_id: 'user-purchaser', created_by_name: 'Alok Khandelwal' },
    'Alok Khandelwal',
    'purchaser'
  );
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  const users = dbStore.getUsers();
  const pick = (id: string) => users.find((u) => u.id === id)!;
  people = { karan: pick('user-karan'), yogesh: pick('user-yogesh'), alok: pick('user-purchaser'), ramesh: pick('user-engineer') };
});

describe('one purchase, requirement to payment', () => {
  it('notifies whoever acts next at every step', () => {
    let req!: SiteRequirement;
    expect(sent(() => (req = raise('Cement'))).to).toEqual(['yogesh']);

    expect(
      sent(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' })).to
    ).toEqual(['alok', 'ramesh']);

    let po!: PurchaseOrder;
    const issued = sent(() => (po = issuePO(req)));
    expect(issued.to).toEqual(['ramesh', 'yogesh']);
    // The head, who enters challans with their team, is told the challan is due (one notice, not "PO issued" too)
    expect(issued.notes.find((n) => n.type === 'CHALLAN_DUE')?.title).toBe(`Challan due: ${po.po_number}`);
    expect(issued.notes.some((n) => n.type === 'PO_ISSUED')).toBe(false);

    let challanId = '';
    expect(
      sent(() => {
        challanId = dbStore.addChallan(
          {
            challan_number: 'CH-1',
            po_id: po.id,
            po_number: po.po_number,
            requirement_id: req.id,
            vendor_id: po.vendor_id,
            vendor_name: po.vendor_name,
            site_from_id: 'shop-vendor',
            site_from_name: po.vendor_name,
            site_to_id: po.site_id,
            site_to_name: po.site_name,
            date: '2026-12-05',
            vehicle_number: 'CG-04-JB-8821',
            actual_qty: 100,
            lines: [{ id: 'cl-1', challan_id: '', po_line_id: 'cement', item_name: 'OPC 53 Cement', qty_received_shop: 100, qty_required_po: 100, qty_sent_site: 100, outstanding_qty: 0, stock_qty: 0 }],
            attachments: {},
            created_by_id: 'user-purchaser',
            created_by_name: 'Alok Khandelwal',
          },
          'Alok Khandelwal',
          'purchaser'
        ).id;
      }).to
    ).toEqual(['ramesh']);

    const received = sent(() =>
      dbStore.receiveChallan(challanId, {
        lines: [{ line_id: 'cl-1', qty_received: 100 }],
        attachments: REQUIRED_PHOTOS,
        receivedById: 'user-engineer',
        receivedByName: 'Ramesh Mohanty',
      })
    );
    // The purchase team is asked for the invoice, and the Director is told it is awaited; the payment stage waits for it
    expect(received.to).toEqual(['alok', 'karan', 'yogesh']);
    const toDirector = received.notes.filter((n) => shouldDeliverNotification(n, people.karan));
    expect(toDirector.map((n) => n.type)).toEqual(['INVOICE_DUE']);

    const invoice = sent(() =>
      dbStore.addInvoice(
        {
          invoice_number: 'INV-77',
          po_id: po.id,
          po_number: po.po_number,
          site_id: po.site_id,
          site_name: po.site_name,
          vendor_id: po.vendor_id,
          vendor_name: po.vendor_name,
          date: '2026-12-06',
          amount: 47200,
          status: 'Payment Ready',
          files: [],
          uploaded_by_id: 'user-purchaser',
          uploaded_by_name: 'Alok Khandelwal',
        },
        'Alok Khandelwal',
        'purchaser'
      )
    );
    // The Director approves the payment; the purchase team release it once approved
    expect(invoice.to).toEqual(['alok', 'karan', 'yogesh']);
    expect(invoice.notes.some((n) => n.type === 'INVOICE_LOGGED' && shouldDeliverNotification(n, people.karan))).toBe(true);

    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(sent(() => dbStore.approvePayment(payment.id, 'Karan', 'director')).to).toEqual(['alok', 'yogesh']);

    const paid = sent(() => dbStore.markPaymentPaid(payment.id, payment.amount_to_pay, 'NEFT/RTGS', 'UTR-9', '', false, 'Alok Khandelwal'));
    // Money sent: the Director, the purchase team and the site that asked for it
    expect(paid.to).toEqual(['alok', 'karan', 'ramesh', 'yogesh']);
    expect(paid.notes[0].title).toBe(`Payment made: ${po.po_number}`);
  });

  it('a requirement for a material whose Purchase Head has no account still reaches a Purchase Head', () => {
    // Diesel belongs to ARVIND SIR, who is not registered on the live system
    expect(dbStore.getResponsiblePurchaseHead('Diesel')).toBe('ARVIND SIR');
    expect(sent(() => raise('Diesel')).to).toEqual(['yogesh']);
  });

  it('a PO the Purchase Head issues themselves does not notify them about it', () => {
    const req = raise('Cement');
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    const { notes } = sent(() =>
      dbStore.createPO(
        { ...issuePOData(req), created_by_id: 'user-yogesh', created_by_name: 'Yogesh Sir' },
        'Yogesh Sir',
        'purchase_head'
      )
    );
    expect(notes.some((n) => n.type === 'PO_ISSUED')).toBe(false);
  });
});

/** A 100-bag cement PO against the requirement, issued straight away as the PO form does. */
function issuePOData(req: SiteRequirement) {
  const vendor = dbStore.getVendors()[0];
  return {
    requirement_id: req.id,
    site_id: req.site_id,
    site_name: req.site_name,
    site_address: 'Narbhangpur',
    site_incharge_name: 'Ravindra Ojha',
    site_incharge_mobile: '9000000000',
    vendor_id: vendor.id,
    vendor_name: vendor.name,
    vendor_gstin: vendor.gstin,
    vendor_phone: vendor.phone,
    vendor_address: vendor.address,
    items: [{ id: 'cement', item_name: 'OPC 53 Cement', category: 'Cement', specifications: '', unit: 'Bags', quantity: 100, rate: 400, gst_percent: 18, amount: 40000, freight_amount: 0 }],
    total_base_amount: 40000,
    total_tax_amount: 7200,
    total_freight: 0,
    grand_total: 47200,
    advance_amount_paid: 0,
    balance_payable: 47200,
    delivery_date: dateKeyDaysFromToday(10),
    terms_and_conditions: '30 days net',
    status: 'Issued' as const,
  };
}

describe("what the Director is told about, from one table", () => {
  afterEach(() => {
    dbStore.directorNoticeRouting = { ...DIRECTOR_NOTICES };
  });

  it('a new requirement goes only to its Purchase Head; the table can add the Director without other changes', () => {
    expect(DIRECTOR_NOTICES.newRequirement).toBe(false);
    expect(sent(() => raise('Cement')).to).toEqual(['yogesh']);

    dbStore.directorNoticeRouting = { ...DIRECTOR_NOTICES, newRequirement: true };
    const told = sent(() => raise('Cement'));
    expect(told.to).toEqual(['karan', 'yogesh']);
    expect(told.notes.every((n) => n.type === 'NEW_REQUIREMENT')).toBe(true);
  });

  it('a PO waiting for approval reaches the Director unless the table says otherwise', () => {
    const req = raise('Cement');
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    const raiseForApproval = () =>
      dbStore.createPO(
        { ...issuePOData(req), status: 'Pending Approval' as const, created_by_id: 'user-purchaser', created_by_name: 'Alok Khandelwal' },
        'Alok Khandelwal',
        'purchaser'
      );
    expect(sent(raiseForApproval).to).toContain('karan');

    dbStore.directorNoticeRouting = { ...DIRECTOR_NOTICES, poAwaitingApproval: false };
    expect(sent(raiseForApproval).to).not.toContain('karan');
  });

  it('whatever the table says, the Director can see every requirement', () => {
    const req = raise('Cement');
    expect(isRequirementVisibleToUser(req, people.karan, dbStore.getUsers())).toBe(true);
    const others = dbStore.getRequirements().filter((r) => !isRequirementVisibleToUser(r, people.karan, dbStore.getUsers()));
    expect(others).toEqual([]);
  });
});

describe('tapping a notification', () => {
  it('opens the screen where its reader acts on it', () => {
    expect(notificationTab({ type: 'NEW_REQUIREMENT', title: '' }, 'purchase_head')).toBe('requirements');
    expect(notificationTab({ type: 'REQUIREMENT_APPROVED', title: '' }, 'purchaser')).toBe('requirements');
    expect(notificationTab({ type: 'PO_ISSUED', title: '' }, 'purchase_head')).toBe('pos');
    expect(notificationTab({ type: 'GRN_CREATED', title: 'Challan dispatched: CH-1' }, 'site_engineer')).toBe('grn');
    expect(notificationTab({ type: 'GRN_CREATED', title: 'Challan received: CH-1' }, 'purchaser')).toBe('challan');
    expect(notificationTab({ type: 'INVOICE_LOGGED', title: '' }, 'director')).toBe('payments');
    expect(notificationTab({ type: 'PAYMENT_PAID', title: '' }, 'director')).toBe('payments');
    expect(notificationTab({ type: 'NEW_SITE_PROPOSAL', title: 'New Account Approval: Ravi' }, 'director')).toBe('users');
  });
});
