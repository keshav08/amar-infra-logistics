'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { CartesianGrid, Line as ChartLine, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, noteClass, plainButton, RoadStrip } from '@/components/dashboard/DashboardParts';
import { filterFieldClass } from '@/components/common/ListFilterBar';
import { formatQty } from '@/lib/amounts';
import type { OwedRow } from '@/lib/dashboard-rows';
import { cellText, shortFigure, type ViewSpec } from '@/lib/explorer';
import type { RecordRef } from '@/lib/explorer-records';
import type { Explorer, ExploreRow } from '@/lib/explorer-sets';
import { countSaid, daysSaid } from '@/lib/explorer-words';
import { partyPage, sitePage, type LateDelivery, type Owes, type PartyPage, type PlaceRef, type RateLine, type SitePage } from '@/lib/place-page';
import { useModalDismiss } from '@/lib/modal-stack';
import { AT_WORDS, TIMED_STEPS, type LifeRow, type TimedStep } from '@/lib/requirement-lifecycle';
import { receivedDateOf } from '@/lib/step-dates';
import { formatDate, formatINR } from '@/lib/utils';
import { linkClass } from './ExploreParts';
import { isRed, STEP_ICON } from './LifecycleParts';
import { dateRangeSaid } from './dates-said';
import { RateLines } from './RateLines';
import { RecordPanel } from './RecordPanel';
import { useSay } from './use-say';

const SHOWN = 5;

interface Props {
  explorer: Explorer;
  at: PlaceRef;
  onBack: () => void;
  onPage: (page: PlaceRef) => void;
  onRequirement: (id: string) => void;
  /** The requirements waiting here, on Lifecycle. */
  onWaiting: (filter: { site?: string; party?: string; at?: TimedStep; over?: boolean }) => void;
  onView?: (spec: ViewSpec) => void;
}

/** One site or one party on one screen (Sunny, 25 Dec): lib/place-page.ts has the figures. It only reads. */
export function PlaceScreen({ explorer, at, onBack, onPage, onRequirement, onWaiting, onView }: Props) {
  const say = useSay();
  const [records, setRecords] = useState<RecordRef[]>([]);
  useModalDismiss({ isOpen: true, onDismiss: onBack, modalId: 'place-page', priority: 6 });
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const site = useMemo(() => (at.kind === 'sites' ? sitePage(explorer, at.id) : undefined), [explorer, at.kind, at.id]);
  const party = useMemo(() => (at.kind === 'parties' ? partyPage(explorer, at.id) : undefined), [explorer, at.kind, at.id]);
  const page = site ?? party;
  const open = (to: RecordRef) => setRecords((held) => [...held, to]);
  const openPO = (id: string) => open({ set: 'orders', id });
  const partyId = (name: string) => explorer.rows('parties').find((r) => String(r.cells.party).toLowerCase() === name.toLowerCase())?.id;
  const waitingOf = (more: { at?: TimedStep; over?: boolean } = {}) => page && onWaiting({ ...(site ? { site: page.name } : { party: page.name }), ...more });
  return (
    <div className="space-y-4" data-testid="place-page">
      <button type="button" onClick={onBack} className={plainButton} data-testid="place-back">
        <ChevronLeft className="w-4 h-4" aria-hidden="true" /> {say('Back')}
      </button>
      {!page ? (
        <p className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-fg-muted">{say('This record is no longer on this device.')}</p>
      ) : (
        <>
          <div>
            <p className="text-sm text-fg-muted">{say(site ? 'Site' : 'Party')}</p>
            <h1 className="text-xl sm:text-3xl font-extrabold text-fg break-words">{page.name}</h1>
            <div className="flex flex-wrap items-center gap-x-4">
              <p className={noteClass}>{site ? [site.row.cells.code, site.row.cells.state, site.row.cells.incharge].filter(Boolean).join(', ') : [cellText(party!.row.cells.material, 'tags'), party!.row.cells.owner].filter(Boolean).join(', ')}</p>
              <button type="button" className={linkClass} onClick={() => open({ set: at.kind, id: at.id })} data-testid="place-record">
                {say('All its details and records')}
              </button>
            </div>
          </div>
          <Totals row={page.row} dates={dateRangeSaid(say, explorer.range)} />
          {site && <SiteCards page={site} onWaiting={waitingOf} onParty={(name) => { const id = partyId(name); if (id) onPage({ kind: 'parties', id }); }} onRequirement={onRequirement} onPO={openPO} />}
          {party && <PartyCards page={party} onWaiting={waitingOf} onRequirement={onRequirement} onPO={openPO} onRecord={open} />}
        </>
      )}
      {records.length > 0 && <RecordPanel explorer={explorer} stack={records} onOpen={open} onBack={() => setRecords((held) => held.slice(0, -1))} onClose={() => setRecords([])} onView={onView} onLifecycle={onRequirement} onPage={(to) => { setRecords([]); onPage(to); }} />}
    </div>
  );
}

