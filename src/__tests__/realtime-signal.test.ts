import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Snapshot = { status: string; data?: Array<{ last_change: Date | null }> };
type FakeSub = {
  change: (s: Snapshot) => void;
  state: (s: { status: string }) => void;
  renewed: unknown[];
  unsubscribed: boolean;
};

const { subs, responses } = vi.hoisted(() => ({
  subs: [] as FakeSub[],
  responses: [] as Array<() => Response>,
}));

vi.mock('@neon/realtime/client', () => ({
  createRealtimeClient: () => ({
    close: () => {},
    subscribe: () => {
      const sub: FakeSub = { change: () => {}, state: () => {}, renewed: [], unsubscribed: false };
      subs.push(sub);
      return {
        onChange: (fn: FakeSub['change']) => (sub.change = fn),
        onStateChange: (fn: FakeSub['state']) => (sub.state = fn),
        renew: async (q: unknown) => void sub.renewed.push(q),
        unsubscribe: () => (sub.unsubscribed = true),
      };
    },
  }),
}));
vi.mock('@/lib/api-client', () => ({
  apiFetch: async () => (responses.shift() ?? ok)(),
}));

import { startChangeSignal } from '@/lib/realtime-signal';

const sealed = () => ({ capability: 'c', expiresAt: Date.now() + 60_000, queryFingerprint: 'f' });
const ok = () => Response.json({ enabled: true, url: 'wss://x', sealed: sealed() });
const at = (iso: string): Snapshot => ({ status: 'live', data: [{ last_change: new Date(iso) }] });
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  subs.length = 0;
  responses.length = 0;
});
afterEach(() => vi.useRealTimers());

describe('the live change signal', () => {
  it('stays quiet on the first result and calls back each time a save moves the last-change time', async () => {
    const onChange = vi.fn();
    const stop = startChangeSignal(onChange);
    await flush();
    expect(subs).toHaveLength(1);

    subs[0].change(at('2026-12-03T10:00:00Z'));
    expect(onChange).not.toHaveBeenCalled();
    subs[0].change({ status: 'stale', data: [{ last_change: new Date('2026-12-03T10:00:05Z') }] });
    expect(onChange).not.toHaveBeenCalled();
    subs[0].change(at('2026-12-03T10:00:05Z'));
    subs[0].change(at('2026-12-03T10:00:05Z'));
    subs[0].change(at('2026-12-03T10:00:09Z'));
    expect(onChange).toHaveBeenCalledTimes(2);
    stop();
  });

  it('renews the sealed query before it expires', async () => {
    const stop = startChangeSignal(() => {});
    await flush();
    await vi.advanceTimersByTimeAsync(51_000);
    expect(subs[0].renewed).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(51_000);
    expect(subs[0].renewed).toHaveLength(2);
    stop();
  });

  it('stops for good once the session has ended', async () => {
    const stop = startChangeSignal(() => {});
    await flush();
    responses.push(() => new Response(null, { status: 401 }));
    await vi.advanceTimersByTimeAsync(51_000);
    expect(subs[0].unsubscribed).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(subs).toHaveLength(1);
    stop();
  });

  it('starts a new connection after the subscription fails', async () => {
    const stop = startChangeSignal(() => {});
    await flush();
    subs[0].state({ status: 'error' });
    expect(subs[0].unsubscribed).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(subs).toHaveLength(2);
    stop();
  });

  it('does nothing when live updates are not configured', async () => {
    responses.push(() => Response.json({ enabled: false }));
    const stop = startChangeSignal(() => {});
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(subs).toHaveLength(0);
    stop();
  });
});
