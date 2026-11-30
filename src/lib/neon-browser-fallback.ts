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

export async function upsertEntitiesDirectToNeon(
  collection: string,
  records: Array<{ id?: string; site_id?: string; [key: string]: unknown }>
): Promise<boolean> {
  if (!isDirectNeonConfigured() || records.length === 0) return false;
  const sql = getDirectSql();

  for (const record of records) {
    if (!record?.id) continue;
    const siteId = typeof record.site_id === 'string' ? record.site_id : null;
    await sql`
      INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
      VALUES (${collection}, ${record.id}, ${siteId}, ${JSON.stringify(record)}::jsonb, timezone('utc'::text, now()))
      ON CONFLICT (collection, record_id)
      DO UPDATE SET
        site_id = EXCLUDED.site_id,
        payload = EXCLUDED.payload,
        updated_at = timezone('utc'::text, now());
    `;
  }
  return true;
}
