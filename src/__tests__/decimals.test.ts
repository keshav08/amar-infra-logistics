import { describe, it, expect, beforeEach, vi } from 'vitest';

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

import { dbStore } from '@/lib/db-store';
import { lineAmount, lineValueAt, parseNumberInput, poTotals, subtractQty, sumMoney, sumQty, formatQty } from '@/lib/amounts';
import { buildCsv } from '@/lib/csv-export';
import { defaultChallanLines, invoiceSettlement, poDeliveryMatrix, returnableQty } from '@/lib/finance';
import type { PurchaseOrder } from '@/types';
import { ENGINEER, REQUIRED_PHOTOS, dispatchLines as dispatch, line, raisePOWith as raisePO, receiveLines as receive } from './helpers/lifecycle-fixtures';

/**
 * Item 38 of the client's list: quantities to 3 decimals, rates and money to the paisa. A challan of 111.72 CUM was
 * saved as 111.7 and left the PO Partially Received for ever; a ₹4,700.50 invoice showed as ₹4,701.
 */
const poNow = (id: string) => dbStore.getPOById(id)!;
const matrixOf = (po: PurchaseOrder) => poDeliveryMatrix(po, dbStore.getChallans(), dbStore.getGRNs());
const rowsOf = (po: PurchaseOrder) => dbStore.getPayments().filter((p) => p.po_id === po.id);

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('amounts to the paisa', () => {
  it('15.12 × ₹10,000 is ₹1,51,200.00, and the PO adds up to the paisa', () => {
    expect(lineAmount(15.12, 10000)).toBe(151200);
    expect(poTotals([{ quantity: 15.12, rate: 10000, gst_percent: 18 }])).toEqual({ base: 151200, tax: 27216, freight: 0, otherCharges: 0, chargesTax: 0, grandTotal: 178416 });
    // 111.72 CUM at ₹3,456.78 is ₹3,86,191.4616: kept to the paisa, not rounded to the rupee
    expect(lineAmount(111.72, 3456.78)).toBe(386191.46);
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(sumQty([111.7, 0.02])).toBe(111.72);
    expect(subtractQty(111.72, 111.7)).toBe(0.02);
  });

  it('a typed number is kept as typed; an empty box is nothing, not 0', () => {
    expect(parseNumberInput('')).toBeUndefined();
    expect(parseNumberInput('111.72')).toBe(111.72);
    expect(parseNumberInput('0.025')).toBe(0.025);
    expect(parseNumberInput('1,51,200.50')).toBe(151200.5);
    expect(parseNumberInput('abc')).toBeUndefined();
    expect(formatQty(111.72)).toBe('111.72');
    expect(formatQty(0.025)).toBe('0.025');
  });

  it('exports numbers without binary noise', () => {
    expect(buildCsv(['qty', 'amount'], [[0.1 + 0.2, 111.72 * 3]])).toBe('qty,amount\n0.3,335.16');
  });
});

describe('a challan of 111.72 against 111.72 ordered', () => {
  it('saves 111.72, leaves nothing outstanding and the PO Received', () => {
    const po = raisePO([line('cum', 'Crushed Aggregate 20mm', 'CUM', 111.72, 1250)]);
    const { grns } = receive(dispatch(po, [{ lineId: 'cum', qty: 111.72 }]));

    expect(grns[0].qty_received).toBe(111.72);
    expect(poNow(po.id).status).toBe('Received');
    expect(matrixOf(po)[0]).toMatchObject({ ordered: 111.72, received: 111.72, outstandingToSend: 0 });
    expect(dbStore.getDirectReceiptLines(po.id)[0].toReceive).toBe(0);
  });

  it('in two lots, 111.7 then 0.02, the second closes the PO', () => {
    const po = raisePO([line('cum', 'Crushed Aggregate 20mm', 'CUM', 111.72, 1250)]);
    receive(dispatch(po, [{ lineId: 'cum', qty: 111.7 }]));
    expect(poNow(po.id).status).toBe('Partially Received');
    expect(matrixOf(po)[0].outstandingToSend).toBe(0.02);

    receive(dispatch(po, [{ lineId: 'cum', qty: 0.02 }]));
    expect(poNow(po.id).status).toBe('Received');
  });

  it('without a challan, the same 111.72 closes the PO', () => {
    const po = raisePO([line('cum', 'Crushed Aggregate 20mm', 'CUM', 111.72, 1250)], false);
    dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'cum', qty_received: 111.72 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    expect(poNow(po.id).status).toBe('Received');
  });
});

