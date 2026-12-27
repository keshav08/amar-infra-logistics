'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Download } from 'lucide-react';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import { mainButton, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { useAuth } from '@/context/AuthContext';
import { allFindings, CHECKS, isOf, markedRecords, type CheckId, type Finding } from '@/lib/audit-checks';
import { auditFile } from '@/lib/audit-file';
import { NOT_CHECKED } from '@/lib/audit-marks';
import { dbStore } from '@/lib/db-store';
import { nameOfRecord, type RecordRef } from '@/lib/explorer-records';
import { setOf, type Explorer, type ExploreRow, type SetId } from '@/lib/explorer-sets';
import type { PlaceRef } from '@/lib/place-page';
import { saveFile } from '@/lib/share-file';
import { sortNamesAZ } from '@/lib/sort-az';
import { formatDate, formatINR } from '@/lib/utils';
import { dateRangeSaid } from './dates-said';
import { keptPlace, useExplorer, type Place } from './explore-place';
import { labelClass, linkClass, Panel, Pills } from './ExploreParts';
import { MarkSign } from './MarkPanel';
import { RecordPanel } from './RecordPanel';
import { useSay } from './use-say';

type Look = 'open' | 'question' | 'checked';
interface Choice {
  look: Look;
  check: CheckId | 'all';
  site: string;
  party: string;
}
const FIRST: Choice = { look: 'open', check: 'all', site: '', party: '' };
/** Kept while the app is open, for the login that chose it. */
let kept: { userId: string; choice: Choice } | undefined;

/** One record with all there is to check on it. */
interface Item extends RecordRef {
  row: ExploreRow;
  findings: Finding[];
}
function byRecord(findings: readonly Finding[]): Item[] {
  const out = new Map<string, Item>();
  for (const f of findings) {
    const key = `${f.set}|${f.id}`;
    const held = out.get(key);
    if (held) held.findings.push(f);
    else out.set(key, { set: f.set, id: f.id, row: f.row, findings: [f] });
  }
  return [...out.values()];
}

/**
 * The Auditor's first screen (Sunny, 27 Dec): the records that need a look, why, and what was asked or checked already.
 * A mark is the Auditor's own; no record is changed.
 */
