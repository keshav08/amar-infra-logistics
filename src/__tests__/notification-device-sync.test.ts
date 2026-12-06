import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage, apiFetch, fullKeys } = vi.hoisted(() => {
  const store = new Map<string, string>();
  // Keys whose writes fail as a full browser storage does ('*' for every key)
  const full = new Set<string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full.has(k) || full.has('*')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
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
  // Online, so saves are pushed to the sync API and hydration pulls from it.
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store, apiFetch: vi.fn(), fullKeys: full };
});

vi.mock('@/lib/api-client', () => ({ apiFetch }));

import { dbStore } from '@/lib/db-store';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import type { NotificationRecord } from '@/types';

const KEY = 'siteprocure_app_notifications';
const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response;

function fromAnotherDevice(overrides: Partial<NotificationRecord> = {}): NotificationRecord {
  const at = new Date(Date.now() + 1000).toISOString();
  return {
    id: `NOTIF-remote-${Math.random().toString(36).slice(2)}`,
    type: 'PO_APPROVED',
    title: 'PO approved: PO-2026-0099',
    message: 'Karan approved PO-2026-0099.',
    entity_id: 'PO-2026-0099',
    targetUserIds: ['user-purchaser'],
    created_at: at,
    updated_at: at,
    ...overrides,
  };
}

beforeEach(() => {
  fullKeys.clear();
  memoryStorage.clear();
  dbStore.resetToDefaults();
  apiFetch.mockReset();
  apiFetch.mockResolvedValue(ok({ success: true }));
});

describe('a notification created on this device', () => {
  it('is uploaded to the shared sync collection, without the record or site it is about', async () => {
    dbStore.registerUser({ name: 'New Engineer', phone: '9100000020', role: 'site_engineer', pin: '1111', assigned_site_ids: ['site-odi'] });
    await new Promise((r) => setTimeout(r, 700)); // saves are pushed after a 500 ms debounce

    const pushes = apiFetch.mock.calls
      .filter(([url, init]) => url === '/api/neon/sync' && init?.method === 'POST')
      .flatMap(([, init]) => JSON.parse(init.body).items as { collection: string; record: Record<string, unknown> }[])
      .filter((item) => item.collection === KEY);
    expect(pushes.length).toBeGreaterThan(0);
    const record = pushes[0].record;
    expect(record.title).toBe('New Account Approval: New Engineer');
    expect(record.targetRoles).toEqual(['director']);
    // A site_id would make the server refuse a Site Engineer's upload of notifications about other sites
    expect(record).not.toHaveProperty('site_id');
    expect(record).not.toHaveProperty('data');
  });
});

describe('a notification created on another device', () => {
  it('arrives with the next sync and reaches only the person it is for', async () => {
    const local = dbStore.registerUser({ name: 'Local Signup', phone: '9100000021', role: 'site_engineer', pin: '1111' });
    const remote = fromAnotherDevice();
    apiFetch.mockImplementation(async (url: string) =>
      url.startsWith('/api/neon/sync') ? ok({ success: true, collections: { [KEY]: [remote] }, latestUpdatedAt: remote.updated_at }) : ok({})
    );

    expect(await dbStore.hydrateFromNeon()).toBe(true);

    const all = dbStore.getNotifications();
    expect(all[0].id).toBe(remote.id); // newest first
    expect(all.some((n) => n.title === `New Account Approval: ${local.name}`)).toBe(true); // local ones kept
    const users = dbStore.getUsers();
    const purchaser = users.find((u) => u.id === 'user-purchaser')!;
    const others = users.filter((u) => u.id !== 'user-purchaser');
    expect(shouldDeliverNotification(remote, purchaser)).toBe(true);
    expect(others.filter((u) => shouldDeliverNotification(remote, u))).toEqual([]);
    expect(JSON.parse(memoryStorage.get(KEY)!).some((n: NotificationRecord) => n.id === remote.id)).toBe(true);
  });

  it('is not duplicated when the same notification syncs twice', async () => {
    const remote = fromAnotherDevice();
    apiFetch.mockResolvedValue(ok({ success: true, collections: { [KEY]: [remote] }, latestUpdatedAt: remote.updated_at }));
    await dbStore.hydrateFromNeon();
    await dbStore.hydrateFromNeon();
    expect(dbStore.getNotifications().filter((n) => n.id === remote.id)).toHaveLength(1);
  });

  it('keeps only the newest 150 on the device', async () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      fromAnotherDevice({ id: `NOTIF-bulk-${i}`, created_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() })
    );
    apiFetch.mockResolvedValue(ok({ success: true, collections: { [KEY]: many }, latestUpdatedAt: many[199].created_at }));
    await dbStore.hydrateFromNeon();
    const kept = dbStore.getNotifications();
    expect(kept).toHaveLength(150);
    expect(kept[0].id).toBe('NOTIF-bulk-199');
    expect(kept.some((n) => n.id === 'NOTIF-bulk-0')).toBe(false);
  });
});

