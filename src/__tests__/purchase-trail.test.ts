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
import { buildPurchaseRows, filterPurchaseRows, groupPurchaseRows, totalsOf } from '@/lib/purchase-trail';
import { createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';

const allData = () => ({
  requirements: dbStore.getRequirements(),
  pos: dbStore.getPOs(),
  challans: dbStore.getChallans(),
  grns: dbStore.getGRNs(),
  invoices: dbStore.getInvoices(),
  payments: dbStore.getPayments(),
});
const ALL = { siteId: 'all', material: 'all', stage: 'all', search: '' };

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe("the Owner's list of purchases", () => {
  it('has one row per requirement, carrying its PO, deliveries and payments', () => {
    const po = createTwoLinePO();
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 10 }]));

    const rows = buildPurchaseRows(allData());
    const row = rows.find((r) => r.id === po.requirement_id)!;
    expect(row.pos.map((p) => p.id)).toEqual([po.id]);
    expect(row.material).toBe('Steel');
    expect(row.ordered).toBe(po.grand_total);
    expect(row.stage).toBe('Partially Received');
    expect(row.outstanding).toBeGreaterThan(0); // the delivered steel is now a payment due
    // Every requirement appears, whether or not a PO was raised
    expect(rows.filter((r) => r.requirement).length).toBe(dbStore.getRequirements().length);
  });

  it('includes POs raised without a requirement, so nothing bought is missing', () => {
    const withoutRequirement = dbStore.getPOs().filter((p) => !p.requirement_id);
    const rows = buildPurchaseRows(allData());
    withoutRequirement.forEach((po) => expect(rows.some((r) => r.id === po.id && !r.requirement)).toBe(true));
  });

  it('filters by site, material, stage and search text', () => {
    const po = createTwoLinePO({ category: 'Cement' });
    const rows = buildPurchaseRows(allData());

    expect(filterPurchaseRows(rows, { ...ALL, siteId: po.site_id }).every((r) => r.siteId === po.site_id)).toBe(true);
    expect(filterPurchaseRows(rows, { ...ALL, material: 'Cement' }).some((r) => r.id === po.requirement_id)).toBe(true);
    expect(filterPurchaseRows(rows, { ...ALL, material: 'Diesel' }).some((r) => r.id === po.requirement_id)).toBe(false);
    expect(filterPurchaseRows(rows, { ...ALL, stage: 'PO Issued' }).every((r) => r.stage === 'PO Issued')).toBe(true);
    expect(filterPurchaseRows(rows, { ...ALL, search: po.po_number.toLowerCase() }).map((r) => r.id)).toEqual([po.requirement_id]);
    expect(filterPurchaseRows(rows, { ...ALL, search: po.vendor_name }).some((r) => r.id === po.requirement_id)).toBe(true);
  });

  it('groups site-wise or material-wise with totals that add up to the overall total', () => {
    createTwoLinePO();
    createTwoLinePO({ siteIndex: 1, category: 'Cement' });
    const rows = buildPurchaseRows(allData());
    const total = totalsOf(rows);

    for (const by of ['site', 'material'] as const) {
      const groups = groupPurchaseRows(rows, by);
      expect(groups.reduce((n, g) => n + g.totals.count, 0)).toBe(total.count);
      expect(groups.reduce((n, g) => n + g.totals.ordered, 0)).toBeCloseTo(total.ordered);
    }
    const bySite = groupPurchaseRows(rows, 'site');
    expect(bySite.every((g) => g.rows.every((r) => r.siteId === g.key))).toBe(true);
  });
});
