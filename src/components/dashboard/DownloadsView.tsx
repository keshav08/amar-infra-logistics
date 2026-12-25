'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, FileSpreadsheet, FileText, Search, Table2, X } from 'lucide-react';
import { ClearFilters, DateChoice, filterFieldClass } from '@/components/common/ListFilterBar';
import { useAuth } from '@/context/AuthContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { formatQty } from '@/lib/amounts';
import {
  datesOf,
  DIM_LABELS,
  DIM_PLURALS,
  EXPORT_LISTS,
  exportChoices,
  exportFile,
  exportRows,
  exportTables,
  FILTER_DIMS,
  partsOf,
  partText,
  picksText,
  rangeText,
  type ExportDim,
  type ExportFormat,
  type ExportListId,
  type ExportPick,
  type ExportPicks,
  type FilterDim,
} from '@/lib/dashboard-export';
import { saveFile } from '@/lib/share-file';
import { formatDate, formatINR, todayDateKey } from '@/lib/utils';
import { Card, cardClass, headingClass, mainButton, noteClass, plainButton, readDashboardData, useRecordsVersion } from './DashboardParts';

const PREVIEW_ROWS = 6;
const LEVELS = 3;
/** The order the "Add up by" boxes offer them in. */
const DIMS: ExportDim[] = ['site', 'party', 'material', 'item', 'owner', 'vehicle', 'store', 'status', 'month', 'day'];

interface Choice {
  lists: ExportListId[];
  picks: ExportPicks;
  by: ExportDim[];
}
const START: Choice = { lists: ['orders'], picks: {}, by: [] };
/** Kept while the app is open, so a choice of many boxes is not lost by a look at another screen. */
let lastChoice: Choice = START;

