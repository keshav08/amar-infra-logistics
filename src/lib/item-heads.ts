import type { UserProfile, VendorMaster } from '@/types';
import { MATERIAL_TYPES, isCategoryInMaterials, materialTypeFor, materialTypeLabel, materialTypesHeadedBy } from './material-types';
import { sortAZ } from './sort-az';

/**
 * Each purchase person's item heads (Changes.pdf point 7) and parties (2.3).
 *
 * A person's heads are data the Director edits (Users, "Item heads"), kept on their account as assigned_materials.
 * Until the Director sets them, a person has the materials the client's sheet gives them (Yogesh: cement, steel,
 * sand, gitti, concrete, hume pipe, murum, rental vehicle). Everyone also has their own Miscellaneous.
 */

type Person = Pick<UserProfile, 'name' | 'assigned_materials'>;

/** "Miscellaneous (Yogesh Sir)": the person's own catch-all head. */
export function miscellaneousOf(personName: string): string {
  return `Miscellaneous (${personName.trim()})`;
}

export function isMiscellaneousHead(material: string | undefined): boolean {
  return Boolean(material && /^miscellaneous\b/i.test(material.trim()));
}

/** A person's item heads, A to Z by the name shown: the Director's list, else the client's sheet. */
export function itemHeadsOf(person: Person): string[] {
  const set = person.assigned_materials?.filter((m) => m.trim()) ?? [];
  const heads = set.length > 0 ? set : materialTypesHeadedBy(person.name).map((t) => t.category);
  return sortAZ([...new Set(heads.filter((h) => !isMiscellaneousHead(h)))], materialTypeLabel);
}

/** What the PO's material box offers for a person: their heads, then their Miscellaneous. */
export function materialChoicesFor(person: Person): { value: string; label: string }[] {
  return [
    ...itemHeadsOf(person).map((h) => ({ value: h, label: materialTypeLabel(h) })),
    { value: miscellaneousOf(person.name), label: miscellaneousOf(person.name) },
  ];
}

/** The heads the Director can tick for a person: the client's 16 material types, A to Z. */
export const SHEET_HEADS = sortAZ(
  MATERIAL_TYPES.map((t) => ({ value: t.category, label: t.label })),
  (h) => h.label
);

/** The heads as saved from the Director's list: trimmed, without repeats (by material), Miscellaneous left out. */
export function headsToSave(heads: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of heads) {
    const head = raw.replace(/\s+/g, ' ').trim();
    if (!head || isMiscellaneousHead(head)) continue;
    const key = (materialTypeFor(head)?.category ?? head).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(materialTypeFor(head)?.category ?? head);
  }
  return out;
}

const HONORIFICS = new Set(['sir', 'ji', 'sahab', 'saheb', 'shri', 'mr']);
const personWords = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !HONORIFICS.has(w));

/**
 * The person shown for a department the vendor register files parties under. The diesel pumps are under "Diesel And
 * Petrol", so lists and PDFs named the department where every other party names its person (Karan, 24 Dec).
 */
const DEPARTMENT_OWNERS = new Map([['diesel and petrol', 'Arvind Sir']]);
const DEPARTMENT_PERSON = new Set(DEPARTMENT_OWNERS.values());

/** The parties with each creditor owner named as its person; the saved record keeps the register's wording. */
export function withOwnerPersons<T extends Pick<VendorMaster, 'assigned_owner'>>(vendors: T[]): T[] {
  return vendors.map((v) => {
    const person = DEPARTMENT_OWNERS.get((v.assigned_owner ?? '').replace(/&/g, ' and ').replace(/\s+/g, ' ').trim().toLowerCase());
    return person ? { ...v, assigned_owner: person } : v;
  });
}

/**
 * Whether a party is the person's: its creditor owner is that person, written the way the vendor register writes
 * them ("YOGESH SIR", "Yogesh", "Yogesh Sir" are all Yogesh Sir).
 *
 * The register also files some parties under a department, not a person: the diesel pumps are under "Diesel And
 * Petrol", which named nobody, so Arvind Sir's list was empty (Karan, 21 Dec). With `heads` (the person's item heads)
 * and `people` (every account's name), a party whose owner names none of the people is the person's when its
 * material is one of their heads.
 */
export function isPartyOf(
  vendor: Pick<VendorMaster, 'assigned_owner' | 'category' | 'categories'>,
  personName: string,
  byMaterial?: { heads: readonly string[]; people: readonly string[] }
): boolean {
  if (ownerNames(vendor.assigned_owner ?? '', personName)) return true;
  if (!byMaterial || byMaterial.heads.length === 0) return false;
  const owner = vendor.assigned_owner ?? '';
  if (!DEPARTMENT_PERSON.has(owner) && byMaterial.people.some((p) => ownerNames(owner, p))) return false;
  const materials = [...(vendor.categories ?? []), ...(vendor.category ? [vendor.category] : [])];
  return materials.some((m) => isCategoryInMaterials(m, byMaterial.heads));
}

function ownerNames(ownerText: string, personName: string): boolean {
  const owner = personWords(ownerText);
  const person = personWords(personName);
  if (owner.length === 0 || person.length === 0) return false;
  if (owner.join(' ') === person.join(' ')) return true;
  // A one-word owner names the person by their first name
  return owner.length === 1 && owner[0] === person[0];
}

/** The person's parties, A to Z: see isPartyOf. */
export function partiesOf<T extends Pick<VendorMaster, 'assigned_owner' | 'name' | 'category' | 'categories'>>(
  vendors: readonly T[],
  personName: string,
  byMaterial?: { heads: readonly string[]; people: readonly string[] }
): T[] {
  return sortAZ(
    vendors.filter((v) => isPartyOf(v, personName, byMaterial)),
    (v) => v.name
  );
}
