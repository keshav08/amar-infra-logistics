import type { AuditLog } from '@/types';

/**
 * A step of the history in words anyone reads (Sunny, 27 Dec): "Bill paid", not "Status changed". The codes are those
 * of db-store.ts; one that is not here is said as it is written.
 */
const BY_KIND: Record<string, Partial<Record<AuditLog['entity_type'], string>>> = {
  CREATED: { requirement: 'Requirement raised', po: 'PO raised, waiting for approval', grn: 'Delivery received', advance_payment: 'Advance asked for' },
  APPROVED: { requirement: 'Requirement approved', po: 'PO approved', payment: 'Payment approved', advance_payment: 'Advance approved', grn: 'GRN verified', user: 'Login approved' },
  REJECTED: { requirement: 'Requirement rejected', user: 'Login refused', advance_payment: 'Advance refused' },
  PAID: { payment: 'Bill paid', advance_payment: 'Advance paid' },
};
/** Where the history says only that a status changed, the status it changed to says what was done. */
const BY_STATUS: Partial<Record<AuditLog['entity_type'], Record<string, string>>> = {
  requirement: { Approved: 'Requirement approved', Rejected: 'Requirement rejected', Query: 'Query raised on the requirement', Submitted: 'Sent for approval again' },
  po: { Issued: 'PO issued', Cancelled: 'PO cancelled' },
  payment: { Approved: 'Payment approved', Paid: 'Bill paid', 'Partially Paid': 'Bill part paid' },
  advance_payment: { Approved: 'Advance approved', Paid: 'Advance paid', Rejected: 'Advance refused' },
};
export const ACTION_WORDS: Record<string, string> = {
  ISSUED: 'PO issued',
  PARTIAL_PAYMENT: 'Bill part paid',
  INVOICE_UPLOADED: 'Bill entered',
  DIRECT_RECEIPT: 'Received at site without a challan',
  LINE_CLOSED_SHORT: 'Shortfall closed, it will not come',
  CHECKLIST_DIRECTOR_OVERRIDE: 'Papers check passed by the Director',
  ENTRY_DELETED: 'Entry deleted',
  KEPT_IN_STOCK: 'Balance kept in Head Office stock',
  ISSUED_FROM_STOCK: 'Sent from Head Office stock',
  MARKED_COMPLETE: 'Requirement marked complete',
  PO_INVOICING_CLOSED: 'Closed for invoicing',
  PO_REVISION_REAPPROVED: 'Changed PO approved again',
  PURCHASE_RETURN_RAISED: 'Goods sent back to the vendor',
  RECEIVED_WITHOUT_PHOTO: 'Received without a photo',
};
/** Every word this can say of its own, for the Hindi list to have. */
export const ALL_ACTION_WORDS = [...new Set([...Object.values(BY_KIND), ...Object.values(BY_STATUS)].flatMap((m) => Object.values(m!)).concat(Object.values(ACTION_WORDS)))];

const asWritten = (code: string) => code.replace(/[_-]+/g, ' ').toLowerCase().trim().replace(/^./, (c) => c.toUpperCase()).replace(/\b(po|grn|td|id)\b/gi, (w) => w.toUpperCase());

export function actionWords({ action, entity_type, to_status }: Pick<AuditLog, 'action' | 'entity_type' | 'to_status'>): string {
  const byStatus = action === 'STATUS_CHANGED' && to_status ? BY_STATUS[entity_type]?.[to_status] : undefined;
  return byStatus ?? BY_KIND[action]?.[entity_type] ?? ACTION_WORDS[action] ?? asWritten(action);
}
