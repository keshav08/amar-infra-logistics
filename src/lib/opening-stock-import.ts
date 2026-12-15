import type { StockLedgerEntry } from '@/types';
import { formatQty, roundMoney, roundQty } from './amounts';
import { mergedItemKey } from './head-office-stock';

/**
 * Opening stock from a file (T.D note, decision G): a CSV (Excel's "Save as CSV") whose first row names the columns
 * Item, Unit and Quantity, with Date and Rate if there are any. Nothing is written by reading it: the preview sorts
 * each row into what will be added, what matches an item already entered, and what cannot be read, and only the
 * rows to add are saved, when confirmed.
 */

export interface OpeningImportRow {
  line: number;
  itemName: string;
  unit: string;
  qty: number;
  /** yyyy-mm-dd */
  date: string;
  rate?: number;
}

export interface OpeningImportPreview {
  added: OpeningImportRow[];
  /** Rows already entered (existingId: the opening stock row it matches), or twice in the file. */
  matches: { row: OpeningImportRow; existing: string; existingId?: string }[];
  unreadable: { line: number; text: string; problem: string }[];
  /** Why the whole file could not be read, if so. */
  problem?: string;
}

/** The rows of a CSV, quoted cells and line breaks in quotes included. A file pasted from Excel (tabs) reads too. */
export function parseDelimited(text: string): string[][] {
  const body = text.replace(/^﻿/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const HEADINGS: Record<keyof Omit<OpeningImportRow, 'line'>, RegExp> = {
  itemName: /^(item|items|item name|material|material name|description|particulars|name)$/,
  unit: /^(unit|units|uom)$/,
  qty: /^(qty|quantity|in hand|opening|opening stock|opening qty|stock|balance|closing stock)$/,
  date: /^(date|as of|as on|as of date)$/,
  rate: /^(rate|price|unit rate|rate rs|rate inr)$/,
};
const heading = (cell: string) =>
  cell
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A number as typed in a sheet: "1,200", "₹ 450.50", "Rs. 12". */
function readNumber(cell: string): number | undefined {
  const plain = cell.replace(/₹|rs\.?|inr|,|\s/gi, '');
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : undefined;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const realDay = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : undefined;
};

/** A day as typed in India: 2026-12-01, 01/12/2026, 1-12-26, 01.12.2026, 1 Dec 2026, 01-Dec-2026. Day before month. */
export function readDay(cell: string): string | undefined {
  const t = cell.trim().toLowerCase();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return realDay(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) return realDay(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s,-]+(\d{2}|\d{4})$/.exec(t);
  if (m && MONTHS.includes(m[2])) return realDay(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS.indexOf(m[2]) + 1, +m[1]);
  return undefined;
}

/**
 * The preview of a file: `existing` finds the opening stock already entered for an item (merges counted), `asOf` is
 * the day for rows without a date, and nothing may be dated after `today`.
 */
export function previewOpeningImport(
  text: string,
  { existing, asOf, today, aliases = {} }: { existing: (itemName: string) => StockLedgerEntry | undefined; asOf: string; today: string; aliases?: Record<string, string> }
): OpeningImportPreview {
  const preview: OpeningImportPreview = { added: [], matches: [], unreadable: [] };
  const rows = parseDelimited(text);
  const headerAt = rows.findIndex((r) => r.some((c) => c.trim()));
  const header = headerAt >= 0 ? rows[headerAt].map(heading) : [];
  const col = (key: keyof typeof HEADINGS) => header.findIndex((h) => HEADINGS[key].test(h));
  const at = { itemName: col('itemName'), unit: col('unit'), qty: col('qty'), date: col('date'), rate: col('rate') };
  if (at.itemName < 0 || at.qty < 0) {
    return { ...preview, problem: 'The first row must name the columns: Item, Unit and Quantity, with Date and Rate if you have them.' };
  }
  const seen = new Map<string, number>();
  rows.slice(headerAt + 1).forEach((cells, i) => {
    const line = headerAt + i + 2;
    if (!cells.some((c) => c.trim())) return;
    const cell = (n: number) => (n >= 0 ? (cells[n] ?? '').replace(/\s+/g, ' ').trim() : '');
    const text = cells.map((c) => c.trim()).filter(Boolean).join(', ');
    const unreadable = (problem: string) => preview.unreadable.push({ line, text, problem });
    const itemName = cell(at.itemName);
    const unit = cell(at.unit);
    const qty = readNumber(cell(at.qty));
    const date = cell(at.date) ? readDay(cell(at.date)) : asOf;
    const rate = cell(at.rate) ? readNumber(cell(at.rate)) : undefined;
    if (!itemName) return unreadable('No item name.');
    if (!unit) return unreadable('No unit.');
    if (qty === undefined) return unreadable(`The quantity "${cell(at.qty)}" is not a number.`);
    if (!(qty > 0)) return unreadable('The quantity is 0.');
    if (!date) return unreadable(`The date "${cell(at.date)}" cannot be read: write it as 01/12/2026.`);
    if (date > today) return unreadable('Dated after today.');
    if (cell(at.rate) && rate === undefined) return unreadable(`The rate "${cell(at.rate)}" is not a number.`);
    const row: OpeningImportRow = { line, itemName, unit, qty: roundQty(qty), date, ...(rate ? { rate: roundMoney(rate) } : {}) };
    const key = mergedItemKey(itemName, aliases);
    const entered = existing(itemName);
    if (entered) {
      preview.matches.push({ row, existingId: entered.id, existing: `already entered: ${formatQty(entered.opening_stock)} ${entered.unit}${entered.opening_entered_by ? `, by ${entered.opening_entered_by}` : ''}` });
    } else if (seen.has(key)) {
      preview.matches.push({ row, existing: `also on line ${seen.get(key)} of this file` });
    } else {
      seen.set(key, line);
      preview.added.push(row);
    }
  });
  return preview;
}
