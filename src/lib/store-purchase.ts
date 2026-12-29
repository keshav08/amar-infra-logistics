import type { ItemMaster, POLineItem, PurchaseOrder, SiteMaster, UserProfile } from '@/types';
import { formatQty } from './amounts';
import { getPOMaterialScope, headForMaterials } from './access-scope';
import { headsOf } from './purchase-team';
import { HEAD_OFFICE_SITE_ID, STORE_SHORT, headOfficeSiteIds, isStoreId, stockItemKey, type StoreId } from './head-office-stock';
import { isCategoryInMaterials, materialTypeLabel } from './material-types';
import { TD_PERSON, isTransportAccount, isTransportSite, keepsStore } from './transport-dept';

/**
 * "Purchase for Store" (Karan, 27 Dec): goods bought only to be kept in our own store, which no site has asked for.
 * Its PO names the store (stock_store) and the store's incharge in place of a site's, carries no requirement and no
 * challan, and is issued only once a Director approves it (Sunny, 27 Dec). A Director's own is issued straight away.
 */

/** The stores in the order the form lists them. */
export const PURCHASE_STORES: readonly StoreId[] = ['Main', 'Mess', 'T.D'];

/** Who keeps each store, as its stock list is named (Karan, 26 Dec evening). T.D's is not known yet: the form asks. */
const STORE_KEEPER: Record<StoreId, string> = { Main: 'Piyush Sir', Mess: 'Anay Sir', 'T.D': '' };

type StorePO = Pick<PurchaseOrder, 'stock_store'>;

export const isStorePurchase = (po: StorePO | undefined | null): boolean => isStoreId(po?.stock_store);

/** "Main store", or '' for a PO that is not a store purchase. */
export const storeNameOf = (po: StorePO): string => (isStoreId(po.stock_store) ? STORE_SHORT[po.stock_store] : '');

/** Where a PO's goods go, for lists and messages: the store by name, else its site. */
export const poDestination = (po: StorePO & Pick<PurchaseOrder, 'site_name'>): string => storeNameOf(po) || po.site_name;

/** "Anay Sir (98...)", or the name alone while no mobile is known. */
export const inchargeText = (po: Pick<PurchaseOrder, 'site_incharge_name' | 'site_incharge_mobile'>): string =>
  po.site_incharge_mobile ? `${po.site_incharge_name} (${po.site_incharge_mobile})` : po.site_incharge_name;

/** The site a store's PO is kept under: T.D's is Transport Dept, the others' Head Office. The store is not a site itself. */
export function siteOfStore<T extends Pick<SiteMaster, 'id' | 'code' | 'name'>>(store: StoreId, sites: readonly T[]): T | undefined {
  const hoIds = headOfficeSiteIds([...sites]);
  const headOffice = sites.find((s) => s.id === HEAD_OFFICE_SITE_ID) ?? sites.find((s) => hoIds.has(s.id) && !isTransportSite(s.id, sites));
  return store === 'T.D' ? (sites.find((s) => isTransportSite(s.id, sites)) ?? headOffice) : headOffice;
}

/** "50 Kg KHANDA RICE, 5 Kg HALDI and 3 more", for a notice. */
export function itemsText(po: Pick<PurchaseOrder, 'items'>): string {
  const names = po.items.slice(0, 3).map((l) => `${formatQty(l.quantity)} ${l.unit} ${l.item_name}`);
  return `${names.join(', ')}${po.items.length > 3 ? ` and ${po.items.length - 3} more` : ''}`;
}

export interface StoreDelivery {
  incharge: string;
  mobile: string;
  address: string;
}

/**
 * The incharge and the address a new PO for a store starts with: those of the store's last PO, so a correction is typed
 * once; else the store's keeper and its site's address.
 */
