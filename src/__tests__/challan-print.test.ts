import { describe, it, expect } from 'vitest';
import { generateDeliveryChallanPDF, generatePOPDF, typedChallanRemarks } from '@/lib/pdf-generator';
import { nextChallanNumber } from '@/lib/challan-group';
import { requirementPersonNote } from '@/lib/purchase-person';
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
    for (const part of ['DELIVERY CHALLAN', 'DC-2026-0007', 'OD-01 Narbhangpur Odisha', 'Vehicle No.: CG 04 AB 1234', '(AGAINST PO:)', '(PO-2026-0042-AQ)', 'Incharge: Ramesh Mohanty', '9826100099']) {
      expect(text).toContain(part);
    }
  });

  it('never names the party (Karan, 23 Dec); our own store is still named', () => {
    const text = generateDeliveryChallanPDF(challan, po).output();
    expect(text).not.toContain('Bajaj Trading');
    expect(text).not.toContain('DISPATCHED BY');
    const from = (site_from_name: string) =>
      generateDeliveryChallanPDF({ ...challan, po_id: '', po_number: 'IN-HOUSE-STORE', vendor_name: site_from_name, site_from_name, requirement_id: 'REQ-1' }).output();
    expect(from('Bajaj Trading Co.')).not.toContain('Bajaj Trading');
    expect(from('In-House Central Store')).toContain('(In-House Central Store)');
  });

  it('prints the quantity sent as typed, with the unit from the PO line', () => {
    const text = generateDeliveryChallanPDF(challan, po).output();
    expect(text).toContain('111.72');
    expect(text).toContain('(MT)');
    // Karan, 22 Dec: Requirement, Sent and an empty Received; the PO quantity and outstanding stay on screen
    for (const part of ['(Requirement)', '(Sent)', '(Received)', 'Dispatched by \\(signature\\)', '(Receiver signature)']) expect(text).toContain(part);
    for (const part of ['88.28', '(PO Qty)', '(Outstanding)', '(200)', 'Received at site by']) expect(text).not.toContain(part);
  });

  it('once received, the Received column stays empty and no receiver is named: the site signs on paper (Sunny, 20 Dec)', () => {
    const received: Challan = {
      ...challan,
      status: 'Received',
      received_by_name: 'Ramesh Mohanty',
      received_at: '2026-12-11T10:00:00Z',
      lines: [{ ...challan.lines[0], qty_received_site: 111.7 }],
    };
    const text = generateDeliveryChallanPDF(received, po).output();
    expect(text).toContain('(Received)');
    expect(text).not.toContain('111.7)');
    expect(text).not.toContain('Ramesh Mohanty, 11 Dec 2026');
    expect(text).toContain('(111.72)');
  });

  it('prints without a PO, for an in-house store challan', () => {
    const text = generateDeliveryChallanPDF({ ...challan, po_id: '', po_number: 'IN-HOUSE-STORE', requirement_id: 'REQ-2026-011' }).output();
    expect(text).toContain('Requirement: REQ-2026-011');
    expect(text).toContain('(No PO)');
  });

  it('a stock challan prints as the Transport Department issued it: Item, Unit, Sent, no PO columns (client 11 Dec, item 2.4)', () => {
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
    for (const part of ['Issued from Head Office stock', 'For requirement: REQ-2026-0082-5N', 'Issued by: Transport Department', '(Sent)', '(Received)', '(Nos)', '(0.75)', 'Vehicle No.: CG-07-LY-4441', '11 Dec 2026']) {
      expect(text).toContain(part);
    }
    for (const part of ['(PO Qty)', '(Outstanding)', '(Requirement)', 'Against PO']) expect(text).not.toContain(part);
  });

  it('is plain like the PO: no filled blocks (Karan, 22 Dec)', () => {
    expect(generateDeliveryChallanPDF(challan, po).output()).not.toMatch(/\n(f|f\*|B|B\*)\n/);
  });

  it('prints the requirement of the line, or of the in-house request it was sent for', () => {
    const typed = { ...challan, lines: [{ ...challan.lines[0], qty_requirement: 150.5 }] };
    expect(generateDeliveryChallanPDF(typed, po).output()).toContain('(150.5)');
    const inHouse = { ...challan, po_id: '', po_number: 'IN-HOUSE-STORE', lines: [{ ...challan.lines[0], po_line_id: 'req-REQ-1', qty_required_po: 73 }] };
    expect(generateDeliveryChallanPDF(inHouse).output()).toContain('(73)');
  });

  it('prints only remarks someone typed, not the item names or PO numbers the app filled in', () => {
    expect(typedChallanRemarks({ ...challan, remarks: 'TMT Steel  12mm' }, [{ challan, po }])).toBe('');
    expect(typedChallanRemarks({ ...challan, remarks: 'PO-2026-0042-AQ' }, [{ challan, po }])).toBe('');
    expect(typedChallanRemarks({ ...challan, remarks: 'Unload at gate 2' }, [{ challan, po }])).toBe('Unload at gate 2');
    // The box is there either way, to write on paper
    expect(generateDeliveryChallanPDF({ ...challan, remarks: undefined }, po).output()).toContain('(REMARKS:)');
  });

  it('a long challan repeats its headings on every page', () => {
    const lines = Array.from({ length: 60 }, (_, i) => ({ ...challan.lines[0], id: `x${i}`, item_name: `Part ${i} with a long name that needs more than one line of the item column to print in full` }));
    const doc = generateDeliveryChallanPDF({ ...challan, lines }, po);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.output().split('(Item Description)').length - 1).toBeGreaterThan(1);
  });
});

