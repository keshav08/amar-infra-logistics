import type { PurchaseOrder, SiteMaster, UserProfile } from '@/types';
import { canCreatePOForCategory } from './access-scope';
import { HEAD_OFFICE_SITE_ID, STORE_SHORT, headOfficeSiteIds, type StoreId } from './head-office-stock';
import { SHEET_HEADS } from './item-heads';
import { INHOUSE_STORE_CATEGORIES } from './inhouse-store';
import { materialTypeFor } from './material-types';
import { sortAZ } from './sort-az';
import { keepsStore } from './stock-rights';
import { isTransportSite } from './transport-dept';

/**
 * "Purchase for Store" (Karan's voice note, 27 Dec): goods bought to be kept in our own store, with no site and no
 * requirement behind them. The buyer picks the store; its in-charge stands where the site's in-charge does.
 */

/** Where a store purchase is delivered: Head Office, which holds every store (never Transport Dept's own site). */
export function storePurchaseSite(sites: readonly SiteMaster[]): Pick<SiteMaster, 'id' | 'name' | 'address'> {
  const hoIds = headOfficeSiteIds([...sites]);
  return sites.find((s) => hoIds.has(s.id) && !isTransportSite(s.id, sites)) ?? { id: HEAD_OFFICE_SITE_ID, name: 'Head Office', address: '' };
}

/** The place as lists and the printed PO name it: "Head Office (Mess store)". */
export const storePlaceName = (store: StoreId, siteName: string): string => `${siteName} (${STORE_SHORT[store]})`;

/** The accounts that keep a store, A to Z: offered as its in-charge. */
export function storeKeepers(store: StoreId, users: readonly UserProfile[]): UserProfile[] {
  return sortAZ(users.filter((u) => (u.account_status ?? 'Approved') === 'Approved' && !u.deleted_at && keepsStore(store, u)), (u) => u.name);
}

/**
 * The in-charge filled in for a store: its one keeper, else whoever the last PO for that store named. Empty when
 * neither says, so the buyer types it: nobody is guessed.
 */
export function storeIncharge(
  store: StoreId,
  users: readonly UserProfile[],
  pos: readonly Pick<PurchaseOrder, 'stock_store' | 'site_incharge_name' | 'site_incharge_mobile' | 'created_at'>[]
): { name: string; mobile: string } {
  const keepers = storeKeepers(store, users);
  if (keepers.length === 1) return { name: keepers[0].name, mobile: keepers[0].phone ?? '' };
  const last = pos.filter((p) => p.stock_store === store).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return { name: last?.site_incharge_name ?? '', mobile: last?.site_incharge_mobile ?? '' };
}

/** The materials an account may buy for a store: every one, or for a Purchase Head with materials set, theirs. */
export function storeMaterialChoices(user: UserProfile): { value: string; label: string }[] {
  // The store categories the sheet has under another name ("Shuttering Plates") stay as they are
  const more = [...INHOUSE_STORE_CATEGORIES, 'Miscellaneous'].filter((c) => !SHEET_HEADS.some((h) => h.value === c));
  const all = [...SHEET_HEADS, ...more.map((c) => ({ value: c, label: c }))];
  return sortAZ(all.filter((c) => canCreatePOForCategory(c.value, user)), (c) => c.label);
}

/** The material a store starts with: the mess buys mess items; the others are picked. */
export function storeStartMaterial(store: StoreId | '', choices: readonly { value: string }[]): string {
  if (choices.length === 1) return choices[0].value;
  return store === 'Mess' ? (choices.find((c) => materialTypeFor(c.value)?.category === 'Mess Item')?.value ?? '') : '';
}
