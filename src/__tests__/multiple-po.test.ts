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
import { MAX_PARTIES, draftHasWork, firstDraftProblem, newDraft, repeatedParties, resizeDrafts, withMaterial, type PODraft } from '@/lib/po-drafts';
import { itemNameSuggestions, tidyUnit, unitsFrom } from '@/lib/po-units';
import { posOfRequirement } from '@/lib/requirement-pos';
import type { POLineItem, PurchaseOrder, SiteRequirement } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

/** Changes.pdf 2.1, 2.5: one PO per party in one submit; the line's name and unit. */
const line = (name: string, quantity: number, rate: number, unit = 'MT'): POLineItem => ({
  id: name,
  item_name: name,
  specifications: '',
  quantity,
  unit,
  rate,
  gst_percent: 18,
  amount: quantity * rate,
  freight_amount: 0,
});
/** A draft filled in, with GST picked on every line (client 11 Dec, item 6) unless the test says otherwise. */
const complete = (key: string, vendorId: string, init: Partial<PODraft> = {}): PODraft => {
  const lineItems = init.lineItems ?? [line('TMT 16mm', 2, 50000)];
  return newDraft(key, { material: 'Steel', vendorId, deliveryDate: dateKeyDaysFromToday(10), lineItems, gstPicked: lineItems.map((l) => l.id), ...init });
};
const opts = { vendorExists: (id: string) => id.startsWith('vendor-'), needsMaterial: true };

describe('the POs typed for one submit', () => {
  it('start with every box empty, the freight row ready', () => {
    const d = newDraft('po-1', { material: 'Steel' });
    expect(d.vendorId).toBe('');
    expect(d.deliveryDate).toBe('');
    expect(d.remarks).toBe('');
    expect(d.lineItems).toHaveLength(1);
    expect(d.lineItems[0]).toMatchObject({ item_name: '', quantity: 0, unit: '', rate: 0, category: 'Steel' });
    expect(d.charges.map((c) => c.kind)).toEqual(['freight']);
    // GST is "Select GST" until picked (client 11 Dec, item 6)
    expect(d.gstPicked).toEqual([]);
  });

  it('are not issued until the GST is picked on every line and on every charge with an amount (client 11 Dec, item 6)', () => {
    const lines = [line('TMT 16mm', 2, 50000), line('TMT 20mm', 3, 51000)];
    expect(firstDraftProblem([complete('po-1', 'vendor-a', { lineItems: lines, gstPicked: [] })], opts)?.message).toBe(
      'Line 1 (TMT 16mm): select the GST. Line 2 (TMT 20mm): select the GST.'
    );
    expect(firstDraftProblem([complete('po-1', 'vendor-a', { lineItems: lines, gstPicked: ['TMT 16mm'] })], opts)?.message).toBe('Line 2 (TMT 20mm): select the GST.');
    const withFreight = complete('po-1', 'vendor-a', { charges: [{ id: 'freight', kind: 'freight', name: 'Freight', amount: 500, gst_percent: 0 }] });
    expect(firstDraftProblem([withFreight], opts)?.message).toBe('Freight: select the GST.');
    expect(firstDraftProblem([{ ...withFreight, gstPicked: [...withFreight.gstPicked, 'freight'] }], opts)).toBeNull();
    // An empty Freight row needs no GST
    expect(firstDraftProblem([complete('po-1', 'vendor-a')], opts)).toBeNull();
  });

  it('keep what was typed on PO 1 when the number of parties changes, and stop at six', () => {
    const typed = complete('po-1', 'vendor-a');
    const two = resizeDrafts([typed], 2, (i) => newDraft(`po-${i + 1}`));
    expect(two[0]).toBe(typed);
    expect(two[1].key).toBe('po-2');
    expect(resizeDrafts(two, 9, (i) => newDraft(`po-${i + 1}`))).toHaveLength(MAX_PARTIES);
    expect(resizeDrafts(two, 1, () => newDraft('x'))).toEqual([typed]);
    expect(draftHasWork(typed)).toBe(true);
    expect(draftHasWork(newDraft('empty'))).toBe(false);
  });

  it('are issued only when every one is complete, naming the PO that is not', () => {
    const drafts = [complete('po-1', 'vendor-a'), complete('po-2', '')];
    expect(firstDraftProblem(drafts, opts)).toEqual({ index: 1, message: 'PO 2: pick the party.' });
    drafts[1] = complete('po-2', 'vendor-b', { lineItems: [line('', 1, 10)] });
    expect(firstDraftProblem(drafts, opts)?.message).toBe('PO 2: Line 1: enter the material name.');
    drafts[1] = complete('po-2', 'vendor-b', { material: '' });
    expect(firstDraftProblem(drafts, opts)?.message).toBe('PO 2: pick the material.');
    drafts[1] = complete('po-2', 'vendor-b');
    expect(firstDraftProblem(drafts, opts)).toBeNull();
    // A single PO names no number
    expect(firstDraftProblem([complete('po-1', 'vendor-a', { material: '' })], opts)?.message).toBe('Pick the material.');
    // The delivery date is optional (Karan, 16-17 Dec)
    expect(firstDraftProblem([complete('po-1', 'vendor-a', { deliveryDate: '' })], opts)).toBeNull();
  });

  it('ask before the same party gets two POs', () => {
    const name = (id: string) => ({ 'vendor-a': 'BAJAJ TRADING', 'vendor-b': 'API ISPAT' })[id] ?? id;
    expect(repeatedParties([complete('1', 'vendor-a'), complete('2', 'vendor-b')], name)).toEqual([]);
    expect(repeatedParties([complete('1', 'vendor-a'), complete('2', 'vendor-b'), complete('3', 'vendor-a')], name)).toEqual(['BAJAJ TRADING']);
  });

  it('carry the material on every line, so a diesel PO checks the vehicle typed on it', () => {
    const lines = withMaterial([line('HSD', 100, 90, 'Litres')], 'Diesel');
    expect(lines[0].category).toBe('Diesel');
    const diesel = complete('po-1', 'vendor-a', { material: 'Diesel', lineItems: [line('HSD', 100, 90, 'Litres')] });
    // The vehicle may be left empty (Karan, 24 Dec); text with no number in it is refused
    expect(firstDraftProblem([diesel], opts)).toBeNull();
    expect(firstDraftProblem([{ ...diesel, vehicleNumber: 'TRUCK' }], opts)?.message).toMatch(/Add the vehicle number/);
  });
});

