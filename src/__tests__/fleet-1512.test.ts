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
import { previewFleetImport, vehicleHistory, vehicleKey, vehicleTotal } from '@/lib/fleet';
import { vehicleWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import type { SiteRequirement, UserProfile, Vehicle } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import type { POLineItem } from '@/types';
import { line } from './helpers/lifecycle-fixtures';

/** Client 15 Dec, item 3: the fleet list, and material issued for one vehicle or several. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let sandeep: UserProfile;

function raise(): SiteRequirement {
  const req = dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: '',
    categories: [],
    items: [{ id: 'l0', category: 'Spare Parts', item_name: 'Tyre 10.00-20', quantity: 6, unit: 'Nos' }],
    input_mode: 'typed',
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
    purchase_person_id: TD_PERSON_ID,
    purchase_person_name: TD_PERSON_NAME,
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
  return dbStore.getRequirementById(req.id)!;
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  sandeep = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(sandeep.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: sandeep.id, transport_department: true, may_issue_from_stock: true }], karan);
  sandeep = dbStore.getUsers().find((u) => u.id === sandeep.id)!;
  dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-3), group: 'T.D' }, karan);
});

describe('the fleet list', () => {
  it('keeps one format and one record per number', () => {
    expect(vehicleKey('cg-07 ly 4441')).toBe('CG07LY4441');
    const v = dbStore.addVehicle({ number: 'cg-07-ly-4441', type: 'Hyva' }, karan);
    expect(v.number).toBe('CG07LY4441');
    expect(() => dbStore.addVehicle({ number: 'CG07LY4441' }, karan)).toThrow(/already/);
  });

  it('is the Director’s; T.D adds one only from an issue, marked to check; nobody else', () => {
    const yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
    expect(() => dbStore.addVehicle({ number: 'CG04JB8821' }, yogesh)).toThrow(/Director or the Transport Department/);
    expect(() => dbStore.addVehicle({ number: 'CG04JB8821' }, sandeep)).toThrow();
    const added = dbStore.addVehicle({ number: 'CG04JB8821', fromIssue: true }, sandeep);
    expect(added.added_from_issue).toBe(true);
    expect(() => dbStore.updateVehicle(added.id, { checked: true }, sandeep)).toThrow(/Director/);
    expect(dbStore.updateVehicle(added.id, { checked: true }, karan).added_from_issue).toBeUndefined();
    const td = sandeep as unknown as PublicUser;
    expect(vehicleWrite(td, { ...added, added_from_issue: true }, undefined).ok).toBe(true);
    expect(vehicleWrite(td, { ...added, added_from_issue: undefined }, undefined).ok).toBe(false);
    expect(vehicleWrite(td, { ...added }, { ...added }).ok).toBe(false);
    expect(vehicleWrite(yogesh as unknown as PublicUser, { ...added, added_from_issue: true }, undefined).ok).toBe(false);
  });

  it('imports a file: new numbers added, numbers in the list updated, never twice', () => {
    dbStore.addVehicle({ number: 'CG07LY4441', type: 'Tipper' }, karan);
    const file = 'Vehicle No,Type,Site\nCG-07-LY-4441,Hyva,OD-01 Narbhangpur Odisha\nCG04JB8821,JCB,\ncg04jb8821,JCB,\nNOT A NUMBER,Car,\n';
    const preview = dbStore.previewFleetImport(file);
    expect(preview.added.map((r) => r.number)).toEqual(['CG04JB8821']);
    expect(preview.updated.map((u) => u.row.number)).toEqual(['CG07LY4441']);
    expect(preview.unreadable).toHaveLength(2);
    expect(dbStore.importFleet(preview, karan, 'fleet.csv')).toEqual({ added: 1, updated: 1 });
    expect(dbStore.getVehicles().map((v) => `${v.number} ${v.type}`)).toEqual(['CG04JB8821 JCB', 'CG07LY4441 Hyva']);
    expect(previewFleetImport(file, dbStore.getVehicles()).added).toHaveLength(0);
    expect(() => dbStore.importFleet(preview, sandeep)).toThrow(/Director/);
  });
});

describe('issuing for vehicles', () => {
  let a: Vehicle;
  let b: Vehicle;
  beforeEach(() => {
    a = dbStore.addVehicle({ number: 'CG07LY4441', type: 'Hyva' }, karan);
    b = dbStore.addVehicle({ number: 'CG04JB8821', type: 'JCB' }, karan);
  });

  it('puts the vehicle on each line, and each vehicle’s page lists what went to it', () => {
    const req = raise();
    const challan = dbStore.issueFromStock(
      {
        requirementId: req.id,
        lines: [{ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 2, forVehicleId: a.id }],
        vehicleNumber: 'CG07LY4441',
        date: dateKeyDaysFromToday(0),
      },
      sandeep
    );
    expect(challan.lines[0].for_vehicle_number).toBe('CG07LY4441');
    expect(dbStore.getVehicleHistory(a.id).map((h) => `${h.kind} ${h.qty}`)).toEqual(['Issue from stock 2']);
    expect(dbStore.getVehicleHistory(b.id)).toEqual([]);
    expect(generateDeliveryChallanPDF(challan).getNumberOfPages()).toBe(1);
  });

  it('refuses a vehicle not in the list', () => {
    const req = raise();
    expect(() =>
      dbStore.issueFromStock(
        { requirementId: req.id, lines: [{ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 1, forVehicleId: 'VEH-nope' }], vehicleNumber: 'CG07LY4441', date: dateKeyDaysFromToday(0) },
        sandeep
      )
    ).toThrow(/not in the fleet list/);
  });

  it('shows older stock challans and diesel POs whose typed number matches, rewriting nothing', () => {
    const rows = vehicleHistory(
      a,
      [{ id: 'c1', challan_number: 'CHAL/HO/1/1', stock_issue: true, vehicle_number: 'CG-07-LY-4441', date: '2026-12-01', created_at: '', created_by_name: 'T.D', lines: [{ item_name: 'Tube', qty_sent_site: 3 }] } as never],
      [{ id: 'p1', po_number: 'PO-9', vehicle_number: 'CG 07 LY 4441', status: 'Issued', po_date: '2026-12-02', created_at: '', items: [{ item_name: 'Diesel (HSD)', quantity: 100, unit: 'Ltr', rate: 92 }] } as never]
    );
    expect(rows.map((r) => `${r.kind} ${r.item}`)).toEqual(['Diesel PO Diesel (HSD)', 'Issue from stock Tube']);
  });
});

/** A PO at the T.D site's requirement, with the given lines and vehicle. */
function dieselPO(items: POLineItem[], vehicleNumber?: string) {
  const vendor = dbStore.getVendors()[0];
  const req = raise();
  const total = items.reduce((sum, it) => sum + it.amount, 0);
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: req.site_id,
      site_name: req.site_name,
      site_address: 'Odisha',
      site_incharge_name: 'Store keeper',
      site_incharge_mobile: '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items,
      total_base_amount: total,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: total,
      advance_amount_paid: 0,
      balance_payable: total,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: '30 days net',
      status: 'Issued',
      challan_required: false,
      created_by_id: 'user-karan',
      created_by_name: 'Karan',
      ...(vehicleNumber ? { vehicle_number: vehicleNumber } : {}),
    },
    'Karan',
    'director'
  );
}

