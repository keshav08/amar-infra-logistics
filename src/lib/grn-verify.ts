import { isViewOnly } from './view-only';
import type { AppSettings, GoodsReceiptNote, GRNVerification, PaymentRecord, UserProfile } from '@/types';

/**
 * Two people verify the goods received (Sunny, 22 Dec: "2 log krenge, Karan, Ansari ji"). The site receives as before;
 * then the two people the Director names in Settings each verify the GRN, and the bill of its goods cannot be paid
 * until both have. With nobody named the step is off and nothing waits. Receipts recorded before it was turned on do
 * not wait either, so older bills stay payable.
 */
export const GRN_VERIFIERS_NEEDED = 2;

type VerifySettings = Pick<AppSettings, 'grn_verifier_ids' | 'grn_verify_from'> | undefined | null;
type VerifyGRN = Pick<GoodsReceiptNote, 'id' | 'created_at' | 'verifications'>;

/** The two people who verify, or nobody while the step is off. */
export function grnVerifierIds(settings: VerifySettings): string[] {
  const ids = [...new Set((settings?.grn_verifier_ids ?? []).filter(Boolean))];
  return ids.length === GRN_VERIFIERS_NEEDED ? ids : [];
}

export function isGRNVerifier(userId: string, settings: VerifySettings): boolean {
  return grnVerifierIds(settings).includes(userId);
}

/** Accounts that can be named: approved, and not a Site Engineer, who receives the goods and sees only their own sites. */
export function verifierChoices<T extends Pick<UserProfile, 'id' | 'name' | 'role' | 'account_status'> & { deleted_at?: string }>(users: T[]): T[] {
  return users
    .filter((u) => u.role !== 'site_engineer' && !isViewOnly(u) && (u.account_status || 'Approved') === 'Approved' && !u.deleted_at)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Who still has to verify this receipt. Two different people having verified is enough, even if the names changed since. */
export function verifiersPending(grn: VerifyGRN, settings: VerifySettings): string[] {
  const ids = grnVerifierIds(settings);
  if (ids.length === 0) return [];
  if (settings?.grn_verify_from && Date.parse(grn.created_at) < Date.parse(settings.grn_verify_from)) return [];
  const done = new Set((grn.verifications ?? []).map((v) => v.user_id));
  return done.size >= GRN_VERIFIERS_NEEDED ? [] : ids.filter((id) => !done.has(id));
}

/** Receipts waiting for this person to verify. */
export function waitsForVerifier(grn: VerifyGRN, userId: string, settings: VerifySettings): boolean {
  return verifiersPending(grn, settings).includes(userId);
}

/** The receipts a bill pays for: those it names, or every receipt of its PO when it names none. */
export function grnsOfPayment<T extends Pick<GoodsReceiptNote, 'id' | 'po_id'>>(
  payment: Partial<Pick<PaymentRecord, 'grn_ids' | 'po_id'>>,
  grns: T[]
): T[] {
  const named = payment.grn_ids ?? [];
  return named.length > 0 ? grns.filter((g) => named.includes(g.id)) : grns.filter((g) => Boolean(payment.po_id) && g.po_id === payment.po_id);
}

/** Why this bill cannot be paid yet, naming the receipts and who is still to verify them; null when it can. */
export function paymentVerifyHold(
  payment: Partial<Pick<PaymentRecord, 'grn_ids' | 'po_id'>>,
  grns: (VerifyGRN & Pick<GoodsReceiptNote, 'po_id'>)[],
  settings: VerifySettings,
  users: Pick<UserProfile, 'id' | 'name'>[]
): string | null {
  const waiting = grnsOfPayment(payment, grns).filter((g) => verifiersPending(g, settings).length > 0);
  if (waiting.length === 0) return null;
  const people = [...new Set(waiting.flatMap((g) => verifiersPending(g, settings)))];
  const names = people.map((id) => users.find((u) => u.id === id)?.name ?? 'a person no longer on the Users list');
  return `${waiting.map((g) => g.id).join(', ')} still to be verified by ${names.join(' and ')}.`;
}

/**
 * The verifications a saved receipt keeps: those already stored, plus the writer's own if they are one of the two.
 * Nobody verifies for someone else, and an older copy of the receipt sent by another phone never takes one away.
 */
export function keptVerifications(
  sent: unknown,
  stored: unknown,
  writer: Pick<UserProfile, 'id' | 'name'>,
  settings: VerifySettings
): GRNVerification[] {
  const list = (v: unknown) => (Array.isArray(v) ? (v as GRNVerification[]) : []);
  const kept = list(stored);
  if (kept.some((v) => v.user_id === writer.id) || !isGRNVerifier(writer.id, settings)) return kept;
  const own = list(sent).find((v) => v?.user_id === writer.id);
  return own ? [...kept, { user_id: writer.id, name: writer.name, at: typeof own.at === 'string' ? own.at : new Date().toISOString() }] : kept;
}
