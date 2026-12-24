import { readFileSync } from 'node:fs';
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
import { INITIAL_SITES } from '@/lib/seed-data';
import { CG03_SITE, TRANSPORT_DEPT_SITE } from '@/lib/site-changes';
import { isSiteVisibleToUser } from '@/lib/access-scope';
import { billRefOf, isCommittedPO } from '@/lib/finance';
import { creditorsForOwner } from '@/lib/creditors-view';
import { dieselByVehicle, isDieselLine, poTakesVehicleNumber, poVehicleNumberProblem } from '@/lib/diesel-po';
import { vehicleNumberProblem } from '@/lib/utils';
import type { POLineItem, PurchaseOrder, UserProfile } from '@/types';
import { DIRECTOR, REQUIRED_PHOTOS, addApprovedUser } from './helpers/lifecycle-fixtures';
import { dateKeyDaysFromToday } from '@/lib/utils';

// Home Requirement was the fourth; the client had it removed on 9 Dec 2026 (see "the site changes of 9 Dec" below)
const NEW_SITES = {
  'site-bhilai-factory': 'Bhilai Factory',
  'site-head-office': 'Head Office',
  'site-shree-ram-rasoi': 'Shree Ram Rasoi',
} as const;

const line = (over: Partial<POLineItem>): POLineItem => ({
  id: 'l1',
  item_name: 'TMT Steel Fe550D',
  category: 'Steel',
  specifications: '',
  unit: 'MT',
  quantity: 1,
  rate: 60000,
  gst_percent: 18,
  amount: 70800,
  freight_amount: 0,
  ...over,
});
const DIESEL = line({ id: 'd1', item_name: 'HSD Diesel', category: 'Diesel', unit: 'Litres', quantity: 500, rate: 92, gst_percent: 0, amount: 46000 });

