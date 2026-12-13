/**
 * Clears the specification text the old PO form wrote beside a line by itself ("Cement Standard Spec", "Machine
 * Crushed Basalt", "Spare Parts (In-House Store Stock)"), which nobody typed (client item 56, Changes.pdf 3.3).
 * Nothing is lost: each cleared text is kept on its line as specifications_auto. Deleted POs are left alone.
 *
 *   DATABASE_URL='postgresql://…' node scripts/clear-made-up-specs.mjs            # dry run: lists what would change
 *   DATABASE_URL='postgresql://…' node scripts/clear-made-up-specs.mjs --apply    # writes it
 *
 * It refuses to write to a live database unless --live is given as well.
 * Needs Node 22.18 or later (loads the TypeScript pattern list directly).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { isMadeUpSpecification } = await import(path.join(ROOT, 'src/lib/made-up-specs.ts'));

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the database to clean.');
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
const rows = await sql`SELECT record_id, payload FROM public.siteprocure_entities WHERE collection = 'siteprocure_pos'`;
let lines = 0;
let skippedDeleted = 0;
const changes = [];
for (const { record_id, payload } of rows) {
  const made = (payload.items ?? []).filter((item) => isMadeUpSpecification(item.specifications));
  if (made.length === 0) continue;
  if (payload.deleted_at) {
    skippedDeleted += made.length;
    continue;
  }
  lines += made.length;
  for (const item of made) console.log(`${payload.po_number ?? record_id}  ${item.item_name}  "${item.specifications}"`);
  const items = payload.items.map((item) =>
    isMadeUpSpecification(item.specifications) ? { ...item, specifications: '', specifications_auto: item.specifications } : item
  );
  changes.push({ record_id, payload: { ...payload, items, updated_at: new Date().toISOString() } });
}
console.log(`\n${lines} line(s) on ${changes.length} PO(s) to clear${isLive ? ' (live database)' : ''}; ${skippedDeleted} on deleted POs left as they are.`);

if (!apply) {
  console.log('Dry run: nothing written. Add --apply to write.');
  process.exit(0);
}
for (const { record_id, payload } of changes) {
  await sql`UPDATE public.siteprocure_entities SET payload = ${JSON.stringify(payload)}::jsonb, updated_at = NOW()
    WHERE collection = 'siteprocure_pos' AND record_id = ${record_id}`;
}
console.log(`Cleared ${lines} line(s) on ${changes.length} PO(s).`);
