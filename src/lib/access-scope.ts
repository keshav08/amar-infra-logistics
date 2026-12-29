import {
  UserProfile,
  SiteRequirement,
  PurchaseOrder,
  GoodsReceiptNote,
  Challan,
  PaymentRecord,
  UserRole,
} from '@/types';
import { isCategoryInMaterials, materialTypesHeadedBy } from './material-types';
import { isForPurchasePerson } from './purchase-person';
import { headsOf, materialsOfHeads } from './purchase-team';
import { isTDOwnRequirement, keepsStore } from './transport-dept';
import { isViewOnly, isViewOnlyRole } from './view-only';

export const CORE_MATERIAL_CATEGORIES = [
  'Steel',
  'Cement',
  'Diesel',
  'Gitti',
  'Bitumin',
  'Sand',
  'Spare Parts',
  'Shuttering Plates',
  'Site Maintenance Items',
  'Miscellaneous',
];

function normalizeCategory(cat: string): string {
  const lower = cat.trim().toLowerCase();
  if (lower.includes('bitumen') || lower.includes('bitumin')) return 'bitumin';
  if (lower.includes('steel') || lower.includes('tmt')) return 'steel';
  if (lower.includes('cement')) return 'cement';
  if (lower.includes('diesel') || lower.includes('fuel')) return 'diesel';
  if (lower.includes('gitti') || lower.includes('aggregate')) return 'gitti';
  if (lower.includes('sand')) return 'sand';
  return lower;
}

function categoriesMatch(recordCategories: string[], allowedCategories: string[]): boolean {
  if (recordCategories.length === 0) return true;
  const allowedNorm = new Set(allowedCategories.map(normalizeCategory));
  return recordCategories.some((c) => {
    const norm = normalizeCategory(c);
    if (allowedNorm.has(norm)) return true;
    for (const a of allowedNorm) {
      if (norm.includes(a) || a.includes(norm)) return true;
    }
    return false;
  });
}

export function getEffectiveSiteScope(user: UserProfile): string[] | null {
  if (user.role === 'director') return null;
  if (user.role === 'site_engineer') {
    if (user.assigned_site_ids && user.assigned_site_ids.length > 0) {
      return user.assigned_site_ids;
    }
    if (user.site_id && user.site_id !== 'all') {
      return [user.site_id];
    }
  }
  return null;
}

export function getEffectiveMaterialScope(
  user: UserProfile,
  allUsers: UserProfile[]
): string[] | null {
  if (user.role === 'director') return null;
  if (user.role === 'purchase_head') {
    return user.assigned_materials && user.assigned_materials.length > 0
      ? user.assigned_materials
      : null;
  }
  if (user.role === 'purchaser') {
    // Under several heads: what they all buy between them, and no limit when one of them has none
    const heads = headsOf(user, allUsers);
    const theirs = materialsOfHeads(heads);
    if (theirs) return theirs;
    if (heads.length > 1) return null;
    if (user.assigned_materials && user.assigned_materials.length > 0) {
      return user.assigned_materials;
    }
  }
  return null;
}

/**
 * The materials a Purchase Head may raise a PO for: the ones on their account, else the ones the client's sheet gives
 * them by name. Null means no limit (every other role, and a head the sheet does not name and who chose none).
 */
export function getPOMaterialScope(user: UserProfile): string[] | null {
  if (user.role !== 'purchase_head') return null;
  if (user.assigned_materials && user.assigned_materials.length > 0) return user.assigned_materials;
  const fromSheet = materialTypesHeadedBy(user.name).map((t) => t.category);
  return fromSheet.length > 0 ? fromSheet : null;
}

/**
 * The Purchase Head an associate's own PO goes under when nothing else names one: of the heads they work under, the
 * one who buys all these materials, else the first.
 */
export function headForMaterials(user: UserProfile, users: readonly UserProfile[], materials: readonly (string | undefined)[]): UserProfile | undefined {
  const heads = headsOf(user, users);
  const named = materials.filter((m): m is string => Boolean(m && m !== 'Miscellaneous'));
  const buysAll = (head: UserProfile) => {
    const scope = getPOMaterialScope(head);
    return Boolean(scope) && named.every((m) => isCategoryInMaterials(m, scope!));
  };
  return (named.length > 0 ? heads.find(buysAll) : undefined) ?? heads[0];
}

/** The categories a requirement is for, from its summary, its category list and its lines. */
function requirementCategories(req: SiteRequirement): string[] {
  return [
    ...(req.categories || []),
    ...(req.item_category ? req.item_category.split(',').map((s) => s.trim()) : []),
    ...(req.items ? req.items.map((i) => i.category) : []),
  ].filter(Boolean);
}

