import { headIdsOf, headNamesOf } from './purchase-team';
import type { UserProfile, UserRole, VendorMaster } from '@/types';
import { sortNamesAZ } from '@/lib/sort-az';

/**
 * Adding a party (vendor) from a dropdown's "+ Add" (Changes.pdf point 6 and 2.3).
 *
 * Who may add one. The brief's default: the Purchase Heads, their associates and the Director; site engineers add
 * nothing. Change this list to change it (the server already refuses vendor records from a site engineer).
 */
export const ROLES_THAT_ADD_PARTIES: readonly UserRole[] = ['director', 'purchase_head', 'purchaser'];

export function canAddParty(user: Pick<UserProfile, 'role'> | null | undefined): boolean {
  return !!user && ROLES_THAT_ADD_PARTIES.includes(user.role);
}

/** The value of the "+ Add" entry at the top of a dropdown. */
export const ADD_OPTION_VALUE = '__add__';

/** A party name as saved: spaces tidied. */
export function tidyPartyName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

/** Two names are the same party when they match ignoring case and spaces ("Bajaj Trading" = "BAJAJTRADING"). */
const partyKey = (name: string) => name.replace(/\s+/g, '').toLowerCase();

export function findSameParty<T extends Pick<VendorMaster, 'name'>>(vendors: readonly T[], name: string): T | undefined {
  const key = partyKey(name);
  return key ? vendors.find((v) => partyKey(v.name ?? '') === key) : undefined;
}

/** The creditor owners already on the vendor master, A to Z ("General" is no owner). */
export function creditorOwners(vendors: readonly Pick<VendorMaster, 'assigned_owner'>[]): string[] {
  const owners = new Map<string, string>();
  for (const v of vendors) {
    const owner = v.assigned_owner?.replace(/\s+/g, ' ').trim();
    if (owner && owner !== 'General' && !owners.has(owner.toLowerCase())) owners.set(owner.toLowerCase(), owner);
  }
  return sortNamesAZ([...owners.values()]);
}

const HONORIFICS = new Set(['sir', 'ji', 'sahab', 'saheb', 'shri', 'mr', 'mr.']);
const personWords = (name: string) =>
  name
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w && !HONORIFICS.has(w));

/**
 * The creditor owner a new party gets: the Purchase Head adding it, or the Purchase Head an associate reports to,
 * written the way the vendor master already writes that person ("Yogesh Sir" is the owner "Yogesh"). The Director
 * is no creditor owner, so for the Director it is blank, to pick; so it is for an associate of several heads.
 */
export function creditorOwnerFor(
  user: Pick<UserProfile, 'id' | 'name' | 'role' | 'reports_to_head_id' | 'reports_to_head_name' | 'reports_to_head_ids' | 'reports_to_head_names'>,
  users: readonly Pick<UserProfile, 'id' | 'name'>[],
  owners: readonly string[]
): string {
  if (user.role === 'director' || user.role === 'site_engineer') return '';
  if (user.role === 'purchaser' && headIdsOf(user).length > 1) return '';
  const person =
    user.role === 'purchaser'
      ? users.find((u) => u.id === headIdsOf(user)[0])?.name || headNamesOf(user)[0] || user.name
      : user.name;
  const words = personWords(person);
  if (words.length === 0) return person.trim();
  const full = words.join(' ');
  const matches = owners.filter((owner) => {
    const ownerWords = personWords(owner);
    return ownerWords.join(' ') === full || (ownerWords.length === 1 && ownerWords[0] === words[0]);
  });
  return matches.length === 1 ? matches[0] : person.replace(/\s+/g, ' ').trim();
}
