import { describe, expect, it } from 'vitest';
import { auditToKeep, packRecords, unpackRecords } from '@/lib/device-storage';

describe('packed records', () => {
  const back = (records: object[]) => JSON.stringify(unpackRecords(JSON.parse(JSON.stringify(packRecords(records)))));

  it('gives back the same JSON: field order, missing fields, nulls, nested values and mixed types', () => {
    const records = [
      { id: 'a', qty: 0, note: '', list: [1, { x: 'y' }] },
      { qty: 0, id: 'b', note: null },
      { id: 'c', qty: '0', note: '', list: [1, { x: 'y' }] },
      { id: 'd', qty: 0, note: '', list: [1, { x: 'y' }], gone: undefined },
      { id: 'e', on: false },
      {},
    ];
    expect(back(records)).toBe(JSON.stringify(records));
    expect(back([])).toBe('[]');
  });

  it('never shares a repeated nested value between records', () => {
    const [one, two] = unpackRecords<{ tags: string[] }>(packRecords([{ tags: ['x'] }, { tags: ['x'] }]));
    one.tags.push('y');
    expect(two.tags).toEqual(['x']);
  });

  it("packs T.D's 6,844 parts to less than half their size", () => {
    const parts = Array.from({ length: 6844 }, (_, n) => ({
      id: `stock-ho-${1765500000000 + n}-${(n * 7919).toString(36)}`, site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock',
      item_name: `03.${n}.06.0.00 OIL SEAL FW SIDE`, unit: 'Nos', opening_stock: n % 40, received_qty: 0, issued_qty: 0, closing_stock: n % 40, minimum_threshold: 0,
      opening_date: '2026-04-01T00:00:00.000Z', opening_entered_by: 'Karan', opening_rate: n % 900, stock_group: 'T.D', updated_at: '2026-12-17T19:40:22.000Z',
    }));
    expect(back(parts)).toBe(JSON.stringify(parts));
    expect(JSON.stringify(packRecords(parts)).length).toBeLessThan(JSON.stringify(parts).length / 2);
  });
});

describe('history kept on a device', () => {
  const log = (id: string, created_at: string) => ({ id, created_at });
  it('keeps the newest, every unsaved line whatever its date, and the order given', () => {
    const logs = [log('new', '2026-12-18'), log('old-unsaved', '2026-01-01'), log('mid', '2026-12-10'), log('old', '2026-02-01')];
    expect(auditToKeep(logs, (l) => l.id !== 'old-unsaved', 2).map((l) => l.id)).toEqual(['new', 'old-unsaved', 'mid']);
    expect(auditToKeep(logs, () => true, 10)).toHaveLength(4);
  });
});
