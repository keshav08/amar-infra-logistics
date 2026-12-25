'use client';

import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react';
import { cardClass, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { drill, filterText, findRows, readSpec, rowsBefore, STARTER_BOARD, type ViewSpec } from '@/lib/explorer';
import { setOf, type Explorer } from '@/lib/explorer-sets';
import type { RecordRef } from '@/lib/explorer-records';
import { dbStore } from '@/lib/db-store';
import type { SavedView } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { countSaid } from '@/lib/explorer-words';
import type { PlaceRef } from '@/lib/place-page';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { CompareStrip } from './CompareStrip';
import { iconButton, linkClass } from './ExploreParts';
import { MorningSummary } from './MorningSummary';
import { ShareWith } from './SharePanel';
import { useSay } from './use-say';
import { ChartResult, ListResult, TotalsResult } from './ExploreResult';

interface Tile {
  key: string;
  name: string;
  spec: ViewSpec;
  /** The saved view it is; none on the starter board. */
  id?: string;
}

/** A view of the starter board, saved as the login's own; a view it already has by that name is left as it is. */
const keptStarter = ({ name, spec }: { name: string; spec: ViewSpec }, views: readonly SavedView[], userId: string) =>
  (views.find((v) => v.name.toLowerCase() === name.toLowerCase()) ?? dbStore.saveView(userId, { name, spec: spec as unknown as Record<string, unknown> })).id;

/** The views on the board now, in order. A starter board becomes the login's own, so adding to it takes nothing away. */
export function boardIds(views: readonly SavedView[], userId: string): string[] {
  const own = views.filter((v) => v.board !== undefined && readSpec(v.spec)).sort((a, b) => a.board! - b.board!).map((v) => v.id);
  return own.length ? own : STARTER_BOARD.map((t) => keptStarter(t, views, userId));
}

/** The login's own front page: the views it has put there, or a starter board until it has. */
export function BoardView({ explorer, views, userId, onView, onRecord, onPage, onRequirement, onStuck }: {
  explorer: Explorer;
  views: readonly SavedView[];
  userId: string;
  onView: (spec: ViewSpec, view?: SavedView) => void;
  onRecord: (to: RecordRef) => void;
  onPage: (page: PlaceRef) => void;
  onRequirement: (id: string) => void;
  /** Everything over its time limit, on Lifecycle. */
  onStuck: () => void;
}) {
  const say = useSay();
  const [editing, setEditing] = useState(false);
  const pinned = views.filter((v) => v.board !== undefined).sort((a, b) => a.board! - b.board!);
  const own = pinned.flatMap((v): Tile[] => { const spec = readSpec(v.spec); return spec ? [{ key: v.id, id: v.id, name: v.name, spec }] : []; });
  const isStarter = own.length === 0;
  const tiles: Tile[] = isStarter ? STARTER_BOARD.map((s) => ({ key: s.name, ...s })) : own;

  const put = (next: Tile[]) => dbStore.setBoard(userId, next.map((t) => t.id ?? keptStarter(t, views, userId)));
  const move = (i: number, by: number) => {
    const next = [...tiles];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    put(next);
  };
  const shared = dbStore.getSharedViews(userId);
  return (
    <div className="space-y-4" data-testid="explore-board">
      <MorningSummary explorer={explorer} userId={userId} onView={onView} onRequirement={onRequirement} onStuck={onStuck} />
      <div className="grid gap-2 sm:grid-cols-2">
        <PagePicker kind="sites" explorer={explorer} onPage={onPage} />
        <PagePicker kind="parties" explorer={explorer} onPage={onPage} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted max-w-xl">{say(isStarter ? 'A board to start with. Open any list, set it up as you like and press Save to put it here.' : 'Your saved views, for the dates chosen above. Tap a title to open it and change it.')}</p>
        <button type="button" className={plainButton} aria-pressed={editing} onClick={() => setEditing((v) => !v)} data-testid="explore-board-edit">
          {say(editing ? 'Done' : 'Change the board')}
        </button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {tiles.map((t, i) => (
          <BoardTile key={t.key} tile={t} explorer={explorer} onView={(spec) => onView(spec, views.find((v) => v.id === t.id))} onRecord={onRecord}>
            {editing && (
              <span className="flex shrink-0">
                <button type="button" className={iconButton} disabled={i === 0} aria-label={say('Move {what} earlier', { what: say(t.name) })} onClick={() => move(i, -1)}>
                  <ArrowUp className="w-4 h-4" aria-hidden="true" />
                </button>
                <button type="button" className={iconButton} disabled={i === tiles.length - 1} aria-label={say('Move {what} later', { what: say(t.name) })} onClick={() => move(i, 1)}>
                  <ArrowDown className="w-4 h-4" aria-hidden="true" />
                </button>
                <button type="button" className={iconButton} aria-label={say('Take {what} off the board', { what: say(t.name) })} onClick={() => put(tiles.filter((x) => x !== t))} data-testid="explore-board-remove">
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </span>
            )}
          </BoardTile>
        ))}
      </div>
      {shared.length > 0 && <SharedWithYou shared={shared} views={views} userId={userId} onView={onView} />}
      {views.length > 0 && <SavedViews views={views} userId={userId} onView={onView} />}
    </div>
  );
}

/** Straight to one site or one party. */
function PagePicker({ kind, explorer, onPage }: { kind: PlaceRef['kind']; explorer: Explorer; onPage: (page: PlaceRef) => void }) {
  const say = useSay();
  const name = kind === 'sites' ? 'site' : 'party';
  const rows = [...explorer.rows(kind)].sort((a, b) => String(a.cells[name]).localeCompare(String(b.cells[name])));
  if (!rows.length) return null;
  return (
    <select aria-label={say(kind === 'sites' ? 'Open a site page' : 'Open a party page')} value="" onChange={(e) => e.target.value && onPage({ kind, id: e.target.value })} className={`${filterFieldClass} h-11`} data-testid={`explore-page-${kind}`}>
      <option value="">{say(kind === 'sites' ? 'Open a site page' : 'Open a party page')}</option>
      {rows.map((r) => (
        <option key={r.id} value={r.id}>
          {String(r.cells[name])}
        </option>
      ))}
    </select>
  );
}

/** Views other Data explorer logins have sent: to open, or to keep a copy of. */
function SharedWithYou({ shared, views, userId, onView }: { shared: readonly SavedView[]; views: readonly SavedView[]; userId: string; onView: (spec: ViewSpec, view?: SavedView) => void }) {
  const say = useSay();
  return (
    <section aria-labelledby="explore-shared-views" className={cardClass} data-testid="explore-shared">
      <h3 id="explore-shared-views" className="text-base font-extrabold text-fg mb-2">
        {say('Shared with you')}
      </h3>
      <ul className="divide-y divide-line-subtle">
        {shared.map((v) => {
          const spec = readSpec(v.spec);
          const kept = views.some((x) => x.name.toLowerCase() === v.name.toLowerCase());
          return (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 min-h-12 py-1">
              <button type="button" disabled={!spec} onClick={() => spec && onView(spec)} className="flex-1 min-w-40 min-h-11 text-left text-sm font-bold text-fg hover:text-teal-700 dark:hover:text-teal-300 disabled:opacity-50">
                {v.name} <span className={`${noteClass} font-normal`}>{spec ? say('from {name}', { name: v.owner_name ?? '' }) : say('Its list is no longer in the app')}</span>
              </button>
              {kept ? (
                <span className={noteClass}>{say('You have a view of this name')}</span>
              ) : (
                <button type="button" className={linkClass} disabled={!spec} onClick={() => dbStore.saveView(userId, { name: v.name, spec: v.spec })} data-testid="explore-keep-copy">
                  {say('Keep a copy')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function BoardTile({ tile, explorer, onView, onRecord, children }: { tile: Tile; explorer: Explorer; onView: (spec: ViewSpec) => void; onRecord: (to: RecordRef) => void; children?: React.ReactNode }) {
  const say = useSay();
  const { spec } = tile;
  // A starter view has the app's own name; a saved one its owner's
  const name = tile.id ? tile.name : say(tile.name);
  const set = setOf(spec.set);
  const all = explorer.rows(spec.set);
  const before = rowsBefore(all, spec, explorer.range, explorer.today);
  const { rows } = findRows(all, spec, before?.now ?? explorer.range);
  const filters = spec.filters.filter((f) => !set.start || f.label !== set.start.label).map((f) => filterText(set, f, say));
  const props = { rows, spec, small: true, before: before?.rows, onDrill: (path: Parameters<typeof drill>[1]) => onView(drill(spec, path)) };
  return (
    <section aria-label={name} className={cardClass} data-testid="explore-tile">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h3>
            <button type="button" onClick={() => onView(spec)} className="text-left text-base font-extrabold text-fg hover:text-teal-700 dark:hover:text-teal-300 break-words">
              {name}
            </button>
          </h3>
          <p className={noteClass}>{[countSaid(say, rows.length, set.noun), ...filters].join('. ')}</p>
        </div>
        {children}
      </div>
      {before && <CompareStrip rows={rows} before={before} spec={spec} small />}
      {rows.length === 0 ? (
        <p className="py-6 text-sm text-fg-muted">{say('Nothing in these dates.')}</p>
      ) : spec.show === 'list' ? (
        <ListResult rows={rows} spec={spec} small onOpen={(row) => onRecord({ set: spec.set, id: row.id })} />
      ) : spec.show === 'totals' ? (
        <TotalsResult {...props} />
      ) : (
        <ChartResult {...props} />
      )}
    </section>
  );
}

function SavedViews({ views, userId, onView }: { views: readonly SavedView[]; userId: string; onView: (spec: ViewSpec, view?: SavedView) => void }) {
  // A delete takes a second tap in place, not a window
  const [asked, setAsked] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const { currentUser } = useAuth();
  const say = useSay();
  const onBoard = views.filter((v) => v.board !== undefined).sort((a, b) => a.board! - b.board!).map((v) => v.id);
  return (
    <section aria-labelledby="explore-saved-views" className={cardClass}>
      <h3 id="explore-saved-views" className="text-base font-extrabold text-fg mb-2">
        {say('Saved views')}
      </h3>
      <ul className="divide-y divide-line-subtle">
        {views.map((v) => {
          const spec = readSpec(v.spec);
          return (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 min-h-12 py-1" data-testid="explore-saved-view">
              <button type="button" disabled={!spec} onClick={() => spec && onView(spec, v)} className="flex-1 min-w-40 text-left text-sm font-bold text-fg hover:text-teal-700 dark:hover:text-teal-300 disabled:opacity-50">
                {v.name} <span className={`${noteClass} font-normal`}>{say(spec ? setOf(spec.set).title : 'Its list is no longer in the app')}</span>
              </button>
              <button type="button" className={linkClass} aria-expanded={sending === v.id} onClick={() => setSending(sending === v.id ? null : v.id)} data-testid="explore-send">
                {v.shared_with?.length ? say('Shared with {n}', { n: v.shared_with.length }) : say('Share')}
              </button>
              <button type="button" className={linkClass} onClick={() => dbStore.setBoard(userId, v.board === undefined ? [...onBoard, v.id] : onBoard.filter((id) => id !== v.id))}>
                {say(v.board === undefined ? 'Put on the board' : 'Take off the board')}
              </button>
              {asked === v.id ? (
                <button type="button" className={`${linkClass} !text-rose-700 dark:!text-rose-400`} onClick={() => dbStore.deleteView(userId, v.id)} onBlur={() => setAsked(null)} data-testid="explore-delete-sure">
                  {say('Delete for good')}
                </button>
              ) : (
                <button type="button" className={iconButton} aria-label={say('Delete {what}', { what: v.name })} onClick={() => setAsked(v.id)}>
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              {sending === v.id && <ShareWith view={v} user={currentUser} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
