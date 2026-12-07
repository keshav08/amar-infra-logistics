import { describe, it, expect } from 'vitest';
import { getTabBadges } from '@/lib/badges';
import { DIRECTOR_NOTICES } from '@/lib/notice-routing';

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

  describe('Payments: nothing until the invoice is in, then only whoever acts next', () => {
    const pay = (id: string, status: string, billed: boolean, extra: Record<string, unknown> = {}) => ({
      id,
      status,
      site_id: 'site-a',
      po_id: 'x',
      amount_to_pay: 1000,
      amount_paid: 0,
      bill_amount: billed ? 1000 : 0,
      ...extra,
    });
    const payments = [
      pay('awaiting-invoice', 'Pending', false),
      pay('to-approve', 'Pending', true),
      pay('to-release', 'Approved', true),
      pay('part-paid', 'Partially Paid', true, { amount_paid: 400, balance_outstanding: 600 }),
      pay('paid', 'Paid', true),
    ] as never[];

    it('a payment still waiting for its invoice counts for nobody', () => {
      const only = [payments[0]] as never[];
      for (const role of ['director', 'purchase_head', 'purchaser']) {
        expect(getTabBadges(user(role), { ...empty, payments: only }).payments, role).toBe(0);
      }
    });

    it('the Director counts the invoiced payments to approve', () => {
      expect(getTabBadges(user('director'), { ...empty, payments }).payments).toBe(1);
    });

    it('the purchase team counts the approved payments still to release, part paid included', () => {
      expect(getTabBadges(user('purchaser'), { ...empty, payments }).payments).toBe(2);
      expect(getTabBadges(user('purchase_head'), { ...empty, payments }).payments).toBe(2);
    });

    it('a Site Engineer counts none', () => {
      expect(getTabBadges(user('site_engineer', { assigned_site_ids: ['site-a'] }), { ...empty, payments }).payments).toBe(0);
    });
  });

  it('counts on the POs tab the approved requirements waiting for a PO, for the purchase team who raise POs', () => {
    const ordered = { ...approvedReq, id: 'R6', po_id: 'PO-1' };
    const data = { ...empty, requirements: [steelReq, approvedReq, ordered] as never[] };
    expect(getTabBadges(user('purchaser'), data).pos).toBe(1);
    expect(getTabBadges(user('director'), data).pos).toBe(0);
    expect(getTabBadges(user('site_engineer', { assigned_site_ids: ['site-a'] }), data).pos).toBe(0);
  });

  it('the Director counts requirements to decide only when the notice table sends new requirements to them', () => {
    const data = { ...empty, requirements: [steelReq, bitumenReq] as never[] };
    expect(getTabBadges(user('director'), data).requirements).toBe(0);
    const routed = { ...DIRECTOR_NOTICES, newRequirement: true };
    expect(getTabBadges(user('director'), data, routed).requirements).toBe(2);
  });

  it('the Director counts receipts only at sites with no Site Engineer, and no challans to dispatch', () => {
    const line = [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }];
    const users = [user('site_engineer', { assigned_site_ids: ['site-a'] })] as never[];
    const challans = [
      { id: 'c1', po_id: 'po1', status: 'Dispatched', site_to_id: 'site-a', lines: [] },
      { id: 'c2', po_id: 'po2', status: 'Dispatched', site_to_id: 'head-office', lines: [] },
    ] as never[];
    const pos = [
      { id: 'po1', status: 'Issued', site_id: 'site-a', items: line },
      { id: 'po2', status: 'Issued', site_id: 'head-office', items: line },
    ] as never[];
    const director = getTabBadges(user('director'), { ...empty, users, challans, pos });
    expect(director.grn).toBe(1);
    expect(director.challan).toBe(0);
    expect(getTabBadges(user('purchaser'), { ...empty, users, challans, pos }).challan).toBe(2);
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

describe('advances on the badges', () => {
  const pos = [{ id: 'po1', status: 'Issued', site_id: 'site-a', items: [{ id: 'l', item_name: 'Steel', quantity: 10, unit: 'MT' }] }] as never[];
  const advances = [
    { po_id: 'po1', status: 'Requested' },
    { po_id: 'po1', status: 'Approved' },
    { po_id: 'po1', status: 'Paid' },
    { po_id: 'po-gone', status: 'Requested' },
  ] as never[];
  it('the Director counts the advances to approve on POs; the purchase team, the approved ones to pay on Payments', () => {
    expect(getTabBadges(user('director'), { ...empty, pos, advances })).toMatchObject({ pos: 1, payments: 0 });
    expect(getTabBadges(user('purchaser'), { ...empty, pos, advances })).toMatchObject({ pos: 0, payments: 1 });
    expect(getTabBadges(user('site_engineer', { assigned_site_ids: ['site-a'] }), { ...empty, pos, advances })).toMatchObject({ pos: 0, payments: 0 });
  });
});
