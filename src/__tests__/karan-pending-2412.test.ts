import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { deliveriesToReceive, getTabBadges } from '@/lib/badges';
import { dbStore } from '@/lib/db-store';
import { materialPurchases, materialVendors } from '@/lib/material-purchases';
import { buildPurchaseRows } from '@/lib/purchase-trail';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { vehicleRest } from '@/lib/stock-issue';
import { TD_PERSON_ID, TD_PERSON_NAME, mayOrderWithoutRequirement } from '@/lib/transport-dept';
import { dateKeyDaysFromToday } from '@/lib/utils';
import type { PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Karan's asks that were still partly built on 24 Dec. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const today = dateKeyDaysFromToday(0);

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('GRN count: the owner counts the deliveries the sites count', () => {
  const user = (role: string, sites?: string[]) => ({ id: `u-${role}-${sites?.[0] ?? ''}`, name: role, role, assigned_site_ids: sites }) as unknown as UserProfile;
  const siteA = user('site_engineer', ['site-a']);
  const siteB = user('site_engineer', ['site-b']);
  const director = user('director');
  const line = [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }];
  const data = {
    requirements: [],
    payments: [],
    users: [siteA, siteB, director],
    challans: [
      { id: 'c1', status: 'Dispatched', site_to_id: 'site-a' },
      // One vehicle, two POs: one delivery
      { id: 'c2', status: 'Dispatched', site_to_id: 'site-b', challan_group_id: 'g' },
      { id: 'c3', status: 'Dispatched', site_to_id: 'site-b', challan_group_id: 'g' },
      { id: 'c4', status: 'Received', site_to_id: 'site-a' },
    ],
    pos: [{ id: 'po1', status: 'Issued', site_id: 'site-a', challan_required: false, items: line }],
    grns: [],
  } as unknown as Parameters<typeof getTabBadges>[1];

  it('is the sites added together, a merged challan once', () => {
    expect([siteA, siteB, director].map((u) => getTabBadges(u, data).grn)).toEqual([2, 1, 3]);
  });

  it('leaves the receipts to verify out of the Director’s number, and keeps them for the purchase team', () => {
    expect(getTabBadges(director, { ...data, toVerify: 4 }).grn).toBe(3);
    expect(getTabBadges(user('purchaser'), { ...data, toVerify: 4 }).grn).toBe(4);
  });

  it('stops waiting for what the site closed short', () => {
    const closed = { ...data.pos[0], short_closures: [{ po_line_id: 'l', item_name: 'Steel', qty: 10 }] } as unknown as PurchaseOrder;
    expect(deliveriesToReceive(siteA, data)).toBe(2);
    expect(deliveriesToReceive(siteA, { ...data, pos: [closed] })).toBe(1);
  });
});

