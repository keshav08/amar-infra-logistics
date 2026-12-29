import type { AuditMark, NotificationRecord, UserProfile } from '@/types';
import { MARK_NOTE_MAX } from '@/lib/audit-marks';
import { changesLockedChallanFields } from '@/lib/challan-edit';
import { getEffectiveSiteScope } from '@/lib/access-scope';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { paymentNeedsDirectorForDifference } from '@/lib/invoice-difference';
import { OPENING_STOCK_CATEGORY, STOCK_COUNT_CATEGORY, headOfficeSiteIds, isStoreId, storeOfRow, takesFromHeadOfficeStock } from '@/lib/head-office-stock';
import { seesStore } from '@/lib/stock-rights';
import { hasFullRights, isTransportAccount, mayOrderWithoutRequirement, mayCountStock, mayEnterOpeningStock, mayIssueFromStock } from '@/lib/transport-dept';
import { isViewOnly } from '@/lib/view-only';
import { publicUser } from './auth-store';
import { hiddenFrom, hidesAny, withoutPrivate } from '../private-details';
import { RECEIPT_PO_FIELDS } from './receipt-po-check';
import { BANK_FIELDS, bankDetailsChanged, knownBankValue } from '@/lib/party-bank';
import { INITIAL_VENDORS } from '@/lib/seed-data';
import type { PublicUser } from './login';
import { referenceMissing } from '../payment-reference';

/** Every collection the app syncs. Anything else is refused. */
export const C = {
  SITES: 'siteprocure_sites',
  ITEMS: 'siteprocure_items',
  VENDORS: 'siteprocure_vendors',
  REQUIREMENTS: 'siteprocure_requirements',
  POS: 'siteprocure_pos',
  GRNS: 'siteprocure_grns',
  CHALLANS: 'siteprocure_challans',
  INVOICES: 'siteprocure_invoices',
  PAYMENTS: 'siteprocure_payments',
  ADVANCE: 'siteprocure_advance',
  STOCK: 'siteprocure_stock',
  DIESEL: 'siteprocure_diesel',
  AUDIT: 'siteprocure_audit',
  RETURNS: 'siteprocure_returns',
  /** Vendors' credit notes against their bills (client 11 Dec, item 11). */
  CREDIT_NOTES: 'siteprocure_credit_notes',
  REVISIONS: 'siteprocure_po_revisions',
  USERS: 'siteprocure_users',
  PERMISSIONS: 'siteprocure_permissions',
  NOTIFICATIONS: 'siteprocure_app_notifications',
  /** The Director's settings for everyone (one record): read by all, changed by the Director only. */
  SETTINGS: 'siteprocure_settings',
  /** The fleet list (client 15 Dec, item 3): the Director's; T.D may add a vehicle from an issue. */
  VEHICLES: 'siteprocure_vehicles',
  /** An Auditor login's saved views (Sunny, 25 Dec): read and written by that login alone. */
  VIEWS: 'siteprocure_views',
} as const;

export const SYNCED_COLLECTIONS: readonly string[] = Object.values(C);

type Rec = Record<string, unknown> & { id?: unknown };

/**
 * The sites a Site Engineer works at. Unlike the app's own display rule, an engineer with no site assigned
 * gets none, not all.
 */
export function engineerSites(user: Pick<UserProfile, 'role' | 'site_id' | 'assigned_site_ids'>): Set<string> {
  return new Set(getEffectiveSiteScope(user as UserProfile) ?? []);
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** The site a record belongs to, for the collections a Site Engineer may see. Challans count for both ends. */
export function recordSites(collection: string, record: Rec): string[] {
  switch (collection) {
    case C.SITES:
      return [str(record.id)].filter(Boolean) as string[];
    case C.CHALLANS:
      return [str(record.site_to_id), str(record.site_from_id)].filter(Boolean) as string[];
    default:
      return [str(record.site_id)].filter(Boolean) as string[];
  }
}

// What a Site Engineer may download: their own sites' work, the material list, and who to notify.
// Never payments, advances, invoices, vendors (bank details), returns, permissions or diesel.
const ENGINEER_SITE_COLLECTIONS = new Set<string>([C.SITES, C.REQUIREMENTS, C.POS, C.GRNS, C.CHALLANS, C.STOCK]);
// The fleet list (client 15 Dec, item 3) is read by engineers too, to pick the vehicle a T.D requirement line is for
const ENGINEER_OPEN_COLLECTIONS = new Set<string>([C.ITEMS, C.SETTINGS, C.VEHICLES]);

/** A colleague as a Site Engineer sees them: enough to route notifications, no phone number. */
function colleagueView(user: UserProfile) {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    account_status: user.account_status,
    site_id: user.site_id,
    assigned_site_ids: user.assigned_site_ids,
    assigned_materials: user.assigned_materials,
    reports_to_head_id: user.reports_to_head_id,
    reports_to_head_name: user.reports_to_head_name,
    reports_to_head_ids: user.reports_to_head_ids,
    reports_to_head_names: user.reports_to_head_names,
    // Who is in T.D and who approves its requirements: a requirement the engineer raises for T.D is told to them (23 Dec)
    ...(user.transport_department ? { transport_department: true } : {}),
    ...(user.approves_td_requirements ? { approves_td_requirements: true } : {}),
    updated_at: user.updated_at,
    // A deleted colleague must leave the engineer's phone too
    ...(user.deleted_at ? { deleted_at: user.deleted_at } : {}),
  };
}

