import type { UserProfile, VendorMaster } from '@/types';

/**
 * A party's bank details (19 Dec): the account the bank file (src/lib/bank-batch.ts) pays into. Only the Director
 * enters or changes them, so nobody else can send the company's money to another account.
 */
export type PartyBankDetails = Pick<VendorMaster, 'bank_name' | 'account_number' | 'ifsc'>;

export const BANK_FIELDS = ['bank_name', 'account_number', 'ifsc'] as const;

export function canEditBankDetails(user: Pick<UserProfile, 'role'> | null | undefined): boolean {
  return user?.role === 'director';
}

const clean = (value: string | undefined | null) => (value ?? '').trim();

/** "NA" and the like are what was typed when the account was not known: not an account. */
export function knownBankValue(value: string | undefined | null): boolean {
  const v = clean(value);
  return v !== '' && !/^(na|n\/a|nil|none|-+)$/i.test(v);
}

/** Whether the bank file can pay this party: it has an account number and an IFSC. */
export function hasBankDetails(vendor: Partial<PartyBankDetails> | undefined | null): boolean {
  return !!vendor && knownBankValue(vendor.account_number) && knownBankValue(vendor.ifsc);
}

/** The details as saved: account number without spaces, IFSC in capitals, bank name tidied. */
export function tidyBankDetails(details: PartyBankDetails): PartyBankDetails {
  return {
    bank_name: clean(details.bank_name).replace(/\s+/g, ' '),
    account_number: clean(details.account_number).replace(/[\s-]/g, ''),
    ifsc: clean(details.ifsc).replace(/\s/g, '').toUpperCase(),
  };
}

/** An IFSC is 11 characters: 4 letters for the bank, a zero, then 6 letters or digits for the branch. */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** Indian bank account numbers are digits only: most have 9 to 18, some older co-operative banks fewer. */
export const ACCOUNT_PATTERN = /^\d{6,18}$/;

/**
 * What is wrong with the details typed, or null. All three blank takes the details off the party. The details are
 * tidied first (see tidyBankDetails), so spaces and small letters are not a problem.
 */
export function bankDetailsProblem(details: PartyBankDetails, confirmAccount?: string): string | null {
  const d = tidyBankDetails(details);
  if (!d.account_number && !d.ifsc && !d.bank_name) return null;
  if (!d.account_number) return 'Type the account number.';
  if (!ACCOUNT_PATTERN.test(d.account_number)) return 'The account number is digits only, 6 to 18 of them.';
  if (confirmAccount !== undefined && clean(confirmAccount).replace(/[\s-]/g, '') !== d.account_number) {
    return 'The two account numbers do not match. Type it again.';
  }
  if (!d.ifsc) return 'Type the IFSC.';
  if (!IFSC_PATTERN.test(d.ifsc)) return 'The IFSC is 11 characters, like SBIN0001234: 4 letters, a zero, then 6 letters or digits.';
  return null;
}

/** The account number as shown in a list: only its last 4 digits. */
export function maskAccount(account: string | undefined | null): string {
  const v = clean(account);
  if (!v) return '';
  return v.length <= 4 ? v : `•••• ${v.slice(-4)}`;
}

/** Whether a save changes the bank details (blank and "NA" count as the same: no account). */
export function bankDetailsChanged(before: Partial<PartyBankDetails> | undefined, after: Partial<PartyBankDetails> | undefined): boolean {
  const norm = (v: string | undefined) => (knownBankValue(v) ? clean(v) : '');
  return BANK_FIELDS.some((f) => norm(before?.[f]) !== norm(after?.[f]));
}