describe('Fill Remaining Qty', () => {
  it('proposes exactly what is left to 3 decimals', () => {
    const po = raisePO([line('cum', 'Crushed Aggregate 20mm', 'CUM', 111.72, 1250), line('mt', 'Stone Dust', 'MT', 20.5, 900)]);
    receive(dispatch(po, [{ lineId: 'cum', qty: 100.005 }, { lineId: 'mt', qty: 0.025 }]));
    const proposed = defaultChallanLines(po, matrixOf(po));
    expect(proposed.map((l) => l.qty_sent_site)).toEqual([11.715, 20.475]);
  });
});

describe('lots priced against their PO line', () => {
  it('add up exactly to the PO total, freight and GST included', () => {
    const po = raisePO([line('cum', 'Crushed Aggregate 20mm', 'CUM', 111.72, 1234.56, 18, 5000)]);
    for (const qty of [33.33, 44.44, 33.95]) receive(dispatch(po, [{ lineId: 'cum', qty }]));

    expect(poNow(po.id).status).toBe('Received');
    const lotValues = rowsOf(po).map((p) => p.three_way_match!.grn_calculated_value);
    expect(lotValues).toHaveLength(3);
    expect(sumMoney(lotValues)).toBe(po.grand_total);
    expect(lineValueAt(po.items[0], 111.72)).toBe(po.grand_total);
    // Every lot is to the paisa
    for (const v of lotValues) expect(Math.round(v * 100) / 100).toBe(v);
  });
});

describe('an invoice of ₹12,000.50', () => {
  it('is saved to the paisa and its bill owes ₹12,000.50', () => {
    const po = raisePO([line('cum', 'Crushed Aggregate 20mm', 'CUM', 10, 1017, 18)]);
    receive(dispatch(po, [{ lineId: 'cum', qty: 10 }]));
    dbStore.addInvoice(
      {
        invoice_number: 'DEC/12000.50',
        po_id: po.id,
        po_number: po.po_number,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-12-08',
        amount: 12000.5,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-purchaser',
        uploaded_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    const inv = dbStore.getInvoices().find((i) => i.invoice_number === 'DEC/12000.50')!;
    expect(inv.amount).toBe(12000.5);
    expect(rowsOf(po)[0].bill_amount).toBe(12000.5);
    expect(invoiceSettlement(inv, dbStore.getPayments())).toMatchObject({ settled: 0, balance: 12000.5 });
  });
});

describe('a return of 0.25', () => {
  it('saves, and leaves exactly 9.75 that can still be sent back', () => {
    const po = raisePO([line('bag', 'OPC 53 Cement', 'Bags', 10, 400)]);
    receive(dispatch(po, [{ lineId: 'bag', qty: 10 }]));
    const credit = sumMoney([lineAmount(0.25, 400), 18]);
    const ret = dbStore.addPurchaseReturn(
      {
        return_number: 'RET-QUARTER',
        po_id: po.id,
        po_number: po.po_number,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_id: po.site_id,
        site_name: po.site_name,
        date: '2026-12-08',
        reason: 'damaged',
        status: 'Raised',
        photos: [],
        debit_note_amount: credit,
        lines: [{ id: 'rl-1', return_id: '', item_name: 'OPC 53 Cement', qty_returned: 0.25, unit: 'Bags', unit_rate: 400, total_deduction: credit }],
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    expect(credit).toBe(118);
    expect(ret.lines[0].qty_returned).toBe(0.25);
    expect(
      returnableQty({ poId: po.id, itemName: 'OPC 53 Cement', grns: dbStore.getGRNs(), challans: dbStore.getChallans(), priorReturns: dbStore.getPurchaseReturns() })
    ).toBe(9.75);
  });
});
