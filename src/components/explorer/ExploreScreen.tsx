'use client';

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { BarChart3, ChevronLeft, Columns3, Download, List, Save, Search, SlidersHorizontal, Table2, X } from 'lucide-react';
import { ClearFilters, filterFieldClass } from '@/components/common/ListFilterBar';
import { mainButton, noteClass, plainButton, readDashboardData, useRecordsVersion } from '@/components/dashboard/DashboardParts';
import { useAuth } from '@/context/AuthContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { rangeText } from '@/lib/dashboard-export';
import { dbStore } from '@/lib/db-store';
import { countText, dayField, drill, exploreFile, filterText, findRows, specTitle, startSpec, type FileFormat, type Show, type ViewSpec } from '@/lib/explorer';
import type { RecordRef } from '@/lib/explorer-records';
import { Explorer, fieldOf, setOf, SETS, TOPICS, type SetId, type TopicId } from '@/lib/explorer-sets';
import { saveFile } from '@/lib/share-file';
import { formatDate, todayDateKey } from '@/lib/utils';
import type { SavedView } from '@/types';
import { boardIds, BoardView } from './BoardView';
import { Panel, Pills } from './ExploreParts';
import { ChartResult, ListResult, TotalsResult, type DrillPath } from './ExploreResult';
import { AddUpPanel, ColumnPanel, FilterPanel } from './ExploreTools';
import { RecordPanel } from './RecordPanel';

/** One stop on the way: a view, and the saved one it was opened from. */
interface Stop {
  spec: ViewSpec;
  viewId?: string;
}
interface Place {
  /** The views gone through, the one on screen last. Empty: the board. */
  trail: Stop[];
  records: RecordRef[];
}
const BOARD: Place = { trail: [], records: [] };
/** Kept while the app is open, so a look at another tab does not lose a view being built. For the login that built it. */
let kept: { userId: string; place: Place } | undefined;

type Tool = 'filters' | 'columns' | 'addup' | 'save' | 'download';
const PLACES = [{ id: 'board' as const, label: 'My board' }, ...TOPICS];
const SHOWS: { id: Show; label: string; icon: typeof List }[] = [
  { id: 'list', label: 'List', icon: List },
  { id: 'totals', label: 'Totals', icon: Table2 },
  { id: 'chart', label: 'Chart', icon: BarChart3 },
];

/**
 * The Data explorer's screen (Sunny, 25 Dec: the client wants to see all the details, in tabs, and to change what is
 * shown on the go). Every record of the app in one place: as a list, added up or drawn, with any filter and column.
 * It only reads; the views it saves are the login's own.
 */
