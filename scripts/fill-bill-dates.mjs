/**
 * Gives each billed payment row the date of the invoice that billed it (QA 1112, K2). Before this, a row kept only
 * when it was logged, so a bill dated 30 Nov and entered on 11 Dec aged as "today" on Home and in Payments. Nothing
 * is lost: only rows with no bill date get one, from their own invoice (same PO and number, not deleted). Rows whose
 * invoice cannot be found are listed and left as they are.
 *
 *   DATABASE_URL='postgresql://…' node scripts/fill-bill-dates.mjs            # dry run: lists what would change
 *   DATABASE_URL='postgresql://…' node scripts/fill-bill-dates.mjs --apply    # writes it
 *
 * It refuses to write to a live database unless --live is given as well.
 */
import { neon } from '@neondatabase/serverless';

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to the database to fill.');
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
const invoices = await sql`SELECT payload FROM public.siteprocure_entities WHERE collection = 'siteprocure_invoices'`;
/** "po_id|invoice number" → the invoice's date. The same number may be used by another party, so the PO is part of it. */
const invoiceDate = new Map();
for (const { payload } of invoices) {
  if (payload.deleted_at || !payload.po_id || !payload.invoice_number || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date ?? '')) continue;
  invoiceDate.set(`${payload.po_id}|${String(payload.invoice_number).trim().toLowerCase()}`, payload.date);
}

const rows = await sql`SELECT record_id, payload FROM public.siteprocure_entities WHERE collection = 'siteprocure_payments'`;
const changes = [];
const unmatched = [];
for (const { record_id, payload } of rows) {
  const billed = Number(payload.bill_amount) > 0 && payload.bill_number;
  if (!billed || payload.bill_date || payload.deleted_at) continue;
  const date = invoiceDate.get(`${payload.po_id}|${String(payload.bill_number).trim().toLowerCase()}`);
  if (!date) {
    unmatched.push(`${payload.id ?? record_id}  ${payload.po_number ?? payload.po_id}  invoice ${payload.bill_number}`);
    continue;
  }
  const logged = String(payload.created_at ?? '').slice(0, 10);
  console.log(`${payload.id ?? record_id}  ${payload.po_number ?? payload.po_id}  invoice ${payload.bill_number}  dated ${date}  (row logged ${logged})`);
  changes.push({ record_id, payload: { ...payload, bill_date: date, updated_at: new Date().toISOString() } });
}
if (unmatched.length) {
  console.log(`\nNo invoice found, left as they are:`);
  for (const line of unmatched) console.log(`  ${line}`);
}
console.log(`\n${changes.length} billed row(s) to date from their invoice${isLive ? ' (live database)' : ''}; ${unmatched.length} without a matching invoice.`);

if (!apply) {
  console.log('Dry run: nothing written. Add --apply to write.');
  process.exit(0);
}
/**
 * Only the bill date (and the time it changed) is added, and only to a row that still has none: anything else written
 * to the row since it was read above stays as it is.
 */
let dated = 0;
for (const { record_id, payload } of changes) {
  const written = await sql`UPDATE public.siteprocure_entities
    SET payload = payload || jsonb_build_object('bill_date', ${payload.bill_date}::text, 'updated_at', ${payload.updated_at}::text),
        updated_at = NOW()
    WHERE collection = 'siteprocure_payments' AND record_id = ${record_id} AND COALESCE(payload->>'bill_date', '') = ''
    RETURNING record_id`;
  dated += written.length;
}
console.log(`Dated ${dated} row(s)${dated < changes.length ? `; ${changes.length - dated} had been dated meanwhile and were left as they are` : ''}.`);
