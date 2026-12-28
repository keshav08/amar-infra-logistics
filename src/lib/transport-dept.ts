import { isViewOnly } from './view-only';
import type { SiteMaster, SiteRequirement, UserProfile } from '@/types';
import { TRANSPORT_DEPT_SITE } from './site-changes';

/**
 * The Transport Department (T.D), from the client's note "Transport department.pdf" (10 Dec 2026).
 *
 * Decision B: nothing here names a person. The Director marks, on the Users screen, which accounts belong to T.D,
 * which of them may issue from Head Office stock, who approves T.D's own requirements and who may enter opening
 * stock. With nobody marked, the Director does every step. The server checks the same rules (access-policy.ts).
 */

/** A requirement sent to the department, not to one person: every T.D account sees it (with the Director). */
export const TD_PERSON_ID = 'transport-department';
export const TD_PERSON_NAME = 'Transport Department';
/** The Transport Dept site, where T.D's own requirements are raised and its purchases received (case 4). */
export const TRANSPORT_SITE_ID = TRANSPORT_DEPT_SITE.id;

export type TDFlags = Pick<UserProfile, 'transport_department' | 'may_issue_from_stock' | 'approves_td_requirements' | 'may_enter_opening_stock' | 'full_rights' | 'mess_store'>;
type Account = Pick<UserProfile, 'id' | 'role'> & Partial<Pick<UserProfile, 'name' | 'account_status' | 'deleted_at'>> & Partial<TDFlags>;

