import { describe, it, expect } from 'vitest';
import { MOVEMENT_LABEL, headOfficeStock, withBalance, type HeadOfficeItem } from '@/lib/head-office-stock';
import { authorizeWrite } from '@/lib/server/access-policy';
import { openingRefusals } from '@/lib/server/stock-check';
import type { PublicUser } from '@/lib/server/login';
import type { GoodsReceiptNote, StockLedgerEntry, UserProfile } from '@/types';
import { stockCardCsv, stockCardPdf } from '@/lib/stock-card-export';
import { seesStockCard } from '@/lib/transport-dept';

/** T.D note 2: the stock card's movements, named, with the balance after each, and its PDF and Excel exports. */
const tyre: HeadOfficeItem = {
  key: 'tyre 10.00-20',
  nameKey: 'tyre 10.00-20',
  store: 'Main',
  item: 'Tyre 10.00-20',
  unit: 'Nos',
  inHand: 7.5,
  movements: [
    { date: '2026-12-01', kind: 'opening', qty: 10, ref: 'Opening stock', detail: 'entered by Karan' },
    { date: '2026-12-03T10:00:00.000Z', kind: 'out', qty: 4, ref: 'Challan CHAL/HO/0007/1', detail: 'to OD-01, issued by Transport Department (Sandeep)' },
    { date: '2026-12-04T10:00:00.000Z', kind: 'returned', qty: 1, ref: 'Challan CHAL/HO/0007/1', detail: 'returned from OD-01: short on receipt' },
    { date: '2026-12-05T10:00:00.000Z', kind: 'kept', qty: 0.5, ref: 'grn-1', detail: 'balance kept from the challan of PO-0012' },
  ],
};

describe('Head Office stock card (T.D note 2)', () => {
  it('names every movement and gives the quantity in hand after each', () => {
    expect(withBalance(tyre.movements).map((m) => [MOVEMENT_LABEL[m.kind], m.balance])).toEqual([
      ['Opening stock', 10],
      ['Sent to site', 6],
      ['Back from site', 7],
      ['Kept from challan', 7.5],
    ]);
  });

  it('exports every movement to Excel with In, Out and Balance, and the quantity in hand', () => {
    const { headers, rows } = stockCardCsv([tyre]);
    const col = (name: string) => headers.indexOf(name);
    expect(rows).toHaveLength(5);
    expect(rows[1][col('Movement')]).toBe('Sent to site');
    expect(rows[1][col('In')]).toBe('');
    expect(rows[1][col('Out')]).toBe(4);
    expect(rows[1][col('Balance')]).toBe(6);
    expect(rows[4]).toEqual(['Tyre 10.00-20', 'Nos', '', 'In hand', '', '', '', '', 7.5]);
  });

  it('prints a PDF with each item and its movements', () => {
    const pdf = stockCardPdf([tyre], { filters: ['Search: "tyre"'] }).output();
    expect(pdf).toContain('HEAD OFFICE STOCK');
    expect(pdf).toContain('Filters: Search:');
    expect(pdf).toContain('Tyre 10.00-20');
    expect(pdf).toContain('Kept from challan');
    expect(pdf).not.toContain('undefined');
  });

  it('is seen by the Director, Purchase Heads and T.D, not by engineers or other purchasers', () => {
    expect(seesStockCard({ id: 'u', role: 'director' })).toBe(true);
    expect(seesStockCard({ id: 'u', role: 'purchase_head' })).toBe(true);
    expect(seesStockCard({ id: 'u', role: 'purchaser', transport_department: true })).toBe(true);
    expect(seesStockCard({ id: 'u', role: 'purchaser' })).toBe(false);
    // Whoever issues from the main store or the mess keeps it, and sees it (demo test, 28 Dec)
    expect(seesStockCard({ id: 'u', role: 'purchaser', may_issue_from_stock: true })).toBe(true);
    expect(seesStockCard({ id: 'u', role: 'purchaser', mess_store: true })).toBe(true);
    expect(seesStockCard({ id: 'u', role: 'site_engineer', may_issue_from_stock: true })).toBe(false);
    expect(seesStockCard({ id: 'u', role: 'site_engineer' })).toBe(false);
  });
});

describe('opening stock on the server and in the movements (T.D note, decision G)', () => {
  const opening = (id: string, item: string, qty: number) =>
    ({ id, site_id: 'site-head-office', site_name: 'Head Office', item_category: 'Opening stock', item_name: item, unit: 'Nos', opening_stock: qty, received_qty: 0, issued_qty: 0, closing_stock: qty, minimum_threshold: 0, opening_date: '2026-12-01T00:00:00.000Z', opening_entered_by: 'Karan', updated_at: '2026-12-01T00:00:00.000Z' }) as StockLedgerEntry;

  it('lets whom the Director allows enter it, and only the Director correct it', () => {
    const write = (u: Partial<UserProfile>, existing?: StockLedgerEntry) =>
      authorizeWrite(u as PublicUser, { collection: 'siteprocure_stock', record: opening('o1', 'Bolt', 9) as unknown as Record<string, unknown> }, existing as unknown as Record<string, unknown>);
    expect(write({ id: 'h', role: 'purchase_head' })).toMatchObject({ ok: false, reason: 'Only the Director, or whom the Director allows, enters the opening stock.' });
    expect(write({ id: 'h', role: 'purchase_head', may_enter_opening_stock: true }).ok).toBe(true);
    expect(write({ id: 'h', role: 'purchase_head', may_enter_opening_stock: true }, opening('o1', 'Bolt', 8))).toMatchObject({ ok: false, reason: 'Only the Director corrects the opening stock.' });
    expect(write({ id: 'k', role: 'director' }, opening('o1', 'Bolt', 8)).ok).toBe(true);
  });

  it('refuses a second entry for an item, stored or in the same batch, with the figure entered', () => {
    const records = { sites: [], grns: [], pos: [], challans: [], stock: [opening('o1', 'Tyre 10.00-20', 6)] };
    const refusals = openingRefusals(records, [opening('o2', 'tyre 10.00 - 20', 4), opening('o3', 'Bolt', 2), opening('o4', 'BOLT', 3)]);
    expect([...refusals.keys()]).toEqual(['o2', 'o4']);
    expect(refusals.get('o2')).toBe('Opening stock of Tyre 10.00-20 is already entered: 6 Nos as of 01 Dec 2026, by Karan. The Director corrects it, with a reason.');
  });

  it('puts the opening stock first among the item movements, whatever day it is entered as of', () => {
    const grn = { id: 'g1', po_id: 'p', po_number: 'PO-1', site_id: 'site-head-office', item_name: 'Bolt', unit: 'Nos', qty_received: 2, created_at: '2026-11-20T00:00:00.000Z' } as GoodsReceiptNote;
    const [bolt] = headOfficeStock({ sites: [], grns: [grn], pos: [], challans: [], stock: [opening('o1', 'Bolt', 5)] });
    expect(bolt.movements.map((m) => m.kind)).toEqual(['opening', 'in']);
    expect(bolt.inHand).toBe(7);
  });
});
