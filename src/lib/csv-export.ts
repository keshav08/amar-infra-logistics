const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?%?$/;

/**
 * Escapes a single cell value for RFC 4180 CSV output.
 * Text that spreadsheets would execute as a formula (=, +, -, @) is prefixed with an apostrophe so
 * vendor, site or item names cannot inject formulas; real numbers and percentages are left as they are.
 */
function escapeCsvCell(value: string | number | null | undefined): string {
  // A number is written without binary noise (111.72, never 111.71999999999999); nothing is rounded off
  let str =
    value === null || value === undefined
      ? ''
      : typeof value === 'number'
        ? Number.isFinite(value)
          ? String(Number(value.toPrecision(15)))
          : ''
        : String(value);
  if (typeof value === 'string' && FORMULA_PREFIX.test(str) && !PLAIN_NUMBER.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Builds CSV text (without BOM) from headers and rows. */
export function buildCsv(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): string {
  return [headers.map(escapeCsvCell).join(','), ...rows.map((row) => row.map(escapeCsvCell).join(','))].join('\n');
}

/**
 * Generates and downloads a UTF-8 CSV file in the browser.
 */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([`\uFEFF${buildCsv(headers, rows)}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
