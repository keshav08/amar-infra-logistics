import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, SiteRequirement, UserProfile } from '@/types';
import {
  canCreatePO,
  canCreatePOForCategory,
  canCreatePOForRequirement,
  isChallanVisibleToUser,
  isPOVisibleToUser,
  isPaymentVisibleToUser,
  isRequirementVisibleToUser,
} from './access-scope';
import { isChallanPO, poDeliveryMatrix } from './finance';
import { invoiceQueueFor } from './invoice-queue';

export interface TabBadges {
  requirements: number;
  pos: number;
  challan: number;
  grn: number;
  invoice: number;
  payments: number;
}

interface BadgeData {
  requirements: SiteRequirement[];
  pos: PurchaseOrder[];
  challans: Challan[];
  payments: PaymentRecord[];
  users: UserProfile[];
  /** Receipts so far: what is still to arrive on a PO without a challan. */
  grns?: Pick<GoodsReceiptNote, 'id' | 'po_id' | 'item_name' | 'unit' | 'qty_received' | 'created_at'>[];
  /** Invoices logged and goods sent back: what is left to invoice on a received PO. */
  invoices?: Pick<Invoice, 'po_id' | 'amount'>[];
  returns?: Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'>[];
}

/**
 * What each tab's badge counts: the items waiting for this particular user to act, within the sites and
 * materials they are responsible for.
 */
export function getTabBadges(user: UserProfile, data: BadgeData): TabBadges {
  const visibleRequirements = data.requirements.filter((req) => isRequirementVisibleToUser(req, user, data.users));

  // Requirements: the head decides, the associate raises the PO, the engineer answers a query
  const requirementStatusWanted: Record<string, (req: SiteRequirement) => boolean> = {
    purchase_head: (req) => req.status === 'Submitted',
    director: (req) => req.status === 'Submitted',
    purchaser: (req) => req.status === 'Approved' && !req.po_id,
    site_engineer: (req) => req.status === 'Query',
  };
  const wantsRequirement = requirementStatusWanted[user.role] ?? (() => false);

  // Challan tab: issued POs that take challans (not marked "Challan not required") with quantity left to dispatch
  const canDispatch = user.role !== 'site_engineer';
  const challan = canDispatch
    ? data.pos
        .filter((po) => isChallanPO(po) && isPOVisibleToUser(po, user, data.users))
        .filter((po) => poDeliveryMatrix(po, data.challans, []).some((row) => row.outstandingToSend > 0)).length
    : 0;

  // GRN tab: challans dispatched to this user's sites, and POs without a challan whose material is still to arrive
  const canReceive = user.role === 'site_engineer' || user.role === 'director';
  const grn = canReceive
    ? data.challans.filter((c) => c.status === 'Dispatched' && isChallanVisibleToUser(c, user)).length +
      data.pos.filter(
        (po) =>
          po.challan_required === false &&
          !po.is_inhouse_store &&
          (po.status === 'Issued' || po.status === 'Partially Received') &&
          isPOVisibleToUser(po, user, data.users) &&
          poDeliveryMatrix(po, data.challans, data.grns ?? []).some((row) => row.received < row.ordered)
      ).length
    : 0;

  // Invoice tab: received POs still waiting for the vendor's invoice, for the purchase team who log invoices
  const invoice =
    user.role === 'purchase_head' || user.role === 'purchaser'
      ? invoiceQueueFor(user, data.users, data.pos, {
          grns: data.grns ?? [],
          invoices: data.invoices ?? [],
          returns: data.returns ?? [],
        }).length
      : 0;

  const payments = data.payments.filter(
    (p) => (p.status === 'Pending' || p.status === 'Approved') && isPaymentVisibleToUser(p, user, data.users, data.pos)
  ).length;

  // POs tab: approved requirements this user can order (the tab's "PO pending" list), and POs waiting for their approval
  const toOrder = canCreatePO(user.role)
    ? visibleRequirements.filter((req) => req.status === 'Approved' && !req.po_id && canCreatePOForRequirement(req, user)).length
    : 0;
  const toApprove =
    user.role === 'director' || user.role === 'purchase_head'
      ? data.pos.filter(
          (po) =>
            po.status === 'Pending Approval' &&
            isPOVisibleToUser(po, user, data.users) &&
            (user.role === 'director' || po.items.some((item) => canCreatePOForCategory(item.category || item.item_name, user)))
        ).length
      : 0;

  return {
    requirements: visibleRequirements.filter(wantsRequirement).length,
    pos: toOrder + toApprove,
    challan,
    grn,
    invoice,
    payments,
  };
}
