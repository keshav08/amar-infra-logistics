import { describe, it, expect } from 'vitest';
import type { InvoiceQueueRow } from '@/lib/invoice-queue';
import { creditorOwnerOf, groupByOwner, invoiceQueueCsv, invoiceQueuePdf, NO_OWNER_LABEL } from '@/lib/invoice-queue-export';

/** Changes.pdf 7.1: "how many of Piyush sir's invoices are pending", as a PDF and an Excel sheet, per creditor owner. */
const now = new Date('2026-12-10T06:00:00Z');
const row = (po: string, vendor: string, toInvoice: number, first: string, last = first): InvoiceQueueRow =>
  ({
    po: { id: po, po_number: `PO-2026-${po}`, vendor_id: `v-${vendor}`, vendor_name: vendor, site_name: 'Rajnandgaon' },
    material: '10 MT TMT Steel',
    poValue: toInvoice,
    receivedValue: toInvoice,
    invoicedSoFar: 0,
    balanceToInvoice: toInvoice,
    firstReceivedAt: first,
    lastReceivedAt: last,
    grnIds: [],
  }) as unknown as InvoiceQueueRow;

const vendors = [
  { id: 'v-SSTL', name: 'SSTL', assigned_owner: 'Piyush' },
  { id: 'v-BAJAJ TRADING', name: 'BAJAJ TRADING', assigned_owner: 'Yogesh' },
  { id: 'v-GANPATI', name: 'GANPATI STONE CRUSHER', assigned_owner: 'piyush' },
  { id: 'v-X', name: 'X TRADERS', assigned_owner: 'General' },
];
const ownerOf = (r: InvoiceQueueRow) => creditorOwnerOf(vendors, r.po.vendor_id, r.po.vendor_name);
const rows = [
  row('0071', 'SSTL', 324500.5, '2026-12-01T05:00:00Z', '2026-12-04T05:00:00Z'),
  row('0056', 'BAJAJ TRADING', 177600, '2026-11-20T05:00:00Z'),
  row('0072', 'SSTL', 1000, '2026-12-09T05:00:00Z'),
  row('0080', 'X TRADERS', 500, '2026-12-10T05:00:00Z'),
];

describe('a vendor\'s creditor owner', () => {
  it('is found by id, else by name; "General" is none', () => {
    expect(creditorOwnerOf(vendors, 'v-SSTL', 'whatever')).toBe('Piyush');
    expect(creditorOwnerOf(vendors, undefined, ' bajaj trading ')).toBe('Yogesh');
    expect(creditorOwnerOf(vendors, 'v-X', 'X TRADERS')).toBeUndefined();
    expect(creditorOwnerOf(vendors, 'v-none', 'NOBODY')).toBeUndefined();
  });
});

describe('POs waiting for an invoice, by creditor owner', () => {
  it('groups A to Z with the vendors that have no owner last, each with its count and amount', () => {
    expect(groupByOwner(rows, ownerOf).map(({ owner, count, amount }) => ({ owner, count, amount }))).toEqual([
      { owner: 'Piyush', count: 2, amount: 325500.5 },
      { owner: 'Yogesh', count: 1, amount: 177600 },
      { owner: NO_OWNER_LABEL, count: 1, amount: 500 },
    ]);
  });

  it('exports a CSV with a subtotal after each owner, the days waiting, and the total', () => {
    const { headers, rows: lines } = invoiceQueueCsv(rows, ownerOf, now);
    const col = (h: string) => headers.indexOf(h);
    expect(lines.map((l) => l[0])).toEqual(['Piyush', 'Piyush', 'Subtotal: Piyush', 'Yogesh', 'Subtotal: Yogesh', NO_OWNER_LABEL, `Subtotal: ${NO_OWNER_LABEL}`, 'Total']);
    expect(lines[0][col('Received On')]).toBe('01 Dec 2026 to 04 Dec 2026');
    expect(lines[0][col('Days Waiting')]).toBe(9);
    expect(lines[2][col('Amount To Invoice')]).toBe(325500.5);
    expect(lines[2][col('Vendor')]).toBe('2 POs');
    expect(lines[lines.length - 1][col('Amount To Invoice')]).toBe(503600.5);
  });

  it('prints a PDF with a group per owner, the subtotals and the total', () => {
    const pdf = invoiceQueuePdf(rows, { ownerOf, filters: ['Creditor owner: Piyush'], now }).output();
    expect(pdf).toContain('INVOICES NOT UPLOADED');
    expect(pdf).toContain('Filters: Creditor owner: Piyush');
    expect(pdf).toContain('Piyush: 2 POs waiting for an invoice');
    for (const figure of ['3,25,500.50', '1,77,600.00', '5,03,600.50']) expect(pdf).toContain(figure);
    expect(pdf).not.toContain('undefined');
  });
});
