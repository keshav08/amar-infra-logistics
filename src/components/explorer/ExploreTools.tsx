'use client';

import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Search, X } from 'lucide-react';
import { DateField } from '@/components/common/DateField';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import {
  choicesOf,
  dimLabel,
  dimOf,
  dimsOf,
  findRows,
  firstHow,
  GRAINS,
  HOW_LABELS,
  howsOf,
  inWords,
  MAX_BY,
  MAX_MEASURES,
  measureLabel,
  startSpec,
  type ChartKind,
  type Filter,
  type Grain,
  type How,
  type Measure,
  type ViewSpec,
} from '@/lib/explorer';
import { fieldOf, setOf, type ExploreRow, type ExploreSet, type Field } from '@/lib/explorer-sets';
import type { DayRange } from '@/lib/dashboard-rows';
import { iconButton, labelClass, linkClass, Panel, pillOff, pillOn } from './ExploreParts';

/** The three panels of a view: what it is filtered by, which columns it shows, and what it is added up by. */

interface PanelProps {
  spec: ViewSpec;
  change: (next: Partial<ViewSpec>) => void;
  onClose: () => void;
}

const field = `${filterFieldClass} h-11 sm:h-10`;
const isNames = (f: Field) => !f.long && (f.kind === 'text' || f.kind === 'tags');

/* ---------- filters ---------- */

const GROUPS: { label: string; of: (f: Field) => boolean }[] = [
  { label: 'Names and statuses', of: isNames },
  { label: 'Dates', of: (f) => f.kind === 'day' },
  { label: 'Figures', of: (f) => f.kind !== 'day' && f.kind !== 'text' && f.kind !== 'tags' },
  { label: 'Words', of: (f) => Boolean(f.long) },
];

