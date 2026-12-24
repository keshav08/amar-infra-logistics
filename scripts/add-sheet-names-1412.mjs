/**
 * Adds the parties and items of the client's 14 Dec 2026 sheets that a database does not have (Sunny, 24 Dec). It
 * only adds: a party or item already there under the same name is left exactly as it is, and nothing is changed or
 * deleted. Each new record sets updated_at, so phones in use get it on their next sync.
 *
 *   DATABASE_URL='postgresql://…' node scripts/add-sheet-names-1412.mjs            # dry run: lists what would be added
 *   DATABASE_URL='postgresql://…' node scripts/add-sheet-names-1412.mjs --apply    # writes it
 *
 * It refuses to write to the live database unless --live is given as well. Take a backup first.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIVE_ENDPOINTS = ['ep-round-pond-bisb3lal', 'ep-red-math-bdtpvt1v'];

/** Owner and material as the parties already in the register have them. No material where the sheet leaves it open. */
const PARTIES = [
  { owner: 'Anay Sir', category: 'Mess Item', names: ['B K AGRIBIZZ ( AJAY KUMAR BHATTAR )'] },
  {
    owner: 'Piyush',
    category: 'Site & P&M Maintenance',
    names: ['DURWASA HP GAS AGENCY', 'DINDAYAL & COMPANY', 'B.R. INSTRUMENT & EQUIPMENT', 'MEHTA LIGHTS', 'SAGAR ENTERPRISES (ADMIXTURE)'],
  },
  {
    owner: 'Diesel And Petrol',
    category: 'Diesel & Petrol',
    names: [
      'AMAR KISHAN KSK', 'DUL SINGH FUELS', 'UNIQUE HP FUELS', 'SHUBHAM FUELS', 'RELIANCE INDUSTRIES LTD.', 'NAYARA ENERGY LIMITED',
      'J.M. FUELS', 'DSA FUELS', 'MAHAVIR FUELS',
    ],
  },
  { owner: 'Yogesh', category: 'Steel', names: ['REAL ISPAT & POWER LTD'] },
  { owner: 'Yogesh', category: 'Cement', names: ['ACC CEMENT LTD'] },
  { owner: 'Yogesh', category: 'Hume Pipe', names: ['BHILAI CEMENT PIPE MFG CO'] },
  { owner: 'Yogesh', category: undefined, names: ['JAIN TRADING COMPANY', 'MIDLAND CARRIERS'] },
];

/**
 * Items go under the material head their person orders by, so a PO offers them and no screen gets a new material.
 * `unit` is what that head has already: the sheets give none. The rate is 0: a made-up one would raise rate alerts.
 */
const ITEMS = [
  {
    category: 'Mess Item',
    unit: 'Month',
    person: 'ANAY SIR',
    head: 'Mess items',
    // The sheet has the two Hindi names swapped: "POTATO ( PYAAJ )", "ONION ( ALOO )"
    names: [
      'CHANA', 'RAHAL DAAL', 'POHA', 'MATAR', 'KABULI CHANA', 'HALDI', 'DHANIYA', 'MIRCHI', 'POTATO ( ALOO )', 'ONION ( PYAAJ )',
      'GARLIC ( LAHSUN )', 'OIL', 'SALT', 'BESAN', 'SUJI', 'AATA', 'KHANDA RICE', 'RICE', 'JEERA', 'SARSO', 'GARAM MASHALA',
      'KHADA MIRCH', 'MUNG FALI', 'SOYA BADI', 'NIRMA', 'ACHAR',
    ],
  },
  {
    category: 'Site Maintenance Items',
    unit: 'Unit',
    head: 'Capital goods',
    names: [
      'DG 10 KV', 'SUBMERSIBLE PUMP', 'WATER PUMP', 'AUTO LEVEL MACHINE', 'TREE CUTTER MACHINE', '14" ROD CUTTER MACHINE',
      '4" ROD CUTTER MACHINE', '4" GRANDER MACHINE', '4" PLY CUTTER MACHINE', '7" PLY CUTTER MACHINE', 'BREAKER MACHINE',
      '5 HP DIESEL WATER PUMP', '5 HP DIESEL VIBRATOR MACHINE', 'DRILL MACHINE', 'WELDING MACHINE', 'CORE CUTTER MACHINE',
      'ROD BENDING MACHINE', 'ROD CUTTING MACHINE', 'MIXTURE MACHINE', 'TILES CUTTER MACHINE',
    ],
  },
  {
    category: 'Site Maintenance Items',
    unit: 'Unit',
    head: 'Steel items',
    names: [
      'HUNCH PLATE', 'PROP JACK', 'CUPLOCK', 'U - JACK', 'B - JACK', 'BRACKET', 'MS ANGLE', 'MS CHANNLE', 'MS PLATE', 'TIE ROD', 'WING NUT', 'MS PIPE',
    ],
  },
  {
    category: 'Site Maintenance Items',
    unit: 'Unit',
    head: 'Safety materials',
    names: [
      'COTTON HAND GLOVES', 'LEATHER HAND GLOVES', 'SAFETY SHOES', 'WHITE HELMET', 'YELLOW HELMET', 'ORANGE JACKET', 'GREEN JACKET',
      'RED REDIUM', 'YELLOW REDIUM', 'WHITE REDIUM', 'SAFETY RIBBON', 'GUM BOOT', 'SAFETY PVC CONE', 'WATER BARRIER', 'SAFETY BELT',
      'FIRE EXTINGUISHER',
    ],
  },
];