export interface ReadRow {
  collection: string;
  payload: Rec;
}

/**
 * The records a user may download, by collection.
 * @param visibleEntityIds For a Site Engineer: ids of the requirements, POs, GRNs and challans they can see, so audit
 *   entries about them are included (the caller computes it from all records, not just the changed ones).
 */
export function filterForRead(
  user: PublicUser,
  rows: ReadRow[],
  visibleEntityIds?: Set<string>
): Record<string, Rec[]> {
  const out: Record<string, Rec[]> = {};
  const hide = hiddenFrom(user);
  // An Auditor login is not sent the details the Director hides from it; its own phone number stays
  const add = (collection: string, record: Rec) => (out[collection] ??= []).push(hidesAny(hide) && !(collection === C.USERS && record.id === user.id) ? withoutPrivate(record, hide) : record);
  const sites = user.role === 'site_engineer' ? engineerSites(user) : null;

  for (const { collection, payload } of rows) {
    if (!SYNCED_COLLECTIONS.includes(collection) || !payload || typeof payload !== 'object') continue;

    if (collection === C.NOTIFICATIONS) {
      if (shouldDeliverNotification(payload as unknown as NotificationRecord, user)) add(collection, payload);
      continue;
    }

    if (collection === C.VIEWS) {
      if (payload.user_id === user.id) add(collection, payload);
      // What one Auditor marked, the other Auditors and the Directors see (Sunny, 27 Dec)
      else if (payload.mark && (user.role === 'explorer' || user.role === 'director')) add(collection, payload);
      else if (user.role !== 'explorer' || payload.follow) continue;
      else if (idList(payload.shared_with).includes(user.id)) add(collection, payload);
      // Taken back: it leaves the device that has it
      else if (idList(payload.shared_before).includes(user.id)) add(collection, { id: payload.id, user_id: payload.user_id, name: '', spec: {}, created_at: payload.created_at, updated_at: payload.updated_at, deleted_at: payload.deleted_at ?? payload.updated_at });
      continue;
    }

    if (collection === C.USERS) {
      const record = payload as unknown as UserProfile;
      if (sites) {
        if (record.id === user.id) add(collection, publicUser(record));
        else if ((record.account_status ?? 'Approved') === 'Approved') add(collection, colleagueView(record));
      } else {
        add(collection, publicUser(record));
      }
      continue;
    }

    if (!sites) {
      add(collection, payload);
      continue;
    }

    if (ENGINEER_OPEN_COLLECTIONS.has(collection)) {
      add(collection, payload);
    } else if (collection === C.STOCK && isHeadOfficeStockRow(payload)) {
      // Site Engineers do not see Head Office stock (T.D note, decision F), even if assigned there
      continue;
    } else if (ENGINEER_SITE_COLLECTIONS.has(collection)) {
      if (recordSites(collection, payload).some((s) => sites.has(s))) add(collection, payload);
    } else if (collection === C.AUDIT) {
      const entity = str(payload.entity_id);
      if (entity && visibleEntityIds?.has(entity)) add(collection, payload);
    }
  }
  return out;
}

/** A stock row of Head Office (or Transport Dept): its opening stock, or any row kept at those sites. */
function isHeadOfficeStockRow(record: Rec): boolean {
  return record.item_category === OPENING_STOCK_CATEGORY || headOfficeSiteIds([]).has(str(record.site_id) ?? '');
}

// ---------------------------------------------------------------------------------------------------------------
// Writes

export interface WriteItem {
  collection: string;
  record: Rec;
}

export type WriteDecision =
  | { ok: true }
  /** The engineer's receipt payment: stored only as the server rebuilds it. */
  | { ok: true; rebuildPayment: true }
  /** The engineer's receipt-driven change to a PO: stored only if it agrees with the receipts the server holds. */
  | { ok: true; checkReceipt: true }
  | { ok: false; reason: string };

const DENY = (reason: string): WriteDecision => ({ ok: false, reason });
const ALLOW: WriteDecision = { ok: true };

/** Field names whose values differ between two versions of a record. */
export function changedFields(before: Rec, after: Rec): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

/** A list that only grew: every entry before is still there, unchanged and in place. */
function onlyAddedTo(before: unknown, after: unknown): boolean {
  const was = Array.isArray(before) ? before : [];
  const now = Array.isArray(after) ? after : [];
  return now.length >= was.length && was.every((entry, i) => JSON.stringify(entry) === JSON.stringify(now[i]));
}

function onlyChanges(before: Rec, after: Rec, allowed: readonly string[]): boolean {
  return changedFields(before, after).every((k) => allowed.includes(k));
}

const SELF_EDITABLE_USER_FIELDS = ['name', 'phone', 'avatar', 'updated_at'];
const APPROVAL_FIELDS = ['account_status', 'approved_by_name', 'approved_at', 'updated_at'];

