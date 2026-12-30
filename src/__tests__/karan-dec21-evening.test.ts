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
import { issuableStock, mayIssueItem, seesTDStock, visibleStock, wrongStoreLine } from '@/lib/stock-rights';
import { defaultSiteNeeds, requirementOutstanding } from '@/lib/td-challan';
import type { HeadOfficeItem } from '@/lib/head-office-stock';
import type { Challan, SiteRequirement, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const src = (p: string) => readFileSync(p, 'utf8');

const item = (name: string, td = false): HeadOfficeItem => ({ key: name.toLowerCase() + (td ? '@T.D' : ''), nameKey: name.toLowerCase(), store: td ? 'T.D' : 'Main', item: name, unit: 'Nos', inHand: 5, movements: [], ...(td ? { td: true } : {}) });
const sandeep = { id: 'u-s', role: 'purchaser' as const, transport_department: true, may_issue_from_stock: true };
const tdNoTick = { id: 'u-t', role: 'purchaser' as const, transport_department: true, may_issue_from_stock: false };
const piyush = { id: 'u-p', role: 'purchase_head' as const, transport_department: false, may_issue_from_stock: true };
const yogesh = { id: 'u-y', role: 'purchase_head' as const };

describe('Karan 21 Dec evening (voice note): who sees and issues which stock', () => {
  const items = [item('Clutch plate', true), item('Gas cylinder')];

  it('T.D spare parts are seen only by T.D and the Director', () => {
    expect(seesTDStock(sandeep)).toBe(true);
    expect(seesTDStock(tdNoTick)).toBe(true);
    expect(seesTDStock(karan)).toBe(true);
    expect(seesTDStock(piyush)).toBe(false);
    expect(seesTDStock(yogesh)).toBe(false);
    expect(visibleStock(items, piyush).map((i) => i.item)).toEqual(['Gas cylinder']);
    // Each store has its own stock since 23 Dec, so T.D sees only its own
    expect(visibleStock(items, sandeep).map((i) => i.item)).toEqual(['Clutch plate']);
    expect(visibleStock(items, karan)).toHaveLength(2);
  });

  it('only a ticked T.D account (or the Director) issues T.D items; Piyush\'s store issues only the others; Yogesh nothing', () => {
    expect(mayIssueItem(items[0], sandeep)).toBe(true);
    expect(mayIssueItem(items[0], karan)).toBe(true);
    expect(mayIssueItem(items[0], piyush)).toBe(false);
    expect(mayIssueItem(items[1], piyush)).toBe(true);
    expect(mayIssueItem(items[0], tdNoTick)).toBe(false);
    expect(issuableStock(items, yogesh)).toEqual([]);
    expect(wrongStoreLine(items, [{ item_name: 'Clutch plate', qty_sent_site: 1 }], piyush)).toMatch(/Transport Department stock/);
    // A line that sends nothing is not refused
    expect(wrongStoreLine(items, [{ item_name: 'Clutch plate', qty_sent_site: 0 }], piyush)).toBeUndefined();
    expect(wrongStoreLine(items, [{ item_name: 'Clutch plate', qty_sent_site: 1 }], sandeep)).toBeUndefined();
  });

  it('the server refuses a store\'s challan of T.D items', async () => {
    const { stockRefusals } = await import('@/lib/server/stock-check');
    const sites = dbStore.getSites();
    const records = {
      sites,
      grns: [],
      pos: [],
      challans: [],
      stock: [
        { id: 'o1', site_id: 'site-head-office', item_name: 'Clutch plate', unit: 'Nos', item_category: 'Opening stock', opening_stock: 5, stock_group: 'T.D' },
      ] as never[],
    };
    const challan = { id: 'c1', site_from_id: 'site-head-office', site_from_name: 'Head Office', lines: [{ item_name: 'Clutch plate', qty_sent_site: 1 }] } as unknown as Challan;
    expect(stockRefusals(records, [challan], piyush as unknown as UserProfile).get('c1')).toMatch(/Transport Department stock/);
    expect(stockRefusals(records, [challan], sandeep as unknown as UserProfile).has('c1')).toBe(false);
  });
});

describe('Karan 21 Dec evening (voice note): the store cannot issue T.D stock', () => {
  let store: UserProfile;
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    store = dbStore.registerUser({ name: 'Piyush', phone: '9826100031', role: 'purchase_head', pin: '4822' });
    dbStore.approveUser(store.id, 'Karan', 'director');
    dbStore.setTransportSettings([{ userId: store.id, transport_department: false, may_issue_from_stock: true }], karan);
    store = dbStore.getUsers().find((u) => u.id === store.id)!;
    dbStore.addOpeningStock({ itemName: 'Clutch plate', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-3), group: 'T.D' }, karan);
    dbStore.addOpeningStock({ itemName: 'Gas cylinder', unit: 'Nos', qty: 10, date: dateKeyDaysFromToday(-3) }, karan);
  });

  const raise = (name: string): SiteRequirement => {
    const site = dbStore.getSites().find((s) => s.id === 'site-odi')!;
    const req = dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: '',
      categories: [],
      items: [{ id: 'l0', category: 'General', item_name: name, quantity: 1, unit: 'Nos' }],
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
  const issue = (req: SiteRequirement, name: string) =>
    dbStore.issueFromStock({ requirementId: req.id, lines: [{ itemName: name, unit: 'Nos', qty: 1 }], vehicleNumber: 'CG-04-JB-8821', date: dateKeyDaysFromToday(0) }, store);

  it('refuses T.D items and sends its own', () => {
    expect(() => issue(raise('Clutch plate'), 'Clutch plate')).toThrow(/Transport Department stock/);
    expect(issue(raise('Gas cylinder'), 'Gas cylinder').lines[0].qty_sent_site).toBe(1);
  });
});

describe('Karan 21 Dec evening (video): a Requirement column on every challan', () => {
  it('starts at the linked requirement, then at what an earlier challan said', () => {
    const req = { items: [{ item_name: 'OPC 53 Grade', quantity: 50 }] } as Pick<SiteRequirement, 'items'>;
    expect(defaultSiteNeeds({ po_line_id: 'l1', item_name: 'OPC 53 Grade' }, [], 'po-1', req)).toBe(50);
    const earlier = [{ po_id: 'po-1', status: 'Dispatched', lines: [{ po_line_id: 'l1', item_name: 'OPC 53 Grade', qty_requirement: 40 }] }] as unknown as Challan[];
    expect(defaultSiteNeeds({ po_line_id: 'l1', item_name: 'OPC 53 Grade' }, earlier, 'po-1', req)).toBe(40);
  });

  it('requirement 50, PO 100: sending 50 leaves nothing outstanding', () => {
    expect(requirementOutstanding(50, 50)).toBe(0);
    expect(requirementOutstanding(50, 20)).toBe(30);
    expect(requirementOutstanding(50, 60)).toBe(0);
  });

  it('the screen shows Requirement before PO, saves it, and the PDF prints it', () => {
    const view = src('src/components/challan/ChallanDeliveryView.tsx');
    expect(view).toContain('{ qty_requirement: siteNeedsOf(line) }');
    expect(view.indexOf("Requirement{tdChallan ? ' *' : ''}</th>")).toBeLessThan(view.indexOf('font-bold text-right">PO</th>'));
    expect(src('src/lib/pdf-generator.ts')).toContain("doc.text('Requirement', requirementX");
  });
});
