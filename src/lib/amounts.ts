/**
 * Quantities, rates and money, as the business counts them: quantities and rates to 3 decimals (111.72 CUM, 0.025 MT,
 * 194.915 a bag; Yogesh Sir, 24 Dec), money to the paisa. Sums are done in whole paise (or thousandths of a unit), so floating-point leftovers such
 * as 111.71999999 never reach a field, a total or a comparison. Forms, the finance rules, PDFs and exports all use
 * these, so a figure means the same thing everywhere.
 */

export const QTY_DECIMALS = 3;
export const RATE_DECIMALS = 3;
export const MONEY_DECIMALS = 2;

/** Rounds half away from zero at the given decimals, first dropping the binary noise of the multiplication. */
function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const scaled = Number((Math.abs(value) * 10 ** decimals).toPrecision(15));
  const rounded = Math.round(scaled) / 10 ** decimals;
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

/** Money to the paisa. */
export const roundMoney = (value: number): number => roundTo(value, MONEY_DECIMALS);
/** A quantity to 3 decimals. */
export const roundQty = (value: number): number => roundTo(value, QTY_DECIMALS);
/** A rate to 3 decimals. */
export const roundRate = (value: number): number => roundTo(value, RATE_DECIMALS);

/**
 * The rate before GST in a rate quoted with GST in it (Karan, 23 Dec): 118 at 18% is 100. Kept to 6 decimals, not the
 * paisa: 1,000 at 140 with 18% in it must come back to 1,40,000, and a rate of 118.64 would make it 1,39,995.20.
 */
export const rateBeforeGst = (rateInclGst: number, gstPercent: number): number => roundTo(((rateInclGst || 0) * 100) / (100 + (gstPercent || 0)), 6);

/**
 * A rate with its GST in it (Karan, 29 Dec: "after GST rakho", so the items add up to the PO): what the shop quoted when
 * it was typed so, else worked out to the paisa. With no GST it is the same rate.
 */
export const rateWithGst = (line: { rate: number; gst_percent?: number; rate_incl_gst?: number }): number =>
  line.rate > 0 && line.rate_incl_gst ? roundRate(line.rate_incl_gst) : line.gst_percent ? roundMoney(((line.rate || 0) * (100 + line.gst_percent)) / 100) : roundRate(line.rate || 0);

/** Whole paise in an amount of money. */
export const toPaise = (value: number): number => Math.round(roundMoney(value) * 100);

/** Adds amounts of money exactly, in paise. */
export function sumMoney(values: (number | undefined | null)[]): number {
  return values.reduce<number>((paise, v) => paise + toPaise(v || 0), 0) / 100;
}

/** Adds quantities exactly, in thousandths. */
export function sumQty(values: (number | undefined | null)[]): number {
  return values.reduce<number>((milli, v) => milli + Math.round(roundQty(v || 0) * 1000), 0) / 1000;
}

/** a − b for quantities, without leftovers: 111.72 − 111.7 is 0.02, not 0.0199999. */
export const subtractQty = (a: number, b: number): number => sumQty([a, -(b || 0)]);

/**
 * What arrived against what was due, as a shortfall or an excess to 3 decimals: 124.78 of 125 is 0.22 short, never
 * 0.21999999999999886 (client 11 Dec, item 10a).
 */
export function receiptDifference(due: number, arrived: number): { short: number; excess: number } {
  const left = subtractQty(due, arrived);
  return { short: left > 0 ? left : 0, excess: left < 0 ? -left : 0 };
}

/** a − b for money, to the paisa. */
export const subtractMoney = (a: number, b: number): number => sumMoney([a, -(b || 0)]);

/** A PO line's amount before tax: quantity × rate, to the paisa. */
export function lineAmount(quantity: number, rate: number): number {
  return roundMoney((quantity || 0) * (rate || 0));
}

/** The GST on a line's amount, to the paisa. */
export function lineTax(quantity: number, rate: number, gstPercent: number): number {
  return roundMoney((lineAmount(quantity, rate) * (gstPercent || 0)) / 100);
}

export interface PricedLine {
  quantity: number;
  rate: number;
  gst_percent: number;
  freight_amount?: number;
}

/**
 * What `qty` units of a PO line are worth: amount, its GST and the same share of the line's freight. At the line's
 * full quantity this is exactly the line's part of the PO total, so the lots received against it add up to it.
 */
export function lineValueAt(line: PricedLine, qty: number): number {
  const freight = line.quantity > 0 ? roundMoney(((line.freight_amount || 0) * qty) / line.quantity) : 0;
  return sumMoney([lineAmount(qty, line.rate), lineTax(qty, line.rate, line.gst_percent), freight]);
}

