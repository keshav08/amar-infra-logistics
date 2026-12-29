import type { UserProfile } from '@/types';

/**
 * The Purchase Heads a Purchase Associate works under: one, several, or none (Sunny, 29 Dec). `reports_to_head_ids`
 * holds them all; `reports_to_head_id` is kept as the first of them, for accounts saved before and for phones still
 * on an older version of the app.
 */
type Link = Partial<Pick<UserProfile, 'reports_to_head_id' | 'reports_to_head_name' | 'reports_to_head_ids' | 'reports_to_head_names'>>;
type Head = Pick<UserProfile, 'id' | 'name' | 'assigned_materials'>;

export function headIdsOf(user: Link): string[] {
  return user.reports_to_head_ids ?? (user.reports_to_head_id ? [user.reports_to_head_id] : []);
}

export function headNamesOf(user: Link): string[] {
  return user.reports_to_head_names ?? (user.reports_to_head_name ? [user.reports_to_head_name] : []);
}

/** The accounts an associate works under, in the order they were linked; one deleted since is left out. */
export function headsOf<T extends Pick<UserProfile, 'id'>>(user: Link, users: readonly T[]): T[] {
  return headIdsOf(user)
    .map((id) => users.find((u) => u.id === id))
    .filter((u): u is T => Boolean(u));
}

/** Everything the heads buy between them, or undefined when one of them has no limit (or there is no head). */
export function materialsOfHeads(heads: readonly Pick<UserProfile, 'assigned_materials'>[]): string[] | undefined {
  if (heads.length === 0 || heads.some((h) => !h.assigned_materials?.length)) return undefined;
  return [...new Set(heads.flatMap((h) => h.assigned_materials!))];
}

/** What an associate's account holds for these heads. */
export function linkToHeads(heads: readonly Head[]): Pick<UserProfile, 'reports_to_head_id' | 'reports_to_head_name' | 'reports_to_head_ids' | 'reports_to_head_names' | 'assigned_materials'> {
  return {
    reports_to_head_id: heads[0]?.id,
    reports_to_head_name: heads[0]?.name,
    reports_to_head_ids: heads.map((h) => h.id),
    reports_to_head_names: heads.map((h) => h.name),
    assigned_materials: materialsOfHeads(heads),
  };
}
