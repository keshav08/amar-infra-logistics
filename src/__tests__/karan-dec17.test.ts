import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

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
import { vehicleRest, type Serving } from '@/lib/stock-issue';
import { draftProblem, newDraft } from '@/lib/po-drafts';
import type { Challan, PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const src = (p: string) => readFileSync(p, 'utf8');

describe('Karan 17 Dec: what one vehicle still needs, for its own PO', () => {
  const v1 = { id: 'veh-1', number: 'CG04AB1111' };
  const v2 = { id: 'veh-2', number: 'CG04AB2222' };
  const serving = (lines: { item: string; left: number }[], stockChallans: Partial<Challan>[] = [], pos: Partial<PurchaseOrder>[] = []) =>
    ({
      lines: lines.map((l) => ({ key: l.item.toLowerCase(), item: l.item, unit: 'Nos', asked: 0, fromStock: 0, ordered: 0, closedShort: 0, left: l.left })),
      stockChallans: stockChallans as Challan[],
      pos: pos as PurchaseOrder[],
    }) as Pick<Serving, 'lines' | 'stockChallans' | 'pos'>;

  it('a requirement that names no vehicle: every line still wanted, all for this vehicle', () => {
    const req = { items: [{ id: 'a', category: '', item_name: 'Tyre', quantity: 4, unit: 'Nos' }] } as Pick<SiteRequirement, 'items'>;
    expect(vehicleRest(req, serving([{ item: 'Tyre', left: 3 }]), v1)).toEqual([
      { item_name: 'Tyre', unit: 'Nos', quantity: 3, for_vehicle_id: 'veh-1', for_vehicle_number: 'CG04AB1111' },
    ]);
    expect(vehicleRest(req, serving([{ item: 'Tyre', left: 0 }]), v1)).toEqual([]);
  });

  it('lines named for vehicles: only this vehicle\'s, less what stock sent or a PO ordered for it', () => {
    const req = {
      items: [
        { id: 'a', category: '', item_name: 'Tyre', quantity: 4, unit: 'Nos', for_vehicle_id: 'veh-1', for_vehicle_number: v1.number },
        { id: 'b', category: '', item_name: 'Tyre', quantity: 2, unit: 'Nos', for_vehicle_id: 'veh-2', for_vehicle_number: v2.number },
        { id: 'c', category: '', item_name: 'Filter', quantity: 1, unit: 'Nos', for_vehicle_id: 'veh-1', for_vehicle_number: v1.number },
      ],
    } as Pick<SiteRequirement, 'items'>;
    const sent = { status: 'In Transit', lines: [{ item_name: 'Tyre', qty_sent_site: 1, for_vehicle_id: 'veh-1' }] } as unknown as Challan;
    const rejected = { status: 'Rejected', lines: [{ item_name: 'Tyre', qty_sent_site: 3, for_vehicle_id: 'veh-1' }] } as unknown as Challan;
    const po = { items: [{ item_name: 'Filter', quantity: 1, for_vehicle_id: 'veh-1' }] } as unknown as PurchaseOrder;
    const s = serving([{ item: 'Tyre', left: 5 }, { item: 'Filter', left: 0 }], [sent, rejected], [po]);
    expect(vehicleRest(req, s, v1).map((l) => [l.item_name, l.quantity])).toEqual([['Tyre', 3]]);
    expect(vehicleRest(req, s, v2).map((l) => [l.item_name, l.quantity, l.for_vehicle_number])).toEqual([['Tyre', 2, 'CG04AB2222']]);
    // Never more than the line still wants as a whole
    expect(vehicleRest(req, serving([{ item: 'Tyre', left: 1 }], [sent]), v1).map((l) => l.quantity)).toEqual([1]);
  });

  it('Issue from stock has a tab per vehicle, a PO for the rest per vehicle, and Enter opens the next item row', () => {
    const dialog = src('src/components/requirement/StockIssueDialog.tsx');
    expect(dialog).toContain('data-testid="stock-issue-tabs"');
    expect(dialog).toContain('data-testid="stock-issue-add-vehicle"');
    expect(dialog).toContain('data-testid="stock-issue-vehicle-raise-po"');
    expect(dialog).toContain('data-testid="stock-issue-vehicle-po"');
    expect(dialog).toMatch(/role="tablist"/);
    expect(dialog).toMatch(/addRow\(\)/);
    // The PO form takes the vehicle's lines
    expect(src('src/components/po/POCreateForm.tsx')).toMatch(/vehicleRest\.requirementId === req\.id/);
  });
});

describe('Karan 17 Dec: a store outside T.D (Piyush Sir\'s)', () => {
  let piyush: UserProfile;

  const raise = (items: { name: string; qty: number }[], siteId = 'site-odi'): SiteRequirement => {
    const site = dbStore.getSites().find((s) => s.id === siteId)!;
    const req = dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: '',
      categories: [],
      items: items.map((it, i) => ({ id: `l${i}`, category: 'General', item_name: it.name, quantity: it.qty, unit: 'Nos' })),
      input_mode: 'typed',
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(7),
      requested_by_id: 'user-engineer',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9826100099',
      status: 'Submitted',
      purchase_person_id: 'user-yogesh',
      purchase_person_name: 'Yogesh',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Karan', 'director', undefined, 'user-karan');
    return dbStore.getRequirementById(req.id)!;
  };
  const issue = (req: SiteRequirement, qty: number) =>
    dbStore.issueFromStock(
      { requirementId: req.id, lines: [{ itemName: 'Gas cylinder', unit: 'Nos', qty }], vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0) },
      piyush
    );

  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    piyush = dbStore.registerUser({ name: 'Piyush', phone: '9826100031', role: 'purchase_head', pin: '4822' });
    dbStore.approveUser(piyush.id, 'Karan', 'director');
    dbStore.setTransportSettings([{ userId: piyush.id, transport_department: false, may_issue_from_stock: true }], karan);
    piyush = dbStore.getUsers().find((u) => u.id === piyush.id)!;
    dbStore.addOpeningStock({ itemName: 'Gas cylinder', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-3) }, karan);
  });

  it('a requirement fully sent from the store no longer waits for a PO; a part sent one still does', () => {
    const full = raise([{ name: 'Gas cylinder', qty: 2 }]);
    expect(dbStore.awaitsOrder(full)).toBe(true);
    issue(full, 2);
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(full.id)!)).toBe(false);

    const part = raise([{ name: 'Gas cylinder', qty: 5 }]);
    issue(part, 2);
    expect(dbStore.awaitsOrder(dbStore.getRequirementById(part.id)!)).toBe(true);
    expect(dbStore.getServing(dbStore.getRequirementById(part.id)!).lines[0].left).toBe(3);
  });

  it('the store issues in its own name, not the Transport Department\'s', () => {
    const challan = issue(raise([{ name: 'Gas cylinder', qty: 1 }]), 1);
    expect(challan.issued_by_department).toBe('Piyush');
    expect(dbStore.getAuditLogs().find((a) => a.action === 'ISSUED_FROM_STOCK')?.comment).not.toMatch(/Transport Department/);
  });

  it('receives a Head Office PO into stock; never a site\'s PO, and a Purchase Head without the right never', () => {
    const yogesh = dbStore.getUsers().find((u) => u.id === 'user-yogesh')!;
    const ho = { requirement_id: undefined, purchase_person_id: undefined, site_id: 'site-head-office' } as unknown as PurchaseOrder;
    const site = { ...ho, site_id: 'site-odi' } as PurchaseOrder;
    expect(dbStore.mayReceiveIntoStock(ho, piyush)).toBe(true);
    expect(dbStore.mayReceiveIntoStock(site, piyush)).toBe(false);
    expect(dbStore.mayReceiveIntoStock(ho, yogesh)).toBe(false);
    expect(dbStore.mayReceiveIntoStock(site, karan)).toBe(true);
  });
});