export function ExploreScreen() {
  const { currentUser } = useAuth();
  const userId = currentUser?.id ?? '';
  const version = useRecordsVersion();
  const { range } = usePeriodFilter();
  const today = todayDateKey();
  const [place, setPlace] = useState<Place>(() => (kept?.userId === userId ? kept.place : BOARD));
  const [tool, setTool] = useState<Tool | null>(null);
  useEffect(() => {
    kept = { userId, place };
  }, [userId, place]);

  // Every list is worked out from the records once, when it is first looked at; again only when a record or the dates change
  const explorer = useMemo(() => {
    const rates = dbStore.stockRates();
    return new Explorer(
      { ...readDashboardData(currentUser), users: dbStore.getUsers(), vehicles: dbStore.getVehicles(), vehicleTotals: dbStore.getVehicleTotals(), revisions: dbStore.getPORevisions(), audit: dbStore.getAuditLogs(), stockRate: rates },
      range,
      today
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, currentUser, range, today]);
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
  const openRecord = (to: RecordRef) => setPlace((held) => ({ ...held, records: [...held.records, to] }));

  const topic: TopicId | 'board' = stop ? setOf(stop.spec.set).topic : 'board';
  const sets = SETS.filter((s) => s.topic === topic);
  return (
    <div className="space-y-4" data-testid="explore-screen">
      {/* On a phone the list comes first: the title is on the board alone */}
      <div className={stop ? 'hidden sm:block' : ''}>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">Explore</h1>
        <p className="text-sm text-fg-muted mt-0.5">Every record, cut any way you like, for the dates chosen at the top. Looking changes nothing.</p>
      </div>
      <Pills label="What to look at" items={PLACES} value={topic} testId="explore-topic" onPick={(id) => { if (id === 'board') { setPlace(BOARD); setTool(null); } else goTo({ spec: startSpec(SETS.find((s) => s.topic === id)!.id) }, []); }} />
      {stop ? (
        <>
          {sets.length > 1 && <Pills label="Lists" items={sets.map((s) => ({ id: s.id, label: s.title }))} value={stop.spec.set} testId="explore-set" onPick={(id: SetId) => goTo({ spec: { ...startSpec(id), show: stop.spec.show } }, [])} />}
          <View key={stop.spec.set} explorer={explorer} stop={stop} views={views} userId={userId} tool={tool} setTool={setTool} change={change} onBack={place.trail.length > 1 ? back : undefined} onDrill={(path) => goTo({ spec: drill(stop.spec, path) })} onRecord={openRecord} onSaved={(viewId) => setPlace((held) => ({ ...held, trail: held.trail.map((s, i) => (i === held.trail.length - 1 ? { ...s, viewId } : s)) }))} />
        </>
      ) : (
        <BoardView explorer={explorer} views={views} userId={userId} onView={(spec, view) => goTo({ spec, viewId: view?.id }, [])} onRecord={openRecord} />
      )}
      {place.records.length > 0 && (
        <RecordPanel
          explorer={explorer}
          stack={place.records}
          onOpen={openRecord}
          onBack={() => setPlace((held) => ({ ...held, records: held.records.slice(0, -1) }))}
          onClose={() => setPlace((held) => ({ ...held, records: [] }))}
          onView={(spec) => goTo({ spec })}
        />
      )}
    </div>
  );
}

interface ViewProps {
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

function View({ explorer, stop, views, userId, tool, setTool, change, onBack, onDrill, onRecord, onSaved }: ViewProps) {
  const { spec } = stop;
  const { range, today } = explorer;
  const set = setOf(spec.set);
  const all = explorer.rows(spec.set);
  // Typing in the search stays quick while a long list is found again behind it
  const settled = useDeferredValue(spec);
  const { rows, undated } = useMemo(() => findRows(all, settled, range), [all, settled, range]);
  const saved = views.find((v) => v.id === stop.viewId);
  const toggle = (t: Tool) => setTool(tool === t ? null : t);
  const day = dayField(set, spec);
  const asOf = range.to < today ? range.to : today;
  const dates = set.dates === 'as of' ? `As of ${formatDate(asOf)}` : set.day && !day ? 'All dates' : rangeText(range);
  const button = (t: Tool, label: string, Icon: typeof List, className = '', iconOnPhone = false) => (
    <button type="button" aria-expanded={tool === t} onClick={() => toggle(t)} className={`${plainButton} ${tool === t ? '!border-teal-600 bg-teal-500/10' : ''} ${iconOnPhone ? 'max-sm:!px-3.5' : ''} ${className}`} data-testid={`explore-open-${t}`}>
      <Icon className="w-4 h-4" aria-hidden="true" /> <span className={iconOnPhone ? 'max-sm:sr-only' : ''}>{label}</span>
    </button>
  );
  const filterCount = spec.filters.length;
  const props = { rows, spec: settled, onDrill };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {onBack && (
          <button type="button" onClick={onBack} className={plainButton} data-testid="explore-back">
            <ChevronLeft className="w-4 h-4" aria-hidden="true" /> Back
          </button>
        )}
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-extrabold text-fg break-words">{saved?.name ?? set.title}</h2>
          <p className={noteClass} role="status" data-testid="explore-count">
            {countText(rows.length, set.noun)}. {dates}
            {undated > 0 && `. ${undated.toLocaleString('en-IN')} more ${undated === 1 ? 'has' : 'have'} no ${fieldOf(set, day!)!.label.toLowerCase()}`}
          </p>
        </div>
        <div className="flex gap-2">
          {button('save', 'Save', Save, '', true)}
          {button('download', 'Download', Download, '', true)}
        </div>
      </div>
      {tool === 'save' && <SavePanel key={stop.viewId ?? ''} spec={spec} saved={saved} views={views} userId={userId} onClose={() => setTool(null)} onSaved={onSaved} />}
      {tool === 'download' && <DownloadPanel spec={spec} rows={rows} dates={dates} onClose={() => setTool(null)} />}

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show as" className="grid grid-cols-3 w-full sm:w-auto rounded-xl border border-line bg-surface p-1">
          {SHOWS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={spec.show === id} onClick={() => { change({ show: id }); if (tool === 'columns' || tool === 'addup') setTool(null); }} className={`inline-flex items-center justify-center gap-1.5 min-h-10 sm:min-h-9 px-3 rounded-lg text-sm font-bold ${spec.show === id ? 'bg-primary text-on-primary' : 'text-fg-muted hover:text-fg'}`} data-testid={`explore-show-${id}`}>
              <Icon className="w-4 h-4" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        <label className="relative flex-1 min-w-44">
          <span className="sr-only">Search {set.title.toLowerCase()}</span>
          <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" value={spec.search} onChange={(e) => change({ search: e.target.value })} placeholder="Search anything here" className={`${filterFieldClass} h-11 pl-9 font-medium`} data-testid="explore-search" />
        </label>
        <div className="flex gap-2 w-full sm:w-auto">
          {button('filters', filterCount ? `Filters (${filterCount})` : 'Filters', SlidersHorizontal, 'flex-1 sm:flex-none')}
          {spec.show === 'list' ? button('columns', 'Columns', Columns3, 'flex-1 sm:flex-none') : button('addup', spec.show === 'chart' ? 'Set up chart' : 'Add up by', Columns3, 'flex-1 sm:flex-none')}
        </div>
      </div>

      {(filterCount > 0 || spec.search || spec.on !== undefined) && (
        <div className="flex flex-wrap items-center gap-2">
          {spec.on !== undefined && <Chip text={day ? `Dates go by: ${fieldOf(set, day)!.label}` : 'Any date'} onRemove={() => change({ on: undefined })} />}
          {spec.filters.map((f, i) => (
            <Chip key={`${f.f}-${i}`} text={filterText(set, f)} onRemove={() => change({ filters: spec.filters.filter((_, n) => n !== i) })} />
          ))}
          {(filterCount > 0 || spec.search) && <ClearFilters testId="explore" onClick={() => change({ filters: [], search: '', on: undefined })} />}
        </div>
      )}
      {tool === 'filters' && <FilterPanel spec={spec} change={change} onClose={() => setTool(null)} all={all} range={range} />}
      {tool === 'columns' && <ColumnPanel spec={spec} change={change} onClose={() => setTool(null)} />}
      {tool === 'addup' && <AddUpPanel spec={spec} change={change} onClose={() => setTool(null)} />}

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted" data-testid="explore-empty">
          {all.length === 0 ? `There are no ${set.noun[1]} yet.` : `No ${set.noun[1]} match these dates and filters. ${all.length.toLocaleString('en-IN')} are kept in all.`}
        </div>
      ) : settled.show === 'list' ? (
        <ListResult rows={rows} spec={settled} change={change} onOpen={(row) => onRecord({ set: spec.set, id: row.id })} />
      ) : settled.show === 'totals' ? (
        <TotalsResult {...props} change={change} />
      ) : (
        <ChartResult {...props} />
      )}
      {set.note && <p className={noteClass}>{set.note}</p>}
    </div>
  );
}

