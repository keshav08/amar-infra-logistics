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
import { offlineSyncManager } from '@/lib/offline-sync';
import {
  formatINR,
  formatVehicleNumber,
  validateIndianGSTIN,
  calculateRateVariance,
} from '@/lib/utils';
import { dateKeyDaysFromToday } from '@/lib/utils';

describe('Amar Infra SiteProcure — Business Rules, Governance & Edge Cases', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('restricts new site creation to Admin (Director) only', () => {
    const baseSite = {
      code: 'TEST-01',
      name: 'Raipur Ring Road Pkg 5',
      state: 'Chhattisgarh',
      address: 'NH-53 Raipur',
      incharge_name: 'Kiran Verma',
      incharge_phone: '9826199999',
      allocated_budget: 50000000,
      spent_amount: 0,
      active: false,
    };

    expect(() =>
      dbStore.addSite(baseSite, 'Yogesh Sir', 'purchase_head', false)
    ).toThrow(/Only Admin \(Director\) can create new sites/);
    expect(() =>
      dbStore.addSite(baseSite, 'Ramesh Mohanty', 'site_engineer', false)
    ).toThrow(/Only Admin \(Director\) can create new sites/);
    expect(() =>
      dbStore.addSite(baseSite, 'Alok Khandelwal', 'purchaser', false)
    ).toThrow(/Only Admin \(Director\) can create new sites/);

    const created = dbStore.addSite(baseSite, 'Amar Singhania', 'director', true);
    expect(created.approval_status).toBe('Approved');
    expect(created.active).toBe(true);
    expect(dbStore.getSites(true).some((s) => s.id === created.id)).toBe(true);
  });

  it('links advance payments to requirements and newly created POs', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();
    const req = dbStore.createRequirement({
      site_id: sites[0].id,
      site_name: sites[0].name,
      item_category: 'Bitumen',
      input_mode: 'typed',
      item_details: { item_name: 'VG-30 Bitumen', quantity: 20, unit: 'MT' },
      priority: 'urgent',
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: 'user-se-1',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
    expect(req.status).toBe('Submitted');
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Purchase Head approved', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });

    const adv = dbStore.createAdvancePayment({
      requirement_id: req.id,
      site_id: sites[0].id,
      site_name: sites[0].name,
      vendor_id: vendors[0].id,
      vendor_name: vendors[0].name,
      amount: 250000,
      payment_mode: 'NEFT/RTGS',
      utr_reference: 'UTR-ADV-2026-01',
      paid_at: '2026-11-28',
      paid_by: 'Alok Khandelwal',
      status: 'Paid',
    });

    expect(dbStore.getRequirementById(req.id)?.advance_payment_id).toBe(adv.id);

    const po = dbStore.createPO({
      requirement_id: req.id,
      site_id: sites[0].id,
      site_name: sites[0].name,
      site_address: sites[0].address,
      site_incharge_name: sites[0].incharge_name,
      site_incharge_mobile: sites[0].incharge_phone,
      vendor_id: vendors[0].id,
      vendor_name: vendors[0].name,
      vendor_gstin: vendors[0].gstin,
      vendor_phone: vendors[0].phone,
      vendor_address: vendors[0].address,
      items: [
        {
          id: 'item-1',
          item_name: 'VG-30 Bitumen',
          specifications: 'Bulk Tanker',
          quantity: 20,
          unit: 'MT',
          rate: 48000,
          gst_percent: 18,
          amount: 960000,
          freight_amount: 0,
        },
      ],
      total_base_amount: 960000,
      total_tax_amount: 172800,
      total_freight: 0,
      grand_total: 1132800,
      advance_amount_paid: 250000,
      balance_payable: 882800,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: 'Standard',
      status: 'Pending Approval',
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
    });

    const linkedAdv = dbStore.getAdvancePayments(sites[0].id).find((a) => a.id === adv.id);
    expect(linkedAdv?.po_id).toBe(po.id);
    expect(dbStore.getRequirementById(req.id)?.po_id).toBe(po.id);
  });

  it('tracks PO revision thresholds (<=10% vs >10%) and director checklist override', () => {
    const existingPO = dbStore.getPOs()[0];
    expect(existingPO).toBeDefined();

    // <= 10% increase should not trigger re-approval
    const minorEdit = dbStore.editPO(
      existingPO.id,
      { grand_total: Math.round(existingPO.grand_total * 1.05), remarks: 'Freight tweak' },
      'Minor toll adjustment',
      'user-purchaser',
      'Alok Khandelwal',
      'purchaser'
    );
    expect(minorEdit.requires_director_reapproval).toBe(false);
    expect(minorEdit.revision_number).toBe((existingPO.revision_number || 0) + 1);

    // > 10% increase triggers re-approval and clears on reapproveRevisedPO
    const majorEdit = dbStore.editPO(
      existingPO.id,
      { grand_total: Math.round(minorEdit.grand_total * 1.25) },
      'Additional tonnage requested',
      'user-purchaser',
      'Alok Khandelwal',
      'purchaser'
    );
    expect(majorEdit.requires_director_reapproval).toBe(true);
    const reapproved = dbStore.reapproveRevisedPO(existingPO.id, 'Yogesh Sir', 'Cleared after site check');
    expect(reapproved?.requires_director_reapproval).toBe(false);

    // Checklist override marks incomplete PO as passed with audit metadata
    const overrideReq = dbStore.createRequirement({
      site_id: existingPO.site_id,
      site_name: existingPO.site_name,
      item_category: 'Steel',
      input_mode: 'typed',
      item_details: { item_name: 'TMT Steel', quantity: 10, unit: 'MT' },
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: 'user-se-1',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(overrideReq.id, 'Approved', 'Approved by Purchase Head', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    const freshPO = dbStore.createPO({
      requirement_id: overrideReq.id,
      site_id: existingPO.site_id,
      site_name: existingPO.site_name,
      site_address: existingPO.site_address,
      site_incharge_name: existingPO.site_incharge_name,
      site_incharge_mobile: existingPO.site_incharge_mobile,
      vendor_id: existingPO.vendor_id,
      vendor_name: existingPO.vendor_name,
      vendor_gstin: existingPO.vendor_gstin,
      vendor_phone: existingPO.vendor_phone,
      vendor_address: existingPO.vendor_address,
      items: existingPO.items,
      total_base_amount: existingPO.total_base_amount,
      total_tax_amount: existingPO.total_tax_amount,
      total_freight: 0,
      grand_total: existingPO.grand_total,
      advance_amount_paid: 0,
      balance_payable: existingPO.grand_total,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: 'Net 30',
      status: 'Issued',
      challan_required: true,
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
    });
    expect(dbStore.getFinalChecklistStatus(freshPO.id).is_all_passed).toBe(false);
    dbStore.overrideFinalChecklist(freshPO.id, 'Emergency breakdown release', 'Amar Singhania');
    const overridden = dbStore.getFinalChecklistStatus(freshPO.id);
    // The override never stands in for the vendor's invoice (Karan, 7 Dec voice note)
    expect(overridden.has_invoice).toBe(false);
    expect(overridden.is_all_passed).toBe(false);
    expect(overridden.is_director_override).toBe(true);
    expect(overridden.director_override_by).toBe('Amar Singhania');
  });

  it('creates purchase returns with debit notes and keeps failed offline actions queued', async () => {
    const payment = dbStore.getPayments()[0];
    const po = dbStore.getPOs().find((p) => p.id === payment?.po_id) || dbStore.getPOs()[0];
    const initialNetPayable = payment.net_payable;

    const ret = dbStore.addPurchaseReturn(
      {
        return_number: 'RET-2026-99',
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-11-28',
        reason: 'damaged',
        photos: [],
        remarks: 'Damaged bars',
        lines: [
          {
            id: 'retl-1',
            return_id: 'ret-temp',
            item_name: po.items[0]?.item_name || 'Steel',
            qty_returned: 2,
            unit: 'MT',
            unit_rate: 50000,
            total_deduction: 118000,
          },
        ],
        debit_note_amount: 10000,
        status: 'Raised',
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );

    expect(ret.debit_note_number).toMatch(/^DN-2026-\d{4}$/);
    const updatedPay = dbStore.getPayments().find((p) => p.id === payment.id);
    expect(updatedPay?.net_payable).toBe(Math.max(0, initialNetPayable - 10000));

    // Offline replay failure keeps item in queue
    offlineSyncManager.enqueue('CREATE_CHALLAN', { challan_number: 'CHAL-RETRY' });
    vi.stubGlobal('navigator', { onLine: true });
    const failedReplay = await offlineSyncManager.replayQueue(async () => false);
    expect(failedReplay).toEqual({ processed: 0, remaining: 1 });
    vi.stubGlobal('navigator', { onLine: false });
  });

  describe('PO revision re-approval rules', () => {
    const revise = (poId: string, grandTotal: number, thresholdPct?: number) =>
      dbStore.editPO(
        poId,
        { grand_total: grandTotal },
        'Revision under test',
        'user-purchaser',
        'Alok Khandelwal',
        'purchaser',
        thresholdPct
      );

    it('keeps a pending Director re-approval flagged when a later small edit follows a large one', () => {
      const po = dbStore.getPOs()[0];
      const flagged = revise(po.id, Math.round(po.grand_total * 1.2));
      expect(flagged.requires_director_reapproval).toBe(true);

      const afterSmallEdit = revise(po.id, Math.round(flagged.grand_total * 1.008));
      expect(afterSmallEdit.requires_director_reapproval).toBe(true);
    });

    it('measures the threshold against the last approved total, not the previous revision', () => {
      const po = dbStore.getPOs()[0];
      const first = revise(po.id, Math.round(po.grand_total * 1.099));
      expect(first.requires_director_reapproval).toBe(false);

      // +9.9% again is under 10% of the previous revision but ~20.8% over the approved total
      const second = revise(po.id, Math.round(first.grand_total * 1.099));
      expect(second.requires_director_reapproval).toBe(true);
    });

    it('uses the supplied threshold, including 0 meaning any increase needs re-approval', () => {
      const po = dbStore.getPOs()[0];
      const sevenPct = revise(po.id, Math.round(po.grand_total * 1.07), 5);
      expect(sevenPct.requires_director_reapproval).toBe(true);
      dbStore.reapproveRevisedPO(po.id, 'Yogesh Sir');

      const base = dbStore.getPOs().find((p) => p.id === po.id)!;
      const tinyIncrease = revise(po.id, base.grand_total + 1, 0);
      expect(tinyIncrease.requires_director_reapproval).toBe(true);
    });

    it('resets the approved baseline when the Director re-approves', () => {
      const po = dbStore.getPOs()[0];
      const flagged = revise(po.id, Math.round(po.grand_total * 1.25));
      expect(flagged.requires_director_reapproval).toBe(true);
      dbStore.reapproveRevisedPO(po.id, 'Yogesh Sir');

      // +5% over the re-approved total must not be measured against the original total
      const afterReapproval = revise(po.id, Math.round(flagged.grand_total * 1.05));
      expect(afterReapproval.requires_director_reapproval).toBe(false);
    });
  });

  it('handles utility formatters and validator edge cases cleanly', () => {
    expect(formatINR(15000000, true)).toBe('₹1.50 Cr');
    expect(formatINR(250000, true)).toBe('₹2.50 L');
    expect(formatVehicleNumber('cg04jb8821')).toBe('CG-04-JB-8821');
    expect(validateIndianGSTIN('invalid-gstin')).toBe(false);
    expect(calculateRateVariance(60000, 0, 10)).toEqual({ variancePct: 0, isHighVariance: false });
    expect(calculateRateVariance(63000, 60000, 10)).toEqual({ variancePct: 5, isHighVariance: false });
  });
});

describe('mess items run through the in-house store', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('treats Mess Item as an in-house store category, routed to the mess Purchase Head', async () => {
    const { isInHouseStoreCategory, INHOUSE_STORE_CATEGORIES } = await import('@/lib/inhouse-store');
    expect(INHOUSE_STORE_CATEGORIES).toContain('Mess Item');
    expect(isInHouseStoreCategory('Mess Item')).toBe(true);
    expect(isInHouseStoreCategory('Mess Items')).toBe(true);
    expect(isInHouseStoreCategory('Cement')).toBe(false);
    expect(dbStore.getResponsiblePurchaseHead('Mess Item')).toBe('ANAY SIR');
  });

  it('lists one mess category, under the name the mess vendors already use', () => {
    const messCategories = new Set(dbStore.getItems().filter((i) => /mess/i.test(i.category)).map((i) => i.category));
    expect([...messCategories]).toEqual(['Mess Item']);
  });

  it('lets the store issue an approved mess request, and restocks it with an in-house PO (no requirement, no challan)', async () => {
    const { isInHouseStoreCategory } = await import('@/lib/inhouse-store');
    const site = dbStore.getSites()[0];
    const req = dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: 'Mess Item',
      input_mode: 'typed',
      item_details: { item_name: 'Potatoes', quantity: 50, unit: 'Kg' },
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: 'user-se-1',
      requested_by_name: 'Mess Incharge',
      requested_by_phone: '9826100001',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    const approved = dbStore.getRequirements().find((r) => r.id === req.id)!;
    // What the challan screen offers to issue from the In-House Central Store
    expect(approved.status === 'Approved' && !approved.po_id && isInHouseStoreCategory(approved.item_category)).toBe(true);

    const vendor = dbStore.getVendors()[0];
    const po = dbStore.createPO({
      requirement_id: '',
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
      items: [
        { id: 'onion', item_name: 'Onions', category: 'Mess Item', specifications: '', unit: 'Kg', quantity: 200, rate: 30, gst_percent: 0, amount: 6000, freight_amount: 0 },
        { id: 'potato', item_name: 'Potatoes', category: 'Mess Item', specifications: '', unit: 'Kg', quantity: 200, rate: 25, gst_percent: 0, amount: 5000, freight_amount: 0 },
      ],
      total_base_amount: 11000,
      total_tax_amount: 0,
      total_freight: 0,
      grand_total: 11000,
      advance_amount_paid: 0,
      balance_payable: 11000,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: 'Weekly supply',
      status: 'Issued',
      created_by_id: 'user-pur-1',
      created_by_name: 'Purchaser',
    });
    expect(po.is_inhouse_store).toBe(true);
    expect(po.challan_required).toBe(false);
  });
});

describe('demo site accounts', () => {
  it('the demo PIN script sets up exactly the accounts the quick-fill buttons show', async () => {
    const { DEMO_USERS } = await import('@/lib/seed-data');
    const { DEMO_ACCOUNTS } = await import('../../scripts/set-demo-pins.mjs');
    const strip = ({ pin: _pin, ...rest }: Record<string, unknown>) => rest;
    expect(DEMO_ACCOUNTS).toEqual(DEMO_USERS.map((u) => strip(u as unknown as Record<string, unknown>)));
  });

  it('picking a role fills in its demo account, but never over a number someone typed', async () => {
    const { DEMO_USERS } = await import('@/lib/seed-data');
    const { DEMO_EXPLORER, demoAccountForRole } = await import('@/lib/demo-login');
    const accounts = [...DEMO_USERS, DEMO_EXPLORER];
    expect(demoAccountForRole(accounts, 'explorer', '9876543210')).toBe(DEMO_EXPLORER);
    expect(demoAccountForRole(accounts, 'director', DEMO_EXPLORER.phone)?.name).toBe('Karan');
    expect(demoAccountForRole(accounts, 'explorer', '')).toBe(DEMO_EXPLORER);
    expect(demoAccountForRole(accounts, 'explorer', '9000000001')).toBeUndefined();
    expect(demoAccountForRole(accounts, 'director', '9876543210')).toBeUndefined();
    expect(demoAccountForRole(accounts, 'viewer', '9876543210')).toBeUndefined();
    // The live site has no demo accounts to fill
    expect(demoAccountForRole([], 'explorer', '')).toBeUndefined();
  });

  it('quick-fill stays off in a production build unless it is the demo site', async () => {
    const { SHOW_DEMO_LOGIN, IS_DEMO_SITE } = await import('@/lib/demo-login');
    expect(IS_DEMO_SITE).toBe(false);
    expect(SHOW_DEMO_LOGIN).toBe(process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SHOW_DEMO_LOGIN === 'true');
  });
});

describe('material types', () => {
  it('requirements offer exactly the 16 materials on the client sheet, each with its Purchase Head', async () => {
    const { MATERIAL_TYPES } = await import('@/lib/material-types');
    expect(MATERIAL_TYPES.map((t) => [t.label, t.head])).toEqual([
      ['Mess Items', 'ANAY SIR'],
      ['Bio Diesel, Diesel & Petrol', 'ARVIND SIR'],
      ['Spare Parts (T.D.)', 'PRAVEEN SHRIVASTAV SIR / SANDEEP CHOUDHARY SIR'],
      ['Bitumen', 'VIJAY SAHU SIR'],
      ['Emulsion', 'VIJAY SAHU SIR'],
      ['LDO', 'VIJAY SAHU SIR'],
      ['Cement', 'YOGESH SIR'],
      ['Concrete', 'YOGESH SIR'],
      ['Gitti', 'YOGESH SIR'],
      ['Hume Pipe', 'YOGESH SIR'],
      ['Murum', 'YOGESH SIR'],
      ['Sand', 'YOGESH SIR'],
      ['Steel', 'YOGESH SIR'],
      ['Rental Vehicle', 'YOGESH SIR'],
      ['Crusher Machinery / Plant & Machinery Parts', 'SUNDRAM SIR'],
      ['Site Maintenance Items + Shuttering Plates', 'PIYUSH SIR'],
    ]);
  });

  it('routes each material, and its older spellings, to the right Purchase Head even when the item master has a headless duplicate', () => {
    // The live item master has "Mess Item" with no head ahead of "Mess Items" (Anay Sir)
    dbStore.addItem({ name: 'Mess Item', category: 'Mess Item', default_unit: 'Unit' } as Parameters<typeof dbStore.addItem>[0]);
    expect(dbStore.getResponsiblePurchaseHead('Mess Item')).toBe('ANAY SIR');
    expect(dbStore.getResponsiblePurchaseHead('Mess Items')).toBe('ANAY SIR');
    expect(dbStore.getResponsiblePurchaseHead('Murrum')).toBe('YOGESH SIR');
    expect(dbStore.getResponsiblePurchaseHead('Shuttering Plates')).toBe('PIYUSH SIR');
    expect(dbStore.getResponsiblePurchaseHead('Crusher Spare')).toBe('SUNDRAM SIR');
    expect(dbStore.getResponsiblePurchaseHead('Biodiesel')).toBe('ARVIND SIR');
    expect(dbStore.getResponsiblePurchaseHead('Steel, Cement')).toBe('YOGESH SIR');
  });

  it('keeps saving each material under the name the in-house store already uses', async () => {
    const { MATERIAL_TYPES } = await import('@/lib/material-types');
    const { isInHouseStoreCategory } = await import('@/lib/inhouse-store');
    const inHouse = MATERIAL_TYPES.filter((t) => isInHouseStoreCategory(t.category)).map((t) => t.category);
    expect(inHouse).toEqual(['Mess Item', 'Spare Parts', 'Crusher Machinery/Plant & Machinery Parts', 'Site Maintenance Items']);
  });
});
