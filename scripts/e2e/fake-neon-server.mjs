/**
 * A stand-in for Neon's HTTP SQL endpoint (POST /sql) for the browser test. It answers from the in-memory tables of
 * src/__tests__/helpers/fake-neon.ts, seeded with a few test accounts whose PINs are known. It never talks to a real
 * database. Needs Node 22.18 or later (loads the TypeScript helpers directly).
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { fakeNeon } = await import(path.join(ROOT, 'src/__tests__/helpers/fake-neon.ts'));
const { hashPin } = await import(path.join(ROOT, 'src/lib/server/pin.ts'));

export const PINS = { 'user-karan': '4829', 'user-engineer': '7351', 'user-yogesh': '6193', 'user-purchaser': '2048' };

const at = '2026-12-01T00:00:00.000Z';
const users = [
  { id: 'user-karan', name: 'Karan', phone: '9876543210', role: 'director', site_id: 'all', site_name: 'All Sites (HO)' },
  { id: 'user-engineer', name: 'Ramesh Mohanty', phone: '9826100099', role: 'site_engineer', site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', assigned_site_ids: ['site-odi'] },
  { id: 'user-yogesh', name: 'Yogesh Sir', phone: '9826110001', role: 'purchase_head' },
  { id: 'user-purchaser', name: 'Alok Khandelwal', phone: '9826144556', role: 'purchaser' },
];
const sites = [
  { id: 'site-odi', code: 'OD-01', name: 'OD-01 Narbhangpur Odisha', location: 'Odisha', active: true, approval_status: 'Approved', budget: 50000000, spent_amount: 0 },
  { id: 'site-cg3', code: 'CG-03 P1', name: 'CG-03 (P1) Hatma Kondagaon', location: 'Kondagaon', active: true, approval_status: 'Approved', budget: 50000000, spent_amount: 0 },
];
const requirement = (id, site, category) => ({
  id, site_id: site.id, site_name: site.name, item_category: category, categories: [category],
  items: [{ id: `${id}-1`, category, item_name: category, quantity: 10, unit: 'MT' }], input_mode: 'typed',
  priority: 'normal', required_by_date: '2026-12-20', requested_by_id: 'user-engineer', requested_by_name: 'Ramesh Mohanty',
  status: 'Submitted', created_at: at, updated_at: at,
});

const db = fakeNeon();
for (const u of users) {
  db.put('siteprocure_users', { ...u, account_status: 'Approved', updated_at: at });
  db.credentials.set(u.id, { user_id: u.id, pin_hash: await hashPin(PINS[u.id]), pin_version: 1, failed_attempts: 0, locked_until: null });
}
for (const s of sites) db.put('siteprocure_sites', { ...s, updated_at: at });
db.put('siteprocure_requirements', requirement('REQ-2026-001', sites[0], 'Steel'));
db.put('siteprocure_requirements', requirement('REQ-2026-002', sites[1], 'Cement'));
// Approved and waiting for a PO: Steel is Yogesh Sir's material, Diesel is Arvind Sir's
// A photo of a full requisition sheet, many rows long, as sites send them: read beside the PO form while it is typed
const sheetRows = Array.from({ length: 18 }, (_, i) =>
  `<text x="40" y="${150 + i * 46}" font-size="24">${i + 1}. TMT Steel ${8 + (i % 5) * 4}mm ... ${(i + 2) * 3} MT</text>`
).join('');
const requisitionSheet = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="1000"><rect width="700" height="1000" fill="#fbf8ef"/><text x="40" y="80" font-size="34" font-weight="bold">Site requisition, OD-01</text>${sheetRows}</svg>`
)}`;
db.put('siteprocure_requirements', { ...requirement('REQ-2026-003', sites[0], 'Steel'), status: 'Approved', input_mode: 'photo', media_url: requisitionSheet });
db.put('siteprocure_requirements', { ...requirement('REQ-2026-004', sites[0], 'Diesel'), status: 'Approved' });
db.put('siteprocure_vendors', { id: 'vendor-1', name: 'Test Vendor', assigned_owner: 'Yogesh Sir', account_number: '123456789012', ifsc: 'TEST0000001', updated_at: at });
// Changes.pdf 2.1, 2.3: a second party of Yogesh Sir's, another person's party, and a requirement the site sent to
// Yogesh Sir by name with no material, for a Multiple PO to two parties
db.put('siteprocure_vendors', { id: 'vendor-2', name: 'Second Steel Traders', assigned_owner: 'YOGESH SIR', updated_at: at });
db.put('siteprocure_vendors', { id: 'vendor-3', name: 'Raghav Steel Yard', assigned_owner: 'Raghav Sir', updated_at: at });
db.put('siteprocure_requirements', { ...requirement('REQ-2026-005', sites[0], ''), categories: [], items: [], status: 'Approved', input_mode: 'photo', media_url: requisitionSheet, purchase_person_id: 'user-yogesh', purchase_person_name: 'Yogesh Sir' });
db.put('siteprocure_payments', { id: 'PAY-1', po_id: 'PO-1', site_id: 'site-odi', vendor_id: 'vendor-1', amount_to_pay: 90000, status: 'Pending', updated_at: at });
// Another site's payment, numbered higher than any the engineer's phone can see: their next payment must follow it
db.put('siteprocure_payments', { id: 'PAY-2026-0150-ZZ', po_id: 'PO-2', site_id: 'site-cg3', vendor_id: 'vendor-1', amount_to_pay: 1000, status: 'Pending', updated_at: at });

const TYPES = { payload: 3802, subscription: 3802, updated_at: 1184, window_start: 1184, locked_until: 1184, pin_version: 23, failed_attempts: 23, failures: 23 };
// Array parameters arrive as Postgres array literals ({"a","b"}); JSON parameters also start with "{", so tell them apart
const isArrayLiteral = (v) => typeof v === 'string' && v.startsWith('{') && v.endsWith('}') && (v === '{}' || (() => { try { JSON.parse(v); return false; } catch { return true; } })());
const parseArrayLiteral = (v) => (v === '{}' ? [] : v.slice(1, -1).match(/"((?:[^"\\]|\\.)*)"|[^,]+/g).map((x) => (x.startsWith('"') ? x.slice(1, -1).replace(/\\(.)/g, '$1') : x)));
// Timestamps go back in Postgres's own text form, as the real database sends them
const pgTime = (v) => new Date(v).toISOString().replace('T', ' ').replace('Z', '+00');
const cell = (v, type) => (v == null ? null : type === 1184 ? pgTime(v) : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v));

async function runOne({ query, params = [] }) {
  const rows = await db.sql.query(query, params.map((v) => (isArrayLiteral(v) ? parseArrayLiteral(v) : v)));
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return {
    command: query.trim().split(/\s/)[0].toUpperCase(), rowCount: rows.length, rowAsArray: true,
    fields: names.map((name) => ({ name, dataTypeID: TYPES[name] ?? 25 })),
    rows: rows.map((r) => names.map((n) => cell(r[n], TYPES[n]))),
  };
}

export function start(port) {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    try {
      const body = JSON.parse(raw);
      const result = body.queries ? { results: await Promise.all(body.queries.map(runOne)) } : await runOne(body);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ message: err.message }));
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

export { db };
