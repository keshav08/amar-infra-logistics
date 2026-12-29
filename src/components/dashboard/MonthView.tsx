'use client';

import React, { useState } from 'react';
import { ChevronRight, FileSpreadsheet, Share2 } from 'lucide-react';
import { formatQty } from '@/lib/amounts';
import { figureSheets, MONTH_LISTS, MONTH_TABS, OTHER_SITES, STOCK_TABS } from '@/lib/dashboard-lists';
import type { OwedAge } from '@/lib/dashboard-rows';
import { highlightSheets, NEAR_BUDGET } from '@/lib/key-highlights';
import { monthOverview, monthOverviewPdf, nextMonthOf, rateChange, storeWords, type CloseCheck, type MonthOverview } from '@/lib/month-overview';
import { monthlyReport, monthlyReportSheets, previousMonthOf } from '@/lib/monthly-report';
import { sharePdf } from '@/lib/share-file';
import { formatINR, formatRate, todayDateKey } from '@/lib/utils';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { Card, cardClass, headingClass, KeyHighlights, Line, mainButton, noteClass, opensClass, plainButton, plural, RoadStrip, seeClass, Stepper, toneClass, useDashboardData, useDrill } from './DashboardParts';
import { FigureList, type OpenList } from './FigureList';

const TOP = 5;

const AGE_COLOUR: Record<OwedAge, string> = {
  'Not yet due': 'bg-teal-300 dark:bg-teal-200',
  '1 to 30 days late': 'bg-teal-600',
  '31 to 60 days late': 'bg-lane',
  '61 to 90 days late': 'bg-amber-700',
  'Over 90 days late': 'bg-rose-700',
  'No due date': 'bg-road-base-hatch',
};
const CHECK_COLOUR: Record<CloseCheck['state'], string> = { done: toneClass.good, open: toneClass.wait, off: 'text-fg-muted' };