describe('challan numbers (Karan, 22 Dec: digits only)', () => {
  it('leave out the device tag and count on from the challans that had it', () => {
    expect(nextChallanNumber([], 'PO-2026-0102-8N')).toBe('CHAL/2026-0102/1');
    expect(nextChallanNumber(['CHAL/2026-0102-8N/1', 'CHAL/2026-0102/2', 'CHAL/2026-0103/9'], 'PO-2026-0102')).toBe('CHAL/2026-0102/3');
    expect(nextChallanNumber(['CHAL/HO/2026-082-5N/1', 'CHAL/2026-082/4'], 'REQ-2026-082-5N', 'CHAL/HO')).toBe('CHAL/HO/2026-082/2');
    expect(nextChallanNumber(['CHAL/DIRECT/1', 'CHAL/M/2026-0001'], 'DIRECT')).toBe('CHAL/DIRECT/2');
  });
});

describe('a long party name on the PO (Karan, 22 Dec)', () => {
  it('goes on to a second line of its own box, clear of the delivery site', () => {
    const long = {
      ...po, vendor_name: 'KANPUR RUBBERS - BHILAI (BRAJESH KUMAR) SUNDARAM JI', vendor_address: '', site_name: 'CG-03 (P2) Hatma Kondagaon',
      total_base_amount: 0, total_tax_amount: 0, total_freight: 0, grand_total: 0, advance_amount_paid: 0, created_by_name: 'A', created_at: '2026-12-22',
      items: [{ id: 'l1', item_name: 'Belt', unit: 'Nos', quantity: 3, rate: 1, gst_percent: 18, amount: 3 }],
    } as unknown as PurchaseOrder;
    const text = generatePOPDF(long).output();
    expect(text).not.toContain(`(${long.vendor_name.replace(/[()]/g, '\\$&')})`);
    expect(text).toContain('KANPUR RUBBERS');
  });
});

describe('the person a request is for, in the Requests list (Karan, 22 Dec)', () => {
  it('shows beside a material, and is not repeated where it is already the subject', () => {
    expect(requirementPersonNote({ item_category: 'Diesel', purchase_person_name: 'ARVIND SIR' })).toBe('For ARVIND SIR');
    expect(requirementPersonNote({ item_category: '', purchase_person_name: 'YOGESH SIR' })).toBeUndefined();
    expect(requirementPersonNote({ item_category: 'Diesel' })).toBeUndefined();
  });
});
