import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { mayIssueFromStock } from '@/lib/transport-dept';
import { LEGACY_STOCK_ADJUSTMENT_CATEGORY, headOfficeStock } from '@/lib/head-office-stock';
import { poDeliveryMatrix } from '@/lib/finance';
import { deliveriesCoveredBy } from '@/lib/invoice-billing';
import { posAwaitingInvoice } from '@/lib/invoice-queue';

const DIRECTOR = { id: 'user-director', name: 'Karan', role: 'director' as const };
const PIYUSH = { id: 'user-piyush', name: 'Piyush Sir', role: 'purchase_head' as const, may_issue_from_stock: true };

describe('Karan 14-17 Dec: Piyush Sir\'s store, and records from the 17 Dec interim build', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('Non-TD Purchase Head with may_issue_from_stock can issue from store', () => {
    expect(mayIssueFromStock(PIYUSH)).toBe(true);
    expect(mayIssueFromStock({ id: 'u2', role: 'purchase_head', may_issue_from_stock: false })).toBe(false);

    // The Director's tick is saved for an account outside T.D, so the store can really use it
    const piyush = dbStore.getUsers().find((u) => u.role === 'purchase_head' && !u.transport_department)!;
    dbStore.setTransportSettings([{ userId: piyush.id, transport_department: false, may_issue_from_stock: true }], DIRECTOR);
    const saved = dbStore.getUsers().find((u) => u.id === piyush.id)!;
    expect(saved.may_issue_from_stock).toBe(true);
    expect(mayIssueFromStock(saved)).toBe(true);
  });

  it('Merged Challan updates delivery matrix and GRN receipt across multiple POs', () => {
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

    // Received at site after the merge: each line's GRN goes to its own PO
    const photo = 'data:image/png;base64,iVBORw0KGgo=';
    const { grns } = dbStore.receiveChallan(mergedChallan.id, {
      lines: mergedChallan.lines.map((l) => ({ line_id: l.id, qty_received: l.qty_sent_site })),
      attachments: { site_slip: photo, bill: photo, vehicle_photo_front: photo },
      receivedById: DIRECTOR.id,
      receivedByName: DIRECTOR.name,
      actorRole: 'director',
    });
    expect(grns.map((g) => g.po_id).sort()).toEqual([po1.id, po2.id].sort());
    expect(grns.find((g) => g.po_id === po2.id)?.po_number).toBe(po2.po_number);
  });

  it('Bulk Invoice covers deliveries across multiple POs and clears both POs from awaiting queue', () => {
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

  it('a stock count from the interim build still counts on the stock card', () => {
    dbStore.addOpeningStock({ itemName: 'QA Bolt', unit: 'Nos', qty: 100, date: '2026-12-01' }, DIRECTOR);
    const legacy = {
      id: 'stk-adj-legacy',
      site_id: 'site-ho',
      site_name: 'Head Office',
      item_category: LEGACY_STOCK_ADJUSTMENT_CATEGORY,
      item_name: 'QA Bolt',
      unit: 'Nos',
      opening_stock: 100,
      received_qty: 0,
      issued_qty: 10,
      closing_stock: 90,
      minimum_threshold: 0,
      opening_date: '2026-12-17T00:00:00.000Z',
      opening_entered_by: 'Piyush Sir',
      opening_corrected_by: 'Karan',
      opening_correction_reason: 'Physical count',
      updated_at: '2026-12-17T00:00:00.000Z',
    };
    const opening = dbStore.getOpeningStock().find((r) => r.item_name === 'QA Bolt')!;
    const items = headOfficeStock({ stock: [opening, { ...legacy, site_id: opening.site_id }], grns: [], challans: [], pos: [], sites: dbStore.getSites() });
    expect(items.find((i) => i.item === 'QA Bolt')?.inHand).toBe(90);
  });
});
