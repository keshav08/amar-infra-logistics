import { describe, it, expect } from 'vitest';
import { poStage, requirementStage, stageTone } from '@/lib/lifecycle';

const po = (status: string, extra: Record<string, unknown> = {}) => ({ id: 'po1', status, ...extra }) as never;
const none = { challans: [], grns: [], invoices: [], payments: [] };

describe('requirementStage (before a PO exists)', () => {
  it.each([
    ['Draft', 'Draft'],
    ['Submitted', 'Awaiting Purchase Head'],
    ['Query', 'Query Raised'],
    ['Rejected', 'Rejected'],
    ['Approved', 'Approved - PO Pending'],
  ])('maps requirement status %s to "%s"', (status, expected) => {
    expect(requirementStage({ status } as never, undefined, none)).toBe(expected);
  });
});

describe('poStage', () => {
  it('follows the PO from approval to issue', () => {
    expect(poStage(po('Pending Approval'), none)).toBe('PO Awaiting Approval');
    expect(poStage(po('Issued'), none)).toBe('PO Issued');
    expect(poStage(po('Cancelled'), none)).toBe('Cancelled');
  });

  it('shows In Transit while a challan has been dispatched but not received', () => {
    const challans = [{ po_id: 'po1', status: 'Dispatched' }] as never[];
    expect(poStage(po('Issued'), { ...none, challans })).toBe('In Transit');
  });

  it('ignores challans of other POs and challans that are already received', () => {
    const challans = [
      { po_id: 'other', status: 'Dispatched' },
      { po_id: 'po1', status: 'Received' },
    ] as never[];
    expect(poStage(po('Issued'), { ...none, challans })).toBe('PO Issued');
  });

  it('treats legacy challans without a status as already received', () => {
    expect(poStage(po('Issued'), { ...none, challans: [{ po_id: 'po1' }] as never[] })).toBe('PO Issued');
  });

  it('moves to Partially Received and Received from the receipts', () => {
    expect(poStage(po('Partially Received'), none)).toBe('Partially Received');
    expect(poStage(po('Received'), none)).toBe('Received');
  });

  it('is Invoiced once a received PO has a vendor invoice', () => {
    const invoices = [{ po_id: 'po1' }] as never[];
    expect(poStage(po('Received'), { ...none, invoices })).toBe('Invoiced');
  });

  it('is Settled only when every payment on the PO has been paid in full', () => {
    const invoices = [{ po_id: 'po1' }] as never[];
    const paid = { po_id: 'po1', status: 'Paid', amount_to_pay: 100, amount_paid: 100 };
    const open = { po_id: 'po1', status: 'Partially Paid', amount_to_pay: 100, amount_paid: 40 };
    expect(poStage(po('Received'), { ...none, invoices, payments: [paid] as never[] })).toBe('Settled');
    expect(poStage(po('Received'), { ...none, invoices, payments: [paid, open] as never[] })).toBe('Invoiced');
  });

  it('does not call a PO settled when there is nothing to pay yet', () => {
    const invoices = [{ po_id: 'po1' }] as never[];
    expect(poStage(po('Received'), { ...none, invoices, payments: [] })).toBe('Invoiced');
  });
});

describe('requirementStage (with a PO)', () => {
  it('shows the PO stage once a PO exists', () => {
    expect(requirementStage({ status: 'Approved', po_id: 'po1' } as never, po('Issued'), none)).toBe('PO Issued');
    expect(requirementStage({ status: 'Approved', po_id: 'po1' } as never, po('Received'), none)).toBe('Received');
  });
});

describe('stageTone', () => {
  it('colours stages by how far along they are', () => {
    expect(stageTone('Settled')).toBe('success');
    expect(stageTone('Rejected')).toBe('danger');
    expect(stageTone('Cancelled')).toBe('danger');
    expect(stageTone('In Transit')).toBe('info');
    expect(stageTone('Awaiting Purchase Head')).toBe('warning');
    expect(stageTone('Draft')).toBe('neutral');
  });
});