/** Whether this user may raise a PO against the requirement: a Purchase Head only for their own materials. */
export function canCreatePOForRequirement(req: SiteRequirement, user: UserProfile): boolean {
  // A requirement sent to a person is that person's (and their associates') to order (Changes.pdf 1.1)
  const forPerson = isForPurchasePerson(req, user);
  if (forPerson !== undefined) return forPerson;
  const scope = getPOMaterialScope(user);
  if (!scope) return true;
  return requirementCategories(req).some((c) => isCategoryInMaterials(c, scope));
}

/** Whether this user may buy this in-house store category: a Purchase Head only within their own materials. */
export function canCreatePOForCategory(category: string, user: UserProfile): boolean {
  const scope = getPOMaterialScope(user);
  return !scope || isCategoryInMaterials(category, scope);
}

/** Roles that raise Purchase Orders. */
export function canCreatePO(role: UserRole): boolean {
  return role === 'purchaser' || role === 'purchase_head' || role === 'director';
}

export function isSiteVisibleToUser(siteId: string, user: UserProfile): boolean {
  const siteScope = getEffectiveSiteScope(user);
  if (!siteScope) return true;
  return siteScope.includes(siteId);
}

export function isRequirementVisibleToUser(
  req: SiteRequirement,
  user: UserProfile,
  allUsers: UserProfile[]
): boolean {
  if (user.role === 'director' || isViewOnly(user)) return true;
  if (!isSiteVisibleToUser(req.site_id, user)) return false;
  // T.D's own requirements go to whoever the Director named to approve them, whatever their materials
  if (user.approves_td_requirements && isTDOwnRequirement(req, [{ id: req.site_id, code: '', name: req.site_name }])) return true;
  const forPerson = isForPurchasePerson(req, user);
  if (forPerson !== undefined) return forPerson;

  const matScope = getEffectiveMaterialScope(user, allUsers);
  if (!matScope) return true;

  const reqCats = [
    ...(req.categories || []),
    ...(req.item_category ? req.item_category.split(',').map((s) => s.trim()) : []),
    ...(req.items ? req.items.map((i) => i.category) : []),
  ].filter(Boolean);

  return categoriesMatch(reqCats, matScope);
}

export function isPOVisibleToUser(
  po: PurchaseOrder,
  user: UserProfile,
  allUsers: UserProfile[]
): boolean {
  if (user.role === 'director' || isViewOnly(user)) return true;
  // A purchase for our own store is its maker's and its store keeper's, whatever its materials (Karan, 27 Dec)
  if (po.stock_store && (po.created_by_id === user.id || keepsStore(user, po.stock_store))) return true;
  if (!isSiteVisibleToUser(po.site_id, user)) return false;
  const forPerson = isForPurchasePerson(po, user);
  if (forPerson !== undefined) return forPerson;

  const matScope = getEffectiveMaterialScope(user, allUsers);
  if (!matScope) return true;

  const poCats = (po.items || [])
    .map((i) => i.category)
    .filter((c): c is string => Boolean(c));
  return categoriesMatch(poCats, matScope);
}

export function isGRNVisibleToUser(
  grn: GoodsReceiptNote,
  user: UserProfile,
  allUsers: UserProfile[],
  allPOs: PurchaseOrder[]
): boolean {
  if (user.role === 'director' || isViewOnly(user)) return true;
  if (!isSiteVisibleToUser(grn.site_id, user)) return false;

  const matScope = getEffectiveMaterialScope(user, allUsers);
  if (!matScope) return true;

  const linkedPO = allPOs.find((p) => p.id === grn.po_id);
  if (linkedPO) return isPOVisibleToUser(linkedPO, user, allUsers);
  return categoriesMatch([grn.item_name], matScope);
}

export function isChallanVisibleToUser(challan: Challan, user: UserProfile): boolean {
  if (user.role === 'director' || isViewOnly(user)) return true;
  const siteScope = getEffectiveSiteScope(user);
  if (!siteScope) return true;
  return siteScope.includes(challan.site_to_id);
}

export function isPaymentVisibleToUser(
  // A payment task, or an advance paid on a PO: by its site, and the materials of its PO
  payment: Pick<PaymentRecord, 'site_id'> & { po_id?: string },
  user: UserProfile,
  allUsers: UserProfile[],
  allPOs: PurchaseOrder[]
): boolean {
  if (user.role === 'director' || isViewOnly(user)) return true;
  // Site Engineers record receipts; payments are a purchase and accounts matter
  if (user.role === 'site_engineer') return false;
  if (!isSiteVisibleToUser(payment.site_id, user)) return false;

  // A bill or advance on a PO goes with its PO: one sent to another purchase person (T.D's diesel) is theirs, as on
  // the PO list and in the "Owed to creditors" tile, which left those bills out while the rows kept them (QA 1313)
  const linkedPO = allPOs.find((p) => p.id === payment.po_id);
  if (linkedPO) return isPOVisibleToUser(linkedPO, user, allUsers);
  return true;
}

/** The Site Engineer receives goods at site; every other role may record a dispatch. */
export function canDispatchChallan(role: UserRole): boolean {
  return role !== 'site_engineer' && !isViewOnlyRole(role);
}
