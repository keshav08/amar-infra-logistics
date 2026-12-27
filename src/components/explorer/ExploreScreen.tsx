'use client';

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, BarChart3, ChevronLeft, Columns3, Download, List, Save, Search, SlidersHorizontal, Table2, X } from 'lucide-react';
import { ClearFilters, filterFieldClass } from '@/components/common/ListFilterBar';
import { mainButton, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { useAuth } from '@/context/AuthContext';
import { rangeText } from '@/lib/dashboard-export';
import { dbStore } from '@/lib/db-store';
import { dayField, drill, exploreFile, filterText, findRows, rowsBefore, specTitle, startSpec, type Compared, type ComparedRows, type FileFormat, type Show, type ViewSpec } from '@/lib/explorer';
import type { RecordRef } from '@/lib/explorer-records';
import { fieldOf, type Explorer, type ExploreSet, MARKED_SETS, setOf, SETS, TOPICS, type SetId, type TopicId } from '@/lib/explorer-sets';
import { countSaid } from '@/lib/explorer-words';
import { MARK_WORDS } from '@/lib/audit-marks';
import type { PlaceRef } from '@/lib/place-page';
import { saveFile } from '@/lib/share-file';
import { formatDate } from '@/lib/utils';
import type { SavedView } from '@/types';
import { boardIds, BoardView } from './BoardView';
import { CompareStrip } from './CompareStrip';
import { dateRangeSaid } from './dates-said';
import { Panel, Pills } from './ExploreParts';
import { ChartResult, ListResult, TotalsResult, type DrillPath } from './ExploreResult';
import { keptPlace, useExplorer, type Place, type Stop } from './explore-place';
import { AddUpPanel, ColumnPanel, FilterPanel } from './ExploreTools';
import { showInLifecycle } from './LifecycleScreen';
import { PlaceScreen } from './PlaceScreen';
import { RecordPanel } from './RecordPanel';
import { useSay } from './use-say';

const BOARD: Place = { trail: [], records: [] };

/** 'view' is the phone's: how it is shown, the columns and the comparison, behind one button. */
type Tool = 'view' | 'filters' | 'columns' | 'addup' | 'save' | 'download';
const PLACES = [{ id: 'board' as const, label: 'My board' }, ...TOPICS];
const SHOWS: { id: Show; label: string; icon: typeof List }[] = [
  { id: 'list', label: 'List', icon: List },
  { id: 'totals', label: 'Totals', icon: Table2 },
  { id: 'chart', label: 'Chart', icon: BarChart3 },
];

/**
 * The Auditor's screen (Sunny, 25 Dec: the client wants to see all the details, in tabs, and to change what is
 * shown on the go). Every record of the app in one place: as a list, added up or drawn, with any filter and column.
 * It only reads; the views it saves are the login's own.
 */
export function ExploreScreen({ onLifecycle }: { onLifecycle: (id: string) => void }) {
  const { currentUser } = useAuth();
  const say = useSay();
  const userId = currentUser?.id ?? '';
  const [place, setPlace] = useState<Place>(() => (keptPlace.at?.userId === userId ? keptPlace.at.place : BOARD));
  const [tool, setTool] = useState<Tool | null>(null);
  useEffect(() => {
    keptPlace.at = { userId, place };
  }, [userId, place]);

  const explorer = useExplorer();
  const views = dbStore.getViews(userId);

  const stop = place.trail[place.trail.length - 1];
  const goTo = (next: Stop, from: Stop[] = place.trail) => {
    setPlace({ trail: [...from, next], records: [] });
    setTool(null);
    window.scrollTo(0, 0);
  };
  const back = () => {
    setPlace({ trail: place.trail.slice(0, -1), records: [] });
    setTool(null);
  };
  const change = (next: Partial<ViewSpec>) => setPlace((held) => ({ ...held, trail: held.trail.map((s, i) => (i === held.trail.length - 1 ? { ...s, spec: { ...s.spec, ...next } } : s)) }));
  const openPage = (page: PlaceRef | undefined) => setPlace((held) => ({ ...held, records: [], page }));
  const openRecord = (to: RecordRef) => setPlace((held) => ({ ...held, records: [...held.records, to] }));

  if (place.page) {
    return (
      <PlaceScreen
        key={`${place.page.kind}-${place.page.id}`}
        explorer={explorer}
        at={place.page}
        onBack={() => openPage(undefined)}
        onPage={openPage}
        onRequirement={onLifecycle}
        onWaiting={(filter) => {
          showInLifecycle(userId, filter);
          onLifecycle('');
        }}
        onView={(spec) => goTo({ spec })}
      />
    );
  }

  const topic: TopicId | 'board' = stop ? setOf(stop.spec.set).topic : 'board';
  const sets = SETS.filter((s) => s.topic === topic);
  return (
    <div className="space-y-4" data-testid="explore-screen">
      {/* On a phone the list comes first: the title is on the board alone */}
      <div className={stop ? 'hidden sm:block' : ''}>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{say('Explore')}</h1>
        <p className="text-sm text-fg-muted mt-0.5">{say('Every record, cut any way you like, for the dates chosen at the top. Looking changes nothing.')}</p>
      </div>
      <Pills label={say('What to look at')} items={PLACES.map((p) => ({ ...p, label: say(p.label) }))} value={topic} testId="explore-topic" onPick={(id) => { if (id === 'board') { setPlace(BOARD); setTool(null); } else goTo({ spec: startSpec(SETS.find((s) => s.topic === id)!.id) }, []); }} />
      {stop ? (
        <>
          {sets.length > 1 && <Pills label={say('Lists')} items={sets.map((s) => ({ id: s.id, label: say(s.title) }))} value={stop.spec.set} testId="explore-set" className="max-sm:hidden" onPick={(id: SetId) => goTo({ spec: { ...startSpec(id), show: stop.spec.show } }, [])} />}
          <View key={stop.spec.set} sets={sets} onSet={(id) => goTo({ spec: { ...startSpec(id), show: stop.spec.show } }, [])} explorer={explorer} stop={stop} views={views} userId={userId} tool={tool} setTool={setTool} change={change} onBack={place.trail.length > 1 ? back : undefined} onDrill={(path) => goTo({ spec: drill(stop.spec, path) })} onRecord={openRecord} onSaved={(viewId) => setPlace((held) => ({ ...held, trail: held.trail.map((s, i) => (i === held.trail.length - 1 ? { ...s, viewId } : s)) }))} />
        </>
      ) : (
        <BoardView explorer={explorer} views={views} userId={userId} onView={(spec, view) => goTo({ spec, viewId: view?.id }, [])} onRecord={openRecord} onPage={openPage} onRequirement={onLifecycle} onStuck={() => {
          showInLifecycle(userId, { over: true });
          onLifecycle('');
        }} />
      )}
      {place.records.length > 0 && (
        <RecordPanel
          explorer={explorer}
          stack={place.records}
          onOpen={openRecord}
          onBack={() => setPlace((held) => ({ ...held, records: held.records.slice(0, -1) }))}
          onClose={() => setPlace((held) => ({ ...held, records: [] }))}
          onView={(spec) => goTo({ spec })}
          onLifecycle={onLifecycle}
          onPage={openPage}
        />
      )}
    </div>
  );
}

interface ViewProps {
  /** The lists beside this one, for the phone's menu. */
  sets: readonly ExploreSet[];
  onSet: (id: SetId) => void;
  explorer: Explorer;
  stop: Stop;
  views: readonly SavedView[];
  userId: string;
  tool: Tool | null;
  setTool: (t: Tool | null) => void;
  change: (next: Partial<ViewSpec>) => void;
  onBack?: () => void;
  onDrill: (path: DrillPath) => void;
  onRecord: (to: RecordRef) => void;
  onSaved: (viewId: string) => void;
}

function View({ sets, onSet, explorer, stop, views, userId, tool, setTool, change, onBack, onDrill, onRecord, onSaved }: ViewProps) {
  const say = useSay();
  const { spec } = stop;
  const { range, today } = explorer;
  const set = setOf(spec.set);
  const all = explorer.rows(spec.set);
  // Typing in the search stays quick while a long list is found again behind it
  const settled = useDeferredValue(spec);
  const before = useMemo(() => rowsBefore(all, settled, range, today), [all, settled, range, today]);
  const { rows, undated } = useMemo(() => findRows(all, settled, before?.now ?? range), [all, settled, before, range]);
  const saved = views.find((v) => v.id === stop.viewId);
  const toggle = (t: Tool) => setTool(tool === t ? null : t);
  const day = dayField(set, spec);
  const asOf = range.to < today ? range.to : today;
  const shownDates = before?.now ?? range;
  // On the screen in its language; a file is in English
  const dates = set.dates === 'as of' ? `As of ${formatDate(asOf)}` : set.day && !day ? 'All dates' : rangeText(shownDates);
  const datesSaid = set.dates === 'as of' ? say('As of {day}', { day: formatDate(asOf) }) : set.day && !day ? say('All dates') : dateRangeSaid(say, shownDates);
  const button = (t: Tool, label: string, Icon: typeof List, className = '', iconOnPhone = false, n = 0) => (
    <button type="button" aria-expanded={tool === t} onClick={() => toggle(t)} className={`${plainButton} ${tool === t ? '!border-teal-600 bg-teal-500/10' : ''} ${iconOnPhone ? 'max-sm:!px-3.5' : ''} ${className}`} data-testid={`explore-open-${t}`}>
      <Icon className="w-4 h-4" aria-hidden="true" /> <span className={iconOnPhone ? 'max-sm:sr-only' : ''}>{say(label)}</span>{n ? <span>({n})</span> : null}
    </button>
  );
  const filterCount = spec.filters.length;
  const checked = MARKED_SETS.has(spec.set) ? rows.filter((r) => r.cells.mark === MARK_WORDS.checked).length : undefined;
  // On a phone these stand behind the View button, so the list starts near the top
  const behind = tool === 'view' ? '' : 'max-sm:hidden';
  const props = { rows, spec: settled, onDrill, before: before?.rows };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start sm:items-center gap-x-4 gap-y-2">
        {onBack && (
          <button type="button" onClick={onBack} className={plainButton} data-testid="explore-back">
            <ChevronLeft className="w-4 h-4" aria-hidden="true" /> {say('Back')}
          </button>
        )}
        <div className="flex-1 min-w-0">
          {sets.length > 1 && (
            <select value={spec.set} onChange={(e) => onSet(e.target.value as SetId)} aria-label={say('Lists')} className={`${filterFieldClass} h-11 !text-sm !font-extrabold sm:hidden`} data-testid="explore-set-phone">
              {sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {say(s.title)}
                </option>
              ))}
            </select>
          )}
          <h2 className={`text-lg font-extrabold text-fg break-words ${sets.length > 1 && !saved ? 'max-sm:sr-only' : ''}`}>{saved?.name ?? say(set.title)}</h2>
          <p className={noteClass} role="status" data-testid="explore-count">
            {countSaid(say, rows.length, set.noun)}. {datesSaid}
            {undated > 0 && `. ${say(undated === 1 ? '{n} more has no {field}' : '{n} more have no {field}', { n: undated.toLocaleString('en-IN'), field: say(fieldOf(set, day!)!.label).toLowerCase() })}`}
            {checked !== undefined && rows.length > 0 && `. ${say('{n} of {all} checked', { n: checked.toLocaleString('en-IN'), all: rows.length.toLocaleString('en-IN') })}`}
          </p>
        </div>
        <div className="flex gap-2">
          {button('save', 'Save', Save, '', true)}
          {button('download', 'Download', Download, '', true)}
        </div>
      </div>
      {tool === 'save' && <SavePanel key={stop.viewId ?? ''} spec={spec} saved={saved} views={views} userId={userId} onClose={() => setTool(null)} onSaved={onSaved} />}
      {tool === 'download' && <DownloadPanel spec={spec} rows={rows} before={before} dates={dates} onClose={() => setTool(null)} />}

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={say('Show as')} className={`${behind} grid grid-cols-3 w-full sm:w-auto rounded-xl border border-line bg-surface p-1`}>
          {SHOWS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={spec.show === id} onClick={() => { change({ show: id }); if (tool === 'columns' || tool === 'addup') setTool(null); }} className={`inline-flex items-center justify-center gap-1.5 min-h-10 sm:min-h-9 px-3 rounded-lg text-sm font-bold ${spec.show === id ? 'bg-primary text-on-primary' : 'text-fg-muted hover:text-fg'}`} data-testid={`explore-show-${id}`}>
              <Icon className="w-4 h-4" aria-hidden="true" /> {say(label)}
            </button>
          ))}
        </div>
        <label className="relative flex-1 min-w-44 max-sm:min-w-0 max-sm:-order-3">
          <span className="sr-only">{say('Search {what}', { what: say(set.title).toLowerCase() })}</span>
          <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" value={spec.search} onChange={(e) => change({ search: e.target.value })} placeholder={say('Search anything here')} className={`${filterFieldClass} h-11 pl-9 font-medium`} data-testid="explore-search" />
        </label>
        {button('filters', 'Filters', SlidersHorizontal, 'max-sm:-order-2', true, filterCount)}
        <button type="button" aria-expanded={tool === 'view'} onClick={() => toggle('view')} className={`${plainButton} sm:hidden -order-1 !px-3.5 ${tool === 'view' || spec.show !== 'list' || spec.compare ? '!border-teal-600 bg-teal-500/10' : ''}`} data-testid="explore-open-view">
          <Columns3 className="w-4 h-4" aria-hidden="true" /> <span className="sr-only">{say('List, totals, chart, columns and comparison')}</span>
        </button>
        <div className={`${behind} flex gap-2 w-full sm:w-auto`}>
          {spec.show === 'list' ? button('columns', 'Columns', Columns3, 'flex-1 sm:flex-none') : button('addup', spec.show === 'chart' ? 'Set up chart' : 'Add up by', Columns3, 'flex-1 sm:flex-none')}
        </div>
        {day && (
          <label className={`${behind} relative w-full sm:w-auto`}>
            <span className="sr-only">{say('Compare with')}</span>
            <ArrowLeftRight className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <select value={spec.compare ?? ''} onChange={(e) => change({ compare: (e.target.value || undefined) as Compared | undefined })} className={`${filterFieldClass} h-11 pl-9 ${spec.compare ? '!border-teal-600 bg-teal-500/10' : ''}`} data-testid="explore-compare">
              <option value="">{say('Not compared')}</option>
              <option value="before">{say('Against the period before')}</option>
              <option value="year">{say('Against a year before')}</option>
            </select>
          </label>
        )}
      </div>
      {day && spec.compare && (before ? <CompareStrip rows={rows} before={before} spec={settled} /> : <p className={noteClass} data-testid="explore-no-compare">{say('Choose dates at the top to compare: all dates have nothing before them.')}</p>)}

      {(filterCount > 0 || spec.search || spec.on !== undefined) && (
        <div className="flex flex-wrap items-center gap-2">
          {spec.on !== undefined && <Chip text={day ? `${say('Dates go by')}: ${say(fieldOf(set, day)!.label)}` : say('Any date')} onRemove={() => change({ on: undefined })} />}
          {spec.filters.map((f, i) => (
            <Chip key={`${f.f}-${i}`} text={filterText(set, f, say)} onRemove={() => change({ filters: spec.filters.filter((_, n) => n !== i) })} />
          ))}
          {(filterCount > 0 || spec.search) && <ClearFilters label={say('Clear filters')} testId="explore" onClick={() => change({ filters: [], search: '', on: undefined })} />}
        </div>
      )}
      {tool === 'filters' && <FilterPanel spec={spec} change={change} onClose={() => setTool(null)} all={all} range={range} />}
      {tool === 'columns' && <ColumnPanel spec={spec} change={change} onClose={() => setTool(null)} />}
      {tool === 'addup' && <AddUpPanel spec={spec} change={change} onClose={() => setTool(null)} />}

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted" data-testid="explore-empty">
          {all.length === 0 ? say('There are no {what} yet.', { what: say(set.noun[1]) }) : say('No {what} match these dates and filters. {n} are kept in all.', { what: say(set.noun[1]), n: all.length.toLocaleString('en-IN') })}
        </div>
      ) : settled.show === 'list' ? (
        <ListResult rows={rows} spec={settled} change={change} onOpen={(row) => onRecord({ set: spec.set, id: row.id })} />
      ) : settled.show === 'totals' ? (
        <TotalsResult {...props} change={change} />
      ) : (
        <ChartResult {...props} />
      )}
      {set.note && <p className={noteClass}>{say(set.note)}</p>}
    </div>
  );
}

