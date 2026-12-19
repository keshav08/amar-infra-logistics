import type { UserProfile, VendorMaster } from '@/types';

/** A party's bank details, as the bank file needs them (QA 1812). */
export interface PartyBankDetails {
  bank_name: string;
  account_number: string;
  ifsc: string;
}

/** Only the Director enters or changes where a party's money goes (Sunny, 19 Dec): not full rights, not purchase. */
export function mayEditPartyBank(user: Pick<UserProfile, 'role'> | null | undefined): boolean {
  return user?.role === 'director';
}

/** Spaces and dashes taken out; the IFSC in capitals. */
export function tidyBankDetails(d: PartyBankDetails): PartyBankDetails {
  return {
    bank_name: d.bank_name.replace(/\s+/g, ' ').trim(),
    account_number: d.account_number.replace(/[\s-]/g, ''),
    ifsc: d.ifsc.replace(/\s/g, '').toUpperCase(),
  };
}

/** An IFSC is 4 letters, a zero, then 6 letters or digits (RBI format). */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** Indian bank account numbers are 9 to 18 digits. */
export const ACCOUNT_PATTERN = /^\d{9,18}$/;

/**
 * What is wrong with bank details before they are saved, or null. All three empty takes the details off; otherwise
 * the account number and IFSC must both be valid, and the account number typed twice must match.
 */
export function bankDetailsProblem(d: PartyBankDetails, accountAgain?: string): string | null {
  const t = tidyBankDetails(d);
  if (!t.bank_name && !t.account_number && !t.ifsc) return null;
  if (!ACCOUNT_PATTERN.test(t.account_number)) return 'The account number is 9 to 18 digits.';
  if (accountAgain !== undefined && accountAgain.replace(/[\s-]/g, '') !== t.account_number) {
    return 'The two account numbers do not match. Type it again.';
  }
  if (!IFSC_PATTERN.test(t.ifsc)) return 'The IFSC is 11 characters, like SBIN0001234 (the fifth is a zero).';
  return null;
}

/** "••••9012": enough to tell accounts apart without showing the whole number. */
export function maskedAccount(account: string | undefined): string {
  const a = (account ?? '').trim();
  if (!a) return '';
  return a.length <= 4 ? a : `••••${a.slice(-4)}`;
}

/** The party has an account number and IFSC that the bank file can use. */
export function hasBankDetails(v: Partial<Pick<VendorMaster, 'account_number' | 'ifsc'>> | undefined): boolean {
  return !!v && ACCOUNT_PATTERN.test((v.account_number ?? '').trim()) && IFSC_PATTERN.test((v.ifsc ?? '').trim().toUpperCase());
}
