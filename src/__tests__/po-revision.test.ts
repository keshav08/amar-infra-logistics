import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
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
});

import { dbStore } from '@/lib/db-store';
import type { POLineItem } from '@/types';

/**
 * Client 11 Dec, item 12a: Edit PO on PO-2026-0132-LY (125 Bags Cement at ₹300, ₹44,250) read "Rate 0" and a new
 * total of ₹0. The stored rate was 300; a cleared rate box shows empty and counts as 0. A revision may never take a
 * line's rate or quantity, or the PO, to nothing.
 */
describe('a PO revision never prices a line at nothing', () => {
  const cementPO = () => {
    const po = dbStore.getPOs().find((p) => p.status !== 'Cancelled' && p.items.length > 0)!;
    return { po, line: po.items[0] };
  };
  const withLine = (items: POLineItem[], index: number, change: Partial<POLineItem>) =>
    items.map((it, i) => (i === index ? { ...it, ...change } : it));

  it('refuses a cleared rate, naming the line, and the PO keeps its rate', () => {
    const { po, line } = cementPO();
    expect(() =>
      dbStore.editPO(po.id, { items: withLine(po.items, 0, { rate: 0, amount: 0 }) }, 'shop asked for more', 'user-karan', 'Karan', 'director')
    ).toThrow(new RegExp(`Line 1 \\(${line.item_name.replace(/[()]/g, '\\$&')}\\): enter the rate`));
    expect(dbStore.getPOById(po.id)?.items[0].rate).toBe(line.rate);
    expect(dbStore.getPOById(po.id)?.revision_number ?? 0).toBe(po.revision_number ?? 0);
  });

  it('refuses a cleared quantity, and a ₹0 total', () => {
    const { po } = cementPO();
    expect(() =>
      dbStore.editPO(po.id, { items: withLine(po.items, 0, { quantity: 0, amount: 0 }) }, 'fix', 'user-karan', 'Karan', 'director')
    ).toThrow(/Line 1 .*enter the quantity/);
    expect(() => dbStore.editPO(po.id, { grand_total: 0 }, 'fix', 'user-karan', 'Karan', 'director')).toThrow(/cannot take .* to ₹0/);
  });

  it('still saves a revision with every line priced', () => {
    const { po, line } = cementPO();
    const edited = dbStore.editPO(po.id, { items: withLine(po.items, 0, { rate: line.rate + 4 }) }, 'rate agreed at the shop', 'user-karan', 'Karan', 'director');
    expect(edited.items[0].rate).toBe(line.rate + 4);
    expect(edited.revision_number).toBe((po.revision_number ?? 0) + 1);
  });

  it('Edit PO says what to type in an empty box, and names a line with no rate instead of showing ₹0', () => {
    const src = readFileSync('src/components/po/POEditModal.tsx', 'utf8');
    expect(src).toContain('placeholder="Enter rate"');
    expect(src).toContain('placeholder="Enter quantity"');
    expect(src).toContain("linesIncomplete ? 'Not worked out yet' : formatINR(newGrandTotal)");
  });
});