export function ChecksScreen({ onLifecycle, onExplore }: { onLifecycle: (id: string) => void; onExplore: () => void }) {
  const { currentUser } = useAuth();
  const say = useSay();
  const userId = currentUser?.id ?? '';
  const explorer = useExplorer();
  const [choice, setChoice] = useState<Choice>(() => (kept?.userId === userId ? kept.choice : FIRST));
  const [records, setRecords] = useState<RecordRef[]>([]);
  const [fileOpen, setFileOpen] = useState(false);
  const [done, setDone] = useState<(RecordRef & { name: string }) | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    kept = { userId, choice };
  }, [userId, choice]);
  const { look, check, site, party } = choice;
  const set = (next: Partial<Choice>) => setChoice((held) => ({ ...held, ...next }));
  const { range } = explorer;

  const { items, outside, questions, checked } = useMemo(() => {
    const where = { site, party };
    const all = allFindings(explorer).filter((f) => isOf(explorer, f.row, where));
    const inDates = all.filter((f) => f.day >= range.from && f.day <= range.to);
    const open = (list: Item[]) => list.filter((i) => i.row.cells.mark === NOT_CHECKED);
    const inItems = byRecord(inDates);
    const marked = (state: 'checked' | 'question') => {
      const why = new Map(byRecord(all).map((i) => [`${i.set}|${i.id}`, i.findings]));
      return markedRecords(explorer, state, where).map((m): Item => ({ ...m, findings: why.get(`${m.set}|${m.id}`) ?? [] }));
    };
    return { items: inItems, outside: open(byRecord(all)).length - open(inItems).length, questions: marked('question'), checked: marked('checked') };
  }, [explorer, range, site, party]);
  const open = items.filter((i) => i.row.cells.mark === NOT_CHECKED);
  const looked = items.length - open.length;
  const inLook = look === 'open' ? open : look === 'question' ? questions : checked;
  const hasCheck = (i: Item, id: CheckId) => i.findings.some((f) => f.check === id);
  const kinds = CHECKS.map((c) => ({ ...c, n: inLook.filter((i) => hasCheck(i, c.id)).length })).filter((c) => c.n > 0 || c.id === check);
  const list = check === 'all' ? inLook : inLook.filter((i) => hasCheck(i, check));
  const paged = usePagedRows(list, JSON.stringify([choice, range]));

  const names = useMemo(() => {
    const rows = [...allFindings(explorer).map((f) => f.row), ...markedRecords(explorer, 'question').map((m) => m.row), ...markedRecords(explorer, 'checked').map((m) => m.row)];
    const of = (id: 'site' | 'party', chosen: string) => sortNamesAZ([...new Set([...rows.map((r) => r.cells[id]).filter((v): v is string => typeof v === 'string' && v !== ''), ...(chosen ? [chosen] : [])])]);
    return { sites: of('site', site), parties: of('party', party) };
  }, [explorer, site, party]);

  const mark = (to: RecordRef, name: string, state?: 'checked') => {
    try {
      dbStore.setAuditMark(currentUser, { set: to.set, id: to.id, name }, state);
      setDone(state ? { set: to.set, id: to.id, name } : null);
      setProblem('');
    } catch (err) {
      setProblem(err instanceof Error ? say(err.message) : say('It could not be saved.'));
    }
  };
  const inExplore = (place: Place) => {
    keptPlace.at = { userId, place };
    onExplore();
  };
  const looks: { id: Look; label: string }[] = [
    { id: 'open', label: `${say('To check')} (${open.length})` },
    { id: 'question', label: `${say('Questions')} (${questions.length})` },
    { id: 'checked', label: `${say('Checked')} (${checked.length})` },
  ];
  const note = CHECKS.find((c) => c.id === check)?.note;
  return (
    <div className="space-y-4" data-testid="checks-screen">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{say('To check')}</h1>
          <p className="text-sm text-fg-muted mt-0.5" data-testid="checks-progress">
            {dateRangeSaid(say, range)}. {items.length > 0 && say('{n} of {all} looked at.', { n: looked, all: items.length })}
          </p>
        </div>
        <button type="button" aria-expanded={fileOpen} onClick={() => setFileOpen(!fileOpen)} className={plainButton} data-testid="checks-open-file">
          <Download className="w-4 h-4" aria-hidden="true" /> {say('Audit file')}
        </button>
      </div>
      {fileOpen && <FilePanel explorer={explorer} site={site} party={party} onClose={() => setFileOpen(false)} />}

      <Pills label={say('What to show')} items={looks} value={look} testId="checks-look" onPick={(id) => { set({ look: id, check: 'all' }); setDone(null); }} />
      <div className="grid grid-cols-2 gap-2 sm:max-w-xl">
        <label className="block min-w-0">
          <span className={labelClass}>{say('Site')}</span>
          <select value={site} onChange={(e) => set({ site: e.target.value })} className={`${filterFieldClass} h-11`} data-testid="checks-site">
            <option value="">{say('All sites')}</option>
            {names.sites.map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
        <label className="block min-w-0">
          <span className={labelClass}>{say('Party')}</span>
          <select value={party} onChange={(e) => set({ party: e.target.value })} className={`${filterFieldClass} h-11`} data-testid="checks-party">
            <option value="">{say('All parties')}</option>
            {names.parties.map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {kinds.length > 0 && <Pills label={say('Why')} items={[{ id: 'all' as const, label: `${say('All')} (${inLook.length})` }, ...kinds.map((c) => ({ id: c.id, label: `${say(c.label)} (${c.n})` }))]} value={check} testId="checks-kind" onPick={(id: CheckId | 'all') => set({ check: id })} />}
      {note && <p className={noteClass}>{say(note)}</p>}

      <div role="status" className="empty:hidden">
        {done && (
          <p className="flex flex-wrap items-center gap-x-3 text-sm font-bold text-fg" data-testid="checks-done">
            {say('{what} is marked as checked.', { what: done.name })}
            <button type="button" onClick={() => mark(done, done.name)} className={linkClass} data-testid="checks-undo">
              {say('Undo')}
            </button>
          </p>
        )}
      </div>
      {problem && <p role="alert" className="text-sm font-bold text-rose-700 dark:text-rose-400">{problem}</p>}

      {list.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted" data-testid="checks-empty">
          {look === 'open' ? (items.length > 0 ? say('Everything found for these dates has been looked at.') : say('Nothing to check was found for these dates.')) : look === 'question' ? say('There are no open questions. Open a record to ask one.') : say('Nothing is marked as checked yet.')}
        </p>
      ) : (
        <div className="rounded-2xl border border-line bg-surface overflow-hidden">
          <ul className="divide-y divide-line-subtle">
            {paged.rows.map((item) => (
              <ItemRow key={`${item.set}|${item.id}`} item={item} onOpen={() => setRecords([{ set: item.set, id: item.id }])} onChecked={look === 'open' ? (name) => mark(item, name, 'checked') : undefined} />
            ))}
          </ul>
          <ShowMore paged={paged} className="border-t border-line-subtle" words={(n, left) => say('Show {n} more of {left}', { n, left })} />
        </div>
      )}
      <p className={noteClass}>
        {look === 'open' ? (outside > 0 ? say('{n} more to check outside these dates.', { n: outside }) : '') : say('These are shown whatever dates are chosen at the top.')} {say('Each is something to look at, not always a mistake.')}
      </p>

      {records.length > 0 && (
        <RecordPanel
          explorer={explorer}
          stack={records}
          onOpen={(to) => setRecords((held) => [...held, to])}
          onBack={() => setRecords((held) => held.slice(0, -1))}
          onClose={() => setRecords([])}
          onView={(spec) => inExplore({ trail: [{ spec }], records: [] })}
          onLifecycle={onLifecycle}
          onPage={(page: PlaceRef) => inExplore({ trail: [], records: [], page })}
        />
      )}
    </div>
  );
}

