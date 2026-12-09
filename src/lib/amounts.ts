/**
 * Quantities, rates and money, as the business counts them: quantities to 3 decimals (111.72 CUM, 0.025 MT), rates
 * and money to the paisa. Sums are done in whole paise (or thousandths of a unit), so floating-point leftovers such
 * as 111.71999999 never reach a field, a total or a comparison. Forms, the finance rules, PDFs and exports all use
 * these, so a figure means the same thing everywhere.
 */

export const QTY_DECIMALS = 3;
export const RATE_DECIMALS = 2;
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
/** A rate to the paisa. */
export const roundRate = (value: number): number => roundTo(value, RATE_DECIMALS);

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

/** A PO's totals from its lines: items value, GST, freight and the grand total, which is exactly their sum. */
export function poTotals(lines: PricedLine[]): { base: number; tax: number; freight: number; grandTotal: number } {
  const base = sumMoney(lines.map((l) => lineAmount(l.quantity, l.rate)));
  const tax = sumMoney(lines.map((l) => lineTax(l.quantity, l.rate, l.gst_percent)));
  const freight = sumMoney(lines.map((l) => l.freight_amount));
  return { base, tax, freight, grandTotal: sumMoney([base, tax, freight]) };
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
