import { describe, it, expect } from 'vitest';
import { afterPush, describeRecord, dismissedKey, showsRefusal, withDismissed, type NotSavedEntry } from '@/lib/not-saved';

/**
 * 12 Dec: an entry the server refuses stays on the device that made it, so the device says "Not saved", naming the
 * entry in the app's words with the server's reason, until it is dismissed or saved after all.
 */
describe('naming a refused entry', () => {
  it('uses the number people know it by', () => {
    expect(describeRecord('siteprocure_challans', { id: 'c1', challan_number: 'CHAL/HO/2026-080/2' })).toBe('Challan CHAL/HO/2026-080/2');
    expect(describeRecord('siteprocure_pos', { id: 'p1', po_number: 'PO-2026-0044-9V' })).toBe('PO PO-2026-0044-9V');
    expect(describeRecord('siteprocure_requirements', { id: 'REQ-2026-080' })).toBe('Requirement REQ-2026-080');
    expect(describeRecord('siteprocure_grns', { id: 'GRN-2026-0105', po_number: 'PO-2026-0044-9V' })).toBe('GRN GRN-2026-0105 on PO-2026-0044-9V');
    expect(describeRecord('siteprocure_payments', { id: 'pay', po_number: 'PO-2026-0044-9V' })).toBe('Payment on PO-2026-0044-9V');
    expect(describeRecord('siteprocure_stock', { id: 's', item_category: 'Opening stock', item_name: 'QA Tyre 1112' })).toBe('Opening stock of QA Tyre 1112');
    expect(describeRecord('siteprocure_credit_notes', { id: 'cn', credit_note_number: 'CN-17' })).toBe('Credit note CN-17');
    expect(describeRecord('siteprocure_unknown', { id: 'x' })).toBe('An entry');
  });

  it('says when what was refused was a delete', () => {
    expect(describeRecord('siteprocure_pos', { id: 'p1', po_number: 'PO-2026-0044-9V', deleted_at: '2026-12-12T00:00:00Z' })).toBe('Deleting PO PO-2026-0044-9V');
    expect(describeRecord('siteprocure_challans', { id: 'c1', challan_number: 'CHAL/1', deleted_at: '2026-12-12T00:00:00Z' })).toBe('Deleting challan CHAL/1');
  });
});

const challan = { id: 'c2', challan_number: 'CHAL/HO/2026-080/2', updated_at: '2026-12-12T01:00:00.000Z' };
const requirement = { id: 'REQ-2026-080', updated_at: '2026-12-12T01:00:00.000Z' };
const AT = '2026-12-12T01:00:01.000Z';
const refusedOnce = () =>
  afterPush([], [], 'siteprocure_challans', [challan, requirement], new Map([['c2', 'QA Tyre 1112 is not in hand at Head Office (0 Nos): this sends 4.']]), new Set(), AT);

describe('the list of entries not saved', () => {
  it('lists each refused entry with the reason, and nothing that was saved', () => {
    expect(refusedOnce()).toEqual<NotSavedEntry[]>([
      {
        key: 'siteprocure_challans|c2',
        collection: 'siteprocure_challans',
        id: 'c2',
        what: 'Challan CHAL/HO/2026-080/2',
        reason: 'QA Tyre 1112 is not in hand at Head Office (0 Nos): this sends 4.',
        at: AT,
        version: '2026-12-12T01:00:00.000Z',
      },
    ]);
  });

  it('keeps one notice per entry, the newest reason, and takes it off once the entry is saved', () => {
    const first = refusedOnce();
    const again = afterPush(first, [], 'siteprocure_challans', [challan], new Map([['c2', 'Another reason.']]), new Set(), AT);
    expect(again.map((e) => e.reason)).toEqual(['Another reason.']);
    // Waiting on another record ("retry") is not saved yet: the notice stays
    expect(afterPush(first, [], 'siteprocure_challans', [challan], new Map(), new Set(['c2']), AT)).toHaveLength(1);
    expect(afterPush(first, [], 'siteprocure_challans', [challan], new Map(), new Set(), AT)).toEqual([]);
    // Another collection's push leaves it alone
    expect(afterPush(first, [], 'siteprocure_pos', [{ id: 'c2' }], new Map(), new Set(), AT)).toEqual(first);
  });

  it('tells only of refusals the person is to know about, and a copy refused again leaves its notice as it was', () => {
    const first = refusedOnce();
    const notMine = () => false;
    // A copy sent again (not changed here) and refused adds nothing, and does not count as saved either
    expect(afterPush([], [], 'siteprocure_challans', [challan], new Map([['c2', 'x']]), new Set(), AT, notMine)).toEqual([]);
    expect(afterPush(first, [], 'siteprocure_challans', [challan], new Map([['c2', 'x']]), new Set(), AT, notMine)).toEqual(first);
    // History and notices are the app's own; a Site Engineer's payment task is rebuilt by the server
    expect(showsRefusal('siteprocure_app_notifications', 'purchase_head')).toBe(false);
    expect(showsRefusal('siteprocure_audit', 'director')).toBe(false);
    expect(showsRefusal('siteprocure_payments', 'site_engineer')).toBe(false);
    expect(showsRefusal('siteprocure_payments', 'purchaser')).toBe(true);
    expect(showsRefusal('siteprocure_challans', 'director')).toBe(true);
  });

  it('once dismissed, the same version refused again is not shown again; a changed one is', () => {
    const [entry] = refusedOnce();
    const dismissed = withDismissed([], [entry]);
    expect(dismissed).toEqual([dismissedKey(entry)]);
    const reason = new Map([['c2', 'Still not in hand.']]);
    expect(afterPush([], dismissed, 'siteprocure_challans', [challan], reason, new Set(), AT)).toEqual([]);
    const changed = { ...challan, updated_at: '2026-12-12T02:00:00.000Z' };
    expect(afterPush([], dismissed, 'siteprocure_challans', [changed], reason, new Set(), AT)).toHaveLength(1);
  });
});
