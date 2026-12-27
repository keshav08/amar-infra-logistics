'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, FileText, Star } from 'lucide-react';
import { mainButton, Card, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import type { ViewSpec } from '@/lib/explorer';
import { filesOf, linkedRecords, nameOfRecord, type RecordRef } from '@/lib/explorer-records';
import { setOf, type Explorer, type SetId } from '@/lib/explorer-sets';
import { daysSaid } from '@/lib/explorer-words';
import { lifePdf, lifePdfName } from '@/lib/life-pdf';
import { useModalDismiss } from '@/lib/modal-stack';
import { LIFE_STEPS, lifeDays, lifeEvents, lifeItems, lifeRows, qtyText, type LifeRow, type LifeStep } from '@/lib/requirement-lifecycle';
import { ourPapers } from '@/lib/our-papers';
import type { PlaceRef } from '@/lib/place-page';
import { sharePdf } from '@/lib/share-file';
import { formatDate, formatDateTime, formatINR } from '@/lib/utils';
import { Pills } from './ExploreParts';
import { isRed, StepDot, stepWords } from './LifecycleParts';
import { RateLines } from './RateLines';
import { Files, RecordPanel } from './RecordPanel';
import { useSay } from './use-say';

/** The step each kind of record belongs to. */
const STEP_OF_SET: Partial<Record<SetId, LifeStep>> = { requirements: 'asked', orders: 'ordered', revisions: 'ordered', challans: 'sent', deliveries: 'received', returns: 'received', bills: 'billed', 'credit-notes': 'billed', advances: 'paid', payments: 'paid' };
const RECORDS_SHOWN = 6;

/** One requirement from start to finish: each step with who did what and when, its records, its items and its papers. */
export function LifecycleDetail({ row, explorer, followed, onFollow, onBack, onPage, onView }: {
  row: LifeRow;
  explorer: Explorer;
  followed: boolean;
  onFollow: (on: boolean) => void;
  onBack: () => void;
  /** Opens the site's or the party's own page. */
  onPage: (page: PlaceRef) => void;
  onView?: (spec: ViewSpec) => void;
}) {
  const say = useSay();
  const [poId, setPoId] = useState('');
  const [records, setRecords] = useState<RecordRef[]>([]);
  useModalDismiss({ isOpen: true, onDismiss: onBack, modalId: 'lifecycle-detail', priority: 5 });
  // In braces: newer browsers return a promise from scrollTo, which React would take for a clean-up
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const { data, today } = explorer;
  // One PO of several is followed on its own, as if it were the only one
  const shown = useMemo(() => {
    const pos = row.pos.filter((p) => p.id === poId);
    return pos.length ? lifeRows({ ...data, requirements: row.requirement ? [row.requirement] : [], pos, challans: data.challans.filter((c) => !c.stock_issue), awaitsOrder: () => false }, today)[0] : row;
  }, [row, poId, data, today]);
  const events = useMemo(() => lifeEvents(row, data, poId || undefined), [row, data, poId]);
  const items = useMemo(() => lifeItems(row, data, poId || undefined), [row, data, poId]);
  const linked = useMemo(() => {
    const set: SetId = row.requirement ? 'requirements' : 'orders';
    const own = explorer.rows(set).find((r) => r.id === row.id);
    if (!own) return [];
    const groups = [{ set, rows: [own] }, ...linkedRecords(explorer, set, own)];
    return poId ? groups.map((g) => ({ ...g, rows: g.rows.filter((r) => g.set === 'requirements' || r.po?.includes(poId)) })) : groups;
  }, [explorer, row, poId]);
  const files = useMemo(() => filesOf(linked.flatMap((g) => g.rows.flatMap((r) => r.raw ?? []))), [linked]);

  const papers = useMemo(() => linked.flatMap((g) => g.rows.flatMap((r) => ourPapers(g.set, r.raw))), [linked]);

  const waiting = shown.at !== 'finished' && shown.at !== 'stopped';
  const partyRows = explorer.rows('parties');
  const partyId = (name: string) => partyRows.find((r) => String(r.cells.party).toLowerCase() === name.toLowerCase())?.id;
  const rates = explorer.rows('rate-check').filter((r) => (r.cells.extra || r.cells.saving) && shown.pos.some((p) => r.po?.includes(p.id)));
  const facts: [string, string][] = [
    ['Raised by', row.raisedBy],
    [row.requirement ? 'Needed by' : 'Delivery date', row.neededBy ? formatDate(row.neededBy) : ''],
  ];
  const money: [string, number][] = [['Ordered', shown.ordered], ['Received', shown.received], ['Billed', shown.billed], ['Paid', shown.paid], ['Still to pay', shown.owed]];
  return (
    <div className="space-y-4" data-testid="lifecycle-detail">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onBack} className={`${plainButton} mr-auto`} data-testid="lifecycle-back">
          <ChevronLeft className="w-4 h-4" aria-hidden="true" /> {say('All requirements')}
        </button>
        <button type="button" aria-pressed={followed} onClick={() => onFollow(!followed)} className={`${plainButton} ${followed ? '!border-lane bg-lane/10' : ''}`} data-testid="lifecycle-follow">
          <Star className={`w-4 h-4 ${followed ? 'fill-lane text-lane' : ''}`} aria-hidden="true" /> {say(followed ? 'Following' : 'Follow')}
        </button>
        <button type="button" onClick={() => void sharePdf(lifePdf(row, data), lifePdfName(row), row.number)} className={mainButton} data-testid="lifecycle-pdf">
          <FileText className="w-4 h-4" aria-hidden="true" /> {say('PDF to send')}
        </button>
      </div>
      {followed && <p className={noteClass}>{say('You get a notice when it moves to another step.')}</p>}
      <div>
        <p className="text-sm text-fg-muted">{row.requirement ? row.number : `${row.number}, ${say('Raised without a requirement')}`}</p>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg break-words">{row.subject}</h1>
        <p className={`text-sm font-bold mt-1 ${isRed(shown) ? 'text-rose-700 dark:text-rose-400' : waiting ? 'text-lane-fg' : shown.at === 'stopped' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`} data-testid="lifecycle-where">
          {say(shown.where)}
          {waiting && shown.since ? `, ${say('since {day}', { day: formatDate(shown.since) })}${shown.waited ? ` (${daysSaid(say, shown.waited)})` : ''}` : ''}
          {shown.at === 'finished' && shown.days !== undefined ? `, ${say('in {days}', { days: daysSaid(say, shown.days) })}` : ''}
        </p>
        {shown.over ? <p className="text-sm font-bold text-rose-700 dark:text-rose-400" data-testid="lifecycle-over-by">{say('{days} over the time this step may take', { days: daysSaid(say, shown.over) })}</p> : null}
        {shown.lateBy ? <p className="text-sm font-bold text-rose-700 dark:text-rose-400">{say(shown.steps.received.state === 'done' ? 'Reached the site {days} late' : '{days} past the day it was needed', { days: daysSaid(say, shown.lateBy) })}</p> : null}
      </div>

      {row.pos.length > 1 && <Pills label={say('Purchase orders')} items={[{ id: '', label: say('All {n} POs', { n: row.pos.length }) }, ...row.pos.map((p) => ({ id: p.id, label: p.po_number }))]} value={poId} testId="lifecycle-po" onPick={setPoId} />}

      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2">
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className={noteClass}>{say(k)}</dt>
            <dd className="text-sm font-semibold text-fg break-words">{v}</dd>
          </div>
        ))}
        <div className="min-w-0">
          <dt className={noteClass}>{say('Site')}</dt>
          <dd>
            <Named name={row.site} onOpen={() => onPage({ kind: 'sites', id: row.siteId })} testId="lifecycle-site-page" />
          </dd>
        </div>
        {shown.parties.length > 0 && (
          <div className="min-w-0">
            <dt className={noteClass}>{say(shown.parties.length > 1 ? 'Parties' : 'Party')}</dt>
            <dd className="flex flex-wrap gap-x-3">
              {shown.parties.map((name) => {
                const id = partyId(name);
                return <Named key={name} name={name} onOpen={id ? () => onPage({ kind: 'parties', id }) : undefined} testId="lifecycle-party-page" />;
              })}
            </dd>
          </div>
        )}
      </dl>
      {shown.pos.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-2" data-testid="lifecycle-money">
          {money.map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line bg-surface px-3 py-2 min-w-0 max-sm:last:col-span-2">
              <dt className={noteClass}>{say(k)}</dt>
              <dd className="text-sm sm:text-base font-extrabold tabular-nums text-fg">{v ? formatINR(v) : '–'}</dd>
            </div>
          ))}
        </dl>
      )}
      {shown.missing.length > 0 && <p className="rounded-xl border border-lane bg-lane/10 px-3 py-2 text-sm text-fg"><strong>{say('Papers missing')}.</strong> {shown.missing.join(', ')}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-start">
        <Card title={say('Step by step')}>
          <ol>
            {LIFE_STEPS.map(({ id, label }, i) => {
              const info = shown.steps[id];
              const before = LIFE_STEPS.slice(0, i).map((s) => shown.steps[s.id].day).filter(Boolean).at(-1);
              const took = info.state === 'done' ? lifeDays(before, info.day) : undefined;
              const here = shown.at === id;
              const ofStep = linked.filter((g) => STEP_OF_SET[g.set] === id).flatMap((g) => [...g.rows].sort((a, b) => String(a.cells.date ?? '').localeCompare(String(b.cells.date ?? ''))).map((r) => ({ set: g.set, row: r })));
              return (
                <li key={id} className="relative flex gap-3 pb-6 last:pb-0" data-testid={`lifecycle-step-${id}`}>
                  {i < LIFE_STEPS.length - 1 && <span aria-hidden="true" className={`absolute left-[17px] top-9 bottom-0 w-0.5 ${info.state === 'done' ? 'bg-teal-700' : 'bg-line'}`} />}
                  <StepDot step={id} info={info} here={here} over={isRed(shown)} className="w-9 h-9" />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-extrabold text-fg leading-9">
                      {say(label)}
                      {took !== undefined && <span className={`${noteClass} font-normal ml-2`}>{took ? say('took {days}', { days: daysSaid(say, took) }) : say('the same day')}</span>}
                    </h3>
                    <p className={`text-xs ${here ? `font-bold ${isRed(shown) ? 'text-rose-700 dark:text-rose-400' : 'text-lane-fg'}` : 'text-fg-muted'}`}>{here ? say(shown.where) : stepWords(info, say)}</p>
                    {events[id].length > 0 && (
                      <ul className="mt-2 space-y-2">
                        {events[id].map((e, n) => (
                          <li key={n} className="text-xs text-fg border-l-2 border-line pl-3">
                            <span className={`font-bold ${e.failed ? 'text-rose-700 dark:text-rose-400' : ''}`}>{say(e.title)}</span>
                            {e.ref && !(id === 'asked') && !e.detail.includes(e.ref) ? <span className="text-fg-muted"> {e.ref}</span> : null}
                            <span className="block text-fg-muted">
                              {e.at.length <= 10 ? formatDate(e.at) : formatDateTime(e.at)}
                              {e.by ? `, ${e.by}` : ''}
                            </span>
                            {e.detail && <span className="block break-words">{e.detail}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {ofStep.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {ofStep.slice(0, RECORDS_SHOWN).map(({ set, row: r }) => (
                          <button key={`${set}-${r.id}`} type="button" onClick={() => setRecords([{ set, id: r.id }])} aria-label={say('Open {what}', { what: `${say(setOf(set).noun[0])} ${nameOfRecord(setOf(set), r)}` })} className="min-h-9 max-w-full px-3 rounded-lg border border-line text-xs font-bold text-teal-700 dark:text-teal-300 hover:border-teal-500 truncate" data-testid={`lifecycle-open-${set}`}>
                            {say(setOf(set).noun[0]).replace(/^./, (c) => c.toUpperCase())} {nameOfRecord(setOf(set), r)}
                          </button>
                        ))}
                        {ofStep.length > RECORDS_SHOWN && <span className={`${noteClass} self-center`}>{say('and {n} more', { n: ofStep.length - RECORDS_SHOWN })}</span>}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>

        <div className="space-y-4 min-w-0">
          {items.length > 0 && (
            <Card title={say('Item by item')} testId="lifecycle-items">
              <ul className="divide-y divide-line-subtle">
                {items.map((l) => (
                  <li key={`${l.item}|${l.unit}`} className="py-3 first:pt-0 last:pb-0">
                    <p className="text-sm font-bold text-fg break-words">{l.item}</p>
                    <dl className="grid grid-cols-4 gap-2 mt-1 text-xs">
                      {([['Asked', l.asked], ['Ordered', l.ordered], ['Sent', l.sent], ['Received', l.received]] as const).map(([k, v]) => (
                        <div key={k} className="min-w-0">
                          <dt className="text-fg-muted">{say(k)}</dt>
                          <dd className="font-bold tabular-nums text-fg break-words">{qtyText(v, l.unit)}</dd>
                        </div>
                      ))}
                    </dl>
                    {l.left > 0 && shown.at !== 'stopped' && <p className="text-xs font-bold text-lane-fg mt-1">{say('{n} still to come', { n: qtyText(l.left, l.unit) })}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {rates.length > 0 && (
            <Card title={say('Rates to look at')} note={say(rates.length === 1 ? '{n} item bought dearer than before or elsewhere' : '{n} items bought dearer than before or elsewhere', { n: rates.length })} testId="lifecycle-rates">
              <RateLines rows={rates} onOpen={(r) => setRecords([{ set: 'rate-check', id: r.id }])} />
            </Card>
          )}
          {files.length + papers.length > 0 && (
            <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
              <Files files={files} papers={papers} title={row.number} />
            </div>
          )}
        </div>
      </div>
      {records.length > 0 && <RecordPanel explorer={explorer} stack={records} onOpen={(to) => setRecords((held) => [...held, to])} onBack={() => setRecords((held) => held.slice(0, -1))} onClose={() => setRecords([])} onView={onView} onPage={onPage} />}
    </div>
  );
}

/** A site or a party, which opens its own page. */
function Named({ name, onOpen, testId }: { name: string; onOpen?: () => void; testId: string }) {
  if (!onOpen) return <span className="text-sm font-semibold text-fg break-words">{name}</span>;
  return (
    <button type="button" onClick={onOpen} className="min-h-8 text-left text-sm font-bold text-teal-700 dark:text-teal-300 hover:underline break-words" data-testid={testId}>
      {name}
    </button>
  );
}
