import type { UserProfile } from '@/types';

/**
 * What the Director keeps from a Data explorer login: bank details, phone numbers, or both (Sunny, 25 Dec). The server
 * takes them out of every record before it is sent, so they are not on that person's device at all; the screens leave
 * out the columns. Scanned bills are sent as they are.
 */
export interface Hidden {
  bank: boolean;
  phones: boolean;
}

export const hiddenFrom = (user: Partial<Pick<UserProfile, 'role' | 'hide_bank' | 'hide_phones'>> | null | undefined): Hidden => ({
  bank: user?.role === 'explorer' && Boolean(user.hide_bank),
  phones: user?.role === 'explorer' && Boolean(user.hide_phones),
});
export const hidesAny = (h: Hidden) => h.bank || h.phones;

const BANK_KEY = /(^|_)(bank_name|bank_branch|bank_account|account_number|account_no|ifsc|ifsc_code|upi_id)$/i;
const PHONE_KEY = /(^|_)(phone|phones|mobile|whatsapp)(_number|_no)?$/i;
/** An Indian mobile number inside a sentence, as an account request's history line has it. */
const PHONE_IN_TEXT = /(?<![\dA-Za-z])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
/** The end of an account number and its IFSC, as the history of a party's bank details has them. */
const BANK_IN_TEXT = /\bA\/c\s+\S+(\s+[A-Z]{4}0[A-Z0-9]{6}\b)?|\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
/** Words people and the app write; numbers elsewhere (UTR, bill numbers) are left alone. */
const WORDS_KEY = /comment|message|note|remark|reason|detail|description|title/i;

/** A copy of the record without them. Emptied, not removed: the screens expect the fields. */
export function withoutPrivate<T>(record: T, hide: Hidden): T {
  const clean = (value: unknown, key: string): unknown => {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) return value.map((v) => clean(v, key));
    if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v, k)]));
    if ((hide.bank && BANK_KEY.test(key)) || (hide.phones && PHONE_KEY.test(key))) return '';
    if (typeof value !== 'string' || !WORDS_KEY.test(key)) return value;
    let said = value;
    if (hide.phones) said = said.replace(PHONE_IN_TEXT, 'number hidden');
    if (hide.bank) said = said.replace(BANK_IN_TEXT, 'bank details hidden');
    return said;
  };
  return clean(record, '') as T;
}