/** The same party when the names match ignoring case and spaces, as the app compares them (src/lib/party-add.ts). */
const partyKey = (name) => name.replace(/\s+/g, '').toLowerCase();
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The records as the app itself saves a new party, with nothing known but the name, owner and material. */
export const vendorRecords = PARTIES.flatMap(({ owner, category, names }) =>
  names.map((name) => ({
    id: `vendor-1412-${slug(name)}`,
    name,
    ...(category ? { category, categories: [category] } : {}),
    assigned_owner: owner,
    gstin: '', contact_person: '', phone: '', email: '', address: '', bank_name: '', account_number: '', ifsc: '',
    last_rates: [],
  }))
);

export const itemRecords = ITEMS.flatMap(({ category, unit, person, head, names }) =>
  names.map((name) => ({
    id: `item-1412-${slug(name)}`,
    category,
    name,
    default_unit: unit,
    description: `${head}, from the client's sheet of 14 Dec 2026`,
    typical_rate: 0,
    is_active: true,
    ...(person ? { responsible_person: person } : {}),
  }))
);

async function main() {
  const { neon } = await import('@neondatabase/serverless');
  const apply = process.argv.includes('--apply');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL to the database to change.');
  const host = (url.split('@')[1] ?? '').split(/[/?]/)[0];
  const isLive = LIVE_ENDPOINTS.some((endpoint) => host.startsWith(endpoint));
  if (apply && isLive && !process.argv.includes('--live')) throw new Error('Refusing: DATABASE_URL is a live database. Add --live to write to it.');

  const sql = neon(url);
  const COLLECTIONS = ['siteprocure_vendors', 'siteprocure_items'];
  const countAll = async () =>
    Object.fromEntries((await sql`SELECT collection, count(*)::int AS n FROM public.siteprocure_entities WHERE collection = ANY(${COLLECTIONS}) GROUP BY 1`).map((r) => [r.collection, r.n]));
  const rows = await sql`SELECT collection, payload->>'id' AS id, payload->>'name' AS name, payload->>'category' AS category
    FROM public.siteprocure_entities WHERE collection = ANY(${COLLECTIONS})`;
  const parties = rows.filter((r) => r.collection === COLLECTIONS[0] && r.name);
  const items = rows.filter((r) => r.collection === COLLECTIONS[1] && r.name);
  const before = await countAll();
  console.log(`Database: ${isLive ? 'LIVE' : 'not live'}. Parties ${before.siteprocure_vendors}, items ${before.siteprocure_items}.`);

  // What the item heads on this database are: the items must sit under one their person orders by
  const people = await sql`SELECT payload->>'name' AS name, payload->'assigned_materials' AS heads FROM public.siteprocure_entities
    WHERE collection = 'siteprocure_users' AND (payload->>'deleted_at') IS NULL AND payload->>'name' ~* 'piyush|anay'`;
  for (const p of people) console.log(`Item heads of ${p.name}: ${p.heads?.length ? p.heads.join(', ') : 'the sheet’s own'}`);

  const writes = [];
  for (const record of vendorRecords) {
    const same = parties.find((p) => partyKey(p.name) === partyKey(record.name));
    console.log(`party  ${record.name} | ${record.assigned_owner} | ${record.category ?? 'no material'}: ${same ? `already there (${same.name}), left as it is` : 'to add'}`);
    if (!same) writes.push({ collection: COLLECTIONS[0], record });
  }
  for (const record of itemRecords) {
    const same = items.find((i) => slug(i.name) === slug(record.name));
    console.log(`item   ${record.name} | ${record.category}: ${same ? `already there (${same.name}), left as it is` : 'to add'}`);
    if (!same) writes.push({ collection: COLLECTIONS[1], record });
  }
  const n = (collection) => writes.filter((w) => w.collection === collection).length;
  console.log(`\nTo add: ${n(COLLECTIONS[0])} parties, ${n(COLLECTIONS[1])} items.`);
  if (!apply) return console.log('Dry run: nothing written. Add --apply to write.');
  if (writes.length === 0) return;

  const now = new Date().toISOString();
  // All or none; a record that appeared meanwhile is left alone
  const results = await sql.transaction(
    writes.map(({ collection, record }) => sql`INSERT INTO public.siteprocure_entities (collection, record_id, payload, updated_at)
      VALUES (${collection}, ${record.id}, ${JSON.stringify({ ...record, updated_at: now })}::jsonb, NOW())
      ON CONFLICT (collection, record_id) DO NOTHING RETURNING record_id`)
  );
  const after = await countAll();
  console.log(`Added ${results.flat().length} of ${writes.length}. Now: parties ${after.siteprocure_vendors}, items ${after.siteprocure_items}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
