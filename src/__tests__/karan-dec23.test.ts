import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { defaultChallanLines, poDeliveryMatrix } from '@/lib/finance';
import { subtractQty } from '@/lib/amounts';
import type { PurchaseOrder } from '@/types';

const src = (p: string) => readFileSync(p, 'utf8');

/** The PO in Karan's video: 4 MT ordered, 3.5 taken and sent, 3.493 weighed at site. */
const po = (closures: PurchaseOrder['short_closures'] = []) =>
  ({ id: 'po-90', items: [{ id: 's8', item_name: 'TMT Steel 8mm', quantity: 4, unit: 'MT' }], short_closures: closures }) as unknown as PurchaseOrder;
const received = (choice: 'more_to_come' | 'will_not_come') => [
  {
    po_id: 'po-90',
    status: 'Received',
    lines: [{ po_line_id: 's8', item_name: 'TMT Steel 8mm', qty_received_shop: 3.5, qty_sent_site: 3.5, qty_received_site: 3.493, short_choice: choice }],
  },
];

describe('Karan 23 Dec (video): the amounts that come by themselves on a second challan', () => {
  it('a challan that arrived short leaves nothing in stock: all of it left on the vehicle', () => {
    const [row] = poDeliveryMatrix(po(), received('more_to_come'), []);
    expect(row).toMatchObject({ sent: 3.493, leftShop: 3.5, outstandingToSend: 0.507 });
    expect(subtractQty(3.5, row.leftShop)).toBe(0);
  });

  it('what the site said will not come is neither outstanding nor filled in again', () => {
    const closed = po([{ po_line_id: 's8', item_name: 'TMT Steel 8mm', qty: 0.007 }] as unknown as PurchaseOrder['short_closures']);
    const matrix = poDeliveryMatrix(closed, received('will_not_come'), []);
    expect(matrix[0].outstandingToSend).toBe(0.5);
    expect(defaultChallanLines(closed, matrix)[0]).toMatchObject({ qty_received_shop: 0.5, qty_sent_site: 0.5 });
  });

  it('goods kept at Head Office from a challan have left the shop too', () => {
    const grns = [{ po_id: 'po-90', po_line_id: 's8', item_name: 'TMT Steel 8mm', qty_received: 0.5, kept_from_challan_id: 'c1' }];
    expect(poDeliveryMatrix(po(), received('more_to_come'), grns)[0].leftShop).toBe(4);
  });

  it('every screen that shows the stock takes it from what left the shop', () => {
    for (const file of ['ChallanDeliveryView', 'MergedChallanForm', 'POOutstandingView']) {
      expect(src(`src/components/challan/${file}.tsx`)).toMatch(/leftShop/i);
    }
  });
});

describe('Karan 23 Dec (video): "Requirement same as PO"', () => {
  it('is offered for all items and for each item, on both challan forms', () => {
    for (const file of ['ChallanDeliveryView', 'MergedChallanForm']) {
      const view = src(`src/components/challan/${file}.tsx`);
      expect(view).toContain('Requirement same as PO, all items');
      expect(view).toContain('same ? l');
      expect(view.match(/<SameAsPO\b/g)).toHaveLength(2);
    }
  });
});
