import { describe, it, expect } from 'vitest';
import { getTabBadges } from '@/lib/badges';

const user = (role: string, extra: Record<string, unknown> = {}) => ({ id: `u-${role}`, name: role, role, ...extra }) as never;

const steelReq = { id: 'R1', status: 'Submitted', site_id: 'site-a', item_category: 'Steel', categories: ['Steel'] };
const bitumenReq = { id: 'R2', status: 'Submitted', site_id: 'site-a', item_category: 'Bitumen', categories: ['Bitumen'] };
const approvedReq = { id: 'R3', status: 'Approved', site_id: 'site-a', item_category: 'Steel', categories: ['Steel'] };
const queryReq = { id: 'R4', status: 'Query', site_id: 'site-a', item_category: 'Steel', categories: ['Steel'] };

const empty = { requirements: [], pos: [], challans: [], payments: [], users: [] };

describe('getTabBadges', () => {
  it('counts the requirements a Purchase Head still has to decide, within their own materials', () => {
    const head = user('purchase_head', { assigned_materials: ['Steel'] });
    const badges = getTabBadges(head, { ...empty, requirements: [steelReq, bitumenReq, approvedReq] as never[] });
    expect(badges.requirements).toBe(1);
  });

  it('counts approved requirements still waiting for a PO for the Purchase Associate', () => {
    const associate = user('purchaser');
    const badges = getTabBadges(associate, { ...empty, requirements: [steelReq, approvedReq] as never[] });
    expect(badges.requirements).toBe(1);
  });

  it('counts requirements sent back with a query for the Site Engineer, on their own sites only', () => {
    const engineer = user('site_engineer', { assigned_site_ids: ['site-a'] });
    const otherSite = { ...queryReq, id: 'R5', site_id: 'site-z' };
    const badges = getTabBadges(engineer, { ...empty, requirements: [queryReq, otherSite, steelReq] as never[] });
    expect(badges.requirements).toBe(1);
  });

  it('counts challans waiting for receipt on the GRN tab, for the engineer of that site only', () => {
    const challans = [
      { id: 'c1', status: 'Dispatched', site_to_id: 'site-a' },
      { id: 'c2', status: 'Dispatched', site_to_id: 'site-z' },
      { id: 'c3', status: 'Received', site_to_id: 'site-a' },
    ] as never[];
    const engineer = user('site_engineer', { assigned_site_ids: ['site-a'] });
    expect(getTabBadges(engineer, { ...empty, challans }).grn).toBe(1);
    expect(getTabBadges(user('purchaser'), { ...empty, challans }).grn).toBe(0);
  });

  it('counts only POs that still have something left to dispatch on the Challan tab', () => {
    const pos = [
      { id: 'po1', status: 'Issued', site_id: 'site-a', items: [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }] },
      { id: 'po2', status: 'Issued', site_id: 'site-a', items: [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }] },
      { id: 'po3', status: 'Pending Approval', site_id: 'site-a', items: [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }] },
    ] as never[];
    const challans = [
      { po_id: 'po2', status: 'Dispatched', site_to_id: 'site-a', lines: [{ po_line_id: 'l', item_name: 'Steel', qty_sent_site: 10 }] },
    ] as never[];
    expect(getTabBadges(user('purchaser'), { ...empty, pos, challans }).challan).toBe(1);
  });

  it('leaves out POs marked "Challan not required" from the Challan tab', () => {
    const line = [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }];
    const pos = [
      { id: 'po1', status: 'Issued', site_id: 'site-a', challan_required: true, items: line },
      { id: 'po2', status: 'Issued', site_id: 'site-a', challan_required: false, items: line },
      { id: 'po3', status: 'Partially Received', site_id: 'site-a', challan_required: false, items: line },
      { id: 'po4', status: 'Issued', site_id: 'site-a', items: line },
    ] as never[];
    expect(getTabBadges(user('purchaser'), { ...empty, pos }).challan).toBe(2);
  });

  it('counts pending payments the user can see, and none for a Site Engineer', () => {
    const payments = [
      { id: 'p1', status: 'Pending', site_id: 'site-a', po_id: 'x' },
      { id: 'p2', status: 'Paid', site_id: 'site-a', po_id: 'x' },
    ] as never[];
    expect(getTabBadges(user('purchaser'), { ...empty, payments }).payments).toBe(1);
    expect(getTabBadges(user('site_engineer', { assigned_site_ids: ['site-a'] }), { ...empty, payments }).payments).toBe(0);
  });

  it('counts on the POs tab the approved requirements waiting for a PO, for whoever raises POs', () => {
    const ordered = { ...approvedReq, id: 'R6', po_id: 'PO-1' };
    const data = { ...empty, requirements: [steelReq, approvedReq, ordered] as never[] };
    expect(getTabBadges(user('purchaser'), data).pos).toBe(1);
    expect(getTabBadges(user('director'), data).pos).toBe(1);
    expect(getTabBadges(user('site_engineer', { assigned_site_ids: ['site-a'] }), data).pos).toBe(0);
  });

  it('counts on the POs tab only a Purchase Head\'s own materials', () => {
    const bitumenApproved = { ...approvedReq, id: 'R7', item_category: 'Bitumen', categories: ['Bitumen'] };
    const data = { ...empty, requirements: [approvedReq, bitumenApproved] as never[] };
    expect(getTabBadges(user('purchase_head', { name: 'Vijay Sahu Sir', assigned_materials: ['Bitumen'] }), data).pos).toBe(1);
  });

  it('adds POs waiting for approval for the Director and the Purchase Head of the material', () => {
    const steelLine = [{ id: 'l', item_name: 'Steel', category: 'Steel', quantity: 10, unit: 'MT' }];
    const pos = [
      { id: 'po1', status: 'Pending Approval', site_id: 'site-a', items: steelLine },
      { id: 'po2', status: 'Issued', site_id: 'site-a', items: steelLine },
    ] as never[];
    expect(getTabBadges(user('director'), { ...empty, pos }).pos).toBe(1);
    expect(getTabBadges(user('purchase_head', { name: 'Yogesh Sir', assigned_materials: ['Steel'] }), { ...empty, pos }).pos).toBe(1);
    expect(getTabBadges(user('purchase_head', { name: 'Vijay Sahu Sir', assigned_materials: ['Bitumen'] }), { ...empty, pos }).pos).toBe(0);
    expect(getTabBadges(user('purchaser'), { ...empty, pos }).pos).toBe(0);
  });
});
