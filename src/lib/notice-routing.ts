/**
 * Which notices reach the Director, in one place. The Director sees every requirement, PO and payment on their
 * screens whatever this says; these flags only decide what they are told about as it happens.
 *
 * Today the Director is told about what waits on them (POs and payments to approve, new sites and accounts) and
 * about money (an invoice that makes a payment due, a payment made), and not about each new requirement, which
 * goes only to the Purchase Head responsible for its material. The client has yet to confirm this (December 2026),
 * so change a flag here, not the code that sends the notice.
 */
export const DIRECTOR_NOTICES = {
  /** A requirement raised at a site (the responsible Purchase Head is always told). */
  newRequirement: false,
  /** A PO raised for approval before it is issued. */
  poAwaitingApproval: true,
  /**
   * Goods received against an invoice logged before they arrived, so the payment is due for approval at receipt.
   * A receipt with no invoice yet tells the Director nothing: the payment stage starts with the invoice.
   */
  paymentDue: true,
  /**
   * Goods were received and the vendor's invoice is now awaited from the purchase team. The client asked for this
   * (December 2026) so the Director sees the invoice stage start, not only when the invoice is logged.
   */
  invoiceDue: true,
  /** The vendor's invoice is in and the payment waits for the Director's approval. */
  approvePayment: true,
  /** A payment, in full or in part, or an advance, was made to a vendor. */
  paymentMade: true,
  /** The purchase team asked for an advance on a PO. The Director approves every advance before it is paid. */
  advanceRequested: true,
  /** A site proposed by someone other than the Director. */
  newSite: true,
  /** A new account waiting for approval. */
  newAccount: true,
} as const;

export type DirectorNotice = keyof typeof DIRECTOR_NOTICES;

/** Whether the Director is told of this kind of event; the flags above can be swapped for a test. */
export function directorIsTold(notice: DirectorNotice, routing: Record<DirectorNotice, boolean> = DIRECTOR_NOTICES): boolean {
  return routing[notice];
}