describe('Karan 16-17 Dec: the PO\'s expected delivery date is optional', () => {
  it('a PO with no delivery date can be issued; one before the PO date is still refused', () => {
    const line = { id: 'l1', item_name: 'Cement', specifications: '', unit: 'Bags', quantity: 10, rate: 400, gst_percent: 18, amount: 4000, freight_amount: 0 };
    const opts = { vendorExists: () => true, needsMaterial: false, poDate: dateKeyDaysFromToday(0) };
    const base = { vendorId: 'vendor-a', lineItems: [line], gstPicked: ['l1'] };
    expect(draftProblem(newDraft('po-1', { ...base, deliveryDate: '' }), opts)).toBeNull();
    expect(draftProblem(newDraft('po-1', { ...base, deliveryDate: dateKeyDaysFromToday(-2) }), opts)).toMatch(/on or after the PO date/);
  });
});

describe('Karan review, 17 Dec: smaller gaps', () => {
  it('the morning summary names POs whose goods came 3+ days ago with no invoice uploaded', async () => {
    const { stuckWork, stuckLineText } = await import('@/lib/stuck-work');
    const pos = [
      { id: 'po-1', status: 'Received' },
      { id: 'po-2', status: 'Partially Received' },
      { id: 'po-3', status: 'Cancelled' },
    ] as unknown as PurchaseOrder[];
    const payments = [
      { id: 'p1', po_id: 'po-1', bill_amount: 0, created_at: '2026-12-10T10:00:00Z' },
      { id: 'p2', po_id: 'po-1', bill_amount: 0, created_at: '2026-12-12T10:00:00Z' },
      { id: 'p3', po_id: 'po-2', bill_amount: 0, created_at: '2026-12-16T10:00:00Z' },
      { id: 'p4', po_id: 'po-3', bill_amount: 0, created_at: '2026-12-01T10:00:00Z' },
      { id: 'p5', po_id: 'po-2', bill_amount: 500, created_at: '2026-12-01T10:00:00Z', status: 'Paid' },
    ] as never[];
    const lines = stuckWork({ requirements: [], pos, payments, advances: [], vendors: [], awaitsOrder: () => false }, '2026-12-17');
    const line = lines.find((l) => l.id === 'invoices_not_uploaded')!;
    expect(line).toMatchObject({ count: 1, oldestDays: 7, audience: 'purchase', tab: 'invoice' });
    expect(stuckLineText(line)).toBe('1 PO with goods received 3+ days ago and no invoice uploaded (oldest 7 days)');
  });

  it('one invoice for several POs shows the advance; a purchase return updates the invoice status; long stock challans break pages', () => {
    expect(src('src/components/invoice/BillGroupForm.tsx')).toContain('data-testid="bill-group-advance"');
    const store = src('src/lib/db-store.ts');
    const addReturn = store.slice(store.indexOf('public addPurchaseReturn('));
    expect(addReturn.slice(0, addReturn.indexOf('return newReturn;'))).toContain('this.syncInvoiceSettlement(entry.po_id);');
    const pdf = src('src/lib/pdf-generator.ts');
    const challanPdf = pdf.slice(pdf.indexOf('export function generateDeliveryChallanPDF('));
    expect(challanPdf.slice(0, challanPdf.indexOf('return doc;'))).toContain('doc.addPage()');
  });
});