describe('general items in Issue from stock', () => {
  const raise = (): SiteRequirement => {
    const req = dbStore.createRequirement({
      site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: '', categories: [],
      items: [
        { id: 'l0', category: 'Spare Parts', item_name: 'Tyre 10.00-20', quantity: 6, unit: 'Nos', for_vehicle_id: 'veh-x', for_vehicle_number: 'CG07LY4441' },
        { id: 'l1', category: 'Spare Parts', item_name: 'Cotton Waste', quantity: 5, unit: 'Kg' },
      ],
      input_mode: 'typed', priority: 'normal', required_by_date: dateKeyDaysFromToday(7),
      requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099',
      status: 'Submitted', purchase_person_id: TD_PERSON_ID, purchase_person_name: TD_PERSON_NAME,
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
    return dbStore.getRequirementById(req.id)!;
  };

  it('go out on a fleet vehicle without being counted as its cost, and the rest of them names no vehicle', () => {
    const truck = dbStore.addVehicle({ number: 'CG07LY4441' }, karan);
    dbStore.addOpeningStock({ itemName: 'Cotton Waste', unit: 'Kg', qty: 9, rate: 80, date: dateKeyDaysFromToday(-3), group: 'T.D' }, karan);
    const req = raise();
    const issue = (qty: number, general?: boolean) =>
      dbStore.issueFromStock({ requirementId: req.id, lines: [{ itemName: 'Cotton Waste', unit: 'Kg', qty }], vehicleNumber: 'CG07LY4441', date: today, general }, karan);

    expect(issue(3, true)).toMatchObject({ general_items: true, vehicle_number: 'CG-07-LY-4441' });
    expect(dbStore.getVehicleHistory(truck.id)).toEqual([]);
    expect(vehicleRest(req, dbStore.getServing(req), null)).toEqual([{ item_name: 'Cotton Waste', unit: 'Kg', quantity: 2 }]);
    // As before: a challan that says nothing about whom it is for counts for the vehicle that took it
    issue(1);
    expect(dbStore.getVehicleHistory(truck.id)).toHaveLength(1);
  });
});

describe('the rate shown in Issue from stock', () => {
  it('is the last purchase, else the opening rate of the same store, else nothing', () => {
    dbStore.addOpeningStock({ itemName: 'Safety Cone', unit: 'Nos', qty: 21, rate: 110, date: dateKeyDaysFromToday(-3) }, karan);
    createTwoLinePO();
    const rates = dbStore.stockRates();
    expect(rates('Safety Cone', 'Nos', today)).toEqual({ rate: 110, from: 'Opening stock' });
    expect(rates('OPC 53 Cement', 'Bags', today)?.rate).toBe(400);
    expect(rates('Never bought', 'Nos', today)).toBeUndefined();
  });
});

describe('a PO without a requirement', () => {
  /** The fixture's PO, as typed on the form, for a material and with no requirement. */
  const entry = (over: Partial<PurchaseOrder> = {}) => {
    const { id: _id, po_number: _no, created_at: _at, updated_at: _up, ...po } = createTwoLinePO();
    return { ...po, requirement_id: '', without_requirement: true, created_by_id: karan.id, created_by_name: karan.name, ...over };
  };

  it('is raised by the Director for any material and goes to its site, spare parts too', () => {
    const items = entry().items.map((i) => ({ ...i, category: 'Spare Parts' }));
    const po = dbStore.createPO(entry({ items, material: 'Spare Parts' }), 'Karan', 'director');
    expect(po.without_requirement).toBe(true);
    expect(po.requirement_id).toBe('');
    expect(po.is_inhouse_store).toBeFalsy();
    expect(dbStore.getFinalChecklistStatus(po.id).has_requirement).toBe(true);
  });

  it('is refused for a purchaser, and when it names a requirement; the old rule stays for every other PO', () => {
    const count = dbStore.getPOs().length;
    const attempts = [
      { over: { created_by_id: 'user-pur-1' }, reason: /Only the Director/ },
      { over: { requirement_id: 'REQ-1' }, reason: /cannot name one/ },
      { over: { without_requirement: undefined }, reason: /without an approved requirement/ },
    ];
    for (const { over, reason } of attempts) expect(() => dbStore.createPO(entry(over), 'x', 'purchaser')).toThrow(reason);
    // Only the fixtures' own POs were added
    expect(dbStore.getPOs()).toHaveLength(count + attempts.length);
  });

  it('is refused by the server too, unless the account has full rights', () => {
    const record = { ...entry(), id: 'po-x' } as unknown as Record<string, unknown>;
    const buyer = { id: 'user-pur-1', name: 'P', phone: '9', role: 'purchaser' } as PublicUser;
    const write = (u: PublicUser) => authorizeWrite(u, { collection: 'siteprocure_pos', record }, null as never);
    expect(write(buyer)).toMatchObject({ ok: false });
    expect(write({ ...karan, phone: '8' } as PublicUser).ok).toBe(true);
    expect(mayOrderWithoutRequirement({ role: 'purchaser', full_rights: true })).toBe(true);
    expect(mayOrderWithoutRequirement({ role: 'site_engineer', full_rights: true })).toBe(false);
  });

  it('counts in the period of its PO date, not of the day it was typed in', () => {
    const old = { ...dbStore.createPO(entry(), 'Karan', 'director'), po_date: '2026-04-11' };
    const rows = buildPurchaseRows({
      requirements: [], pos: [old], challans: [], grns: [], invoices: [], payments: [],
    } as unknown as Parameters<typeof buildPurchaseRows>[0]);
    expect(rows[0].raisedAt.slice(0, 10)).toBe('2026-04-11');
  });
});

describe('past purchases and vendors of a material', () => {
  const po = (id: string, vendor: string, date: string, qty: number, rate: number, status = 'Issued') =>
    ({
      id, po_number: id, vendor_name: vendor, site_name: 'S', po_date: date, created_at: `${date}T05:00:00Z`, status,
      items: [
        { id: 'a', item_name: 'TMT 12mm', category: 'Steel', unit: 'MT', quantity: qty, rate },
        { id: 'b', item_name: 'OPC 53', category: 'Cement', unit: 'Bags', quantity: 5, rate: 400 },
      ],
    }) as unknown as PurchaseOrder;
  const pos = [
    po('PO-1', 'Real Ispat', '2026-11-02', 10, 50000),
    po('PO-2', 'Jain Trading', '2026-12-01', 4, 52000),
    po('PO-3', 'Real Ispat', '2026-12-10', 2, 51000),
    po('PO-4', 'Never issued', '2026-12-11', 9, 1, 'Pending Approval'),
    po('PO-5', 'Cancelled', '2026-12-12', 9, 1, 'Cancelled'),
  ];

  it('lists only that material’s lines, newest first, without POs not issued or cancelled', () => {
    expect(materialPurchases(pos, 'Steel').map((p) => [p.poNumber, p.amount])).toEqual([['PO-3', 102000], ['PO-2', 208000], ['PO-1', 500000]]);
  });

  it('adds up each vendor, the most bought from first, with the last rate', () => {
    expect(materialVendors(materialPurchases(pos, 'Steel'))).toMatchObject([
      { vendor: 'Real Ispat', orders: 2, amount: 602000, quantities: [{ unit: 'MT', qty: 12 }], lastDate: '2026-12-10', last: { rate: 51000 } },
      { vendor: 'Jain Trading', orders: 1, amount: 208000 },
    ]);
  });
});