describe('the line name and unit', () => {
  it('offer the units already used, A to Z, each once', () => {
    expect(unitsFrom(['Bags', 'MT', 'bags', ' Nos ', '', undefined, 'Brass', 'kg'])).toEqual(['Bags', 'Brass', 'kg', 'MT', 'Nos']);
    expect(tidyUnit('  bags ', ['Bags', 'MT'])).toBe('Bags');
    expect(tidyUnit('Drum', ['Bags'])).toBe('Drum');
  });

  it("suggest the material's items as the name is typed", () => {
    const items = [
      { name: 'TMT Steel 12mm', category: 'Steel', is_active: true },
      { name: 'OPC 53', category: 'Cement', is_active: true },
      { name: 'Old bar', category: 'Steel', is_active: false },
    ];
    const pos = [{ items: [{ item_name: 'TMT Steel 16mm', category: 'Steel' }, { item_name: 'Hammer', category: 'Miscellaneous (Yogesh Sir)' }] }];
    expect(itemNameSuggestions('Steel', items, pos)).toEqual(['TMT Steel 12mm', 'TMT Steel 16mm']);
    expect(itemNameSuggestions('Miscellaneous (Yogesh Sir)', items, pos)).toEqual(['Hammer']);
    expect(itemNameSuggestions('', items, pos)).toEqual([]);
  });
});

