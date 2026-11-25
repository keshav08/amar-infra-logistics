import { NextResponse } from 'next/server';
import { getNeonSql } from '@/lib/neon-postgres';
import {
  getSessionFromRequest,
  isStrictAuthEnabled,
  authorizeSyncMutation,
} from '@/lib/server-auth';

interface SyncRecord {
  id: string;
  site_id?: string;
  site_to_id?: string;
  status?: string;
  approval_status?: string;
  updated_at?: string;
  deleted_at?: string;
  [key: string]: unknown;
}

const ENTITY_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS public.siteprocure_entities (
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  site_id TEXT,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  PRIMARY KEY (collection, record_id)
);
`;

async function ensureSyncTable() {
  const sql = getNeonSql();
  await sql.query(ENTITY_TABLE_DDL);
  return sql;
}

export async function GET(request: Request) {
  try {
    const { present, session } = getSessionFromRequest(request);
    if ((present && !session) || (isStrictAuthEnabled() && !session)) {
      return NextResponse.json(
        { success: false, error: present ? 'Invalid session cookie.' : 'Authentication required.' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const collection = searchParams.get('collection');
    const since = searchParams.get('since');

    const sql = await ensureSyncTable();

    let rows;
    if (collection && since) {
      rows = await sql`
        SELECT collection, record_id, site_id, payload, updated_at
        FROM public.siteprocure_entities
        WHERE collection = ${collection} AND updated_at > ${since}::timestamptz
        ORDER BY updated_at DESC;
      `;
    } else if (collection) {
      rows = await sql`
        SELECT collection, record_id, site_id, payload, updated_at
        FROM public.siteprocure_entities
        WHERE collection = ${collection}
        ORDER BY updated_at DESC;
      `;
    } else if (since) {
      rows = await sql`
        SELECT collection, record_id, site_id, payload, updated_at
        FROM public.siteprocure_entities
        WHERE updated_at > ${since}::timestamptz
        ORDER BY updated_at DESC;
      `;
    } else {
      rows = await sql`
        SELECT collection, record_id, site_id, payload, updated_at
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

    return NextResponse.json({
      success: true,
      count: rows.length,
      collections,
      latestUpdatedAt,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const { present, session } = getSessionFromRequest(request);
    if ((present && !session) || (isStrictAuthEnabled() && !session)) {
      return NextResponse.json(
        { success: false, error: present ? 'Invalid session cookie.' : 'Authentication required.' },
        { status: 401 }
      );
    }

    const body = (await request.json()) as {
      items?: Array<{ collection?: string; record?: SyncRecord }>;
      collection?: string;
      record?: SyncRecord;
    };

    const items: Array<{ collection: string; record: SyncRecord }> = [];
    if (Array.isArray(body?.items)) {
      for (const entry of body.items) {
        if (entry?.collection && entry?.record?.id) {
          items.push({ collection: String(entry.collection), record: entry.record });
        }
      }
    } else if (body?.collection && body?.record?.id) {
      items.push({ collection: String(body.collection), record: body.record });
    }

    if (items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Missing collection or record with id.' },
        { status: 400 }
      );
    }

    const authResult = authorizeSyncMutation(session, items);
    if (!authResult.allowed) {
      return NextResponse.json(
        { success: false, error: authResult.error },
        { status: authResult.status }
      );
    }

    const sql = await ensureSyncTable();

    for (const item of items) {
      const siteId =
        item.record.site_id ||
        item.record.site_to_id ||
        (item.collection === 'siteprocure_sites' ? item.record.id : null) ||
        null;

      await sql`
        INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
        VALUES (${item.collection}, ${String(item.record.id)}, ${siteId}, ${JSON.stringify(item.record)}::jsonb, NOW())
        ON CONFLICT (collection, record_id)
        DO UPDATE SET
          site_id = EXCLUDED.site_id,
          payload = EXCLUDED.payload,
          updated_at = NOW()
        WHERE COALESCE(public.siteprocure_entities.payload->>'updated_at', '') <= COALESCE(EXCLUDED.payload->>'updated_at', '')
           OR COALESCE(EXCLUDED.payload->>'updated_at', '') = '';
      `;
    }

    return NextResponse.json({
      success: true,
      syncedCount: items.length,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
