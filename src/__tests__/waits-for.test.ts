import { describe, it, expect } from 'vitest';
import { recordKey, waitingOn, waitsToSend } from '@/lib/waits-for';

/**
 * 12-13 Dec: what is written beside a new challan (its notice, history lines, a T.D challan's balance kept at Head
 * Office with its payment task) waits for the challan to be saved before it is sent.
 */
const challan = { collection: 'siteprocure_challans', id: 'CHAL-1' };
const notice = { id: 'NOTIF-1', title: 'Challan dispatched: CHAL/1', waits_for: challan };

describe('waiting for another record', () => {
  it('reads the record waited for, and ignores anything that does not name one properly', () => {
    expect(waitingOn(notice)).toEqual(challan);
    expect(recordKey(challan)).toBe('siteprocure_challans|CHAL-1');
    expect(waitingOn({ id: 'x' })).toBeNull();
    expect(waitingOn({ id: 'x', waits_for: { collection: 'siteprocure_challans' } })).toBeNull();
    expect(waitingOn({ id: 'x', waits_for: { collection: '', id: 'CHAL-1' } })).toBeNull();
    expect(waitingOn(null)).toBeNull();
  });

  it('holds a record back until the server holds the one it waits for', () => {
    expect(waitsToSend(notice, () => false, false)).toBe(true);
    expect(waitsToSend(notice, (r) => r.id === 'CHAL-1', false)).toBe(false);
    expect(waitsToSend({ id: 'plain' }, () => false, false)).toBe(false);
  });

  it('never holds back a record already saved: changes to it go, on a phone that never downloaded the challan too', () => {
    expect(waitsToSend(notice, () => false, true)).toBe(false);
  });
});
