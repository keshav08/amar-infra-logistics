import { describe, it, expect } from 'vitest';
import { authorizeWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';

/**
 * Only the Director deletes records (sets deleted_at) or brings one back. Before, the server let anyone in the
 * purchase team delete any PO, GRN, invoice or requirement through the API, and an engineer those of their site.
 */
const head = { id: 'u-head', name: 'Piyush', phone: '9000000001', role: 'purchase_head' } as PublicUser;
const associate = { id: 'u-assoc', name: 'Alok', phone: '9000000002', role: 'purchaser' } as PublicUser;
const engineer = { id: 'u-eng', name: 'Ramesh', phone: '9000000003', role: 'site_engineer', assigned_site_ids: ['site-odi'] } as PublicUser;
const director = { id: 'u-dir', name: 'Karan', phone: '9000000004', role: 'director' } as PublicUser;

const now = '2026-12-10T10:00:00.000Z';
const po = { id: 'PO-1', site_id: 'site-odi', status: 'Issued', grand_total: 100000 };
const tombstone = (id: string) => ({ id, deleted_at: now, updated_at: now });
const write = (user: PublicUser, collection: string, record: Record<string, unknown>, existing?: Record<string, unknown>) =>
  authorizeWrite(user, { collection, record }, existing).ok;

describe('deleting a record', () => {
  it('is refused to the purchase team for POs, GRNs, invoices, requirements and challans', () => {
    for (const user of [head, associate]) {
      for (const collection of ['siteprocure_pos', 'siteprocure_grns', 'siteprocure_invoices', 'siteprocure_requirements', 'siteprocure_challans', 'siteprocure_vendors']) {
        expect(write(user, collection, tombstone('PO-1'), po)).toBe(false);
        // A full record with deleted_at set is a delete too
        expect(write(user, collection, { ...po, deleted_at: now }, po)).toBe(false);
      }
    }
  });

  it('is refused to an engineer, even on their own site', () => {
    expect(write(engineer, 'siteprocure_requirements', { id: 'REQ-1', site_id: 'site-odi', deleted_at: now }, { id: 'REQ-1', site_id: 'site-odi', status: 'Submitted' })).toBe(false);
    expect(write(engineer, 'siteprocure_grns', { id: 'GRN-1', site_id: 'site-odi', deleted_at: now }, { id: 'GRN-1', site_id: 'site-odi' })).toBe(false);
    // Ordinary writes on their own site still go through
    expect(write(engineer, 'siteprocure_requirements', { id: 'REQ-1', site_id: 'site-odi', status: 'Submitted' }, { id: 'REQ-1', site_id: 'site-odi', status: 'Submitted' })).toBe(true);
  });

  it('is allowed to the Director', () => {
    expect(write(director, 'siteprocure_pos', tombstone('PO-1'), po)).toBe(true);
  });

  it("still lets an invoice fold several deliveries' payment tasks into one row: unbilled, unpaid tasks only", () => {
    const delivery = { id: 'PAY-2', po_id: 'PO-1', status: 'Pending', bill_amount: 0, amount_paid: 0, amount_to_pay: 5000 };
    expect(write(associate, 'siteprocure_payments', tombstone('PAY-2'), delivery)).toBe(true);
    expect(write(associate, 'siteprocure_payments', tombstone('PAY-2'), { ...delivery, bill_amount: 5000, bill_number: 'INV-1' })).toBe(false);
    expect(write(associate, 'siteprocure_payments', tombstone('PAY-2'), { ...delivery, status: 'Partially Paid', amount_paid: 1000 })).toBe(false);
    expect(write(engineer, 'siteprocure_payments', tombstone('PAY-2'), { ...delivery, site_id: 'site-odi' })).toBe(false);
  });

  it('cannot be undone by anyone but the Director', () => {
    const deleted = { ...po, deleted_at: now };
    expect(write(head, 'siteprocure_pos', { ...po, updated_at: now }, deleted)).toBe(false);
    expect(write(director, 'siteprocure_pos', { ...po, updated_at: now }, deleted)).toBe(true);
  });

  it('leaves ordinary edits as they were', () => {
    expect(write(associate, 'siteprocure_pos', { ...po, status: 'Dispatched' }, po)).toBe(true);
    // Sending a tombstone again for a record already deleted changes nothing
    expect(write(associate, 'siteprocure_pos', tombstone('PO-1'), { ...po, deleted_at: now })).toBe(true);
  });
});