function Totals({ row, dates }: { row: ExploreRow; dates: string }) {
  const say = useSay();
  return (
    <section aria-label={dates}>
      <p className={`${noteClass} mb-1`}>{dates}</p>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="place-totals">
        {([['Ordered', 'ordered'], ['Received', 'received'], ['Billed', 'billed'], ['Paid', 'paid']] as const).map(([label, f]) => (
          <div key={f} className="rounded-xl border border-line bg-surface px-3 py-2 min-w-0">
            <dt className={noteClass}>{say(label)}</dt>
            <dd className="text-sm sm:text-base font-extrabold tabular-nums text-fg">{row.cells[f] ? cellText(row.cells[f], 'money') : '–'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function SiteCards({ page, onWaiting, onParty, onRequirement, onPO }: { page: SitePage; onWaiting: (more?: { at?: TimedStep; over?: boolean }) => void; onParty: (name: string) => void; onRequirement: (id: string) => void; onPO: (id: string) => void }) {
  const say = useSay();
  const pct = page.budget ? Math.round((page.spend / page.budget) * 100) : 0;
  const past = page.budget !== undefined && page.spend > page.budget;
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <div className="space-y-4 min-w-0">
        <Card title={say('Budget and spend')} note={say('All approved POs so far, whatever the dates.')} testId="place-budget">
          {page.budget ? (
            <div className="space-y-2">
              <RoadStrip pct={pct} />
              <p className="text-sm text-fg">
                <strong className="text-base tabular-nums">{formatINR(page.spend)}</strong> {say('spent of {budget}', { budget: formatINR(page.budget) })} ({pct}%)
              </p>
              <p className={`text-sm font-bold ${past ? 'text-rose-700 dark:text-rose-400' : 'text-fg'}`}>{past ? say('{amount} over the budget', { amount: formatINR(page.spend - page.budget) }) : say('{amount} left', { amount: formatINR(page.budget - page.spend) })}</p>
            </div>
          ) : (
            <p className="text-sm text-fg">
              <strong className="text-base tabular-nums">{formatINR(page.spend)}</strong> {say('spent. No budget is set for this site.')}
            </p>
          )}
        </Card>
        <Waiting rows={page.waiting} onWaiting={onWaiting} onRequirement={onRequirement} />
      </div>
      <div className="space-y-4 min-w-0">
        <OwesCard owes={page.owes} by="party" onPO={onPO} />
        <Bars title={say('Main parties')} lines={page.parties} onOpen={onParty} testId="place-parties" />
        <Bars title={say('Main materials')} lines={page.materials} testId="place-materials" />
      </div>
    </div>
  );
}

/** What each comes to, the largest first. */
function Bars({ title, lines, onOpen, testId }: { title: string; lines: { name: string; amount: number }[]; onOpen?: (name: string) => void; testId: string }) {
  const say = useSay();
  const [all, setAll] = useState(false);
  const top = lines[0]?.amount || 1;
  if (!lines.length) return null;
  return (
    <Card title={title} testId={testId}>
      <ul className="space-y-1">
        {(all ? lines : lines.slice(0, SHOWN)).map((l) => {
          const inside = (
            <>
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-semibold text-fg">{l.name}</span>
                <span className="font-bold tabular-nums whitespace-nowrap text-fg">{formatINR(l.amount)}</span>
              </span>
              <span className="mt-1 block h-2.5 rounded-r" style={{ width: `${Math.max(0.6, (l.amount / top) * 100)}%`, background: 'var(--primary)' }} />
            </>
          );
          return (
            <li key={l.name}>
              {onOpen ? (
                <button type="button" onClick={() => onOpen(l.name)} className="block w-[calc(100%+1rem)] -mx-2 px-2 py-1.5 text-left rounded-lg hover:bg-surface-muted">
                  {inside}
                </button>
              ) : (
                <div className="py-1.5">{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
      <More shown={SHOWN} total={lines.length} all={all} onToggle={() => setAll(!all)} say={say} />
    </Card>
  );
}

function More({ shown, total, all, onToggle, say }: { shown: number; total: number; all: boolean; onToggle: () => void; say: ReturnType<typeof useSay> }) {
  if (total <= shown) return null;
  return (
    <button type="button" onClick={onToggle} className={`${linkClass} mt-2`}>
      {all ? say('Show fewer') : say('Show all {n}', { n: total })}
    </button>
  );
}

const rowButton = 'w-full text-left py-2.5 px-2 -mx-2 rounded-lg hover:bg-surface-muted min-h-11';

function OwesCard({ owes, by, onPO }: { owes: Owes; by: 'party' | 'site'; onPO: (id: string) => void }) {
  const say = useSay();
  const [all, setAll] = useState(false);
  const due = (r: OwedRow) => (r.daysLate === undefined ? say(r.status) : r.daysLate > 0 ? say('{days} late', { days: daysSaid(say, r.daysLate) }) : r.daysLate === 0 ? say('Due today') : say('Due {day}', { day: formatDate(r.dueDate!) }));
  return (
    <Card title={say('Owed now')} testId="place-owed">
      {owes.rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{say('Nothing is owed.')}</p>
      ) : (
        <>
          <p className="text-base font-extrabold tabular-nums text-fg">{formatINR(owes.total)}</p>
          {owes.overdue > 0 && <p className="text-sm font-bold text-rose-700 dark:text-rose-400">{say('{amount} of it is past its due date', { amount: formatINR(owes.overdue) })}</p>}
          <ul className="mt-2 divide-y divide-line-subtle">
            {(all ? owes.rows : owes.rows.slice(0, SHOWN)).map((r) => (
              <li key={r.id}>
                <button type="button" disabled={!r.poIds?.[0]} onClick={() => onPO(r.poIds![0])} className={rowButton}>
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 font-semibold text-fg break-words">{by === 'party' ? r.party : r.site}</span>
                    <span className="font-bold tabular-nums whitespace-nowrap text-fg">{formatINR(r.amount)}</span>
                  </span>
                  <span className={`${noteClass} block`}>
                    {r.number ? say('Bill {number}', { number: r.number }) : say('Bill with no number')}, <span className={(r.daysLate ?? 0) > 0 ? 'font-bold text-rose-700 dark:text-rose-400' : ''}>{due(r)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <More shown={SHOWN} total={owes.rows.length} all={all} onToggle={() => setAll(!all)} say={say} />
        </>
      )}
    </Card>
  );
}

function Waiting({ rows, onWaiting, onRequirement }: { rows: LifeRow[]; onWaiting: (more?: { at?: TimedStep; over?: boolean }) => void; onRequirement: (id: string) => void }) {
  const say = useSay();
  const over = rows.filter((r) => r.over).length;
  return (
    <Card title={say('What is waiting')} note={countSaid(say, rows.length, ['requirement', 'requirements'])} testId="place-waiting" action={rows.length > 0 ? <button type="button" className={linkClass} onClick={() => onWaiting()}>{say('See all in Lifecycle')}</button> : undefined}>
      {rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{say('Nothing is waiting.')}</p>
      ) : (
        <>
          <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-3 gap-2">
            {TIMED_STEPS.map((step) => {
              const Icon = STEP_ICON[step];
              const n = rows.filter((r) => r.at === step).length;
              return (
                <button key={step} type="button" disabled={!n} onClick={() => onWaiting({ at: step })} className="min-w-0 rounded-xl border border-line px-2.5 py-2 text-left hover:border-teal-500 disabled:opacity-50 disabled:hover:border-line">
                  <span className="flex items-center gap-1.5">
                    <Icon className="w-4 h-4 text-fg-muted" aria-hidden="true" />
                    <span className="text-base font-extrabold tabular-nums text-fg">{n}</span>
                  </span>
                  <span className="block text-xs text-fg-muted truncate">{say(AT_WORDS[step])}</span>
                </button>
              );
            })}
          </div>
          {over > 0 && (
            <button type="button" onClick={() => onWaiting({ over: true })} className="mt-3 min-h-8 text-sm font-bold text-rose-700 dark:text-rose-400 hover:underline">
              {say(over === 1 ? '{n} is over its time limit' : '{n} are over their time limit', { n: over })}
            </button>
          )}
          <ul className="mt-1 divide-y divide-line-subtle">
            {rows.slice(0, SHOWN).map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onRequirement(r.id)} className={rowButton} data-testid="place-requirement">
                  <span className="block text-sm font-semibold text-fg break-words">
                    {r.subject} <span className={`${noteClass} font-normal`}>{r.number}</span>
                  </span>
                  <span className={`block text-xs font-bold ${isRed(r) ? 'text-rose-700 dark:text-rose-400' : 'text-lane-fg'}`}>
                    {say(r.where)}
                    {r.waited ? `, ${daysSaid(say, r.waited)}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function PartyCards({ page, onWaiting, onRequirement, onPO, onRecord }: { page: PartyPage; onWaiting: (more?: { at?: TimedStep; over?: boolean }) => void; onRequirement: (id: string) => void; onPO: (id: string) => void; onRecord: (to: RecordRef) => void }) {
  const say = useSay();
  const [all, setAll] = useState(false);
  const onTime = page.due - page.late.length;
  const lateText = ({ due, came, days }: LateDelivery) => (came ? say('Due {due}, came {came}, {days} late', { due: formatDate(due), came: formatDate(came), days: daysSaid(say, days) }) : say('Due {due}, not all come yet, {days} late', { due: formatDate(due), days: daysSaid(say, days) }));
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <div className="space-y-4 min-w-0">
        <Rates lines={page.rates} />
        <Card title={say('Late deliveries')} note={page.due ? say('{n} of {total} POs came by the delivery date', { n: onTime, total: page.due }) : undefined} testId="place-late">
          {page.late.length === 0 ? (
            <p className="text-sm text-fg-muted">{say(page.due ? 'None was late.' : 'No PO with a delivery date has fallen due.')}</p>
          ) : (
            <>
              <ul className="divide-y divide-line-subtle">
                {(all ? page.late : page.late.slice(0, SHOWN)).map((l) => (
                  <li key={l.po.id}>
                    <button type="button" onClick={() => onPO(l.po.id)} className={rowButton}>
                      <span className="block text-sm font-semibold text-fg">
                        {l.po.po_number}, {l.po.site_name}
                      </span>
                      <span className={`block text-xs ${l.came ? 'text-fg-muted' : 'font-bold text-rose-700 dark:text-rose-400'}`}>{lateText(l)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <More shown={SHOWN} total={page.late.length} all={all} onToggle={() => setAll(!all)} say={say} />
            </>
          )}
        </Card>
        {page.dearer.length > 0 && (
          <Card title={say('Rates to look at')} note={say(page.dearer.length === 1 ? '{n} item bought dearer than before or elsewhere' : '{n} items bought dearer than before or elsewhere', { n: page.dearer.length })} testId="place-dearer">
            <RateLines rows={page.dearer.slice(0, SHOWN)} onOpen={(r) => onRecord({ set: 'rate-check', id: r.id })} />
          </Card>
        )}
      </div>
      <div className="space-y-4 min-w-0">
        <OwesCard owes={page.owes} by="site" onPO={onPO} />
        <Card title={say('Short receipts')} note={page.receipts ? say('{n} of {total} receipts came short', { n: page.short.length, total: page.receipts }) : undefined} testId="place-short">
          {page.short.length === 0 ? (
            <p className="text-sm text-fg-muted">{say(page.receipts ? 'None came short.' : 'Nothing is received from this party yet.')}</p>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {page.short.slice(0, SHOWN * 2).map(({ grn, site }) => (
                <li key={grn.id}>
                  <button type="button" onClick={() => onRecord({ set: 'deliveries', id: grn.id })} className={rowButton}>
                    <span className="block text-sm font-semibold text-fg break-words">{grn.item_name}</span>
                    <span className={`${noteClass} block`}>
                      {say('{qty} short on {day}', { qty: `${formatQty(grn.short_qty ?? 0)} ${grn.unit ?? ''}`.trim(), day: formatDate(receivedDateOf(grn)) })}, {grn.po_number}, {site}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Waiting rows={page.waiting} onWaiting={onWaiting} onRequirement={onRequirement} />
      </div>
    </div>
  );
}

function Rates({ lines }: { lines: RateLine[] }) {
  const say = useSay();
  const [picked, setPicked] = useState(lines[0]?.key ?? '');
  const line = lines.find((l) => l.key === picked) ?? lines[0];
  if (!line) return <Card title={say('Rates over time')}><p className="text-sm text-fg-muted">{say('Nothing is bought from this party yet.')}</p></Card>;
  const { points, unit } = line;
  const [first, latest] = [points[0], points[points.length - 1]];
  const change = first.rate ? Math.round(((latest.rate - first.rate) / first.rate) * 1000) / 10 : 0;
  const axis = { fontSize: 12, fill: 'var(--muted)' };
  return (
    <Card title={say('Rates over time')} note={say('Before GST, for each PO.')} testId="place-rates">
      <label className="block">
        <span className="sr-only">{say('Item')}</span>
        <select value={line.key} onChange={(e) => setPicked(e.target.value)} className={`${filterFieldClass} h-11`} data-testid="place-rate-item">
          {lines.map((l) => (
            <option key={l.key} value={l.key}>
              {l.item} ({l.unit}), {countSaid(say, l.points.length, ['time', 'times'])}
            </option>
          ))}
        </select>
      </label>
      <p className="mt-3 text-sm text-fg">
        <strong className="text-base tabular-nums">{formatINR(latest.rate)}</strong> / {unit}, {formatDate(latest.day)}
        {points.length > 1 && <span className="text-fg-muted">. {change === 0 ? say('The same as on {day}', { day: formatDate(first.day) }) : say(change > 0 ? '{percent}% up since {day}' : '{percent}% down since {day}', { percent: Math.abs(change), day: formatDate(first.day) })}</span>}
      </p>
      {points.length > 1 && (
        <div className="h-52 mt-3">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points.map((p, i) => ({ ...p, i, label: formatDate(p.day) }))} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
              <XAxis dataKey="i" tickFormatter={(i: number) => formatDate(points[i]?.day)} tick={axis} tickLine={false} axisLine={{ stroke: 'var(--border)' }} interval="preserveStartEnd" minTickGap={24} />
              <YAxis domain={['auto', 'auto']} tick={axis} tickLine={false} axisLine={false} width={60} tickFormatter={(v: number) => shortFigure(v, 'rate')} />
              <Tooltip
                content={({ active, payload }) => {
                  const p = active ? (payload?.[0]?.payload as RateLine['points'][number] | undefined) : undefined;
                  return p ? (
                    <div className="rounded-xl border border-line bg-elevated p-3 text-xs text-fg shadow-lg">
                      <p className="font-extrabold">{formatINR(p.rate)} / {unit}</p>
                      <p className="text-fg-muted">{formatDate(p.day)}, {p.po}, {formatQty(p.qty)} {unit}</p>
                    </div>
                  ) : null;
                }}
              />
              <ChartLine dataKey="rate" stroke="var(--primary)" strokeWidth={2} dot={points.length > 30 ? false : { r: 4, fill: 'var(--primary)', stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {points.length > 1 && (
        <details className="mt-2">
          <summary className={`${linkClass} cursor-pointer py-2`}>{say('As a table')}</summary>
          <table className="w-full text-xs">
            <tbody>
              {[...points].reverse().map((p, i) => (
                <tr key={i} className="border-t border-line-subtle">
                  <td className="py-1.5 text-fg-muted">{formatDate(p.day)}</td>
                  <td className="py-1.5 text-fg-muted">{p.po}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatQty(p.qty)} {unit}</td>
                  <td className="py-1.5 text-right font-bold tabular-nums">{formatINR(p.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </Card>
  );
}
