import { describe, it, expect } from 'vitest';
import { siteSpendLines, spendBySite } from '@/lib/site-spend';
import { headOfficeStock } from '@/lib/head-office-stock';
import { stockCardCsv, stockCardPdf } from '@/lib/stock-card-export';
import type { Challan, GoodsReceiptNote, PurchaseOrder, SiteMaster } from '@/types';

/**
 * QA run 1112, defect 2 (T.D note, case 2): what a site spent does not count what Head Office kept off its PO. Client
 * 11 Dec, item 2.1: issuing from Head Office stock moves quantities only, so it adds nothing to any site's spend, and
 * the stock card shows no charge, even for the two demo challans charged before (defect 1 is moot).
 */
const sites = [
  { id: 'site-odi', code: 'OD-01', name: 'OD-01 Narbhangpur Odisha' },
  { id: 'site-transport-dept', code: 'TD', name: 'Transport Dept' },
] as SiteMaster[];

const po = (id: string, lines: { id: string; name: string; qty: number; rate: number; gst?: number }[], extra: Partial<PurchaseOrder> = {}): PurchaseOrder => {
  const items = lines.map((l) => ({
    id: l.id,
    item_name: l.name,
    specifications: '',
    quantity: l.qty,
    unit: 'Nos',
    rate: l.rate,
    gst_percent: l.gst ?? 0,
    amount: l.qty * l.rate,
    freight_amount: 0,
  }));
  const grand = items.reduce((s, it) => s + it.amount * (1 + it.gst_percent / 100), 0);
  return {
    id,
    po_number: id.toUpperCase(),
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    status: 'Received',
    created_at: '2026-12-11T05:00:00.000Z',
    items,
    grand_total: Math.round(grand * 100) / 100,
    ...extra,
  } as unknown as PurchaseOrder;
};

const grn = (id: string, poId: string, item: string, qty: number, siteId: string, extra: Partial<GoodsReceiptNote> = {}): GoodsReceiptNote =>
  ({ id, po_id: poId, po_number: poId.toUpperCase(), item_name: item, unit: 'Nos', qty_received: qty, site_id: siteId, created_at: '2026-12-11T06:00:00.000Z', ...extra }) as unknown as GoodsReceiptNote;

const stockChallan = (id: string, qty: number, rate: number | undefined, charge: boolean, extra: Partial<Challan> = {}): Challan =>
  ({
    id,
    challan_number: `CHAL/HO/2026-${id}/1`,
    stock_issue: true,
    charge_to_site: charge,
    site_from_id: 'site-transport-dept',
    site_from_name: 'Head Office (H.O.)',
    site_to_id: 'site-odi',
    site_to_name: 'OD-01 Narbhangpur Odisha',
    status: 'Dispatched',
    created_at: '2026-12-11T07:00:00.000Z',
    date: '2026-12-11',
    created_by_name: 'Karan',
    issued_by_department: 'Transport Department',
    lines: [{ id: 'l1', challan_id: id, po_line_id: '', item_name: 'QA Tyre 1112', unit: 'Nos', qty_received_shop: qty, qty_sent_site: qty, ...(rate !== undefined ? { rate } : {}) }],
    ...extra,
  }) as unknown as Challan;