/** What the record is, in the singular: "Bill 118". */
const kindOf = (id: SetId) => setOf(id).noun[0];

function ItemRow({ item, onOpen, onChecked }: { item: Item; onOpen: () => void; onChecked?: (name: string) => void }) {
  const say = useSay();
  const { row } = item;
  const { cells } = row;
  const name = nameOfRecord(setOf(item.set), row);
  const amount = typeof cells.amount === 'number' && cells.amount ? formatINR(cells.amount) : '';
  const about = [cells.date ? formatDate(String(cells.date)) : '', cells.party === name ? '' : cells.party, cells.site, amount].filter(Boolean).join(', ');
  return (
    <li className="flex items-center gap-2 pr-3 sm:pr-4" data-testid="checks-row">
      <button type="button" onClick={onOpen} className="flex-1 min-w-0 flex items-center gap-2 text-left p-3 sm:p-4 hover:bg-surface-muted">
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-extrabold text-fg break-words">
            <MarkSign mark={cells.mark} />
            {name} <span className="text-xs font-medium text-fg-muted">{say(kindOf(item.set))}</span>
          </span>
          {item.findings.map((f) => (
            <span key={f.check} className="block text-sm text-fg break-words">
              <span className="font-bold">{say(CHECKS.find((c) => c.id === f.check)!.label)}</span>
              {f.why && `: ${say(f.why, f.fill)}`}
            </span>
          ))}
          {cells.markNote && <span className="block text-sm text-fg break-words">{cells.markNote}</span>}
          <span className={`block ${noteClass} break-words`}>{about}</span>
          {cells.markBy && <span className={`block ${noteClass}`}>{say('Audited by')}: {cells.markBy}</span>}
        </span>
        <ChevronRight className="w-4 h-4 text-fg-muted shrink-0" aria-hidden="true" />
      </button>
      {onChecked && (
        <button type="button" onClick={() => onChecked(name)} aria-label={say('Mark {what} as checked', { what: name })} className={`${plainButton} shrink-0 max-sm:!px-3`} data-testid="checks-mark">
          <Check className="w-4 h-4" aria-hidden="true" /> <span className="max-sm:sr-only">{say('Checked')}</span>
        </button>
      )}
    </li>
  );
}

function FilePanel({ explorer, site, party, onClose }: { explorer: Explorer; site: string; party: string; onClose: () => void }) {
  const say = useSay();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const download = async () => {
    setBusy(true);
    setMessage('');
    // The button shows it is working before a long file takes over the phone
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const file = auditFile(explorer, { site, party });
      saveFile(file);
      setMessage(say('{file} is downloaded.', { file: file.name }));
    } catch (err) {
      console.error('The audit file could not be made', err);
      setMessage(say('The file could not be made. Try fewer dates.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={say('Audit file')} onClose={onClose} testId="checks-file">
      <p className="text-sm text-fg">
        <span className="font-bold">{[site || say('All sites'), party || say('All parties')].join(', ')}</span>. {dateRangeSaid(say, explorer.range)}.
      </p>
      <p className={noteClass}>{say('One Excel file with what to check, the open questions, and every requirement, PO, challan, delivery, bill and payment. Choose the site and the party below, and the dates at the top.')}</p>
      <button type="button" disabled={busy} onClick={() => void download()} className={mainButton} data-testid="checks-file-go">
        <Download className="w-4 h-4" aria-hidden="true" /> {busy ? say('Making it') : say('Download Excel')}
      </button>
      <p role="status" className="text-sm font-bold text-fg break-words empty:hidden" data-testid="checks-file-message">
        {message}
      </p>
    </Panel>
  );
}