function Chip({ text, onRemove }: { text: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center max-w-full rounded-xl bg-teal-500/10 text-xs font-bold text-teal-800 dark:text-teal-200 pl-3" data-testid="explore-chip">
      <span className="min-w-0 truncate">{text}</span>
      <button type="button" onClick={onRemove} aria-label={`Take off ${text}`} className="grid place-items-center w-11 h-11 sm:w-9 sm:h-9 shrink-0 hover:text-fg">
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}

function SavePanel({ spec, saved, views, userId, onClose, onSaved }: { spec: ViewSpec; saved?: SavedView; views: readonly SavedView[]; userId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(saved?.name ?? specTitle(spec));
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
      setProblem(err instanceof Error ? err.message : 'It could not be saved.');
    }
  };
  return (
    <Panel title="Save this view" onClose={onClose} testId="explore-save">
      <form
        className="space-y-3 max-w-lg"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="block">
          <span className="block text-xs font-bold text-fg-muted mb-1">Name</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={`${filterFieldClass} h-11`} data-testid="explore-save-name" />
        </label>
        <label className="flex items-center gap-3 min-h-11 text-sm text-fg cursor-pointer">
          <input type="checkbox" checked={onBoard} onChange={(e) => setOnBoard(e.target.checked)} className="h-4 w-4 accent-teal-600" /> Show it on my board
        </label>
        {taken && <p className="text-xs font-bold text-lane-fg">You have a view of this name. Saving puts this one in its place.</p>}
        {problem && <p role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-400">{problem}</p>}
        <button type="submit" disabled={!name.trim()} className={mainButton} data-testid="explore-save-go">
          Save
        </button>
        <p className={noteClass}>The dates are not saved with it: a view shows whatever dates are chosen at the top.</p>
      </form>
    </Panel>
  );
}

const FORMATS: { id: FileFormat; label: string }[] = [
  { id: 'xlsx', label: 'Excel' },
  { id: 'pdf', label: 'PDF' },
  { id: 'csv', label: 'CSV' },
];

function DownloadPanel({ spec, rows, dates, onClose }: { spec: ViewSpec; rows: Parameters<typeof exploreFile>[0]; dates: string; onClose: () => void }) {
  const [busy, setBusy] = useState<FileFormat | null>(null);
  const [message, setMessage] = useState('');
  const download = async (format: FileFormat) => {
    setBusy(format);
    setMessage('');
    // The button shows it is working before a long file takes over the phone
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const file = exploreFile(rows, spec, dates, format);
      saveFile(file);
      setMessage(`${file.name} is downloaded.`);
    } catch (err) {
      console.error('The download could not be made', err);
      setMessage('The file could not be made. Try fewer records.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Panel title="Download what is shown" onClose={onClose} testId="explore-download">
      <div className="flex flex-wrap gap-2">
        {FORMATS.map((f) => (
          <button key={f.id} type="button" disabled={!rows.length || busy !== null} onClick={() => void download(f.id)} className={f.id === 'xlsx' ? mainButton : plainButton} data-testid={`explore-download-${f.id}`}>
            {busy === f.id ? 'Making it' : f.label}
          </button>
        ))}
      </div>
      <p className={noteClass}>{spec.show === 'list' ? 'These records, with the columns on the screen.' : 'The totals. Excel has the records behind them on a sheet of their own.'}</p>
      <p role="status" className="text-sm font-bold text-fg break-words empty:hidden" data-testid="explore-download-message">
        {message}
      </p>
    </Panel>
  );
}
