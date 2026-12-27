import { CHECKS, findingsFor, isOf, markedRecords, type Where } from './audit-checks';
import { MARK_WORDS } from './audit-marks';
import { rangeText } from './dashboard-export';
import { findRows, listTable, startSpec, tableSheet, type Table } from './explorer';
import { nameOfRecord } from './explorer-records';
import { inEnglish } from './explorer-words';
import { setOf, type Explorer, type SetId } from './explorer-sets';
import { XLSX_TYPE, xlsxBytes, type XlsxCell } from './xlsx-writer';

/**
 * One Excel file for an audit (Sunny, 27 Dec): what to check, the open questions, and every record of the dates chosen,
 * for one site, one party or all of them. In English, like every file of the app.
 */
const LISTS: SetId[] = ['requirements', 'orders', 'challans', 'deliveries', 'returns', 'bills', 'payments', 'advances', 'credit-notes'];

export function auditFile(explorer: Explorer, where: Where, at = new Date()): { name: string; type: string; bytes: Uint8Array } {
  const { range } = explorer;
  const findings = findingsFor(explorer, where);
  // A record found for two reasons is one record, as on the screen
  const records = new Map(findings.map((f) => [`${f.set}|${f.id}`, f.row]));
  const questions = markedRecords(explorer, 'question', where);
  const label = (id: string) => CHECKS.find((c) => c.id === id)!.label;
  const cells = (set: SetId, id: string) => explorer.rows(set).find((r) => r.id === id)!.cells;
  const toCheck: Table = {
    columns: [{ label: 'What to check', kind: 'text' }, { label: 'Date', kind: 'day' }, { label: 'Kind', kind: 'text' }, { label: 'Record', kind: 'text' }, { label: 'Site', kind: 'text' }, { label: 'Party', kind: 'text' }, { label: 'Why', kind: 'text' }, { label: 'Amount', kind: 'money' }, { label: 'Audit', kind: 'text' }, { label: 'Audit note', kind: 'text' }, { label: 'Audited by', kind: 'text' }],
    rows: findings.map((f) => [label(f.check), f.day, setOf(f.set).title, nameOfRecord(setOf(f.set), f.row), f.row.cells.site, f.row.cells.party, inEnglish(f.why, f.fill), f.amount, f.row.cells.mark, f.row.cells.markNote, f.row.cells.markBy]),
  };
  const asked: Table = {
    columns: [{ label: 'Kind', kind: 'text' }, { label: 'Record', kind: 'text' }, { label: 'Date', kind: 'day' }, { label: 'Site', kind: 'text' }, { label: 'Party', kind: 'text' }, { label: 'Amount', kind: 'money' }, { label: 'Question', kind: 'text' }, { label: 'Asked by', kind: 'text' }],
    rows: questions.map((q) => { const c = cells(q.set, q.id); return [setOf(q.set).title, nameOfRecord(setOf(q.set), q.row), c.date, c.site, c.party, c.amount, c.markNote, c.markBy]; }),
  };
  const of = (id: SetId) => {
    // Cancelled POs and credit notes taken back are in an audit too
    const spec = { ...startSpec(id), filters: [] };
    const rows = findRows(explorer.rows(id), spec, range).rows.filter((r) => isOf(explorer, r, where));
    const cols = setOf(id).fields.map((f) => f.id);
    return { rows, sheet: tableSheet(setOf(id).title, listTable(rows, { ...spec, cols })) };
  };
  // A delete keeps no site or party, so a file for one of them says where to find them instead
  const lists = [...LISTS, ...(where.site ? [] : (['bank-changes'] as const)), ...(where.site || where.party ? [] : (['deleted'] as const))].map((id) => ({ id, ...of(id) }));
  const title = [where.site, where.party].filter(Boolean).join(', ') || 'All sites and parties';
  const about: XlsxCell[][] = [
    ['Amar Infra, audit file'],
    ['For', title],
    ['Dates', rangeText(range)],
    ['Taken on', at.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })],
    ['Records to check', records.size],
    ['Of these, checked', [...records.values()].filter((r) => r.cells.mark === MARK_WORDS.checked).length],
    ['Open questions', questions.length],
    ...lists.map(({ id, rows }): XlsxCell[] => [setOf(id).title, rows.length]),
    ['Note', 'Records are those of the dates above. Open questions are here whatever the date of their record.'],
    ...(where.site || where.party ? [['Note', 'Deleted entries are kept without their site and party: they are in the file for all sites and parties.']] : []),
  ];
  const sheets = [{ name: 'About', rows: about, widths: [24, 90], boldRows: [0] }, tableSheet('To check', toCheck), tableSheet('Questions', asked), ...lists.map((l) => l.sheet)];
  const name = `AmarInfra_Audit_${title.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60)}`;
  return { name: `${name}.xlsx`, type: XLSX_TYPE, bytes: xlsxBytes(sheets, at) };
}