describe("when the phone's storage is full", () => {
  it('a collection that no longer fits does not stop the rest of the download, notifications included', async () => {
    const remote = fromAnotherDevice();
    const grn = { id: 'GRN-big', po_id: 'PO-1', site_id: 'site-odi', updated_at: remote.updated_at };
    fullKeys.add('siteprocure_grns');
    apiFetch.mockImplementation(async (url: string) =>
      url.startsWith('/api/neon/sync')
        ? ok({ success: true, collections: { siteprocure_grns: [grn], [KEY]: [remote] }, latestUpdatedAt: remote.updated_at })
        : ok({})
    );

    expect(await dbStore.hydrateFromNeon()).toBe(true);
    expect(dbStore.getNotifications()[0].id).toBe(remote.id);
    expect(JSON.parse(memoryStorage.get(KEY)!).some((n: NotificationRecord) => n.id === remote.id)).toBe(true);
    // Not kept on the phone, but the app still has it for this session
    expect(dbStore.getGRNs().some((g) => g.id === 'GRN-big')).toBe(true);
  });

  it('a change made on the phone still reaches Neon', async () => {
    fullKeys.add('*');
    dbStore.registerUser({ name: 'Full Phone', phone: '9100000022', role: 'site_engineer', pin: '1111', assigned_site_ids: ['site-odi'] });
    await new Promise((r) => setTimeout(r, 700));
    const pushed = apiFetch.mock.calls
      .filter(([url, init]) => url === '/api/neon/sync' && init?.method === 'POST')
      .flatMap(([, init]) => JSON.parse(init.body).items as { collection: string; record: Record<string, unknown> }[]);
    expect(pushed.some((i) => i.collection === KEY && i.record.title === 'New Account Approval: Full Phone')).toBe(true);
  });
});

describe("the Director's settings", () => {
  it("are sent to Neon when the Director changes them, and reach other phones on their next sync", async () => {
    dbStore.setAllowPastRequirementDates(true, { name: 'Karan', role: 'director' });
    await new Promise((r) => setTimeout(r, 700));
    const pushed = apiFetch.mock.calls
      .filter(([url, init]) => url === '/api/neon/sync' && init?.method === 'POST')
      .flatMap(([, init]) => JSON.parse(init.body).items as { collection: string; record: Record<string, unknown> }[]);
    expect(pushed.some((i) => i.collection === 'siteprocure_settings' && i.record.allow_past_requirement_dates === true)).toBe(true);

    // Another phone: starts with the default, then downloads the Director's change
    memoryStorage.clear();
    dbStore.resetToDefaults();
    expect(dbStore.getAppSettings().allow_past_requirement_dates).toBe(false);
    const at = new Date(Date.now() + 1000).toISOString();
    apiFetch.mockResolvedValue(
      ok({ success: true, collections: { siteprocure_settings: [{ id: 'app-settings', allow_past_requirement_dates: true, updated_by: 'Karan', updated_at: at }] }, latestUpdatedAt: at })
    );
    await dbStore.hydrateFromNeon();
    expect(dbStore.getAppSettings()).toMatchObject({ allow_past_requirement_dates: true, updated_by: 'Karan' });
  });
});
