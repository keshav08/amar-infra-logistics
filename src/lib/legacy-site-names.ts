/**
 * Demo site names that older versions of the seed data stored on records. They never matched the site
 * list, so the same site showed under two names. Browsers that saved that data are renamed on load.
 */
const LEGACY_SITE_NAMES: Record<string, string> = {
  'Odisha Mega Highway (Package 4)': 'OD-01 Narbhangpur Odisha',
  'Rajnandgaon Bypass & ROB': 'RAJNANDGAON SITE (NHAI)',
  'Chhattisgarh Phase 3 Bridge & Flyover': 'CG-03 (P1) Hatma Kondagaon',
  'Kodwa Solar Infrastructure Corridor': 'KUMHI BELODI ROAD (Bemetara)',
  'Narayanpur Hill Road Project': 'NARAYANPUR SITE',
};

const SITE_NAME_FIELDS = ['site_name', 'site_to_name', 'site_from_name'] as const;

/**
 * Returns the records with any legacy site name replaced (exact matches only) and whether anything
 * changed. The input is never modified; when nothing changes the same array is returned.
 */
export function renameLegacySiteNames<T extends object>(records: T[]): { records: T[]; changed: boolean } {
  let changed = false;
  const renamed = records.map((record) => {
    let updated: Record<string, unknown> | null = null;
    SITE_NAME_FIELDS.forEach((field) => {
      const current = (record as Record<string, unknown>)[field];
      if (typeof current === 'string' && current in LEGACY_SITE_NAMES) {
        updated = { ...(updated ?? record), [field]: LEGACY_SITE_NAMES[current] };
      }
    });
    if (!updated) return record;
    changed = true;
    return updated as T;
  });
  return { records: changed ? renamed : records, changed };
}