/** Raises and approves a requirement at the site, then a PO for it with the given lines. */
function raisePO(siteId: string, category: string, items: POLineItem[], extra: Partial<PurchaseOrder> = {}): PurchaseOrder {
  const site = dbStore.getSites().find((s) => s.id === siteId)!;
  const vendor = dbStore.getVendors()[0];
  const req = dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: category,
    input_mode: 'photo',
    item_details: { item_name: items[0].item_name, quantity: items[0].quantity, unit: items[0].unit },
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
  const total = items.reduce((sum, it) => sum + it.amount, 0);
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: site.id,
      site_name: site.name,
      site_address: site.address,
      // New sites have no incharge on file yet: the buyer types one in on the PO form
      site_incharge_name: site.incharge_name || 'Store keeper',
      site_incharge_mobile: site.incharge_phone || '9000000000',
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
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
      ...extra,
    },
    'Alok Khandelwal',
    'purchaser'
  );
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the new sites that are not road projects', () => {
  it('are on the official list and offered wherever a site is picked', () => {
    for (const [id, name] of Object.entries(NEW_SITES)) {
      expect(INITIAL_SITES.find((s) => s.id === id)?.name).toBe(name);
      expect(dbStore.getSites(true).some((s) => s.id === id)).toBe(true);
    }
    const codes = INITIAL_SITES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length); // seed sites are matched by code too, so no two may share one
  });

  it('reach a device that already holds the old list, without losing details entered there', () => {
    // A device with the list as it was, plus a Head Office whose incharge was entered on the device
    const before = INITIAL_SITES.filter((s) => !(s.id in NEW_SITES) || s.id === 'site-head-office').map((s) =>
      s.id === 'site-head-office' ? { ...s, incharge_name: 'Office Manager', incharge_phone: '9000000001' } : s.id === 'site-odi' ? { ...s, incharge_name: 'Old Name' } : s
    );
    memoryStorage.clear();
    memoryStorage.set('siteprocure_sites', JSON.stringify(before));
    (dbStore as unknown as { initialized: boolean }).initialized = false; // load again, as a device opening the app
    const sites = dbStore.getSites(true);
    for (const id of Object.keys(NEW_SITES)) expect(sites.some((s) => s.id === id)).toBe(true);
    // The official list sets the values it has; its blanks (details still to come) keep what the device holds
    expect(sites.find((s) => s.id === 'site-odi')!.incharge_name).toBe(INITIAL_SITES.find((s) => s.id === 'site-odi')!.incharge_name);
    expect(sites.find((s) => s.id === 'site-head-office')).toMatchObject({ incharge_name: 'Office Manager', incharge_phone: '9000000001' });
  });

  it('scope a site engineer to their own site, like any other', () => {
    const cook: UserProfile = { id: 'u-cook', name: 'Rasoi Incharge', phone: '9100000009', role: 'site_engineer', assigned_site_ids: ['site-shree-ram-rasoi'] };
    expect(isSiteVisibleToUser('site-shree-ram-rasoi', cook)).toBe(true);
    expect(isSiteVisibleToUser('site-home-requirement', cook)).toBe(false);
    const director = dbStore.getUsers().find((u) => u.role === 'director')!;
    for (const id of Object.keys(NEW_SITES)) expect(isSiteVisibleToUser(id, director)).toBe(true);
  });

  it('take requirements and POs, and count in the dashboard totals and creditors', () => {
    const baseCommitted = dbStore.getPOs().filter(isCommittedPO).reduce((sum, p) => sum + p.grand_total, 0);
    const home = raisePO('site-shree-ram-rasoi', 'Miscellaneous', [line({ item_name: 'Water purifier', category: 'Miscellaneous', unit: 'Nos', quantity: 1, rate: 18000, amount: 18000 })]);
    const factory = raisePO('site-bhilai-factory', 'Steel', [line({})]);
    expect(home.site_name).toBe('Shree Ram Rasoi');
    const committed = dbStore.getPOs().filter(isCommittedPO).reduce((sum, p) => sum + p.grand_total, 0);
    expect(committed - baseCommitted).toBe(18000 + 70800);

    // Received and billed, the purchase is owed to its vendor like any other
    const owedBefore = creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments('all') }).total;
    // Received by the engineer assigned to that site (Ramesh, at OD-01, may not)
    const homeEngineer = addApprovedUser({ name: 'Rasoi Store', phone: '9100000010', role: 'site_engineer', pin: '1111', assigned_site_ids: ['site-shree-ram-rasoi'] });
    expect(() =>
      dbStore.receivePODirect(home.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'l1', qty_received: 1 }], attachments: REQUIRED_PHOTOS, receivedById: 'user-engineer', receivedByName: 'Ramesh Mohanty' })
    ).toThrow(/not assigned to this site/);
    dbStore.receivePODirect(home.id, { vehicleNumber: 'CG07LY4441', lines: [{ line_id: 'l1', qty_received: 1 }], attachments: REQUIRED_PHOTOS, receivedById: homeEngineer.id, receivedByName: homeEngineer.name });
    // Before the vendor's invoice the task carries no invoice number, not a made-up one
    const unbilled = dbStore.getPayments('all').find((p) => p.po_id === home.id)!;
    expect(unbilled.bill_number).toBe('');
    expect(billRefOf(unbilled)).toBeNull();
    dbStore.addInvoice(
      { invoice_number: 'HOME/1', po_id: home.id, po_number: home.po_number, site_id: home.site_id, site_name: home.site_name, vendor_id: home.vendor_id, vendor_name: home.vendor_name, date: '2026-12-06', amount: 18000, status: 'Payment Ready', files: [], uploaded_by_id: 'user-purchaser', uploaded_by_name: 'Alok' },
      'Alok',
      'purchaser'
    );
    const owedAfter = creditorsForOwner({ pos: dbStore.getPOs(), invoices: dbStore.getInvoices(), payments: dbStore.getPayments('all') }).total;
    expect(owedAfter - owedBefore).toBe(18000);
    expect(billRefOf(dbStore.getPayments('all').find((p) => p.po_id === home.id)!)).toBe('HOME/1');
    expect(factory.status).toBe('Issued');
  });

  it('the mess (Shree Ram Rasoi) gets mess items from the in-house store, restocked by a no-requirement PO', () => {
    const rasoi = dbStore.getSites().find((s) => s.id === 'site-shree-ram-rasoi')!;
    const req = dbStore.createRequirement({
      site_id: rasoi.id,
      site_name: rasoi.name,
      item_category: 'Mess Item',
      input_mode: 'photo',
      item_details: { item_name: 'Onion', quantity: 50, unit: 'Kg' },
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: 'user-engineer',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9826100099',
      status: 'Submitted',
    });
    expect(req.site_name).toBe('Shree Ram Rasoi');
    const restock = raisePO('site-shree-ram-rasoi', 'Mess Item', [line({ item_name: 'Onion', category: 'Mess Item', unit: 'Kg', quantity: 200, rate: 30, gst_percent: 0, amount: 6000 })], { requirement_id: '' });
    expect(restock.is_inhouse_store).toBe(true);
  });
});

