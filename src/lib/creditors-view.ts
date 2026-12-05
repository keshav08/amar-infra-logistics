import type { Invoice, PaymentRecord, PurchaseOrder, UserProfile } from '@/types';
import { isPOVisibleToUser } from './access-scope';
import { creditorsLedger, type CreditorsLedger } from './finance';

interface CreditorRecords {
  pos: PurchaseOrder[];
  invoices: Invoice[];
  payments: PaymentRecord[];
}

/** What the business owes its vendors: every invoice less what settled it. The Owner dashboard and Creditors tab. */
export function creditorsForOwner({ pos, invoices, payments }: CreditorRecords): CreditorsLedger {
  return creditorsLedger({ pos, invoices, payments });
}

/**
 * The same figure on the Payments screen, over the POs this user may see (and the site picked, if any). For the
 * Director with every site it is the Owner dashboard's figure exactly.
 */
export function creditorsVisibleTo(
  user: UserProfile,
  allUsers: UserProfile[],
  { pos, invoices, payments }: CreditorRecords,
  siteId?: string
): CreditorsLedger {
  const poIds = new Set(
    pos
      .filter((po) => (!siteId || siteId === 'all' || po.site_id === siteId) && isPOVisibleToUser(po, user, allUsers))
      .map((po) => po.id)
  );
  return creditorsLedger({
    pos,
    invoices: invoices.filter((inv) => poIds.has(inv.po_id)),
    payments: payments.filter((p) => poIds.has(p.po_id)),
  });
}
