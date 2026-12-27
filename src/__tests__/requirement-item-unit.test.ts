import { describe, expect, it } from 'vitest';
import { itemOwnUnit, startingUnit, withItemUnit } from '@/lib/po-units';

/** 27 Dec: a mess line started with "Month", and stock adds quantities without comparing units. */
const item = (name: string, default_unit: string, extra = {}) => ({ name, default_unit, category: 'Mess Items', is_active: true, ...extra });
const items = [item('KHANDA RICE', 'Kg'), item('ONION ( PYAAJ )', 'Kg'), item('OIL', 'Unit'), item('GHEE', 'Kg', { is_active: false }), item('OPC 53', 'Bags', { category: 'Cement' })];
const line = (item_name: string, extra = {}) => ({ category: 'Mess Item', item_name, unit: '', ...extra });

describe('the unit on a requirement line', () => {
  it("is the item's own from the item list, whatever the case and spacing", () => {
    expect(itemOwnUnit('Mess Item', ' khanda  rice ', items)).toBe('Kg');
    expect(itemOwnUnit('Mess Item', 'Onion ( Pyaaj )', items)).toBe('Kg');
  });

  it('is not guessed from a filler "Unit", an item taken off the list, another material or part of a name', () => {
    for (const name of ['OIL', 'GHEE', 'OPC 53', 'RICE', '']) expect(itemOwnUnit('Mess Item', name, items)).toBeUndefined();
  });

  it('starts empty for mess items, so it has to be entered, and as before for the rest', () => {
    expect(startingUnit('Mess Item', items)).toBe('');
    expect(startingUnit('Cement', items)).toBe('Bags');
    expect(startingUnit('Something else', items)).toBe('Nos');
  });

  it('follows the name, goes with it, and never replaces a typed unit', () => {
    const rice = withItemUnit(line('KHANDA RICE'), items);
    expect(rice.unit).toBe('Kg');
    expect(withItemUnit({ ...rice, item_name: 'KHANDA RICE bags' }, items).unit).toBe('');
    expect(withItemUnit(line('KHANDA RICE', { unit: 'Bags', unitTyped: true }), items).unit).toBe('Bags');
    expect(withItemUnit(line('Something new', { unit: 'Tin' }), items).unit).toBe('Tin');
  });
});