function Chip({ text, onRemove }: { text: string; onRemove: () => void }) {
  const say = useSay();
  return (
    <span className="inline-flex items-center max-w-full rounded-xl bg-teal-500/10 text-xs font-bold text-teal-800 dark:text-teal-200 pl-3" data-testid="explore-chip">
      <span className="min-w-0 truncate">{text}</span>
      <button type="button" onClick={onRemove} aria-label={say('Take off {what}', { what: text })} className="grid place-items-center w-11 h-11 sm:w-9 sm:h-9 shrink-0 hover:text-fg">
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}

function SavePanel({ spec, saved, views, userId, onClose, onSaved }: { spec: ViewSpec; saved?: SavedView; views: readonly SavedView[]; userId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const say = useSay();
  const [name, setName] = useState(saved?.name ?? specTitle(spec, say));
  const [onBoard, setOnBoard] = useState(saved ? saved.board !== undefined : true);
  const [problem, setProblem] = useState('');
  const taken = views.find((v) => v.name.toLowerCase() === name.trim().toLowerCase());
  const save = () => {
    try {
      const view = dbStore.saveView(userId, { name, spec: spec as unknown as Record<string, unknown> });
      const wasOn = taken?.board !== undefined;
      // A new one comes first on the board; one already there keeps its place
      if (onBoard && !wasOn) dbStore.setBoard(userId, [view.id, ...boardIds(views, userId).filter((id) => id !== view.id)]);
      if (!onBoard && wasOn) dbStore.setBoard(userId, boardIds(views, userId).filter((id) => id !== view.id));
      onSaved(view.id);
      onClose();
    } catch (err) {
      setProblem(err instanceof Error ? say(err.message) : say('It could not be saved.'));
    }
  };
  return (
    <Panel title={say('Save this view')} onClose={onClose} testId="explore-save">
      <form
        className="space-y-3 max-w-lg"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="block">
          <span className="block text-xs font-bold text-fg-muted mb-1">{say('Name')}</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${filterFieldClass} h-11`} data-testid="explore-save-name" />
        </label>
        <label className="flex items-center gap-3 min-h-11 text-sm text-fg cursor-pointer">
          <input type="checkbox" checked={onBoard} onChange={(e) => setOnBoard(e.target.checked)} className="h-4 w-4 accent-teal-600" /> {say('Show it on my board')}
        </label>
        {taken && <p className="text-xs font-bold text-lane-fg">{say('You have a view of this name. Saving puts this one in its place.')}</p>}
        {problem && <p role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-400">{problem}</p>}
        <button type="submit" disabled={!name.trim()} className={mainButton} data-testid="explore-save-go">
          {say('Save')}
        </button>
        <p className={noteClass}>{say('The dates are not saved with it: a view shows whatever dates are chosen at the top.')}</p>
      </form>
    </Panel>
  );
}

const FORMATS: { id: FileFormat; label: string }[] = [
  { id: 'xlsx', label: 'Excel' },
  { id: 'pdf', label: 'PDF' },
  { id: 'csv', label: 'CSV' },
];

function DownloadPanel({ spec, rows, before, dates, onClose }: { spec: ViewSpec; rows: Parameters<typeof exploreFile>[0]; before?: ComparedRows; dates: string; onClose: () => void }) {
  const say = useSay();
  const [busy, setBusy] = useState<FileFormat | null>(null);
  const [message, setMessage] = useState('');
  const download = async (format: FileFormat) => {
    setBusy(format);
    setMessage('');
    // The button shows it is working before a long file takes over the phone
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const file = exploreFile(rows, spec, dates, format, new Date(), before && { rows: before.rows, dates: rangeText(before.before) });
      saveFile(file);
      setMessage(say('{file} is downloaded.', { file: file.name }));
    } catch (err) {
      console.error('The download could not be made', err);
      setMessage(say('The file could not be made. Try fewer records.'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Panel title={say('Download what is shown')} onClose={onClose} testId="explore-download">
      <div className="flex flex-wrap gap-2">
        {FORMATS.map((f) => (
          <button key={f.id} type="button" disabled={!rows.length || busy !== null} onClick={() => void download(f.id)} className={f.id === 'xlsx' ? mainButton : plainButton} data-testid={`explore-download-${f.id}`}>
            {busy === f.id ? say('Making it') : f.label}
          </button>
        ))}
      </div>
      <p className={noteClass}>{say(spec.show === 'list' ? 'These records, with the columns on the screen.' : 'The totals. Excel has the records behind them on a sheet of their own.')}</p>
      <p role="status" className="text-sm font-bold text-fg break-words empty:hidden" data-testid="explore-download-message">
        {message}
      </p>
    </Panel>
  );
}
