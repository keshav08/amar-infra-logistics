import {
  createRealtimeClient,
  type MaterializedLiveQuerySubscription,
  type RealtimeClient,
  type SealedLiveQuery,
} from '@neon/realtime/client';
import { apiFetch } from '@/lib/api-client';

type Row = { last_change: Date | string | null };
type Signal = { url: string; sealed: SealedLiveQuery<Row> };

// The same timing Neon's own bindings use: renew 10 s before the sealed query expires, retry a failed fetch after 1 s
const RENEW_EARLY_MS = 10_000;
const RETRY_MS = 1_000;
// After a failed connection, try a brand-new one this much later (the 25-second check carries on meanwhile)
const RECONNECT_MS = 30_000;

class SignedOut extends Error {}

async function fetchSignal(): Promise<Signal | null> {
  const res = await apiFetch('/api/neon/realtime', { method: 'POST', cache: 'no-store' });
  if (res.status === 401) throw new SignedOut('Signed out');
  if (!res.ok) throw new Error(`Live updates unavailable (${res.status})`);
  const body = (await res.json()) as { enabled?: boolean; url?: string; sealed?: SealedLiveQuery<Row> };
  return body.enabled && body.url && body.sealed ? { url: body.url, sealed: body.sealed } : null;
}

const stamp = (row: Row | undefined) => {
  const v = row?.last_change;
  return v == null ? '' : v instanceof Date ? String(v.getTime()) : String(v);
};

/**
 * Listens to Neon Realtime for "something was saved" and calls onChange each time, so the app can pull the new
 * records straight away instead of waiting for its next scheduled check. Returns a function that stops listening.
 * Stops for good when the session ends; otherwise reconnects after a failure.
 */
export function startChangeSignal(onChange: () => void): () => void {
  let stopped = false;
  let client: RealtimeClient | null = null;
  let subscription: MaterializedLiveQuerySubscription<Row> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const teardown = () => {
    clearTimeout(timer);
    subscription?.unsubscribe();
    client?.close();
    subscription = null;
    client = null;
  };

  const reconnectLater = () => {
    teardown();
    if (!stopped) timer = setTimeout(connect, RECONNECT_MS);
  };

  const handleFailure = (error: unknown) => {
    if (error instanceof SignedOut) {
      stopped = true;
      teardown();
    } else {
      reconnectLater();
    }
  };

  const scheduleRenewal = (expiresAt: number) => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(renew, Math.max(0, expiresAt - Date.now() - RENEW_EARLY_MS));
  };

  async function renew() {
    const current = subscription;
    if (stopped || !current) return;
    let next: Signal | null;
    try {
      next = await fetchSignal();
    } catch (error) {
      if (error instanceof SignedOut) return handleFailure(error);
      timer = setTimeout(renew, RETRY_MS);
      return;
    }
    if (stopped || subscription !== current) return;
    if (!next) return reconnectLater();
    scheduleRenewal(next.sealed.expiresAt);
    current.renew(next.sealed).catch(reconnectLater);
  }

  async function connect() {
    let signal: Signal | null;
    try {
      signal = await fetchSignal();
    } catch (error) {
      return handleFailure(error);
    }
    if (stopped || !signal) return;

    client = createRealtimeClient({ url: signal.url, logLevel: 'error' });
    const sub = client.subscribe(signal.sealed);
    subscription = sub;
    let last: string | undefined;

    sub.onChange((snapshot) => {
      if (snapshot.status !== 'live') return;
      const now = stamp(snapshot.data?.[0]);
      // The first result (and each one after a reconnect) only sets the baseline unless it moved meanwhile
      if (last !== undefined && now !== last) onChange();
      last = now;
    });
    sub.onStateChange((state) => {
      if (state.status === 'error' && subscription === sub) reconnectLater();
    });
    scheduleRenewal(signal.sealed.expiresAt);
  }

  void connect();

  return () => {
    stopped = true;
    teardown();
  };
}
