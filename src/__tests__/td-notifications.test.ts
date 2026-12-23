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
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { notificationTab } from '@/lib/notification-links';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import type { Challan, NotificationRecord, PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/**
 * Who hears what in the Transport Department flow (T.D note): notices about T.D's work reach T.D (or the Director while
 * T.D has nobody to take them), never the other purchase people, and nobody is told what they just did.
 */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const PHOTO = 'data:image/jpeg;base64,AAA';
const PHOTOS = { site_slip: PHOTO, bill: PHOTO, vehicle_photo_front: PHOTO };
let sandeep: UserProfile;

function raise(items: { name: string; qty: number }[], purchasePerson = { id: TD_PERSON_ID, name: TD_PERSON_NAME }): SiteRequirement {
  const req = dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: '',
    categories: [],
    items: items.map((it, i) => ({ id: `l${i}`, category: 'Spare Parts', item_name: it.name, quantity: it.qty, unit: 'Nos' })),
    input_mode: 'typed',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
    purchase_person_id: purchasePerson.id,
    purchase_person_name: purchasePerson.name,
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }, 'user-karan');
  return dbStore.getRequirementById(req.id)!;
}

function order(req: SiteRequirement, lines: { id: string; item: string; qty: number; rate: number }[], challanRequired = true): PurchaseOrder {
  const vendor = dbStore.getVendors()[0];
  const base = lines.reduce((sum, l) => sum + l.qty * l.rate, 0);
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: req.site_id,
      site_name: req.site_name,
      site_address: '',
      site_incharge_name: 'Ravindra',
      site_incharge_mobile: '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: lines.map((l) => ({ id: l.id, item_name: l.item, category: 'Spare Parts', specifications: '', unit: 'Nos', quantity: l.qty, rate: l.rate, gst_percent: 0, amount: l.qty * l.rate, freight_amount: 0 })),
      total_base_amount: base,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: base,
      advance_amount_paid: 0,
      balance_payable: base,
      delivery_date: dateKeyDaysFromToday(5),
      terms_and_conditions: '',
      status: 'Issued',
      challan_required: challanRequired,
      created_by_id: sandeep.id,
      created_by_name: sandeep.name,
    } as Parameters<typeof dbStore.createPO>[0],
    sandeep.name,
    'purchase_head'
  );
}

/** Receives a stock challan; a line short of what was sent says the rest will come (client 11 Dec, item 10b). */
const receive = (challan: Challan, qty: number[]) =>
  dbStore.receiveChallan(challan.id, {
    lines: challan.lines.map((l, i) => ({ line_id: l.id, qty_received: qty[i], ...(qty[i] < l.qty_sent_site ? { short_choice: 'more_to_come' as const } : {}) })),
    ...(challan.lines.some((l, i) => qty[i] < l.qty_sent_site) ? { remarks: 'One tyre stayed on the truck' } : {}),
    attachments: PHOTOS,
    receivedById: 'user-engineer',
    receivedByName: 'Ramesh Mohanty',
  });

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
  sandeep = dbStore.getUsers().find((u) => u.id === sandeep.id)!;
});



/** Who a notice reaches among the active accounts. */
const reach = (n: NotificationRecord) =>
  dbStore
    .getUsers()
    .filter((u) => (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at && shouldDeliverNotification(n, u))
    .map((u) => u.name)
    .sort();
let seen = 0;
/** The notices since the last call: title and who it reaches. */
function told(): { title: string; message: string; to: string[] }[] {
  const all = dbStore.getNotifications();
  const fresh = all.slice(0, all.length - seen).reverse();
  seen = all.length;
  return fresh.map((n) => ({ title: n.title, message: n.message, to: reach(n) }));
}
const toTD = (req: Partial<SiteRequirement> = {}) =>
  dbStore.createRequirement({
    site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: '', categories: [],
    items: [{ id: 'l0', category: 'Spare Parts', item_name: 'Tyre 10.00-20', quantity: 4, unit: 'Nos' }],
    input_mode: 'typed', priority: 'normal', required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
    status: 'Submitted', purchase_person_id: TD_PERSON_ID, purchase_person_name: TD_PERSON_NAME,
    ...req,
  });
const issue = (reqId: string, qty: number, by: Pick<UserProfile, 'id' | 'name' | 'role'>) =>
  dbStore.issueFromStock({ requirementId: reqId, lines: [{ itemName: 'Tyre 10.00-20', unit: 'Nos', qty }], vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0) }, by);

