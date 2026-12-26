import type { PaymentRecord } from '@/types';
import { billRefOf } from './finance';
import { paymentPartsOf } from './payment-parts';
import { roundMoney } from './amounts';
import { toLocalDateKey } from './utils';
import { referenceWord } from './payment-reference';

/**
 * Bills and payments as vouchers Tally imports (enhancement 8, 15 Dec), so accounts do not type them again.
 * The old "Tally vouchers (XML)" file put an amount on the voucher itself with no ledger lines, which Tally does not
 * post. Each voucher now carries its ledger lines, debit and credit equal:
 * - a Purchase voucher per bill: the party's ledger credited with the bill amount (as a new bill reference, its
 *   invoice number), the purchase ledger debited;
 * - a Payment voucher per payment made: the party's ledger debited against that bill reference, the bank (or cash)
 *   ledger credited, with the mode and UTR in the narration.
 * Party ledgers take the party's name as in the app; the purchase, bank and cash ledgers are named in the export
 * dialog, as they are in the company's Tally. TDS and retention, where kept, are left to accounts.
 */

export interface TallyLedgers {
  /** The company as named in Tally; empty imports into the company open in Tally. */
  company: string;
  purchase: string;
  bank: string;
  cash: string;
}

export const DEFAULT_TALLY_LEDGERS: TallyLedgers = { company: '', purchase: 'Purchase', bank: 'Bank', cash: 'Cash' };

const LEDGERS_KEY = 'siteprocure.tally-ledgers';

/** The ledger names last used on this device. */
export function savedTallyLedgers(): TallyLedgers {
  if (typeof window === 'undefined') return DEFAULT_TALLY_LEDGERS;
  try {
    const saved = JSON.parse(window.localStorage.getItem(LEDGERS_KEY) ?? '{}') as Partial<TallyLedgers>;
    return { ...DEFAULT_TALLY_LEDGERS, ...saved };
  } catch {
    return DEFAULT_TALLY_LEDGERS;
  }
}

export function rememberTallyLedgers(ledgers: TallyLedgers): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEDGERS_KEY, JSON.stringify(ledgers));
  } catch {
    // Private mode: the names are asked again next time
  }
}

const esc = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const tallyDate = (day: string) => day.replace(/-/g, '');
const amt = (n: number) => roundMoney(n).toFixed(2);

interface Line {
  ledger: string;
  /** Debit: Tally writes it negative, deemed positive. */
  debit: boolean;
  amount: number;
  bill?: { name: string; type: 'New Ref' | 'Agst Ref' };
}

function ledgerLine(line: Line): string {
  const signed = line.debit ? -line.amount : line.amount;
  const bill = line.bill
    ? `
       <BILLALLOCATIONS.LIST>
        <NAME>${esc(line.bill.name)}</NAME>
        <BILLTYPE>${line.bill.type}</BILLTYPE>
        <AMOUNT>${amt(signed)}</AMOUNT>
       </BILLALLOCATIONS.LIST>`
    : '';
  return `
      <ALLLEDGERENTRIES.LIST>
       <LEDGERNAME>${esc(line.ledger)}</LEDGERNAME>
       <ISDEEMEDPOSITIVE>${line.debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
       <ISPARTYLEDGER>${line.bill ? 'Yes' : 'No'}</ISPARTYLEDGER>
       <AMOUNT>${amt(signed)}</AMOUNT>${bill}
      </ALLLEDGERENTRIES.LIST>`;
}

function voucher(kind: 'Purchase' | 'Payment', v: { date: string; number: string; reference?: string; party: string; narration: string; lines: Line[] }): string {
  return `
  <TALLYMESSAGE xmlns:UDF="TallyUDF">
   <VOUCHER VCHTYPE="${kind}" ACTION="Create" OBJVIEW="Accounting Voucher View">
    <DATE>${tallyDate(v.date)}</DATE>
    <EFFECTIVEDATE>${tallyDate(v.date)}</EFFECTIVEDATE>
    <VOUCHERTYPENAME>${kind}</VOUCHERTYPENAME>
    <VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>${v.reference ? `\n    <REFERENCE>${esc(v.reference)}</REFERENCE>` : ''}
    <PARTYLEDGERNAME>${esc(v.party)}</PARTYLEDGERNAME>
    <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
    <NARRATION>${esc(v.narration)}</NARRATION>${v.lines.map(ledgerLine).join('')}
   </VOUCHER>
  </TALLYMESSAGE>`;
}

type Bill = Pick<PaymentRecord, 'id' | 'po_number' | 'vendor_name' | 'site_name' | 'bill_amount' | 'bill_number' | 'created_at' | 'amount_paid' | 'payment_mode' | 'utr_number' | 'payment_date' | 'payment_parts'> &
  Partial<PaymentRecord>;

export interface TallyVouchers {
  purchases: number;
  payments: number;
  xml: string;
}

/**
 * The vouchers for the bills dated, and the payments made, between `from` and `to` (YYYY-MM-DD, both included).
 * Bills not yet received (no bill amount) are left out.
 */
export function tallyVouchers(bills: readonly Bill[], ledgers: TallyLedgers, from: string, to: string): TallyVouchers {
  const inRange = (day: string) => !!day && day >= from && day <= to;
  const out: string[] = [];
  let purchases = 0;
  let payments = 0;
  for (const p of bills) {
    if (!((p.bill_amount ?? 0) > 0) || p.chain_deleted) continue;
    const ref = p.invoice_number || billRefOf(p as PaymentRecord) || p.po_number;
    const billDay = toLocalDateKey(p.bill_date || p.created_at);
    if (inRange(billDay)) {
      purchases++;
      out.push(
        voucher('Purchase', {
          date: billDay,
          number: ref,
          reference: ref,
          party: p.vendor_name,
          narration: `Bill ${ref} on PO ${p.po_number}, site ${p.site_name}`,
          lines: [
            { ledger: p.vendor_name, debit: false, amount: p.bill_amount!, bill: { name: ref, type: 'New Ref' } },
            { ledger: ledgers.purchase, debit: true, amount: p.bill_amount! },
          ],
        })
      );
    }
    paymentPartsOf(p as PaymentRecord).forEach((part, i) => {
      const day = toLocalDateKey(part.date || part.at || p.payment_date || p.updated_at || p.created_at);
      if (!inRange(day) || !(part.amount > 0)) return;
      payments++;
      const cash = part.mode === 'Cash';
      out.push(
        voucher('Payment', {
          date: day,
          number: `${ref}-P${i + 1}`,
          party: p.vendor_name,
          narration: [`Paid against bill ${ref}, PO ${p.po_number}`, part.mode, part.utr && `${referenceWord(part.mode)} ${part.utr}`].filter(Boolean).join(', '),
          lines: [
            { ledger: p.vendor_name, debit: true, amount: part.amount, bill: { name: ref, type: 'Agst Ref' } },
            { ledger: cash ? ledgers.cash : ledgers.bank, debit: false, amount: part.amount },
          ],
        })
      );
    });
  }
  const company = ledgers.company.trim()
    ? `
    <STATICVARIABLES>
     <SVCURRENTCOMPANY>${esc(ledgers.company.trim())}</SVCURRENTCOMPANY>
    </STATICVARIABLES>`
    : '';
  const xml = `<ENVELOPE>
 <HEADER>
  <TALLYREQUEST>Import Data</TALLYREQUEST>
 </HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>Vouchers</REPORTNAME>${company}
   </REQUESTDESC>
   <REQUESTDATA>${out.join('')}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;
  return { purchases, payments, xml };
}