const isActive = (u: Account) => (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at;
/** The accounts the settings can be given to: Purchase Heads and Purchase Associates. */
export const takesTDSettings = (u: Pick<UserProfile, 'role'>) => u.role === 'purchase_head' || u.role === 'purchaser';

/**
 * "Full rights: A to Z" (client 15 Dec, item 10): a purchase account the Director allowed to do every step from its
 * own ID: approve requirements, receive goods, and back-date steps while past dates are on.
 */
export function hasFullRights(u: Partial<Pick<UserProfile, 'role' | 'full_rights' | 'account_status' | 'deleted_at'>> | undefined | null): boolean {
  return Boolean(u && (u.role === 'purchase_head' || u.role === 'purchaser') && u.full_rights && (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at);
}

/** Whether this account raises a PO with no requirement behind it, for old entries (Karan, 7 Dec: the Director). */
export function mayOrderWithoutRequirement(u: Parameters<typeof hasFullRights>[0]): boolean {
  return Boolean(u && (u.role === 'director' || hasFullRights(u)));
}

/** The account belongs to T.D. */
export function isTransportAccount(u: Account | undefined | null): boolean {
  return Boolean(u && takesTDSettings(u) && u.transport_department);
}

/** Issue from Head Office stock (decision C): the Director, or a T.D account the Director allowed. */
export function mayIssueFromStock(u: Account | undefined | null): boolean {
  if (!u) return false;
  // Not only T.D: Piyush Sir's store issues from stock too (client 14 Dec), when the Director allows the account
  return u.role === 'director' || (takesTDSettings(u) && Boolean(u.may_issue_from_stock));
}

/** Enter opening stock (decision G): the Director, or an account the Director allowed. */
export function mayEnterOpeningStock(u: Account | undefined | null): boolean {
  if (!u) return false;
  return u.role === 'director' || (takesTDSettings(u) && Boolean(u.may_enter_opening_stock));
}

/**
 * Enter a stock count (client 15 Dec, item 4), while the Director's switch is on: the Director, or a T.D account with
 * stock rights (issues from stock, or enters opening stock).
 */
export function mayCountStock(u: Account | undefined | null): boolean {
  if (!u) return false;
  return u.role === 'director' || mayIssueFromStock(u) || (isTransportAccount(u) && mayEnterOpeningStock(u));
}

/**
 * The one store an account keeps (Sunny, 23 Dec: T.D, Mess and Piyush each have their own stock): T.D's, the mess's, or
 * the main store. The Director has them all (undefined).
 */
export function storeOfAccount(u: Account | undefined | null): 'T.D' | 'Mess' | 'Main' | undefined {
  if (!u || u.role === 'director' || isViewOnly(u)) return undefined;
  if (isTransportAccount(u)) return 'T.D';
  return takesTDSettings(u) && u.mess_store ? 'Mess' : 'Main';
}

/** Whether this account keeps the store: it issues that store's stock, or belongs to T.D for T.D's. */
export function keepsStore(u: Account | undefined | null, store: 'T.D' | 'Mess' | 'Main'): boolean {
  if (!u || u.role === 'director' || storeOfAccount(u) !== store) return false;
  return isTransportAccount(u) || mayIssueFromStock(u);
}

/** Who sees Head Office stock (decision F): everyone but Site Engineers. */
export function seesStock(u: Pick<UserProfile, 'role'> | undefined | null): boolean {
  return Boolean(u && u.role !== 'site_engineer');
}

/**
 * The Head Office stock card and the Stock tab (T.D note 2): the Director, Purchase Heads, T.D and whoever keeps the
 * mess or the main store see it, each their own store's; engineers and other Purchase Associates do not.
 */
export function seesStockCard(u: Account | undefined | null): boolean {
  return Boolean(u && (u.role === 'director' || isViewOnly(u) || u.role === 'purchase_head' || isTransportAccount(u) || (takesTDSettings(u) && u.mess_store) || mayIssueFromStock(u)));
}

/** The Director's switch letting a Purchase Head or Purchase Associate verify and receive (Sunny, 21 and 28 Dec): on unless turned off. */
export function purchaseHeadReceivesOn(settings: { allow_purchase_head_grn?: boolean } | undefined | null): boolean {
  return settings?.allow_purchase_head_grn !== false;
}

/**
 * Who receives material at a site: its Site Engineer and the Director, as before, and at Transport Dept a T.D
 * account too (case 4: T.D receives what it bought for itself). For now a Purchase Head (Karan, 19 Dec: "filhaal ke
 * liye") and a Purchase Associate (Sunny, 28 Dec) also verify and receive, at every site but Transport Dept, while the
 * Director's switch for it is on. `purchaseTeamReceives` is that switch.
 */
export function receivesAtSite(
  user: Account,
  siteId: string,
  sites: readonly Pick<SiteMaster, 'id' | 'code' | 'name'>[] = [],
  purchaseTeamReceives = true
): boolean {
  if (user.role === 'site_engineer' || user.role === 'director') return true;
  // A purchase account with full rights receives too (client 15 Dec, item 10)
  if (hasFullRights(user)) return true;
  if (purchaseTeamReceives && (user.role === 'purchase_head' || user.role === 'purchaser') && !isTransportSite(siteId, sites)) return true;
  return isTransportAccount(user) && isTransportSite(siteId, sites);
}

/** The active T.D accounts. */
export function transportAccounts<T extends Account>(users: readonly T[]): T[] {
  return users.filter((u) => isActive(u) && isTransportAccount(u));
}

/** Who approves T.D's own requirements: the accounts the Director named; none means the Director. */
export function tdApprovers<T extends Account>(users: readonly T[]): T[] {
  return users.filter((u) => isActive(u) && takesTDSettings(u) && u.approves_td_requirements);
}

/** May approve or reject T.D's own requirements: a named approver, or the Director (always). */
export function mayApproveTDRequirement(user: Account | undefined | null, users: readonly Account[]): boolean {
  if (!user) return false;
  if (user.role === 'director') return true;
  return tdApprovers(users).some((a) => a.id === user.id);
}

/** "Karan and Anil", or "the Director" when nobody is named. */
export function tdApproverText(users: readonly Account[]): string {
  const names = tdApprovers(users).map((u) => u.name ?? '').filter(Boolean);
  if (names.length === 0) return 'the Director';
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** The Transport Dept site: by id, by its code TRANSPORT or by its name. */
export function isTransportSite(siteId: string | undefined, sites: readonly Pick<SiteMaster, 'id' | 'code' | 'name'>[] = []): boolean {
  if (!siteId) return false;
  if (siteId === TRANSPORT_SITE_ID) return true;
  const site = sites.find((s) => s.id === siteId);
  return Boolean(site && (site.code?.trim().toUpperCase() === 'TRANSPORT' || /^transport\s*dep/i.test(site.name?.trim() ?? '')));
}

type RoutedRequirement = Pick<SiteRequirement, 'site_id'> & Partial<Pick<SiteRequirement, 'purchase_person_id'>>;

/** T.D's own requirement (case 4): raised at Transport Dept, approved by T.D's approver, received into stock. */
export function isTDOwnRequirement(req: RoutedRequirement, sites: readonly Pick<SiteMaster, 'id' | 'code' | 'name'>[] = []): boolean {
  return isTransportSite(req.site_id, sites);
}

/**
 * A requirement for T.D to serve: sent to the Transport Department, or to a T.D account, or T.D's own. T.D may issue
 * it from stock (case 1), order it (case 2), or both (case 3).
 */
export function isTDRequirement(
  req: RoutedRequirement,
  users: readonly Account[],
  sites: readonly Pick<SiteMaster, 'id' | 'code' | 'name'>[] = []
): boolean {
  if (req.purchase_person_id === TD_PERSON_ID || isTDOwnRequirement(req, sites)) return true;
  return Boolean(req.purchase_person_id && isTransportAccount(users.find((u) => u.id === req.purchase_person_id)));
}

/** The department as a choice on the requirement form, beside the Purchase Head accounts. */
export const TD_PERSON: UserProfile = { id: TD_PERSON_ID, name: TD_PERSON_NAME, phone: '', role: 'purchase_head', account_status: 'Approved' };

/** One line on an account in the Users list: what the Director gave it, or nothing. */
export function tdBadges(u: Account): string[] {
  if (!takesTDSettings(u)) return [];
  return [
    u.transport_department ? (u.may_issue_from_stock ? 'T.D, issues from stock' : 'T.D') : u.may_issue_from_stock ? 'Issues from stock' : '',
    u.mess_store && !u.transport_department ? 'Mess store' : '',
    u.approves_td_requirements ? "Approves T.D's requirements" : '',
    u.may_enter_opening_stock ? 'Enters opening stock' : '',
  ].filter(Boolean);
}
