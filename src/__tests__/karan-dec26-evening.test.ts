import { beforeEach, describe, expect, it, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { keepTyped } from '@/components/challan/ChallanDeliveryView';
import { isRed, payWord } from '@/components/explorer/LifecycleParts';
import { cellText, FIGURE_LISTS } from '@/lib/dashboard-lists';
import { qtyRatesText, ratesText } from '@/lib/dashboard-rows';
import { calendarWeeks, shiftMonth } from '@/lib/date-entry';
import { dbStore } from '@/lib/db-store';
import { ourPapers } from '@/lib/our-papers';
import type { LedgerRow } from '@/lib/payment-ledger';
import { referenceLabel, referenceMissing } from '@/lib/payment-reference';
import { billsOffThePO, paymentsLedgerPdf, paymentsPartyPdf, rateDifferencePdf } from '@/lib/payments-ledger-export';
import { partyLedgers } from '@/lib/payment-ledger';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import { LIST_ORDER, STORE_LABEL } from '@/lib/stock-view';
import { dateKeyDaysFromToday } from '@/lib/utils';
import type { Challan, PaymentRecord, PurchaseOrder } from '@/types';
import { createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Karan's message, photos, videos and voice notes of 26 Dec, evening. */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };

it('cash has a voucher number, every other mode a UTR', () => {
  expect(referenceLabel('Cash')).toBe('Voucher number');
  expect(referenceLabel('NEFT/RTGS')).toMatch(/UTR/);
  expect(referenceMissing('Cash', 'payment')).toMatch(/voucher number/i);
});

describe('the calendar of a date box', () => {
  it('lays a month out in weeks from Monday', () => {
    // 1 December 2026 is a Tuesday, 1 February 2027 a Monday
    const december = calendarWeeks('2026-12');
    expect(december[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(december.flat().filter(Boolean)).toHaveLength(31);
    expect(calendarWeeks('2027-02')).toHaveLength(4);
    expect(calendarWeeks('2028-02').flat().filter(Boolean)).toHaveLength(29);
  });
  it('steps over the end of a year', () => {
    expect([shiftMonth('2026-12', 1), shiftMonth('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
  });
});

it('End of day lists say the rate of each item, before GST', () => {
  const cement = { item_name: 'Cement', unit: 'Bag', rate: 360 };
  expect(ratesText([cement])).toBe('₹360 per Bag');
  expect(ratesText([cement, { item_name: 'Sand', unit: 'Cft', rate: 45.5 }])).toBe('Cement ₹360 per Bag; Sand ₹45.50 per Cft');
  expect(ratesText([{ ...cement, rate: 0 }])).toBe('');
  for (const id of ['orders', 'deliveries', 'diesel'] as const) {
    expect(FIGURE_LISTS[id].columns.map((c) => c.label)).toContain(id === 'orders' ? 'Quantity, rate before GST' : 'Rate before GST');
    expect(FIGURE_LISTS[id].columns.reduce((n, c) => n + c.width, 0)).toBe(100);
  }
  expect(cellText({ rates: ratesText([cement]) } as never, 'rates', true)).toBe('₹360 per Bag');
});

it('the Purchase orders list says the quantity of each item beside its rate (Sunny, 28 Dec)', () => {
  const belcha = { item_name: 'BELCHA', unit: 'Nos', quantity: 4, rate: 254.23 };
  expect(qtyRatesText([belcha])).toBe('4 Nos at ₹254.23');
  expect(qtyRatesText([belcha, { item_name: 'LINE DORI', unit: 'Kg', quantity: 1250.5, rate: 190 }])).toBe('BELCHA 4 Nos at ₹254.23; LINE DORI 1,250.5 Kg at ₹190');
  // The same item at one rate is one quantity; at another rate, or in another unit, it is its own
  expect(qtyRatesText([belcha, { ...belcha, item_name: 'Belcha ', quantity: 6 }, { ...belcha, rate: 260 }])).toBe('10 Nos at ₹254.23; 4 Nos at ₹260');
  expect(qtyRatesText([{ ...belcha, rate: 0 }])).toBe('4 Nos');
  expect(qtyRatesText([])).toBe('');
});

it('a bill still to be paid never reads "Paid" in Lifecycle, and is red', () => {
  expect((['done', 'part', 'waiting', 'later', 'skipped'] as const).map((state) => payWord({ state }))).toEqual(['Paid', 'Part paid', 'Not paid', 'Payment', 'Payment']);
  expect([isRed({ at: 'paid' }), isRed({ at: 'billed' }), isRed({ at: 'billed', over: 2 }), isRed({ at: 'finished' })]).toEqual([true, false, true, false]);
});

describe('the PO amount against the bill', () => {
  const bill = (id: string, extra: Partial<PaymentRecord>): LedgerRow => ({
    kind: 'bill', id,
    payment: { id, po_id: `po-${id}`, po_number: `PO-${id}`, vendor_id: 'v', vendor_name: 'NIRMA', site_id: 's', site_name: 'Hatma', bill_number: `B-${id}`, amount_paid: 0, status: 'Approved', created_at: '2026-12-20T06:00:00Z', ...extra } as PaymentRecord,
  });
  const rows = [
    bill('1', { bill_amount: 8000, amount_to_pay: 8000, bill_po_amount: 6000, bill_difference: 2000, bill_difference_reason: 'rate_difference' }),
    bill('2', { bill_amount: 4000, amount_to_pay: 4000, bill_po_amount: 5000, bill_difference: -1000, bill_difference_reason: 'part_bill' }),
    bill('3', { bill_amount: 900, amount_to_pay: 900, bill_po_amount: 1000, bill_difference: -100, bill_difference_reason: 'discount' }),
    bill('4', { bill_amount: 500.4, amount_to_pay: 500.4, bill_po_amount: 500, bill_difference: 0.4 }),
    bill('5', { bill_amount: 7777, amount_to_pay: 7777 }),
  ];
  const ownerOf = () => 'Piyush';

  it('stands on every bill in both Payments PDFs, with totals', () => {
    for (const text of [paymentsLedgerPdf(rows, { ownerOf, filters: [] }).output(), paymentsPartyPdf(partyLedgers(rows), { ownerOfParty: () => 'Piyush', withBills: true, filters: [] }).output()]) {
      for (const word of ['PO amount', 'Difference', '6,000.00', '8,000.00', '+2,000.00', '-1,000.00', '12,500.00']) expect(text).toContain(word);
      expect(text).not.toContain('undefined');
    }
  });

  it('makes a list of its own: no part bills, no rounding, none that was never compared', () => {
    expect(billsOffThePO(rows).map((r) => r.id)).toEqual(['1', '3']);
    const text = rateDifferencePdf(rows, { ownerOf, filters: ['Period: All Time'] }).output();
    for (const word of ['RATE DIFFERENCE', '2 bills', 'PO-1', 'B-3', '+2,000.00', '-100.00', '+1,900.00', '7,000.00', '8,900.00', 'Rate difference', 'Billed above the PO: Rs. 2,000.00']) expect(text).toContain(word);
    expect(text).not.toContain('PO-2');
  });
});

describe('a challan with the PO\'s items and the store\'s', () => {
  let po: PurchaseOrder;
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    po = createTwoLinePO();
    dbStore.addOpeningStock({ itemName: 'Safety Cone', unit: 'Nos', qty: 21, date: dateKeyDaysFromToday(-3) }, karan);
  });

  it('keeps what was typed when a sync brings the PO again', () => {
    const fresh = [{ po_line_id: 'a', qty_received_shop: 0, qty_sent_site: 0, qty_required_po: 12 }, { po_line_id: 'b', qty_received_shop: 0, qty_sent_site: 0, qty_required_po: 5 }];
    expect(keepTyped(fresh, [{ ...fresh[0], qty_required_po: 10, qty_received_shop: 4, qty_sent_site: 3 }])).toEqual([{ po_line_id: 'a', qty_received_shop: 4, qty_sent_site: 3, qty_required_po: 12 }, fresh[1]]);
  });

  it('prints the requirement of a store item, and the PO\'s and the challan\'s PDF open from their records', () => {
    const entry: Omit<Challan, 'id' | 'created_at'> = {
      challan_number: '', po_id: po.id, po_number: po.po_number, requirement_id: po.requirement_id, vendor_id: po.vendor_id, vendor_name: po.vendor_name,
      site_from_id: 'shop-vendor', site_from_name: po.vendor_name, site_to_id: po.site_id, site_to_name: po.site_name, date: dateKeyDaysFromToday(0),
      vehicle_number: 'CG07LY4441', actual_qty: 4, attachments: {}, created_by_id: karan.id, created_by_name: karan.name,
      lines: [{ id: 'cl-0', challan_id: '', po_line_id: 'steel', item_name: 'TMT Steel Fe550D', qty_received_shop: 4, qty_required_po: 10, qty_sent_site: 4, outstanding_qty: 6, stock_qty: 0 }],
    };
    const saved = dbStore.addChallanWithStock(entry, po.id, { lines: [{ itemName: 'Safety Cone', unit: 'Nos', qty: 9, requirement: 17 }], vehicleNumber: 'CG07LY4441', date: dateKeyDaysFromToday(0) }, karan);
    const store = saved.find((c) => c.stock_issue)!;
    expect(store.lines[0]).toMatchObject({ qty_requirement: 17, qty_sent_site: 9 });
    expect(store.lines[0]).not.toHaveProperty('qty_kept_store');
    expect(dbStore.getHeadOfficeStock().find((i) => i.item === 'Safety Cone')?.inHand).toBe(12);
    expect(generateDeliveryChallanPDF(store).output()).toContain('(17)');
    const [poPaper] = ourPapers('orders', [po]);
    expect([poPaper.label, poPaper.number]).toEqual(['PO PDF', po.po_number]);
    expect(poPaper.make().output('datauristring')).toMatch(/^data:application\/pdf/);
    // Either half of the challan opens the whole of it
    for (const half of saved) {
      const text = ourPapers('challans', [half])[0].make().output();
      for (const item of ['(Safety Cone)', '(TMT Steel Fe550D)']) expect(text).toContain(item);
    }
    expect(ourPapers('bills', [{}])).toEqual([]);
  });
});

it('the stock lists carry the names Karan gave', () => {
  expect(LIST_ORDER.map((l) => STORE_LABEL[l])).toEqual(['Transport Department stock', 'Piyush Sir stock list', 'Anay Sir stock list (Mess item)']);
});