function userWrite(user: PublicUser, record: Rec, existing: Rec | undefined): WriteDecision {
  if (user.role === 'director') return ALLOW;
  if (!existing) return DENY('Only the Director adds accounts; new people sign up from the login page.');
  if (record.id === user.id && onlyChanges(existing, record, SELF_EDITABLE_USER_FIELDS)) return ALLOW;
  if (
    user.role === 'purchase_head' &&
    existing.role === 'purchaser' &&
    record.role === 'purchaser' &&
    onlyChanges(existing, record, APPROVAL_FIELDS)
  ) {
    return ALLOW;
  }
  return DENY('You can change only your own name and phone number.');
}

/** Room for a filter with every party ticked; keeps this one open collection from being used to store anything else. */
const MAX_VIEW_BYTES = 60_000;

const idList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/**
 * An Auditor login saves, changes and deletes its own views and marks only (Sunny, 25 and 27 Dec); one shared with it is its
 * owner's to change. A Director keeps none, but follows requirements, which are held the same way.
 */
function viewWrite(user: PublicUser, record: Rec, existing: Rec | undefined): WriteDecision {
  if (user.role !== 'explorer' && !(user.role === 'director' && record.follow)) return DENY('Only an Auditor login keeps views.');
  if (record.user_id !== user.id || (existing && existing.user_id !== user.id)) return DENY('That view is not yours.');
  if (typeof record.name !== 'string' || !record.name.trim()) return DENY('A view needs a name.');
  if (record.mark !== undefined && !isMark(record.mark)) return DENY('That mark cannot be read.');
  if (JSON.stringify(record).length > MAX_VIEW_BYTES) return DENY('That view is too big to save.');
  return ALLOW;
}

function isMark(value: unknown): boolean {
  const mark = (value ?? {}) as Partial<AuditMark>;
  return typeof mark.set === 'string' && typeof mark.id === 'string' && (mark.state === 'checked' || mark.state === 'question') && (mark.note === undefined || (typeof mark.note === 'string' && mark.note.length <= MARK_NOTE_MAX));
}

function insertOnly(existing: Rec | undefined): WriteDecision {
  return existing ? DENY('History cannot be edited.') : ALLOW;
}

/**
 * What the server knows about deleting when a write arrives (Changes.pdf 3.1): whether the Director's switch is on,
 * and who made each entry a delete started from ("kind|id", from the record's delete_root).
 */
export interface DeleteContext {
  deletingOn: boolean;
  rootCreators: Map<string, string>;
  /** The Director's stock count switch (client 15 Dec, item 4), read when a write carries a stock count. */
  stockCountOn?: boolean;
}
export const NO_DELETING: DeleteContext = { deletingOn: false, rootCreators: new Map() };

/**
 * Deleting a record (setting deleted_at) needs the Director's switch on (Changes.pdf 3.1). While it is on, the
 * Director may delete anything; anyone else only the chain of an entry they made themselves, with no money paid on
 * the record. Bringing a deleted record back is the Director's alone. The one delete the app makes on its own: when
 * a vendor's invoice covers several deliveries, their payment tasks are folded into one row and the rest removed.
 * Those are tasks with no bill and no money paid on them. Accounts have their own rules (userWrite).
 */
function deleteWrite(user: PublicUser, item: WriteItem, existing: Rec | undefined, ctx: DeleteContext): WriteDecision | null {
  const deleting = Boolean(item.record.deleted_at) && !existing?.deleted_at;
  const restoring = Boolean(existing?.deleted_at) && !item.record.deleted_at;
  if (restoring) return user.role === 'director' ? null : DENY('That record was deleted. Only the Director can bring it back.');
  if (!deleting || !existing) return null;
  // (Only the purchase team and the Director log invoices, so only they fold payment tasks)
  if (item.collection === C.PAYMENTS && !item.record.delete_root && user.role !== 'site_engineer') {
    const unbilled = !(Number(existing.bill_amount) > 0) && !(Number(existing.amount_paid) > 0);
    const open = str(existing.status) !== 'Paid' && str(existing.status) !== 'Partially Paid';
    if (unbilled && open) return ALLOW;
  }
  // A challan still on its way, cancelled or taken off a merged challan by a change the Director approved (Sunny, 20 Dec)
  if (item.collection === C.CHALLANS && user.role === 'director' && item.record.cancelled_by_edit === true && str(existing.status) === 'Dispatched') return ALLOW;
  // with what that challan put into our own stock when it was saved: the receipt, and its payment task if not billed
  if (user.role === 'director' && item.record.cancelled_by_edit === true) {
    const cancelled = item.record.delete_root as { kind?: unknown; id?: unknown } | undefined;
    if (cancelled?.kind === 'challan' && typeof cancelled.id === 'string') {
      if (item.collection === C.GRNS && existing.kept_from_challan_id === cancelled.id) return ALLOW;
      if (item.collection === C.PAYMENTS && !(Number(existing.bill_amount) > 0) && !(Number(existing.amount_paid) > 0)) return ALLOW;
    }
  }
  if (!ctx.deletingOn) return DENY('Deleting is off. The Director turns it on in Settings.');
  if (user.role === 'director') return ALLOW;
  const root = item.record.delete_root as { kind?: unknown; id?: unknown } | undefined;
  const key = root && typeof root.kind === 'string' && typeof root.id === 'string' ? `${root.kind}|${root.id}` : '';
  const creator = key ? ctx.rootCreators.get(key) : undefined;
  if (!creator || creator !== user.id) return DENY('Only whoever made the entry, or the Director, can delete it.');
  const paid = Number(existing.amount_paid) > 0 || (item.collection === C.ADVANCE && str(existing.status) === 'Paid');
  if (paid) return DENY('Money has been paid on this entry: only the Director can delete it.');
  return ALLOW;
}

