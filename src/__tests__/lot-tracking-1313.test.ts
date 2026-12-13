import { describe, expect, it } from 'vitest';
import { lineLotTracking } from '@/lib/lot-tracking';

const line = { id: 'l1', item_name: 'Cement OPC 53', quantity: 125 };

describe('Items & Lot Tracking (QA 1313)', () => {
  it('a received PO with no challan shows what the site received, and nothing outstanding once the rest is closed short', () => {
    const po = { id: 'PO-1', challan_required: false, short_closures: [{ po_line_id: 'l1', qty: 0.22 }] } as never;
    const lot = lineLotTracking(po, line, [], [{ po_id: 'PO-1', item_name: 'Cement OPC 53', qty_received: 124.78, po_line_id: 'l1' }]);
    expect(lot).toEqual({ ordered: 125, movedLabel: 'Received', moved: 124.78, outstanding: 0, stock: 0 });
  });

  it('a challan PO still counts what was sent from the shop', () => {
    const lot = lineLotTracking({ id: 'PO-2', challan_required: true }, line, [
      { po_id: 'PO-2', lines: [{ item_name: 'Cement OPC 53', qty_sent_site: 100, qty_received_shop: 110 }] } as never,
    ], []);
    expect(lot).toEqual({ ordered: 125, movedLabel: 'Sent', moved: 100, outstanding: 25, stock: 10 });
  });
});