export function FilterPanel({ spec, change, onClose, all, range }: PanelProps & { all: readonly ExploreRow[]; range: DayRange }) {
  const set = setOf(spec.set);
  const quick = set.fields.filter(isNames).filter((f) => ['site', 'party', 'owner', 'material', 'item', 'status', 'stage', 'store', 'vehicle', 'person', 'role', 'raisedBy'].includes(f.id)).slice(0, 7);
  const [picked, setPicked] = useState(quick[0]?.id ?? set.fields[0].id);
  const current = fieldOf(set, picked) ?? set.fields[0];
  const held = spec.filters.find((f) => f.f === current.id);
  const put = (next: Omit<Filter, 'f'> | undefined) => change({ filters: [...spec.filters.filter((f) => f.f !== current.id), ...(next ? [{ f: current.id, ...next }] : [])] });
  return (
    <Panel title="Filters" onClose={onClose} testId="explore-filters">
      <div className="flex flex-wrap gap-2">
        {quick.map((f) => (
          <button key={f.id} type="button" aria-pressed={f.id === current.id} onClick={() => setPicked(f.id)} className={f.id === current.id ? pillOn : pillOff} data-testid={`explore-filter-${f.id}`}>
            {f.label}
          </button>
        ))}
        <select aria-label="Filter by anything else" value={quick.some((f) => f.id === current.id) ? '' : current.id} onChange={(e) => e.target.value && setPicked(e.target.value)} className={`${field} !w-auto max-w-60`} data-testid="explore-filter-field">
          <option value="">Anything else</option>
          {GROUPS.map((g) => {
            const fields = set.fields.filter((f) => g.of(f) && !quick.includes(f));
            return fields.length ? (
              <optgroup key={g.label} label={g.label}>
                {fields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </select>
      </div>
      {isNames(current) ? (
        <NamePicker key={current.id} set={set} current={current} rows={findRows(all, spec, range, current.id).rows} held={held} put={put} />
      ) : current.long ? (
        <label className="block max-w-md">
          <span className={labelClass}>{current.label} has these words</span>
          <input type="search" value={held?.has ?? ''} onChange={(e) => put(e.target.value ? { has: e.target.value } : undefined)} className={field} data-testid="explore-filter-has" />
        </label>
      ) : (
        <Between key={current.id} current={current} held={held} put={put} />
      )}
      {set.day && (
        <label className="block max-w-xs border-t border-line-subtle pt-3">
          <span className={labelClass}>The dates at the top go by</span>
          <select value={spec.on ?? set.day} onChange={(e) => change({ on: e.target.value === set.day ? undefined : e.target.value })} className={field} data-testid="explore-on">
            {set.fields.filter((f) => f.kind === 'day').map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
            <option value="">Nothing: show any date</option>
          </select>
        </label>
      )}
    </Panel>
  );
}

function NamePicker({ set, current, rows, held, put }: { set: ExploreSet; current: Field; rows: readonly ExploreRow[]; held?: Filter; put: (next: Omit<Filter, 'f'> | undefined) => void }) {
  const [search, setSearch] = useState('');
  const chosen = held?.in ?? [];
  const choices = choicesOf(rows, set, current.id);
  // One ticked stays in the list when the other filters leave none of it, so it can be taken off
  const every = [...chosen.filter((c) => !choices.some((x) => x.value === c.value)).map((c) => ({ ...c, count: 0 })), ...choices];
  const q = search.trim().toLowerCase();
  const found = q ? every.filter((c) => c.label.toLowerCase().includes(q)) : every;
  const has = (value: string) => chosen.some((c) => c.value === value);
  const pick = (next: typeof chosen, not = held?.not) => put(next.length ? { in: next.map(({ value, label }) => ({ value, label: choices.find((c) => c.value === value)?.label ?? label })), ...(not ? { not } : {}) } : undefined);
  return (
    <div data-testid="explore-picker">
      <div className="relative mb-2">
        <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${current.label.toLowerCase()}`} aria-label={`Search ${current.label.toLowerCase()}`} className={`${field} pl-9`} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4">
        <button type="button" className={linkClass} disabled={!found.length} onClick={() => pick([...chosen, ...found.filter((c) => !has(c.value))])}>
          {q ? 'Tick these' : 'Tick all'}
        </button>
        {chosen.length > 0 && (
          <>
            <button type="button" className={linkClass} onClick={() => pick([])}>
              Untick all
            </button>
            <label className="inline-flex items-center gap-2 min-h-8 text-xs font-bold text-fg cursor-pointer">
              <input type="checkbox" checked={Boolean(held?.not)} onChange={(e) => pick(chosen, e.target.checked)} className="h-4 w-4 accent-teal-600" data-testid="explore-filter-not" /> Leave these out instead
            </label>
          </>
        )}
      </div>
      {found.length === 0 ? (
        <p className="py-3 text-sm text-fg-muted">{every.length ? 'No match.' : 'Nothing to choose from with these dates and filters.'}</p>
      ) : (
        <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 max-h-72 overflow-y-auto">
          {found.slice(0, 300).map((c) => (
            <li key={c.value}>
              <label className="flex items-center gap-3 min-h-11 sm:min-h-9 text-sm text-fg cursor-pointer">
                <input type="checkbox" checked={has(c.value)} onChange={() => pick(has(c.value) ? chosen.filter((x) => x.value !== c.value) : [...chosen, c])} className="h-4 w-4 shrink-0 accent-teal-600" data-value={c.value} />
                <span className="min-w-0 break-words flex-1">{c.label}</span>
                <span className="text-xs text-fg-muted tabular-nums">{c.count.toLocaleString('en-IN')}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {found.length > 300 && <p className="pt-2 text-xs text-fg-muted">The first 300 of {found.length.toLocaleString('en-IN')}. Search for the others.</p>}
    </div>
  );
}

function Between({ current, held, put }: { current: Field; held?: Filter; put: (next: Omit<Filter, 'f'> | undefined) => void }) {
  const isDay = current.kind === 'day';
  // What is typed stays as typed: "0." is on its way to 0.5
  const [typed, setTyped] = useState({ min: String(held?.min ?? ''), max: String(held?.max ?? '') });
  const set = (end: 'min' | 'max', text: string) => {
    const next = { ...typed, [end]: text };
    setTyped(next);
    const read = (t: string) => (t.trim() === '' ? undefined : isDay ? t : Number.isFinite(Number(t)) ? Number(t) : undefined);
    const [min, max] = [read(next.min), read(next.max)];
    put(min === undefined && max === undefined ? undefined : { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) });
  };
  const blank = held?.blank;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-2xl">
      {(['min', 'max'] as const).map((end) => (
        <label key={end} className="block">
          <span className={labelClass}>{end === 'min' ? 'From' : 'To'}</span>
          {isDay ? (
            <DateField aria-label={`${current.label} ${end === 'min' ? 'from' : 'to'}`} value={typed[end]} onChange={(d) => set(end, d)} className={`${field} pr-9`} />
          ) : (
            <input type="text" inputMode="decimal" value={typed[end]} onChange={(e) => set(end, e.target.value.replace(/[^\d.-]/g, ''))} className={field} data-testid={`explore-filter-${end}`} />
          )}
        </label>
      ))}
      <label className="block col-span-2 sm:col-span-1">
        <span className={labelClass}>Filled or not</span>
        <select
          value={blank === undefined ? '' : String(blank)}
          onChange={(e) => {
            setTyped({ min: '', max: '' });
            put(e.target.value ? { blank: e.target.value === 'true' } : undefined);
          }}
          className={field}
          data-testid="explore-filter-blank"
        >
          <option value="">Either</option>
          <option value="false">Only where there is one</option>
          <option value="true">Only where there is none</option>
        </select>
      </label>
    </div>
  );
}

/* ---------- columns ---------- */

export function ColumnPanel({ spec, change, onClose }: PanelProps) {
  const set = setOf(spec.set);
  const { cols } = spec;
  const move = (i: number, by: number) => {
    const next = [...cols];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    change({ cols: next });
  };
  const others = set.fields.filter((f) => !cols.includes(f.id));
  return (
    <Panel title="Columns" onClose={onClose} testId="explore-columns">
      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <p className={labelClass}>Shown, in this order</p>
          <ul className="divide-y divide-line-subtle">
            {cols.map((id, i) => {
              const label = fieldOf(set, id)!.label;
              return (
                <li key={id} className="flex items-center gap-1 min-h-11 text-sm text-fg">
                  <span className="flex-1 min-w-0">{label}</span>
                  <button type="button" className={iconButton} disabled={i === 0} aria-label={`Move ${label} up`} onClick={() => move(i, -1)}>
                    <ArrowUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button type="button" className={iconButton} disabled={i === cols.length - 1} aria-label={`Move ${label} down`} onClick={() => move(i, 1)}>
                    <ArrowDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button type="button" className={iconButton} disabled={cols.length === 1} aria-label={`Take ${label} off`} onClick={() => change({ cols: cols.filter((c) => c !== id) })}>
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="space-y-4">
          <div>
            <p className={labelClass}>Tap to add</p>
            <div className="flex flex-wrap gap-2">
              {others.map((f) => (
                <button key={f.id} type="button" onClick={() => change({ cols: [...cols, f.id] })} className={pillOff} data-testid={`explore-column-${f.id}`}>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {f.label}
                </button>
              ))}
              {others.length === 0 && <p className="text-sm text-fg-muted">Every column is shown.</p>}
            </div>
          </div>
          <SortChoice spec={spec} change={change} />
          <div className="flex gap-4">
            <button type="button" className={linkClass} onClick={() => change({ cols: [...cols, ...others.map((f) => f.id)] })}>
              Show every column
            </button>
            <button type="button" className={linkClass} onClick={() => change({ cols: startSpec(spec.set).cols })}>
              Back to the usual columns
            </button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function SortChoice({ spec, change }: Pick<PanelProps, 'spec' | 'change'>) {
  const set = setOf(spec.set);
  const sort = spec.sort ?? { f: spec.cols[0], down: false };
  return (
    <div className="grid grid-cols-2 gap-2 max-w-md">
      <label>
        <span className={labelClass}>Sort by</span>
        <select value={sort.f} onChange={(e) => change({ sort: { ...sort, f: e.target.value } })} className={field} data-testid="explore-sort">
          {set.fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={labelClass}>Order</span>
        <select value={sort.down ? 'down' : 'up'} onChange={(e) => change({ sort: { ...sort, down: e.target.value === 'down' } })} className={field}>
          <option value="up">Smallest, earliest or A first</option>
          <option value="down">Largest, latest or Z first</option>
        </select>
      </label>
    </div>
  );
}

/* ---------- adding up ---------- */

function DimSelect({ set, value, label, none, taken, onChange, testId }: { set: ExploreSet; value?: string; label: string; none?: string; taken: readonly string[]; onChange: (dim: string | undefined) => void; testId: string }) {
  const [id, grain] = (value ?? '').split('@');
  const isDay = Boolean(id) && fieldOf(set, id)?.kind === 'day';
  return (
    <div>
      <label>
        <span className={labelClass}>{label}</span>
        <select value={id} onChange={(e) => onChange(dimsOf(set).find((d) => d.split('@')[0] === e.target.value))} className={field} data-testid={testId}>
          {none !== undefined && <option value="">{none}</option>}
          {dimsOf(set).map((d) => {
            const f = d.split('@')[0];
            return (
              <option key={f} value={f} disabled={f !== id && taken.some((t) => t === d)}>
                {fieldOf(set, f)!.label}
              </option>
            );
          })}
        </select>
      </label>
      {isDay && (
        <select aria-label={`${label}, by`} value={grain ?? 'month'} onChange={(e) => onChange(`${id}@${e.target.value as Grain}`)} className={`${field} mt-2`} data-testid={`${testId}-grain`}>
          {GRAINS.map((g) => (
            <option key={g.id} value={g.id}>
              By {g.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

const CHARTS: { id: ChartKind; label: string }[] = [
  { id: 'bars', label: 'Bars across' },
  { id: 'columns', label: 'Columns' },
  { id: 'line', label: 'Line' },
];

export function AddUpPanel({ spec, change, onClose }: PanelProps) {
  const set = setOf(spec.set);
  const isChart = spec.show === 'chart';
  const taken = [...spec.by, ...(spec.across ? [spec.across] : [])];
  const setBy = (level: number, dim: string | undefined) => {
    const by = dim ? [...spec.by.slice(0, level), dim, ...spec.by.slice(level + 1)] : spec.by.filter((_, i) => i !== level);
    change({ by: [...new Set(by)], order: undefined, ...(spec.across && by.includes(spec.across) ? { across: undefined } : {}) });
  };
  const figures = set.fields.filter((f) => howsOf(f).length > 0);
  const setMeasure = (i: number, m: Measure | undefined) => change({ measures: m ? spec.measures.map((x, n) => (n === i ? m : x)) : spec.measures.filter((_, n) => n !== i), order: undefined });
  const levels = isChart ? 1 : Math.min(MAX_BY, spec.by.length + 1);
  const shownMeasures = isChart || spec.across ? spec.measures.slice(0, 1) : spec.measures;
  const orderValue = spec.order ? `${spec.order.m}|${spec.order.down ? 'down' : 'up'}` : '';
  return (
    <Panel title={isChart ? 'What the chart shows' : 'What is added up'} onClose={onClose} testId="explore-addup">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: levels }, (_, level) => (
          <DimSelect key={level} set={set} label={level === 0 ? 'By' : 'Then by'} value={spec.by[level]} none={level === 0 ? undefined : 'Nothing more'} taken={taken} onChange={(d) => setBy(level, d)} testId={`explore-by-${level}`} />
        ))}
        <DimSelect set={set} label={isChart ? 'Coloured by' : 'Spread across columns by'} value={spec.across} none={isChart ? 'One colour' : 'Not spread'} taken={taken} onChange={(across) => change({ across, order: undefined })} testId="explore-across" />
      </div>

      <div>
        <p className={labelClass}>{shownMeasures.length < spec.measures.length || isChart ? 'Figure' : 'Figures'}</p>
        <div className="space-y-2 max-w-xl">
          {shownMeasures.map((m, i) => {
            const of = m.how === 'count' ? undefined : fieldOf(set, m.f);
            return (
              <div key={i} className="flex gap-2">
                <select
                  aria-label={`Figure ${i + 1}`}
                  value={m.f}
                  onChange={(e) => {
                    const f = fieldOf(set, e.target.value);
                    setMeasure(i, f ? { f: f.id, how: firstHow(f) } : { f: '', how: 'count' });
                  }}
                  className={field}
                  data-testid={`explore-measure-${i}`}
                >
                  <option value="">Number of {set.noun[1]}</option>
                  {figures.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
                {of && howsOf(of).length > 1 && (
                  <select aria-label={`How figure ${i + 1} is worked out`} value={m.how} onChange={(e) => setMeasure(i, { ...m, how: e.target.value as How })} className={`${field} max-w-32`} data-testid={`explore-how-${i}`}>
                    {howsOf(of).map((h) => (
                      <option key={h} value={h}>
                        {HOW_LABELS[h]}
                      </option>
                    ))}
                  </select>
                )}
                {shownMeasures.length > 1 && (
                  <button type="button" className={iconButton} aria-label={`Take ${measureLabel(set, m)} off`} onClick={() => setMeasure(i, undefined)}>
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {!isChart && !spec.across && spec.measures.length < MAX_MEASURES && (
          <button
            type="button"
            className={linkClass}
            onClick={() => {
              const next = figures.find((f) => !spec.measures.some((m) => m.f === f.id));
              change({ measures: [...spec.measures, next ? { f: next.id, how: firstHow(next) } : { f: '', how: 'count' }] });
            }}
            data-testid="explore-add-measure"
          >
            Add a figure
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label>
          <span className={labelClass}>Order</span>
          <select
            value={orderValue}
            onChange={(e) => {
              const [m, way] = e.target.value.split('|');
              change({ order: m ? { m: m === 'name' ? 'name' : Number(m), down: way === 'down' } : undefined });
            }}
            className={field}
          >
            <option value="">{dimOf(set, spec.by[0])?.grain ? 'Earliest first' : 'Largest first'}</option>
            <option value="name|up">By name, A or earliest first</option>
            <option value="name|down">By name, Z or latest first</option>
            {shownMeasures.map((m, i) => (
              <React.Fragment key={i}>
                <option value={`${i}|down`}>{measureLabel(set, m)}, largest first</option>
                <option value={`${i}|up`}>{measureLabel(set, m)}, smallest first</option>
              </React.Fragment>
            ))}
          </select>
        </label>
        {isChart && (
          <label>
            <span className={labelClass}>Drawn as</span>
            <select value={spec.chart ?? ''} onChange={(e) => change({ chart: (e.target.value || undefined) as ChartKind | undefined })} className={field} data-testid="explore-chart-kind">
              <option value="">What suits it</option>
              {CHARTS.filter((c) => c.id !== 'line' || dimOf(set, spec.by[0])?.grain || spec.chart === 'line').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className="text-xs text-fg-muted">
        Added up by {[...spec.by.slice(0, isChart ? 1 : MAX_BY), ...(spec.across ? [spec.across] : [])].map((d) => inWords(dimLabel(set, d))).join(', then ')}. Tap any total to see the {set.noun[1]} behind it.
      </p>
    </Panel>
  );
}