function engineerWrite(user: PublicUser, item: WriteItem, existing: Rec | undefined, ctx: DeleteContext): WriteDecision {
  const sites = engineerSites(user);
  const inScope = (r: Rec | undefined) => !r || recordSites(item.collection, r).some((s) => sites.has(s));
  const bothInScope = () => recordSites(item.collection, item.record).some((s) => sites.has(s)) && inScope(existing);
  const outside = DENY('That record belongs to a site you are not assigned to.');
  // (An engineer changes no payment task once raised: only a delete of their own entry's chain reaches one)
  if (item.collection !== C.USERS && (item.collection !== C.PAYMENTS || item.record.deleted_at)) {
    const deletion = deleteWrite(user, item, existing, ctx);
    if (deletion) return deletion;
  }

  switch (item.collection) {
    case C.REQUIREMENTS:
    case C.GRNS:
    case C.STOCK:
      return bothInScope() ? ALLOW : outside;
    case C.CHALLANS:
      // Engineers receive or reject what was dispatched to their site; they do not create challans
      if (!existing) return DENY('Dispatches are recorded by the purchase team.');
      if (!sites.has(str(existing.site_to_id) ?? '') || existing.site_to_id !== item.record.site_to_id) return outside;
      if (changesLockedChallanFields(existing, item.record)) return DENY(CHALLAN_LOCKED);
      return ALLOW;
    case C.POS:
      // Receiving goods moves the PO's status, a delivery refused on a PO with no challan is added to it (client 11 Dec,
      // item 8), and a line the site says will not come is closed short (item 10b); nothing else on a PO is the
      // engineer's to change. The status and the closures are checked against the receipts the server holds
      if (!existing) return DENY('Purchase orders are raised by the purchase team.');
      if (!bothInScope()) return outside;
      if (!onlyChanges(existing, item.record, RECEIPT_PO_FIELDS)) return DENY('Only the purchase team edits a PO.');
      if (!onlyAddedTo(existing.delivery_rejections, item.record.delivery_rejections)) return DENY('A refused delivery stays on the PO as it was recorded.');
      if (!onlyAddedTo(existing.short_closures, item.record.short_closures)) return DENY('A line closed short stays on the PO as it was recorded.');
      {
        const closuresAdded = Array.isArray(item.record.short_closures) && item.record.short_closures.length > (Array.isArray(existing.short_closures) ? existing.short_closures.length : 0);
        return item.record.status !== existing.status || closuresAdded ? { ok: true, checkReceipt: true } : ALLOW;
      }
    case C.PAYMENTS:
      // A receipt raises a payment task; the server rebuilds it from records the engineer cannot see
      if (existing) return DENY('Payments are handled by the purchase team.');
      if (!bothInScope()) return outside;
      return { ok: true, rebuildPayment: true };
    case C.AUDIT:
    case C.NOTIFICATIONS:
      return insertOnly(existing);
    case C.USERS:
      return userWrite(user, item.record, existing);
    default:
      return DENY('Your role cannot change this.');
  }
}

function purchaseTeamWrite(user: PublicUser, item: WriteItem, existing: Rec | undefined, ctx: DeleteContext): WriteDecision {
  if (item.collection !== C.USERS) {
    const deletion = deleteWrite(user, item, existing, ctx);
    if (deletion) return deletion;
  }
  switch (item.collection) {
    case C.USERS:
      return userWrite(user, item.record, existing);
    case C.CHALLANS:
      return challanWrite(user, item.record, existing);
    case C.STOCK:
      return stockCountWrite(user, item.record, existing, ctx) ?? openingStockWrite(user, item.record, existing);
    case C.PERMISSIONS:
      return DENY('Only the Director changes permissions.');
    case C.SETTINGS:
      return DENY('Only the Director changes settings.');
    case C.SITES:
      // Settling a payment adds to the site's spend; the site itself is the Director's
      if (existing && onlyChanges(existing, item.record, ['spent_amount', 'updated_at'])) return ALLOW;
      return DENY('Only the Director adds or edits sites.');
    case C.AUDIT:
    case C.NOTIFICATIONS:
      return insertOnly(existing);
    case C.ADVANCE:
      return advanceWrite(item.record, existing);
    case C.PAYMENTS:
      return paymentWrite(item.record, existing);
    case C.CREDIT_NOTES:
      return creditNoteWrite(item.record, existing, false);
    case C.VEHICLES:
      return vehicleWrite(user, item.record, existing);
    case C.VENDORS:
      return vendorWrite(item.record, existing);
    default:
      return ALLOW;
  }
}

