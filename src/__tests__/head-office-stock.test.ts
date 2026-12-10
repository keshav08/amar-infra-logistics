import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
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
import { HEAD_OFFICE_FROM, headOfficeSiteIds, headOfficeStock } from '@/lib/head-office-stock';
import type { Challan, GoodsReceiptNote, StockLedgerEntry } from '@/types';

/** Changes.pdf point 9 with 4.1: what Head Office holds, from its receipts and the challans sent out of it. */
const sites = [
  { id: 'site-ho-live', code: 'HO', name: 'Head Office' },
  { id: 'site-odi', code: 'OD-01', name: 'OD-01 Narbhangpur Odisha' },
];
const grn = (id: string, site: string, item: string, qty: number, unit: string, at: string, po = 'PO-1'): GoodsReceiptNote =>
  ({ id, po_id: po, po_number: po, site_id: site, item_name: item, qty_received: qty, unit, created_at: at }) as GoodsReceiptNote;
const challan = (number: string, from: string, lines: [string, number][], status: Challan['status'] = 'Dispatched'): Challan =>
  ({
    id: number,
    challan_number: number,
    status,
    site_from_id: from,
    site_from_name: from === 'site-ho-live' ? HEAD_OFFICE_FROM : 'BAJAJ TRADING',
    vendor_id: 'direct',
    site_to_name: 'OD-01 Narbhangpur Odisha',
    date: '2026-12-09',
    created_at: '2026-12-09T10:00:00Z',
    lines: lines.map(([item_name, qty_sent_site]) => ({ item_name, qty_sent_site })),
  }) as unknown as Challan;
const opening = (item: string, qty: number, unit: string): StockLedgerEntry =>
  ({ id: `o-${item}`, site_id: 'site-ho-live', item_category: 'Opening stock', item_name: item, unit, opening_stock: qty, updated_at: '2026-12-01T00:00:00Z', opening_date: '2026-12-01T00:00:00.000Z' }) as StockLedgerEntry;

describe('Head Office stock', () => {
  it('finds the Head Office site by its code or name, whatever its id', () => {
    // Transport Dept counts as Head Office (T.D note, decision A)
    expect([...headOfficeSiteIds(sites)]).toEqual(['site-head-office', 'site-transport', 'site-ho-live']);
  });

  it('adds receipts at Head Office and the in-house store, takes off challans sent from it, A to Z', () => {
    const items = headOfficeStock({
      sites,
      grns: [
        grn('GRN-1', 'site-ho-live', 'Bolt', 8, 'PC', '2026-12-09T09:00:00Z'),
        grn('GRN-2', 'site-ho-live', 'nut', 8, 'PC', '2026-12-09T09:00:00Z'),
        grn('GRN-3', 'site-odi', 'Spare pump', 10, 'Nos', '2026-12-08T09:00:00Z', 'PO-STORE'),
        grn('GRN-4', 'site-odi', 'Steel', 5, 'MT', '2026-12-08T09:00:00Z'),
      ],
      pos: [{ id: 'PO-STORE', is_inhouse_store: true, vendor_name: 'Pump House' }],
      challans: [challan('CH-1', 'site-ho-live', [['Bolt', 3]]), challan('CH-2', 'site-ho-live', [['Bolt', 1]], 'Rejected'), challan('CH-3', 'shop-vendor', [['Bolt', 5]])],
      stock: [opening('Cement OPC 53', 120, 'Bags')],
    });
    expect(items.map((i) => [i.item, i.inHand, i.unit])).toEqual([
      ['Bolt', 5, 'PC'],
      ['Cement OPC 53', 120, 'Bags'],
      ['nut', 8, 'PC'],
      ['Spare pump', 10, 'Nos'],
    ]);
    const bolt = items[0];
    expect(bolt.lastReceipt).toBe('2026-12-09T09:00:00Z');
    // A rejected challan went out and came back (T.D note: a rejected stock challan returns to stock)
    expect(bolt.movements.map((m) => `${m.kind} ${m.qty} ${m.ref}`)).toEqual(['in 8 GRN-1', 'out 3 Challan CH-1', 'out 1 Challan CH-2', 'returned 1 Challan CH-2']);
    expect(items[1].lastReceipt).toBeUndefined();
  });
});

describe("the Director's opening stock", () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('is entered by the Director (or whom the Director allows), once per item, and is the first movement of the item', () => {
    const director = { id: 'user-karan', name: 'Karan', role: 'director' as const };
    expect(() => dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 8, date: '2026-12-01' }, { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' })).toThrow(
      'Only the Director, or whom the Director allows, enters the opening stock.'
    );
    expect(() => dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 0, date: '2026-12-01' }, director)).toThrow(/quantity/);
    dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 8, date: '2026-12-01' }, director);
    // A second entry is refused, with the figure already entered
    expect(() => dbStore.addOpeningStock({ itemName: ' bolt ', unit: 'PC', qty: 10, date: '2026-12-01' }, director)).toThrow(
      'Opening stock of Bolt is already entered: 8 PC as of 01 Dec 2026, by Karan. The Director corrects it, with a reason.'
    );
    const bolt = dbStore.getHeadOfficeStock().find((i) => i.key === 'bolt')!;
    expect(bolt.inHand).toBe(8);
    expect(bolt.movements).toEqual([expect.objectContaining({ kind: 'opening', qty: 8, detail: 'entered by Karan' })]);

    // The Director allows Yogesh, who enters another item, with a rate
    dbStore.setTransportSettings([{ userId: 'user-yogesh', may_enter_opening_stock: true }], director);
    const nut = dbStore.addOpeningStock({ itemName: 'Nut', unit: 'PC', qty: 5, date: '2026-12-02', rate: 12.5 }, { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' });
    expect(nut).toMatchObject({ opening_entered_by: 'Yogesh Sir', opening_rate: 12.5 });
    expect(dbStore.getHeadOfficeStock().find((i) => i.key === 'nut')!.openingRate).toBe(12.5);
  });

  it('is corrected by the Director only, with a reason kept in the audit log', () => {
    const director = { id: 'user-karan', name: 'Karan', role: 'director' as const };
    const row = dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 8, date: '2026-12-01' }, director);
    const yogesh = { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' as const };
    expect(() => dbStore.correctOpeningStock(row.id, { qty: 9, unit: 'PC', date: '2026-12-01', reason: 'Recount' }, yogesh)).toThrow('Only the Director corrects');
    expect(() => dbStore.correctOpeningStock(row.id, { qty: 9, unit: 'PC', date: '2026-12-01', reason: '  ' }, director)).toThrow('Say why');
    dbStore.correctOpeningStock(row.id, { qty: 9, unit: 'PC', date: '2026-12-01', rate: 4, reason: 'Recount on 9 Dec' }, director);
    expect(dbStore.getOpeningStock()).toEqual([
      expect.objectContaining({ opening_stock: 9, opening_rate: 4, opening_corrected_by: 'Karan', opening_correction_reason: 'Recount on 9 Dec' }),
    ]);
    const bolt = dbStore.getHeadOfficeStock().find((i) => i.key === 'bolt')!;
    expect(bolt.inHand).toBe(9);
    expect(bolt.movements[0].detail).toBe('entered by Karan, corrected by Karan');
    expect(dbStore.getAuditLogs().find((l) => l.action === 'OPENING_STOCK_CORRECTED')?.comment).toBe(
      'Opening stock of Bolt corrected from 8 PC to 9 PC at Rs. 4. Reason: Recount on 9 Dec'
    );
  });
});