describe('the site changes of 9 Dec 2026 (Changes.pdf 1.4 and point 5)', () => {
  it('adds Transport Dept and CG-03 Hatma Kondagaon, offered wherever a site is picked', () => {
    expect(TRANSPORT_DEPT_SITE).toMatchObject({ code: 'TRANSPORT', name: 'Transport Dept', allocated_budget: 0, incharge_name: '' });
    expect(CG03_SITE).toMatchObject({ code: 'CG-03', name: 'CG-03 Hatma Kondagaon', incharge_name: '' });
    for (const site of [TRANSPORT_DEPT_SITE, CG03_SITE]) {
      expect(INITIAL_SITES.filter((s) => s.id === site.id)).toHaveLength(1);
      expect(dbStore.getSites(true).some((s) => s.id === site.id)).toBe(true);
    }
  });

  it('gives CG-03 its own site, beside P1 and P2, which keep their ids and names', () => {
    expect(CG03_SITE.id).not.toBe('site-cg3');
    expect(INITIAL_SITES.find((s) => s.id === 'site-cg3')).toMatchObject({ code: 'CG-03 P1', name: 'CG-03 (P1) Hatma Kondagaon' });
    expect(INITIAL_SITES.find((s) => s.id === 'site-cg3-p2')).toMatchObject({ code: 'CG-03 P2', name: 'CG-03 (P2) Hatma Kondagaon' });
  });

  it('switches Home Requirement off: no picker offers it, and its past records stay readable', () => {
    expect(dbStore.getSites(true).some((s) => s.id === 'site-home-requirement')).toBe(false);
    expect(dbStore.getSites(false).find((s) => s.id === 'site-home-requirement')).toMatchObject({ name: 'Home Requirement', active: false });
    // Head Office, Bhilai Factory and Shree Ram Rasoi stay on
    for (const id of Object.keys(NEW_SITES)) expect(dbStore.getSites(true).some((s) => s.id === id)).toBe(true);
  });

  it('reach a device that holds the old list', () => {
    memoryStorage.clear();
    memoryStorage.set('siteprocure_sites', JSON.stringify(INITIAL_SITES.filter((s) => s.id !== TRANSPORT_DEPT_SITE.id && s.id !== CG03_SITE.id)));
    (dbStore as unknown as { initialized: boolean }).initialized = false;
    const sites = dbStore.getSites(true);
    expect(sites.some((s) => s.id === TRANSPORT_DEPT_SITE.id) && sites.some((s) => s.id === CG03_SITE.id)).toBe(true);
  });
});

