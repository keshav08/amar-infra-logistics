import { describe, expect, it } from 'vitest';
import { movementOrder, type StockMovement } from '@/lib/head-office-stock';
import { stockTrail } from '@/lib/stock-view';

const m = (date: string, kind: StockMovement['kind'], qty: number, ref = kind): StockMovement => ({ date, kind, qty, ref, detail: '' });

describe('the stock trail order (QA 1312, D3)', () => {
  it('at the same moment, what came in counts before what went out', () => {
    const at = '2026-12-11T05:00:00.000Z';
    const trail = stockTrail({ movements: [m('2026-12-11T00:00:00.000Z', 'opening', 2), m(at, 'out', 5), m(at, 'in', 5)] }, '2026-12-01', '2026-12-31');
    expect(trail.rows.map((r) => r.balance)).toEqual([2, 7, 2]);
  });

  it('a bare date and a full time compare as moments', () => {
    const sorted = [m('2026-12-11T10:00:00.000Z', 'out', 1), m('2026-12-11', 'in', 1)].sort(movementOrder);
    expect(sorted.map((x) => x.kind)).toEqual(['in', 'out']);
  });

  it('the opening stock stays first, whatever moment it is dated', () => {
    const sorted = [m('2026-12-10T22:00:00.000Z', 'out', 1), m('2026-12-11T00:00:00.000Z', 'opening', 10)].sort(movementOrder);
    expect(sorted[0].kind).toBe('opening');
  });
});