/** End of month: what the month ordered, received, billed and paid, and what is open before it closes. */
export function MonthView() {
  const data = useDashboardData();
  const today = todayDateKey();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [list, openList, closeList] = useDrill<OpenList>();
  const o = monthOverview(data, month, today);
  const dates = o.isCurrent && o.day < o.days ? `1 to ${o.day} ${o.label}` : o.label;

  if (list) {
    return <FigureList data={data} open={list} range={o.range} dates={list.id === 'owed' ? (o.isCurrent ? 'As of today' : `As of the end of ${o.label}`) : dates} today={today} backLabel="Back to the month" onBack={closeList} />;
  }

  const top = o.sites.slice(0, TOP);
  const others = o.sites.slice(TOP);
  const openOrders = (picks: OpenList['picks']) => openList({ id: 'orders', tabs: MONTH_TABS, picks });

  return (
    <div className="space-y-4 sm:space-y-6" data-testid="month-view" data-month={month}>
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
        <Stepper previous="Previous month" next="Next month" onPrevious={() => setMonth(previousMonthOf(month))} onNext={o.isCurrent ? undefined : () => setMonth(nextMonthOf(month))}>
          <span className="px-2 text-sm font-bold text-fg">{o.label}</span>
        </Stepper>
        <div className="flex flex-col sm:flex-row gap-2 sm:ml-auto">
          <button type="button" data-testid="month-xlsx" onClick={() => downloadXlsx(`AmarInfra_Monthly_Report_${month}.xlsx`, [...highlightSheets(o.label, o.highlights), ...monthlyReportSheets(monthlyReport(data, month))])} className={plainButton}>
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" /> Excel: summary
          </button>
          <button type="button" data-testid="month-records-xlsx" onClick={() => downloadXlsx(`AmarInfra_Month_Records_${month}.xlsx`, figureSheets(data, MONTH_LISTS, o.range, today))} className={plainButton}>
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" /> Excel: all records
          </button>
          <button type="button" data-testid="month-pdf" onClick={() => void sharePdf(monthOverviewPdf(o), `AmarInfra_End_of_Month_${month}.pdf`, `End of month, ${o.label}`)} className={mainButton}>
            <Share2 className="w-4 h-4" aria-hidden="true" /> Send report as PDF
          </button>
        </div>
      </div>

      <div>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg">{o.label}</h1>
        <p className="text-sm text-fg-muted mt-0.5">
          {o.isCurrent && o.day < o.days ? `Figures run from 1 to ${o.day} ${o.name}.` : 'Figures cover the whole month.'} Compared with {o.previousLabel}. Choose a figure to see its list.
        </p>
      </div>

      <KeyHighlights
        highlights={o.highlights}
        onOpen={({ list: l }) => l && openList({ ...l, ...(l.rate ? { title: `${l.rate.item}, rate per ${l.rate.unit}` } : l.id === 'owed' ? { title: o.isCurrent ? undefined : `Owed at the end of ${o.name}` } : { tabs: MONTH_TABS }) })}
      />

      <Closing o={o} />

      <section aria-label="The month in four figures" className={cardClass} data-testid="month-heads">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {o.heads.map((h) => (
            <button key={h.id} type="button" onClick={() => openList({ id: h.id, tabs: MONTH_TABS })} data-testid={`month-head-${h.id}`} data-value={h.amount} className={`${opensClass} p-2`}>
              <span className="block text-xs font-bold text-fg-muted">{h.name}</span>
              <span className="block text-2xl font-extrabold text-fg tabular-nums break-words">{formatINR(h.amount)}</span>
              <span className={`block tabular-nums ${noteClass}`}>{h.note}</span>
              <See className="mt-1" />
            </button>
          ))}
        </div>
      </section>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-5">
        <Card
          title="Spend by site, and how much of each budget is used"
          note={`${o.sites.length > TOP ? `The five sites that ordered the most, of ${o.sites.length}. ` : ''}The bar is the whole budget used so far; goods from store are beside it, not in it. Choose a site to see its orders.`}
          className="lg:col-span-3 lg:order-none order-2"
          testId="month-sites"
        >
          {top.length === 0 && <p className="text-sm text-fg-muted">Nothing was ordered this month.</p>}
          <ul className="space-y-1">
            {top.map((s) => {
              const pct = s.budgetPct;
              const bar = pct === undefined ? '' : pct >= 100 ? 'bg-rose-600' : pct >= NEAR_BUDGET ? 'bg-lane' : 'bg-primary';
              return (
                <li key={s.siteId}>
                  <button type="button" onClick={() => openOrders({ site: s.siteId })} className={`${opensClass} block w-full py-2`}>
                    <Opens label={s.site} value={formatINR(s.amount)} />
                    <span aria-hidden="true" className="block h-2.5 rounded-sm bg-line-subtle overflow-hidden my-1.5">
                      {pct !== undefined && <span className={`block h-full ${bar}`} style={{ width: `${Math.min(100, pct)}%` }} />}
                    </span>
                    <span className={`block text-xs tabular-nums ${pct !== undefined && pct >= 100 ? toneClass.bad : pct !== undefined && pct >= NEAR_BUDGET ? toneClass.wait : 'text-fg-muted'}`}>
                      {pct === undefined ? 'No budget set' : `${pct}% of budget used`}
                    </span>
                    {s.fromStore > 0 && <span className="block text-xs tabular-nums text-fg" data-testid="month-site-store">{storeWords(s)}</span>}
                  </button>
                </li>
              );
            })}
            {others.length > 0 && (
              <li className="border-t border-line-subtle">
                <button type="button" onClick={() => openOrders({ site: OTHER_SITES, notSites: top.map((s) => s.siteId) })} className={`${opensClass} block w-full py-3`} data-testid="month-other-sites">
                  <Opens label={others.length === 1 ? 'The other site' : `The other ${others.length} sites`} value={formatINR(others.reduce((sum, s) => sum + s.amount, 0))} quiet />
                </button>
              </li>
            )}
          </ul>
        </Card>
        <OwedCard o={o} onOpen={(age) => openList({ id: 'owed', title: o.isCurrent ? undefined : `Owed at the end of ${o.name}`, picks: age ? { age } : undefined })} />
      </div>

      <Trend o={o} />

      <div className="grid gap-4 sm:gap-6 xl:grid-cols-2 items-start">
        <Rates o={o} onOpen={(item, unit) => openList({ id: 'rate', rate: { item, unit }, title: `${item}, rate per ${unit}` })} />
        <Parties o={o} onOpen={(key) => openOrders({ party: key })} />
      </div>

      <div className="grid gap-4 sm:gap-6 md:grid-cols-3">
        <SmallCard title="Diesel" testId="month-diesel" figure={`${formatQty(o.diesel.litres)} L`} onOpen={() => openList({ id: 'diesel' })}>
          {o.diesel.litres > 0
            ? `${formatINR(o.diesel.amount)} across ${plural(o.diesel.vehicles, 'vehicle')}.${o.diesel.highest ? ` The highest took ${formatQty(o.diesel.highest.litres)} L.` : ''}`
            : 'No diesel was ordered this month.'}
        </SmallCard>
        <SmallCard title="Head Office stock" testId="month-stock" figure={plural(o.stock.issues, 'issue')} onOpen={() => openList({ id: 'stock-out', tabs: STOCK_TABS })}>
          {plural(o.stock.receipts, 'receipt')} into stock. {o.stock.low === 1 ? '1 item is' : `${o.stock.low} items are`} running low now. {o.stock.counted ? `${plural(o.stock.counted, 'item')} counted.` : 'No stock count this month.'}
        </SmallCard>
        <SmallCard title="Returns and credit notes" testId="month-returns" figure={formatINR(o.returns.amount)} onOpen={() => openList({ id: 'returns' })}>
          {plural(o.returns.returns, 'return')} worth {formatINR(o.returns.returnsAmount)} and {plural(o.returns.notes, 'credit note')} worth {formatINR(o.returns.notesAmount)}.
        </SmallCard>
      </div>
    </div>
  );
}

