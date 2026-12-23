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
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage: mockStorage, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return { memoryStorage: store };
});

import fs from 'node:fs';
import path from 'node:path';
import { dbStore } from '@/lib/db-store';
import { stockItemKey } from '@/lib/head-office-stock';
import { defaultSiteNeeds, sentToSiteBefore, tdChallanFigures } from '@/lib/td-challan';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import type { PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
let td: UserProfile;

function raise(name: string, qty: number): SiteRequirement {
  const req = dbStore.createRequirement({
    site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: '', categories: [],
    items: [{ id: 'l0', category: 'Spare Parts', item_name: name, quantity: qty, unit: 'Nos' }],
    input_mode: 'typed', priority: 'normal', required_by_date: dateKeyDaysFromToday(7),
    requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty', requested_by_phone: '9826100099', status: 'Submitted',
    purchase_person_id: TD_PERSON_ID, purchase_person_name: TD_PERSON_NAME,
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' }, 'user-karan');
  return dbStore.getRequirementById(req.id)!;
}

function order(req: SiteRequirement, item: string, qty: number): PurchaseOrder {
  const vendor = dbStore.getVendors()[0];
  return dbStore.createPO(
    {
      requirement_id: req.id, site_id: req.site_id, site_name: req.site_name, site_address: '', site_incharge_name: 'Ravindra', site_incharge_mobile: '9000000000',
      vendor_id: vendor.id, vendor_name: vendor.name, vendor_gstin: vendor.gstin, vendor_phone: vendor.phone, vendor_address: vendor.address,
      items: [{ id: 'foam', item_name: item, category: 'Spare Parts', specifications: '', unit: 'Nos', quantity: qty, rate: 100, gst_percent: 0, amount: qty * 100, freight_amount: 0 }],
      total_base_amount: qty * 100, total_tax_amount: 0, total_freight: 0, grand_total: qty * 100, advance_amount_paid: 0, balance_payable: qty * 100,
      delivery_date: dateKeyDaysFromToday(5), terms_and_conditions: '', status: 'Issued', challan_required: true, created_by_id: td.id, created_by_name: td.name,
    } as Parameters<typeof dbStore.createPO>[0],
    td.name,
    'purchase_head'
  );
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  td = dbStore.registerUser({ name: 'Sandeep', phone: '9826100021', role: 'purchase_head', pin: '4821' });
  dbStore.approveUser(td.id, 'Karan', 'director');
  dbStore.setTransportSettings([{ userId: td.id, transport_department: true, may_issue_from_stock: true }], karan);
  td = dbStore.getUsers().find((u) => u.id === td.id)!;
});

describe('client 15 Dec, item 9: a T.D challan counts against what the site needs, not what the PO bought', () => {
  it('works out outstanding to the site and the balance kept at Head Office, never both', () => {
    expect(tdChallanFigures({ siteNeeds: 1, receivedShop: 5, sentSite: 1, sentToSiteBefore: 0 })).toEqual({ outstanding: 0, keptAtHeadOffice: 4 });
    expect(tdChallanFigures({ siteNeeds: 3, receivedShop: 5, sentSite: 1, sentToSiteBefore: 0 })).toEqual({ outstanding: 2, keptAtHeadOffice: 4 });
    expect(tdChallanFigures({ siteNeeds: 3, receivedShop: 2, sentSite: 2, sentToSiteBefore: 1 })).toEqual({ outstanding: 0, keptAtHeadOffice: 0 });
  });

  it("his case, PO-2026-0143-BW (DAI FOAM): 5 ordered, 5 from the shop, the site needed 1 and got 1: outstanding 0, stock +4", () => {
    const req = raise('DAI FOAM', 1);
    const po = order(req, 'DAI FOAM', 5);
    expect(defaultSiteNeeds({ po_line_id: 'foam', item_name: 'DAI FOAM' }, dbStore.getChallans(), po.id, req)).toBe(1);
    const challan = dbStore.addChallan(
      {
        challan_number: 'CHAL/TEST/1', po_id: po.id, po_number: po.po_number, requirement_id: req.id, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
        site_from_id: 'shop-vendor', site_from_name: po.vendor_name, site_to_id: po.site_id, site_to_name: po.site_name, date: dateKeyDaysFromToday(0),
        vehicle_number: 'CG-04-JB-8821', actual_qty: 1,
        // What an older screen would have put: 4 outstanding against the PO's 5
        lines: [{ id: 'cl-1', challan_id: '', po_line_id: 'foam', item_name: 'DAI FOAM', qty_received_shop: 5, qty_required_po: 5, qty_sent_site: 1, qty_site_needs: 1, outstanding_qty: 4, stock_qty: 4 }],
        attachments: {}, created_by_id: td.id, created_by_name: td.name,
      },
      td.name,
      'purchase_head'
    );
    expect(challan.lines[0]).toMatchObject({ qty_site_needs: 1, outstanding_qty: 0, stock_qty: 4 });
    expect(dbStore.getHeadOfficeStock().find((i) => i.nameKey === stockItemKey('DAI FOAM'))?.inHand).toBe(4);
    // The PO's own outstanding stays as before: 5 ordered, 1 on its way to the site and 4 kept, nothing left to come
    expect(dbStore.getPODeliveryMatrix(po.id)[0]).toMatchObject({ ordered: 5, sent: 5, outstandingToSend: 0 });
    expect(sentToSiteBefore(dbStore.getChallans(), po.id, { po_line_id: 'foam', item_name: 'DAI FOAM' })).toBe(1);
    // A later challan of the PO starts at what this one said the site needs
    expect(defaultSiteNeeds({ po_line_id: 'foam', item_name: 'DAI FOAM' }, dbStore.getChallans(), po.id, null)).toBe(1);
  });

  it('a line with no requirement quantity starts empty, and the screen makes it compulsory', () => {
    expect(defaultSiteNeeds({ po_line_id: 'x', item_name: 'Clutch plate' }, [], 'PO-1', { items: [] })).toBeUndefined();
    const view = fs.readFileSync(path.join(process.cwd(), 'src/components/challan/ChallanDeliveryView.tsx'), 'utf8');
    expect(view).toContain('enter the requirement (it can be less than the PO bought)');
    // Shown as "Requirement" on every PO's challan since Karan's 21 Dec evening video; compulsory (*) on T.D's
    expect(view).toContain("Requirement{tdChallan ? ' *' : ''}");
  });
});
