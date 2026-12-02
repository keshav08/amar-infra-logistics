import { describe, it, expect } from 'vitest';
import * as seed from '@/lib/seed-data';

type Named = { id?: string } & Record<string, unknown>;

const SITE_NAME_BY_ID = new Map(seed.INITIAL_SITES.map((site) => [site.id, site.name]));

/** [collection name, records, id field, name field] for every seeded collection that stores a site name. */
const COLLECTIONS: [string, Named[], string, string][] = [
  ['requirements', seed.INITIAL_REQUIREMENTS as unknown as Named[], 'site_id', 'site_name'],
  ['purchase orders', seed.INITIAL_POS as unknown as Named[], 'site_id', 'site_name'],
  ['advance payments', seed.INITIAL_ADVANCE_PAYMENTS as unknown as Named[], 'site_id', 'site_name'],
  ['GRNs', seed.INITIAL_GRNS as unknown as Named[], 'site_id', 'site_name'],
  ['payments', seed.INITIAL_PAYMENTS as unknown as Named[], 'site_id', 'site_name'],
  ['stock ledger', seed.INITIAL_STOCK_LEDGER as unknown as Named[], 'site_id', 'site_name'],
  ['diesel logs', seed.INITIAL_DIESEL_LOGS as unknown as Named[], 'site_id', 'site_name'],
  ['challans', seed.INITIAL_CHALLANS as unknown as Named[], 'site_to_id', 'site_to_name'],
  ['invoices', seed.INITIAL_INVOICES as unknown as Named[], 'site_id', 'site_name'],
];

describe('seed data', () => {
  it.each(COLLECTIONS)('%s use the same site name as the site list', (_label, records, idField, nameField) => {
    const mismatches = records
      .filter((record) => SITE_NAME_BY_ID.has(String(record[idField])))
      .filter((record) => record[nameField] !== SITE_NAME_BY_ID.get(String(record[idField])))
      .map((record) => `${record.id}: "${record[nameField]}" should be "${SITE_NAME_BY_ID.get(String(record[idField]))}"`);
    expect(mismatches).toEqual([]);
  });
});