/**
 * A party's bank details are the Director's alone (19 Dec): the purchase team adds parties and changes their other
 * details, but never the bank name, account number or IFSC. A new party from them comes with none, unless it is one
 * of the app's own starting parties, saved as the app ships it.
 */
export function vendorWrite(record: Rec, existing: Rec | undefined): WriteDecision {
  const bank = (r: Rec | undefined) => Object.fromEntries(BANK_FIELDS.map((f) => [f, str(r?.[f]) ?? '']));
  if (existing) {
    return bankDetailsChanged(bank(existing), bank(record)) ? DENY('Only the Director enters or changes bank details.') : ALLOW;
  }
  if (!BANK_FIELDS.some((f) => knownBankValue(str(record[f])))) return ALLOW;
  const seed = INITIAL_VENDORS.find((v) => v.id === record.id) as unknown as Rec | undefined;
  if (seed && !bankDetailsChanged(bank(seed), bank(record))) return ALLOW;
  return DENY('Only the Director enters or changes bank details.');
}

/**
 * The fleet list is the Director's (client 15 Dec, item 3). A T.D account may add a vehicle while issuing, marked
 * "added from an issue" for the Director to check; nobody else adds, edits or removes one.
 */
export function vehicleWrite(user: PublicUser, record: Rec, existing: Rec | undefined): WriteDecision {
  if (existing) return DENY('Only the Director edits the fleet list.');
  if (!isTransportAccount(user)) return DENY('Only the Director or the Transport Department adds a vehicle.');
  if (record.added_from_issue !== true) return DENY('A vehicle added by the Transport Department is marked for the Director to check.');
  if (!str(record.number)?.trim()) return DENY('Enter the vehicle number.');
  return ALLOW;
}

/** What is fixed on a vendor's credit note once saved: what it is and what it did to the bill. */
const CREDIT_NOTE_FIXED_FIELDS = ['credit_note_number', 'credit_note_date', 'amount', 'payment_id', 'po_id', 'vendor_id', 'applied', 'owes_back', 'replaces_debit_note'];

/**
 * A vendor's credit note (client 11 Dec, item 11): saved by the purchase team or the Director with its number, date,
 * amount, reason and file, and active at once (A4). Its figures never change afterwards. Only the Director deletes one,
 * with a reason, and a deleted one stays deleted.
 */
