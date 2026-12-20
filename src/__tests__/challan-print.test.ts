import { describe, it, expect } from 'vitest';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import type { Challan, PurchaseOrder } from '@/types';

/** Changes.pdf 4.2: the delivery challan prints in the PO's Amar format. */
const po = {
  id: 'PO-1',
  po_number: 'PO-2026-0042-AQ',
  site_address: 'NH-26, Narbhangpur',
  site_incharge_name: 'Ramesh Mohanty',
  site_incharge_mobile: '9826100099',
  items: [{ id: 'l1', item_name: 'TMT Steel 12mm', unit: 'MT', quantity: 200 }],
} as unknown as PurchaseOrder;

const challan: Challan = {
  id: 'c1',
  challan_number: 'DC-2026-0007',
  po_id: 'PO-1',
  po_number: 'PO-2026-0042-AQ',
  vendor_id: 'v1',
  vendor_name: 'Bajaj Trading Co.',
  site_from_id: 'shop-vendor',
  site_from_name: 'Bajaj Trading Co.',
  site_to_id: 'site-odi',
  site_to_name: 'OD-01 Narbhangpur Odisha',
  date: '2026-12-10',
  vehicle_number: 'CG 04 AB 1234',
  actual_qty: 111.72,
  status: 'Dispatched',
  lines: [
    { id: 'x1', challan_id: 'c1', po_line_id: 'l1', item_name: 'TMT Steel 12mm', qty_received_shop: 111.72, qty_required_po: 200, qty_sent_site: 111.72, outstanding_qty: 88.28, stock_qty: 0 },
  ],
  attachments: {},
  created_by_id: 'u',
  created_by_name: 'Alok Khandelwal',
  created_at: '2026-12-10T08:00:00Z',
};

describe('the delivery challan PDF', () => {
  it('has the Amar letterhead title, the number, the sites, the vehicle and the PO', () => {
    const text = generateDeliveryChallanPDF(challan, po).output();
    for (const part of ['DELIVERY CHALLAN', 'DC-2026-0007', 'OD-01 Narbhangpur Odisha', 'Vehicle No.: CG 04 AB 1234', 'Against PO: PO-2026-0042-AQ', 'Incharge: Ramesh Mohanty', '9826100099']) {
      expect(text).toContain(part);
    }
  });

  it('prints the quantity sent as typed, with the unit from the PO line', () => {
    const text = generateDeliveryChallanPDF(challan, po).output();
    expect(text).toContain('111.72');
    expect(text).toContain('88.28');
    expect(text).toContain('(MT)');
    // Not received yet: no Received column, and the site's signature line is left to sign
    expect(text).not.toContain('(Received)');
    expect(text).toContain('Received at site by');
  });

  it('once received, still prints no Received column and no receiver: the site signs on paper (Sunny, 20 Dec)', () => {
    const received: Challan = {
      ...challan,
      status: 'Received',
      received_by_name: 'Ramesh Mohanty',
      received_at: '2026-12-11T10:00:00Z',
      lines: [{ ...challan.lines[0], qty_received_site: 111.7 }],
    };
    const text = generateDeliveryChallanPDF(received, po).output();
    expect(text).not.toContain('(Received)');
    expect(text).not.toContain('111.7)');
    expect(text).not.toContain('Ramesh Mohanty, 11 Dec 2026');
    expect(text).toContain('(111.72)');
  });

  it('prints without a PO, for an in-house store challan', () => {
    const text = generateDeliveryChallanPDF({ ...challan, po_id: '', po_number: 'IN-HOUSE-STORE', requirement_id: 'REQ-2026-011' }).output();
    expect(text).toContain('Requirement: REQ-2026-011');
    expect(text).not.toContain('Against PO');
  });

  it('a stock challan prints as the Transport Department issued it: Item, Unit, Quantity sent, no PO columns (client 11 Dec, item 2.4)', () => {
    const stock: Challan = {
      ...challan,
      challan_number: 'CHAL/FROM-STOCK/REQ-2026-0082-5N/1',
      po_id: '',
      po_number: 'From stock',
      requirement_id: 'REQ-2026-0082-5N',
      vendor_id: 'head-office-stock',
      vendor_name: 'Head Office (H.O.)',
      site_from_id: 'site-ho',
      site_from_name: 'Head Office (H.O.)',
      challan_date: '2026-12-11',
      vehicle_number: 'CG-07-LY-4441',
      stock_issue: true,
      issued_by_department: 'Transport Department',
      lines: [
        { id: 's1', challan_id: '', po_line_id: 'stock-tyre', item_name: 'Tyre 10.00-20', unit: 'Nos', qty_received_shop: 5, qty_required_po: 5, qty_sent_site: 5, outstanding_qty: 0, stock_qty: 0 },
        { id: 's2', challan_id: '', po_line_id: 'stock-tube', item_name: 'Tube 10.00-20', unit: 'Nos', qty_received_shop: 0.75, qty_required_po: 0.75, qty_sent_site: 0.75, outstanding_qty: 0, stock_qty: 0 },
      ],
    };
    const text = generateDeliveryChallanPDF(stock).output();
    for (const part of ['Issued from Head Office stock', 'For requirement: REQ-2026-0082-5N', 'Issued by: Transport Department', '(Quantity sent)', '(Nos)', '(0.75)', 'Vehicle No.: CG-07-LY-4441', '11 Dec 2026']) {
      expect(text).toContain(part);
    }
    for (const part of ['(PO Qty)', '(Outstanding)', 'Against PO']) expect(text).not.toContain(part);
  });
});
