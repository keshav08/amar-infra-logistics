import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { state } = vi.hoisted(() => ({
  state: {
    users: [] as Array<Record<string, unknown>>,
    subs: [] as Array<{ endpoint: string; user_id: string; subscription: unknown }>,
    deleted: [] as string[],
    sent: [] as Array<{ endpoint: string; payload: Record<string, string> }>,
    gone: new Set<string>(),
    broken: new Set<string>(),
  },
}));

vi.mock('web-push', () => ({
  default: {
    sendNotification: vi.fn(async (sub: { endpoint: string }, payload: string) => {
      if (state.gone.has(sub.endpoint)) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      if (state.broken.has(sub.endpoint)) throw Object.assign(new Error('Server error'), { statusCode: 500 });
      state.sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    }),
  },
}));

// A stand-in for the three queries the sender makes: accounts, their devices, and removing devices that are gone
vi.mock('@/lib/neon-postgres', () => {
  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('FROM public.siteprocure_entities')) return state.users.map((payload) => ({ payload }));
      if (text.includes('SELECT endpoint')) return state.subs.filter((s) => (values[0] as string[]).includes(s.user_id));
      if (text.includes('DELETE')) {
        state.deleted.push(...(values[0] as string[]));
        return [];
      }
      throw new Error(`unexpected query: ${text}`);
    },
    { query: async () => [] }
  );
  return { getNeonSql: () => sql };
});

import { sendPushForNotifications } from '@/lib/server/push-sender';
import { pushMessageFor, pushRecipients } from '@/lib/push-message';
import type { NotificationRecord, UserProfile } from '@/types';

const u = (id: string, name: string, role: string, extra: Record<string, unknown> = {}) =>
  ({ id, name, phone: '9', role, account_status: 'Approved', ...extra }) as unknown as UserProfile;
const engineer = u('user-ramesh', 'Ramesh Mohanty', 'site_engineer', { assigned_site_ids: ['site-odi'] });
const yogesh = u('user-yogesh', 'Yogesh Sir', 'purchase_head');
const vijay = u('user-vijay', 'Vijay Sahu Sir', 'purchase_head');
const director = u('user-karan', 'Karan', 'director');
const pendingHead = u('user-new', 'Yogesh Kumar', 'purchase_head', { account_status: 'Pending' });

const note = (extra: Partial<NotificationRecord>): NotificationRecord => ({
  id: 'N-1', type: 'NEW_REQUIREMENT', title: 'New Requirement: Steel', message: 'Ramesh raised REQ-2026-031 for OD-01',
  entity_id: 'REQ-2026-031', created_at: '2026-12-04T10:00:00.000Z', updated_at: '2026-12-04T10:00:00.000Z', ...extra,
});
const sub = (endpoint: string, user_id: string) => ({ endpoint, user_id, subscription: { endpoint, keys: { p256dh: 'k', auth: 'a' } } });

describe('who a push goes to, and what it says', () => {
  it('goes to the people the notification is for: approved accounts only, never the person who caused it', () => {
    const forHead = note({ targetRoles: ['purchase_head'], targetNames: ['YOGESH SIR'] });
    const users = [engineer, yogesh, vijay, director, pendingHead];
    expect(pushRecipients(forHead, users, engineer.id).map((x) => x.id)).toEqual(['user-yogesh']);
    expect(pushRecipients(forHead, users, yogesh.id)).toEqual([]);
  });

  it('opens the tab where its reader acts on it, and replaces an earlier alert for the same notification', () => {
    const po = note({ id: 'N-2', type: 'PO_ISSUED', title: 'PO issued for OD-01: PO-2026-0057', message: 'Vendor: Shree' });
    expect(pushMessageFor(po, engineer)).toEqual({ title: po.title, body: 'Vendor: Shree', url: '/?tab=pos', tag: 'N-2' });
    expect(pushMessageFor(note({}), yogesh).url).toBe('/?tab=requirements');
  });
});

describe('sending pushes', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'test-public';
    process.env.VAPID_PRIVATE_KEY = 'test-private';
    state.users = [engineer, yogesh, vijay, director] as unknown as Array<Record<string, unknown>>;
    state.subs = [sub('https://push.example/yogesh-phone', 'user-yogesh'), sub('https://push.example/yogesh-laptop', 'user-yogesh'), sub('https://push.example/vijay', 'user-vijay'), sub('https://push.example/ramesh', 'user-ramesh')];
    state.deleted = []; state.sent = []; state.gone = new Set(); state.broken = new Set();
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
  });

  it('reaches every device of the Purchase Head for the material, and no one else', async () => {
    const out = await sendPushForNotifications([note({ targetRoles: ['purchase_head'], targetNames: ['YOGESH SIR'] })], engineer.id);
    expect(state.sent.map((s) => s.endpoint).sort()).toEqual(['https://push.example/yogesh-laptop', 'https://push.example/yogesh-phone']);
    expect(state.sent[0].payload).toMatchObject({ title: 'New Requirement: Steel', url: '/?tab=requirements', tag: 'N-1' });
    expect(out).toEqual({ sent: 2, failed: 0, removed: 0 });
  });

  it('forgets a device the push service says is gone, and counts other failures without throwing', async () => {
    state.gone.add('https://push.example/yogesh-laptop');
    state.broken.add('https://push.example/yogesh-phone');
    const out = await sendPushForNotifications([note({ targetRoles: ['purchase_head'], targetNames: ['YOGESH SIR'] })], engineer.id);
    expect(out).toEqual({ sent: 0, failed: 1, removed: 1 });
    expect(state.deleted).toEqual(['https://push.example/yogesh-laptop']);
  });

  it('sends nothing when the signing keys are not set (local development, tests)', async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    const out = await sendPushForNotifications([note({ targetRoles: ['purchase_head'] })], engineer.id);
    expect(out).toEqual({ sent: 0, failed: 0, removed: 0 });
    expect(state.sent).toEqual([]);
  });
});
