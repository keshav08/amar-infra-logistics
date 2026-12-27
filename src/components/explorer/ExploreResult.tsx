'use client';

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ShowMore, usePagedRows } from '@/components/common/ShowMore';
import {
  acrossOf,
  cellSaid,
  cellText,
  changeOf,
  comparedGroups,
  comparesLines,
  dimLabel,
  dimOf,
  figureText,
  groupRows,
  inWords,
  labelSaid,
  listTotals,
  measure,
  measureKind,
  measureLabel,
  shortFigure,
  sortRows,
  spread,
  type Change,
  type ComparedGroup,
  type Figure,
  type Group,
  type Series,
  type ViewSpec,
} from '@/lib/explorer';
import { fieldOf, setOf, type ExploreRow, type Field, type FieldKind } from '@/lib/explorer-sets';
import { countSaid, type Say } from '@/lib/explorer-words';
import { MarkSign } from './MarkPanel';
import { useSay } from './use-say';

/** What a view finds: a list, totals or a chart. Each total and each bar opens the records behind it. */

export type DrillPath = { dim: string; value: string; label: string }[];

interface ResultProps {
  rows: readonly ExploreRow[];
  spec: ViewSpec;
  onDrill: (path: DrillPath) => void;
  /** On the board: the first few lines alone. */
  small?: boolean;
  /** The same view for the period it is compared with. */
  before?: readonly ExploreRow[];
}

