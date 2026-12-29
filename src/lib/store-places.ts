import type { PurchaseOrder, SiteMaster } from '@/types';
import { isStoreId, STORES, type StoreId } from './head-office-stock';

/**
 * What is bought for our own store shows as "For store (Mess)", not as Head Office, so it does not read as if Head
 * Office used it all (Karan, 28 Dec). Such a PO is still saved under the Head Office site, or Transport Dept's: only
 * what is shown and added up changes, here, before the lists and totals are made. A PO that names no store stays at its site.
 */
const PLACES: Record<StoreId, SiteMaster> = Object.fromEntries(
  STORES.map((store) => [
    store,
    {
      id: `store:${store}`, code: `STORE ${store.toUpperCase()}`, name: `For store (${store})`, state: '', address: 'Our own store', incharge_name: '', incharge_phone: '',
      allocated_budget: 0, spent_amount: 0, active: true, approval_status: 'Approved',
    } satisfies SiteMaster,
  ])
) as Record<StoreId, SiteMaster>;
const PLACE_IDS = new Set(Object.values(PLACES).map((p) => p.id));

/** Whether a "site" in these lists is one of our stores. */
export const isStorePlace = (siteId: string): boolean => PLACE_IDS.has(siteId);

type Order = Pick<PurchaseOrder, 'id' | 'site_id' | 'site_name'> & Partial<Pick<PurchaseOrder, 'stock_store'>>;
const placeOf = (po: Partial<Pick<PurchaseOrder, 'stock_store'>> | undefined) => (isStoreId(po?.stock_store) ? PLACES[po.stock_store] : undefined);

/** Where a PO's goods go, as a list names it. */
export const poPlaceName = (po: Partial<Pick<PurchaseOrder, 'stock_store'>> & { site_name: string }): string => placeOf(po)?.name ?? po.site_name;

/** The same for a receipt, bill or payment, by its PO. */
export const placeNameOf = (record: { po_id?: string; site_name?: string }, poById: ReadonlyMap<string, Partial<Pick<PurchaseOrder, 'stock_store'>>>): string =>
  placeOf(record.po_id ? poById.get(record.po_id) : undefined)?.name ?? record.site_name ?? '';

const RECORDS = ['grns', 'invoices', 'payments', 'advances', 'returns', 'creditNotes'] as const;
type OfPO = { po_id?: string; site_id?: string; site_name?: string };

/**
 * The records with each store purchase, and what came, was billed and was paid on it, at its store; the stores in use
 * join the sites. Copies, for reading only: the saved records keep their site.
 */
export function atStorePlaces<T extends { pos: readonly Order[]; sites?: readonly SiteMaster[] } & Partial<Record<(typeof RECORDS)[number], readonly OfPO[]>>>(data: T): T {
  const placeByPO = new Map(data.pos.flatMap((po) => { const place = placeOf(po); return place ? [[po.id, place] as const] : []; }));
  if (placeByPO.size === 0) return data;
  const moved = <R extends OfPO>(record: R, place: SiteMaster | undefined): R => (place ? { ...record, site_id: place.id, site_name: place.name } : record);
  const out = { ...data, pos: data.pos.map((po) => moved(po, placeByPO.get(po.id))) } as T;
  for (const key of RECORDS) {
    const records = data[key];
    if (records) Object.assign(out, { [key]: records.map((r) => moved(r, placeByPO.get(r.po_id ?? ''))) });
  }
  if (data.sites) Object.assign(out, { sites: [...data.sites, ...new Set(placeByPO.values())] });
  return out;
}
