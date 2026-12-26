import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/*
 * Opening the app fetches only what changed since this device last downloaded (24 Dec). Devices with their own
 * storage and their own kept copy sync through the real route handlers over one shared table.
 */
const { device, server } = vi.hoisted(() => {
  process.env.SESSION_SECRET = 'server-copy-secret-0123456789-abcdefghi';
  const device = { storage: new Map<string, string>(), parts: new Map<string, string>(), cookie: '' };
  const storage = {
    getItem: (k: string) => device.storage.get(k) ?? null,
    setItem: (k: string, v: string) => void device.storage.set(k, String(v)),
    removeItem: (k: string) => void device.storage.delete(k),
    clear: () => device.storage.clear(),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, localStorage: storage, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return {
    device,
    server: {
      db: null as unknown as ReturnType<typeof import('./helpers/fake-neon').fakeNeon>,
      route: null as unknown as typeof import('@/app/api/neon/sync/route'),
      /** Each download: the address asked for, and how many records came back. */
      downloads: [] as Array<{ url: string; count: number; full: boolean }>,
      beforeAnswer: null as null | (() => void),
    },
  };
});

vi.mock('@/lib/neon-postgres', () => ({ getNeonSql: () => server.db.sql }));
vi.mock('@/lib/server-copy-db', () => ({
  readParts: async () => new Map(device.parts),
  changeParts: async (names: string[], change: (held: Map<string, string>) => Map<string, string> | null, { clear = false } = {}) => {
    const held = new Map(names.filter((n) => device.parts.has(n)).map((n) => [n, device.parts.get(n)!]));
    const next = change(held);
    if (!next) return true;
    if (clear) device.parts.clear();
    next.forEach((v, k) => device.parts.set(k, v));
    return true;
  },
}));
vi.mock('@/lib/api-client', () => ({
  apiFetch: async (path: string, init: RequestInit = {}) => {
    if (!path.startsWith('/api/neon/sync')) return new Response('{}', { status: 404 });
    const request = new Request(`https://amarinfra.co.in${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), cookie: device.cookie } });
    if (init.method === 'POST') return server.route.POST(request);
    const res = await server.route.GET(request);
    const body = await res.clone().json();
    server.downloads.push({ url: path, count: body.count, full: body.full });
    server.beforeAnswer?.();
    return res;
  },
}));

import { fakeNeon } from './helpers/fake-neon';
import * as syncRoute from '@/app/api/neon/sync/route';
import { signSession } from '@/lib/server/session';
import { DEMO_USERS } from '@/lib/seed-data';
import { keepServerCopy, loadServerCopy, withChanges } from '@/lib/server-copy';

const START = new Date('2026-12-24T09:00:00Z');
type Kept = { storage: Map<string, string>; parts: Map<string, string> };
const newDevice = (): Kept => ({ storage: new Map(), parts: new Map() });

/** Opens the app: a fresh store over what the device kept, signed in, with its first download done. */
async function open(uid: string, d: Kept) {
  const user = DEMO_USERS.find((u) => u.id === uid)!;
  device.storage = d.storage;
  device.parts = d.parts;
  device.cookie = `__session=${encodeURIComponent(signSession({ uid, role: user.role, pv: 1 }))}`;
  vi.resetModules();
  const { dbStore } = await import('@/lib/db-store');
  dbStore.beginSession(uid);
  server.downloads.length = 0;
  await dbStore.hydrateFromNeon();
  // The next regular check: it sees what the first download's upload (the built-in lists) added
  await dbStore.hydrateFromNeon();
  await vi.advanceTimersByTimeAsync(50);
  return dbStore;
}
const meta = (d: Kept) => JSON.parse(d.parts.get('meta') ?? 'null');
const vendor = (id: string, extra = {}) => ({ id, name: `Vendor ${id}`, updated_at: '2026-12-20T00:00:00Z', ...extra });
/** Records saved long enough ago that looking back five minutes does not fetch them again. */
const age = () => server.db.entities.forEach((r) => (r.updated_at = new Date(r.updated_at.getTime() - 3600_000)));

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  server.db = fakeNeon();
  server.route = syncRoute;
  server.beforeAnswer = null;
  for (const u of DEMO_USERS) {
    server.db.put('siteprocure_users', { ...u, pin: undefined, account_status: 'Approved' });
    server.db.credentials.set(u.id, { user_id: u.id, pin_hash: 'scrypt$unused', pin_version: 1, failed_attempts: 0, locked_until: null });
  }
  for (let i = 0; i < 40; i++) server.db.put('siteprocure_vendors', vendor(`v-${i}`));
  age();
  server.db.put('siteprocure_vendors', vendor('v-last'));
});
afterEach(() => vi.useRealTimers());

describe('opening the app again', () => {
  it('fetches only what changed, and shows the same as downloading everything', async () => {
    const d = newDevice();
    await open('user-karan', d);
    expect(server.downloads[0]).toMatchObject({ url: '/api/neon/sync', full: true });
    age();

    server.db.put('siteprocure_vendors', vendor('v-new'));
    server.db.put('siteprocure_vendors', vendor('v-3', { name: 'Renamed', updated_at: '2026-12-24T10:00:00Z' }));
    server.db.put('siteprocure_vendors', vendor('v-4', { deleted_at: '2026-12-24T10:00:00Z', updated_at: '2026-12-24T10:00:00Z' }));
    const again = await open('user-karan', d);
    expect(server.downloads[0].full).toBe(false);
    expect(server.downloads[0].count).toBeLessThan(10);

    const fresh = await open('user-karan', newDevice());
    const list = (s: typeof fresh) => s.getVendors().map((v) => `${v.id} ${v.name}`).sort();
    expect(list(again)).toEqual(list(fresh));
    expect(list(again)).toContain('v-3 Renamed');
    expect(again.getVendors().some((v) => v.id === 'v-4')).toBe(false);
    expect(again.hasFinishedFirstSync()).toBe(true);
  });

  it('tells the screens when the first download and its upload are done, however long that takes', async () => {
    device.storage = new Map();
    device.parts = new Map();
    device.cookie = `__session=${encodeURIComponent(signSession({ uid: 'user-karan', role: DEMO_USERS.find((u) => u.id === 'user-karan')!.role, pv: 1 }))}`;
    vi.resetModules();
    const { dbStore } = await import('@/lib/db-store');
    dbStore.beginSession('user-karan');
    const heard: boolean[] = [];
    dbStore.subscribe(() => heard.push(dbStore.hasFinishedFirstSync()));
    await dbStore.hydrateFromNeon();
    expect(heard[0]).toBe(false);
    expect(heard.at(-1)).toBe(true);
  });

  it('works when the phone lost its other storage: every record comes from the kept copy', async () => {
    const d = newDevice();
    await open('user-karan', d);
    const owner = d.storage.get('siteprocure_device_owner')!;
    d.storage.clear();
    d.storage.set('siteprocure_device_owner', owner);
    const again = await open('user-karan', d);
    expect(server.downloads[0].full).toBe(false);
    const fresh = await open('user-karan', newDevice());
    expect(again.getVendors().map((v) => v.id).sort()).toEqual(fresh.getVendors().map((v) => v.id).sort());
    expect(again.getVendors().some((v) => v.id === 'v-7')).toBe(true);
  });

  it('sends an entry made on this device that the server never got', async () => {
    const d = newDevice();
    await open('user-karan', d);
    const local = JSON.parse(d.storage.get('siteprocure_vendors')!);
    d.storage.set('siteprocure_vendors', JSON.stringify([...local, vendor('v-offline', { updated_at: '2026-12-24T09:30:00Z' })]));
    await open('user-karan', d);
    expect(server.db.payload('siteprocure_vendors', 'v-offline')).toBeTruthy();
  });

  it('keeps up with the checks made while the app is open', async () => {
    const d = newDevice();
    const store = await open('user-karan', d);
    const before = meta(d).upTo;
    server.db.put('siteprocure_vendors', vendor('v-live'));
    await store.hydrateFromNeon();
    await vi.advanceTimersByTimeAsync(50);
    expect(meta(d).upTo > before).toBe(true);
    expect(d.parts.get('records:siteprocure_vendors')).toContain('v-live');
    expect(d.parts.get('records:siteprocure_vendors')).toContain('v-39');
  });
});

describe('when changes alone are not enough, everything is downloaded', () => {
  it('after records were taken out of the database', async () => {
    const d = newDevice();
    await open('user-karan', d);
    server.db.entities.delete('siteprocure_vendors|v-7');
    await open('user-karan', d);
    expect(server.downloads[0].full).toBe(true);
  });

  it('after a Site Engineer is given another site, whose older records did not change', async () => {
    server.db.put('siteprocure_requirements', { id: 'REQ-CG3', site_id: 'site-cg3', item_category: 'Steel', updated_at: '2026-12-01T00:00:00Z' });
    age();
    const d = newDevice();
    const first = await open('user-engineer', d);
    expect(first.getRequirements().some((r) => r.id === 'REQ-CG3')).toBe(false);
    const user = server.db.payload('siteprocure_users', 'user-engineer')!;
    server.db.put('siteprocure_users', { ...user, assigned_site_ids: ['site-odi', 'site-cg3'], updated_at: '2026-12-24T09:00:00Z' });
    const again = await open('user-engineer', d);
    expect(server.downloads[0].full).toBe(true);
    expect(again.getRequirements().some((r) => r.id === 'REQ-CG3')).toBe(true);
  });

  it('after a week, or a day for a Site Engineer', async () => {
    for (const [uid, days, full] of [['user-karan', 2, false], ['user-karan', 8, true], ['user-engineer', 2, true]] as const) {
      vi.setSystemTime(START);
      const d = newDevice();
      await open(uid, d);
      vi.setSystemTime(START.getTime() + days * 86400_000);
      await open(uid, d);
      expect(server.downloads[0].full, `${uid} after ${days} days`).toBe(full);
    }
  });
});

describe("one account's records on a shared device", () => {
  it('are forgotten when another account signs in', async () => {
    const d = newDevice();
    await open('user-karan', d);
    expect(d.parts.get('records:siteprocure_vendors')).toBeTruthy();
    const engineer = await open('user-engineer', d);
    expect(server.downloads[0].full).toBe(true);
    expect(meta(d).owner).toBe('user-engineer');
    expect([...d.parts.keys()]).not.toContain('records:siteprocure_vendors');
    expect(engineer.getVendors()).toEqual([]);
  });

  it('are not taken by it from a download that was already on its way', async () => {
    const d = newDevice();
    const store = await open('user-karan', d);
    server.db.put('siteprocure_vendors', vendor('v-late'));
    server.beforeAnswer = () => {
      server.beforeAnswer = null;
      store.beginSession('user-engineer');
    };
    // The phone's session is the engineer's from here on
    const engineer = DEMO_USERS.find((u) => u.id === 'user-engineer')!;
    const change = server.beforeAnswer;
    server.beforeAnswer = () => {
      change();
      device.cookie = `__session=${encodeURIComponent(signSession({ uid: engineer.id, role: engineer.role, pv: 1 }))}`;
    };
    server.downloads.length = 0;
    expect(await store.hydrateFromNeon()).toBe(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(server.downloads.map((x) => x.full)).toEqual([false, true]);
    expect(store.getVendors()).toEqual([]);
    expect(meta(d).owner).toBe('user-engineer');
    expect([...d.parts.keys()]).not.toContain('records:siteprocure_vendors');
  });

  it('a new device uses the first download, asked for before the account was known', async () => {
    const d = newDevice();
    device.storage = d.storage;
    device.parts = d.parts;
    device.cookie = `__session=${encodeURIComponent(signSession({ uid: 'user-karan', role: 'director', pv: 1 }))}`;
    vi.resetModules();
    const { dbStore } = await import('@/lib/db-store');
    server.downloads.length = 0;
    server.beforeAnswer = () => {
      server.beforeAnswer = null;
      dbStore.beginSession('user-karan');
    };
    expect(await dbStore.hydrateFromNeon()).toBe(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(server.downloads).toHaveLength(1);
    expect(dbStore.getVendors().some((v) => v.id === 'v-7')).toBe(true);
    expect(meta(d).owner).toBe('user-karan');
  });
});

describe('the kept copy', () => {
  const at = (s: number) => new Date(START.getTime() + s * 1000).toISOString();
  const rec = (id: string, n = 0) => ({ id, n });
  const full = { collections: { a: [rec('1'), rec('2')] }, latestUpdatedAt: at(10), full: true, scope: 's', rows: 2 };

  it('takes changes only where they follow on, from any tab', async () => {
    device.parts = new Map();
    await keepServerCopy('u', null, full);
    // A tab further ahead: this copy lacks what came between, so it is left as it was
    await keepServerCopy('u', at(20), { collections: { a: [rec('3')] }, latestUpdatedAt: at(30), full: false, scope: 's', rows: 3 });
    expect((await loadServerCopy('u'))).toMatchObject({ upTo: at(10), collections: { a: [rec('1'), rec('2')] } });
    await keepServerCopy('u', at(5), { collections: { a: [rec('2', 1)] }, latestUpdatedAt: at(30), full: false, scope: 's', rows: 2 });
    expect((await loadServerCopy('u'))).toMatchObject({ upTo: at(30), collections: { a: [rec('2', 1), rec('1')] } });
    // Another account's, or for other rights: not mixed in
    await keepServerCopy('u', at(30), { collections: { a: [rec('9')] }, latestUpdatedAt: at(40), full: false, scope: 'other', rows: 3 });
    expect((await loadServerCopy('u'))?.upTo).toBe(at(30));
    expect(await loadServerCopy('someone-else')).toBeNull();
  });

  it('is not used when it cannot be read', async () => {
    device.parts = new Map();
    await keepServerCopy('u', null, full);
    device.parts.set('records:a', '[{"id":');
    expect(await loadServerCopy('u')).toBeNull();
  });

  it('puts each changed record in once', () => {
    expect(withChanges({ a: [rec('1'), rec('2')], b: [rec('x')] }, { a: [rec('1', 5)], c: [rec('y')] })).toEqual({ a: [rec('1', 5), rec('2')], b: [rec('x')], c: [rec('y')] });
  });
});

describe('the regular check', () => {
  const check = async (uid: string, query: string) => {
    const user = DEMO_USERS.find((u) => u.id === uid)!;
    const cookie = `__session=${encodeURIComponent(signSession({ uid, role: user.role, pv: 1 }))}`;
    return (await syncRoute.GET(new Request(`https://amarinfra.co.in/api/neon/sync${query}`, { headers: { cookie } }))).json();
  };

  it('with nothing new keeps its place, so the next one does not download everything', async () => {
    const since = '2027-01-01T00:00:00.000Z';
    const json = await check('user-karan', `?since=${since}`);
    expect(json).toMatchObject({ count: 0, latestUpdatedAt: since, full: false });
  });

  it('still reports the highest numbers used, PO numbers and deleted records included', async () => {
    server.db.put('siteprocure_pos', { id: 'PO-2026-0043-K7', po_number: 'PO-2026-0051' });
    server.db.put('siteprocure_grns', { id: 'GRN-2026-0115-AB', deleted_at: '2026-12-20T00:00:00Z' });
    expect((await check('user-karan', '?since=2027-01-01T00:00:00.000Z')).numbering).toEqual({ 'PO-2026-': 51, 'GRN-2026-': 115 });
  });
});
