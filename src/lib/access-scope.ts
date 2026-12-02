import {
  UserProfile,
  SiteRequirement,
  PurchaseOrder,
  GoodsReceiptNote,
  Challan,
  PaymentRecord,
  UserRole,
} from '@/types';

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
    if (user.reports_to_head_id) {
      const head = allUsers.find((u) => u.id === user.reports_to_head_id);
      if (head?.assigned_materials && head.assigned_materials.length > 0) {
        return head.assigned_materials;
      }
    }
    if (user.assigned_materials && user.assigned_materials.length > 0) {
      return user.assigned_materials;
    }
  }
  return null;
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
  if (user.role === 'director') return true;
  if (!isSiteVisibleToUser(req.site_id, user)) return false;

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
  if (user.role === 'director') return true;
  if (!isSiteVisibleToUser(po.site_id, user)) return false;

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
  if (user.role === 'director') return true;
  if (!isSiteVisibleToUser(grn.site_id, user)) return false;

  const matScope = getEffectiveMaterialScope(user, allUsers);
  if (!matScope) return true;

  const linkedPO = allPOs.find((p) => p.id === grn.po_id);
  if (linkedPO) return isPOVisibleToUser(linkedPO, user, allUsers);
  return categoriesMatch([grn.item_name], matScope);
}

export function isChallanVisibleToUser(challan: Challan, user: UserProfile): boolean {
  if (user.role === 'director') return true;
  const siteScope = getEffectiveSiteScope(user);
  if (!siteScope) return true;
  return siteScope.includes(challan.site_to_id);
}

export function isPaymentVisibleToUser(
  payment: PaymentRecord,
  user: UserProfile,
  allUsers: UserProfile[],
  allPOs: PurchaseOrder[]
): boolean {
  if (user.role === 'director') return true;
  // Site Engineers record receipts; payments are a purchase and accounts matter
  if (user.role === 'site_engineer') return false;
  if (!isSiteVisibleToUser(payment.site_id, user)) return false;

  const matScope = getEffectiveMaterialScope(user, allUsers);
  if (!matScope) return true;

  const linkedPO = allPOs.find((p) => p.id === payment.po_id);
  if (linkedPO) return isPOVisibleToUser(linkedPO, user, allUsers);
  return true;
}

/** The Site Engineer receives goods at site; every other role may record a dispatch. */
export function canDispatchChallan(role: UserRole): boolean {
  return role !== 'site_engineer';
}
