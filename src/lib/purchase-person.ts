import type { PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { headIdsOf } from './purchase-team';
import { sortAZ } from './sort-az';
import { TD_PERSON_ID, isTransportAccount } from './transport-dept';

/**
 * The purchase person a requirement is sent to (Changes.pdf 1.1). The site picks a person, not a material: one of the
 * active Purchase Head accounts. The person then decides who sees the requirement and its POs, who is told, whose
 * badge rises and whose parties the PO offers. A requirement raised before this has no person and goes by its
 * material, as before.
 */

type Person = Pick<UserProfile, 'id' | 'name' | 'role' | 'account_status' | 'deleted_at'>;

/** The people a requirement can be sent to: the active Purchase Head accounts, A to Z. */
export function purchasePersons<T extends Person>(users: readonly T[]): T[] {
  return sortAZ(
    users.filter((u) => u.role === 'purchase_head' && (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at),
    (u) => u.name
  );
}

type Routed = Partial<Pick<SiteRequirement, 'purchase_person_id' | 'purchase_person_name'>>;

/**
 * What a requirement is for, in a line: its material; else, sent to a person, the items asked for ("Cement, Sand"
 * or "Cement and 2 more", QA 1313); else "For Yogesh Sir" when the site named only the person.
 */
export function requirementSubject(
  req: Pick<SiteRequirement, 'item_category'> & Routed & Partial<Pick<SiteRequirement, 'items' | 'item_details'>>
): string {
  const material = req.item_category?.trim();
  if (material) return material;
  const names = [...new Set([...(req.items ?? []).map((i) => i.item_name?.trim()), req.item_details?.item_name?.trim()].filter((n): n is string => Boolean(n)))];
  if (names.length > 0) return names.length <= 2 ? names.join(', ') : `${names[0]} and ${names.length - 1} more`;
  return req.purchase_person_name ? `For ${req.purchase_person_name}` : 'Material';
}

/**
 * "For Arvind Sir" beside a requirement's material, for a list where other rows are named by their person alone
 * (Karan, 22 Dec: a diesel request showed only "Diesel"). Undefined when no person was picked, or the subject already
 * is the person.
 */
export function requirementPersonNote(req: Parameters<typeof requirementSubject>[0]): string | undefined {
  if (!req.purchase_person_name) return undefined;
  const note = `For ${req.purchase_person_name}`;
  return requirementSubject(req) === note ? undefined : note;
}

type Viewer = Pick<UserProfile, 'id' | 'role' | 'reports_to_head_id' | 'reports_to_head_ids'> & Partial<Pick<UserProfile, 'transport_department'>>;

/**
 * Whether a requirement or PO sent to a person is this user's to see and act on: the person, and the associates who
 * report to them. Undefined when the record names no person, or the user is not on a purchase team that reports to
 * one: then the material decides, as before.
 */
export function isForPurchasePerson(record: Routed | Partial<Pick<PurchaseOrder, 'purchase_person_id'>>, user: Viewer): boolean | undefined {
  const personId = record.purchase_person_id;
  if (!personId) return undefined;
  // Sent to the Transport Department: every T.D account's, and no other purchase person's
  if (personId === TD_PERSON_ID) return user.role === 'purchase_head' || user.role === 'purchaser' ? isTransportAccount(user) : undefined;
  if (user.role === 'purchase_head') return user.id === personId;
  if (user.role !== 'purchaser') return undefined;
  const heads = headIdsOf(user);
  return heads.length > 0 ? heads.includes(personId) : undefined;
}
