import type { AppSettings, POQuote, PurchaseOrder } from '@/types';
import { formatINR } from './utils';

/**
 * Comparing quotes before a big PO (enhancement 6, 15 Dec). The purchase team types the quotes other parties gave for
 * the same goods (total with GST and freight, as the PO's grand total is); the PO's own party counts as one quote at
 * the PO's total. Above the amount the Director sets in Settings, a PO needs quotes from at least 3 parties, its own
 * included; when it is not with the cheapest, the reason is asked. The Director sees them side by side on the PO.
 */

/** Parties a PO above the Director's amount needs quotes from, its own party included. */
export const QUOTES_NEEDED = 3;

/** The amount above which a PO needs quotes; none when the Director has not set one. */
export function quotesThreshold(settings: Pick<AppSettings, 'quotes_required_above'>): number | undefined {
  const n = settings.quotes_required_above;
  return typeof n === 'number' && n > 0 ? n : undefined;
}

/** Whether a PO of this total needs quotes. */
export function quotesNeeded(grandTotal: number, settings: Pick<AppSettings, 'quotes_required_above'>): boolean {
  const above = quotesThreshold(settings);
  return above !== undefined && grandTotal >= above;
}

const key = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/** The quotes typed, tidied: blank rows dropped, names trimmed. */
export function cleanQuotes(quotes: readonly POQuote[]): POQuote[] {
  return quotes
    .map((q) => ({ ...q, vendor_name: q.vendor_name.replace(/\s+/g, ' ').trim(), note: q.note?.trim() || undefined }))
    .filter((q) => q.vendor_name || q.amount > 0)
    .map((q) => (q.note ? q : { id: q.id, vendor_name: q.vendor_name, amount: q.amount }));
}

export interface QuoteRow {
  vendorName: string;
  amount: number;
  note?: string;
  /** The PO's own party. */
  chosen: boolean;
  /** The cheapest (several when tied). */
  lowest: boolean;
  /** Above the cheapest, in rupees. */
  overLowest: number;
}

/** Every quote with the PO's own party, cheapest first. */
export function quoteRows(chosenName: string, chosenAmount: number, quotes: readonly POQuote[]): QuoteRow[] {
  const all = [
    { vendorName: chosenName, amount: chosenAmount, chosen: true as boolean, note: undefined as string | undefined },
    ...cleanQuotes(quotes)
      .filter((q) => key(q.vendor_name) !== key(chosenName))
      .map((q) => ({ vendorName: q.vendor_name, amount: q.amount, chosen: false, note: q.note })),
  ];
  const lowest = Math.min(...all.map((r) => r.amount));
  return all
    .map((r) => ({ ...r, lowest: Math.abs(r.amount - lowest) < 0.005, overLowest: Math.round((r.amount - lowest) * 100) / 100 }))
    .sort((a, b) => a.amount - b.amount || Number(b.chosen) - Number(a.chosen));
}

/** Whether a cheaper quote than the PO's own was turned down. */
export function chosenNotLowest(chosenName: string, chosenAmount: number, quotes: readonly POQuote[]): boolean {
  return quoteRows(chosenName, chosenAmount, quotes).some((r) => !r.chosen && r.amount < chosenAmount - 0.005);
}

/** What stops the quotes being saved with the PO, or null. */
export function quotesProblem(input: {
  quotes: readonly POQuote[];
  chosenName: string;
  grandTotal: number;
  needed: boolean;
  reason: string;
}): string | null {
  const quotes = cleanQuotes(input.quotes);
  for (const q of quotes) {
    if (!q.vendor_name) return 'type the party name of each quote.';
    if (!(q.amount > 0)) return `type the amount ${q.vendor_name} quoted.`;
  }
  const names = quotes.map((q) => key(q.vendor_name));
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) return `${quotes.find((q) => key(q.vendor_name) === twice)!.vendor_name} is quoted twice: keep one.`;
  if (input.chosenName && names.includes(key(input.chosenName)))
    return `${input.chosenName} is this PO's party: its quote is the PO itself, so take it off the quotes.`;
  const parties = 1 + quotes.length;
  if (input.needed && parties < QUOTES_NEEDED)
    return `a PO of ${formatINR(input.grandTotal)} needs quotes from ${QUOTES_NEEDED} parties, this one included: add ${QUOTES_NEEDED - parties} more.`;
  if (input.chosenName && chosenNotLowest(input.chosenName, input.grandTotal, quotes) && !input.reason.trim())
    return 'a cheaper quote was not taken: say why this party was chosen.';
  return null;
}

/** The quotes on a saved PO, for showing side by side; none when it has none. */
export function poQuoteRows(po: Pick<PurchaseOrder, 'vendor_name' | 'grand_total' | 'quotes'>): QuoteRow[] {
  if (!po.quotes || po.quotes.length === 0) return [];
  return quoteRows(po.vendor_name, po.grand_total, po.quotes);
}
