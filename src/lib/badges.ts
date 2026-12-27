import type { AdvancePaymentRecord, Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, PurchaseReturn, SiteRequirement, UserProfile } from '@/types';
import {
  canCreatePO,
  canCreatePOForCategory,
  canCreatePOForRequirement,
  isChallanVisibleToUser,
  isPOVisibleToUser,
  isPaymentVisibleToUser,
  isRequirementVisibleToUser,
} from './access-scope';
import { awaitsPaymentApproval, awaitsPaymentRelease, isChallanPO, poDeliveryMatrix } from './finance';
import { isDirectBillPO } from './diesel-po';
import { subtractQty, sumQty } from './amounts';
import { groupChallans } from './challan-group';
import { invoiceQueueFor } from './invoice-queue';
import { directorIsTold, type DirectorNotice } from './notice-routing';
import { isTDRequirement, isTransportAccount, isTransportSite } from './transport-dept';
import { awaitsOrder } from './stock-issue';

/** A counter's text: the true number up to 99, then 99+. */
export function badgeText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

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
  grns?: (Pick<GoodsReceiptNote, 'id' | 'po_id' | 'item_name' | 'unit' | 'qty_received' | 'created_at'> & Partial<Pick<GoodsReceiptNote, 'po_line_id' | 'kept_from_challan_id'>>)[];
  /** Invoices logged and goods sent back: what is left to invoice on a received PO. */
  invoices?: Pick<Invoice, 'po_id' | 'amount'>[];
  returns?: Pick<PurchaseReturn, 'po_id' | 'debit_note_amount'>[];
  /** Advances on POs: the Director approves those asked for, the purchase team pays those approved. */
  advances?: Pick<AdvancePaymentRecord, 'po_id' | 'status'>[];
  /** How many receipts wait for this user to verify, as one of the two people the Director named (Sunny, 22 Dec). */
  toVerify?: number;
}

/**
 * Deliveries waiting to be received at the sites this user sees: challans on their way (a merged challan once) and POs
 * without a challan whose material is still to arrive, the same as the GRN tab lists. The site and the owner count the
 * same deliveries, so the owner's number is the sites' numbers together (Karan, 7 Dec).
 */
export function deliveriesToReceive(user: UserProfile, data: Pick<BadgeData, 'pos' | 'challans' | 'grns' | 'users'>): number {
  // T.D receives at Transport Dept only (case 4)
  const receivesAt = (siteId: string) => !isTransportAccount(user) || isTransportSite(siteId);
  const onTheWay = data.challans.filter((c) => c.status === 'Dispatched' && isChallanVisibleToUser(c, user) && receivesAt(c.site_to_id));
  const direct = data.pos.filter(
    (po) =>
      po.challan_required === false &&
      receivesAt(po.site_id) &&
      !po.is_inhouse_store &&
      !isDirectBillPO(po, data.challans) &&
      (po.status === 'Issued' || po.status === 'Partially Received') &&
      isPOVisibleToUser(po, user, data.users) &&
      // What the site said will not come is no longer waited for
      poDeliveryMatrix(po, data.challans, data.grns ?? []).some((row) => subtractQty(row.ordered, sumQty([row.received, row.closedShort])) > 0)
  );
  return groupChallans(onTheWay).length + direct.length;
}

/**
 * What each tab's badge counts: only the items waiting for this particular user to act on now, within the sites and
 * materials they are responsible for. Items others act on (a payment still waiting for its invoice, a requirement the
 * Purchase Head decides) are in the lists but not in the count.
 */