describe('issuing several POs in one submit', () => {
  let req: SiteRequirement;
  const order = (vendorIndex: number, extra: Partial<PurchaseOrder> = {}) => {
    const vendor = dbStore.getVendors()[vendorIndex];
    return {
      requirement_id: req.id,
      site_id: req.site_id,
      site_name: req.site_name,
      site_address: 'Narbhangpur',
      site_incharge_name: 'Ravindra Ojha',
      site_incharge_mobile: '9000000000',
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: [{ ...line('TMT 16mm', 2, 50000), category: 'Steel' }],
      total_base_amount: 100000,
      total_tax_amount: 18000,
      total_freight: 0,
      grand_total: 118000,
      advance_amount_paid: 0,
      balance_payable: 118000,
      delivery_date: dateKeyDaysFromToday(10),
      terms_and_conditions: '',
      status: 'Issued' as const,
      created_by_id: 'user-yogesh',
      created_by_name: 'Yogesh Sir',
      ...extra,
    };
  };

  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    req = dbStore.createRequirement({
      site_id: 'site-odi',
      site_name: 'OD-01 Narbhangpur Odisha',
      item_category: '',
      categories: [],
      items: [],
      input_mode: 'photo',
      media_url: 'data:image/jpeg;base64,AAA',
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(7),
      requested_by_id: 'user-engineer',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9826100099',
      status: 'Submitted',
      purchase_person_id: 'user-yogesh',
      purchase_person_name: 'Yogesh Sir',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', { id: 'user-karan', name: 'Karan' });
  });

  it('gives each party its own PO number, marked 1 of 2 and 2 of 2, all on the requirement', () => {
    const pos = dbStore.createPOSet([order(0), order(1)], 'Yogesh Sir', 'purchase_head');
    expect(pos).toHaveLength(2);
    expect(new Set(pos.map((p) => p.po_number)).size).toBe(2);
    expect(pos.map((p) => [p.po_set_index, p.po_set_size])).toEqual([[1, 2], [2, 2]]);
    expect(pos[0].po_set_id).toBe(pos[1].po_set_id);
    expect(pos.every((p) => p.purchase_person_id === 'user-yogesh')).toBe(true);
    const saved = dbStore.getRequirements().find((r) => r.id === req.id)!;
    expect(saved.po_ids).toEqual(pos.map((p) => p.id));
  });

  it('creates none of them when one cannot be issued', () => {
    const before = dbStore.getPOs().length;
    const diesel = order(1, { vehicle_number: 'TRUCK', items: [{ ...line('HSD', 100, 90, 'Litres'), category: 'Diesel' }] });
    expect(() => dbStore.createPOSet([order(0), diesel], 'Yogesh Sir', 'purchase_head')).toThrow(/^PO 2: Vehicle the diesel is for: Add the vehicle number/);
    expect(dbStore.getPOs().length).toBe(before);
  });

  it('issues a single PO as before, with no set', () => {
    const [po] = dbStore.createPOSet([order(0)], 'Yogesh Sir', 'purchase_head');
    expect(po.po_set_id).toBeUndefined();
    // The requirement can still take another PO later
    const later = dbStore.createPO(order(1), 'Yogesh Sir', 'purchase_head');
    expect(dbStore.getRequirements().find((r) => r.id === req.id)!.po_ids).toEqual([po.id, later.id]);
  });
});

describe("a requirement's POs", () => {
  it('are every PO linked to it, old or new, in the order issued', () => {
    const pos = [
      { id: 'PO-3', requirement_id: 'REQ-1', created_at: '2026-12-10T10:00:00Z' },
      { id: 'PO-1', requirement_id: '', created_at: '2026-12-01T10:00:00Z' },
      { id: 'PO-2', requirement_id: 'REQ-1', created_at: '2026-12-05T10:00:00Z' },
      { id: 'PO-9', requirement_id: 'REQ-2', created_at: '2026-12-05T10:00:00Z' },
    ];
    expect(posOfRequirement({ id: 'REQ-1', po_id: 'PO-1' }, pos).map((p) => p.id)).toEqual(['PO-1', 'PO-2', 'PO-3']);
    expect(posOfRequirement({ id: 'REQ-3' }, pos)).toEqual([]);
  });
});
