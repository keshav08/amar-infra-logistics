'use client';

import React, { useState } from 'react';
import { FileSpreadsheet, FileText, Search } from 'lucide-react';
import { ClearFilters, filterFieldClass } from '@/components/common/ListFilterBar';
import {
  amountColumns,
  cellText,
  choicesOf,
  FIGURE_LISTS,
  figureListPdf,
  figureListSheet,
  figureRows,
  filterRows,
  footCells,
  footLabel,
  isLineColumn,
  laidOut,
  linesOf,
  lineText,
  notesOf,
  ownerPicked,
  summaryText,
  whenText,
  type FigureListId,
  type ListColumn,
  type ListPicks,
  type RateItem,
} from '@/lib/dashboard-lists';
import type { DashboardData, DayRange } from '@/lib/dashboard-rows';
import { useModalDismiss } from '@/lib/modal-stack';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { BackButton, cardClass, fileSafe, mainButton, noteClass, OrderLinesTable, plainButton, toneClass } from './DashboardParts';

const PAGE = 15;

export interface OpenList {
  id: FigureListId;
  /** The lists beside it, as tabs. */
  tabs?: FigureListId[];
  picks?: ListPicks;
  /** Which item, for the list behind a rate. */
  rate?: RateItem;
  title?: string;
}