function See({ className = '' }: { className?: string }) {
  return (
    <span className={`${seeClass} inline-flex items-center whitespace-nowrap ${className}`}>
      See the list <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
    </span>
  );
}

function Opens({ label, value, quiet }: { label: string; value: string; quiet?: boolean }) {
  return (
    <span className="flex justify-between gap-3 text-sm font-bold">
      <span className={`min-w-0 ${quiet ? 'font-normal text-fg-muted' : 'text-fg'}`}>{label}</span>
      <span className="flex items-center text-fg tabular-nums whitespace-nowrap">
        {value} <ChevronRight className="w-4 h-4 text-teal-700 dark:text-teal-300" aria-hidden="true" />
      </span>
    </span>
  );
}

function Closing({ o }: { o: MonthOverview }) {
  const open = o.checks.filter((c) => c.state === 'open').length;
  const running = o.isCurrent && o.day < o.days;
  const short = o.name.slice(0, 3);
  const things = open === 0 ? 'Nothing is open.' : `${open === 1 ? 'One thing is' : `${open} things are`} still open.`;
  return (
    <Card title={running ? `Closing ${o.name}` : `${o.name} before it is closed`} note={running ? `Day ${o.day} of ${o.days}. ${things}` : things} testId="month-closing">
      <RoadStrip pct={(o.day / o.days) * 100} />
      <div className="flex justify-between mt-1.5 mb-4 text-xs text-fg-muted">
        <span>1 {short}</span>
        {running && <span className="font-bold text-fg">Today, {o.day} {short}</span>}
        <span>
          {o.days} {short}
        </span>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {o.checks.map((c) => (
          <li key={c.id} className="rounded-xl border border-line-subtle bg-surface-muted px-3.5 py-3" data-testid={`month-check-${c.id}`}>
            <span className="block text-sm font-bold text-fg">{c.label}</span>
            <span className="block text-xl font-extrabold text-fg tabular-nums">{c.done}</span>
            <span className={`block text-xs ${CHECK_COLOUR[c.state]}`}>{c.note}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function OwedCard({ o, onOpen }: { o: MonthOverview; onOpen: (age?: OwedAge) => void }) {
  const { total, ages, bridge, late } = o.owed;
  const noDue = ages.find((a) => a.age === 'No due date')!;
  return (
    <Card title="Owed to parties, by age" className="lg:col-span-2 order-1 lg:order-none" testId="month-owed">
      <button type="button" onClick={() => onOpen()} className={`${opensClass} flex w-full flex-wrap items-baseline justify-between gap-2 min-h-11`} data-testid="month-owed-open" data-value={total}>
        <span className="text-3xl font-extrabold text-fg tabular-nums">{formatINR(total)}</span>
        <See />
      </button>
      <div aria-hidden="true" className="flex gap-0.5 h-3.5 mt-2 rounded overflow-hidden bg-line-subtle">
        {ages.filter((a) => a.amount > 0).map((a) => (
          <span key={a.age} className={AGE_COLOUR[a.age]} style={{ flexGrow: a.amount, flexBasis: 0, minWidth: 3 }} />
        ))}
      </div>
      <ul className="mt-2">
        {ages.map((a) => (
          <li key={a.age}>
            <button type="button" disabled={a.bills === 0} onClick={() => onOpen(a.age)} className="flex w-full items-center justify-between gap-3 min-h-11 sm:min-h-9 text-sm text-left rounded-lg enabled:cursor-pointer enabled:hover:bg-surface-muted">
              <span className="flex items-center gap-2 text-fg">
                <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-sm shrink-0 ${AGE_COLOUR[a.age]}`} />
                {a.age}
              </span>
              <span className={`tabular-nums ${a.amount ? 'font-bold text-fg' : 'text-fg-muted'}`}>{formatINR(a.amount)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className={`${noteClass} mt-1`}>
        {late > 0 ? `${formatINR(late)} is late.` : 'Nothing is late.'}
        {noDue.amount > 0 ? ' A party with no credit days set has no due date; nor has an advance to pay.' : ''}
      </p>
      <dl className="mt-3 pt-3 border-t border-line-subtle space-y-1.5" data-testid="month-bridge">
        <Line quiet label={`Owed on 1 ${o.name}`} value={formatINR(bridge.opening)} />
        <Line quiet label="Bills dated this month" value={`+ ${formatINR(bridge.bills)}`} />
        <Line quiet label="Paid this month" value={`− ${formatINR(bridge.paid)}`} />
        <Line quiet label="Returns and credit notes" value={`− ${formatINR(bridge.returns)}`} />
        {bridge.other !== 0 && <Line quiet label="Advances set off, TDS and other" value={`${bridge.other > 0 ? '+' : '−'} ${formatINR(Math.abs(bridge.other))}`} />}
        <Line strong label={o.isCurrent ? 'Owed today' : `Owed at the end of ${o.name}`} value={formatINR(total)} />
      </dl>
    </Card>
  );
}

function Trend({ o }: { o: MonthOverview }) {
  const most = Math.max(1, ...o.trend.flatMap((t) => [t.ordered, t.paid]));
  const height = (n: number) => `${n > 0 ? Math.max(1.5, (n / most) * 100) : 0}%`;
  const key = (colour: string, label: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-sm ${colour}`} /> {label}
    </span>
  );
  return (
    <Card title="Ordered and paid, last six months" testId="month-trend" action={<span className="flex gap-4 text-xs text-fg">{key('bg-road-laid', 'Ordered')}{key('bg-teal-400', 'Paid')}</span>}>
      <ul className="grid grid-cols-6 gap-1.5 sm:gap-3">
        {o.trend.map((t) => (
          <li key={t.month} className="min-w-0 flex flex-col justify-end text-center">
            <span className="block text-xs text-fg tabular-nums">
              <span className="sr-only">Ordered </span>
              {formatINR(t.ordered, true)}
            </span>
            <span className="block text-xs text-teal-700 dark:text-teal-300 tabular-nums mb-1">
              <span className="sr-only">Paid </span>
              {formatINR(t.paid, true)}
            </span>
            <span aria-hidden="true" className="flex items-end justify-center gap-1 h-36 border-b border-line">
              <span className="w-1/3 max-w-11 rounded-t-sm bg-road-laid" style={{ height: height(t.ordered) }} />
              <span className="w-1/3 max-w-11 rounded-t-sm bg-teal-400" style={{ height: height(t.paid) }} />
            </span>
            <span className={`block mt-1.5 text-xs font-bold ${t.month === o.month ? 'text-fg' : 'text-fg-muted'}`}>{t.name}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const head = 'py-2 px-2 text-xs font-bold text-fg-muted';
const cell = 'py-2.5 px-2 text-right tabular-nums whitespace-nowrap';

/** The first five rows, and the rest when asked. */
function useMore<T>(rows: readonly T[]): [readonly T[], React.ReactNode] {
  const [all, setAll] = useState(false);
  return [
    all ? rows : rows.slice(0, TOP),
    rows.length > TOP && (
      <button type="button" onClick={() => setAll((v) => !v)} className={`${plainButton} mt-3`}>
        {all ? 'Show fewer' : `Show all ${rows.length}`}
      </button>
    ),
  ];
}

function Rates({ o, onOpen }: { o: MonthOverview; onOpen: (item: string, unit: string) => void }) {
  const [rows, more] = useMore(o.rates);
  const tone = (pct: number | undefined) => (!pct ? 'text-fg-muted' : pct > 0 ? toneClass.bad : toneClass.good);
  return (
    <Card title="Rates against last month" note="Average rate on this month's orders, before GST, biggest changes first. Choose an item to see its orders." testId="month-rates">
      {o.rates.length === 0 && <p className="text-sm text-fg-muted">Nothing was ordered this month.</p>}
      {o.rates.length > 0 && (
        <table className="hidden sm:table w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={`${head} text-left`}>Item</th>
              <th scope="col" className={`${head} text-right`}>This month</th>
              <th scope="col" className={`${head} text-right`}>Last month</th>
              <th scope="col" className={`${head} text-right`}>Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.item}|${r.unit}`} className="border-b border-line-subtle hover:bg-surface-muted">
                <RowButton label={`${r.item}, per ${r.unit}`} onClick={() => onOpen(r.item, r.unit)} />
                <td className={`${cell} text-fg`}>{formatRate(r.rate)}</td>
                <td className={`${cell} text-fg`}>{r.previousRate === undefined ? '' : formatRate(r.previousRate)}</td>
                <td className={`py-2.5 px-2 text-right ${tone(r.changePct)}`}>{rateChange(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ul className="sm:hidden">
        {rows.map((r) => (
          <li key={`${r.item}|${r.unit}`} className="border-t border-line-subtle">
            <button type="button" onClick={() => onOpen(r.item, r.unit)} className={`${opensClass} block w-full py-3`}>
              <Opens label={r.item} value={`${formatRate(r.rate)} per ${r.unit}`} />
              <span className="flex justify-between gap-3 text-xs">
                <span className="text-fg-muted tabular-nums">{r.previousRate === undefined ? '' : `${formatRate(r.previousRate)} last month`}</span>
                <span className={tone(r.changePct)}>{rateChange(r)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more}
    </Card>
  );
}

function Parties({ o, onOpen }: { o: MonthOverview; onOpen: (key: string) => void }) {
  const [rows, more] = useMore(o.parties);
  const onTime = (p: MonthOverview['parties'][number]) => (p.onTime + p.late ? `${p.onTime} of ${p.onTime + p.late}` : 'None yet');
  return (
    <Card title="Parties: spend and deliveries" note="Largest by spend this month. Late deliveries show in red. Choose a party to see its orders." testId="month-parties">
      {o.parties.length === 0 && <p className="text-sm text-fg-muted">Nothing was ordered this month.</p>}
      {o.parties.length > 0 && (
        <table className="hidden sm:table w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={`${head} text-left`}>Party</th>
              <th scope="col" className={`${head} text-right`}>Spend</th>
              <th scope="col" className={`${head} text-right`}>On time</th>
              <th scope="col" className={`${head} text-right`}>Late</th>
              <th scope="col" className={`${head} text-right`}>Avg days</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.key} className="border-b border-line-subtle hover:bg-surface-muted">
                <RowButton label={p.party} onClick={() => onOpen(p.key)} />
                <td className={`${cell} text-fg`}>{formatINR(p.amount)}</td>
                <td className={`${cell} text-fg`}>{onTime(p)}</td>
                <td className={`${cell} ${p.late ? toneClass.bad : 'text-fg-muted'}`}>{p.late}</td>
                <td className={`${cell} text-fg`}>{p.avgDays ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ul className="sm:hidden">
        {rows.map((p) => (
          <li key={p.key} className="border-t border-line-subtle">
            <button type="button" onClick={() => onOpen(p.key)} className={`${opensClass} block w-full py-3`}>
              <Opens label={p.party} value={formatINR(p.amount)} />
              <span className="flex justify-between gap-3 text-xs text-fg-muted tabular-nums">
                <span>
                  {p.onTime + p.late ? `${onTime(p)} on time` : 'No dated delivery yet'}
                  {p.late > 0 && <span className={toneClass.bad}>, {p.late} late</span>}
                </span>
                <span>{p.avgDays === undefined ? '' : `${plural(p.avgDays, 'day')} on average`}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more}
    </Card>
  );
}

function RowButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <th scope="row" className="text-left font-bold">
      <button type="button" onClick={onClick} className="flex w-full items-center gap-0.5 min-h-11 px-2 py-2 text-left text-fg hover:text-teal-700 dark:hover:text-teal-300 cursor-pointer">
        <span className="min-w-0 break-words">{label}</span>
        <ChevronRight className="w-4 h-4 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden="true" />
      </button>
    </th>
  );
}

function SmallCard({ title, figure, onOpen, children, testId }: { title: string; figure: string; onOpen: () => void; children: React.ReactNode; testId: string }) {
  return (
    <section aria-label={title} className={cardClass} data-testid={testId}>
      <h2 className={headingClass}>{title}</h2>
      <button type="button" onClick={onOpen} className={`${opensClass} flex w-full flex-wrap items-baseline justify-between gap-x-3 min-h-11 mt-1`}>
        <span className="text-2xl font-extrabold text-fg tabular-nums">{figure}</span>
        <See />
      </button>
      <p className="text-sm text-fg-muted">{children}</p>
    </section>
  );
}
