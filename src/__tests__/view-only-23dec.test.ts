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

import { readFileSync } from 'node:fs';
import { dbStore } from '@/lib/db-store';
import { STORE_CHANGES, STORE_CHANGES_LEFT_OPEN } from '@/lib/view-only';
import { C, authorizeWrite, filterForRead } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { isPaymentVisibleToUser } from '@/lib/access-scope';
import { resolveTabForRole } from '@/lib/tab-navigation';
import type { UserProfile } from '@/types';
import { createTwoLinePO } from './helpers/lifecycle-fixtures';

/** Sunny, 23 Dec: a separate view-only login that sees everything, payments included, and changes nothing. */
const viewer = { id: 'user-view', name: 'Owner', phone: '9826100055', role: 'viewer', account_status: 'Approved' } as UserProfile;

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('a view-only login', () => {
  it('downloads every collection and sees the payments', () => {
    const rows = Object.values(C).filter((c) => c !== C.NOTIFICATIONS).map((collection) => ({ collection, payload: { id: 'x', site_id: 'any' } }));
    // But another login's saved views (Auditor, 25 Dec)
    expect(Object.keys(filterForRead(viewer as PublicUser, rows)).sort()).toEqual(rows.map((r) => r.collection).filter((c) => c !== C.VIEWS).sort());
    expect(isPaymentVisibleToUser({ site_id: 'any' }, viewer, [], [])).toBe(true);
    expect(resolveTabForRole('payments', 'viewer')).toBe('payments');
    expect(resolveTabForRole('users', 'viewer')).toBe('dashboard');
  });

  it('is refused every write by the server, but its own name and phone', () => {
    for (const collection of Object.values(C)) {
      expect(authorizeWrite(viewer as PublicUser, { collection, record: { id: 'new' } }, undefined).ok, collection).toBe(false);
    }
    const mine = { ...viewer } as unknown as Record<string, unknown>;
    expect(authorizeWrite(viewer as PublicUser, { collection: C.USERS, record: { ...mine, phone: '9826100056' } }, mine).ok).toBe(true);
    expect(authorizeWrite(viewer as PublicUser, { collection: C.USERS, record: { ...mine, role: 'director' } }, mine).ok).toBe(false);
  });

  it('changes nothing on its own device either', () => {
    const po = createTwoLinePO();
    const user = dbStore.registerUser({ name: 'Owner', phone: '9826100055', role: 'viewer', pin: '4821' });
    dbStore.approveUser(user.id, 'Karan', 'director');
    memoryStorage.set('siteprocure_device_owner', user.id);
    const before = JSON.stringify(dbStore.getPOs());
    expect(() => dbStore.updatePOStatus(po.id, 'Cancelled')).toThrow(/view only/);
    expect(() => dbStore.addSite({} as never)).toThrow(/view only/);
    expect(JSON.stringify(dbStore.getPOs())).toBe(before);
  });

  it('is offered no bill to upload, on Payments or on the Invoice tab (demo test, 28 Dec)', () => {
    expect(readFileSync('src/app/page.tsx', 'utf8')).toContain('onOpenInvoiceUpload={isViewOnly(currentUser) ? undefined : handleOpenInvoiceModal}');
    expect(readFileSync('src/components/invoice/InvoiceUploadPanel.tsx', 'utf8')).toContain('{!severalPOs && !isViewOnly(currentUser) && (');
  });

  it('every method of the store that saves is refused to it, or left open on purpose', () => {
    const lines = readFileSync('src/lib/db-store.ts', 'utf8').split('\n');
    const calls = new Map<string, { open: boolean; uses: Set<string> }>();
    let now: { open: boolean; uses: Set<string> } | undefined;
    for (const line of lines) {
      const m = /^ {2}(public |private )?(async )?([a-zA-Z_]\w*)(<[^>]*>)?\(/.exec(line);
      if (m && m[3] !== 'constructor') calls.set(m[3], (now = { open: m[1] !== 'private ', uses: new Set() }));
      for (const c of line.matchAll(/this\.(\w+)\(/g)) now?.uses.add(c[1]);
    }
    // The app's own work: loading, merging a download, history lines and sending
    const own = new Set(['init', 'hydrateFromNeon', 'logAudit', 'pushCollectionToNeon', 'sendWaiting', 'uploadUnsyncedRecords', 'scheduleRemoteSync', 'migrateLegacySiteNames', 'save']);
    const saves = new Set([...calls].filter(([n, c]) => !own.has(n) && c.uses.has('save')).map(([n]) => n));
    for (let grew = true; grew; ) {
      grew = false;
      for (const [n, c] of calls) if (!saves.has(n) && !own.has(n) && [...c.uses].some((u) => saves.has(u))) grew = Boolean(saves.add(n));
    }
    const listed = new Set<string>([...STORE_CHANGES, ...STORE_CHANGES_LEFT_OPEN]);
    expect(saves.size).toBeGreaterThan(80);
    expect([...saves].filter((n) => calls.get(n)!.open && !listed.has(n))).toEqual([]);
    expect(STORE_CHANGES.filter((n) => !calls.has(n))).toEqual([]);
  });
});
