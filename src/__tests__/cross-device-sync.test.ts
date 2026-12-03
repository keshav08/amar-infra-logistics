import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/*
 * Three devices (the Site Engineer's phone, the Purchase Head's iPad, the Owner's screen), each with its own
 * storage and its own copy of the store, sharing one Neon table, as on the live static Firebase site.
 * There the site has no API: Firebase answers /api/neon/sync, POST included, with the app page and a 200,
 * so every save has to reach Neon directly from the browser.
 */
const { device, neon } = vi.hoisted(() => {
  const device = { storage: new Map<string, string>() };
  const storage = {
    getItem: (k: string) => device.storage.get(k) ?? null,
    setItem: (k: string, v: string) => void device.storage.set(k, String(v)),
    removeItem: (k: string) => void device.storage.delete(k),
    clear: () => device.storage.clear(),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', {
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: storage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });

  // The shared table, with the same "newer copy wins" rule as the SQL in neon-browser-fallback.ts
  type Row = { collection: string; payload: { id: string; updated_at?: string }; updated_at: string };
  const rows = new Map<string, Row>();
  let dbClock = Date.parse('2026-12-03T00:00:00Z');
  const neon = {
    rows,
    failing: false,
    reset() {
      rows.clear();
      this.failing = false;
    },
    async upsert(collection: string, records: Array<{ id?: string; updated_at?: string }>) {
      if (neon.failing) throw new Error('network');
      for (const record of records) {
        if (!record.id) continue;
        const key = `${collection}|${record.id}`;
        const stored = rows.get(key)?.payload.updated_at ?? '';
        const incoming = record.updated_at ?? '';
        if (!rows.has(key) || stored <= incoming || incoming === '') {
          rows.set(key, {
            collection,
            payload: JSON.parse(JSON.stringify(record)),
            updated_at: new Date(++dbClock).toISOString(),
          });
        }
      }
      return true;
    },
    async fetch(_collection?: string, since?: string) {
      const collections: Record<string, unknown[]> = {};
      let latestUpdatedAt = new Date(0).toISOString();
      for (const row of rows.values()) {
        if (since && row.updated_at <= since) continue;
        (collections[row.collection] ??= []).push(JSON.parse(JSON.stringify(row.payload)));
        if (row.updated_at > latestUpdatedAt) latestUpdatedAt = row.updated_at;
      }
      return { collections, latestUpdatedAt };
    },
    requirement(id: string) {
      return rows.get(`siteprocure_requirements|${id}`)?.payload as { id: string; status: string } | undefined;
    },
  };
  return { device, neon };
});

const firebasePage = vi.hoisted(() =>
  vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON");
    },
  }))
);
vi.mock('@/lib/api-client', () => ({ apiFetch: firebasePage }));
vi.mock('@/lib/neon-browser-fallback', () => ({
  isDirectNeonConfigured: () => true,
  fetchEntitiesDirectFromNeon: (collection?: string, since?: string) => neon.fetch(collection, since),
  upsertEntitiesDirectToNeon: (collection: string, records: Array<{ id?: string }>) => neon.upsert(collection, records),
}));

import type { SiteRequirement, UserProfile } from '@/types';

type Store = (typeof import('@/lib/db-store'))['dbStore'];
type Device = { storage: Map<string, string>; store: Store };

/** Opens the app on a device: a fresh copy of the store over that device's own storage. */
async function openApp(storage = new Map<string, string>()): Promise<Device> {
  device.storage = storage;
  vi.resetModules();
  const { dbStore } = await import('@/lib/db-store');
  return { storage, store: dbStore };
}

/** Runs an action on a device and lets its saves reach Neon (they are sent 500 ms after the change). */
async function on<T>(d: Device, action: (store: Store) => T | Promise<T>): Promise<T> {
  device.storage = d.storage;
  const result = await action(d.store);
  await vi.advanceTimersByTimeAsync(600);
  return result;
}

function raiseSlipRequirement(store: Store, category = 'Cement'): SiteRequirement {
  return store.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: category,
    categories: [category],
    items: [],
    input_mode: 'photo',
    media_url: 'data:image/jpeg;base64,AAA',
    priority: 'normal',
    required_by_date: '2026-12-20',
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
  });
}

