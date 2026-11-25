import { neon } from '@neondatabase/serverless';

const getDatabaseUrl = () => {
  return process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED || '';
};

export const getNeonSql = () => {
  const url = getDatabaseUrl();
  if (!url) {
    throw new Error('DATABASE_URL is not defined in environment variables.');
  }
  return neon(url);
};

export async function checkPostgresHealth() {
  try {
    const sql = getNeonSql();
    const start = Date.now();
    const [result] = await sql`
      SELECT 
        NOW() as current_time, 
        version() as postgres_version,
        (SELECT count(*)::int FROM information_schema.tables WHERE table_schema = 'public') as table_count,
        (SELECT count(*)::int FROM sites) as sites_count;
    `;
    const latencyMs = Date.now() - start;

    return {
      status: 'healthy' as const,
      latencyMs,
      timestamp: result.current_time,
      version: result.postgres_version,
      tableCount: result.table_count,
      sitesCount: result.sites_count,
      connection: 'pooled',
    };
  } catch (error) {
    return {
      status: 'error' as const,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function getSitesFromNeon() {
  const sql = getNeonSql();
  return sql`SELECT * FROM sites WHERE active = true ORDER BY name ASC;`;
}

export async function getRequirementsFromNeon(siteId?: string) {
  const sql = getNeonSql();
  if (siteId && siteId !== 'all') {
    return sql`SELECT * FROM site_requirements WHERE site_id = ${siteId} ORDER BY created_at DESC;`;
  }
  return sql`SELECT * FROM site_requirements ORDER BY created_at DESC;`;
}