describe('a diesel PO can name the vehicle it is for', () => {
  it('uses the challan rule for a vehicle number', () => {
    expect(vehicleNumberProblem('')).toMatch(/Enter the vehicle number/);
    expect(vehicleNumberProblem('CG04JB8821')).toBeNull();
    expect(vehicleNumberProblem('cg-04-jb-8821')).toBeNull();
    // Any vehicle with its number will do (Sunny, 21 Dec); text with no number at all is refused
    expect(vehicleNumberProblem('E riksha - 7808')).toBeNull();
    expect(vehicleNumberProblem('NOT A NUMBER')).toMatch(/Add the vehicle number/);
  });

  it('knows a diesel line by its category, or its name when it has none', () => {
    expect(isDieselLine(DIESEL)).toBe(true);
    expect(isDieselLine({ item_name: 'Bio Diesel', category: 'Biodiesel' })).toBe(true);
    expect(isDieselLine({ item_name: 'HSD Diesel' })).toBe(true);
    expect(isDieselLine(line({}))).toBe(false);
    expect(poTakesVehicleNumber({ items: [line({}), DIESEL] })).toBe(true);
    expect(poVehicleNumberProblem({ items: [line({})] })).toBeNull();
  });

  it('is raised with the vehicle left empty (Karan, 24 Dec), and is not counted against any vehicle', () => {
    for (const extra of [{}, { vehicle_number: '' }, { vehicle_number: '  ' }]) {
      const po = raisePO('site-odi', 'Diesel', [DIESEL], extra);
      expect(po.vehicle_number).toBeUndefined();
      expect(po.vehicle_id).toBeUndefined();
    }
    expect(dieselByVehicle(dbStore.getPOs())).toEqual([]);
  });

  it('may leave it empty with a fleet list too, but a number typed must be on the list', () => {
    const vehicle = dbStore.addVehicle({ number: 'CG-04-JB-8821' }, { id: 'user-karan', name: 'Karan', role: 'director' });
    expect(raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: '' }).vehicle_id).toBeUndefined();
    expect(() => raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'CG07ZZ9999' })).toThrow(/not in the fleet list/);
    const po = raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'CG04JB8821' });
    expect(po.vehicle_id).toBe(vehicle.id);
    const cleared = dbStore.editPO(po.id, { items: po.items, vehicle_number: '' }, 'not known yet', 'user-karan', 'Karan', 'director');
    expect(cleared.vehicle_number).toBe('');
    expect(cleared.vehicle_id).toBeUndefined();
  });

  it('refuses text that has no number', () => {
    expect(() => raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'TRUCK' })).toThrow(/Add the vehicle number/);
    expect(raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'hywa - 5521' }).vehicle_number).toBe('HYWA - 5521');
    const po = raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'cg04jb8821' });
    expect(po.vehicle_number).toBe('CG-04-JB-8821');
  });

  it('a PO with no diesel needs no vehicle, and keeps none', () => {
    const po = raisePO('site-odi', 'Steel', [line({})], { vehicle_number: 'CG-04-JB-8821' });
    expect(po.vehicle_number).toBeUndefined();
  });

  it('an edit to a diesel PO keeps the rule, and can clear the vehicle', () => {
    const po = raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'CG-04-JB-8821' });
    expect(() => dbStore.editPO(po.id, { items: po.items, vehicle_number: 'TRUCK' }, 'fix', 'user-karan', 'Karan', 'director')).toThrow(/Add the vehicle number/);
    const edited = dbStore.editPO(po.id, { items: po.items, vehicle_number: 'CG07AB1234' }, 'other truck', 'user-karan', 'Karan', 'director');
    expect(edited.vehicle_number).toBe('CG-07-AB-1234');
    expect(edited.revisions?.[0].changes_json).toContainEqual({ field: 'Vehicle', old_value: 'CG-04-JB-8821', new_value: 'CG-07-AB-1234' });
    const cleared = dbStore.editPO(po.id, { items: po.items, vehicle_number: '' }, 'not known', 'user-karan', 'Karan', 'director');
    expect(cleared.vehicle_number).toBe('');
  });

  it('the fleet view adds up diesel ordered for each vehicle', () => {
    raisePO('site-odi', 'Diesel', [DIESEL], { vehicle_number: 'CG-04-JB-8821' });
    raisePO('site-rjn', 'Diesel', [{ ...DIESEL, quantity: 200, amount: 18400 }], { vehicle_number: 'CG04JB8821' });
    raisePO('site-odi', 'Diesel', [{ ...DIESEL, quantity: 100, amount: 9200 }], { vehicle_number: 'CG-07-AB-1234' });
    const rows = dieselByVehicle(dbStore.getPOs());
    expect(rows.map((r) => [r.vehicle, r.litres, r.amount, r.poNumbers.length])).toEqual([
      ['CG-04-JB-8821', 700, 64400, 2],
      ['CG-07-AB-1234', 100, 9200, 1],
    ]);
  });
});

describe('screens for sites that are not road projects', () => {
  const read = (file: string) => readFileSync(`${process.cwd()}/src/${file}`, 'utf8');

  it('no screen calls a site a construction site, or makes the weighbridge a stage of every purchase', () => {
    for (const file of [
      'lib/i18n.ts',
      'components/requirement/RequirementForm.tsx',
      'components/admin/AdminSettingsModal.tsx',
      'components/dashboard/OwnerDashboard.tsx',
      'components/requirement/RequirementLifecycleModal.tsx',
      'components/dashboard/PendingApprovalsWidget.tsx',
      'lib/db-store.ts', // notices and audit entries
    ]) {
      const text = read(file);
      expect(text, file).not.toMatch(/Construction Site|construction site|निर्माण साइट/);
    }
    // The kata slip stays an optional field on the receipt form; only the stage names assumed one
    expect(read('components/requirement/RequirementLifecycleModal.tsx')).not.toMatch(/Gate Weighbridge|Gate Deliveries/);
  });

  it('a site with no budget is not given one: no made-up allocation, and it never counts as near or over budget', () => {
    const dashboard = read('components/dashboard/OwnerDashboard.tsx');
    expect(dashboard).not.toMatch(/200000000/);
    expect(dashboard).toMatch(/No budget set/);
  });

  it('the trail shows quantities in the PO\'s own unit, not always MT', () => {
    const lifecycle = read('components/requirement/RequirementLifecycleModal.tsx');
    expect(lifecycle).not.toMatch(/MT Sent|MT Net Received|MT @ PO Rates|MT Variance Verified|\{chal\.actual_qty\} MT/);
  });
});