/** "▲ 12%": up or down is a fact and not good or bad, so it has no colour of its own. */
export function ChangeMark({ change, className = '' }: { change?: Change; className?: string }) {
  const say = useSay();
  if (!change) return null;
  if (change.way === 'same') return <span className={`text-xs text-fg-muted ${className}`}>{say('no change')}</span>;
  const Way = change.way === 'up' ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-bold text-fg-muted whitespace-nowrap ${className}`}>
      <Way className="w-3 h-3" aria-hidden="true" />
      <span className="sr-only">{say(change.way === 'up' ? 'up' : 'down')} </span>
      {change.percent === undefined ? say('new') : `${change.percent.toLocaleString('en-IN')}%`}
    </span>
  );
}

const isRight = (kind: FieldKind) => kind === 'number' || kind === 'qty' || kind === 'rate' || kind === 'money';
const th = 'py-2.5 px-3 text-xs font-bold text-fg-muted whitespace-nowrap bg-surface-muted';
const td = 'py-2.5 px-3 text-sm text-fg align-top';
const numeric = 'text-right tabular-nums whitespace-nowrap';

/* ---------- list ---------- */

export function ListResult({ rows, spec, change, onOpen, small }: { rows: readonly ExploreRow[]; spec: ViewSpec; change?: (next: Partial<ViewSpec>) => void; onOpen: (row: ExploreRow) => void; small?: boolean }) {
  const say = useSay();
  const set = setOf(spec.set);
  const sorted = useMemo(() => sortRows(rows, spec.sort), [rows, spec.sort]);
  const paged = usePagedRows(sorted, JSON.stringify(spec));
  const shown = small ? sorted.slice(0, 6) : paged.rows;
  const cols = (small ? spec.cols.slice(0, 5) : spec.cols).map((c) => fieldOf(set, c)!);
  const totals = listTotals(rows, set, cols.map((c) => c.id));
  const hasTotals = !small && totals.some((t) => t?.value !== undefined);
  const sortBy = (f: Field) => change?.({ sort: { f: f.id, down: spec.sort?.f === f.id ? !spec.sort.down : isRight(f.kind) || f.kind === 'day' } });
  return (
    <div className={small ? '' : 'rounded-2xl border border-line bg-surface overflow-hidden'}>
      <div className={`${small ? '' : 'hidden sm:block'} overflow-x-auto`} tabIndex={0} role="group" aria-label={say(set.title)}>
        <table className="w-full" data-testid="explore-table">
          <caption className="sr-only">{say(set.title)}</caption>
          <thead>
            <tr>
              {cols.map((f) => (
                <th key={f.id} scope="col" aria-sort={spec.sort?.f === f.id ? (spec.sort.down ? 'descending' : 'ascending') : undefined} className={`${th} ${isRight(f.kind) ? 'text-right' : 'text-left'}`}>
                  {change ? (
                    <button type="button" onClick={() => sortBy(f)} className={`inline-flex items-center gap-1 min-h-6 hover:text-fg ${spec.sort?.f === f.id ? 'text-fg' : ''}`} data-testid={`explore-head-${f.id}`}>
                      {say(f.label)}
                      {spec.sort?.f === f.id && (spec.sort.down ? <ArrowDown className="w-3 h-3" aria-hidden="true" /> : <ArrowUp className="w-3 h-3" aria-hidden="true" />)}
                    </button>
                  ) : (
                    say(f.label)
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} onClick={() => onOpen(row)} className="border-t border-line-subtle hover:bg-surface-muted cursor-pointer" data-testid="explore-row">
                {cols.map((f, i) => (
                  <td key={f.id} className={`${td} ${isRight(f.kind) ? numeric : f.kind === 'day' || f.id === 'po' || f.id === 'number' ? 'whitespace-nowrap max-w-72 truncate' : 'min-w-24 max-w-72'}`}>
                    {i === 0 ? (
                      <button
                        type="button"
                        className="text-left font-bold text-teal-700 dark:text-teal-300 hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(row);
                        }}
                      >
                        <MarkSign mark={row.cells.mark} />
                        {cellSaid(say, row.cells[f.id], f) || say('Open')}
                      </button>
                    ) : (
                      <span className="line-clamp-3">{cellSaid(say, row.cells[f.id], f)}</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {hasTotals && (
            <tfoot>
              <tr className="border-t-2 border-line font-extrabold" data-testid="explore-total">
                {cols.map((f, i) => (
                  <td key={f.id} className={`${td} ${isRight(f.kind) ? numeric : ''}`}>
                    {totals[i]?.value !== undefined ? figureText(totals[i], f.kind, say) : i === 0 ? say('Total') : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!small && (
        <div className="sm:hidden">
          {hasTotals && (
            <dl className="flex flex-wrap gap-x-5 gap-y-1 p-3 bg-surface-muted text-xs">
              {cols.map((f, i) => totals[i]?.value !== undefined && (
                <div key={f.id}>
                  <dt className="text-fg-muted">{say(f.label)}</dt>
                  <dd className="font-extrabold text-fg tabular-nums">{figureText(totals[i], f.kind, say)}</dd>
                </div>
              ))}
            </dl>
          )}
          <ul className="divide-y divide-line-subtle">
            {shown.map((row) => (
              <li key={row.id}>
                <PhoneRow row={row} cols={cols} heading={set.heading} onOpen={() => onOpen(row)} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {!small && <ShowMore paged={paged} className="border-t border-line-subtle" words={moreSaid(say)} />}
    </div>
  );
}

const moreSaid = (say: Say) => (next: number, left: number) => say('Show {n} more of {left}', { n: next, left: left.toLocaleString('en-IN') });

/** On a phone a row is a card: its name and its main figure, then the other columns in small. */
function PhoneRow({ row, cols, heading, onOpen }: { row: ExploreRow; cols: Field[]; heading?: string; onOpen: () => void }) {
  const say = useSay();
  const title = cols.find((f) => f.id === heading) ?? cols.find((f) => (f.kind === 'text' || f.kind === 'tags') && cellText(row.cells[f.id], f.kind)) ?? cols[0];
  const figure = cols.find((f) => f.kind === 'money' && f !== title) ?? cols.find((f) => f.kind === 'qty' && f !== title);
  const rest = cols.filter((f) => f !== title && f !== figure && cellText(row.cells[f.id], f.kind));
  return (
    <button type="button" onClick={onOpen} className="w-full text-left p-3 min-h-14 active:bg-surface-muted" data-testid="explore-card">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 break-words text-sm font-extrabold text-teal-700 dark:text-teal-300"><MarkSign mark={row.cells.mark} />{cellSaid(say, row.cells[title.id], title) || say('Open')}</span>
        {figure && cellText(row.cells[figure.id], figure.kind) && (
          <span className="text-sm font-extrabold text-fg tabular-nums whitespace-nowrap">
            {cellText(row.cells[figure.id], figure.kind)}
            {figure.kind === 'qty' && row.cells.unit ? ` ${row.cells.unit}` : ''}
          </span>
        )}
      </span>
      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-fg-muted">
        {rest.map((f) => (
          <span key={f.id} className="min-w-0">
            {say(f.label)}: <span className="text-fg break-words">{cellSaid(say, row.cells[f.id], f)}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/* ---------- totals ---------- */

const ACROSS_ON_SCREEN = 12;

export function TotalsResult({ rows, spec, onDrill, small, before, change }: ResultProps & { change?: (next: Partial<ViewSpec>) => void }) {
  const set = setOf(spec.set);
  const say = useSay();
  // Held against the period before, line by line; what was there only before comes last
  const against = before && comparesLines(spec) ? before : undefined;
  const groups = useMemo(() => comparedGroups(groupRows(rows, spec), against ? groupRows(against, spec) : []), [rows, against, spec]);
  const series = useMemo(() => acrossOf(rows, spec, small ? 5 : ACROSS_ON_SCREEN), [rows, spec, small]);
  const paged = usePagedRows(groups, JSON.stringify(spec));
  const leaves = groups.reduce((n, g) => n + Math.max(1, g.inner.length), 0);
  // Opened out while the whole of it can be taken in; the ones tapped are the other way round
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const openAll = leaves <= 60 && !small;
  const kinds = spec.measures.map((m) => measureKind(set, m));
  const total = spec.measures.map((m) => measure(rows, set, m));
  const totalBefore = against && spec.measures.map((m) => measure(against, set, m));
  const orderBy = (m: number | 'name') => change?.({ order: { m, down: spec.order?.m === m ? !spec.order.down : m !== 'name' } });
  const arrow = (m: number | 'name') => (spec.order?.m === m ? spec.order.down ? <ArrowDown className="w-3 h-3" aria-hidden="true" /> : <ArrowUp className="w-3 h-3" aria-hidden="true" /> : null);
  const head = (m: number | 'name', label: string) =>
    change ? (
      <button type="button" onClick={() => orderBy(m)} className="inline-flex items-center gap-1 min-h-6 hover:text-fg">
        {label} {arrow(m)}
      </button>
    ) : (
      label
    );

  const lines: React.ReactNode[] = [];
  const draw = (g: ComparedGroup, path: DrillPath, level: number) => {
    const here = [...path, { dim: g.dim, value: g.value, label: g.label }];
    const id = JSON.stringify(here.map((p) => p.value));
    const name = labelSaid(say, set, g.dim, g);
    const held = g.now?.rows ?? [];
    const isOpen = g.inner.length > 0 && !small && openAll !== flipped.has(id);
    lines.push(
      <tr key={id} className="border-t border-line-subtle hover:bg-surface-muted" data-testid="explore-group">
        <th scope="row" className={`${td} text-left ${level === 0 && spec.by.length > 1 ? 'font-extrabold' : 'font-semibold'} sticky left-0 bg-surface min-w-36 max-w-72`}>
          <span className="flex items-start gap-1" style={{ paddingLeft: level * 36 }}>
            {g.inner.length > 0 && !small && (
              <button type="button" aria-expanded={isOpen} aria-label={say(isOpen ? 'Fold {what}' : 'Open {what}', { what: name })} onClick={() => setFlipped((held) => { const next = new Set(held); if (!next.delete(id)) next.add(id); return next; })} className="grid place-items-center w-6 h-6 -ml-1.5 shrink-0 rounded text-fg-muted hover:text-fg">
                {isOpen ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronRight className="w-4 h-4" aria-hidden="true" />}
              </button>
            )}
            {g.now ? (
              <button type="button" onClick={() => onDrill(here)} className="text-left min-h-6 text-teal-700 dark:text-teal-300 hover:underline break-words">
                {name}
              </button>
            ) : (
              <span className="min-h-6 text-fg-muted break-words">{name}</span>
            )}
          </span>
        </th>
        {spec.across ? (
          <>
            {spread(held, spec, series).map((f, i) => (
              <td key={series[i].value} className={`${td} ${numeric}`}>
                {f.count === 0 ? (
                  <span className="text-fg-muted">–</span>
                ) : series[i].rest ? (
                  figureText(f, kinds[0], say)
                ) : (
                  <button type="button" className="hover:underline" onClick={() => onDrill([...here, { dim: spec.across!, value: series[i].value, label: series[i].label }])}>
                    {figureText(f, kinds[0], say)}
                  </button>
                )}
              </td>
            ))}
            <td className={`${td} ${numeric} font-extrabold`}>{figureText(g.now?.figures[0], kinds[0], say)}</td>
          </>
        ) : (
          spec.measures.map((_, i) => (
            <td key={i} className={`${td} ${numeric} ${level === 0 && spec.by.length > 1 ? 'font-extrabold' : ''}`}>
              {figureText(g.now?.figures[i], kinds[i], say)}
              {against && <Was now={g.now?.figures[i]} before={g.before?.figures[i]} kind={kinds[i]} />}
            </td>
          ))
        )}
      </tr>
    );
    if (isOpen) g.inner.forEach((x) => draw(x, here, level + 1));
  };
  (small ? groups.slice(0, 6) : paged.rows).forEach((g) => draw(g, [], 0));

  return (
    <div className={small ? '' : 'rounded-2xl border border-line bg-surface overflow-hidden'}>
      <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={say('{list}, added up', { list: say(set.title) })}>
        <table className="w-full" data-testid="explore-totals">
          <caption className="sr-only">{say('{list}, added up', { list: say(set.title) })}</caption>
          <thead>
            <tr>
              <th scope="col" className={`${th} text-left sticky left-0`}>
                {head('name', spec.by.map((d) => dimLabel(set, d, say)).join(' › '))}
              </th>
              {spec.across ? (
                <>
                  {series.map((s) => (
                    <th key={s.value} scope="col" className={`${th} text-right`}>
                      <span className="inline-block max-w-40 truncate align-bottom" title={seriesSaid(say, spec, s)}>
                        {seriesSaid(say, spec, s)}
                      </span>
                    </th>
                  ))}
                  <th scope="col" className={`${th} text-right`}>
                    {head(0, say('Total'))}
                  </th>
                </>
              ) : (
                spec.measures.map((m, i) => (
                  <th key={i} scope="col" className={`${th} text-right`}>
                    {head(i, measureLabel(set, m, say))}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>{lines}</tbody>
          {!small && (
            <tfoot>
              <tr className="border-t-2 border-line font-extrabold" data-testid="explore-total">
                <th scope="row" className={`${td} text-left sticky left-0 bg-surface`}>
                  {say('Total')}
                </th>
                {spec.across && spread(rows, spec, series).map((f, i) => (
                  <td key={series[i].value} className={`${td} ${numeric}`}>
                    {figureText(f, kinds[0], say)}
                  </td>
                ))}
                {(spec.across ? total.slice(0, 1) : total).map((f, i) => (
                  <td key={i} className={`${td} ${numeric}`}>
                    {figureText(f, kinds[i], say)}
                    {totalBefore && <Was now={f} before={totalBefore[i]} kind={kinds[i]} />}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!small && <ShowMore paged={paged} className="border-t border-line-subtle" words={moreSaid(say)} />}
      {small && groups.length > 6 && <p className="pt-2 text-xs text-fg-muted">{say('The first {n} of {total}', { n: 6, total: groups.length })}</p>}
    </div>
  );
}

/** Under a figure: what it was before, and the change. */
function Was({ now, before, kind }: { now?: Figure; before?: Figure; kind: FieldKind }) {
  const say = useSay();
  return (
    <span className="flex items-baseline justify-end gap-1.5 text-xs font-normal text-fg-muted">
      {say('was {figure}', { figure: before?.value === undefined && !before?.mixed ? '–' : figureText(before, kind, say) })} <ChangeMark change={changeOf(now, before)} />
    </span>
  );
}

const seriesSaid = (say: Say, spec: ViewSpec, s: Series) => (s.rest ? (s.label === 'Earlier' ? say('Earlier') : `${say('Other')} (${s.rest.length})`) : labelSaid(say, setOf(spec.set), spec.across!, s));

/* ---------- chart ---------- */

const COLOURS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];
const ONE = 'var(--primary)';
const BEFORE = 'var(--series-other)';
const BELOW = 'var(--series-2)';
const colourOf = (s: Series, i: number) => (s.rest ? 'var(--series-other)' : COLOURS[i % COLOURS.length]);

interface Mark {
  key: string;
  label: string;
  path: DrillPath;
  total: Figure;
  parts: (Figure & { count: number })[];
  count: number;
  /** In the period it is compared with. */
  before?: Figure;
}

export function ChartResult({ rows, spec, onDrill, small, before }: ResultProps) {
  const say = useSay();
  const set = setOf(spec.set);
  const m = spec.measures[0];
  const kind = measureKind(set, m);
  const [all, setAll] = useState(false);
  const { marks, series } = useMemo(() => {
    const first = groupRows(rows, spec, spec.by.slice(0, 1));
    const across = acrossOf(rows, spec, 6).map((s): Series => ({ ...s, label: seriesSaid(say, spec, s) }));
    const were = before && comparesLines(spec) ? new Map(groupRows(before, spec, spec.by.slice(0, 1)).map((g): [string, Group] => [g.value, g])) : undefined;
    return {
      series: across,
      marks: first.map((g): Mark => ({ key: g.value, label: labelSaid(say, set, g.dim, g), ...(were ? { before: were.get(g.value)?.figures[0] ?? {} } : {}), path: [{ dim: g.dim, value: g.value, label: g.label }], total: g.figures[0], parts: spread(g.rows, spec, across), count: g.rows.length })),
    };
  }, [rows, spec, before, say, set]);
  const byDate = Boolean(dimOf(set, spec.by[0])?.grain);
  const drawn = spec.chart ?? (byDate ? 'columns' : 'bars');
  const usable = marks.filter((x) => x.total.value !== undefined);
  const left = marks.length - usable.length;
  // Totals stack up to a whole; averages and the like stand side by side
  const stacks = m.how === 'sum' || m.how === 'count';
  const limit = drawn === 'bars' ? (small ? 6 : 15) : small ? 12 : 40;
  // Of many months the latest are shown; of many names, the first in the order chosen
  const shown = all && !small ? usable : byDate && drawn !== 'bars' && !spec.order ? usable.slice(-limit) : usable.slice(0, limit);
  if (!usable.length) return <p className="p-6 text-sm text-fg-muted">{say(marks.some((x) => x.total.mixed) ? 'These quantities are in different units, so they cannot be drawn together. Filter to one unit, or choose an amount.' : 'There is no figure to draw here.')}</p>;
  return (
    <figure className={small ? '' : 'rounded-2xl border border-line bg-surface p-4 sm:p-5'} data-testid="explore-chart">
      {!small && (
        <figcaption className="mb-3 text-sm font-extrabold text-fg">
          {say('{what} by {names}', { what: measureLabel(set, m, say), names: inWords(dimLabel(set, spec.by[0], say)) })}
        </figcaption>
      )}
      {marks.some((x) => x.before) && (
        <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg">
          {([['Now', ONE], ['Before', BEFORE]] as const).map(([label, fill]) => (
            <li key={label} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm" style={{ background: fill }} aria-hidden="true" /> {say(label)}
            </li>
          ))}
        </ul>
      )}
      {series.length > 1 && (
        <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg">
          {series.map((s, i) => (
            <li key={s.value} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm" style={{ background: colourOf(s, i) }} aria-hidden="true" /> {s.label}
            </li>
          ))}
        </ul>
      )}
      {drawn === 'bars' ? <Bars marks={shown} series={series} spec={spec} kind={kind} stacks={stacks} onDrill={onDrill} /> : <Upright marks={shown} series={series} kind={kind} stacks={stacks} line={drawn === 'line'} onDrill={onDrill} small={small} noun={set.noun} name={measureLabel(set, m, say)} />}
      {!small && usable.length > limit && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 min-h-11 text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline">
          {all ? say('Show {n} only', { n: limit }) : say('Show all {n}', { n: usable.length })}
        </button>
      )}
      {!small && left > 0 && <p className="mt-2 text-xs text-fg-muted">{say(left === 1 ? '{n} more has no one figure to draw: it has none, or its quantities are in different units. Totals lists it.' : '{n} more have no one figure to draw: they have none, or their quantities are in different units. Totals lists them.', { n: left })}</p>}
      {!small && marks.some((x) => (x.total.value ?? 0) < 0) && <p className="mt-2 text-xs text-fg-muted">{say('Orange is below zero.')}</p>}
    </figure>
  );
}

function Bars({ marks, series, spec, kind, stacks, onDrill }: { marks: Mark[]; series: Series[]; spec: ViewSpec; kind: FieldKind; stacks: boolean; onDrill: (path: DrillPath) => void }) {
  const say = useSay();
  const size = (f: Figure) => Math.abs(f.value ?? 0);
  const top = marks.flatMap((x) => (x.before ? [size(x.total), size(x.before)] : stacks || !series.length ? [size(x.total)] : x.parts.map(size))).reduce((a, b) => Math.max(a, b), 0) || 1;
  const wide = (v: number) => `${Math.max(v > 0 ? 0.6 : 0, (v / top) * 100)}%`;
  return (
    <ul className="space-y-1">
      {marks.map((x) => (
        <li key={x.key}>
          <button type="button" onClick={() => onDrill(x.path)} className="block w-[calc(100%+1rem)] text-left rounded-lg px-2 py-1.5 -mx-2 hover:bg-surface-muted" data-testid="explore-bar">
            <span className="flex items-baseline justify-between gap-3 text-xs sm:text-sm">
              <span className="min-w-0 truncate font-semibold text-fg">{x.label}</span>
              <span className="tabular-nums whitespace-nowrap font-bold text-fg">
                {figureText(x.total, kind, say)} {x.before && <ChangeMark change={changeOf(x.total, x.before)} className="ml-1" />}
              </span>
            </span>
            {series.length === 0 ? (
              <span className="mt-1 block h-2.5 rounded-r" style={{ width: wide(size(x.total)), background: (x.total.value ?? 0) < 0 ? BELOW : ONE }} />
            ) : stacks ? (
              <span className="mt-1 flex h-2.5 gap-0.5">
                {x.parts.map((p, i) => p.value ? <span key={series[i].value} title={`${series[i].label}: ${figureText(p, kind, say)}`} className="last:rounded-r" style={{ width: wide(size(p)), background: colourOf(series[i], i) }} /> : null)}
              </span>
            ) : (
              x.parts.map((p, i) => p.value ? <span key={series[i].value} title={`${series[i].label}: ${figureText(p, kind, say)}`} className="mt-0.5 block h-2 rounded-r" style={{ width: wide(size(p)), background: colourOf(series[i], i) }} /> : null)
            )}
            {x.before && <span title={say('was {figure}', { figure: figureText(x.before, kind, say) })} className="mt-0.5 block h-1.5 rounded-r" style={{ width: wide(size(x.before)), background: BEFORE }} />}
            {spec.across && <span className="sr-only">{x.parts.map((p, i) => (p.count ? `${series[i].label} ${figureText(p, kind, say)}. ` : ''))}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Upright({ marks, series, kind, stacks, line, onDrill, small, noun, name }: { marks: Mark[]; series: Series[]; kind: FieldKind; stacks: boolean; line: boolean; onDrill: (path: DrillPath) => void; small?: boolean; noun: [string, string]; name: string }) {
  const say = useSay();
  const compared = !series.length && marks.some((x) => x.before);
  const data = marks.map((x, at) => ({ at, label: x.label, all: x.total.value, before: x.before?.value, ...Object.fromEntries(x.parts.map((p, i) => [`s${i}`, p.value ?? (line ? 0 : undefined)])) }));
  const axis = { fontSize: 12, fill: 'var(--muted)' };
  const open = (at: number | string | undefined | null) => {
    const mark = at === undefined || at === null ? undefined : marks[Number(at)];
    if (mark) onDrill(mark.path);
  };
  const shared = {
    data,
    margin: { top: 8, right: 8, left: 0, bottom: 0 },
    onClick: (e: { activeTooltipIndex?: number | string | null }) => open(e?.activeTooltipIndex),
  };
  const parts = series.length ? series.map((s, i) => ({ key: `s${i}`, name: s.label, fill: colourOf(s, i) })) : [{ key: 'all', name, fill: ONE }, ...(compared ? [{ key: 'before', name: say('Before'), fill: BEFORE }] : [])];
  const inside = (
    <>
      <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
      <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: 'var(--border)' }} interval="preserveStartEnd" minTickGap={12} />
      <YAxis tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => shortFigure(v, kind)} />
      <Tooltip
        cursor={{ fill: 'var(--surface-muted)' }}
        content={({ active, payload }) => {
          const mark = active && payload?.[0] ? marks[(payload[0].payload as { at: number }).at] : undefined;
          return mark ? (
            <div className="rounded-xl border border-line bg-elevated p-3 text-xs text-fg shadow-lg max-w-64">
              <p className="font-extrabold">{mark.label}</p>
              <p className="font-bold tabular-nums">{figureText(mark.total, kind, say)}</p>
              {mark.before && <p className="text-fg-muted tabular-nums">{say('was {figure}', { figure: figureText(mark.before, kind, say) })} <ChangeMark change={changeOf(mark.total, mark.before)} /></p>}
              {mark.parts.map((p, i) => p.count > 0 && (
                <p key={series[i].value} className="flex items-center gap-1.5 tabular-nums">
                  <span className="w-2 h-2 rounded-sm shrink-0" style={{ background: colourOf(series[i], i) }} /> <span className="min-w-0 truncate">{series[i].label}</span> <span className="ml-auto">{figureText(p, kind, say)}</span>
                </p>
              ))}
              <p className="text-fg-muted">{countSaid(say, mark.count, noun)}</p>
            </div>
          ) : null;
        }}
      />
    </>
  );
  return (
    <>
      <div className={small ? 'h-52' : 'h-80'}>
        <ResponsiveContainer width="100%" height="100%">
          {line ? (
            <LineChart {...shared}>
              {inside}
              {parts.map((p) => (
                <Line key={p.key} dataKey={p.key} name={p.name} stroke={p.fill} strokeWidth={2} dot={{ r: 4, fill: p.fill, stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
              ))}
            </LineChart>
          ) : (
            <BarChart {...shared} barGap={2}>
              {inside}
              {parts.map((p, i) => (
                <Bar key={p.key} dataKey={p.key} name={p.name} fill={p.fill} stackId={stacks && series.length ? 'one' : undefined} maxBarSize={36} radius={!stacks || i === parts.length - 1 ? [4, 4, 0, 0] : 0} stroke="var(--surface)" strokeWidth={series.length ? 1 : 0} className="cursor-pointer" isAnimationActive={false} />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      {/* The same for the keyboard and a screen reader */}
      <ul className="sr-only">
        {marks.map((x) => (
          <li key={x.key}>
            <button type="button" onClick={() => onDrill(x.path)}>
              {x.label}: {figureText(x.total, kind, say)}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
