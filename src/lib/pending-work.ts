import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn } from '@/types';
import { ageingDays, isAwaitingInvoice, outstandingAmountOf, paymentAgeDays } from './finance';
import { posAwaitingInvoice } from './invoice-queue';
import { receivedAtOf } from './step-dates';

/**
 * The Director's pending-work checklist on the home page: invoices not uploaded for goods already received, and
 * billed payments not yet made, each with how long it has waited. The client's example: material received 15 days
 * ago whose invoice is still not uploaded.
 */

/** How far back to look: work that became pending today, in the last 7 or 30 days, or all of it. */
export type PendingPeriod = 'all' | 'day' | 'week' | 'month';

export const PENDING_PERIODS: { id: PendingPeriod; label: string; days?: number }[] = [
  { id: 'all', label: 'All' },
  { id: 'day', label: 'Today', days: 1 },
  { id: 'week', label: 'Week', days: 7 },
  { id: 'month', label: 'Month', days: 30 },
];

export type WaitBucket = '0-7' | '8-15' | '16-30' | '30+';
export const WAIT_BUCKETS: WaitBucket[] = ['0-7', '8-15', '16-30', '30+'];

export function waitBucket(days: number): WaitBucket {
  if (days > 30) return '30+';
  if (days > 15) return '16-30';
  if (days > 7) return '8-15';
  return '0-7';
}

export interface InvoiceDue {
  poId: string;
  poNumber: string;
  vendorName: string;
  siteName: string;
  /** Value received and not yet invoiced. */
  value: number;
  /** Days since the oldest receipt still waiting for its invoice. */
  days: number;
}

export interface PaymentDue {
  paymentId: string;
  poNumber: string;
  vendorName: string;
  siteName: string;
  /** What is still to pay on the bill. */
  amount: number;
  /** Days since the bill (or the receipt, when the bill has no date). */
  days: number;
}

export interface PendingList<T> {
  rows: T[];
  count: number;
  buckets: Record<WaitBucket, number>;
}

export interface PendingWork {
  invoices: PendingList<InvoiceDue>;
  payments: PendingList<PaymentDue> & { amount: number };
}

interface PendingWorkData {
  challans?: (Pick<Challan, 'po_id' | 'status'> & Partial<Pick<Challan, 'po_ids' | 'lines'>>)[];
  pos: PurchaseOrder[];
  grns: (Pick<GoodsReceiptNote, 'id' | 'po_id' | 'item_name' | 'unit' | 'qty_received' | 'created_at'> & Partial<Pick<GoodsReceiptNote, 'received_date'>>)[];
  invoices: Pick<Invoice, 'po_id' | 'amount'>[];
  returns: Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'>[];
  payments: PaymentRecord[];
}

function listOf<T extends { days: number }>(rows: T[]): PendingList<T> {
  const buckets: Record<WaitBucket, number> = { '0-7': 0, '8-15': 0, '16-30': 0, '30+': 0 };
  for (const row of rows) buckets[waitBucket(row.days)]++;
  // Longest waiting first
  return { rows: [...rows].sort((a, b) => b.days - a.days), count: rows.length, buckets };
}

/** Pending work in the chosen period, over the POs given (already narrowed to the site picked, if any). */
export function pendingWork(data: PendingWorkData, period: PendingPeriod, now: Date = new Date()): PendingWork {
  const maxDays = PENDING_PERIODS.find((p) => p.id === period)?.days;
  const inPeriod = (days: number) => maxDays === undefined || days < maxDays;
  const poIds = new Set(data.pos.map((po) => po.id));

  const invoices = posAwaitingInvoice(data.pos, data)
    .map((row): InvoiceDue => {
      // From the oldest receipt still waiting for an invoice; else (all receipts billed, an amount short) the latest
      // (each from the day its goods came, as dated: QA 1112, K2)
      const waiting = data.payments
        .filter((p) => p.po_id === row.po.id && isAwaitingInvoice(p))
        .map((p) => {
          const received = data.grns.filter((g) => (p.grn_ids ?? []).includes(g.id)).map(receivedAtOf).sort();
          return received[0] ?? p.created_at;
        })
        .sort();
      const since = waiting[0] ?? row.lastReceivedAt ?? row.po.updated_at ?? row.po.created_at;
      return {
        poId: row.po.id,
        poNumber: row.po.po_number,
        vendorName: row.po.vendor_name,
        siteName: row.po.site_name,
        value: row.balanceToInvoice,
        days: ageingDays(since, now),
      };
    })
    .filter((row) => inPeriod(row.days));

  const payments = data.payments
    .filter((p) => poIds.has(p.po_id) && !isAwaitingInvoice(p) && outstandingAmountOf(p) > 0)
    .map(
      (p): PaymentDue => ({
        paymentId: p.id,
        poNumber: p.po_number,
        vendorName: p.vendor_name,
        siteName: p.site_name,
        amount: outstandingAmountOf(p),
        days: paymentAgeDays(p, now),
      })
    )
    .filter((row) => inPeriod(row.days));

  return {
    invoices: listOf(invoices),
    payments: { ...listOf(payments), amount: payments.reduce((sum, p) => sum + p.amount, 0) },
  };
}

/** The pending-work list as rows for a CSV (Karan, 8 Dec voice note): invoices not uploaded, then payments pending. */
export function pendingWorkCsv(work: PendingWork): { headers: string[]; rows: (string | number)[][] } {
  return {
    headers: ['Pending', 'PO', 'Party', 'Site', 'Amount (Rs)', 'Days waiting'],
    rows: [
      ...work.invoices.rows.map((r) => ['Invoice not uploaded', r.poNumber, r.vendorName, r.siteName, r.value, r.days]),
      ...work.payments.rows.map((r) => ['Payment pending', r.poNumber, r.vendorName, r.siteName, r.amount, r.days]),
    ],
  };
}
