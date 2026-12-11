import { readFileSync } from 'node:fs';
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

import { dbStore, DEFAULT_REAPPROVAL_THRESHOLD_PCT } from '@/lib/db-store';
import { lineAmount } from '@/lib/amounts';
import { poTotalsFields } from '@/lib/po-charges';
import { changeText, lineChanges, lineRemovalProblem, poLineText } from '@/lib/po-revision';
import { purchaseTimeline } from '@/lib/purchase-trail';
import type { POLineItem, PurchaseOrder } from '@/types';
import { ENGINEER, REQUIRED_PHOTOS, line, raisePOWith } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 12b: at the shop someone says "bring this too". Edit PO adds the item with the Issue PO boxes,
 * the reason is compulsory, and saving makes the next revision of the same PO. Every screen then uses it; the earlier
 * revision stays readable in the PO's history. A line already received is not taken off.
 */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const sand: POLineItem = { id: 'sand', item_name: 'River Sand', specifications: '', unit: 'CUM', quantity: 10, rate: 1200, gst_percent: 5, amount: 12000, freight_amount: 0 };

/** Saves a revision with these lines, totals worked out as Edit PO does. */
function revise(po: PurchaseOrder, items: POLineItem[], reason = 'Site asked for sand too') {
  return dbStore.editPO(
    po.id,
    { items, ...poTotalsFields(items, po.charges ?? []).fields },
    reason,
    'user-karan',
    'Karan',
    'director'
  );
}

describe('adding an item makes the next revision of the same PO', () => {
  it('keeps the number, adds the line, records who, when, why and what changed, and the lines before', () => {
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300)], false);
    const before = po.items;
    const revised = revise(po, [...po.items, sand]);
    expect(revised).toMatchObject({ id: po.id, po_number: po.po_number, revision_number: 1 });
    expect(revised.items.map((l) => l.item_name)).toEqual(['Cement OPC 53', 'River Sand']);
    expect(revised.grand_total).toBeGreaterThan(po.grand_total);
    // One PO in the list, not two
    expect(dbStore.getPOs().filter((p) => p.po_number === po.po_number)).toHaveLength(1);

    const [rev] = revised.revisions!;
    expect(rev).toMatchObject({ revision_number: 1, revised_by_name: 'Karan', reason: 'Site asked for sand too', previous_items: before });
    expect(rev.changes_json.map(changeText)).toContain('Added River Sand: 10 CUM at ₹1,200, GST 5%');
    const audit = dbStore.getAuditLogs().find((a) => a.entity_id === po.id && a.action === 'PO_REVISED')!;
    expect(audit.comment).toContain('Added River Sand: 10 CUM at ₹1,200, GST 5%');

    // The next save is the next revision, and its history keeps the one before
    const again = revise(revised, revised.items.map((l) => (l.id === 'sand' ? { ...l, quantity: 12, amount: lineAmount(12, l.rate) } : l)), 'Two more CUM');
    expect(again.revision_number).toBe(2);
    expect(again.revisions!.map((r) => r.revision_number)).toEqual([2, 1]);
    expect(again.revisions![0].changes_json.map(changeText)).toContain('Changed River Sand: 10 CUM at ₹1,200, GST 5% to 12 CUM at ₹1,200, GST 5%');
  });

  it('is receivable on the PO: the added line is to receive, and a received PO reopens for it', () => {
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300)], false);
    dbStore.receivePODirect(po.id, {
      lines: [{ line_id: 'cem', qty_received: 125 }],
      vehicleNumber: 'CG07LY4441',
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    expect(dbStore.getPOs().find((p) => p.id === po.id)!.status).toBe('Received');
    const revised = revise(dbStore.getPOs().find((p) => p.id === po.id)!, [...po.items, sand]);
    expect(revised.status).toBe('Partially Received');
    expect(dbStore.getDirectReceiptLines(po.id).filter((l) => l.toReceive > 0).map((l) => [l.itemName, l.toReceive])).toEqual([['River Sand', 10]]);
  });

  it('asks the Director again above the threshold, as before (10% unless changed)', () => {
    expect(DEFAULT_REAPPROVAL_THRESHOLD_PCT).toBe(10);
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300)], false);
    // ₹44,250 + ₹12,600 is far above 10%
    expect(revise(po, [...po.items, sand]).requires_director_reapproval).toBe(true);
  });
});