/** Any of the dashboard's lists, for any dates and filters, added up as wanted, as a file. */
export function DownloadsView() {
  const { currentUser } = useAuth();
  const version = useRecordsVersion();
  const { range } = usePeriodFilter();
  const today = todayDateKey();
  const [choice, setChoice] = useState<Choice>(lastChoice);
  const [openDim, setOpenDim] = useState<FilterDim | null>(null);
  const [previewed, setPreviewed] = useState('');
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    lastChoice = choice;
  }, [choice]);

  const { lists, picks, by } = choice;
  const change = (next: Partial<Choice>) => {
    setChoice((held) => ({ ...held, ...next }));
    setMessage('');
  };

  // Every list, so each box can say what it would hold. Read again only when a record or the dates change (`version`)
  const rows = useMemo(() => {
    const data = readDashboardData(currentUser);
    return new Map(EXPORT_LISTS.map((l) => [l.id, exportRows(data, l.id, range, today)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, currentUser, range, today]);
  const every = partsOf((id) => rows.get(id)!, { lists: EXPORT_LISTS.map((l) => l.id), picks, by });
  const parts = every.filter((p) => lists.includes(p.def.id));
  const tables = exportTables(parts, range, today);
  const shown = tables.find((t) => t.title === previewed) ?? tables[0];
  const leftOut = parts.filter((p) => p.missing.length > 0);
  const filters = picksText(picks);
  const dims = DIMS.filter((d) => parts.some((p) => p.def.has.includes(d)));

  const toggleList = (id: ExportListId) => change({ lists: lists.includes(id) ? lists.filter((l) => l !== id) : [...lists, id] });
  const setLevel = (level: number, dim: string) => change({ by: dim ? [...by.slice(0, level), dim as ExportDim, ...by.slice(level + 1).filter((d) => d !== dim)] : by.slice(0, level) });

  const download = async (format: ExportFormat) => {
    setBusy(format);
    setMessage('');
    // The button shows it is working before a long file takes over the phone
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const file = exportFile(parts, { lists, range, picks, by }, format, today);
      if (file) {
        saveFile(file);
        setMessage(`${file.name} is downloaded.`);
      }
    } catch (err) {
      console.error('The download could not be made', err);
      setMessage('The file could not be made. Try fewer lists or a shorter period.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6" data-testid="downloads-view">
      <div>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">Downloads</h1>
        <p className="text-sm text-fg-muted mt-0.5">Choose the lists, the dates and the filters. The file holds exactly what you choose.</p>
      </div>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3 items-start">
        <div className="lg:col-span-2 space-y-4 sm:space-y-6 min-w-0">
          <Card
            title="1. What to include"
            testId="downloads-lists"
            action={
              <button type="button" onClick={() => change({ lists: lists.length === EXPORT_LISTS.length ? [] : EXPORT_LISTS.map((l) => l.id) })} className="min-h-8 text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline" data-testid="downloads-all">
                {lists.length === EXPORT_LISTS.length ? 'Clear all' : 'Choose all'}
              </button>
            }
          >
            <div className="grid sm:grid-cols-2 gap-2">
              {every.map((p) => {
                const on = lists.includes(p.def.id);
                return (
                  <label key={p.def.id} className={`flex items-start gap-3 min-h-14 rounded-xl border p-3 cursor-pointer ${on ? 'border-teal-600 bg-teal-500/10' : 'border-line hover:border-teal-500'}`}>
                    <input type="checkbox" checked={on} onChange={() => toggleList(p.def.id)} data-testid={`downloads-list-${p.def.id}`} className="mt-0.5 h-4 w-4 shrink-0 accent-teal-600" />
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-fg">{p.def.title}</span>
                      <span className={`block tabular-nums ${noteClass}`} data-testid={`downloads-count-${p.def.id}`}>
                        {p.missing.length ? leftOutText(p.missing) : partText(p)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </Card>

          <Card title="2. Which dates" testId="downloads-dates" note={rangeText(range)}>
            <div className="grid sm:grid-cols-2 gap-2 [&_select]:h-11 [&_input]:h-11">
              <DateChoice testId="downloads" />
            </div>
            <p className={`${noteClass} mt-2`}>These are the same dates as at the top of the app, so changing them here changes them there too.</p>
          </Card>

          <Card
            title="3. Which records"
            testId="downloads-filters"
            note="Leave a box as it is to include everything."
            action={filters.length > 0 && <ClearFilters testId="downloads" onClick={() => { change({ picks: {} }); setOpenDim(null); }} />}
          >
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
              {FILTER_DIMS.map((dim) => {
                const chosen = picks[dim] ?? [];
                if (!chosen.length && !parts.some((p) => p.def.has.includes(dim))) return null;
                const open = openDim === dim;
                return (
                  <button
                    key={dim}
                    type="button"
                    aria-expanded={open}
                    aria-controls="downloads-picker"
                    onClick={() => setOpenDim(open ? null : dim)}
                    data-testid={`downloads-filter-${dim}`}
                    className={`flex items-center justify-between gap-2 min-h-11 min-w-0 rounded-xl border px-3 py-1.5 text-left ${chosen.length || open ? 'border-teal-600' : 'border-line hover:border-teal-500'}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-xs text-fg-muted">{DIM_LABELS[dim]}</span>
                      <span className="block truncate text-sm font-bold text-fg">{chosen.length === 0 ? `All ${DIM_PLURALS[dim]}` : chosen.length === 1 ? chosen[0].label : `${chosen.length} ${DIM_PLURALS[dim]}`}</span>
                    </span>
                    <ChevronDown className={`w-4 h-4 shrink-0 text-fg-muted ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            <div id="downloads-picker">
              {openDim && (
                <Picker
                  key={openDim}
                  dim={openDim}
                  choices={exportChoices(parts.filter((p) => p.def.has.includes(openDim)).flatMap((p) => p.all), openDim)}
                  chosen={picks[openDim] ?? []}
                  onChange={(next) => change({ picks: { ...picks, [openDim]: next } })}
                  onClose={() => setOpenDim(null)}
                />
              )}
            </div>
          </Card>

          <Card title="4. Add up by" testId="downloads-by" note="Adds a table of totals before the records, such as each site, then each party, then each month.">
            <div className="grid sm:grid-cols-3 gap-2">
              {Array.from({ length: LEVELS }, (_, level) => (
                <select
                  key={level}
                  aria-label={level === 0 ? 'Add up by' : 'Then by'}
                  value={by[level] ?? ''}
                  disabled={level > by.length}
                  onChange={(e) => setLevel(level, e.target.value)}
                  data-testid={`downloads-by-${level}`}
                  className={`${filterFieldClass} h-11 disabled:opacity-50`}
                >
                  <option value="">{level === 0 ? 'No totals, the records alone' : 'Then by nothing more'}</option>
                  {DIMS.filter((d) => d === by[level] || (dims.includes(d) && !by.slice(0, level).includes(d))).map((d) => (
                    <option key={d} value={d}>
                      {level === 0 ? DIM_LABELS[d] : `Then by ${DIM_LABELS[d].toLowerCase()}`}
                    </option>
                  ))}
                </select>
              ))}
            </div>
          </Card>
        </div>

        <section aria-labelledby="downloads-file" className={`${cardClass} lg:sticky lg:top-24`} data-testid="downloads-file">
          <h2 id="downloads-file" className={`${headingClass} mb-3`}>
            Your file
          </h2>
          {parts.length === 0 ? (
            <p className="text-sm text-fg-muted">Choose at least one list.</p>
          ) : (
            <ul className="space-y-2 text-sm" data-testid="downloads-summary">
              {parts.map((p) => (
                <li key={p.def.id}>
                  <span className="block font-bold text-fg">{p.def.title}</span>
                  <span className={`block tabular-nums ${p.missing.length ? 'text-xs font-bold text-lane-fg' : noteClass}`}>
                    {p.missing.length ? leftOutText(p.missing) : `${partText(p)}${p.def.standing ? `. ${datesOf(p.def, range, today)}` : ''}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {filters.length > 0 && (
            <div className={`mt-3 border-t border-line-subtle pt-3 space-y-1 ${noteClass}`}>
              {filters.map((f) => (
                <p key={f} className="line-clamp-2">
                  {f}
                </p>
              ))}
            </div>
          )}
          {parts.length > 0 && tables.length === 0 && leftOut.length < parts.length && <p className="mt-3 text-sm font-bold text-lane-fg">Nothing matches these dates and filters.</p>}
          <div className="grid gap-2 mt-4">
            <button type="button" className={mainButton} disabled={!tables.length || busy !== null} onClick={() => void download('xlsx')} data-testid="downloads-xlsx">
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" /> {busy === 'xlsx' ? 'Making the file' : 'Download Excel'}
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={plainButton} disabled={!tables.length || busy !== null} onClick={() => void download('pdf')} data-testid="downloads-pdf">
                <FileText className="w-4 h-4" aria-hidden="true" /> {busy === 'pdf' ? 'Making it' : 'PDF'}
              </button>
              <button type="button" className={plainButton} disabled={!tables.length || busy !== null} onClick={() => void download('csv')} data-testid="downloads-csv">
                <Table2 className="w-4 h-4" aria-hidden="true" /> {busy === 'csv' ? 'Making it' : 'CSV'}
              </button>
            </div>
          </div>
          <p className={`${noteClass} mt-2`}>{tables.length > 1 ? 'Excel has a sheet for each table. CSV comes as a zip, one file for each table.' : 'Excel has every column. The PDF has the main ones.'}</p>
          <p role="status" className="mt-2 text-sm font-bold text-fg break-words empty:hidden" data-testid="downloads-message">
            {message}
          </p>
        </section>
      </div>

      {shown && (
        <Card
          title="Preview"
          testId="downloads-preview"
          note={shown.rows.length > PREVIEW_ROWS ? `The first ${PREVIEW_ROWS} of ${shown.rows.length.toLocaleString('en-IN')} lines` : undefined}
          action={
            tables.length > 1 && (
              <select aria-label="Table to preview" value={shown.title} onChange={(e) => setPreviewed(e.target.value)} className={`${filterFieldClass} max-w-xs`} data-testid="downloads-preview-table">
                {tables.map((t) => (
                  <option key={t.title} value={t.title}>
                    {t.title}
                  </option>
                ))}
              </select>
            )
          }
        >
          <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={shown.title}>
            <table className="w-full text-xs">
              <caption className="sr-only">{shown.title}</caption>
              <thead>
                <tr className="border-b border-line text-fg-muted">
                  {shown.columns.map((c) => (
                    <th key={c.label} scope="col" className={`py-2 px-2 font-bold whitespace-nowrap ${isFigure(c.kind) ? 'text-right' : 'text-left'}`}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.rows.slice(0, PREVIEW_ROWS).map((row, i) => (
                  <tr key={i} className="border-b border-line-subtle align-top">
                    {row.map((value, c) => (
                      <td key={c} className={`py-2 px-2 text-fg ${isFigure(shown.columns[c].kind) ? 'text-right tabular-nums whitespace-nowrap' : 'min-w-24 max-w-64'}`}>
                        {cellOf(value, shown.columns[c].kind)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {shown.total && (
                <tfoot>
                  <tr className="font-extrabold text-fg">
                    {shown.total.map((value, c) => (
                      <td key={c} className={`py-2 px-2 ${isFigure(shown.columns[c].kind) ? 'text-right tabular-nums whitespace-nowrap' : ''}`}>
                        {c === 0 ? 'Total' : cellOf(value, shown.columns[c].kind)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {shown.note && <p className={`${noteClass} mt-3`}>{shown.note}</p>}
        </Card>
      )}
    </div>
  );
}

const leftOutText = (missing: readonly FilterDim[]) => `Left out: it has no ${missing.map((d) => DIM_LABELS[d].toLowerCase()).join(' or ')}`;
const isFigure = (kind: string) => kind === 'money' || kind === 'number';
const cellOf = (value: string | number | undefined, kind: string) => (value === undefined ? '' : kind === 'money' ? formatINR(Number(value)) : kind === 'number' ? formatQty(Number(value)) : kind === 'day' ? formatDate(String(value)) : value);

/** Ticks for the values of one filter, with a search over them. */
function Picker({ dim, choices, chosen, onChange, onClose }: { dim: FilterDim; choices: ExportPick[]; chosen: ExportPick[]; onChange: (next: ExportPick[]) => void; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  // One ticked stays in the list when the dates or the lists no longer have it, so it can be taken off
  const all = [...chosen.filter((c) => !choices.some((x) => x.value === c.value)), ...choices];
  const found = q ? all.filter((c) => c.label.toLowerCase().includes(q)) : all;
  const has = (value: string) => chosen.some((c) => c.value === value);
  return (
    <div className="mt-3 rounded-xl border border-line p-3" role="group" aria-label={DIM_LABELS[dim]} data-testid="downloads-picker-panel">
      <div className="flex gap-2 mb-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${DIM_PLURALS[dim]}`} aria-label={`Search ${DIM_PLURALS[dim]}`} className={`${filterFieldClass} h-11 pl-9`} data-testid="downloads-picker-search" />
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid place-items-center w-11 h-11 shrink-0 rounded-xl border border-line text-fg hover:border-teal-500">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      {found.length === 0 ? (
        <p className="py-3 text-sm text-fg-muted">{all.length ? 'No match.' : 'These dates have none.'}</p>
      ) : (
        <>
          <div className="flex gap-4 mb-1 text-xs font-bold text-teal-700 dark:text-teal-300">
            <button type="button" className="min-h-8 hover:underline" onClick={() => onChange([...chosen, ...found.filter((c) => !has(c.value))])} data-testid="downloads-picker-all">
              {q ? 'Tick these' : 'Tick all'}
            </button>
            {chosen.length > 0 && (
              <button type="button" className="min-h-8 hover:underline" onClick={() => onChange([])}>
                Untick all
              </button>
            )}
          </div>
          <ul className="grid sm:grid-cols-2 gap-x-4 max-h-64 overflow-y-auto">
            {found.map((c) => (
              <li key={c.value}>
                <label className="flex items-center gap-3 min-h-11 text-sm text-fg cursor-pointer">
                  <input type="checkbox" checked={has(c.value)} onChange={() => onChange(has(c.value) ? chosen.filter((x) => x.value !== c.value) : [...chosen, c])} className="h-4 w-4 shrink-0 accent-teal-600" data-value={c.value} />
                  <span className="min-w-0 break-words">{c.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
