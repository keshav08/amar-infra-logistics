import { NextResponse } from 'next/server';
import { getNeonSql, getSitesFromNeon, getRequirementsFromNeon } from '@/lib/neon-postgres';
import { getSessionFromRequest, isStrictAuthEnabled } from '@/lib/server-auth';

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
    const siteId = searchParams.get('siteId') || undefined;
    const collection = searchParams.get('collection');
    const q = searchParams.get('q')?.trim() || '';
    const limit = Math.min(200, Math.max(1, Number(searchParams.get('limit') || '50')));
    const offset = Math.max(0, Number(searchParams.get('offset') || '0'));

    const sql = getNeonSql();

    // Server-side paginated JSONB search mode for v2 collections
    if (collection) {
      const searchLike = q ? `%${q}%` : null;
      const [rows, countRows] = await Promise.all([
        searchLike
          ? sql`
              SELECT record_id, site_id, payload, updated_at
              FROM public.siteprocure_entities
              WHERE collection = ${collection}
                AND (${siteId ?? null}::text IS NULL OR site_id = ${siteId ?? null})
                AND payload::text ILIKE ${searchLike}
              ORDER BY updated_at DESC
              LIMIT ${limit} OFFSET ${offset};
            `
          : sql`
              SELECT record_id, site_id, payload, updated_at
              FROM public.siteprocure_entities
              WHERE collection = ${collection}
                AND (${siteId ?? null}::text IS NULL OR site_id = ${siteId ?? null})
              ORDER BY updated_at DESC
              LIMIT ${limit} OFFSET ${offset};
            `,
        searchLike
          ? sql`
              SELECT count(*)::int AS total
              FROM public.siteprocure_entities
              WHERE collection = ${collection}
                AND (${siteId ?? null}::text IS NULL OR site_id = ${siteId ?? null})
                AND payload::text ILIKE ${searchLike};
            `
          : sql`
              SELECT count(*)::int AS total
              FROM public.siteprocure_entities
              WHERE collection = ${collection}
                AND (${siteId ?? null}::text IS NULL OR site_id = ${siteId ?? null});
            `,
      ]);

      return NextResponse.json({
        success: true,
        collection,
        items: rows.map((r) => (r as { payload: unknown }).payload),
        totalCount: Number((countRows[0] as { total?: number })?.total || 0),
        limit,
        offset,
        source: 'Neon Lakebase Postgres (paginated)',
      });
    }

    const [sites, requirements, stats] = await Promise.all([
      getSitesFromNeon(),
      getRequirementsFromNeon(siteId),
      sql`
        SELECT 
          (SELECT count(*)::int FROM sites) as total_sites,
          (SELECT count(*)::int FROM items_master) as total_items,
          (SELECT count(*)::int FROM vendors_master) as total_vendors,
          (SELECT count(*)::int FROM site_requirements) as total_requirements;
      `,
    ]);

    return NextResponse.json({
      success: true,
      stats: stats[0],
      sites,
      requirements,
      source: 'Neon Lakebase Postgres (ep-red-math-bdtpvt1v-pooler)',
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
