import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SameAsPOQty, fillSameAsPO, sameAsPOPairs } from '@/components/challan/SameAsPO';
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

describe('Karan 23 and 24 Dec: "Same as PO" on the challan', () => {
  it('is offered for all items and under each of the three boxes, on both challan forms', () => {
    for (const file of ['ChallanDeliveryView', 'MergedChallanForm']) {
      const view = src(`src/components/challan/${file}.tsx`);
      expect(view).toContain('Same as PO, all items');
      expect(view.match(/<SameAsPO\b/g)).toHaveLength(2);
    }
    // One box each on the phone cards and on the table
    const single = src('src/components/challan/ChallanDeliveryView.tsx');
    expect(single.match(/sameAsPOQtyBox\(line, idx, 'qty_received_shop'\)/g)).toHaveLength(2);
    expect(single.match(/sameAsPOQtyBox\(line, idx, 'qty_sent_site'\)/g)).toHaveLength(2);
    expect(src('src/components/challan/MergedChallanForm.tsx').match(/<SameAsPOQty\b/g)).toHaveLength(2);
  });

  const line = { qty_required_po: 4, qty_received_shop: 0, qty_sent_site: 0 };
  const allTicked = (l: typeof line, needs: number | undefined, left: number) => sameAsPOPairs(l, needs, left).every((p) => p.value === p.target);

  it('"all items" fills the requirement and both quantities, and empties them again', () => {
    expect(allTicked(line, 4, 4)).toBe(false);
    const filled = fillSameAsPO(line, 4, true);
    expect(filled).toEqual({ qty_required_po: 4, qty_received_shop: 4, qty_sent_site: 4 });
    expect(allTicked(filled, 4, 4)).toBe(true);
    expect(fillSameAsPO(filled, 4, false)).toEqual(line);
  });

  it('after a part delivery only what is left is filled, and a line with nothing left is not touched', () => {
    const [left] = defaultChallanLines(po(), poDeliveryMatrix(po(), received('more_to_come'), []));
    expect(fillSameAsPO(line, left.qty_sent_site, true)).toMatchObject({ qty_received_shop: 0.507, qty_sent_site: 0.507 });
    expect(fillSameAsPO(line, 0, true)).toBe(line);
    expect(allTicked(line, 4, 0)).toBe(true);
  });

  const tick = (value: number, left: number) => renderToStaticMarkup(createElement(SameAsPOQty, { box: 'Sent to Site', itemName: 'TMT Steel 8mm', value, left, ordered: 4, onFill: () => {} }));

  it('the tick under a box says when it fills only the rest, and goes when nothing is left', () => {
    expect(tick(0, 4)).toContain('Same as PO');
    expect(tick(0, 4)).not.toContain('checked');
    expect(tick(4, 4)).toContain('checked');
    expect(tick(0, 0.5)).toContain('Rest of PO');
    expect(tick(0, 0)).toBe('');
  });
});
