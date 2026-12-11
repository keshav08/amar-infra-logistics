import type { AdvancePaymentRecord, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, UserProfile, VendorCreditNote } from '@/types';
import { isPOVisibleToUser, isSiteVisibleToUser } from './access-scope';
import { creditorsLedger, type CreditorsLedger } from './finance';

interface CreditorRecords {
  pos: PurchaseOrder[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  /** Goods sent back: what a vendor owes back after its bills were paid shows against it. */
  returns?: PurchaseReturn[];
  /** Advances: one approved and still to pay is owed (client 11 Dec, item 1). */
  advances?: AdvancePaymentRecord[];
  /** Vendors' credit notes: one bigger than what was left on its bill leaves the vendor owing us (item 11). */
  creditNotes?: VendorCreditNote[];
}

/** What the business owes its vendors: every invoice less what settled it. The Owner dashboard and Creditors tab. */
export function creditorsForOwner({ pos, invoices, payments, returns, advances, creditNotes }: CreditorRecords): CreditorsLedger {
  return creditorsLedger({ pos, invoices, payments, returns, advances, creditNotes });
}

/**
 * The same figure on the Payments screen, over the POs this user may see (and the site picked, if any). For the
 * Director with every site it is the Owner dashboard's figure exactly.
 */
export function creditorsVisibleTo(
  user: UserProfile,
  allUsers: UserProfile[],
  { pos, invoices, payments, returns = [], advances = [], creditNotes = [] }: CreditorRecords,
  siteId?: string
): CreditorsLedger {
  const poIds = new Set(
    pos
      .filter((po) => (!siteId || siteId === 'all' || po.site_id === siteId) && isPOVisibleToUser(po, user, allUsers))
      .map((po) => po.id)
  );
  // A paid row kept from a deleted chain has no PO any more: it counts by its site (QA 1112, J5)
  const keptFromDeletedChain = (p: PaymentRecord) =>
    Boolean(p.chain_deleted) && (!siteId || siteId === 'all' || p.site_id === siteId) && (user.role === 'director' || isSiteVisibleToUser(p.site_id, user));
  return creditorsLedger({
    pos,
    invoices: invoices.filter((inv) => poIds.has(inv.po_id)),
    payments: payments.filter((p) => poIds.has(p.po_id) || keptFromDeletedChain(p)),
    returns: returns.filter((r) => poIds.has(r.po_id)),
    advances: advances.filter((a) => a.po_id && poIds.has(a.po_id)),
    creditNotes: creditNotes.filter((n) => poIds.has(n.po_id)),
  });
}
