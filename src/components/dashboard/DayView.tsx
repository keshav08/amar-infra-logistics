'use client';

import React, { useState } from 'react';
import { ChevronRight, FileSpreadsheet, Share2 } from 'lucide-react';
import { DateField } from '@/components/common/DateField';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import type { ActiveTab } from '@/components/layout/BottomNav';
import { formatQty, sumMoney } from '@/lib/amounts';
import { clockTime, DAY_TABS, figureSheets, type FigureListId } from '@/lib/dashboard-lists';
import { oneDay } from '@/lib/dashboard-rows';
import { dayName, dayReport, dayReportPdf, daySheets, siteDay, siteDayPdf, type DayReport, type SiteDay, type Stage } from '@/lib/day-report';
import type { Highlight } from '@/lib/key-highlights';
import { useModalDismiss } from '@/lib/modal-stack';
import { addDaysToDateKey } from '@/lib/requirement-date';
import { sharePdf } from '@/lib/share-file';
import { sortAZ } from '@/lib/sort-az';
import { isStorePlace } from '@/lib/store-places';
import { formatINR, todayDateKey } from '@/lib/utils';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { BackButton, Card, cardClass, fileSafe, headingClass, KeyHighlights, Line, mainButton, noteClass, opensClass, OrderLinesTable, plainButton, plural, RoadStrip, seeClass, Stepper, toneClass, useDashboardData, useDrill } from './DashboardParts';
import { FigureList, type OpenList } from './FigureList';

const EVENTS_SHOWN = 10;

