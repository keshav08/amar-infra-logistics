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
import { parseDelimited, readDay } from '@/lib/opening-stock-import';
import { todayDateKey } from '@/lib/utils';

/** Opening stock from a file, with a preview that writes nothing until confirmed (T.D note, decision G). */
const karan = { id: 'user-karan', name: 'Karan', role: 'director' as const };

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('reading the file', () => {
  it('reads quoted cells, line breaks and Excel tabs', () => {
    expect(parseDelimited('﻿Item,Qty\r\n"Bolt, 12 mm",8\n"He said ""ok""",1')).toEqual([
      ['Item', 'Qty'],
      ['Bolt, 12 mm', '8'],
      ['He said "ok"', '1'],
    ]);
    expect(parseDelimited('Item\tQty\nBolt\t8')).toEqual([
      ['Item', 'Qty'],
      ['Bolt', '8'],
    ]);
  });

  it('reads days as written in India, day before month', () => {
    expect(['2026-12-01', '01/12/2026', '1-12-26', '01.12.2026', '1 Dec 2026', '01-Dec-2026', '1 December, 2026'].map(readDay)).toEqual(Array(7).fill('2026-12-01'));
    expect(readDay('31/02/2026')).toBeUndefined();
    expect(readDay('Dec 1')).toBeUndefined();
  });
});

describe('the preview and the import', () => {
  const file = [
    'S.No,Item Name,Qty,Unit,Rate (Rs),As on',
    '1,Tyre 10.00-20,"1,200",Nos,"₹ 18,000",01/12/2026',
    '2,Bolt,8,PC,,',
    '3,tyre 10.00 - 20,4,Nos,,',
    '4,Grease,two,Kg,,',
    '5,Nut,5,,,',
    '6,Washer,3,PC,,31/02/2026',
    ',,,,,',
    '7,Bearing,2,Nos,,01/01/2099',
  ].join('\n');

  it('sorts each row into added, matches and unreadable, and writes nothing', () => {
    dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 6, date: '2026-12-01' }, karan);
    const before = dbStore.getOpeningStock().length;
    const preview = dbStore.previewOpeningImport(file, '2026-12-05');
    expect(preview.problem).toBeUndefined();
    expect(preview.added).toEqual([{ line: 2, itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 1200, date: '2026-12-01', rate: 18000 }]);
    expect(preview.matches.map((m) => [m.row.itemName, m.existing])).toEqual([
      ['Bolt', 'already entered: 6 PC, by Karan'],
      ['tyre 10.00 - 20', 'also on line 2 of this file'],
    ]);
    expect(preview.unreadable.map((u) => [u.line, u.problem])).toEqual([
      [5, 'The quantity "two" is not a number.'],
      [6, 'No unit.'],
      [7, 'The date "31/02/2026" cannot be read: write it as 01/12/2026.'],
      [9, 'Dated after today.'],
    ]);
    expect(dbStore.getOpeningStock()).toHaveLength(before);
  });

  it('says what the first row must name when it names no columns', () => {
    expect(dbStore.previewOpeningImport('Tyre,4,Nos', todayDateKey()).problem).toMatch(/first row must name the columns/);
  });

  it('saves the rows confirmed, each once, and lists any entered meanwhile', () => {
    const { added } = dbStore.previewOpeningImport('Item,Unit,Qty\nTyre,Nos,4\nBolt,PC,8', todayDateKey());
    // Someone enters Bolt on another phone before this is confirmed
    dbStore.addOpeningStock({ itemName: 'Bolt', unit: 'PC', qty: 6, date: todayDateKey() }, karan);
    const { saved, refused } = dbStore.importOpeningStock(added, karan);
    expect(saved.map((r) => r.item_name)).toEqual(['Tyre']);
    expect(refused.map((r) => r.row.itemName)).toEqual(['Bolt']);
    expect(refused[0].reason).toMatch(/already entered: 6 PC/);
  });
});