/** A charge under a PO's lines, as the totals need it. */
export interface PricedCharge {
  kind: 'freight' | 'other';
  amount: number;
  gst_percent: number;
}

/** The GST on a charge, to the paisa. */
export function chargeTax(charge: Pick<PricedCharge, 'amount' | 'gst_percent'>): number {
  return roundMoney(((charge.amount || 0) * (charge.gst_percent || 0)) / 100);
}

/** A charge with its GST. */
export function chargeTotal(charge: Pick<PricedCharge, 'amount' | 'gst_percent'>): number {
  return sumMoney([charge.amount, chargeTax(charge)]);
}

export interface POTotals {
  /** Items value: quantity × rate. */
  base: number;
  /** GST on the items. */
  tax: number;
  /** Freight before GST: the freight row, and any freight an old PO typed on its lines. */
  freight: number;
  /** Other charges before GST. */
  otherCharges: number;
  /** GST on the freight and other charges. */
  chargesTax: number;
  grandTotal: number;
}

/**
 * A PO's totals (Changes.pdf 2.6), in the order they print: items value, GST on items, freight, other charges, GST
 * on charges and the grand total, which is exactly their sum. Freight an old PO typed on its lines counts as freight
 * at 0% GST, so an old PO's grand total does not change.
 */
export function poTotals(lines: PricedLine[], charges: PricedCharge[] = []): POTotals {
  const base = sumMoney(lines.map((l) => lineAmount(l.quantity, l.rate)));
  const tax = sumMoney(lines.map((l) => lineTax(l.quantity, l.rate, l.gst_percent)));
  const freight = sumMoney([...lines.map((l) => l.freight_amount), ...charges.filter((c) => c.kind === 'freight').map((c) => c.amount)]);
  const otherCharges = sumMoney(charges.filter((c) => c.kind === 'other').map((c) => c.amount));
  const chargesTax = sumMoney(charges.map(chargeTax));
  return { base, tax, freight, otherCharges, chargesTax, grandTotal: sumMoney([base, tax, freight, otherCharges, chargesTax]) };
}

/**
 * How a PO's charges are shared across its lines, by items value: each line carries the part of the charges (with
 * their GST) that its quantity × rate is of the items value, and the last line takes the paisa left by rounding, so
 * the parts add up to the charges exactly. Within a line the part goes with the quantity, so a part delivery carries
 * the charges in proportion to the value received. With no items value, the first line carries them all.
 */
export function chargesShareByLine(lines: Pick<PricedLine, 'quantity' | 'rate'>[], charges: Pick<PricedCharge, 'amount' | 'gst_percent'>[]): number[] {
  const total = sumMoney(charges.map(chargeTotal));
  const values = lines.map((l) => lineAmount(l.quantity, l.rate));
  const itemsValue = sumMoney(values);
  if (total === 0 || lines.length === 0) return lines.map(() => 0);
  if (itemsValue <= 0) return lines.map((_, i) => (i === 0 ? total : 0));
  const last = values.reduce((at, v, i) => (v > 0 ? i : at), 0);
  const shares = values.map((v, i) => (i === last ? 0 : roundMoney((total * v) / itemsValue)));
  shares[last] = subtractMoney(total, sumMoney(shares));
  return shares;
}

/**
 * A number typed into a box: '' (or only spaces) is nothing, commas and spaces are ignored, anything else that is
 * not a number is nothing. The value is never rounded here: a field shows exactly what was typed.
 */
export function parseNumberInput(text: string | number | undefined | null): number | undefined {
  if (typeof text === 'number') return Number.isFinite(text) ? text : undefined;
  const cleaned = String(text ?? '').replace(/[,\s]/g, '');
  if (cleaned === '' || cleaned === '.' || cleaned === '-') return undefined;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : undefined;
}

/** How many decimals a typed number carries ("111.720" has 3). */
export function decimalsTyped(text: string): number {
  const match = String(text).trim().match(/\.(\d*)$/);
  return match ? match[1].length : 0;
}

/** A quantity as people read it: up to 3 decimals, none when whole, Indian grouping (1,11,720.5). */
export function formatQty(value: number | undefined | null): string {
  return roundQty(Number(value) || 0).toLocaleString('en-IN', { maximumFractionDigits: QTY_DECIMALS });
}

/** Money for files (CSV, PDF): two decimals, no symbol, no grouping. */
export function moneyText(value: number | undefined | null): string {
  return roundMoney(Number(value) || 0).toFixed(MONEY_DECIMALS);
}
