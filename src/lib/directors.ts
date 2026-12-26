import type { AppSettings, UserProfile } from '@/types';

/**
 * Who can be named as the Director who approved a requirement (Changes.pdf 2.0): every Director with an approved
 * account, and the names on the Director's own "Directors" list in Settings, for Directors without a login.
 */
export interface DirectorChoice {
  /** The account's user id, or "name:" and the name for a Director on the Settings list. */
  key: string;
  name: string;
  userId?: string;
}

/**
 * The Directors without a login that Karan listed (24 Dec; Aditya Sir and Yash Sir 26 Dec). They stand until a Director changes the list in Settings,
 * which then holds the whole list, so a name taken off there stays off.
 */
export const DEFAULT_DIRECTOR_NAMES: readonly string[] = ['C.B Sir', 'Narendra Sir', 'Surendra Sir', 'Sushil Sir', 'Raghav Sir', 'Aditya Sir', 'Yash Sir', 'Mondal Sir', 'Deven Sir'];

/** The names on the Settings list: the Director's own once saved, else Karan's. */
export function listedDirectorNames(settings: Pick<AppSettings, 'director_names'>): readonly string[] {
  return settings.director_names ?? DEFAULT_DIRECTOR_NAMES;
}

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/** The Directors to pick from, A to Z. A name on the list that is also an account's name shows once, as the account. */
export function directorChoices(
  users: Pick<UserProfile, 'id' | 'name' | 'role' | 'account_status'>[],
  settings: Pick<AppSettings, 'director_names'>
): DirectorChoice[] {
  const accounts = users
    .filter((u) => u.role === 'director' && (u.account_status || 'Approved') === 'Approved' && !(u as { deleted_at?: string }).deleted_at)
    .map((u): DirectorChoice => ({ key: u.id, name: u.name, userId: u.id }));
  const taken = new Set(accounts.map((d) => nameKey(d.name)));
  const listed = listedDirectorNames(settings)
    .map((name) => name.replace(/\s+/g, ' ').trim())
    .filter((name) => name && !taken.has(nameKey(name)) && (taken.add(nameKey(name)), true))
    .map((name): DirectorChoice => ({ key: `name:${name}`, name }));
  return [...accounts, ...listed].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * The choice a picker opens on: the Director signed in. Anyone else picks, so no approval is put down to whoever
 * happens to be first on the list.
 */
export function defaultDirectorKey(choices: DirectorChoice[], user: Pick<UserProfile, 'id' | 'role'>): string {
  return (user.role === 'director' && choices.find((d) => d.userId === user.id)?.key) || '';
}

/** A Directors list as saved: names tidied, blanks and repeats (ignoring case) left out. */
export function cleanDirectorNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names
    .map((name) => name.replace(/\s+/g, ' ').trim())
    .filter((name) => name && !seen.has(nameKey(name)) && (seen.add(nameKey(name)), true));
}
