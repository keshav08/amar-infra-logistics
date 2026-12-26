'use client';

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Clock, Download, Search, SlidersHorizontal, Star } from 'lucide-react';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { mainButton, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { useAuth } from '@/context/AuthContext';
import { dbStore } from '@/lib/db-store';
import { countSaid, daysSaid } from '@/lib/explorer-words';
import type { PlaceRef } from '@/lib/place-page';
import { sortNamesAZ } from '@/lib/sort-az';
import { rangeText } from '@/lib/dashboard-export';
import { exploreFile, startSpec, type FileFormat, type ViewSpec } from '@/lib/explorer';
import { setOf } from '@/lib/explorer-sets';
import { AT_WORDS, lifeInDates, stepDaysOf, type LifeAt, type LifeRow } from '@/lib/requirement-lifecycle';
import { saveFile } from '@/lib/share-file';
import { formatINR } from '@/lib/utils';
import { keptPlace, useExplorer } from './explore-place';
import { labelClass, linkClass, Panel } from './ExploreParts';
import { dateRangeSaid } from './dates-said';
import { LifecycleDetail } from './LifecycleDetail';
import { isRed, STEP_ICON, StepTrack } from './LifecycleParts';
import { LifecycleTimes } from './LifecycleTimes';
import { PlaceScreen } from './PlaceScreen';
import { StepLimits } from './StepLimits';
import { useSay } from './use-say';

const PAGE = 40;

type SortId = 'over' | 'newest' | 'waiting' | 'needed' | 'amount';
const SORTS: { id: SortId; label: string; by: (a: LifeRow, b: LifeRow) => number; file: ViewSpec['sort'] }[] = [
  { id: 'over', label: 'Over the limit first', by: (a, b) => (b.over ?? 0) - (a.over ?? 0) || b.raisedOn.localeCompare(a.raisedOn), file: { f: 'over', down: true } },
  { id: 'newest', label: 'Newest first', by: () => 0, file: { f: 'date', down: true } },
  { id: 'waiting', label: 'Waiting longest', by: (a, b) => (b.since ? b.waited! : -1) - (a.since ? a.waited! : -1), file: { f: 'waited', down: true } },
  { id: 'needed', label: 'Needed soonest', by: (a, b) => (a.neededBy ?? '9').localeCompare(b.neededBy ?? '9'), file: { f: 'needed', down: false } },
  { id: 'amount', label: 'Largest amount', by: (a, b) => b.ordered - a.ordered, file: { f: 'amount', down: true } },
];

export interface Choice {
  /** The list, or how long each step takes. */
  look: 'list' | 'times';
  at: LifeAt | 'all';
  search: string;
  site: string;
  party: string;
  material: string;
  raisedBy: string;
  late: boolean;
  /** Past the time its step may take. */
  over: boolean;
  followed: boolean;
  missing: boolean;
  sort: SortId;
  /** Those still going on from before the dates chosen, and POs raised without a requirement. */
  open: boolean;
  loose: boolean;
  shown: number;
  openId?: string;
  /** A site or a party on a screen of its own. */
  page?: PlaceRef;
}
const FIRST: Choice = { look: 'list', at: 'all', search: '', site: '', party: '', material: '', raisedBy: '', late: false, over: false, followed: false, missing: false, sort: 'over', open: true, loose: false, shown: PAGE };
const NO_FILTER = { search: '', site: '', party: '', material: '', raisedBy: '', late: false, over: false, followed: false, missing: false };
/** Kept while the app is open, for the login that chose it. */
let kept: { userId: string; choice: Choice } | undefined;
/** What the Lifecycle tab shows when it is opened next: from the morning summary, a site or a party. */
export function showInLifecycle(userId: string, choice: Partial<Choice>): void {
  kept = { userId, choice: { ...FIRST, ...choice } };
}

const TILES: (LifeAt | 'all')[] = ['all', 'approved', 'ordered', 'sent', 'received', 'billed', 'paid', 'finished'];

/** Matches everything but the step, so the tiles can say how many stand at each. */
function matches(r: LifeRow, c: Choice, followed: ReadonlySet<string>): boolean {
  if (c.over && !r.over) return false;
  if (c.followed && !followed.has(r.id)) return false;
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
 * The Data explorer's second tab, and the Director's (Sunny, 25 Dec): every requirement with the seven steps it goes
 * through, how many stand at each step, what waits too long, where the time goes, and one tap to all that happened on
 * it. It changes no record; the Director can set the time limits here.
 */
export function LifecycleScreen({ openId, onExplore }: { openId?: string; onExplore?: () => void }) {
  const { currentUser } = useAuth();
  const userId = currentUser?.id ?? '';
  const say = useSay();
  const explorer = useExplorer();
  const [choice, setChoice] = useState<Choice>(() => ({ ...(kept?.userId === userId ? kept.choice : FIRST), ...(openId ? { openId, page: undefined } : {}) }));
  const [panel, setPanel] = useState<'filters' | 'download' | 'limits' | null>(null);
  const [scroll, setScroll] = useState(0);
  useEffect(() => {
    kept = { userId, choice };
  }, [userId, choice]);
  const set = (next: Partial<Choice>) => setChoice((held) => ({ ...held, shown: PAGE, ...next }));

  const rows = explorer.life();
  const stars = dbStore.getFollowed(userId);
  const starKey = stars.map((f) => f.id).sort().join('|');
  const followed = useMemo(() => new Set(starKey.split('|').filter(Boolean)), [starKey]);
  const limits = stepDaysOf(dbStore.getAppSettings());
  const { range } = explorer;
  const { inDates, openBefore, loose } = useMemo(() => {
    const all = lifeInDates(rows, range);
    const real = (r: LifeRow) => Boolean(r.requirement);
    const shownNow = [...all.inDates, ...(choice.open ? all.openBefore : [])];
    return { ...all, openBefore: all.openBefore.filter((r) => real(r) || choice.loose), loose: shownNow.filter((r) => !real(r)).length };
  }, [rows, range, choice.open, choice.loose]);
  // Those followed are all shown, whatever the dates
  const pool = useMemo(() => (choice.followed ? rows : [...inDates, ...(choice.open ? openBefore : [])].filter((r) => choice.loose || r.requirement)), [rows, inDates, openBefore, choice.open, choice.loose, choice.followed]);
  // Typing in the search stays quick on a long list
  const settled = useDeferredValue(choice);
  const found = useMemo(() => pool.filter((r) => matches(r, settled, followed)), [pool, settled, followed]);
  const over = useMemo(() => pool.filter((r) => r.over).length, [pool]);
  const counts = useMemo(() => {
    const n = new Map<LifeAt, number>();
    for (const r of found) n.set(r.at, (n.get(r.at) ?? 0) + 1);
    return n;
  }, [found]);
  const list = useMemo(() => {
    const at = found.filter((r) => settled.at === 'all' || r.at === settled.at);
    return settled.sort === 'newest' ? at.sort((a, b) => b.raisedOn.localeCompare(a.raisedOn)) : at.sort(SORTS.find((s) => s.id === settled.sort)!.by);
  }, [found, settled.at, settled.sort]);

  if (choice.page) {
    return (
      <PlaceScreen
        key={`${choice.page.kind}-${choice.page.id}`}
        explorer={explorer}
        at={choice.page}
        onBack={() => set({ page: undefined, shown: choice.shown })}
        onPage={(page) => set({ page, shown: choice.shown })}
        onRequirement={(id) => set({ openId: id, page: undefined, shown: choice.shown })}
        onWaiting={(filter) => setChoice({ ...FIRST, ...filter })}
        onView={onExplore && ((spec) => {
          keptPlace.at = { userId, place: { trail: [{ spec }], records: [] } };
          onExplore();
        })}
      />
    );
  }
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
        followed={followed.has(opened.id)}
        onFollow={(on) => dbStore.followRequirement(userId, opened, on)}
        onPage={(page) => set({ page, shown: choice.shown })}
        onView={onExplore && ((spec) => {
          keptPlace.at = { userId, place: { trail: [{ spec }], records: [] } };
          onExplore();
        })}
      />
    );
  }

  const names = (of: (r: LifeRow) => string[]) => sortNamesAZ([...new Set(pool.flatMap(of))].filter(Boolean));
  const picks: { id: 'site' | 'party' | 'material' | 'raisedBy'; label: string; all: string; options: string[] }[] = [
    { id: 'site', label: say('Site'), all: say('All sites'), options: names((r) => [r.site]) },
    { id: 'party', label: say('Party'), all: say('All parties'), options: names((r) => r.parties) },
    { id: 'material', label: say('Material'), all: say('All materials'), options: names((r) => r.materials) },
    { id: 'raisedBy', label: say('Raised by'), all: say('Anyone'), options: names((r) => [r.raisedBy]) },
  ];
  const on = picks.filter((p) => choice[p.id]).length + Number(choice.late) + Number(choice.over) + Number(choice.followed) + Number(choice.missing);
  const stopped = counts.get('stopped') ?? 0;
  const drafts = counts.get('asked') ?? 0;
  const openToo = choice.open && openBefore.length > 0;
  const dates = openToo ? say('{dates}, and those still open from before', { dates: dateRangeSaid(say, range) }) : dateRangeSaid(say, range);
  const isDirector = currentUser.role === 'director';
  const tick = 'flex items-center gap-2.5 min-h-9 text-sm text-fg cursor-pointer';
  return (
    <div className="space-y-4" data-testid="lifecycle-screen">
      <div>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{say('Lifecycle')}</h1>
        <p className="text-sm text-fg-muted mt-0.5">{say('Every requirement, from the day it was asked for to its last payment. Tap a step to see what is waiting there.')}</p>
      </div>

      {over > 0 && (
        <button type="button" aria-pressed={choice.over} onClick={() => set({ over: !choice.over, look: 'list', at: 'all' })} className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left ${choice.over ? 'border-rose-600 bg-rose-500/15' : 'border-rose-600/40 bg-rose-500/5 hover:border-rose-600'}`} data-testid="lifecycle-over">
          <Clock className="w-5 h-5 shrink-0 text-rose-700 dark:text-rose-400" aria-hidden="true" />
          <span className="flex-1 text-sm font-bold text-rose-700 dark:text-rose-400">{say(over === 1 ? '{n} is over its time limit' : '{n} are over their time limit', { n: over.toLocaleString('en-IN') })}</span>
          <span className="text-xs font-bold text-fg">{say(choice.over ? 'Show all' : 'See them')}</span>
        </button>
      )}

      <div role="group" aria-label={say('Where they stand')} className="grid grid-cols-4 lg:grid-cols-8 gap-2">
        {TILES.map((id) => {
          const Icon = STEP_ICON[id];
          const count = id === 'all' ? found.length : (counts.get(id) ?? 0);
          const isOn = choice.at === id;
          return (
            <button key={id} type="button" aria-pressed={isOn} onClick={() => set({ at: isOn ? 'all' : id, look: 'list' })} className={`min-w-0 rounded-xl border px-2 sm:px-3 py-2 text-left transition-colors ${isOn ? 'border-teal-600 bg-teal-500/10' : 'border-line bg-surface hover:border-teal-500'}`} data-testid={`lifecycle-at-${id}`}>
              <span className="flex items-center gap-1.5">
                <Icon className="w-4 h-4 shrink-0 text-fg-muted" aria-hidden="true" />
                <span className="text-lg font-extrabold tabular-nums text-fg">{count.toLocaleString('en-IN')}</span>
              </span>
              <span className="block text-xs font-bold text-fg-muted truncate">{say(id === 'all' ? 'All' : AT_WORDS[id])}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div role="group" aria-label={say('Show as')} className="grid grid-cols-2 w-full sm:w-auto rounded-xl border border-line bg-surface p-1">
          {(['list', 'times'] as const).map((id) => (
            <button key={id} type="button" aria-pressed={choice.look === id} onClick={() => set({ look: id })} className={`min-h-10 sm:min-h-9 px-4 rounded-lg text-sm font-bold ${choice.look === id ? 'bg-primary text-on-primary' : 'text-fg-muted hover:text-fg'}`} data-testid={`lifecycle-look-${id}`}>
              {say(id === 'list' ? 'Requirements' : 'Where time is lost')}
            </button>
          ))}
        </div>
        <button type="button" aria-expanded={panel === 'limits'} onClick={() => setPanel(panel === 'limits' ? null : 'limits')} className={linkClass} data-testid="lifecycle-limits">
          {say(isDirector ? 'Set the time limits' : 'See the time limits')}
        </button>
      </div>
      {panel === 'limits' && (
        <Panel title={say('Time limit for each step')} onClose={() => setPanel(null)} testId="lifecycle-limits-panel">
          <StepLimits user={currentUser} />
        </Panel>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-full sm:min-w-52">
          <span className="sr-only">{say('Search the requirements')}</span>
          <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" value={choice.search} onChange={(e) => set({ search: e.target.value })} placeholder={say('Requirement, PO, party, item')} className={`${filterFieldClass} h-11 pl-9 font-medium`} data-testid="lifecycle-search" />
        </label>
        <select aria-label={say('Sort by')} value={choice.sort} onChange={(e) => set({ sort: e.target.value as SortId })} className={`${filterFieldClass} h-11 !w-auto flex-1 sm:flex-none`} data-testid="lifecycle-sort">
          {SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {say(s.label)}
            </option>
          ))}
        </select>
        <button type="button" aria-expanded={panel === 'filters'} onClick={() => setPanel(panel === 'filters' ? null : 'filters')} className={`${plainButton} ${panel === 'filters' || on ? '!border-teal-600 bg-teal-500/10' : ''}`} data-testid="lifecycle-filters">
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> {say('Filters')}{on ? ` (${on})` : ''}
        </button>
        <button type="button" aria-expanded={panel === 'download'} onClick={() => setPanel(panel === 'download' ? null : 'download')} className={`${plainButton} max-sm:!px-3.5`} data-testid="lifecycle-download">
          <Download className="w-4 h-4" aria-hidden="true" /> <span className="max-sm:sr-only">{say('Download')}</span>
        </button>
      </div>
      {panel === 'filters' && (
        <Panel title={say('Filters')} onClose={() => setPanel(null)} testId="lifecycle-filter-panel">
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
              <input type="checkbox" checked={choice.late} onChange={(e) => set({ late: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-late" /> {say('Late at site only')}
            </label>
            <label className={tick}>
              <input type="checkbox" checked={choice.missing} onChange={(e) => set({ missing: e.target.checked })} className="w-4 h-4 accent-teal-600" /> {say('With papers missing only')}
            </label>
            <label className={tick}>
              <input type="checkbox" checked={choice.followed} onChange={(e) => set({ followed: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-followed" /> {say('Only those I follow ({n})', { n: followed.size })}
            </label>
          </div>
        </Panel>
      )}
      {panel === 'download' && <DownloadPanel rows={list} explorer={explorer} dates={openToo ? `${rangeText(range)}, and those still open from before` : rangeText(range)} choice={choice} onClose={() => setPanel(null)} />}

      <div className="space-y-1">
        <p className="text-sm font-bold text-fg" role="status" data-testid="lifecycle-count">
          {countSaid(say, list.length, setOf('lifecycle').noun)}
          {choice.at !== 'all' ? `: ${choice.at === 'finished' || choice.at === 'stopped' ? say(AT_WORDS[choice.at]) : say('waiting at {step}', { step: say(AT_WORDS[choice.at]) })}` : ''}, <span className="font-normal text-fg-muted">{dates}</span>
        </p>
        <div className="flex flex-wrap items-center gap-x-6">
          {openBefore.length > 0 && (
            <label className={tick}>
              <input type="checkbox" checked={choice.open} onChange={(e) => set({ open: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-open" /> {say('With {n} still open from other dates', { n: openBefore.length.toLocaleString('en-IN') })}
            </label>
          )}
          {(loose > 0 || choice.loose) && (
            <label className={tick}>
              <input type="checkbox" checked={choice.loose} onChange={(e) => set({ loose: e.target.checked })} className="w-4 h-4 accent-teal-600" data-testid="lifecycle-loose" /> {say(loose === 1 ? 'With {n} PO raised without a requirement' : 'With {n} POs raised without a requirement', { n: loose.toLocaleString('en-IN') })}
            </label>
          )}
          {(['stopped', 'asked'] as const).map((id) => {
            const n = id === 'stopped' ? stopped : drafts;
            return n > 0 || choice.at === id ? (
              <button key={id} type="button" aria-pressed={choice.at === id} onClick={() => set({ at: choice.at === id ? 'all' : id })} className="min-h-9 text-sm font-bold text-teal-700 dark:text-teal-300 hover:underline" data-testid={`lifecycle-at-${id}`}>
                {choice.at === id ? say('Show all again') : say(id === 'stopped' ? '{n} rejected or cancelled' : n === 1 ? '{n} draft' : '{n} drafts', { n: n.toLocaleString('en-IN') })}
              </button>
            ) : null;
          })}
          {(on > 0 || choice.search) && (
            <button type="button" className={linkClass} onClick={() => set(NO_FILTER)} data-testid="lifecycle-clear">
              {say('Clear filters')}
            </button>
          )}
        </div>
      </div>

      {choice.look === 'times' ? (
        <LifecycleTimes rows={list} limits={limits} onStep={(at) => set({ at, look: 'list', sort: 'over' })} onName={(by, name) => set({ [by]: name, look: 'list' })} />
      ) : list.length === 0 ? (
        <p className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted" data-testid="lifecycle-empty">
          {say(rows.length === 0 ? 'There are no requirements yet.' : 'Nothing here for these dates and filters.')}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.slice(0, choice.shown).map((r) => (
            <li key={r.id}>
              <Row
                row={r}
                followed={followed.has(r.id)}
                onOpen={() => {
                  setScroll(window.scrollY);
                  set({ openId: r.id, shown: choice.shown });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {choice.look === 'list' && list.length > choice.shown && (
        <button type="button" className={`${plainButton} w-full`} onClick={() => set({ shown: choice.shown + PAGE })} data-testid="lifecycle-more">
          {say('Show {n} more of {left}', { n: Math.min(PAGE, list.length - choice.shown), left: (list.length - choice.shown).toLocaleString('en-IN') })}
        </button>
      )}
    </div>
  );
}

function Row({ row, followed, onOpen }: { row: LifeRow; followed: boolean; onOpen: () => void }) {
  const say = useSay();
  const waiting = row.at !== 'finished' && row.at !== 'stopped';
  return (
    <button type="button" onClick={onOpen} className={`w-full text-left rounded-2xl border bg-surface p-3 sm:p-4 hover:border-teal-500 transition-colors grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:items-center ${row.over ? 'border-rose-600/50' : 'border-line'}`} data-testid="lifecycle-row">
      <span className="min-w-0 block">
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-extrabold text-fg min-w-0 break-words">
            {followed && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 fill-lane text-lane" aria-label={say('You follow it')} />}
            {row.subject}
          </span>
          {row.ordered > 0 && <span className="text-sm font-bold tabular-nums whitespace-nowrap text-fg">{formatINR(row.ordered)}</span>}
        </span>
        <span className={`${noteClass} block break-words`}>
          {row.number}, {row.site}
          {row.parties.length ? `, ${row.parties.length > 2 ? say('{n} parties', { n: row.parties.length }) : row.parties.join(', ')}` : ''}
        </span>
        <span className={`block text-xs font-bold mt-1 ${isRed(row) ? 'text-rose-700 dark:text-rose-400' : waiting ? 'text-lane-fg' : row.at === 'stopped' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
          {say(row.where)}
          {waiting && row.waited ? `, ${daysSaid(say, row.waited)}` : ''}
          {row.over ? ` (${say('{days} over the limit', { days: daysSaid(say, row.over) })})` : ''}
          {row.at === 'finished' && row.days !== undefined ? `, ${say('in {days}', { days: daysSaid(say, row.days) })}` : ''}
          {row.lateBy ? <span className="text-rose-700 dark:text-rose-400">, {say('{days} late at site', { days: daysSaid(say, row.lateBy) })}</span> : null}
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
  const say = useSay();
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
        filters: [...(choice.at === 'all' ? [] : named('standsAt', AT_WORDS[choice.at])), ...named('site', choice.site), ...named('parties', choice.party), ...named('material', choice.material), ...named('raisedBy', choice.raisedBy), ...(choice.late ? [{ f: 'late', min: 1 }] : []), ...(choice.over ? [{ f: 'over', min: 1 }] : []), ...(choice.missing ? [{ f: 'missing', blank: false }] : [])],
      };
      const file = exploreFile(explorer.rows('lifecycle').filter((r) => ids.has(r.id)), spec, dates, format);
      saveFile(file);
      setMessage(say('{file} is downloaded.', { file: file.name }));
    } catch (err) {
      console.error('The download could not be made', err);
      setMessage(say('The file could not be made. Try fewer requirements.'));
    }
  };
  return (
    <Panel title={say('Download this list')} onClose={onClose} testId="lifecycle-download-panel">
      <div className="flex flex-wrap gap-2">
        {FORMATS.map((f) => (
          <button key={f.id} type="button" disabled={!rows.length} onClick={() => download(f.id)} className={f.id === 'xlsx' ? mainButton : plainButton} data-testid={`lifecycle-download-${f.id}`}>
            {f.label}
          </button>
        ))}
      </div>
      <p className={noteClass}>{say('One line for each, with the day of every step, the days between them and the money.')}</p>
      <p role="status" className="text-sm font-bold text-fg break-words empty:hidden">
        {message}
      </p>
    </Panel>
  );
}