/** End of day: one day from requirement to payment, site by site, what is still open, and the money. */
export function DayView({ onNavigateTab }: { onNavigateTab: (tab: ActiveTab) => void }) {
  const data = useDashboardData();
  const today = todayDateKey();
  const [picked, setPicked] = useState(today);
  const [siteId, openSite, closeSite] = useDrill<string>();
  const [list, openList, closeList] = useDrill<OpenList>();
  // Held here, not in the site's screen, so it stays in place while one of the site's lists is open over it
  useModalDismiss({ isOpen: Boolean(siteId), onDismiss: closeSite, modalId: 'dashboard-site-day', priority: 6 });
  // A date box can hold no day ahead of the phone's own
  const day = picked > today ? today : picked;
  const dates = dayName(day);

  if (list) {
    return <FigureList data={data} open={list} range={oneDay(day)} dates={dates} today={today} backLabel={siteId ? 'Back to the site' : 'Back to the day'} onBack={closeList} />;
  }

  const report = dayReport(data, day, today);
  const openSites = sortAZ(data.sites.filter((s) => s.approval_status === 'Approved' && s.active !== false), (s) => s.name);
  const siteName = data.sites.find((s) => s.id === siteId)?.name ?? 'Site';
  const siteHasEntries = Boolean(siteId) && figureSheets(data, DAY_TABS, oneDay(day), today, { site: siteId! }).some((s) => s.rows.length > 1);
  const fileName = siteId ? `AmarInfra_${fileSafe(siteName)}_${day}` : `AmarInfra_End_of_Day_${day}`;
  const saveExcel = () => downloadXlsx(`${fileName}.xlsx`, siteId ? figureSheets(data, DAY_TABS, oneDay(day), today, { site: siteId }) : daySheets(data, report, today));
  const sendPdf = () => {
    const pdf = siteId ? siteDayPdf(data, siteId, day, today) : dayReportPdf(report);
    if (pdf) void sharePdf(pdf, `${fileName}.pdf`, siteId ? `${siteName}, ${dates}` : `End of day, ${dates}`);
  };
  const open = (id: FigureListId) => openList({ id, tabs: DAY_TABS, ...(siteId ? { picks: { site: siteId } } : {}) });

  return (
    <div className="space-y-4 sm:space-y-6" data-testid="day-view" data-day={day}>
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
        <Stepper previous="Previous day" next="Next day" onPrevious={() => setPicked(addDaysToDateKey(day, -1))} onNext={day < today ? () => setPicked(addDaysToDateKey(day, 1)) : undefined}>
          <DateField value={day} onChange={(d) => d && setPicked(d)} max={today} aria-label="Day" data-testid="day-date" className="h-10 w-36 rounded-lg bg-transparent px-2 pr-9 text-sm font-bold text-fg focus:outline-none" />
        </Stepper>
        <select aria-label="Site" data-testid="day-site" value={siteId ?? ''} onChange={(e) => (e.target.value ? openSite(e.target.value) : closeSite())} className={`${filterFieldClass} h-11 sm:w-60 text-sm`}>
          <option value="">All {openSites.filter((s) => !isStorePlace(s.id)).length} sites</option>
          {siteId && !openSites.some((s) => s.id === siteId) && <option value={siteId}>{data.sites.find((s) => s.id === siteId)?.name ?? 'Site'}</option>}
          {openSites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <div className="flex flex-col sm:flex-row gap-2 sm:ml-auto">
          <button type="button" data-testid="day-xlsx" disabled={Boolean(siteId) && !siteHasEntries} onClick={saveExcel} className={plainButton}>
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" /> Download Excel
          </button>
          <button type="button" data-testid="day-pdf" disabled={Boolean(siteId) && !siteHasEntries} onClick={sendPdf} className={mainButton}>
            <Share2 className="w-4 h-4" aria-hidden="true" /> Send report as PDF
          </button>
        </div>
      </div>

      {siteId ? (
        <SiteDayView day={siteDay(data, siteId, day, today)} dates={dates} isToday={day === today} onBack={closeSite} onOpenList={open} />
      ) : (
        <WholeDay report={report} dates={dates} onOpenList={open} onOpenHighlight={(h) => (h.list ? openList({ ...h.list, tabs: DAY_TABS }) : h.tab && onNavigateTab(h.tab))} onOpenSite={openSite} onNavigateTab={onNavigateTab} />
      )}
    </div>
  );
}

function WholeDay({ report, dates, onOpenList, onOpenHighlight, onOpenSite, onNavigateTab }: { report: DayReport; dates: string; onOpenList: (id: FigureListId) => void; onOpenHighlight: (h: Highlight) => void; onOpenSite: (siteId: string) => void; onNavigateTab: (tab: ActiveTab) => void }) {
  const [allEvents, setAllEvents] = useState(false);
  const { paid, owed, stock, isToday } = report;
  const events = allEvents ? report.events : report.events.slice(0, EVENTS_SHOWN);
  return (
    <>
      <div>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{dates}</h1>
        <p className="text-sm text-fg-muted mt-0.5">
          {isToday ? 'Today so far' : 'The whole day'}, compared with {dayName(report.previousDay, 'short')}. Choose a figure to see its list.
        </p>
      </div>

      <KeyHighlights highlights={report.highlights} onOpen={onOpenHighlight} />

      <section aria-labelledby="day-steps" className={cardClass} data-testid="day-stages">
        <h2 id="day-steps" className={`${headingClass} mb-3`}>
          The day, from requirement to payment
        </h2>
        <div className="flex flex-col lg:grid lg:grid-cols-6">
          {report.stages.map((s) => (
            <StageButton key={s.id} stage={s} isToday={isToday} onClick={() => onOpenList(s.id)} />
          ))}
        </div>
      </section>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3 items-start">
        <Card title="Site by site" note="Choose a site to see its day" className="lg:col-span-2" testId="day-sites">
          <SiteTable report={report} onOpenSite={onOpenSite} />
        </Card>
        <Card title={isToday ? 'Still waiting' : 'Still waiting now'} note={isToday ? 'Choose a line to open it. Late and overdue lines show in red.' : 'As of today, not of this day. Late and overdue lines show in red.'} testId="day-waiting">
          <ul>
            {report.waiting.map((w) => (
              <li key={w.id} className="border-t border-line-subtle">
                <button type="button" onClick={() => onNavigateTab(w.tab)} data-testid={`day-waiting-${w.id}`} className={`${opensClass} flex w-full items-center justify-between gap-3 min-h-14 py-2`}>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-fg">{w.label}</span>
                    <span className={`block ${noteClass}`}>{w.note}</span>
                  </span>
                  <span className={`flex items-center gap-1 text-xl font-extrabold tabular-nums ${w.count === 0 ? 'text-fg-muted' : toneClass[w.late ? 'bad' : 'wait']}`}>
                    {w.count}
                    <ChevronRight className="w-4 h-4 text-teal-700 dark:text-teal-300" aria-hidden="true" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Card title={isToday ? 'Money paid today' : 'Money paid'} testId="day-paid">
          <p className="text-3xl font-extrabold text-fg tabular-nums">{formatINR(paid.amount)}</p>
          <p className={`${noteClass} mb-3`}>{paid.payments ? `${plural(paid.payments, 'payment')} to ${plural(paid.parties, 'party', 'parties')}` : 'No payment was made'}</p>
          <dl className="space-y-2">
            {paid.modes.map((m) => (
              <Line key={m.mode} label={`${m.mode} (${m.count})`} value={formatINR(m.amount)} />
            ))}
            {paid.payments > 0 && <Line quiet className="border-t border-line-subtle pt-2" label="Of this, advances" value={formatINR(paid.advances)} />}
            {paid.tds > 0 && <Line quiet label="TDS held back" value={formatINR(paid.tds)} />}
          </dl>
        </Card>
        <Card title="Owed to parties" testId="day-owed">
          <p className="text-3xl font-extrabold text-fg tabular-nums" data-value={owed.total}>
            {formatINR(owed.total)}
          </p>
          <p className={`${noteClass} mb-3`}>
            Across {plural(owed.parties, 'party', 'parties')}
            {isToday ? '' : ' at the end of the day'}
          </p>
          <dl className="space-y-2">
            {owed.due && (
              <>
                <Line quiet={owed.due.overdue.count === 0} label={`Overdue (${plural(owed.due.overdue.count, 'bill')})`} value={<span className={owed.due.overdue.count ? toneClass.bad : ''}>{formatINR(owed.due.overdue.amount)}</span>} />
                <Line label={`Due tomorrow (${plural(owed.due.tomorrow.count, 'bill')})`} value={formatINR(owed.due.tomorrow.amount)} />
                <Line label={`Due in the next 7 days (${plural(owed.due.week.count, 'bill')})`} value={formatINR(owed.due.week.amount)} />
              </>
            )}
            <Line quiet className="border-t border-line-subtle pt-2" label="Vendors owe back" value={formatINR(owed.owedBack)} />
          </dl>
          {owed.due && <p className={`${noteClass} mt-2`}>Only parties with credit days set have due dates.</p>}
        </Card>
        <Card title="Stock and diesel" testId="day-stock">
          <p className="text-3xl font-extrabold text-fg tabular-nums">{formatQty(stock.litres)} L</p>
          <p className={`${noteClass} mb-3`}>
            {stock.litres > 0 ? `Diesel ordered for ${plural(stock.vehicles, 'vehicle')}${stock.unnamedDiesel ? ', and some with no vehicle named' : ''}` : 'No diesel was ordered'}
          </p>
          <dl className="space-y-2">
            <Line label="Received into Head Office stock" value={plural(stock.received, 'item')} />
            <Line label="Issued from stock to sites" value={plural(stock.issues, 'challan')} />
            <Line label="Deliveries that came short" value={<span className={stock.short ? toneClass.bad : ''}>{stock.short}</span>} />
            <Line className="border-t border-line-subtle pt-2" label="Items running low now" value={<span className={stock.low ? toneClass.wait : ''}>{stock.low}</span>} />
          </dl>
        </Card>
      </div>

      <Card title="What happened, in order" testId="day-events">
        {report.events.length === 0 ? (
          <p className="text-sm text-fg-muted">Nothing has been entered for this day.</p>
        ) : (
          <ol>
            {events.map((e) => (
              <li key={e.id} className="flex gap-3 py-2.5 border-t border-line-subtle text-sm">
                <span className="w-16 shrink-0 font-bold text-fg-muted tabular-nums">{e.at ? clockTime(e.at) : 'No time'}</span>
                <span className="min-w-0 break-words text-fg">
                  {e.text} {e.who && <span className="text-fg-muted">{e.who}</span>}
                  {e.lines && <OrderLinesTable lines={e.lines} />}
                </span>
              </li>
            ))}
          </ol>
        )}
        {report.events.length > EVENTS_SHOWN && (
          <button type="button" onClick={() => setAllEvents((v) => !v)} className={`${plainButton} mt-3`}>
            {allEvents ? 'Show fewer' : `Show all ${report.events.length}`}
          </button>
        )}
      </Card>
    </>
  );
}

function StageButton({ stage: s, isToday, onClick }: { stage: Stage; isToday: boolean; onClick: () => void }) {
  const than = isToday ? 'yesterday' : 'the day before';
  const change = s.change === 'the same' ? `The same as ${than}` : `${s.change} than ${than}`;
  return (
    <button type="button" onClick={onClick} data-testid={`day-stage-${s.id}`} data-count={s.count} className="group flex gap-4 lg:flex-col lg:gap-0 text-left cursor-pointer hover:bg-surface-muted transition-colors">
      {/* The road: down the side on a phone, along the bottom on a wide screen */}
      <span aria-hidden="true" className="relative ml-1.5 lg:ml-0 w-3.5 lg:w-full lg:h-4 shrink-0 bg-road-laid lg:order-2">
        <span className="absolute inset-y-0 left-1/2 border-l-2 lg:inset-x-0 lg:inset-y-auto lg:top-1/2 lg:-translate-y-1/2 lg:left-0 lg:border-l-0 lg:border-t-2 border-dashed border-road-mark" />
        <span className="absolute -left-1.5 top-0 h-1.5 w-6.5 lg:left-0 lg:-top-1 lg:h-6 lg:w-2 rounded-sm bg-lane" />
      </span>
      <span className="flex flex-1 min-w-0 items-start justify-between gap-3 pb-4 lg:flex-col lg:justify-start lg:gap-0 lg:pr-3 lg:pb-3.5">
        <span className="min-w-0 lg:contents">
          <span className="block text-sm font-bold text-fg lg:text-xs lg:text-fg-muted">{s.name}</span>
          <span className="block text-xs text-fg-muted lg:order-3 lg:mt-1">{change}</span>
          {s.note && <span className={`block text-xs lg:order-3 ${s.noteWaits ? 'font-bold text-lane-fg' : 'text-fg-muted'}`}>{s.note}</span>}
        </span>
        <span className="shrink-0 text-right lg:text-left lg:order-2">
          <span className="flex items-center justify-end lg:justify-start gap-0.5 text-2xl lg:text-4xl font-extrabold text-fg tabular-nums leading-tight">
            {s.count}
            <ChevronRight className="w-5 h-5 text-teal-700 dark:text-teal-300 lg:hidden" aria-hidden="true" />
          </span>
          {s.amount !== undefined && <span className="block text-xs lg:text-sm font-bold text-fg tabular-nums">{formatINR(s.amount)}</span>}
        </span>
        <span className={`${seeClass} hidden lg:inline-flex items-center lg:order-4 mt-auto pt-2`}>
          See the list <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

function SiteTable({ report, onOpenSite }: { report: DayReport; onOpenSite: (siteId: string) => void }) {
  const total = (id: Stage['id']) => report.stages.find((s) => s.id === id)!;
  const quiet = report.quietSites > 0 && (
    <p className={`${noteClass} mt-3`}>
      {report.sites.length ? report.quietSites === 1 ? 'The other site' : `The other ${report.quietSites} sites` : plural(report.quietSites, 'site')} had no entries{report.isToday ? ' today' : ' this day'}.
    </p>
  );
  if (report.sites.length === 0) return quiet || <p className="text-sm text-fg-muted">No site had an entry.</p>;
  const cell = 'py-2.5 px-2 text-right tabular-nums';
  const amount = (n: number) => <td className={`${cell} ${n ? 'text-fg' : 'text-fg-muted'}`}>{formatINR(n)}</td>;
  return (
    <>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-fg-muted">
              <th scope="col" className="py-2 px-2 text-left font-bold">Site</th>
              {['Raised', 'Ordered', 'Received', 'Paid', 'From store', ...(report.isToday ? ['To approve'] : [])].map((h) => (
                <th key={h} scope="col" className="py-2 px-2 text-right font-bold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.sites.map((s) => (
              <tr key={s.siteId} className="border-b border-line-subtle hover:bg-surface-muted">
                <th scope="row" className="text-left font-bold">
                  <button type="button" onClick={() => onOpenSite(s.siteId)} data-testid={`day-site-${s.siteId}`} className="w-full min-h-11 px-2 py-2 text-left text-teal-700 dark:text-teal-300 hover:underline cursor-pointer">
                    {s.site}
                  </button>
                </th>
                <td className={`${cell} ${s.raised ? 'text-fg' : 'text-fg-muted'}`}>{s.raised}</td>
                {amount(s.ordered)}
                {amount(s.received)}
                {amount(s.paid)}
                {amount(s.fromStore)}
                {report.isToday && <td className={`${cell} ${s.toApprove ? toneClass.wait : 'text-fg-muted'}`}>{s.toApprove}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-extrabold text-fg">
              <th scope="row" className="py-3 px-2 text-left">All sites</th>
              <td className={cell}>{total('raised').count}</td>
              <td className={cell}>{formatINR(total('orders').amount)}</td>
              <td className={cell}>{formatINR(total('deliveries').amount)}</td>
              <td className={cell}>{formatINR(total('payments').amount)}</td>
              <td className={cell}>{formatINR(sumMoney(report.sites.map((s) => s.fromStore)))}</td>
              {report.isToday && <td className={cell}>{report.toApprove}</td>}
            </tr>
          </tfoot>
        </table>
      </div>
      <ul className="md:hidden">
        {report.sites.map((s) => (
          <li key={s.siteId} className="border-t border-line-subtle">
            <button type="button" onClick={() => onOpenSite(s.siteId)} className={`${opensClass} block w-full py-3`}>
              <span className="flex justify-between gap-3 text-sm font-bold text-fg">
                <span className="min-w-0">{s.site}</span>
                <span className="flex items-center tabular-nums whitespace-nowrap">
                  {formatINR(s.ordered)} <ChevronRight className="w-4 h-4 text-teal-700 dark:text-teal-300" aria-hidden="true" />
                </span>
              </span>
              <span className={`block tabular-nums ${noteClass}`}>
                {[s.raised ? `${s.raised} raised` : '', s.received ? `received ${formatINR(s.received)}` : 'nothing received', s.paid ? `paid ${formatINR(s.paid)}` : 'nothing paid', s.fromStore ? `from store ${formatINR(s.fromStore)}` : '', s.toApprove ? `${s.toApprove} to approve` : ''].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {quiet}
    </>
  );
}

function SiteDayView({ day, dates, isToday, onBack, onOpenList }: { day: SiteDay; dates: string; isToday: boolean; onBack: () => void; onOpenList: (id: FigureListId) => void }) {
  const heads: { id: FigureListId; name: string; figure: string; note: string; tone?: string }[] = [
    { id: 'raised', name: 'Requirements raised', figure: String(day.raised.count), note: day.raised.waiting ? `${day.raised.waiting} waiting for approval` : day.raised.count ? 'None waiting' : 'None', tone: day.raised.waiting ? toneClass.wait : undefined },
    { id: 'orders', name: 'Ordered', figure: formatINR(day.ordered.amount), note: plural(day.ordered.count, 'purchase order') },
    {
      id: 'deliveries', name: 'Received', figure: formatINR(day.received.amount), tone: day.received.short ? toneClass.bad : undefined,
      note: `${plural(day.received.count, 'delivery', 'deliveries')}${day.received.count ? (day.received.short ? `, ${day.received.short} short` : ', none short') : ''}`,
    },
    { id: 'payments', name: 'Paid', figure: formatINR(day.paid.amount), note: plural(day.paid.count, 'payment') },
    { id: 'stock-out', name: 'From store', figure: formatINR(day.fromStore.amount), note: `${plural(day.fromStore.count, 'item')}, before GST${day.fromStore.noRate ? `, ${day.fromStore.noRate} without a rate` : ''}` },
  ];
  return (
    <div className="space-y-4 sm:space-y-6" data-testid="site-day">
      <BackButton label="Back to all sites" onClick={onBack} />
      <div>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{day.site}</h1>
        <p className="text-sm text-fg-muted mt-0.5">{dates}</p>
      </div>
      <section aria-label="The site's day in five figures" className={cardClass}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {heads.map((h) => (
            <button key={h.id} type="button" onClick={() => onOpenList(h.id)} className={`${opensClass} p-2`}>
              <span className="block text-xs font-bold text-fg-muted">{h.name}</span>
              <span className="block text-2xl font-extrabold text-fg tabular-nums">{h.figure}</span>
              <span className={`block text-xs ${h.tone ?? 'text-fg-muted'}`}>{h.note}</span>
              <span className={`${seeClass} inline-flex items-center mt-1`}>
                See the list <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 px-2">
          {day.budgetUsedPct === undefined ? (
            <p className={noteClass}>No budget is set for this site.</p>
          ) : (
            <>
              <p className="flex justify-between text-xs mb-1.5">
                <span className="font-bold text-fg">Budget used so far</span>
                <span className={`font-bold tabular-nums ${day.budgetUsedPct >= 85 ? toneClass.bad : 'text-fg-muted'}`}>{day.budgetUsedPct}%</span>
              </p>
              <RoadStrip pct={day.budgetUsedPct} />
            </>
          )}
        </div>
      </section>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3 items-start">
        <Card title={isToday ? "Today's entries at this site" : "The day's entries at this site"} className="lg:col-span-2" testId="site-day-events">
          {day.events.length === 0 ? (
            <p className="text-sm text-fg-muted">Nothing has been entered for this site.</p>
          ) : (
            <ul>
              {day.events.map((e) => (
                <li key={e.id} className="flex gap-3 py-2.5 border-t border-line-subtle text-sm">
                  <span className="w-16 shrink-0 text-fg-muted tabular-nums">{e.at ? clockTime(e.at) : 'No time'}</span>
                  <span className="flex-1 min-w-0 break-words">
                    <span className="font-bold text-fg">
                      {e.kind}: {e.entry}
                    </span>
                    {e.party && <span className={`block ${noteClass}`}>{e.party}</span>}
                  </span>
                  <span className="shrink-0 max-w-[40%] text-right">
                    {e.amount !== undefined && <span className="block font-bold text-fg tabular-nums">{formatINR(e.amount)}</span>}
                    <span className={`block text-xs ${toneClass[e.tone]}`}>{e.status}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {day.waiting && (
          <div className="space-y-4 sm:space-y-6 min-w-0">
            <Card title="Waiting at this site">
              <dl className="space-y-3">
                <Line label="To approve" value={<span className={day.waiting.toApprove ? toneClass.wait : 'text-fg-muted'}>{day.waiting.toApprove}</span>} />
                <Line label="Late deliveries" value={<span className={day.waiting.late ? toneClass.bad : 'text-fg-muted'}>{day.waiting.late}</span>} />
                <Line label="Invoices not uploaded" value={<span className={day.waiting.invoices ? toneClass.wait : 'text-fg-muted'}>{day.waiting.invoices}</span>} />
              </dl>
            </Card>
            <Card title="Expected tomorrow">
              {day.expected?.length ? (
                <ul>
                  {day.expected.map((x) => (
                    <li key={x.id} className="py-2.5 border-t border-line-subtle">
                      <span className="block text-sm font-bold text-fg">{x.goods}</span>
                      <span className={`block ${noteClass}`}>{x.from}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-fg-muted">No open order is due here tomorrow.</p>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