async function userOn(d: Device, id: string): Promise<UserProfile> {
  return on(d, (store) => store.getUsers().find((u) => u.id === id)!);
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-03T09:00:00Z') });
  neon.reset();
  firebasePage.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('on the static site, where /api/neon/sync answers with the app page', () => {
  it('requirements raised on the phone reach the Purchase Head and the Owner, with their notifications', async () => {
    const phone = await openApp();
    const first = await on(phone, (s) => raiseSlipRequirement(s));
    vi.advanceTimersByTime(5000);
    const second = await on(phone, (s) => raiseSlipRequirement(s));

    expect(neon.requirement(first.id)).toBeDefined();
    expect(neon.requirement(second.id)).toBeDefined();

    const { isRequirementVisibleToUser } = await import('@/lib/access-scope');
    const { shouldDeliverNotification } = await import('@/lib/notification-routing');

    const ipad = await openApp();
    await on(ipad, (s) => s.hydrateFromNeon());
    const yogesh = await userOn(ipad, 'user-yogesh');
    const visibleToHead = ipad.store
      .getRequirements()
      .filter((r) => isRequirementVisibleToUser(r, yogesh, ipad.store.getUsers()))
      .map((r) => r.id);
    expect(visibleToHead).toEqual(expect.arrayContaining([first.id, second.id]));
    const headNotes = ipad.store
      .getNotifications()
      .filter((n) => n.type === 'NEW_REQUIREMENT' && shouldDeliverNotification(n, yogesh));
    expect(headNotes.map((n) => n.entity_id)).toEqual(expect.arrayContaining([first.id, second.id]));

    const owner = await openApp();
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getRequirements().map((r) => r.id)).toEqual(expect.arrayContaining([first.id, second.id]));
  });

  it('stops asking the missing API once it has answered with a page', async () => {
    const phone = await openApp();
    await on(phone, (s) => raiseSlipRequirement(s));
    await on(phone, (s) => raiseSlipRequirement(s));
    expect(firebasePage.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(1);
  });

  it('uploads requirements left on the phone while saving failed, the next time the app opens there', async () => {
    const phone = await openApp();
    neon.failing = true;
    const stranded = await on(phone, (s) => raiseSlipRequirement(s));
    expect(neon.requirement(stranded.id)).toBeUndefined();

    neon.failing = false;
    const reopened = await openApp(phone.storage);
    await on(reopened, (s) => s.hydrateFromNeon());
    expect(neon.requirement(stranded.id)).toBeDefined();

    const owner = await openApp();
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getRequirements().some((r) => r.id === stranded.id)).toBe(true);
  });

  it('an approval on the iPad is not undone by the phone saving its older copy', async () => {
    const phone = await openApp();
    const req = await on(phone, (s) => raiseSlipRequirement(s));

    const ipad = await openApp();
    await on(ipad, (s) => s.hydrateFromNeon());
    vi.advanceTimersByTime(60_000);
    await on(ipad, (s) => s.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' }));
    expect(neon.requirement(req.id)?.status).toBe('Approved');

    // The phone has not synced since, and saves its whole requirement list (old copy of `req` included)
    await on(phone, async (s) => {
      raiseSlipRequirement(s);
      await s.pushCollectionToNeon('siteprocure_requirements', s.getRequirements());
    });
    expect(neon.requirement(req.id)?.status).toBe('Approved');

    // ...and the phone hears about the approval on its next sync
    await on(phone, (s) => s.hydrateFromNeon());
    expect(phone.store.getRequirements().find((r) => r.id === req.id)?.status).toBe('Approved');
  });

  it('two phones raising a requirement before syncing get different numbers, and both are kept', async () => {
    const phoneA = await openApp();
    const phoneB = await openApp();
    const a = await on(phoneA, (s) => raiseSlipRequirement(s));
    const b = await on(phoneB, (s) => raiseSlipRequirement(s, 'Steel'));

    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^REQ-2026-\d{3}-[A-Z0-9]{2}$/);
    const owner = await openApp();
    await on(owner, (s) => s.hydrateFromNeon());
    expect(owner.store.getRequirements().map((r) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));
  });
});