describe('Site spend (QA 1112, defects 1 and 2)', () => {
  it('counts what Head Office kept off a site PO at Head Office, not at the site (T5 + T14: ₹900)', () => {
    const tube = po('po-0108', [{ id: 'a', name: 'QA Tube 1112', qty: 25, rate: 100 }]);
    const tyre = po('po-0112', [{ id: 'b', name: 'QA Tyre 1112', qty: 6, rate: 200 }]);
    const grns = [
      grn('g-site-1', 'po-0108', 'QA Tube 1112', 20, 'site-odi'),
      grn('g-kept', 'po-0108', 'QA Tube 1112', 5, 'site-transport-dept', { kept_from_challan_id: 'chal-0108' }),
      grn('g-site-2', 'po-0112', 'QA Tyre 1112', 4, 'site-odi'),
      grn('g-into-stock', 'po-0112', 'QA Tyre 1112', 2, 'site-transport-dept'),
    ];
    const by = spendBySite(siteSpendLines({ pos: [tube, tyre], grns, sites }));
    expect(by.get('site-odi')?.spend).toBe(2800); // 20 × 100 + 4 × 200
    expect(by.get('site-transport-dept')).toMatchObject({ spend: 900, keptFromPOs: 900 }); // 5 × 100 + 2 × 200
    // Together they are still exactly what was committed
    expect((by.get('site-odi')?.spend ?? 0) + (by.get('site-transport-dept')?.spend ?? 0)).toBe(tube.grand_total + tyre.grand_total);
  });

  it('keeps GST and a PO\'s charges in the spend, and its parts add up to its grand total to the paisa', () => {
    const odd = po('po-odd', [{ id: 'a', name: 'QA Gitti 1112', qty: 3, rate: 33.33, gst: 18 }], { grand_total: 118.01 } as Partial<PurchaseOrder>);
    const lines = siteSpendLines({ pos: [odd], grns: [grn('g', 'po-odd', 'QA Gitti 1112', 1, 'site-transport-dept')], sites });
    const by = spendBySite(lines);
    expect((by.get('site-odi')?.spend ?? 0) * 100 + (by.get('site-transport-dept')?.spend ?? 0) * 100).toBeCloseTo(11801, 6);
    expect(by.get('site-transport-dept')?.spend).toBe(39.33); // 33.33 + 18% GST
  });

  it('leaves a PO of Head Office itself, and a site PO with nothing kept, as before', () => {
    const hoPO = po('po-td', [{ id: 'a', name: 'QA Tyre 1112', qty: 12, rate: 200 }], { site_id: 'site-transport-dept' } as Partial<PurchaseOrder>);
    const sitePO = po('po-site', [{ id: 'b', name: 'QA Bolt 1112', qty: 10, rate: 5 }]);
    const by = spendBySite(
      siteSpendLines({ pos: [hoPO, sitePO], grns: [grn('g1', 'po-td', 'QA Tyre 1112', 12, 'site-transport-dept'), grn('g2', 'po-site', 'QA Bolt 1112', 10, 'site-odi')], sites })
    );
    expect(by.get('site-transport-dept')?.spend).toBe(2400);
    expect(by.get('site-odi')?.spend).toBe(50);
  });
});

describe('The stock card moves quantities only (client 11 Dec, item 2.1)', () => {
  // The demo's CHAL/HO/2026-082-5N/1 was charged ₹723.00 before item 2.1: its rate stays in the record, unused
  const items = headOfficeStock({
    sites,
    grns: [],
    pos: [],
    stock: [
      { id: 'os', site_id: 'site-transport-dept', item_name: 'QA Tyre 1112', unit: 'Nos', item_category: 'Opening stock', opening_stock: 10, updated_at: '2026-12-11T01:00:00.000Z' },
    ] as never,
    challans: [stockChallan('082', 6, 120.5, true), stockChallan('080', 4, undefined, false, { created_at: '2026-12-11T08:00:00.000Z' })],
  });
  const tyre = items[0];

  it('shows each issue from stock as a quantity out, with no charge, old or new', () => {
    expect(tyre.movements.filter((m) => m.kind === 'out').map((m) => [m.qty, m.detail])).toEqual([
      [6, 'to OD-01 Narbhangpur Odisha, issued by Transport Department (Karan)'],
      [4, 'to OD-01 Narbhangpur Odisha, issued by Transport Department (Karan)'],
    ]);
    expect(tyre.movements.some((m) => 'charged' in m)).toBe(false);
    expect(tyre.inHand).toBe(0);
  });

  it('exports and prints quantities only', () => {
    const { headers, rows } = stockCardCsv(items);
    expect(headers).toEqual(['Item', 'Unit', 'Date', 'Movement', 'Reference', 'Detail', 'In', 'Out', 'Balance']);
    expect(rows.every((r) => r.length === headers.length)).toBe(true);
    const pdf = stockCardPdf(items).output();
    expect(pdf).not.toContain('Rs. 723.00');
    expect(pdf).not.toMatch(/charged to the site/);
  });
});
