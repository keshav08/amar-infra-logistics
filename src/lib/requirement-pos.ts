import type { PurchaseOrder, SiteRequirement } from '@/types';

/**
 * Every PO issued against a requirement, in the order issued (Changes.pdf 2.1: a PO per party). Older records link
 * the PO by po_id only, newer ones list them all in po_ids; a PO names its requirement either way.
 */
export function posOfRequirement<T extends Pick<PurchaseOrder, 'id' | 'requirement_id' | 'created_at'>>(
  req: Pick<SiteRequirement, 'id' | 'po_id' | 'po_ids'>,
  pos: readonly T[]
): T[] {
  const linked = new Set([...(req.po_ids ?? []), ...(req.po_id ? [req.po_id] : [])]);
  return pos
    .filter((po) => po.requirement_id === req.id || linked.has(po.id))
    .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id));
}
