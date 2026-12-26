/** What the reference of a payment is called: cash goes on a voucher, everything else has a bank UTR (Karan, 26 Dec evening). */

const isCash = (mode: string | undefined) => mode === 'Cash';

/** The heading of the box and of the figure: "Voucher number", or "Bank UTR / reference". */
export const referenceLabel = (mode: string | undefined): string => (isCash(mode) ? 'Voucher number' : 'Bank UTR / reference');

/** Before the number itself, inside a line: "voucher 118", "UTR HDFC0001". */
export const referenceWord = (mode: string | undefined): string => (isCash(mode) ? 'voucher' : 'UTR');

/** An example for the empty box. */
export const referenceExample = (mode: string | undefined): string => (isCash(mode) ? 'e.g. 118' : 'e.g. UTR number');

/** What is asked for when the box is empty: "Enter the voucher number of the payment." */
export const referenceMissing = (mode: string | undefined, of: 'payment' | 'advance'): string =>
  `Enter the ${isCash(mode) ? 'voucher number' : 'bank UTR / reference'} of the ${of}.`;
