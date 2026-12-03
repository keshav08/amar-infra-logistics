import { createRealtime, rawSql, type RawSqlQuery, type RealtimeServer, type SealedLiveQuery } from '@neon/realtime/server';

/**
 * The one live query browsers subscribe to: when any record last changed. It carries no record contents, so it is
 * safe for every signed-in user. When it moves, each browser pulls what it may see through /api/neon/sync.
 */
const CHANGE_SIGNAL_SQL = 'SELECT max(updated_at) AS last_change FROM public.siteprocure_entities';

export type ChangeSignalRow = { last_change: Date | null };

export type ChangeSignal = { url: string; sealed: SealedLiveQuery<ChangeSignalRow> };

let server: { key: string; realtime: RealtimeServer<RawSqlQuery<unknown>> } | null = null;

function realtimeServer(): { url: string; realtime: RealtimeServer<RawSqlQuery<unknown>> } | null {
  const url = process.env.NEON_REALTIME_URL;
  const secret = process.env.NEON_REALTIME_SECRET;
  const databaseUrl = process.env.DATABASE_URL;
  if (!url || !secret || !databaseUrl) return null;

  let db: string;
  try {
    db = decodeURIComponent(new URL(databaseUrl).pathname.slice(1)) || 'neondb';
  } catch {
    return null;
  }
  const key = `${secret}\n${db}`;
  if (server?.key !== key) server = { key, realtime: createRealtime({ secret, db }) };
  return { url, realtime: server.realtime };
}

/** A fresh sealed change signal (valid about a minute), or null when Realtime is not configured. */
export async function sealChangeSignal(): Promise<ChangeSignal | null> {
  const rt = realtimeServer();
  if (!rt) return null;
  const sealed = await rt.realtime.seal({ query: rawSql<ChangeSignalRow>(CHANGE_SIGNAL_SQL) });
  return { url: rt.url, sealed };
}

export async function checkRealtimeHealth() {
  const realtimeUrl = process.env.NEON_REALTIME_URL;
  if (!realtimeUrl || !process.env.NEON_REALTIME_SECRET) {
    return {
      status: 'error' as const,
      message: 'NEON_REALTIME_URL or NEON_REALTIME_SECRET not configured.',
    };
  }

  try {
    const signal = await sealChangeSignal();
    return {
      status: signal ? ('healthy' as const) : ('error' as const),
      realtimeUrl,
      hasSecret: true,
      testTokenGenerated: Boolean(signal?.sealed.capability),
    };
  } catch (error) {
    return {
      status: 'error' as const,
      realtimeUrl,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