export function storeDelivery(
  store: StoreId,
  data: { pos: readonly PurchaseOrder[]; users: readonly UserProfile[]; sites: readonly SiteMaster[] }
): StoreDelivery {
  const last = data.pos
    .filter((po) => po.stock_store === store)
    .reduce<PurchaseOrder | undefined>((latest, po) => (!latest || po.created_at > latest.created_at ? po : latest), undefined);
  if (last) return { incharge: last.site_incharge_name, mobile: last.site_incharge_mobile, address: last.site_address };
  const keepers = data.users.filter((u) => (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at && keepsStore(u, store));
  const known = STORE_KEEPER[store];
  const firstWord = known.split(' ')[0].toLowerCase();
  // Several accounts can issue from one store: only the named keeper's, or the only one there is, fills the box
  const keeper = (known ? keepers.find((u) => u.name.toLowerCase().startsWith(firstWord)) : undefined) ?? (!known && keepers.length === 1 ? keepers[0] : undefined);
  return { incharge: keeper?.name ?? known, mobile: keeper?.phone ?? '', address: siteOfStore(store, data.sites)?.address ?? '' };
}

/**
 * The material of an item typed straight in: the item list's, when the item is on it; else Mess Item for the mess and
 * Miscellaneous for the rest, as nobody picks a material on this form.
 */
export function storeItemMaterial(name: string, store: StoreId, items: readonly Pick<ItemMaster, 'name' | 'category' | 'is_active'>[]): string {
  const key = stockItemKey(name);
  const listed = key ? items.find((it) => it.is_active !== false && stockItemKey(it.name) === key) : undefined;
  return listed?.category || (store === 'Mess' ? 'Mess Item' : 'Miscellaneous');
}

/** The typed lines, each with its material. */
export const withStoreMaterials = (lines: readonly POLineItem[], store: StoreId, items: Parameters<typeof storeItemMaterial>[2]): POLineItem[] =>
  lines.map((line) => ({ ...line, category: storeItemMaterial(line.item_name, store, items) }));

/**
 * Why this account may not buy these lines for the store, or null: a Purchase Head buys their own materials, as on
 * every PO, and whoever keeps a store buys anything for it. An item on no list is anybody's.
 */
export function storeMaterialProblem(lines: readonly Pick<POLineItem, 'item_name' | 'category'>[], store: StoreId, user: UserProfile): string | null {
  const scope = getPOMaterialScope(user);
  if (!scope || keepsStore(user, store)) return null;
  const other = lines.find((l) => l.category && l.category !== 'Miscellaneous' && !isCategoryInMaterials(l.category, scope));
  return other ? `${other.item_name.trim()} is ${materialTypeLabel(other.category!)}, which is not one of your materials.` : null;
}

/**
 * The purchase person a store PO goes to: the head who raises it, or whose associate does; the Transport Department for a
 * T.D account. Nobody for a Director, or an associate of no head: the materials then decide, as on any PO. An associate
 * of several heads picks one (`pickedId`); until then it is the one who buys these materials.
 */
export function storeBuyer(user: UserProfile, users: readonly UserProfile[], materials: readonly (string | undefined)[] = [], pickedId?: string): Pick<UserProfile, 'id' | 'name'> | undefined {
  if (isTransportAccount(user)) return TD_PERSON;
  if (user.role === 'purchase_head') return user;
  if (user.role !== 'purchaser') return undefined;
  return headsOf(user, users).find((h) => h.id === pickedId) ?? headForMaterials(user, users, materials);
}

/** The unit an item is kept in: as in the store's stock, else the item list's ("Unit" there means none was set). */
export function storeItemUnit(
  name: string,
  stock: readonly { item: string; unit: string }[],
  items: readonly Pick<ItemMaster, 'name' | 'default_unit' | 'is_active'>[]
): string | undefined {
  const key = stockItemKey(name);
  if (!key) return undefined;
  const unit = stock.find((s) => stockItemKey(s.item) === key)?.unit || items.find((it) => it.is_active !== false && stockItemKey(it.name) === key)?.default_unit;
  return unit && unit.trim().toLowerCase() !== 'unit' ? unit : undefined;
}
