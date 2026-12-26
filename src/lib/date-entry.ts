/**
 * Dates typed as DD/MM/YYYY (Changes.pdf 1.3). The box shows and takes DD/MM/YYYY; what is saved stays YYYY-MM-DD.
 * Day and month are never swapped: 05/12/2026 is 5 December, always.
 */

/** YYYY-MM-DD as DD/MM/YYYY ('' stays ''). */
export function dateKeyToDisplay(key: string | undefined | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

const PART_LENGTHS = [2, 2, 4];

/**
 * What the box shows while a date is typed: digits only, the slashes added as he types ("09122026" shows
 * 09/12/2026). A slash typed after one digit closes that part ("9/12/2026" is 09/12/2026).
 */
export function maskDateTyping(raw: string): string {
  const cleaned = raw.replace(/[^\d/]/g, '');
  const parts: string[] = [];
  let current = '';
  for (const ch of cleaned) {
    if (parts.length === 3) break;
    if (ch === '/') {
      if (parts.length < 2 && current) {
        parts.push(current.padStart(2, '0'));
        current = '';
      }
      continue;
    }
    if (current.length === PART_LENGTHS[parts.length]) {
      parts.push(current);
      current = '';
      if (parts.length === 3) break;
    }
    current += ch;
  }
  if (current && parts.length < 3) parts.push(current);
  let text = parts.join('/');
  // A slash just typed after a finished day or month stays on screen
  if (cleaned.endsWith('/') && parts.length > 0 && parts.length < 3 && parts[parts.length - 1].length === 2) text += '/';
  return text;
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The date a typed DD/MM/YYYY stands for, as YYYY-MM-DD, or why it is no date. An empty box is ''. */
export function parseDisplayDate(text: string): { key: string; problem?: undefined } | { key?: undefined; problem: string } {
  const trimmed = text.trim();
  if (!trimmed) return { key: '' };
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!m) return { problem: 'Type the date as DD/MM/YYYY, for example 09/12/2026.' };
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1900 || year > 2100) return { problem: `${trimmed} is not a date: check the year.` };
  if (month < 1 || month > 12) return { problem: `${trimmed} is not a date: there is no month ${m[2]}.` };
  if (day < 1 || day > daysInMonth(year, month)) return { problem: `${trimmed} is not a date: that month has no day ${m[1]}.` };
  return { key: `${m[3]}-${m[2]}-${m[1]}` };
}

/** Why a date is outside the days allowed, or undefined when it is inside. Keys compare as text (YYYY-MM-DD). */
export function dateLimitProblem(key: string, min?: string, max?: string): string | undefined {
  if (!key) return undefined;
  if (min && key < min) return `Pick a date from ${dateKeyToDisplay(min)}${max ? ` to ${dateKeyToDisplay(max)}` : ''}.`;
  if (max && key > max) return `Pick a date up to ${dateKeyToDisplay(max)}.`;
  return undefined;
}

/** A month (YYYY-MM) moved by so many months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** A month (YYYY-MM) as calendar weeks from Monday: its days as YYYY-MM-DD, null where the week lies outside it. */
export function calendarWeeks(month: string): (string | null)[][] {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const days = Array.from({ length: daysInMonth(y, m) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
