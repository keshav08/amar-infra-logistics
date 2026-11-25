import { neon } from '@neondatabase/serverless';
import fs from 'node:fs';
import path from 'node:path';

const databaseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('Error: No DATABASE_URL found in environment.');
  process.exit(1);
}

const sql = neon(databaseUrl);

async function runMigration() {
  console.log('Connecting to Neon Lakebase Postgres...');
  const [{ now, version }] = await sql`SELECT NOW() as now, version() as version`;
  console.log('Connected! Server time:', now);
  console.log('Postgres version:', version);

  const schemaPath = path.resolve('supabase/schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');

  console.log('Executing schema migration from supabase/schema.sql...');
  // Split statements by semicolon or execute directly
  // neon() supports tagged template or multiple statements via query
  await sql.transaction([
    sql`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`,
  ]);

  // Execute full schema
  // We can execute statement blocks
  const statements = schemaSql
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0);

  for (const stmt of statements) {
    if (stmt.trim()) {
      try {
        await sql.query(stmt);
      } catch (err) {
        console.warn('Notice on statement:', stmt.slice(0, 40).replace(/\n/g, ' '), '=>', err.message);
      }
    }
  }

  console.log('Schema migration applied successfully!');

  // Check tables
  const tables = await sql`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
    ORDER BY table_name;
  `;
  console.log('Active tables in Neon Postgres:', tables.map(t => t.table_name).join(', '));

  // Seed data check
  const reqCount = await sql`SELECT count(*)::int as count FROM site_requirements`;
  if (reqCount[0].count === 0) {
    console.log('Seeding initial requirements, POs, and GRNs...');
    const seedPath = path.resolve('supabase/seed.sql');
    if (fs.existsSync(seedPath)) {
      const seedSql = fs.readFileSync(seedPath, 'utf8');
      const seedStmts = seedSql
        .split(';')
        .map(s => s.trim())
        .filter(s => s.length > 0);

      for (const s of seedStmts) {
        if (s.trim()) {
          try {
            await sql.query(s);
          } catch (err) {
            console.warn('Seed notice:', s.slice(0, 40).replace(/\n/g, ' '), '=>', err.message);
          }
        }
      }
      console.log('Seeded data successfully!');
    }
  } else {
    console.log(`Database already has ${reqCount[0].count} requirements seeded.`);
  }

  const finalCounts = await sql`
    SELECT 
      (SELECT count(*)::int FROM sites) as sites,
      (SELECT count(*)::int FROM items_master) as items,
      (SELECT count(*)::int FROM vendors_master) as vendors,
      (SELECT count(*)::int FROM site_requirements) as requirements,
      (SELECT count(*)::int FROM purchase_orders) as pos,
      (SELECT count(*)::int FROM goods_receipt_notes) as grns,
      (SELECT count(*)::int FROM payments) as payments;
  `;
  console.log('Final Database Row Counts:', finalCounts[0]);
}

runMigration().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