export function creditNoteWrite(record: Rec, existing: Rec | undefined, isDirector: boolean): WriteDecision {
  if (!existing) {
    if (str(record.status) !== 'Active') return DENY('A credit note is saved active.');
    if (!str(record.credit_note_number)?.trim()) return DENY('Enter the credit note number.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(record.credit_note_date) ?? '')) return DENY('Enter the date on the credit note.');
    if (!(Number(record.amount) > 0)) return DENY('Enter the amount of the credit note.');
    if (!str(record.payment_id) || !str(record.po_id)) return DENY('A credit note is saved against a bill.');
    if (!str(record.file_url)) return DENY('Attach the credit note.');
    if (str(record.reason) === 'damaged' && !str(record.return_id)) return DENY('A credit note for returned goods names the return it covers.');
    return ALLOW;
  }
  const changed = changedFields(existing, record);
  if (changed.some((k) => CREDIT_NOTE_FIXED_FIELDS.includes(k))) return DENY('A credit note cannot be changed once saved. The Director can delete it.');
  const before = str(existing.status);
  const after = str(record.status);
  if (before === 'Deleted' && after !== 'Deleted') return DENY('A deleted credit note stays deleted.');
  if (before !== after) {
    if (!isDirector) return DENY('Only the Director deletes a credit note.');
    if (!str(record.removed_reason)?.trim()) return DENY('Give the reason for deleting the credit note.');
  }
  return ALLOW;
}

/**
 * A new challan out of Head Office stock (4.1, and T.D's issues from stock): only a T.D account the Director allowed
 * to issue (decision C). The Director's own are allowed before this is reached; the quantity in hand is checked by
 * the sync route against the stored records.
 */
const CHALLAN_LOCKED = 'A saved challan is changed only with the Director’s approval: ask for the change on the Challan tab.';

function challanWrite(user: PublicUser, record: Rec, existing: Rec | undefined): WriteDecision {
  // A saved challan changes only with the Director's approval (Sunny, 20 Dec): others may receive it, refuse it, or ask
  if (existing) return changesLockedChallanFields(existing, record) ? DENY(CHALLAN_LOCKED) : ALLOW;
  const fromStock = takesFromHeadOfficeStock(
    { site_from_id: str(record.site_from_id) ?? '', site_from_name: str(record.site_from_name) ?? '', vendor_id: str(record.vendor_id) ?? '' },
    headOfficeSiteIds([])
  );
  if (fromStock && !mayIssueFromStock(user)) return DENY('Only the Transport Department, as the Director allows, or the Director issues from Head Office stock.');
  return ALLOW;
}

/**
 * Opening stock at Head Office (T.D note, decision G): entered by whom the Director allows, and corrected by the
 * Director only. Other stock rows are as before. The sync route refuses a second entry for an item.
 */
/**
 * A stock count (client 15 Dec, item 4) is added, never changed: only while the Director's switch is on, by T.D with
 * stock rights. Deleting one is the Director's (deleteWrite). Null when the record is no count.
 */
function stockCountWrite(user: PublicUser, record: Rec, existing: Rec | undefined, ctx: DeleteContext): WriteDecision | null {
  const count = (r: Rec | undefined) => r?.item_category === STOCK_COUNT_CATEGORY;
  if (!count(record) && !count(existing)) return null;
  if (existing) return DENY('A stock count cannot be changed. The Director can delete a wrong one.');
  if (!ctx.stockCountOn) return DENY('Stock count update is off. The Director turns it on in Settings.');
  if (!mayCountStock(user)) return DENY('Only the Director, or T.D with stock rights, updates a stock count.');
  if (record.stock_move_id) return DENY('Only the Director moves stock between stores.');
  if (!seesStore(storeOfRow({ stock_group: str(record.stock_group) }), user)) return DENY('Only your own store’s stock is yours to count.');
  return ALLOW;
}

function openingStockWrite(user: PublicUser, record: Rec, existing: Rec | undefined): WriteDecision {
  const opening = (r: Rec | undefined) => r?.item_category === OPENING_STOCK_CATEGORY;
  if (!opening(record) && !opening(existing)) return ALLOW;
  if (existing) return DENY('Only the Director corrects the opening stock.');
  if (!mayEnterOpeningStock(user)) return DENY('Only the Director, or whom the Director allows, enters the opening stock.');
  if (!seesStore(storeOfRow({ stock_group: str(record.stock_group) }), user)) return DENY('You enter opening stock for your own store only.');
  return ALLOW;
}

/**
 * The Director approves every bill before it is paid. The purchase team raise and bill payment tasks and release the
 * money, but cannot approve one themselves or record money paid on one the Director has not approved.
 */
function paymentWrite(record: Rec, existing: Rec | undefined): WriteDecision {
  // Keeping paid money as a vendor credit happens only in the Director's delete of its chain (QA 1112, J5)
  if (record.chain_deleted && !existing?.chain_deleted) return DENY('Money has been paid in this chain. Only the Director can delete it.');
  const before = str(existing?.status);
  const after = str(record.status);
  const released = (s: string | undefined) => s === 'Paid' || s === 'Partially Paid';
  // An invoice above the PO amount beyond the tolerance goes back to the Director, even on approved deliveries
  // (Changes.pdf 5.2): the purchase team cannot bill one onto a row and keep it approved
  const billChanged = !existing || changedFields(existing, record).some((k) => k === 'bill_amount' || k === 'bill_difference');
  if (after === 'Approved' && billChanged && overPOAmount(record)) {
    return DENY('An invoice above the PO amount by more than 2% needs the Director to approve its payment.');
  }
  const overpaid = overpaymentProblem(record, existing);
  if (overpaid) return overpaid;
  if (after === before) return ALLOW;
  if (after === 'Approved') return DENY('Only the Director approves a payment.');
  if (released(after) && before !== 'Approved' && !released(before)) return DENY('A payment is released only once the Director has approved it.');
  return ALLOW;
}

const money = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
/** Cash paid, TDS deducted and retention held on a payment row: what counts towards its bill. */
const settledOn = (r: Rec) => money(r.amount_paid) + money(r.tds_amount) + money(r.retention_amount);

/** A write that records money on a bill: a payment, TDS or retention. A row kept from a deleted chain is not new money. */
export function addsMoney(record: Rec, existing: Rec | undefined): boolean {
  if (record.chain_deleted || record.deleted_at) return false;
  return settledOn(record) - (existing ? settledOn(existing) : 0) > 0.005;
}

/**
 * Money recorded on a bill never comes to more than the bill still owed before it (₹1 rounding aside) (QA 1812): the
 * change in cash, TDS and retention is held against the row's open balance. A row kept from a deleted chain is the
 * Director's (paymentWrite above), and its figures are not new money.
 */
function overpaymentProblem(record: Rec, existing: Rec | undefined): WriteDecision | null {
  if (record.chain_deleted) return null;
  const added = settledOn(record) - (existing ? settledOn(existing) : 0);
  if (added <= 0.005) return null;
  const owed = existing
    ? money(existing.balance_outstanding ?? money(existing.amount_to_pay) - money(existing.amount_paid))
    : money(record.amount_to_pay);
  if (added > Math.max(0, owed) + 1) {
    return DENY(`This bill owes ₹${Math.max(0, owed).toLocaleString('en-IN')}: the payment comes to more than that.`);
  }
  return null;
}

/** The row's invoice is above the PO amount it was compared with, beyond the 3-way-match tolerance. */
function overPOAmount(record: Rec): boolean {
  const poAmount = Number(record.bill_po_amount);
  if (record.bill_po_amount === undefined || !Number.isFinite(poAmount)) return false;
  return paymentNeedsDirectorForDifference({ bill_po_amount: poAmount, bill_difference: Number(record.bill_difference) || 0 });
}

/**
 * An advance is recorded once (client 11 Dec, item 1): it names the Director who approved it, and is paid already
 * (mode, bank reference and the day it went, never after today) or to be paid. One asked for the old way still waits
 * for the Director, and the purchase team can neither approve nor reject it. They pay one to be paid, and one still
 * unpaid when the vendor's bill arrives closes (A2). An advance's amount never changes.
 */
function advanceWrite(record: Rec, existing: Rec | undefined, now: Date = new Date()): WriteDecision {
  const before = str(existing?.status);
  const after = str(record.status);
  if (!existing) {
    if (after === 'Requested') return ALLOW;
    const recorded = advanceRecordProblem(record, undefined, now);
    if (recorded) return recorded;
    return after === 'Approved' || after === 'Paid' ? ALLOW : DENY('An advance is recorded as paid already or to be paid.');
  }
  if (Number(record.amount) !== Number(existing.amount)) return DENY('The amount of an advance cannot be changed once recorded.');
  if (after === before) return ALLOW;
  // Still unpaid when the bill arrived: the bill is owed in full (A2)
  if (after === 'Closed') return before === 'Requested' || before === 'Approved' ? ALLOW : DENY('Only an unpaid advance closes.');
  if (after === 'Approved' || after === 'Rejected') return DENY('Only the Director approves or rejects an advance.');
  if (after === 'Paid' && before !== 'Approved') return DENY('An advance is paid only once the Director has approved it.');
  if (after !== 'Paid') return DENY('That change to an advance is not allowed.');
  return advanceRecordProblem(record, existing, now) ?? ALLOW;
}

/**
 * What the server checks on any advance recorded with its Director (item 1), whoever saves it: the Director named,
 * and for a paid one the mode, the bank reference and a day paid that is not after today in India. Paying one recorded
 * as to be paid needs the reference, and a day paid if the phone sends one (a phone on the older app sends none).
 */
export function advanceRecordProblem(record: Rec, existing: Rec | undefined, now: Date = new Date()): WriteDecision | null {
  const creating = !existing;
  if (creating && record.recorded_at_po !== true) {
    return str(record.status) === 'Requested' ? null : DENY('An advance is recorded with the Director who approved it.');
  }
  if (creating && !str(record.approved_by_name)?.trim()) return DENY('Name the Director who approved the advance.');
  if (str(record.status) !== 'Paid' || str(existing?.status) === 'Paid') return null;
  if (creating && !str(record.payment_mode)) return DENY('Say how the advance was paid.');
  if (!str(record.utr_reference)?.trim()) return DENY(referenceMissing(str(record.payment_mode), 'advance'));
  const paidOn = str(record.paid_on);
  if (!paidOn) return creating ? DENY('Enter the date the advance was paid.') : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return DENY('That date is not a day.');
  if (paidOn > indiaDateKey(now)) return DENY('The date paid cannot be after today.');
  return null;
}

/** The field each step is dated by (QA 1112, K1). */
const STEP_DATE_FIELDS: Record<string, string> = {
  [C.REQUIREMENTS]: 'approval_date',
  [C.POS]: 'po_date',
  [C.GRNS]: 'received_date',
  [C.PAYMENTS]: 'payment_date',
};
/** A phone that was offline still saves a step it dated on the day, this many days later. */
export const OFFLINE_GRACE_DAYS = 3;

/** Today in India, where every phone is, as YYYY-MM-DD: the server's clock is UTC. */
export function indiaDateKey(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * A step's date (approval, PO, receipt, payment) is never after today, and only the Director (or a purchase account
 * the Director gave full rights, client 15 Dec item 10) dates one before today: anyone else's is today's, or a day or
 * two earlier from a phone that was offline (QA 1112, K1). Checked only when it changes, so records saved before are
 * untouched.
 */
export function stepDateWrite(
  user: Pick<PublicUser, 'role'> & Partial<Pick<PublicUser, 'full_rights' | 'account_status' | 'deleted_at'>>,
  item: WriteItem,
  existing: Rec | undefined,
  now: Date = new Date()
): WriteDecision | null {
  const field = STEP_DATE_FIELDS[item.collection];
  const date = field ? item.record[field] : undefined;
  if (typeof date !== 'string' || !date || date === existing?.[field]) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return DENY('That date is not a day.');
  const today = indiaDateKey(now);
  if (date > today) return DENY('A date cannot be after today.');
  const earliest = indiaDateKey(new Date(now.getTime() - OFFLINE_GRACE_DAYS * 86_400_000));
  // A PO is dated by whoever makes it, any day of the current month (Karan, 21 Dec); not by a site engineer
  if (item.collection === C.POS && user.role !== 'site_engineer' && date >= `${today.slice(0, 7)}-01`) return null;
  if (user.role !== 'director' && !hasFullRights(user) && date < earliest) return DENY('Only the Director dates a step before today.');
  return null;
}

/**
 * A purchase for our own store is issued by a Director's approval alone (Sunny, 27 Dec): anyone else saves it waiting,
 * and cannot approve, reject or reopen it, nor turn a PO into or out of one. Null when there is nothing to refuse.
 */
export function storePurchaseWrite(user: Pick<PublicUser, 'role'>, record: Rec, existing: Rec | undefined): WriteDecision | null {
  if (user.role === 'director' || (!record.stock_store && !existing?.stock_store)) return null;
  if (record.stock_store && !isStoreId(record.stock_store)) return DENY('Choose the store this is for.');
  if (!existing) return record.status === 'Pending Approval' ? null : DENY('A Director approves a purchase for our own store before it is issued.');
  if ((existing.stock_store ?? '') !== (record.stock_store ?? '')) return DENY('The store of a PO does not change once it is raised.');
  const decided = (r: Rec) => r.status === 'Pending Approval' || r.status === 'Cancelled';
  if (record.status !== existing.status && (decided(existing) || decided(record))) return DENY('Only a Director approves or rejects a purchase for our own store.');
  const approval = ['approved_by_name', 'approved_at', 'approving_director_name', 'rejected_by_name', 'rejected_at', 'rejection_reason'];
  if (approval.some((f) => (existing[f] ?? '') !== (record[f] ?? ''))) return DENY('Only a Director approves or rejects a purchase for our own store.');
  return null;
}

/**
 * Whether one record may be saved by this user.
 * @param existing The stored copy, if any: a record's current site and fields are checked, not only the new ones.
 */
export function authorizeWrite(user: PublicUser, item: WriteItem, existing: Rec | undefined, ctx: DeleteContext = NO_DELETING): WriteDecision {
  if (!SYNCED_COLLECTIONS.includes(item.collection)) return DENY('Unknown collection.');
  if (typeof item.record.id !== 'string' || !item.record.id || item.record.id.length > 200) return DENY('Missing record id.');
  if (item.collection === C.VIEWS) return viewWrite(user, item.record, existing);
  // A view-only login reads everything and changes nothing but its own name and phone (Sunny, 23 Dec)
  if (isViewOnly(user)) return item.collection === C.USERS ? userWrite(user, item.record, existing) : DENY('This login is view only.');
  const dated = stepDateWrite(user, item, existing);
  if (dated) return dated;
  // A PO without a requirement is the Director's, or a full-rights account's, to raise (Karan, 7 Dec)
  if (item.collection === C.POS && item.record.without_requirement && !existing?.without_requirement && !mayOrderWithoutRequirement(user)) {
    return DENY('Only the Director, or an account with full rights, raises a PO without a requirement.');
  }
  if (item.collection === C.POS) {
    const store = storePurchaseWrite(user, item.record, existing);
    if (store) return store;
  }
  if (user.role === 'director') {
    if (item.collection === C.AUDIT) return insertOnly(existing);
    if (item.collection === C.ADVANCE) {
      const advance = advanceRecordProblem(item.record, existing);
      if (advance) return advance;
    }
    if (item.collection === C.CREDIT_NOTES) {
      const note = creditNoteWrite(item.record, existing, true);
      if (!note.ok) return note;
    }
    // A Director who deleted their own account would lock themselves out
    if (item.collection === C.USERS && item.record.id === user.id && item.record.deleted_at) return DENY('You cannot delete your own account.');
    if (item.collection !== C.USERS) {
      const deletion = deleteWrite(user, item, existing, ctx);
      if (deletion) return deletion;
    }
    return ALLOW;
  }
  if (user.role === 'site_engineer') return engineerWrite(user, item, existing, ctx);
  return purchaseTeamWrite(user, item, existing, ctx);
}

/** A record as it may be stored: user records never keep a PIN. */
export function storable(collection: string, record: Rec, existing?: Rec): Rec {
  if (collection === C.PAYMENTS) return keepBilling(record, existing);
  // A PO keeps the number it was first saved with: the server may have given it a free one (Sunny, 21 Dec)
  if (collection === C.POS && typeof existing?.po_number === 'string' && existing.po_number && record.po_number !== existing.po_number) {
    return { ...record, po_number: existing.po_number };
  }
  if (collection !== C.USERS) return record;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { pin, ...rest } = record;
  return rest;
}

/** What a vendor's invoice writes onto the payment task it bills (see dbStore.billDeliveriesWithInvoice). */
const BILLING_FIELDS = [
  'bill_number',
  'invoice_number',
  'bill_amount',
  'bill_date',
  'three_way_match',
  'debit_note_in_bill',
  'bill_po_amount',
  'bill_difference',
  'bill_difference_reason',
  'bill_difference_note',
] as const;

/**
 * A billed payment task never goes back to unbilled. A device that has not yet pulled the invoice still holds the
 * task unbilled, and saving it (the Director approving it, say) would otherwise wipe the bill the invoice put there:
 * the task would lose its invoice and wait for one already uploaded. Its other changes are kept.
 */
function keepBilling(record: Rec, existing: Rec | undefined): Rec {
  const billed = (r: Rec | undefined) => Number(r?.bill_amount) > 0;
  // A paid row kept from a chain the Director deleted (QA 1112, J5): its bill went with the chain, on purpose
  if (record.chain_deleted) return record;
  if (!existing || !billed(existing) || billed(record)) return record;
  const kept: Rec = { ...record };
  for (const field of BILLING_FIELDS) {
    if (existing[field] !== undefined) kept[field] = existing[field];
  }
  return kept;
}
