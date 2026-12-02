import { describe, it, expect, vi } from 'vitest';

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

import { renameLegacySiteNames } from '@/lib/legacy-site-names';

describe('renameLegacySiteNames', () => {
  it('replaces each legacy demo site name with the site-list name', () => {
    const { records, changed } = renameLegacySiteNames([
      { id: 'a', site_name: 'Odisha Mega Highway (Package 4)' },
      { id: 'b', site_name: 'Rajnandgaon Bypass & ROB' },
      { id: 'c', site_name: 'Chhattisgarh Phase 3 Bridge & Flyover' },
      { id: 'd', site_name: 'Kodwa Solar Infrastructure Corridor' },
      { id: 'e', site_name: 'Narayanpur Hill Road Project' },
    ]);
    expect(changed).toBe(true);
    expect(records.map((r) => r.site_name)).toEqual([
      'OD-01 Narbhangpur Odisha',
      'RAJNANDGAON SITE (NHAI)',
      'CG-03 (P1) Hatma Kondagaon',
      'KUMHI BELODI ROAD (Bemetara)',
      'NARAYANPUR SITE',
    ]);
  });

  it('also renames challan destination and origin names', () => {
    const { records } = renameLegacySiteNames([
      { id: 'x', site_to_name: 'Odisha Mega Highway (Package 4)', site_from_name: 'Jindal Steel' },
    ]);
    expect(records[0].site_to_name).toBe('OD-01 Narbhangpur Odisha');
    expect(records[0].site_from_name).toBe('Jindal Steel');
  });

  it('leaves current names, user-entered names and other fields untouched', () => {
    const input = [
      { id: 'a', site_name: 'OD-01 Narbhangpur Odisha', remarks: 'Odisha Mega Highway (Package 4)' },
      { id: 'b', site_name: 'My Own Site' },
    ];
    const { records, changed } = renameLegacySiteNames(input);
    expect(changed).toBe(false);
    expect(records).toBe(input);
  });

  it('does not modify the records it was given', () => {
    const input = [{ id: 'a', site_name: 'Odisha Mega Highway (Package 4)' }];
    renameLegacySiteNames(input);
    expect(input[0].site_name).toBe('Odisha Mega Highway (Package 4)');
  });
});

describe('saved browser data with legacy site names', () => {
  it('is renamed when the store loads and written back', async () => {
    memoryStorage.clear();
    memoryStorage.set(
      'siteprocure_pos',
      JSON.stringify([{ id: 'PO-LEGACY', site_id: 'site-odi', site_name: 'Odisha Mega Highway (Package 4)', items: [] }])
    );
    vi.resetModules();
    const { dbStore } = await import('@/lib/db-store');

    expect(dbStore.getPOs().find((p) => p.id === 'PO-LEGACY')?.site_name).toBe('OD-01 Narbhangpur Odisha');
    const stored = JSON.parse(memoryStorage.get('siteprocure_pos') as string) as { site_name: string }[];
    expect(stored[0].site_name).toBe('OD-01 Narbhangpur Odisha');
  });
});
