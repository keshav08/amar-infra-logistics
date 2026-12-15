/**
 * Reads the first sheet of an Excel file (.xlsx) as CSV text (enhancement 10, 15 Dec), so opening stock can be
 * imported straight from Excel, not only from a CSV saved out of it. No library: an .xlsx is a zip of XML parts; its
 * parts are stored or deflated, and the browser's DecompressionStream inflates them. Dates in a "Date" column, which
 * Excel keeps as day numbers, come out as YYYY-MM-DD.
 */

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  offset: number;
}

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

function zipEntries(bytes: Uint8Array): ZipEntry[] {
  // The end-of-central-directory record is in the last 64 KB
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('This is not an Excel (.xlsx) file.');
  const count = u16(bytes, end + 10);
  let p = u32(bytes, end + 16);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(bytes, p) !== 0x02014b50) throw new Error('The Excel file is damaged.');
    const method = u16(bytes, p + 10);
    const compressedSize = u32(bytes, p + 20);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const offset = u32(bytes, p + 42);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, compressedSize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readEntry(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
  const p = entry.offset;
  if (u32(bytes, p) !== 0x04034b50) throw new Error('The Excel file is damaged.');
  const start = p + 30 + u16(bytes, p + 26) + u16(bytes, p + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method === 8) return new TextDecoder().decode(await inflateRaw(data));
  throw new Error('This Excel file is packed in a way the app cannot read: save it again from Excel, or as CSV.');
}

const decodeXml = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** The text of an element's <t> parts (a rich-text string has several). */
const textOf = (xml: string) => decodeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

function columnIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** An Excel day number as YYYY-MM-DD (1900 date system). */
export function excelDay(serial: number): string {
  const ms = Math.round((serial - 25569) * 86_400_000);
  return new Date(ms).toISOString().slice(0, 10);
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The first sheet's rows, as text cells. */
export async function readXlsxRows(bytes: Uint8Array): Promise<string[][]> {
  const entries = zipEntries(bytes);
  const find = (name: string) => entries.find((e) => e.name === name);
  const shared: string[] = [];
  const sst = find('xl/sharedStrings.xml');
  if (sst) for (const m of (await readEntry(bytes, sst)).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));

  // The first sheet in the workbook's order, through its relationship; else sheet1.xml
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const workbook = find('xl/workbook.xml');
  const rels = find('xl/_rels/workbook.xml.rels');
  if (workbook && rels) {
    const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(await readEntry(bytes, workbook))?.[1];
    const relXml = await readEntry(bytes, rels);
    const rel = rid ? [...relXml.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1]).find((a) => a.includes(`Id="${rid}"`)) : undefined;
    const target = rel ? /Target="([^"]+)"/.exec(rel)?.[1] : undefined;
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = find(sheetPath) ?? entries.find((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.name));
  if (!sheet) throw new Error('The Excel file has no sheet.');
  const xml = await readEntry(bytes, sheet);

  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    let next = 0;
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : next;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = '';
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = textOf(body);
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else text = v !== undefined ? decodeXml(v) : '';
      row[col] = text;
      next = col + 1;
    }
    rows.push(Array.from(row, (c) => c ?? ''));
  }
  // Drop trailing empty rows
  while (rows.length && rows[rows.length - 1].every((c) => !c.trim())) rows.pop();
  return rows;
}

/** The first sheet as CSV text, with a "Date" column's day numbers written as YYYY-MM-DD. */
export async function xlsxToCsv(bytes: Uint8Array): Promise<string> {
  const rows = await readXlsxRows(bytes);
  const header = rows[0] ?? [];
  const dateCols = new Set(header.map((h, i) => (/date/i.test(h) ? i : -1)).filter((i) => i >= 0));
  return rows
    .map((row, r) =>
      row
        .map((cell, c) => (r > 0 && dateCols.has(c) && /^\d+(\.\d+)?$/.test(cell) ? excelDay(Number(cell)) : cell))
        .map(csvCell)
        .join(',')
    )
    .join('\n');
}