describe('T.D lines and the diesel PO', () => {
  const diesel = () => ({ ...line('d1', 'HSD Diesel', 'Litres', 100, 92, 0), category: 'Diesel', amount: 9200 });

  it('a diesel PO takes a number typed freely while the fleet is empty', () => {
    expect(dieselPO([diesel()], 'CG-04-JB-8821').vehicle_id).toBeUndefined();
  });

  it('once the fleet has vehicles, a diesel PO’s vehicle must be one of them, and it is tied to it', () => {
    const v = dbStore.addVehicle({ number: 'CG04JB8821' }, karan);
    expect(() => dieselPO([diesel()], 'CG07LY9999')).toThrow(/not in the fleet list/);
    const po = dieselPO([diesel()], 'cg04jb8821');
    expect(po.vehicle_id).toBe(v.id);
    expect(dbStore.getVehicleHistory(v.id).map((h) => `${h.kind} ${h.qty}`)).toEqual(['Diesel PO 100']);
  });

  it('a PO line keeps the vehicle its T.D requirement line named, and shows on that vehicle only', () => {
    const a = dbStore.addVehicle({ number: 'CG07LY4441' }, karan);
    const b = dbStore.addVehicle({ number: 'CG04JB8821' }, karan);
    dieselPO([
      { ...line('t1', 'Tyre 10.00-20', 'Nos', 2, 18000, 28), for_vehicle_id: a.id, for_vehicle_number: a.number },
      { ...line('t2', 'Tube 10.00-20', 'Nos', 2, 1200, 28), for_vehicle_id: b.id, for_vehicle_number: b.number },
    ]);
    expect(dbStore.getVehicleHistory(a.id).map((h) => h.item)).toEqual(['Tyre 10.00-20']);
    expect(dbStore.getVehicleHistory(b.id).map((h) => `${h.kind} ${h.item} ${h.rate}`)).toEqual(['PO Tube 10.00-20 1200']);
  });
});

