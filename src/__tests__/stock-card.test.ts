import { describe, it, expect } from 'vitest';
import { MOVEMENT_LABEL, withBalance, type HeadOfficeItem } from '@/lib/head-office-stock';
import { stockCardCsv, stockCardPdf } from '@/lib/stock-card-export';
import { seesStockCard } from '@/lib/transport-dept';

/** T.D note 2: the stock card's movements, named, with the balance after each, and its PDF and Excel exports. */
const tyre: HeadOfficeItem = {
  key: 'tyre 10.00-20',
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
    expect(seesStockCard({ id: 'u', role: 'site_engineer' })).toBe(false);
  });
});
