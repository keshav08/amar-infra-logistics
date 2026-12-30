import { describe, expect, it } from 'vitest';
import { FIGURE_LISTS, figureListSheet, lineText } from '@/lib/dashboard-lists';
import { orderLines, qtyRatesText, ratesText, storeUseBySite, type FigureRow } from '@/lib/dashboard-rows';
import { rateWithGst, sumMoney } from '@/lib/amounts';
import { storeWords } from '@/lib/month-overview';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import type { Challan } from '@/types';

/** Karan's two voice notes and photo of 29 Dec: rates with GST in the Purchase orders list, and what the store gave a site. */

describe('rates after GST', () => {
  const paint = { item_name: 'BLACK PAINT', unit: 'Litres', quantity: 7, rate: 271.186441, gst_percent: 18, rate_incl_gst: 320 };
  const ribbon = { item_name: 'SAFETY RIBBON', unit: 'Nos', quantity: 5, rate: 100, gst_percent: 18 };
  const dori = { item_name: 'LINE DORI', unit: 'Kg', quantity: 1, rate: 190, gst_percent: 0 };

  it('is what the shop quoted with GST, or is worked out; with no GST it stays', () => {
    expect([paint, ribbon, dori].map(rateWithGst)).toEqual([320, 118, 190]);
    expect(rateWithGst({ rate: 0, gst_percent: 18 })).toBe(0);
    expect(ratesText([ribbon])).toBe('₹118 per Nos');
    expect(qtyRatesText([ribbon])).toBe('5 Nos at ₹118');
  });

  it("adds a PO's lines up to the PO amount, its freight and charges on a line of their own", () => {
    const lines = orderLines([paint, ribbon, dori], 3100);
    expect(lines.map((l) => [l.item, l.rate, l.amount])).toEqual([
      ['BLACK PAINT', 320, 2240.01], ['SAFETY RIBBON', 118, 590], ['LINE DORI', 190, 190], ['Freight and other charges', undefined, 79.99],
    ]);
    expect(sumMoney(lines.map((l) => l.amount))).toBe(3100);
    expect([lineText(lines[3], 'lineQty'), lineText(lines[3], 'lineRate')]).toEqual(['', '']);
    expect(orderLines([dori], 190)).toHaveLength(1);
    expect(orderLines([dori], 190.4)[1]).toEqual({ item: 'Rounding', unit: '', amount: 0.4 });
  });

  it('adds up in the Excel sheet too', () => {
    const def = FIGURE_LISTS.orders;
    const row = { id: 'p', day: '2026-12-29', entry: 'PO-1', number: 'PO-1', siteId: 's', site: 'A', party: 'P', status: 'Issued', tone: 'plain', amount: 3100, paid: 0, balance: 3100, lines: orderLines([paint, ribbon, dori], 3100) } as FigureRow;
    const { rows } = figureListSheet({ def, rows: [row], oneDayList: false });
    const at = rows[0].indexOf('Item amount (Rs.)');
    expect(rows[0]).toContain('Rate with GST (Rs.)');
    expect(sumMoney(rows.slice(1, 5).map((r) => r[at] as number))).toBe(3100);
  });
});

describe('goods from our store', () => {
  const issue = (siteId: string, amount?: number) => ({ siteId, site: `Site ${siteId}`, amount }) as FigureRow;

  it('are added up for the site, saying how many have no rate', () => {
    const use = storeUseBySite([issue('a', 350), issue('a', 150.5), issue('a'), issue('b', 41), issue('', 9)]);
    expect([...use]).toEqual([['a', { site: 'Site a', amount: 500.5, noRate: 1 }], ['b', { site: 'Site b', amount: 41, noRate: 0 }]]);
    expect(storeWords({ amount: 1180, fromStore: 500 })).toBe('Goods from store ₹500, ₹1,680 in all');
    expect(storeWords({ amount: 1180, fromStore: 0 })).toBe('');
  });

  const line = (id: string, item_name: string, qty: number) => ({ id, challan_id: '', po_line_id: id, item_name, unit: 'Kg', qty_received_shop: qty, qty_required_po: qty, qty_sent_site: qty, outstanding_qty: 0, stock_qty: 0 });
  const challan = {
    id: 'c', challan_number: 'CHAL/HO/1', po_id: '', po_number: '', vendor_id: 'head-office-stock', vendor_name: 'Head Office (H.O.)', site_from_name: 'Head Office (H.O.)', site_to_name: 'Site A',
    challan_date: '2026-12-02', date: '2026-12-02', vehicle_number: 'CG-1', created_by_name: 'Anay', stock_issue: true, lines: [line('1', 'KHANDA RICE', 10), line('2', 'HALDI', 2.5), line('3', 'NIRMA', 4)],
  } as unknown as Challan;
  const rates: Record<string, number> = { 'KHANDA RICE': 35, HALDI: 230 };

  it('print their rate, amount and total on the challan', () => {
    const text = generateDeliveryChallanPDF(challan, undefined, undefined, (_, l) => rates[l.item_name]).output();
    for (const part of ['(Rate \\(Rs.\\))', '(Amount \\(Rs.\\))', '(35.00)', '(350.00)', '(230.00)', '(575.00)', '(925.00)', '1 without a rate', '(Received)']) expect(text).toContain(part);
  });

  it("leave a challan of a PO's goods as it was", () => {
    const text = generateDeliveryChallanPDF({ ...challan, stock_issue: false, site_from_name: 'Shop' }, undefined, undefined, () => undefined).output();
    expect(text).not.toContain('Rate \\(Rs');
  });
});
