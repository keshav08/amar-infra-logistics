import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { mayIssueFromStock, receivesAtSite } from '@/lib/transport-dept';
import { fleetChoices, parseFleetBulkText } from '@/lib/fleet';
import { poDeliveryMatrix } from '@/lib/finance';
import { deliveriesCoveredBy } from '@/lib/invoice-billing';
import { posAwaitingInvoice } from '@/lib/invoice-queue';

const DIRECTOR = { id: 'user-director', name: 'Karan', role: 'director' as const };
const PIYUSH = { id: 'user-piyush', name: 'Piyush Sir', role: 'purchase_head' as const, may_issue_from_stock: true };
const ASSOC = { id: 'user-assoc', name: 'Assoc', role: 'purchaser' as const, full_access_entry: true };

describe('Karan Dec 11-16 enhancements (Phases 1-5)', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('Phase 1: POCreateForm blocks Enter submit, StockIssueDialog stays open on backdrop and has inline add', () => {
    const poForm = fs.readFileSync(path.resolve(process.cwd(), 'src/components/po/POCreateForm.tsx'), 'utf8');
    expect(poForm).toContain("e.key !== 'Enter'");
    expect(poForm).toContain('scrollIntoView');

    const stockDialog = fs.readFileSync(path.resolve(process.cwd(), 'src/components/requirement/StockIssueDialog.tsx'), 'utf8');
    expect(stockDialog).not.toContain('bg-slate-950/60" onClick={onClose}');
    expect(stockDialog).toContain('stock-add-item-row');
    expect(stockDialog).toContain('multi-vehicle-stock-toggle');
    expect(stockDialog).toContain('ZoomPanImage');

    const challanView = fs.readFileSync(path.resolve(process.cwd(), 'src/components/challan/ChallanDeliveryView.tsx'), 'utf8');
    expect(challanView).toContain("'qty_required_po'");
    expect(challanView).toContain('merge-po-challan-toggle');
  });

  it('Phase 2: Physical stock adjustment requires Director approval and updates Head Office in-hand stock', () => {
    dbStore.addOpeningStock({ itemName: 'QA Bolt', unit: 'Nos', qty: 100, date: '2026-12-01' }, DIRECTOR);
    expect(() =>
      dbStore.adjustHeadOfficeStock({ itemName: 'QA Bolt', unit: 'Nos', newQty: 90, date: '2026-12-15', reason: 'Physical count' }, PIYUSH)
    ).toThrow(/Director permission/i);

    dbStore.setAllowStockUpdate(true, DIRECTOR);
    const adj = dbStore.adjustHeadOfficeStock(
      { itemName: 'QA Bolt', unit: 'Nos', newQty: 90, date: '2026-12-15', reason: 'Physical count', directorName: 'Karan' },
      PIYUSH
    );
    expect(adj.issued_qty).toBe(10);
    const item = dbStore.getHeadOfficeStock().find((i) => i.item === 'QA Bolt');
    expect(item?.inHand).toBe(90);
  });

  it('Phase 2: Non-TD Purchase Head with may_issue_from_stock can issue from store', () => {
    expect(mayIssueFromStock(PIYUSH)).toBe(true);
    expect(mayIssueFromStock({ id: 'u2', role: 'purchase_head', may_issue_from_stock: false })).toBe(false);
  });

  it('Phase 3: Fleet bulk parser deduplicates, normalizes, and sorts A-Z', () => {
    const parsed = parseFleetBulkText('cg 07 ly 4441\nOD-15-B-9988, cg07ly4441\nCG04JB8821');
    expect(parsed.map((v) => v.vehicle_number)).toEqual(['CG-04-JB-8821', 'CG-07-LY-4441', 'OD-15-B-9988']);
    const merged = fleetChoices({ master: parsed, pos: [{ vehicle_number: 'MH12AB1234' }] });
    expect(merged.map((v) => v.vehicle_number)).toContain('MH-12-AB-1234');
  });

  it('Phase 4: Merged Challan updates delivery matrix and GRN receipt across multiple POs', () => {
    const po1 = dbStore.getPOs()[0];
    const po2 = dbStore.getPOs()[1];
    expect(po1).toBeTruthy();
    expect(po2).toBeTruthy();

    const line1 = po1.items[0];
    const line2 = po2.items[0];
    const mergedChallan = dbStore.addChallan(
      {
        challan_number: 'CHAL-MERGE-001',
        po_id: po1.id,
        po_number: `${po1.po_number}, ${po2.po_number}`,
        po_ids: [po1.id, po2.id],
        po_numbers: [po1.po_number, po2.po_number],
        vendor_id: po1.vendor_id,
        vendor_name: po1.vendor_name,
        site_from_id: 'shop-vendor',
        site_from_name: po1.vendor_name,
        site_to_id: po1.site_id,
        site_to_name: po1.site_name,
        date: '2026-12-15',
        vehicle_number: 'CG07LY4441',
        actual_qty: 2,
        lines: [
          {
            id: 'mcl-1',
            challan_id: '',
            po_id: po1.id,
            po_number: po1.po_number,
            po_line_id: line1.id,
            item_name: line1.item_name,
            qty_required_po: line1.quantity,
            qty_received_shop: 1,
            qty_sent_site: 1,
            outstanding_qty: Math.max(0, line1.quantity - 1),
            stock_qty: 0,
          },
          {
            id: 'mcl-2',
            challan_id: '',
            po_id: po2.id,
            po_number: po2.po_number,
            po_line_id: line2.id,
            item_name: line2.item_name,
            qty_required_po: line2.quantity,
            qty_received_shop: 1,
            qty_sent_site: 1,
            outstanding_qty: Math.max(0, line2.quantity - 1),
            stock_qty: 0,
          },
        ],
        attachments: {},
        created_by_id: DIRECTOR.id,
        created_by_name: DIRECTOR.name,
      },
      DIRECTOR.name,
      DIRECTOR.role
    );

    const m1 = poDeliveryMatrix(po1, [mergedChallan], []);
    const m2 = poDeliveryMatrix(po2, [mergedChallan], []);
    expect(m1.find((r) => r.lineId === line1.id)?.inTransit).toBe(1);
    expect(m2.find((r) => r.lineId === line2.id)?.inTransit).toBe(1);
  });

  it('Phase 4: Bulk Invoice covers deliveries across multiple POs and clears both POs from awaiting queue', () => {
    const payments = [
      { id: 'p1', po_id: 'po-a', grn_ids: ['g1'], amount_to_pay: 1000, created_at: '2026-12-10T00:00:00Z' },
      { id: 'p2', po_id: 'po-b', grn_ids: ['g2'], amount_to_pay: 2000, created_at: '2026-12-11T00:00:00Z' },
    ] as Parameters<typeof deliveriesCoveredBy>[1];

    const covered = deliveriesCoveredBy({ po_id: 'po-a', po_ids: ['po-a', 'po-b'], grn_ids: ['g1', 'g2'] }, payments);
    expect(covered.map((p) => p.id)).toEqual(['p1', 'p2']);

    const pos = [
      {
        id: 'po-a',
        po_number: 'PO-A',
        status: 'Received',
        grand_total: 1000,
        items: [{ id: 'l1', item_name: 'Bolt', quantity: 10, unit: 'Nos', rate: 100, gst_percent: 0, amount: 1000 }],
      },
      {
        id: 'po-b',
        po_number: 'PO-B',
        status: 'Received',
        grand_total: 2000,
        items: [{ id: 'l2', item_name: 'Nut', quantity: 20, unit: 'Nos', rate: 100, gst_percent: 0, amount: 2000 }],
      },
    ] as Parameters<typeof posAwaitingInvoice>[0];
    const grns = [
      { id: 'g1', po_id: 'po-a', item_name: 'Bolt', unit: 'Nos', qty_received: 10, created_at: '2026-12-10T00:00:00Z' },
      { id: 'g2', po_id: 'po-b', item_name: 'Nut', unit: 'Nos', qty_received: 20, created_at: '2026-12-11T00:00:00Z' },
    ];
    expect(posAwaitingInvoice(pos, { grns, returns: [], invoices: [] }).map((r) => r.po.id)).toEqual(['po-a', 'po-b']);
    expect(
      posAwaitingInvoice(pos, {
        grns,
        returns: [],
        invoices: [{ po_id: 'po-a', po_ids: ['po-a', 'po-b'], amount: 3000, po_amount: 3000, difference: 0 }],
      })
    ).toEqual([]);
  });

  it('Phase 5: Purchase Associate with full_access_entry can receive at any site', () => {
    expect(receivesAtSite(ASSOC, 'any-site')).toBe(true);
    expect(receivesAtSite({ id: 'u3', role: 'purchaser', full_access_entry: false }, 'any-site')).toBe(false);
  });
});