describe('what a vehicle has cost (Sunny, 23 Dec: last purchase rate)', () => {
  const van = { id: 'v1', number: 'CG07LY4441' };
  const po = (number: string, date: string, items: object[], over: object = {}) => ({ id: number, po_number: number, status: 'Issued', po_date: date, created_at: `${date}T06:00:00.000Z`, items, ...over }) as never;
  const issued = (date: string, line: object, over: object = {}) =>
    ({ id: `c-${date}`, challan_number: `CHAL/HO/${date}`, stock_issue: true, status: 'Dispatched', date, created_at: date, created_by_name: 'T.D', lines: [{ id: 'l1', unit: 'Nos', for_vehicle_id: 'v1', ...line }], ...over }) as never;
  const tyre = (rate: number, unit = 'Nos') => ({ id: 't', item_name: 'Tyre 10.00-20', quantity: 10, unit, rate });

  it('takes the newest PO on or before the issue, never a later, cancelled or other-unit one', () => {
    const pos = [
      po('PO-1', '2026-11-01', [tyre(100)]),
      po('PO-2', '2026-12-01', [tyre(120)]),
      po('PO-3', '2026-12-20', [tyre(150)]),
      po('PO-4', '2026-12-05', [tyre(999)], { status: 'Cancelled' }),
      po('PO-5', '2026-12-06', [tyre(4000, 'Set')]),
    ];
    const [row] = vehicleHistory(van, [issued('2026-12-10', { item_name: 'TYRE 10.00 - 20', qty_sent_site: 3 })], pos);
    expect(row).toMatchObject({ rate: 120, rateFrom: 'PO-2', amount: 360 });
  });

  it('falls back to the opening stock rate, then says there is none and leaves it out of the total', () => {
    const rows = vehicleHistory(
      van,
      [issued('2026-12-10', { item_name: 'Fan belt', qty_sent_site: 2 }), issued('2026-12-11', { item_name: 'Oil seal', qty_sent_site: 1 })],
      [],
      { opening: [{ item_name: 'Fan belt', unit: 'Nos', opening_rate: 45.5 }] }
    );
    expect(rows.map((r) => [r.item, r.rate, r.amount])).toEqual([['Oil seal', undefined, undefined], ['Fan belt', 45.5, 91]]);
    expect(vehicleTotal(rows)).toEqual({ amount: 91, noRate: 1 });
  });

  it('counts what the site accepted, and a PO line for the vehicle once, not again on its challan', () => {
    const line = { ...tyre(100), for_vehicle_id: 'v1' };
    const pos = [po('PO-1', '2026-12-01', [line])];
    const sent = { id: 'c2', challan_number: 'CHAL/PO-1/1', status: 'Received', po_id: 'PO-1', date: '2026-12-02', created_at: '', created_by_name: 'Yogesh', lines: [{ id: 'x', po_line_id: 't', item_name: 'Tyre 10.00-20', qty_sent_site: 10, for_vehicle_id: 'v1' }] } as never;
    const back = issued('2026-12-03', { item_name: 'Tyre 10.00-20', qty_sent_site: 4, qty_received_site: 3 }, { status: 'Discrepancy' });
    const rows = vehicleHistory(van, [sent, back], pos);
    expect(rows.map((r) => [r.kind, r.qty, r.amount, r.costOnPO])).toEqual([
      ['Issue from stock', 3, 300, undefined],
      ['Challan', 10, undefined, 'PO-1'],
      ['PO', 10, 1000, undefined],
    ]);
    expect(vehicleTotal(rows)).toEqual({ amount: 1300, noRate: 0 });
  });
});
