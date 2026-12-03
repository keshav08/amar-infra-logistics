import { describe, it, expect } from 'vitest';
import { dbStore } from '@/lib/db-store';
import {
  canCreatePO,
  canCreatePOForCategory,
  canCreatePOForRequirement,
  getPOMaterialScope,
} from '@/lib/access-scope';
import { isCategoryInMaterials, materialTypesHeadedBy } from '@/lib/material-types';
import { SiteRequirement, UserProfile } from '@/types';

const head = (name: string, assigned_materials?: string[]): UserProfile => ({
  id: `user-${name}`,
  name,
  phone: '9826000000',
  role: 'purchase_head',
  account_status: 'Approved',
  assigned_materials,
});

const requirement = (item_category: string): SiteRequirement =>
  ({ id: `REQ-${item_category}`, site_id: 'site-odi', item_category, status: 'Approved' }) as SiteRequirement;

describe('Purchase Head raises POs for their own materials', () => {
  it('lets Purchase Heads, Purchase Associates and the Director raise POs, and not Site Engineers', () => {
    expect(canCreatePO('purchase_head')).toBe(true);
    expect(canCreatePO('purchaser')).toBe(true);
    expect(canCreatePO('director')).toBe(true);
    expect(canCreatePO('site_engineer')).toBe(false);
  });

  it('takes a head’s materials from their account first', () => {
    const vijay = head('Vijay Sahu Sir', ['Steel']);
    expect(getPOMaterialScope(vijay)).toEqual(['Steel']);
    expect(canCreatePOForRequirement(requirement('Steel'), vijay)).toBe(true);
    expect(canCreatePOForRequirement(requirement('Bitumen'), vijay)).toBe(false);
  });

  it('falls back to the materials the client’s sheet gives the head by name', () => {
    const yogesh = head('Yogesh Sir');
    expect(getPOMaterialScope(yogesh)).toEqual(
      expect.arrayContaining(['Cement', 'Steel', 'Sand', 'Gitti', 'Murum', 'Rental Vehicle'])
    );
    expect(canCreatePOForRequirement(requirement('Cement'), yogesh)).toBe(true);
    expect(canCreatePOForRequirement(requirement('Diesel'), yogesh)).toBe(false);
    expect(canCreatePOForRequirement(requirement('Steel, Cement'), yogesh)).toBe(true);
  });

  it('matches either of two heads named together, and spelling variants of a material', () => {
    expect(materialTypesHeadedBy('Sandeep Choudhary').map((t) => t.category)).toEqual(['Spare Parts']);
    expect(materialTypesHeadedBy('Praveen Shrivastav Sir').map((t) => t.category)).toEqual(['Spare Parts']);
    expect(materialTypesHeadedBy('Ram')).toEqual([]);
    expect(materialTypesHeadedBy('Vijay Kumar')).toEqual([]);
    expect(isCategoryInMaterials('Bitumin', ['Bitumen'])).toBe(true);
    expect(isCategoryInMaterials('Murrum', ['Murum'])).toBe(true);
    expect(isCategoryInMaterials('Cement', ['Steel'])).toBe(false);
  });

  it('limits in-house store purchases to the head’s materials', () => {
    const piyush = head('Piyush Sir');
    expect(canCreatePOForCategory('Shuttering Plates', piyush)).toBe(true);
    expect(canCreatePOForCategory('Site Maintenance Items', piyush)).toBe(true);
    expect(canCreatePOForCategory('Mess Item', piyush)).toBe(false);
    expect(canCreatePOForCategory('Mess Item', head('Anay Sir'))).toBe(true);
  });

  it('puts no limit on Purchase Associates, the Director, or a head with no materials on record', () => {
    const associate: UserProfile = { id: 'u-a', name: 'Alok Khandelwal', phone: '1', role: 'purchaser' };
    const director: UserProfile = { id: 'u-d', name: 'Amar Singhania', phone: '2', role: 'director' };
    expect(getPOMaterialScope(associate)).toBeNull();
    expect(getPOMaterialScope(director)).toBeNull();
    expect(getPOMaterialScope(head('Someone New'))).toBeNull();
    expect(canCreatePOForRequirement(requirement('Diesel'), associate)).toBe(true);
  });

  it('issues a head’s own PO straight away, without asking them to approve it', () => {
    dbStore.resetToDefaults();
    const req = dbStore.getRequirements().find((r) => r.status === 'Approved' && !r.po_id);
    expect(req).toBeDefined();
    const vendor = dbStore.getVendors()[0];
    const po = dbStore.createPO(
      {
        requirement_id: req!.id,
        site_id: req!.site_id,
        site_name: req!.site_name,
        vendor_id: vendor.id,
        vendor_name: vendor.name,
        items: [{ item_name: req!.item_category, category: req!.item_category, quantity: 1, unit: 'Nos', rate: 100, gst_percent: 18, amount: 100 }],
        sub_total: 100,
        gst_total: 18,
        grand_total: 118,
        status: 'Issued',
        created_by_id: 'user-yogesh',
        created_by_name: 'Yogesh Sir',
      } as unknown as Parameters<typeof dbStore.createPO>[0],
      'Yogesh Sir',
      'purchase_head'
    );
    expect(po.status).toBe('Issued');
    expect(dbStore.getRequirements().find((r) => r.id === req!.id)?.po_id).toBe(po.id);
  });
});
