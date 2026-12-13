import { describe, it, expect } from 'vitest';
import { authorizeWrite, type DeleteContext } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';

/**
 * Deleting a record (setting deleted_at) needs the Director's switch on (Changes.pdf 3.1). Before, the server let
 * anyone in the purchase team delete any PO, GRN, invoice or requirement through the API, and an engineer those of
 * their site. While the switch is on, the Director deletes anything, and anyone else only the chain of an entry they
 * made, with no money paid on it.
 */
const head = { id: 'u-head', name: 'Piyush', phone: '9000000001', role: 'purchase_head' } as PublicUser;
const associate = { id: 'u-assoc', name: 'Alok', phone: '9000000002', role: 'purchaser' } as PublicUser;
const engineer = { id: 'u-eng', name: 'Ramesh', phone: '9000000003', role: 'site_engineer', assigned_site_ids: ['site-odi'] } as PublicUser;
const director = { id: 'u-dir', name: 'Karan', phone: '9000000004', role: 'director' } as PublicUser;

const now = '2026-12-10T10:00:00.000Z';
const po = { id: 'PO-1', site_id: 'site-odi', status: 'Issued', grand_total: 100000 };
const tombstone = (id: string) => ({ id, deleted_at: now, updated_at: now });
const write = (user: PublicUser, collection: string, record: Record<string, unknown>, existing?: Record<string, unknown>, ctx?: DeleteContext) =>
  authorizeWrite(user, { collection, record }, existing, ctx).ok;
/** The switch on; PO-1 was raised by the head, REQ-1 by the engineer. */
const on: DeleteContext = { deletingOn: true, rootCreators: new Map([['po|PO-1', 'u-head'], ['requirement|REQ-1', 'u-eng']]) };
const chainOf = (kind: string, id: string) => ({ delete_root: { kind, id }, deleted_by_id: 'x', delete_remark: 'wrong' });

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

  it('is refused to everyone, the Director included, while the switch is off', () => {
    expect(write(director, 'siteprocure_pos', tombstone('PO-1'), po)).toBe(false);
    expect(write(head, 'siteprocure_pos', { ...tombstone('PO-1'), ...chainOf('po', 'PO-1') }, po)).toBe(false);
    // Accounts keep their own rule
    expect(write(director, 'siteprocure_users', { id: 'u-assoc', deleted_at: now }, { id: 'u-assoc', role: 'purchaser' })).toBe(true);
  });

  it('is allowed to the Director while the switch is on', () => {
    expect(write(director, 'siteprocure_pos', tombstone('PO-1'), po, on)).toBe(true);
  });

  it("is allowed to whoever made the entry, for its whole chain, while the switch is on", () => {
    expect(write(head, 'siteprocure_pos', { ...tombstone('PO-1'), ...chainOf('po', 'PO-1') }, po, on)).toBe(true);
    expect(write(head, 'siteprocure_grns', { ...tombstone('GRN-1'), ...chainOf('po', 'PO-1') }, { id: 'GRN-1', po_id: 'PO-1' }, on)).toBe(true);
    // Someone else's entry, or a delete that names no entry, is refused
    expect(write(associate, 'siteprocure_pos', { ...tombstone('PO-1'), ...chainOf('po', 'PO-1') }, po, on)).toBe(false);
    expect(write(head, 'siteprocure_pos', tombstone('PO-1'), po, on)).toBe(false);
    // An engineer's own requirement, with the unpaid payment row in its chain
    expect(write(engineer, 'siteprocure_requirements', { id: 'REQ-1', site_id: 'site-odi', deleted_at: now, ...chainOf('requirement', 'REQ-1') }, { id: 'REQ-1', site_id: 'site-odi' }, on)).toBe(true);
    expect(write(engineer, 'siteprocure_payments', { ...tombstone('PAY-1'), ...chainOf('requirement', 'REQ-1') }, { id: 'PAY-1', site_id: 'site-odi', amount_paid: 0 }, on)).toBe(true);
  });

  it('is the Director\'s alone once money has been paid on the record', () => {
    const paid = { id: 'PAY-1', po_id: 'PO-1', status: 'Paid', bill_amount: 5000, amount_paid: 5000 };
    expect(write(head, 'siteprocure_payments', { ...tombstone('PAY-1'), ...chainOf('po', 'PO-1') }, paid, on)).toBe(false);
    expect(write(head, 'siteprocure_advance', { ...tombstone('ADV-1'), ...chainOf('po', 'PO-1') }, { id: 'ADV-1', status: 'Paid', amount: 1000 }, on)).toBe(false);
    expect(write(director, 'siteprocure_payments', { ...tombstone('PAY-1'), ...chainOf('po', 'PO-1') }, paid, on)).toBe(true);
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
