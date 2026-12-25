'use client';

import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react';
import { cardClass, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { countText, drill, filterText, findRows, readSpec, STARTER_BOARD, type ViewSpec } from '@/lib/explorer';
import { setOf, type Explorer } from '@/lib/explorer-sets';
import type { RecordRef } from '@/lib/explorer-records';
import { dbStore } from '@/lib/db-store';
import type { SavedView } from '@/types';
import { iconButton, linkClass } from './ExploreParts';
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
export function BoardView({ explorer, views, userId, onView, onRecord }: { explorer: Explorer; views: readonly SavedView[]; userId: string; onView: (spec: ViewSpec, view?: SavedView) => void; onRecord: (to: RecordRef) => void }) {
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
  return (
    <div className="space-y-4" data-testid="explore-board">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted max-w-xl">{isStarter ? 'A board to start with. Open any list, set it up as you like and press Save to put it here.' : 'Your saved views, for the dates chosen above. Tap a title to open it and change it.'}</p>
        <button type="button" className={plainButton} aria-pressed={editing} onClick={() => setEditing((v) => !v)} data-testid="explore-board-edit">
          {editing ? 'Done' : 'Change the board'}
        </button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {tiles.map((t, i) => (
          <BoardTile key={t.key} tile={t} explorer={explorer} onView={(spec) => onView(spec, views.find((v) => v.id === t.id))} onRecord={onRecord}>
            {editing && (
              <span className="flex shrink-0">
                <button type="button" className={iconButton} disabled={i === 0} aria-label={`Move ${t.name} earlier`} onClick={() => move(i, -1)}>
                  <ArrowUp className="w-4 h-4" aria-hidden="true" />
                </button>
                <button type="button" className={iconButton} disabled={i === tiles.length - 1} aria-label={`Move ${t.name} later`} onClick={() => move(i, 1)}>
                  <ArrowDown className="w-4 h-4" aria-hidden="true" />
                </button>
                <button type="button" className={iconButton} aria-label={`Take ${t.name} off the board`} onClick={() => put(tiles.filter((x) => x !== t))} data-testid="explore-board-remove">
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </span>
            )}
          </BoardTile>
        ))}
      </div>
      {views.length > 0 && <SavedViews views={views} userId={userId} onView={onView} />}
    </div>
  );
}

function BoardTile({ tile, explorer, onView, onRecord, children }: { tile: Tile; explorer: Explorer; onView: (spec: ViewSpec) => void; onRecord: (to: RecordRef) => void; children?: React.ReactNode }) {
  const { spec, name } = tile;
  const set = setOf(spec.set);
  const { rows } = findRows(explorer.rows(spec.set), spec, explorer.range);
  const filters = spec.filters.filter((f) => !set.start || f.label !== set.start.label).map((f) => filterText(set, f));
  const props = { rows, spec, small: true, onDrill: (path: Parameters<typeof drill>[1]) => onView(drill(spec, path)) };
  return (
    <section aria-label={name} className={cardClass} data-testid="explore-tile">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="min-w-0">
          <h3>
            <button type="button" onClick={() => onView(spec)} className="text-left text-base font-extrabold text-fg hover:text-teal-700 dark:hover:text-teal-300 break-words">
              {name}
            </button>
          </h3>
          <p className={noteClass}>{[countText(rows.length, set.noun), ...filters].join(' · ')}</p>
        </div>
        {children}
      </div>
      {rows.length === 0 ? (
        <p className="py-6 text-sm text-fg-muted">Nothing in these dates.</p>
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
  const onBoard = views.filter((v) => v.board !== undefined).sort((a, b) => a.board! - b.board!).map((v) => v.id);
  return (
    <section aria-labelledby="explore-saved-views" className={cardClass}>
      <h3 id="explore-saved-views" className="text-base font-extrabold text-fg mb-2">
        Saved views
      </h3>
      <ul className="divide-y divide-line-subtle">
        {views.map((v) => {
          const spec = readSpec(v.spec);
          return (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 min-h-12 py-1" data-testid="explore-saved-view">
              <button type="button" disabled={!spec} onClick={() => spec && onView(spec, v)} className="flex-1 min-w-40 text-left text-sm font-bold text-fg hover:text-teal-700 dark:hover:text-teal-300 disabled:opacity-50">
                {v.name} <span className={`${noteClass} font-normal`}>{spec ? setOf(spec.set).title : 'Its list is no longer in the app'}</span>
              </button>
              <button type="button" className={linkClass} onClick={() => dbStore.setBoard(userId, v.board === undefined ? [...onBoard, v.id] : onBoard.filter((id) => id !== v.id))}>
                {v.board === undefined ? 'Put on the board' : 'Take off the board'}
              </button>
              {asked === v.id ? (
                <button type="button" className={`${linkClass} !text-rose-700 dark:!text-rose-400`} onClick={() => dbStore.deleteView(userId, v.id)} onBlur={() => setAsked(null)} data-testid="explore-delete-sure">
                  Delete for good
                </button>
              ) : (
                <button type="button" className={iconButton} aria-label={`Delete ${v.name}`} onClick={() => setAsked(v.id)}>
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
