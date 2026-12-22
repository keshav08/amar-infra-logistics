import type { AdvancePaymentRecord, PaymentRecord, VendorMaster } from '@/types';
import { awaitsPaymentRelease, billRefOf, outstandingAmountOf } from './finance';

/** The bank's H2H bulk NEFT/RTGS file: one line per payment the bank is to make. */
export const BANK_BATCH_HEADERS = [
  'Transaction Type',
  'Beneficiary Account',
  'Beneficiary IFSC',
  'Beneficiary Name',
  'Payable Amount',
  'Currency',
  'Payment Reference',
];

/** One left-out bill or advance, named as the person sees it. */
export interface BankBatchLeftOut {
  vendor: string;
  reference: string;
  amount: number;
}

export interface BankBatch {
  /** The CSV lines, without the header. */
  lines: string[];
  total: number;
  /** Owed but not approved by the Director yet (or no invoice in): the bank must not pay these. */
  notApproved: BankBatchLeftOut[];
  /** Approved, but the two people named have not both verified the goods yet (Sunny, 22 Dec). */
  notVerified: BankBatchLeftOut[];
  /** Approved, but the party has no bank account number or IFSC saved: the bank cannot pay these. */
  noBankDetails: BankBatchLeftOut[];
}

type VendorOf = (record: { vendor_id?: string; vendor_name?: string }) => Pick<VendorMaster, 'account_number' | 'ifsc'> | undefined;

const csvText = (value: string) => `"${value.replace(/"/g, '""')}"`;
const clean = (value: string | undefined) => (value ?? '').trim();
/** "NA" and the like are what was typed when the account was not known: not an account. */
const known = (value: string) => value !== '' && !/^(na|n\/a|nil|none|-+)$/i.test(value);

/**
 * The bank file holds only what the bank may pay now: bills the Director has approved (or part paid) with money still
 * owed, and advances approved and not paid yet. A line needs the party's account number and IFSC: the party master's,
 * which only the Director sets (Party bank details), else the copy on the payment row from when it was made. The
 * master comes first so that a Director's correction is what the bank pays into. Everything else that is owed is left out and named, so the person can see why.
 */
export function buildBankBatch(payments: PaymentRecord[], advances: AdvancePaymentRecord[], vendorOf: VendorOf, goodsUnverified: (bill: PaymentRecord) => boolean = () => false): BankBatch {
  const lines: string[] = [];
  const notApproved: BankBatchLeftOut[] = [];
  const notVerified: BankBatchLeftOut[] = [];
  const noBankDetails: BankBatchLeftOut[] = [];
  let total = 0;

  const add = (
    entry: BankBatchLeftOut,
    bank: { account: string; ifsc: string }
  ) => {
    if (!known(bank.account) || !known(bank.ifsc)) {
      noBankDetails.push(entry);
      return;
    }
    total += entry.amount;
    lines.push(
      [
        entry.amount >= 200000 ? 'RTGS' : 'NEFT',
        bank.account,
        bank.ifsc.toUpperCase(),
        csvText(entry.vendor),
        entry.amount.toFixed(2),
        'INR',
        csvText(entry.reference),
      ].join(',')
    );
  };

  for (const p of payments) {
    const owed = outstandingAmountOf(p);
    if (owed <= 0) continue;
    const entry = { vendor: p.vendor_name ?? '', reference: [p.po_number, billRefOf(p)].filter(Boolean).join(' '), amount: owed };
    if (!awaitsPaymentRelease(p)) {
      notApproved.push(entry);
      continue;
    }
    if (goodsUnverified(p)) {
      notVerified.push(entry);
      continue;
    }
    const vendor = vendorOf(p);
    const master = { account: clean(vendor?.account_number), ifsc: clean(vendor?.ifsc) };
    add(entry, known(master.account) && known(master.ifsc) ? master : { account: clean(p.vendor_bank_account), ifsc: clean(p.vendor_ifsc) });
  }

  for (const a of advances) {
    if (a.status === 'Paid' || a.status === 'Rejected' || a.status === 'Closed') continue;
    const entry = { vendor: a.vendor_name ?? '', reference: [a.po_number, 'Advance'].filter(Boolean).join(' '), amount: a.amount };
    if (a.status !== 'Approved') {
      notApproved.push(entry);
      continue;
    }
    const vendor = vendorOf(a);
    add(entry, { account: clean(vendor?.account_number), ifsc: clean(vendor?.ifsc) });
  }

  return { lines, total: Math.round(total * 100) / 100, notApproved, notVerified, noBankDetails };
}
