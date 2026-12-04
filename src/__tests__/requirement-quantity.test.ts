import { describe, it, expect } from 'vitest';
import { requirementQuantityText } from '@/lib/requirement-quantity';
import { highestRecordNumbers, mergeHighestNumbers } from '@/lib/record-numbers';
import { dateKeyDaysFromToday } from '@/lib/utils';

describe('how much a requirement asks for', () => {
  it('a requirement raised from a slip photo says the quantity is on the photo, not "undefined undefined"', () => {
    expect(requirementQuantityText({ input_mode: 'photo', items: [], media_url: 'data:image/jpeg;base64,AAA' })).toBe(
      'Quantity on the slip photo'
    );
    expect(
      requirementQuantityText({
        input_mode: 'photo',
        items: [{ id: '1', category: 'Steel', item_name: 'Steel', quantity: 0, unit: '' }],
        steel_details: { tmt_10mm: 0, tmt_12mm: 0, tmt_16mm: 0, tmt_20mm: 0, total_ton: 0 },
      })
    ).toBe('Quantity on the slip photo');
    expect(requirementQuantityText({ input_mode: 'voice' })).toBe('Quantity in the voice note');
    expect(requirementQuantityText({ input_mode: 'typed' })).toBe('Quantity not given');
  });

  it('typed quantities are shown as entered', () => {
    expect(requirementQuantityText({ input_mode: 'typed', item_details: { item_name: 'Cement', quantity: 100, unit: 'Bags' } })).toBe('100 Bags');
    expect(
      requirementQuantityText({ input_mode: 'typed', items: [{ id: '1', category: 'Cement', item_name: 'OPC', quantity: 40, unit: 'Bags' }] })
    ).toBe('40 Bags');
    expect(
      requirementQuantityText({ input_mode: 'typed', steel_details: { tmt_10mm: 1, tmt_12mm: 1.5, tmt_16mm: 0, tmt_20mm: 0, total_ton: 2.5 } })
    ).toBe('2.5 Tons');
    expect(
      requirementQuantityText({
        input_mode: 'typed',
        items: [
          { id: '1', category: 'Steel', item_name: 'TMT', quantity: 2, unit: 'MT' },
          { id: '2', category: 'Cement', item_name: 'OPC', quantity: 40, unit: 'Bags' },
        ],
      })
    ).toBe('2 materials (Steel, Cement)');
  });
});

describe('record numbers', () => {
  it('finds the highest running number for each prefix, whatever device made it', () => {
    expect(
      highestRecordNumbers(['PAY-2026-0089', 'PAY-2026-0092-AB', 'PAY-2026-0089-RS', 'GRN-2026-0115-RS', 'REQ-2026-042-RS', 'PO-X', null, 'PAY-1'])
    ).toEqual({ 'PAY-2026-': 92, 'GRN-2026-': 115, 'REQ-2026-': 42 });
  });

  it('keeps the larger number when merging', () => {
    expect(mergeHighestNumbers({ 'PAY-2026-': 92, 'GRN-2026-': 120 }, { 'PAY-2026-': 95, 'GRN-2026-': 110, bad: NaN })).toEqual({
      'PAY-2026-': 95,
      'GRN-2026-': 120,
    });
  });
});

describe('the required-by date', () => {
  it('defaults to a week from today, in local time', () => {
    expect(dateKeyDaysFromToday(7, new Date(2026, 11, 4, 23, 30))).toBe('2026-12-11');
    expect(dateKeyDaysFromToday(7, new Date(2026, 11, 28, 0, 15))).toBe('2027-01-04');
  });
});