/** The list behind a figure: search, filters made from its own rows, and a PDF of what is shown. */
export function FigureList({ data, open, range, dates, today, backLabel, onBack }: { data: DashboardData; open: OpenList; range: DayRange; dates: string; today: string; backLabel: string; onBack: () => void }) {
  const [id, setId] = useState<FigureListId>(open.id);
  const [picks, setPicks] = useState<ListPicks>(open.picks ?? {});
  const [byParty, setByParty] = useState(false);
  const [page, setPage] = useState(0);
  // Over a site's day (6), so Back closes the list first
  useModalDismiss({ isOpen: true, onDismiss: onBack, modalId: 'dashboard-figure-list', priority: 7 });

  const def = FIGURE_LISTS[id];
  const title = (id === open.id && open.title) || def.title;
  const oneDayList = range.from === range.to;
  const all = figureRows(data, id, range, today, open.rate);
  const shown = filterRows(all, def, picks);
  // Purchase orders can be added up by party: one line each, with its POs (Karan, 26 Dec)
  const partyWise = byParty && id === 'orders';
  const { def: layout, rows: lines } = laidOut(def, shown, partyWise);
  const pages = Math.max(1, Math.ceil(lines.length / PAGE));
  const at = Math.min(page, pages - 1);
  const rows = lines.slice(at * PAGE, (at + 1) * PAGE);
  const foot = footCells(layout, lines);
  const hasLines = layout.columns.some((c) => isLineColumn(c.key));
  const notes = notesOf(def, shown).filter(() => id === 'stock-out');
  const filtered = Boolean(picks.search?.trim()) || def.filters.some((f) => picks[f.key]);

  const pick = (change: ListPicks) => {
    setPicks((held) => ({ ...held, ...change }));
    setPage(0);
  };
  const showTab = (next: FigureListId) => {
    // The site stays picked where the next list has it; the other filters start again
    const keepsSite = picks.site && filterRows(figureRows(data, next, range, today), FIGURE_LISTS[next], { site: picks.site, notSites: picks.notSites }).length > 0;
    setId(next);
    // So does the creditor owner, even with nothing of theirs there: "Piyush's payments: none" is the answer
    const keepsOwner = picks.owner && FIGURE_LISTS[next].filters.some((f) => f.key === 'owner');
    setPicks({ ...(keepsSite ? { site: picks.site, notSites: picks.notSites } : {}), ...(keepsOwner ? { owner: picks.owner } : {}) });
    setPage(0);
  };
  const heading = (c: ListColumn) => (c.key === 'when' && c.label === 'Time' && !oneDayList ? 'Date' : c.label);
  const owner = ownerPicked(picks);
  const fileName = `AmarInfra_${fileSafe(title)}${partyWise ? '_by_party' : ''}${owner ? `_${fileSafe(owner)}` : ''}_${oneDayList ? range.from : `${range.from}_to_${range.to}`}`;
  const downloadPdf = () => figureListPdf({ def, title: partyWise ? layout.title : title, dates, rows: shown, all, picks, oneDayList, byParty: partyWise }).save(`${fileName}.pdf`);

  return (
    <div className="space-y-4" data-testid="figure-list" data-list={id}>
      <BackButton label={backLabel} onClick={onBack} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{title}</h1>
          <p className="text-sm text-fg-muted mt-0.5">{dates}</p>
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2 max-sm:w-full">
          <button type="button" onClick={() => downloadXlsx(`${fileName}.xlsx`, [figureListSheet({ def, rows: shown, oneDayList, byParty: partyWise })])} disabled={shown.length === 0} className={plainButton} data-testid="figure-list-xlsx">
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" /> <span><span className="sr-only">Download list as </span>Excel</span>
          </button>
          <button type="button" onClick={downloadPdf} disabled={shown.length === 0} className={mainButton} data-testid="figure-list-pdf">
            <FileText className="w-4 h-4" aria-hidden="true" /> <span><span className="sr-only">Download list as </span>PDF</span>
          </button>
        </div>
      </div>

      {open.tabs && (
        <div role="group" aria-label="Lists" className="flex flex-wrap gap-2">
          {open.tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={tab === id}
              onClick={() => showTab(tab)}
              data-testid={`figure-tab-${tab}`}
              className={`inline-flex items-center gap-2 min-h-11 px-3 rounded-xl border text-sm font-bold ${
                tab === id ? 'bg-road-laid border-transparent text-white' : 'bg-surface border-line text-fg hover:border-teal-500'
              }`}
            >
              {FIGURE_LISTS[tab].tab}
              <span className="tabular-nums font-extrabold">{tab === id ? all.length : figureRows(data, tab, range, today).length}</span>
            </button>
          ))}
        </div>
      )}

      <section aria-label={title} className={cardClass}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={picks.search ?? ''}
              onChange={(e) => pick({ search: e.target.value })}
              placeholder="Search this list"
              aria-label="Search this list"
              data-testid="figure-list-search"
              className={`${filterFieldClass} h-11 pl-9`}
            />
          </div>
          {def.filters.map((f) => {
            const choices = choicesOf(all, def, picks, f.key);
            // No party of the list has a creditor owner: nothing to choose from
            if (f.key === 'owner' && choices.length === 0) return null;
            return (
              <select key={f.key} aria-label={f.label} data-testid={`figure-list-${f.key}`} value={picks[f.key] ?? ''} onChange={(e) => pick({ [f.key]: e.target.value })} className={`${filterFieldClass} h-11`}>
                <option value="">{f.all}</option>
                {choices.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label} ({c.count})
                  </option>
                ))}
              </select>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 mt-3 min-h-8">
          <p className="text-sm text-fg-muted tabular-nums" role="status" data-testid="figure-list-summary">
            {summaryText(def, shown, all.length)}
          </p>
          {id === 'orders' && (
            <div role="group" aria-label="Show the list" className="flex gap-2">
              {[false, true].map((party) => (
                <button
                  key={String(party)}
                  type="button"
                  aria-pressed={byParty === party}
                  onClick={() => { setByParty(party); setPage(0); }}
                  data-testid={party ? 'figure-list-by-party' : 'figure-list-by-po'}
                  className={`min-h-11 px-3 rounded-xl border text-sm font-bold ${byParty === party ? 'bg-road-laid border-transparent text-white' : 'bg-surface border-line text-fg hover:border-teal-500'}`}
                >
                  {party ? 'Party wise' : 'Each PO'}
                </button>
              ))}
            </div>
          )}
          {filtered && <ClearFilters onClick={() => { setPicks({}); setPage(0); }} testId="figure-list" />}
        </div>

        {shown.length === 0 ? (
          <div className="py-8 text-center">
            <p className="font-extrabold text-fg">{all.length === 0 ? 'Nothing here for these dates' : 'Nothing in this list matches'}</p>
            {all.length > 0 && <p className="mt-1 text-sm text-fg-muted">Change the search or a filter, or clear them to see the whole list.</p>}
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto mt-1">
              <table className={`w-full ${hasLines ? 'min-w-[960px]' : 'min-w-[720px]'} text-sm table-fixed`}>
                <thead>
                  <tr className="border-b border-line text-xs text-fg-muted">
                    {layout.columns.map((c) => (
                      <th key={c.key} scope="col" style={{ width: `${c.width}%` }} className={`py-2.5 px-2 font-bold ${amountColumns.includes(c.key) ? 'text-right' : 'text-left'}`}>
                        {heading(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    // A PO has a line for each of its items; its own cells stand beside them all
                    const lines = hasLines ? linesOf(row) : [undefined];
                    return lines.map((line, n) => (
                      <tr key={`${row.id}#${n}`} className={`align-top ${n === lines.length - 1 ? 'border-b border-line-subtle' : ''}`}>
                        {layout.columns.map((c) => {
                          if (isLineColumn(c.key))
                            return (
                              <td key={c.key} className={`${n === 0 ? 'pt-2.5' : 'pt-1'} ${n === lines.length - 1 ? 'pb-2.5' : 'pb-1'} px-2 break-words text-fg ${amountColumns.includes(c.key) ? 'text-right tabular-nums' : ''}`}>
                                {lineText(line, c.key) || '—'}
                              </td>
                            );
                          if (n > 0) return null;
                          const text = cellText(row, c.key, oneDayList);
                          const span = lines.length > 1 ? lines.length : undefined;
                          if (c.key === 'entry')
                            return (
                              <th key={c.key} scope={span ? 'rowgroup' : 'row'} rowSpan={span} className="py-2.5 px-2 text-left font-bold text-fg break-words">
                                {text}
                              </th>
                            );
                          return (
                            <td
                              key={c.key}
                              rowSpan={span}
                              className={`py-2.5 px-2 break-words ${amountColumns.includes(c.key) ? 'text-right tabular-nums' : ''} ${c.key === 'status' ? toneClass[row.tone] : c.key === 'balance' && row.balance ? toneClass.wait : c.key === 'when' ? 'text-fg-muted tabular-nums' : 'text-fg'}`}
                            >
                              {text}
                            </td>
                          );
                        })}
                      </tr>
                    ));
                  })}
                </tbody>
                {foot && (
                  <tfoot>
                    <tr className="font-extrabold text-fg">
                      {layout.columns.map((c, i) => (
                        <td key={c.key} className={`py-3 px-2 ${amountColumns.includes(c.key) ? 'text-right tabular-nums' : ''}`}>
                          {i === 0 ? footLabel(layout, lines.length) : foot[c.key]}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <ul className="md:hidden mt-1">
              {rows.map((row) => {
                const has = (key: ListColumn['key']) => layout.columns.some((c) => c.key === key);
                const main = has('amount') && id !== 'diesel' ? 'amount' : has('rate') ? 'rate' : has('qty') ? 'qty' : undefined;
                const second = [has('when') && whenText(row, oneDayList), partyWise ? row.entry : has('party') && row.party, has('person') && row.person, has('group') && row.group].filter(Boolean).join(', ');
                return (
                  <li key={row.id} className="py-3 border-t border-line-subtle">
                    <div className="flex justify-between gap-3 text-sm font-bold text-fg">
                      <span className="min-w-0 break-words">{partyWise ? row.party : hasLines ? cellText(row, 'entry', oneDayList) : row.entry}</span>
                      {main && <span className="tabular-nums whitespace-nowrap">{cellText(row, main, oneDayList)}</span>}
                    </div>
                    {has('site') && <div className={noteClass}>{row.site}</div>}
                    {has('rates') && row.rates && <div className="text-xs text-fg break-words">{layout.columns.find((c) => c.key === 'rates')?.label}: {row.rates}</div>}
                    {id === 'stock-out' && row.rate !== undefined && <div className="text-xs text-fg">{cellText(row, 'qty', oneDayList)} at {cellText(row, 'rate', oneDayList)}</div>}
                    {hasLines && row.lines && row.lines.length > 0 && <OrderLinesTable lines={row.lines} />}
                    <div className="flex justify-between gap-3 text-xs">
                      <span className="min-w-0 text-fg-muted">{second}</span>
                      <span className={`text-right ${has('status') ? toneClass[row.tone] : has('balance') && row.balance ? toneClass.wait : 'text-fg-muted'}`}>
                        {id === 'diesel' ? cellText(row, 'amount', oneDayList) : id === 'rate' ? cellText(row, 'qty', oneDayList) : has('status') ? row.status : has('balance') ? (row.balance ? `Outstanding ${cellText(row, 'balance', oneDayList)}` : 'Nothing outstanding') : ''}
                      </span>
                    </div>
                  </li>
                );
              })}
              {foot && (
                <li className="flex justify-between gap-3 pt-3 border-t border-line text-sm font-extrabold text-fg">
                  <span>{footLabel(layout, lines.length)}</span>
                  <span className="text-right tabular-nums">
                    {id === 'diesel' ? `${foot.qty}, ${foot.amount}` : (foot.rate ?? foot.amount)}
                    {foot.balance && <span className="block">Outstanding {foot.balance}</span>}
                  </span>
                </li>
              )}
            </ul>

            {notes.map((n) => (
              <p key={n} className={`${noteClass} mt-3`}>{n}</p>
            ))}

            {pages > 1 && (
              <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 mt-3">
                <span className="text-sm text-fg-muted tabular-nums">
                  {at * PAGE + 1} to {Math.min(shown.length, (at + 1) * PAGE)} of {lines.length}
                </span>
                <span className="flex gap-2">
                  <button type="button" onClick={() => setPage(at - 1)} disabled={at === 0} className={plainButton}>
                    Previous
                  </button>
                  <button type="button" onClick={() => setPage(at + 1)} disabled={at >= pages - 1} className={plainButton} data-testid="figure-list-next">
                    Next
                  </button>
                </span>
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}
