import type { ActiveTab } from '@/components/layout/BottomNav';
import type { Invoice, NotificationType, PaymentRecord, PurchaseOrder, UserRole } from '@/types';

/** The tab a notification opens when tapped: where its reader acts on it next. */
export function notificationTab(
  notification: { type: NotificationType; title: string },
  role: UserRole
): ActiveTab {
  switch (notification.type) {
    case 'FOLLOWED_MOVED':
      return 'lifecycle';
    case 'NEW_REQUIREMENT':
    case 'REQUIREMENT_APPROVED':
    case 'REQUIREMENT_QUERY':
    case 'REQUIREMENT_REJECTED':
      return 'requirements';
    case 'PO_SUBMITTED':
    case 'PO_APPROVED':
    case 'PO_REJECTED':
    case 'PO_ISSUED':
      // A site login has no POs tab (Karan, 30 Nov): it follows the PO on GRN, where it is received
      return role === 'site_engineer' ? 'grn' : 'pos';
    case 'RECEIVE_AT_SITE':
      // Only whoever receives it hears: the site, the Director where it has no engineer, T.D at Transport Dept
      return 'grn';
    case 'CHALLAN_DUE':
      return 'challan';
    case 'INVOICE_DUE':
      return 'invoice';
    case 'GRN_VERIFY':
      // The two people who verify a receipt do it on the GRN tab
      return 'grn';
    case 'GRN_CREATED':
      // A challan sent from stock has no PO: T.D follows it on its requirement (T.D note, case 1)
      if (notification.title.startsWith('Stock challan')) return 'requirements';
      // A delivery refused on a PO with no challan: the purchase team opens the PO (client 11 Dec, item 8)
      if (notification.title.startsWith('Delivery rejected')) return role === 'site_engineer' ? 'grn' : 'pos';
      // A dispatched challan is received on the GRN tab (by the Director where the site has no engineer); the
      // purchase team follows challans up on the Challan tab
      return role === 'site_engineer' || (role === 'director' && notification.title.startsWith('Challan dispatched'))
        ? 'grn'
        : 'challan';
    case 'SHORT_RECEIPT':
      // A PO that arrived short opens on the POs tab; a stock challan has no PO, so its requirement opens
      return notification.title.startsWith('Stock challan') ? 'requirements' : 'pos';
    case 'INVOICE_LOGGED':
    case 'PAYMENT_READY':
    case 'PAYMENT_DUE':
    case 'PAYMENT_APPROVED':
      return 'payments';
    case 'ADVANCE_REQUESTED':
    case 'ADVANCE_REJECTED':
      // Advances are asked for and approved on the PO, under its Advance section
      return 'pos';
    case 'ADVANCE_APPROVED':
    case 'ADVANCE_PAID':
      // An approved advance is paid from Payments, and shows there once paid
      return 'payments';
    case 'CREDIT_NOTE_RECORDED':
    case 'CREDIT_NOTE_DELETED':
      // A vendor's credit note sits on its bill in Payments (client 11 Dec, item 11)
      return 'payments';
    case 'PAYMENT_PAID':
      // The site cannot open Payments: it follows its requirement through to payment on Requirements
      return role === 'site_engineer' ? 'requirements' : 'payments';
    case 'STOCK_LOW':
      return 'stock';
    case 'CHALLAN_EDIT_REQUESTED':
      // The Director approves a challan change on the Challan tab (Sunny, 20 Dec)
      return 'challan';
    case 'CHALLAN_EDIT_DECIDED':
      // The site follows the changed challan where it receives it
      return role === 'site_engineer' || (role === 'director' && notification.title.startsWith('Challan changed')) ? 'grn' : 'challan';
    case 'DAILY_SUMMARY':
      // The end-of-day report is about invoices and payments (Karan, 8 Dec)
      if (notification.title.startsWith('End of day')) return role === 'director' ? 'payments' : 'invoice';
      // The Director's summary sits on the home screen's "Today" card; the purchase team's work starts on Requirements
      return role === 'director' ? 'dashboard' : 'requirements';
    case 'NEW_SITE_PROPOSAL':
      return notification.title.startsWith('New Account Approval') ? 'users' : 'dashboard';
  }
}

/** What tapping a notification opens: its tab, and the record to bring into view there. */
export interface NotificationTarget {
  tab: ActiveTab;
  /** POs tab: the PO to show (in "Approve PO" while it waits for approval). */
  poId?: string;
  /** Requests tab: the requirement whose lifecycle opens. */
  requirementId?: string;
  /** Payments tab: the payment task to open. */
  paymentId?: string;
  /** Invoice tab: the PO chosen for the upload. */
  invoicePOId?: string;
  /** GRN tab: the PO or challan waiting to be received. */
  receiveItemId?: string;
  /** Challan tab: the challan to show. */
  challanId?: string;
}

/**
 * Resolves a tapped notification to the record it is about. The notice names its own record, and the PO and
 * requirement behind it, so a reader who cannot open the record itself still lands on the right one (a Site
 * Engineer told of a payment opens the requirement it paid for).
 */
export function notificationTarget(
  notification: { type: NotificationType; title: string; entityId?: string; poId?: string; requirementId?: string },
  role: UserRole,
  records: { pos: Pick<PurchaseOrder, 'id' | 'requirement_id'>[]; payments: Pick<PaymentRecord, 'id' | 'po_id' | 'invoice_number' | 'bill_number'>[]; invoices: Pick<Invoice, 'id' | 'po_id' | 'invoice_number'>[] }
): NotificationTarget {
  const tab = notificationTab(notification, role);
  const id = notification.entityId;
  const poId = notification.poId ?? (records.pos.some((p) => p.id === id) ? id : undefined);
  switch (tab) {
    case 'pos':
      return { tab, poId: poId ?? id };
    case 'requirements': {
      const requirementId =
        id?.startsWith('REQ-') ? id : notification.requirementId ?? records.pos.find((p) => p.id === poId)?.requirement_id;
      return { tab, requirementId: requirementId || undefined };
    }
    case 'payments': {
      if (id?.startsWith('PAY-') || id?.startsWith('ADV-') || records.payments.some((p) => p.id === id)) return { tab, paymentId: id };
      // An invoice logged with no payment task to bill: open the task its PO has for that bill, else the PO's latest
      const invoice = records.invoices.find((inv) => inv.id === id);
      const ofPO = records.payments.filter((p) => p.po_id === (invoice?.po_id ?? poId));
      const billed = invoice && ofPO.find((p) => (p.invoice_number ?? p.bill_number) === invoice.invoice_number);
      return { tab, paymentId: (billed ?? ofPO[0])?.id };
    }
    case 'invoice':
      return { tab, invoicePOId: poId ?? id };
    case 'grn':
      return { tab, receiveItemId: id };
    case 'challan':
      // A challan, or (for "Challan due") the PO the challan is to be entered against
      return { tab, challanId: id ?? poId };
    default:
      return { tab };
  }
}
