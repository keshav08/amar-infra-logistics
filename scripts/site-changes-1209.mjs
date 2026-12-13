/**
 * Writes the site changes of 9 Dec 2026 (Changes.pdf 1.4 and point 5) to a database: adds Transport Dept and
 * CG-03 Hatma Kondagaon if they are not there, and switches the Home Requirement site off. Each write sets
 * updated_at, so phones in use get it on their next sync. Nothing is deleted; a site already there is not
 * overwritten (only switched off where asked).
 *
 *   DATABASE_URL='postgresql://…' node scripts/site-changes-1209.mjs            # dry run: lists what would change
 *   DATABASE_URL='postgresql://…' node scripts/site-changes-1209.mjs --apply    # writes it
 *
 * It refuses to write to a live database unless --live is given as well.
 * Needs Node 22.18 or later (loads the TypeScript site list directly).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { TRANSPORT_DEPT_SITE, CG03_SITE, SITES_SWITCHED_OFF } = await import(path.join(ROOT, 'src/lib/site-changes.ts'));

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the database to change.');
  process.exit(1);
}
/** Live databases: the Singapore project's production branch, and the old US one kept as a backup. */
const LIVE_ENDPOINTS = ['ep-round-pond-bisb3lal', 'ep-red-math-bdtpvt1v'];
const host = (url.split('@')[1] ?? '').split(/[/?]/)[0];
const isLive = LIVE_ENDPOINTS.some((endpoint) => host.startsWith(endpoint));
if (apply && isLive && !process.argv.includes('--live')) {
  console.error('Refusing: DATABASE_URL is a live database. Add --live to write to it.');
  process.exit(1);
}

const sql = neon(url);
const rows = await sql`SELECT record_id, payload FROM public.siteprocure_entities WHERE collection = 'siteprocure_sites'`;
const byId = new Map(rows.map((r) => [r.record_id, r.payload]));
const now = new Date().toISOString();
const writes = [];

for (const site of [TRANSPORT_DEPT_SITE, CG03_SITE]) {
  const sameCode = rows.find((r) => r.record_id !== site.id && (r.payload.code ?? '').trim().toLowerCase() === site.code.toLowerCase());
  if (byId.has(site.id)) console.log(`${site.name} (${site.id}): already there, left as it is`);
  else if (sameCode) console.log(`${site.name}: STOP, code ${site.code} is already used by ${sameCode.record_id}; not added`);
  else {
    console.log(`${site.name} (${site.id}, code ${site.code}): to add`);
    writes.push({ record_id: site.id, payload: { ...site, updated_at: now }, insert: true });
  }
}
for (const { id, remarks } of SITES_SWITCHED_OFF) {
  const site = byId.get(id);
  if (!site) console.log(`${id}: not in this database, nothing to switch off`);
  else if (site.active === false) console.log(`${site.name} (${id}): already off`);
  else {
    console.log(`${site.name} (${id}): to switch off`);
    writes.push({ record_id: id, payload: { ...site, active: false, remarks, updated_at: now }, insert: false });
  }
}
const uses = await sql`SELECT collection, count(*)::int AS n FROM public.siteprocure_entities
  WHERE collection <> 'siteprocure_sites' AND site_id = ANY(${SITES_SWITCHED_OFF.map((s) => s.id)}) GROUP BY 1`;
console.log(`Records on the sites switched off (kept, readable): ${uses.length ? uses.map((u) => `${u.collection} ${u.n}`).join(', ') : 'none'}`);
console.log(`\n${writes.length} change(s)${isLive ? ' (live database)' : ''}.`);

if (!apply) {
  console.log('Dry run: nothing written. Add --apply to write.');
  process.exit(0);
}
for (const { record_id, payload, insert } of writes) {
  if (insert) {
    await sql`INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
      VALUES ('siteprocure_sites', ${record_id}, ${record_id}, ${JSON.stringify(payload)}::jsonb, NOW())
      ON CONFLICT (collection, record_id) DO NOTHING`;
  } else {
    await sql`UPDATE public.siteprocure_entities SET payload = ${JSON.stringify(payload)}::jsonb, updated_at = NOW()
      WHERE collection = 'siteprocure_sites' AND record_id = ${record_id}`;
  }
}
console.log(`Wrote ${writes.length} change(s).`);
