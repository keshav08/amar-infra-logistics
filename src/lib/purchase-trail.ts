import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, SiteRequirement } from '@/types';
import { deliveredValueOfPO, isCommittedPO, outstandingAmountOf, paidAmountOf, resolveMaterialCategory } from './finance';
import { poStage, requirementStage, type LifecycleRecords, type RequirementStage } from './lifecycle';
import { requirementDateOf } from './requirement-date';

/** One purchase from start to finish: a requirement and everything raised against it, or a PO raised without one. */
export interface PurchaseRow {
  /** The requirement id, or the PO id for a PO raised without a requirement (in-house store purchases). */
  id: string;
  requirement?: SiteRequirement;
  pos: PurchaseOrder[];
  siteId: string;
  siteName: string;
  /** The material the purchase is for; the first one when a requirement covers several. */
  material: string;
  materials: string[];
  raisedAt: string;
  stage: RequirementStage;
  vendorNames: string[];
  ordered: number;
  received: number;
  invoiced: number;
  paid: number;
  outstanding: number;
}

export interface PurchaseTotals {
  count: number;
  ordered: number;
  received: number;
  invoiced: number;
  paid: number;
  outstanding: number;
}

export interface PurchaseData {
  requirements: SiteRequirement[];
  pos: PurchaseOrder[];
  challans: Challan[];
  grns: GoodsReceiptNote[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  /** Goods sent back to vendors: what was received is shown net of them. */
  returns?: PurchaseReturn[];
}

function requirementMaterials(req: SiteRequirement): string[] {
  const named = [
    ...(req.categories || []),
    ...(req.items || []).map((it) => it.category),
    ...(req.item_category ? req.item_category.split(',') : []),
  ]
    .map((c) => c?.trim())
    .filter((c): c is string => Boolean(c));
  const materials = Array.from(new Set(named.map((c) => resolveMaterialCategory({ category: c, item_name: '' }))));
  return materials.length > 0 ? materials : ['Miscellaneous'];
}

function poMaterials(po: PurchaseOrder): string[] {
  const materials = Array.from(new Set(po.items.map((it) => resolveMaterialCategory(it))));
  return materials.length > 0 ? materials : ['Miscellaneous'];
}

/** Money figures for a set of POs: what was ordered, received, billed, paid and is still owed. */
function moneyFor(pos: PurchaseOrder[], data: PurchaseData) {
  const ids = new Set(pos.map((po) => po.id));
  const payments = data.payments.filter((p) => ids.has(p.po_id));
  return {
    ordered: pos.filter(isCommittedPO).reduce((sum, po) => sum + po.grand_total, 0),
    received: pos.reduce((sum, po) => sum + deliveredValueOfPO(po, data.grns, data.returns), 0),
    invoiced: data.invoices.filter((inv) => ids.has(inv.po_id)).reduce((sum, inv) => sum + inv.amount, 0),
    paid: payments.reduce((sum, p) => sum + paidAmountOf(p), 0),
    outstanding: payments.reduce((sum, p) => sum + outstandingAmountOf(p), 0),
  };
}

/** Every purchase, newest first: each requirement with its POs, then POs raised without a requirement. */
export function buildPurchaseRows(data: PurchaseData): PurchaseRow[] {
  const records: LifecycleRecords = data;
  const posByRequirement = new Map<string, PurchaseOrder[]>();
  data.pos.forEach((po) => {
    if (!po.requirement_id) return;
    posByRequirement.set(po.requirement_id, [...(posByRequirement.get(po.requirement_id) || []), po]);
  });

  const requirementRows: PurchaseRow[] = data.requirements.map((req) => {
    const pos = posByRequirement.get(req.id) || [];
    // The PO the requirement points to decides its stage; otherwise the latest one raised against it
    const mainPO = pos.find((po) => po.id === req.po_id) ?? [...pos].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const materials = requirementMaterials(req);
    return {
      id: req.id,
      requirement: req,
      pos,
      siteId: req.site_id,
      siteName: req.site_name,
      material: materials[0],
      materials,
      raisedAt: requirementDateOf(req), // the day it is for, which may be earlier than when it was entered
      stage: requirementStage(req, mainPO, records),
      vendorNames: Array.from(new Set(pos.map((po) => po.vendor_name))),
      ...moneyFor(pos, data),
    };
  });

  const requirementIds = new Set(data.requirements.map((r) => r.id));
  const standaloneRows: PurchaseRow[] = data.pos
    .filter((po) => !po.requirement_id || !requirementIds.has(po.requirement_id))
    .map((po) => {
      const materials = poMaterials(po);
      return {
        id: po.id,
        pos: [po],
        siteId: po.site_id,
        siteName: po.site_name,
        material: materials[0],
        materials,
        raisedAt: po.created_at,
        stage: poStage(po, records),
        vendorNames: [po.vendor_name],
        ...moneyFor([po], data),
      };
    });

  return [...requirementRows, ...standaloneRows].sort((a, b) => b.raisedAt.localeCompare(a.raisedAt));
}

export function totalsOf(rows: PurchaseRow[]): PurchaseTotals {
  return rows.reduce<PurchaseTotals>(
    (t, r) => ({
      count: t.count + 1,
      ordered: t.ordered + r.ordered,
      received: t.received + r.received,
      invoiced: t.invoiced + r.invoiced,
      paid: t.paid + r.paid,
      outstanding: t.outstanding + r.outstanding,
    }),
    { count: 0, ordered: 0, received: 0, invoiced: 0, paid: 0, outstanding: 0 }
  );
}

export interface PurchaseGroup {
  key: string;
  label: string;
  rows: PurchaseRow[];
  totals: PurchaseTotals;
}

/** Purchases grouped by site or by material, largest order value first. */
export function groupPurchaseRows(rows: PurchaseRow[], by: 'site' | 'material'): PurchaseGroup[] {
  const groups = new Map<string, PurchaseGroup>();
  rows.forEach((row) => {
    const key = by === 'site' ? row.siteId : row.material;
    const label = by === 'site' ? row.siteName : row.material;
    const group = groups.get(key) ?? { key, label, rows: [], totals: totalsOf([]) };
    group.rows.push(row);
    groups.set(key, group);
  });
  return Array.from(groups.values())
    .map((g) => ({ ...g, totals: totalsOf(g.rows) }))
    .sort((a, b) => b.totals.ordered - a.totals.ordered || a.label.localeCompare(b.label));
}

export interface PurchaseFilter {
  siteId: string;
  material: string;
  stage: string;
  search: string;
}

export function filterPurchaseRows(rows: PurchaseRow[], filter: PurchaseFilter): PurchaseRow[] {
  const query = filter.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter.siteId !== 'all' && row.siteId !== filter.siteId) return false;
    if (filter.material !== 'all' && !row.materials.includes(filter.material)) return false;
    if (filter.stage !== 'all' && row.stage !== filter.stage) return false;
    if (!query) return true;
    const haystack = [
      row.id,
      row.siteName,
      ...row.materials,
      ...row.vendorNames,
      ...row.pos.map((po) => po.po_number),
      ...row.pos.flatMap((po) => po.items.map((it) => it.item_name)),
      row.requirement?.requested_by_name,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}
