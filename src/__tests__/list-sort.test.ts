import { describe, it, expect } from 'vitest';
import { dateColumn, numberColumn, sortRows, textColumn, waitingColumn } from '@/lib/list-sort';

type Row = { id: string; date?: string; amount?: number; name?: string };
const rows: Row[] = [
  { id: 'a', date: '2026-12-01T10:00:00Z', amount: 500, name: 'Shree Cement' },
  { id: 'b', date: '2026-12-05T09:00:00Z', amount: 90, name: 'ambuja' },
  { id: 'c', amount: 1200, name: 'JSPL' },
  { id: 'd', date: '2026-11-20T08:00:00Z', name: 'Tata Steel' },
];
const ids = (list: Row[]) => list.map((r) => r.id);

describe('sorting a list', () => {
  const date = dateColumn<Row>('date', 'Date', (r) => r.date);
  const amount = numberColumn<Row>('amount', 'Amount', (r) => r.amount);
  const name = textColumn<Row>('name', 'Party', (r) => r.name);

  it('by date, newest first, with undated rows last either way', () => {
    expect(ids(sortRows(rows, date, 'desc'))).toEqual(['b', 'a', 'd', 'c']);
    expect(ids(sortRows(rows, date, 'asc'))).toEqual(['d', 'a', 'b', 'c']);
  });

  it('amounts as numbers (90 before 500 before 1200), not as text', () => {
    expect(ids(sortRows(rows, amount, 'asc'))).toEqual(['b', 'a', 'c', 'd']);
    expect(ids(sortRows(rows, amount, 'desc'))).toEqual(['c', 'a', 'b', 'd']);
  });

  it('text A to Z ignoring case, and numbers inside text in number order', () => {
    expect(ids(sortRows(rows, name, 'asc'))).toEqual(['b', 'c', 'a', 'd']);
    const pos = [{ id: 'PO-2026-0100' }, { id: 'PO-2026-0009' }, { id: 'PO-2026-0010' }];
    expect(sortRows(pos, textColumn('id', 'PO', (r) => r.id), 'asc').map((r) => r.id)).toEqual(['PO-2026-0009', 'PO-2026-0010', 'PO-2026-0100']);
  });

  it('keeps rows that compare equal in their order, and does not change the list it was given', () => {
    const same = [{ id: '1', v: 'x' }, { id: '2', v: 'x' }, { id: '3', v: 'x' }];
    expect(sortRows(same, textColumn('v', 'V', (r) => r.v), 'desc').map((r) => r.id)).toEqual(['1', '2', '3']);
    const before = ids(rows);
    sortRows(rows, date, 'desc');
    expect(ids(rows)).toEqual(before);
  });

  it('dates and amounts sort largest first on the first tap, text A to Z', () => {
    expect([date.firstDirection, amount.firstDirection, name.firstDirection]).toEqual(['desc', 'desc', 'asc']);
  });

  it('"Longest waiting" puts the oldest first, and what is not waiting (no date) last', () => {
    const waiting = waitingColumn<Row>((r) => r.date);
    expect(waiting).toMatchObject({ key: 'waiting', label: 'Longest waiting', firstDirection: 'asc' });
    expect(ids(sortRows(rows, waiting, 'asc'))).toEqual(['d', 'a', 'b', 'c']);
  });
});
