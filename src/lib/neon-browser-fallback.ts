import { neon } from '@neondatabase/serverless';

const PUBLIC_NEON_URL = process.env.NEXT_PUBLIC_NEON_DATABASE_URL || '';

export function isDirectNeonConfigured(): boolean {
  return Boolean(PUBLIC_NEON_URL && PUBLIC_NEON_URL.startsWith('postgres'));
}

function getDirectSql() {
  if (!isDirectNeonConfigured()) {
    throw new Error('NEXT_PUBLIC_NEON_DATABASE_URL is not configured.');
  }
  return neon(PUBLIC_NEON_URL);
}

export async function fetchEntitiesDirectFromNeon(
  collection?: string,
  since?: string
): Promise<{
  collections: Record<string, unknown[]>;
  latestUpdatedAt: string;
} | null> {
  if (!isDirectNeonConfigured()) return null;
  const sql = getDirectSql();

  let rows;
  if (collection && since) {
    rows = await sql`
      SELECT collection, payload, updated_at
      FROM public.siteprocure_entities
      WHERE collection = ${collection} AND updated_at > ${since}::timestamptz
      ORDER BY updated_at DESC;
    `;
  } else if (collection) {
    rows = await sql`
      SELECT collection, payload, updated_at
      FROM public.siteprocure_entities
      WHERE collection = ${collection}
      ORDER BY updated_at DESC;
    `;
  } else if (since) {
    rows = await sql`
      SELECT collection, payload, updated_at
      FROM public.siteprocure_entities
      WHERE updated_at > ${since}::timestamptz
      ORDER BY updated_at DESC;
    `;
  } else {
    rows = await sql`
      SELECT collection, payload, updated_at
      FROM public.siteprocure_entities
      ORDER BY updated_at DESC;
    `;
  }

  const collections: Record<string, unknown[]> = {};
  let latestUpdatedAt = new Date(0).toISOString();

  for (const r of rows as Array<{
    collection: string;
    payload: unknown;
    updated_at: string | Date;
  }>) {
    if (!collections[r.collection]) {
      collections[r.collection] = [];
    }
    collections[r.collection].push(r.payload);
    const iso = new Date(r.updated_at).toISOString();
    if (iso > latestUpdatedAt) {
      latestUpdatedAt = iso;
    }
  }

  return { collections, latestUpdatedAt };
}

/**
 * Writes records straight to Neon (used by the static site, which has no API server), in one statement per
 * batch. Like the API route, a record never replaces a copy the database holds with a later `updated_at`,
 * so a device holding an older copy cannot undo a change made on another device.
 */
export async function upsertEntitiesDirectToNeon(
  collection: string,
  records: Array<{ id?: string; site_id?: string; site_to_id?: string; [key: string]: unknown }>
): Promise<boolean> {
  if (!isDirectNeonConfigured()) return false;
  // One row per id; a statement may not touch the same row twice
  const byId = new Map<string, (typeof records)[number]>();
  for (const record of records) {
    if (record?.id) byId.set(String(record.id), record);
  }
  if (byId.size === 0) return false;
  const sql = getDirectSql();

  const rows = Array.from(byId.entries()).map(([id, record]) => ({
    id,
    site_id:
      (typeof record.site_id === 'string' && record.site_id) ||
      (typeof record.site_to_id === 'string' && record.site_to_id) ||
      (collection === 'siteprocure_sites' ? id : null),
    payload: record,
  }));
  const batchSize = 200;
  for (let i = 0; i < rows.length; i += batchSize) {
    await sql.query(
      `INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
       SELECT $1, e->>'id', e->>'site_id', e->'payload', timezone('utc'::text, now())
       FROM jsonb_array_elements($2::jsonb) AS e
       ON CONFLICT (collection, record_id)
       DO UPDATE SET
         site_id = EXCLUDED.site_id,
         payload = EXCLUDED.payload,
         updated_at = EXCLUDED.updated_at
       WHERE COALESCE(public.siteprocure_entities.payload->>'updated_at', '') <= COALESCE(EXCLUDED.payload->>'updated_at', '')
          OR COALESCE(EXCLUDED.payload->>'updated_at', '') = ''`,
      [collection, JSON.stringify(rows.slice(i, i + batchSize))]
    );
  }
  return true;
}
