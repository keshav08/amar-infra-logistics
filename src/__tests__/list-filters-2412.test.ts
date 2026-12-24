import { describe, expect, it } from 'vitest';
import { FILTER_ALL, NO_FILTERS, filterChoices, filtersOn, matchesFilters, type FilterFacts } from '@/lib/list-filter';
import { NO_OWNER, creditorOwnerLookup } from '@/lib/invoice-queue-export';
import { poStage, poStageLookup, type LifecycleRecords } from '@/lib/lifecycle';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import type { PurchaseOrder } from '@/types';

/** Karan's PDF of 24 Dec, points 11 and 12: one filter bar on every list, and lists that open fast. */
describe('the shared filters', () => {
  const rows: FilterFacts[] = [
    { owner: 'Piyush Sir', party: 'Shree Cement', site: 'OD-01', materials: ['Cement'], status: 'Received', text: ['PO-1', 'Shree Cement'] },
    { owner: 'Arvind Sir', party: 'Indian Oil', site: 'CG-02', materials: ['Diesel', 'Petrol'], status: 'PO Issued', text: ['PO-2', undefined] },
    { party: 'Local shop', site: 'OD-01', materials: ['Cement'], status: 'PO Issued', text: ['PO-3'] },
  ];
  const pick = (change: Partial<typeof NO_FILTERS>) => rows.filter((r) => matchesFilters(r, { ...NO_FILTERS, ...change })).map((r) => r.text?.[0]);

  it('narrows by each filter, by several together, and by the search', () => {
    expect(pick({})).toEqual(['PO-1', 'PO-2', 'PO-3']);
    expect(pick({ owner: 'Piyush Sir' })).toEqual(['PO-1']);
    expect(pick({ owner: NO_OWNER })).toEqual(['PO-3']);
    expect(pick({ material: 'Petrol' })).toEqual(['PO-2']);
    expect(pick({ site: 'OD-01', status: 'PO Issued' })).toEqual(['PO-3']);
    expect(pick({ search: ' shree ' })).toEqual(['PO-1']);
    expect(pick({ party: 'Indian Oil', site: 'OD-01' })).toEqual([]);
  });

  it('offers the choices A to Z, "No creditor owner" last, and keeps the one picked', () => {
    const choices = filterChoices(rows, { ...NO_FILTERS, site: 'Closed site' });
    expect(choices.owner).toEqual(['Arvind Sir', 'Piyush Sir', NO_OWNER]);
    expect(choices.material).toEqual(['Cement', 'Diesel', 'Petrol']);
    expect(choices.site).toEqual(['CG-02', 'Closed site', 'OD-01']);
    expect(filterChoices([rows[2]], NO_FILTERS).owner).toEqual([]);
    expect(filtersOn({ ...NO_FILTERS, owner: 'x', search: 'y' })).toBe(1);
    expect(NO_FILTERS.owner).toBe(FILTER_ALL);
  });
});

describe('lookups made once for a list give the same answers as one row at a time', () => {
  const statuses = ['Issued', 'Partially Received', 'Received', 'Received', 'Cancelled', 'Pending Approval'] as const;
  const pos = statuses.map((status, i) => ({ id: `p${i}`, status, items: [], grand_total: 1000 }) as unknown as PurchaseOrder);
  const records = {
    challans: [{ po_id: 'p0', status: 'Dispatched' }],
    grns: [],
    invoices: [{ po_id: 'p2' }, { po_id: 'p3' }],
    payments: [
      { po_id: 'p2', status: 'Paid', amount_to_pay: 100, amount_paid: 100, balance_outstanding: 0 },
      { po_id: 'p3', status: 'Pending', amount_to_pay: 100, amount_paid: 0, balance_outstanding: 100 },
    ],
  } as unknown as LifecycleRecords;

  it('PO stages', () => {
    const stageOf = poStageLookup(records);
    expect(pos.map(stageOf)).toEqual(pos.map((po) => poStage(po, records)));
    expect(stageOf(pos[2])).toBe('Settled');
  });

  it('creditor owners', () => {
    const ownerOf = creditorOwnerLookup([{ id: 'v1', name: 'Shree Cement', assigned_owner: 'Piyush Sir' }, { id: 'v2', name: 'Shop', assigned_owner: 'General' }]);
    expect([ownerOf('v1', undefined), ownerOf(undefined, ' shree cement '), ownerOf('v2', 'Shop'), ownerOf(undefined, undefined)]).toEqual(['Piyush Sir', 'Piyush Sir', undefined, undefined]);
  });

  it('the invoice queue counts a bill for several POs on each of them, once', () => {
    const rows = posAwaitingInvoice([pos[2], pos[3]], { grns: [], returns: [], invoices: [{ po_id: 'p2', po_ids: ['p2', 'p3'], amount: 400 }] });
    expect(rows.map((r) => [r.po.id, r.invoicedSoFar])).toEqual([['p2', 400], ['p3', 400]]);
  });
});