describe('taking a line off', () => {
  it('is allowed while nothing has arrived on it, and refused once received or sent, naming the line', () => {
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300), line('sand', 'River Sand', 'CUM', 10, 1200)], false);
    dbStore.receivePODirect(po.id, {
      lines: [{ line_id: 'cem', qty_received: 50, short_choice: 'more_to_come' }],
      remarks: 'Rest next week',
      vehicleNumber: 'CG07LY4441',
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    const now = dbStore.getPOs().find((p) => p.id === po.id)!;
    expect(() => revise(now, now.items.filter((l) => l.id !== 'cem'))).toThrow('Cement OPC 53: 50 Bags already received, so the line stays on the PO.');
    const revised = revise(now, now.items.filter((l) => l.id !== 'sand'), 'Sand bought locally');
    expect(revised.items.map((l) => l.id)).toEqual(['cem']);
    expect(revised.revisions![0].changes_json.map(changeText)).toContain('Removed River Sand: 10 CUM at ₹1,200, GST 18%');
    expect(() => revise(revised, [])).toThrow('keeps at least one line');
  });

  it('names a line sent on a challan or closed short', () => {
    const cement = { item_name: 'Cement', unit: 'Bags' };
    expect(lineRemovalProblem(cement, { received: 0, sent: 40, closedShort: 0 })).toBe('Cement: 40 Bags already sent on a challan, so the line stays on the PO.');
    expect(lineRemovalProblem(cement, { received: 0, sent: 0, closedShort: 2 })).toBe('Cement: closed short at a receipt, so the line stays on the PO.');
    expect(lineRemovalProblem(cement, { received: 0, sent: 0, closedShort: 0 })).toBeNull();
    expect(lineRemovalProblem(cement, undefined)).toBeNull();
  });
});

describe('the history', () => {
  it('reads each change as a sentence, and the purchase trail shows each revision', () => {
    expect(poLineText(sand)).toBe('River Sand: 10 CUM at ₹1,200, GST 5%');
    expect(lineChanges([sand], [sand])).toEqual([]);
    expect(changeText({ field: 'Delivery Date', old_value: '2026-12-20', new_value: '2026-12-22' })).toBe('Delivery Date: 20 Dec 2026 to 22 Dec 2026');

    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300)], false);
    const revised = revise(po, [...po.items, sand]);
    const events = purchaseTimeline({ requirement: undefined, pos: [revised] }, { challans: [], grns: [], invoices: [], payments: [], returns: [] } as never);
    expect(events.find((e) => e.title === 'PO revised (Rev. 1)')).toMatchObject({ by: 'Karan', ref: po.po_number });
    expect(events.find((e) => e.title === 'PO revised (Rev. 1)')!.detail).toContain('Site asked for sand too');
  });
});

describe('the screens', () => {
  const src = (p: string) => readFileSync(p, 'utf8');

  it('Edit PO adds items with the Issue PO boxes, takes off a line only when allowed, and names the revision it saves', () => {
    const edit = src('src/components/po/POEditModal.tsx');
    expect(edit).toMatch(/<POLinesEditor\s+variant="form"/);
    expect(edit).toContain('addLineLabel="Add material item"');
    expect(edit).toContain('minLines={0}');
    expect(edit).toContain('lineRemovalProblem(line, matrix.find((row) => row.lineId === line.id))');
    expect(edit).toContain('linesGstProblem(allItems, gstPicked)');
    expect(edit).toContain('Saves as Rev. {(po.revision_number || 0) + 1}');
    expect(edit).toContain('Revision Reason *');
  });

  it('the PO shows its revisions with the lines before each', () => {
    expect(src('src/components/po/POList.tsx')).toContain('<PORevisionHistory po={po} />');
    expect(src('src/components/po/PORevisionHistory.tsx')).toContain('Lines before Rev. {rev.revision_number}');
  });
});
