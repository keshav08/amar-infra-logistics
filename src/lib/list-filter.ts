import { NO_OWNER, NO_OWNER_LABEL } from './invoice-queue-export';
import { sortNamesAZ } from './sort-az';

/** The filters every list shares (Karan's PDF of 24 Dec, point 12): creditor owner, party, site, material, status. */
export const FILTER_KEYS = ['owner', 'party', 'site', 'material', 'status'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export const FILTER_ALL = 'all';

/** What a list row says for each filter; `text` is what the search looks in. */
export interface FilterFacts {
  owner?: string;
  party?: string;
  site?: string;
  materials?: readonly string[];
  status?: string;
  text?: readonly (string | undefined)[];
}

export type FilterState = Record<FilterKey, string> & { search: string };
export const NO_FILTERS: FilterState = { owner: FILTER_ALL, party: FILTER_ALL, site: FILTER_ALL, material: FILTER_ALL, status: FILTER_ALL, search: '' };

const valuesOf = (facts: FilterFacts, key: FilterKey): readonly string[] => {
  if (key === 'owner') return [facts.owner || NO_OWNER];
  if (key === 'material') return facts.materials ?? [];
  const value = facts[key];
  return value ? [value] : [];
};

export function matchesFilters(facts: FilterFacts, state: FilterState): boolean {
  if (FILTER_KEYS.some((key) => state[key] !== FILTER_ALL && !valuesOf(facts, key).includes(state[key]))) return false;
  const q = state.search.trim().toLowerCase();
  return !q || (facts.text ?? []).some((v) => (v ?? '').toLowerCase().includes(q));
}

/** The choices of each filter, A to Z, from the rows of the list. The value picked stays a choice when its rows go. */
export function filterChoices(facts: readonly FilterFacts[], state: FilterState): Record<FilterKey, string[]> {
  const choices = {} as Record<FilterKey, string[]>;
  for (const key of FILTER_KEYS) {
    const values = new Set(facts.flatMap((f) => valuesOf(f, key)));
    if (state[key] !== FILTER_ALL) values.add(state[key]);
    const withoutOwner = values.delete(NO_OWNER);
    choices[key] = sortNamesAZ([...values]);
    // "No creditor owner" goes last, and is no choice at all when no row has an owner
    if (withoutOwner && choices[key].length > 0) choices[key].push(NO_OWNER);
  }
  return choices;
}

export const filterChoiceLabel = (value: string): string => (value === NO_OWNER ? NO_OWNER_LABEL : value);

/** How many filters are on, the search aside: the number on the phone's "Filters" button. */
export const filtersOn = (state: FilterState): number => FILTER_KEYS.filter((key) => state[key] !== FILTER_ALL).length;
