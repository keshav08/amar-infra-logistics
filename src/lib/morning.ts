import { approvedRows, billRows, deliveryRows, oneDay, orderRows, owedAt, paymentRows, raisedRows, totalAmount, type DashboardData, type FigureRow, type OwedRow } from './dashboard-rows';
import { DUE_SOON_DAYS } from './payment-due';
import type { LifeRow } from './requirement-lifecycle';

/** The first thing seen in the morning (Sunny, 25 Dec): what moved yesterday, what is stuck and what is due for payment. */

export type MovedId = 'raised' | 'approved' | 'ordered' | 'received' | 'billed' | 'paid';
export interface Moved {
  id: MovedId;
  count: number;
  amount?: number;
}
export interface Morning {
  yesterday: string;
  moved: Moved[];
  /** Over the time their step may take, the longest over first. */
  stuck: LifeRow[];
  overdue: { count: number; amount: number };
  dueSoon: { count: number; amount: number };
  /** Unpaid with a due date up to a week from now, the latest one first. */
  due: OwedRow[];
}

export const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function morningOf(data: DashboardData, life: readonly LifeRow[], today: string): Morning {
  const yesterday = dayBefore(today);
  const on = oneDay(yesterday);
  const line = (id: MovedId, rows: readonly FigureRow[], withAmount = true): Moved => ({ id, count: rows.length, ...(withAmount ? { amount: totalAmount(rows) } : {}) });
  // Several items of one PO that came the same day are one delivery to whoever reads this
  const deliveries = deliveryRows(data, on);
  const due = owedAt(data, today, today).rows.filter((r) => r.daysLate !== undefined && r.daysLate >= -DUE_SOON_DAYS);
  const sum = (rows: OwedRow[]) => ({ count: rows.length, amount: totalAmount(rows) });
  return {
    yesterday,
    moved: [line('raised', raisedRows(data, on), false), line('approved', approvedRows(data, on), false), line('ordered', orderRows(data, on)), line('received', deliveries), line('billed', billRows(data, on)), line('paid', paymentRows(data, on))].filter((m) => m.count > 0),
    stuck: overLimit(life),
    overdue: sum(due.filter((r) => r.daysLate! > 0)),
    dueSoon: sum(due.filter((r) => r.daysLate! <= 0)),
    due,
  };
}

export const overLimit = (rows: readonly LifeRow[]): LifeRow[] => rows.filter((r) => r.over).sort((a, b) => b.over! - a.over! || a.raisedOn.localeCompare(b.raisedOn));
