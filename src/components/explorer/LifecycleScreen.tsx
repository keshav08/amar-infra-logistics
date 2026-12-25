'use client';

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Download, Search, SlidersHorizontal } from 'lucide-react';
import { ClearFilters, filterFieldClass } from '@/components/common/ListFilterBar';
import { mainButton, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { useAuth } from '@/context/AuthContext';
import { sortNamesAZ } from '@/lib/sort-az';
import { rangeText } from '@/lib/dashboard-export';
import { exploreFile, startSpec, type FileFormat, type ViewSpec } from '@/lib/explorer';
import { setOf } from '@/lib/explorer-sets';
import { AT_WORDS, lifeInDates, type LifeAt, type LifeRow } from '@/lib/requirement-lifecycle';
import { saveFile } from '@/lib/share-file';
import { formatINR } from '@/lib/utils';
import { keptPlace, useExplorer } from './explore-place';
import { labelClass, Panel } from './ExploreParts';
import { LifecycleDetail } from './LifecycleDetail';
import { dayCount, STEP_ICON, StepTrack } from './LifecycleParts';

const PAGE = 40;

type SortId = 'newest' | 'waiting' | 'needed' | 'amount';
const SORTS: { id: SortId; label: string; by: (a: LifeRow, b: LifeRow) => number; file: ViewSpec['sort'] }[] = [
  { id: 'newest', label: 'Newest first', by: () => 0, file: { f: 'date', down: true } },
  { id: 'waiting', label: 'Waiting longest', by: (a, b) => (b.since ? b.waited! : -1) - (a.since ? a.waited! : -1), file: { f: 'waited', down: true } },
  { id: 'needed', label: 'Needed soonest', by: (a, b) => (a.neededBy ?? '9').localeCompare(b.neededBy ?? '9'), file: { f: 'needed', down: false } },
  { id: 'amount', label: 'Largest amount', by: (a, b) => b.ordered - a.ordered, file: { f: 'amount', down: true } },
];

interface Choice {
  at: LifeAt | 'all';
  search: string;
  site: string;
  party: string;
  material: string;
  raisedBy: string;
  late: boolean;
  missing: boolean;
  sort: SortId;
  /** Those still going on from before the dates chosen, and POs raised without a requirement. */
  open: boolean;
  loose: boolean;
  shown: number;
  openId?: string;
}
const FIRST: Choice = { at: 'all', search: '', site: '', party: '', material: '', raisedBy: '', late: false, missing: false, sort: 'newest', open: true, loose: false, shown: PAGE };
const NO_FILTER = { search: '', site: '', party: '', material: '', raisedBy: '', late: false, missing: false };
/** Kept while the app is open, for the login that chose it. */
let kept: { userId: string; choice: Choice } | undefined;

const TILES: (LifeAt | 'all')[] = ['all', 'approved', 'ordered', 'sent', 'received', 'billed', 'paid', 'finished'];

/** Matches everything but the step, so the tiles can say how many stand at each. */
function matches(r: LifeRow, c: Choice): boolean {
  if (c.site && r.site !== c.site) return false;
  if (c.party && !r.parties.includes(c.party)) return false;
  if (c.material && !r.materials.includes(c.material)) return false;
  if (c.raisedBy && r.raisedBy !== c.raisedBy) return false;
  if (c.late && !r.lateBy) return false;
  if (c.missing && !r.missing.length) return false;
  const words = c.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [r.number, r.site, r.subject, ...r.materials, ...r.parties, r.raisedBy, r.where, ...r.pos.flatMap((p) => [p.po_number, ...p.items.map((i) => i.item_name)]), ...(r.requirement?.items ?? []).map((i) => i.item_name)].join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
}

/**
 * The Data explorer's second tab (Sunny, 25 Dec): every requirement with the seven steps it goes through, how many
 * stand at each step, and one tap to all that happened on it. It only reads.
 */
export function LifecycleScreen({ openId, onExplore }: { openId?: string; onExplore: () => void }) {
  const { currentUser } = useAuth();
  const userId = currentUser?.id ?? '';
  const explorer = useExplorer();
  const [choice, setChoice] = useState<Choice>(() => ({ ...(kept?.userId === userId ? kept.choice : FIRST), ...(openId !== undefined ? { openId } : {}) }));
  const [panel, setPanel] = useState<'filters' | 'download' | null>(null);
  const [scroll, setScroll] = useState(0);
  useEffect(() => {
    kept = { userId, choice };
  }, [userId, choice]);
  const set = (next: Partial<Choice>) => setChoice((held) => ({ ...held, shown: PAGE, ...next }));

  const rows = explorer.life();
  const { range } = explorer;
  const { inDates, openBefore, loose } = useMemo(() => {
    const all = lifeInDates(rows, range);
    const real = (r: LifeRow) => Boolean(r.requirement);
    const shownNow = [...all.inDates, ...(choice.open ? all.openBefore : [])];
    return { ...all, openBefore: all.openBefore.filter((r) => real(r) || choice.loose), loose: shownNow.filter((r) => !real(r)).length };
  }, [rows, range, choice.open, choice.loose]);
  const pool = useMemo(() => [...inDates, ...(choice.open ? openBefore : [])].filter((r) => choice.loose || r.requirement), [inDates, openBefore, choice.open, choice.loose]);
  // Typing in the search stays quick on a long list
  const settled = useDeferredValue(choice);
  const found = useMemo(() => pool.filter((r) => matches(r, settled)), [pool, settled]);
  const counts = useMemo(() => {
    const n = new Map<LifeAt, number>();
    for (const r of found) n.set(r.at, (n.get(r.at) ?? 0) + 1);
    return n;
  }, [found]);
  const list = useMemo(() => {
    const at = found.filter((r) => settled.at === 'all' || r.at === settled.at);
    return settled.sort === 'newest' ? at.sort((a, b) => b.raisedOn.localeCompare(a.raisedOn)) : at.sort(SORTS.find((s) => s.id === settled.sort)!.by);
  }, [found, settled.at, settled.sort]);

  const opened = choice.openId !== undefined ? rows.find((r) => r.id === choice.openId || r.pos.some((p) => p.id === choice.openId)) : undefined;
  if (opened) {
    return (
      <LifecycleDetail
        key={opened.id}
        row={opened}
        explorer={explorer}
        onBack={() => {
          set({ openId: undefined, shown: choice.shown });
          requestAnimationFrame(() => window.scrollTo(0, scroll));
        }}
        onView={(spec) => {
          keptPlace.at = { userId, place: { trail: [{ spec }], records: [] } };
          onExplore();
        }}
      />
    );
  }

  const names = (of: (r: LifeRow) => string[]) => sortNamesAZ([...new Set(pool.flatMap(of))].filter(Boolean));
  const picks: { id: 'site' | 'party' | 'material' | 'raisedBy'; label: string; all: string; options: string[] }[] = [
    { id: 'site', label: 'Site', all: 'All sites', options: names((r) => [r.site]) },
    { id: 'party', label: 'Party', all: 'All parties', options: names((r) => r.parties) },
    { id: 'material', label: 'Material', all: 'All materials', options: names((r) => r.materials) },
    { id: 'raisedBy', label: 'Raised by', all: 'Anyone', options: names((r) => [r.raisedBy]) },
  ];
  const on = picks.filter((p) => choice[p.id]).length + Number(choice.late) + Number(choice.missing);
  const stopped = counts.get('stopped') ?? 0;
  const drafts = counts.get('asked') ?? 0;
  const dates = `${rangeText(range)}${choice.open && openBefore.length ? ', and those still open from before' : ''}`;
  const tick = 'flex items-center gap-2.5 min-h-9 text-sm text-fg cursor-pointer';
  return (
    <div className="space-y-4" data-testid="lifecycle-screen">
      <div>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">Lifecycle</h1>
        <p className="text-sm text-fg-muted mt-0.5">Every requirement, from the day it was asked for to its last payment. Tap a step to see what is waiting there.</p>
      </div>

      <div role="group" aria-label="Where they stand" className="grid grid-cols-4 lg:grid-cols-8 gap-2">
        {TILES.map((id) => {
          const Icon = STEP_ICON[id];
          const count = id === 'all' ? found.length : (counts.get(id) ?? 0);
          const isOn = choice.at === id;
          return (
            <button key={id} type="button" aria-pressed={isOn} onClick={() => set({ at: isOn ? 'all' : id })} className={`min-w-0 rounded-xl border px-2 sm:px-3 py-2 text-left transition-colors ${isOn ? 'border-teal-600 bg-teal-500/10' : 'border-line bg-surface hover:border-teal-500'}`} data-testid={`lifecycle-at-${id}`}>
              <span className="flex items-center gap-1.5">
                <Icon className="w-4 h-4 shrink-0 text-fg-muted" aria-hidden="true" />
                <span className="text-lg font-extrabold tabular-nums text-fg">{count.toLocaleString('en-IN')}</span>
              </span>
              <span className="block text-xs font-bold text-fg-muted truncate">{id === 'all' ? 'All' : AT_WORDS[id]}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-full sm:min-w-52">
          <span className="sr-only">Search the requirements</span>
          <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" value={choice.search} onChange={(e) => set({ search: e.target.value })} placeholder="Requirement, PO, party, item" className={`${filterFieldClass} h-11 pl-9 font-medium`} data-testid="lifecycle-search" />
        </label>
        <select aria-label="Sort by" value={choice.sort} onChange={(e) => set({ sort: e.target.value as SortId })} className={`${filterFieldClass} h-11 !w-auto flex-1 sm:flex-none`} data-testid="lifecycle-sort">
          {SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <button type="button" aria-expanded={panel === 'filters'} onClick={() => setPanel(panel === 'filters' ? null : 'filters')} className={`${plainButton} ${panel === 'filters' || on ? '!border-teal-600 bg-teal-500/10' : ''}`} data-testid="lifecycle-filters">
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> Filters{on ? ` (${on})` : ''}
        </button>
        <button type="button" aria-expanded={panel === 'download'} onClick={() => setPanel(panel === 'download' ? null : 'download')} className={`${plainButton} max-sm:!px-3.5`} data-testid="lifecycle-download">
          <Download className="w-4 h-4" aria-hidden="true" /> <span className="max-sm:sr-only">Download</span>
        </button>
      </div>
      {panel === 'filters' && (
        <Panel title="Filters" onClose={() => setPanel(null)} testId="lifecycle-filter-panel">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {picks.map((p) => (
              <label key={p.id} className="min-w-0">
                <span className={labelClass}>{p.label}</span>
                <select value={choice[p.id]} onChange={(e) => set({ [p.id]: e.target.value })} className={`${filterFieldClass} h-11`} data-testid={`lifecycle-${p.id}`}>
                  <option value="">{p.all}</option>
                  {(choice[p.id] && !p.options.includes(choice[p.id]) ? [choice[p.id], ...p.options] : p.options).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-6">
            <label className={tick}>
              <input type="checkbox" checked={choice.late} onChange={(e) => set({ late: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-late" /> Late at site only
            </label>
            <label className={tick}>
              <input type="checkbox" checked={choice.missing} onChange={(e) => set({ missing: e.target.checked })} className="w-4 h-4 accent-teal-600" /> With papers missing only
            </label>
          </div>
        </Panel>
      )}
      {panel === 'download' && <DownloadPanel rows={list} explorer={explorer} dates={dates} choice={choice} onClose={() => setPanel(null)} />}

      <div className="space-y-1">
        <p className="text-sm font-bold text-fg" role="status" data-testid="lifecycle-count">
          {list.length.toLocaleString('en-IN')} {setOf('lifecycle').noun[list.length === 1 ? 0 : 1]}
          {choice.at !== 'all' ? (choice.at === 'finished' || choice.at === 'stopped' ? `: ${AT_WORDS[choice.at].toLowerCase()}` : ` waiting at ${AT_WORDS[choice.at]}`) : ''}, <span className="font-normal text-fg-muted">{dates}</span>
        </p>
        <div className="flex flex-wrap items-center gap-x-6">
          {openBefore.length > 0 && (
            <label className={tick}>
              <input type="checkbox" checked={choice.open} onChange={(e) => set({ open: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-open" /> With {openBefore.length.toLocaleString('en-IN')} still open from other dates
            </label>
          )}
          {(loose > 0 || choice.loose) && (
            <label className={tick}>
              <input type="checkbox" checked={choice.loose} onChange={(e) => set({ loose: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-loose" /> With {loose.toLocaleString('en-IN')} {loose === 1 ? 'PO' : 'POs'} raised without a requirement
            </label>
          )}
          {(['stopped', 'asked'] as const).map((id) => {
            const n = id === 'stopped' ? stopped : drafts;
            return n > 0 || choice.at === id ? (
              <button key={id} type="button" aria-pressed={choice.at === id} onClick={() => set({ at: choice.at === id ? 'all' : id })} className="min-h-9 text-sm font-bold text-teal-700 dark:text-teal-300 hover:underline" data-testid={`lifecycle-at-${id}`}>
                {choice.at === id ? 'Show all again' : `${n.toLocaleString('en-IN')} ${id === 'stopped' ? 'rejected or cancelled' : n === 1 ? 'draft' : 'drafts'}`}
              </button>
            ) : null;
          })}
          {(on > 0 || choice.search) && <ClearFilters testId="lifecycle" onClick={() => set(NO_FILTER)} />}
        </div>
      </div>

      {list.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted" data-testid="lifecycle-empty">
          {rows.length === 0 ? 'There are no requirements yet.' : 'Nothing here for these dates and filters.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.slice(0, choice.shown).map((r) => (
            <li key={r.id}>
              <Row
                row={r}
                onOpen={() => {
                  setScroll(window.scrollY);
                  set({ openId: r.id, shown: choice.shown });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {list.length > choice.shown && (
        <button type="button" className={`${plainButton} w-full`} onClick={() => set({ shown: choice.shown + PAGE })} data-testid="lifecycle-more">
          Show {Math.min(PAGE, list.length - choice.shown)} more of {(list.length - choice.shown).toLocaleString('en-IN')}
        </button>
      )}
    </div>
  );
}

function Row({ row, onOpen }: { row: LifeRow; onOpen: () => void }) {
  const waiting = row.at !== 'finished' && row.at !== 'stopped';
  return (
    <button type="button" onClick={onOpen} className="w-full text-left rounded-2xl border border-line bg-surface p-3 sm:p-4 hover:border-teal-500 transition-colors grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:items-center" data-testid="lifecycle-row">
      <span className="min-w-0 block">
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-extrabold text-fg min-w-0 break-words">{row.subject}</span>
          {row.ordered > 0 && <span className="text-sm font-bold tabular-nums whitespace-nowrap text-fg">{formatINR(row.ordered)}</span>}
        </span>
        <span className={`${noteClass} block break-words`}>
          {row.number}, {row.site}
          {row.parties.length ? `, ${row.parties.length > 2 ? `${row.parties.length} parties` : row.parties.join(' and ')}` : ''}
        </span>
        <span className={`block text-xs font-bold mt-1 ${waiting ? 'text-lane-fg' : row.at === 'stopped' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
          {row.where}
          {waiting && row.waited ? `, ${dayCount(row.waited)}` : ''}
          {row.at === 'finished' && row.days !== undefined ? ` in ${dayCount(row.days)}` : ''}
          {row.lateBy ? <span className="text-rose-700 dark:text-rose-400"> · {dayCount(row.lateBy)} late at site</span> : null}
        </span>
      </span>
      <StepTrack row={row} />
    </button>
  );
}

const FORMATS: { id: FileFormat; label: string }[] = [
  { id: 'xlsx', label: 'Excel' },
  { id: 'pdf', label: 'PDF' },
  { id: 'csv', label: 'CSV' },
];

function DownloadPanel({ rows, explorer, dates, choice, onClose }: { rows: readonly LifeRow[]; explorer: ReturnType<typeof useExplorer>; dates: string; choice: Choice; onClose: () => void }) {
  const [message, setMessage] = useState('');
  const download = (format: FileFormat) => {
    try {
      const ids = new Set(rows.map((r) => r.id));
      const set = setOf('lifecycle');
      const named = (f: string, v: string) => (v ? [{ f, in: [{ value: v.toLowerCase(), label: v }] }] : []);
      const spec: ViewSpec = {
        ...startSpec('lifecycle'),
        // A page has room for the steps and no more; a sheet has every column
        ...(format === 'pdf' ? { cols: ['date', 'number', 'site', 'approved', 'ordered', 'sent', 'received', 'billed', 'paid', 'next', 'waited'] } : { cols: set.fields.map((f) => f.id) }),
        sort: SORTS.find((s) => s.id === choice.sort)!.file,
        search: choice.search,
        // Said in the file; the rows are already the ones on the screen
        filters: [...(choice.at === 'all' ? [] : named('standsAt', AT_WORDS[choice.at])), ...named('site', choice.site), ...named('parties', choice.party), ...named('material', choice.material), ...named('raisedBy', choice.raisedBy), ...(choice.late ? [{ f: 'late', min: 1 }] : []), ...(choice.missing ? [{ f: 'missing', blank: false }] : [])],
      };
      const file = exploreFile(explorer.rows('lifecycle').filter((r) => ids.has(r.id)), spec, dates, format);
      saveFile(file);
      setMessage(`${file.name} is downloaded.`);
    } catch (err) {
      console.error('The download could not be made', err);
      setMessage('The file could not be made. Try fewer requirements.');
    }
  };
  return (
    <Panel title="Download this list" onClose={onClose} testId="lifecycle-download-panel">
      <div className="flex flex-wrap gap-2">
        {FORMATS.map((f) => (
          <button key={f.id} type="button" disabled={!rows.length} onClick={() => download(f.id)} className={f.id === 'xlsx' ? mainButton : plainButton} data-testid={`lifecycle-download-${f.id}`}>
            {f.label}
          </button>
        ))}
      </div>
      <p className={noteClass}>One line for each, with the day of every step, the days between them and the money.</p>
      <p role="status" className="text-sm font-bold text-fg break-words empty:hidden">
        {message}
      </p>
    </Panel>
  );
}