export function getTabBadges(
  user: UserProfile,
  data: BadgeData,
  directorRouting?: Record<DirectorNotice, boolean>
): TabBadges {
  const visibleRequirements = data.requirements.filter((req) => isRequirementVisibleToUser(req, user, data.users));
  // Still waiting for a PO: a requirement for T.D until it is served from stock, on POs or both (T.D note, case 3)
  const waitsForPO = (req: SiteRequirement) =>
    awaitsOrder(req, isTDRequirement(req, data.users, [{ id: req.site_id, code: '', name: req.site_name }]), { challans: data.challans, pos: data.pos });
  const isPurchaseTeam = user.role === 'purchase_head' || user.role === 'purchaser';

  // Requirements: the head decides, the associate raises the PO, the engineer answers a query. The Director sees
  // every requirement, but decides one only where the notice table routes new requirements to them.
  const requirementStatusWanted: Record<string, (req: SiteRequirement) => boolean> = {
    purchase_head: (req) => req.status === 'Submitted',
    director: (req) => req.status === 'Submitted' && directorIsTold('newRequirement', directorRouting),
    purchaser: (req) => waitsForPO(req),
    site_engineer: (req) => req.status === 'Query',
  };
  const wantsRequirement = requirementStatusWanted[user.role] ?? (() => false);

  // Challan tab: issued POs that take challans (not marked "Challan not required") with quantity left to dispatch,
  // for the purchase team who follow dispatches up
  const challan = isPurchaseTeam
    ? data.pos
        .filter((po) => isChallanPO(po) && !isDirectBillPO(po, data.challans) && isPOVisibleToUser(po, user, data.users))
        .filter((po) => poDeliveryMatrix(po, data.challans, (data.grns ?? []).filter((g) => g.kept_from_challan_id)).some((row) => row.outstandingToSend > 0)).length
    : 0;

  // GRN tab: the deliveries still to receive, for whoever receives them. Anyone else counts the receipts they are to
  // verify; for the Director those are named on the tab itself, so the count stays the sites' own
  const canReceive = user.role === 'site_engineer' || user.role === 'director' || isTransportAccount(user);
  const grn = canReceive ? deliveriesToReceive(user, data) : (data.toVerify ?? 0);

  // Invoice tab: received POs still waiting for the vendor's invoice, for the purchase team who log invoices
  const invoice = isPurchaseTeam
      ? invoiceQueueFor(user, data.users, data.pos, {
          grns: data.grns ?? [],
          invoices: data.invoices ?? [],
          returns: data.returns ?? [],
          challans: data.challans,
        }).length
      : 0;

  // Payments: nothing until the vendor's invoice is in. Then the Director approves, and the purchase team releases.
  const paymentWanted =
    user.role === 'director' ? awaitsPaymentApproval : isPurchaseTeam ? awaitsPaymentRelease : () => false;
  const payments = data.payments.filter(
    (p) => paymentWanted(p) && isPaymentVisibleToUser(p, user, data.users, data.pos)
  ).length;

  // POs tab: approved requirements this user can order (the tab's "PO pending" list), and POs waiting for their approval
  const toOrder = isPurchaseTeam && canCreatePO(user.role)
    ? visibleRequirements.filter((req) => waitsForPO(req) && canCreatePOForRequirement(req, user)).length
    : 0;
  const toApprove =
    user.role === 'director' || user.role === 'purchase_head'
      ? data.pos.filter(
          (po) =>
            po.status === 'Pending Approval' &&
            isPOVisibleToUser(po, user, data.users) &&
            (user.role === 'director' || (!po.stock_store && po.items.some((item) => canCreatePOForCategory(item.category || item.item_name, user))))
        ).length
      : 0;

  // Advances: the Director approves them on the POs tab; the purchase team pays approved ones from Payments
  const advanceWanted = user.role === 'director' ? 'Requested' : isPurchaseTeam ? 'Approved' : null;
  const advances = advanceWanted
    ? (data.advances ?? []).filter((a) => {
        if (a.status !== advanceWanted) return false;
        const po = data.pos.find((p) => p.id === a.po_id);
        return Boolean(po && isPOVisibleToUser(po, user, data.users));
      }).length
    : 0;
  const advancesToApprove = user.role === 'director' ? advances : 0;
  const advancesToPay = isPurchaseTeam ? advances : 0;

  return {
    requirements: visibleRequirements.filter(wantsRequirement).length,
    pos: toOrder + toApprove + advancesToApprove,
    challan,
    grn,
    invoice,
    payments: payments + advancesToPay,
  };
}