describe('T.D notices reach T.D, not the other purchase people (client note, checked 11 Dec)', () => {
  beforeEach(() => {
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    seen = dbStore.getNotifications().length;
  });

  it('case 1: received short and rejected stock challans tell T.D, with what went back to stock; Mark complete tells the site', () => {
    const req = raise([{ name: 'Tyre 10.00-20', qty: 4 }]);
    told();
    const ch = issue(req.id, 4, sandeep);
    expect(told()).toEqual([expect.objectContaining({ title: `Challan dispatched: ${ch.challan_number}`, to: ['Ramesh Mohanty'] })]);
    receive(ch, [3]);
    // Arrived short (client 11 Dec, item 10c): T.D, the requirement's purchase person, and the Director are told
    const short = {
      title: `Stock challan received short: ${ch.challan_number}`,
      message: `${ch.challan_number} from Head Office stock at OD-01 Narbhangpur Odisha arrived short. Tyre 10.00-20: due 4 Nos, arrived 3, short 1 (More will come later). Remark: "One tyre stayed on the truck" (Ramesh Mohanty).`,
    };
    expect(told()).toEqual([
      { ...short, to: ['Sandeep'] },
      { ...short, to: ['Karan'] },
      {
        title: `Stock challan received: ${ch.challan_number}`,
        message: 'OD-01 Narbhangpur Odisha received 3 Nos Tyre 10.00-20 (Ramesh Mohanty). 1 Nos Tyre 10.00-20 went back into Head Office stock.',
        to: ['Sandeep'],
      },
    ]);

    const second = raise([{ name: 'Tyre 10.00-20', qty: 2 }]);
    const ch2 = issue(second.id, 2, sandeep);
    told();
    dbStore.rejectChallan(ch2.id, { reason: 'Wrong size', rejectedById: 'user-engineer', rejectedByName: 'Ramesh Mohanty', actorRole: 'site_engineer' });
    expect(told()).toEqual([
      expect.objectContaining({ title: `Stock challan rejected: ${ch2.challan_number}`, message: expect.stringContaining('back in Head Office stock'), to: ['Sandeep'] }),
    ]);
    dbStore.markRequirementComplete(second.id, 'Site manages', sandeep);
    expect(told()).toEqual([expect.objectContaining({ title: `Requirement complete: ${second.id}`, to: ['Ramesh Mohanty'] })]);
    // Tapped, each opens where its reader acts on it
    expect(notificationTab({ type: 'GRN_CREATED', title: `Stock challan received: ${ch.challan_number}` }, 'purchase_head')).toBe('requirements');
    expect(notificationTab({ type: 'GRN_CREATED', title: `Stock challan rejected: ${ch2.challan_number}` }, 'director')).toBe('requirements');
    expect(notificationTab({ type: 'RECEIVE_AT_SITE', title: 'Receive at site: PO-1' }, 'purchaser')).toBe('grn');
  });

  it('case 2: "Challan due" on a T.D PO goes to the other T.D accounts, not to Yogesh or Alok', () => {
    const req = raise([{ name: 'Battery 12V', qty: 4 }]);
    told();
    order(req, [{ id: 'bat', item: 'Battery 12V', qty: 10, rate: 9000 }]);
    // Sandeep issued it and is the only T.D account: only the site hears
    expect(told().map((n) => n.to)).toEqual([['Ramesh Mohanty']]);

    const pinky = dbStore.registerUser({ name: 'Pinky', phone: '9826100022', role: 'purchaser', pin: '4822' });
    dbStore.approveUser(pinky.id, 'Karan', 'director');
    dbStore.setTransportSettings([{ userId: pinky.id, transport_department: true }], karan);
    const req2 = raise([{ name: 'Battery 12V', qty: 1 }]);
    told();
    const po = order(req2, [{ id: 'bat', item: 'Battery 12V', qty: 1, rate: 9000 }]);
    expect(told()).toContainEqual(expect.objectContaining({ title: `Challan due: ${po.po_number}`, to: ['Pinky'] }));
  });

  it("case 4: T.D's own requirement tells its raiser once, and T.D receives at Transport Dept", () => {
    const own = toTD({ site_id: 'site-transport', site_name: 'Transport Dept', requested_by_id: sandeep.id, requested_by_name: 'Sandeep', requested_by_phone: '9826100021' });
    expect(told()).toEqual([expect.objectContaining({ title: expect.stringMatching(/^Approve T.D requirement/), to: ['Karan'] })]);
    dbStore.updateRequirementStatus(own.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
    expect(told()).toEqual([expect.objectContaining({ title: `Your requirement ${own.id} was approved`, to: ['Sandeep'] })]);
    const po = order(dbStore.getRequirementById(own.id)!, [{ id: 'cp', item: 'Clutch plate', qty: 2, rate: 3500 }], false);
    expect(told()).toEqual([expect.objectContaining({ title: `Receive at site: ${po.po_number}`, to: ['Sandeep'] })]);
  });
});

describe('with nobody in T.D, the Director hears what T.D would (decision B)', () => {
  beforeEach(() => {
    dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: false, may_issue_from_stock: false }], karan);
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-2), group: 'T.D' }, karan);
    seen = dbStore.getNotifications().length;
  });

  it('is told of a new T.D requirement and of a short receipt, not of what he did himself', () => {
    const req = toTD();
    expect(told()).toEqual([expect.objectContaining({ title: expect.stringMatching(/^New Requirement/), to: ['Karan'] })]);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }, 'user-karan');
    expect(told().map((n) => n.to)).toEqual([['Ramesh Mohanty']]);
    const ch = issue(req.id, 4, karan);
    told();
    receive(ch, [4]);
    expect(told()).toEqual([expect.objectContaining({ title: `Stock challan received: ${ch.challan_number}`, to: ['Karan'] })]);
  });
});

it('a T.D with only an Associate: the Director is told of a new T.D requirement, since a Purchase Head approves it', () => {
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: false, may_issue_from_stock: false }, { userId: 'user-purchaser', transport_department: true }], karan);
  seen = dbStore.getNotifications().length;
  toTD();
  expect(told().map((n) => n.to)).toEqual([['Alok Khandelwal'], ['Karan']]);
});
