import type { UserProfile } from '@/types';
import { getPOMaterialScope } from './access-scope';
import { materialTypeFor } from './material-types';
import { isTransportAccount } from './transport-dept';

type Account = Partial<Pick<UserProfile, 'name' | 'assigned_materials' | 'transport_department' | 'mess_store' | 'may_issue_from_stock'>> & Pick<UserProfile, 'id' | 'role'>;

/**
 * An account that buys diesel (and petrol, bio-diesel) and nothing else: Arvind Sir, by the materials on the account
 * or, with none chosen, the client's sheet; and an associate given only diesel. It sees Requirement, PO, Invoice and
 * Payment, and is never asked about a challan (Karan, 25 Dec). An account that also keeps a store is not one.
 */
export function buysOnlyDiesel(user: Account | undefined | null): boolean {
  if (!user || (user.role !== 'purchase_head' && user.role !== 'purchaser')) return false;
  if (isTransportAccount(user) || user.mess_store || user.may_issue_from_stock) return false;
  const materials = user.role === 'purchase_head' ? getPOMaterialScope({ name: '', ...user } as UserProfile) : user.assigned_materials;
  return Boolean(materials?.length) && materials!.every((m) => materialTypeFor(m)?.category === 'Diesel' || /\bdiesel\b/i.test(m));
}
