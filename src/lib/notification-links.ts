import type { ActiveTab } from '@/components/layout/BottomNav';
import type { NotificationType, UserRole } from '@/types';

/** The tab a notification opens when tapped: where its reader acts on it next. */
export function notificationTab(
  notification: { type: NotificationType; title: string },
  role: UserRole
): ActiveTab {
  switch (notification.type) {
    case 'NEW_REQUIREMENT':
    case 'REQUIREMENT_APPROVED':
    case 'REQUIREMENT_QUERY':
    case 'REQUIREMENT_REJECTED':
      return 'requirements';
    case 'PO_SUBMITTED':
    case 'PO_APPROVED':
    case 'PO_ISSUED':
      return 'pos';
    case 'RECEIVE_AT_SITE':
      return role === 'site_engineer' || role === 'director' ? 'grn' : 'pos';
    case 'INVOICE_DUE':
      return 'invoice';
    case 'GRN_CREATED':
      // The Site Engineer receives a dispatched challan on the GRN tab; the purchase team follows challans up
      return role === 'site_engineer' ? 'grn' : 'challan';
    case 'INVOICE_LOGGED':
    case 'PAYMENT_READY':
    case 'PAYMENT_DUE':
    case 'PAYMENT_APPROVED':
      return 'payments';
    case 'PAYMENT_PAID':
      // The site cannot open Payments: it follows its requirement through to payment on Requirements
      return role === 'site_engineer' ? 'requirements' : 'payments';
    case 'NEW_SITE_PROPOSAL':
      return notification.title.startsWith('New Account Approval') ? 'users' : 'dashboard';
  }
}
