import { beforeEach, describe, expect, it } from 'vitest';
import { dbStore } from '@/lib/db-store';
import { isPOVisibleToUser } from '@/lib/access-scope';
import { storeOfReceipt, type StoreId } from '@/lib/head-office-stock';
import { storeIncharge, storeMaterialChoices, storePlaceName, storePurchaseSite, storeStartMaterial } from '@/lib/store-purchase';
import type { PurchaseOrder, UserProfile } from '@/types';

/** "Purchase for Store" (Karan's voice note, 27 Dec): no site, no requirement, into the store the buyer picks. */
const user = (over: Partial<UserProfile>): UserProfile => ({ id: 'u', name: 'U', phone: '9000000000', role: 'purchase_head', account_status: 'Approved', ...over });
const buyer = user({ id: 'user-purchaser', name: 'Alok Khandelwal', role: 'purchaser' });
const anay = user({ id: 'u-anay', name: 'Anay Sir', phone: '9111111111', mess_store: true, may_issue_from_stock: true, assigned_materials: ['Mess Item'] });
const piyush = user({ id: 'u-piyush', name: 'Piyush Sir', phone: '9222222222', may_issue_from_stock: true, assigned_materials: ['Site Maintenance Items'] });
const td = user({ id: 'u-td', name: 'Praveen Sir', phone: '9333333333', transport_department: true, assigned_materials: ['Spare Parts'] });
const cementHead = user({ id: 'u-yogesh', name: 'Yogesh Sir', assigned_materials: ['Cement'] });

type Order = Parameters<typeof dbStore.createPO>[0];
const order = (store: StoreId | undefined, over: Partial<PurchaseOrder> = {}): Order => {
  const place = storePurchaseSite(dbStore.getSites());
  const vendor = dbStore.getVendors()[0];
  return {
    requirement_id: '', site_id: place.id, site_name: store ? storePlaceName(store, place.name) : place.name, site_address: '',
    site_incharge_name: 'Keeper', site_incharge_mobile: '9000000000',
    vendor_id: vendor.id, vendor_name: vendor.name, vendor_gstin: '', vendor_phone: '', vendor_address: '',
    items: [{ id: 'l1', item_name: 'Cement OPC 53', category: 'Cement', quantity: 10, unit: 'Bags', rate: 100, gst_percent: 0, amount: 1000 }],
    grand_total: 1000, status: 'Issued', is_inhouse_store: true, ...(store ? { stock_store: store } : {}),
    created_by_id: buyer.id, created_by_name: buyer.name, ...over,
  } as unknown as Order;
};
const issue = (store: StoreId) => dbStore.createPO(order(store), buyer.name, 'purchaser');

describe('Purchase for Store', () => {
  beforeEach(() => dbStore.resetToDefaults());

  it('takes any material with no requirement, and no challan', () => {
    const po = issue('Main');
    expect(po).toMatchObject({ status: 'Issued', stock_store: 'Main', is_inhouse_store: true, challan_required: false, site_name: 'Head Office (Main store)' });
  });

  it('refuses a store PO that names a requirement or a road site', () => {
    expect(() => dbStore.createPO(order('Main', { requirement_id: 'REQ-1' }), buyer.name, 'purchaser')).toThrow(/purchase for the store/i);
    expect(() => dbStore.createPO(order('Main', { site_id: 'site-odi' }), buyer.name, 'purchaser')).toThrow(/purchase for the store/i);
    expect(() => dbStore.createPO(order('Main', { is_inhouse_store: false }), buyer.name, 'purchaser')).toThrow(/purchase for the store/i);
  });

  it.each(['Main', 'Mess', 'T.D'] as const)('puts what arrives into the %s store, whatever the material', (store) => {
    const po = issue(store);
    const [grn] = dbStore.receiveIntoStock(po.id, { lines: [{ line_id: 'l1', qty_received: 4 }] }, { id: 'user-director', name: 'Karan', role: 'director' });
    expect(grn.stock_store).toBe(store);
    const held = dbStore.getHeadOfficeStock().filter((i) => i.movements.some((m) => m.ref === grn.id));
    expect(held.map((i) => i.store)).toEqual([store]);
    expect(dbStore.getPOById(po.id)?.status).toBe('Partially Received');
    // A receipt that does not name its store is read from its PO
    expect(storeOfReceipt({ ...grn, stock_store: undefined }, po, dbStore.getSites())).toBe(store);
  });

  it('is received by its own keeper only, who sees it whatever their materials', () => {
    const po = issue('Mess');
    expect([anay, piyush, td, cementHead, buyer].map((u) => dbStore.mayReceiveIntoStock(po, u))).toEqual([true, false, false, false, false]);
    expect(isPOVisibleToUser(po, anay, [])).toBe(true);
    expect(isPOVisibleToUser(po, piyush, [])).toBe(false);
    expect(dbStore.mayReceiveIntoStock(issue('T.D'), td)).toBe(true);
    expect(dbStore.mayReceiveIntoStock(issue('Main'), piyush)).toBe(true);
  });

  it('asks for no requirement at payment; an older store PO keeps its check', () => {
    expect(dbStore.getFinalChecklistStatus(issue('Main').id)).toMatchObject({ has_requirement: true, has_challan: true, has_invoice: false, is_all_passed: false });
    const old = dbStore.createPO(order(undefined), buyer.name, 'purchaser');
    expect(dbStore.getFinalChecklistStatus(old.id).has_requirement).toBe(false);
  });

  it('fills the in-charge from the one keeper, else the last PO for that store, else nobody', () => {
    expect(storeIncharge('Mess', [anay, piyush, td], [])).toEqual({ name: 'Anay Sir', mobile: '9111111111' });
    const two = [piyush, { ...piyush, id: 'u-2', name: 'Another' }];
    expect(storeIncharge('Main', two, [])).toEqual({ name: '', mobile: '' });
    const past = [
      { stock_store: 'Main' as const, site_incharge_name: 'Older', site_incharge_mobile: '1', created_at: '2026-12-01' },
      { stock_store: 'Main' as const, site_incharge_name: 'Newer', site_incharge_mobile: '2', created_at: '2026-12-02' },
    ];
    expect(storeIncharge('Main', two, past)).toEqual({ name: 'Newer', mobile: '2' });
    expect(storeIncharge('Mess', [{ ...anay, deleted_at: 'x' }], [])).toEqual({ name: '', mobile: '' });
  });

  it('offers every material, and a Purchase Head with materials set only theirs', () => {
    const all = storeMaterialChoices(buyer).map((c) => c.value);
    expect(all).toEqual(expect.arrayContaining(['Cement', 'Steel', 'Mess Item', 'Spare Parts', 'Shuttering Plates', 'Miscellaneous']));
    expect(new Set(all).size).toBe(all.length);
    expect(storeMaterialChoices(cementHead).map((c) => c.value)).toEqual(['Cement']);
    expect(storeStartMaterial('Mess', storeMaterialChoices(buyer))).toBe('Mess Item');
    expect(storeStartMaterial('Main', storeMaterialChoices(buyer))).toBe('');
  });
});
