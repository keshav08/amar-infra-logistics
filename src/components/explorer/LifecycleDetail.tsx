'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Card, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import type { ViewSpec } from '@/lib/explorer';
import { filesOf, linkedRecords, type RecordRef } from '@/lib/explorer-records';
import { setOf, type Explorer, type SetId } from '@/lib/explorer-sets';
import { useModalDismiss } from '@/lib/modal-stack';
import { LIFE_STEPS, lifeDays, lifeEvents, lifeItems, lifeRows, qtyText, type LifeRow, type LifeStep } from '@/lib/requirement-lifecycle';
import { formatDate, formatDateTime, formatINR } from '@/lib/utils';
import { Pills } from './ExploreParts';
import { dayCount, StepDot, stepWords } from './LifecycleParts';
import { Files, nameOf, RecordPanel } from './RecordPanel';

/** The step each kind of record belongs to. */
const STEP_OF_SET: Partial<Record<SetId, LifeStep>> = { requirements: 'asked', orders: 'ordered', revisions: 'ordered', challans: 'sent', deliveries: 'received', returns: 'received', bills: 'billed', 'credit-notes': 'billed', advances: 'paid', payments: 'paid' };
const RECORDS_SHOWN = 6;

/** One requirement from start to finish: each step with who did what and when, its records, its items and its papers. */
export function LifecycleDetail({ row, explorer, onBack, onView }: { row: LifeRow; explorer: Explorer; onBack: () => void; onView: (spec: ViewSpec) => void }) {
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

  const waiting = shown.at !== 'finished' && shown.at !== 'stopped';
  const facts: [string, string][] = [
    ['Site', row.site],
    ['Raised by', row.raisedBy],
    [row.requirement ? 'Needed by' : 'Delivery date', row.neededBy ? formatDate(row.neededBy) : ''],
    [row.parties.length > 1 ? 'Parties' : 'Party', shown.parties.join(', ')],
  ];
  const money: [string, number][] = [['Ordered', shown.ordered], ['Received', shown.received], ['Billed', shown.billed], ['Paid', shown.paid], ['Still to pay', shown.owed]];
  return (
    <div className="space-y-4" data-testid="lifecycle-detail">
      <button type="button" onClick={onBack} className={plainButton} data-testid="lifecycle-back">
        <ChevronLeft className="w-4 h-4" aria-hidden="true" /> All requirements
      </button>
      <div>
        <p className="text-sm text-fg-muted">{row.requirement ? row.number : `${row.number}, raised without a requirement`}</p>
        <h1 className="text-xl sm:text-3xl font-extrabold text-fg break-words">{row.subject}</h1>
        <p className={`text-sm font-bold mt-1 ${waiting ? 'text-lane-fg' : shown.at === 'stopped' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`} data-testid="lifecycle-where">
          {shown.where}
          {waiting && shown.since ? `, since ${formatDate(shown.since)}${shown.waited ? ` (${dayCount(shown.waited)})` : ''}` : ''}
          {shown.at === 'finished' && shown.days !== undefined ? ` in ${dayCount(shown.days)}` : ''}
        </p>
        {shown.lateBy ? <p className="text-sm font-bold text-rose-700 dark:text-rose-400">{shown.steps.received.state === 'done' ? `Reached the site ${dayCount(shown.lateBy)} late` : `${dayCount(shown.lateBy)} past the day it was needed`}</p> : null}
      </div>

      {row.pos.length > 1 && <Pills label="Purchase orders" items={[{ id: '', label: `All ${row.pos.length} POs` }, ...row.pos.map((p) => ({ id: p.id, label: p.po_number }))]} value={poId} testId="lifecycle-po" onPick={setPoId} />}

      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2">
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className={noteClass}>{k}</dt>
            <dd className="text-sm font-semibold text-fg break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {shown.pos.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-2" data-testid="lifecycle-money">
          {money.map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line bg-surface px-3 py-2 min-w-0 max-sm:last:col-span-2">
              <dt className={noteClass}>{k}</dt>
              <dd className="text-sm sm:text-base font-extrabold tabular-nums text-fg">{v ? formatINR(v) : '–'}</dd>
            </div>
          ))}
        </dl>
      )}
      {shown.missing.length > 0 && <p className="rounded-xl border border-lane bg-lane/10 px-3 py-2 text-sm text-fg"><strong>Papers missing.</strong> {shown.missing.join(', ')}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-start">
        <Card title="Step by step">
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
                  <StepDot step={id} info={info} here={here} className="w-9 h-9" />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-extrabold text-fg leading-9">
                      {label}
                      {took !== undefined && <span className={`${noteClass} font-normal ml-2`}>{took ? `took ${dayCount(took)}` : 'the same day'}</span>}
                    </h3>
                    <p className={`text-xs ${here ? 'font-bold text-lane-fg' : 'text-fg-muted'}`}>{here ? shown.where : stepWords(info)}</p>
                    {events[id].length > 0 && (
                      <ul className="mt-2 space-y-2">
                        {events[id].map((e, n) => (
                          <li key={n} className="text-xs text-fg border-l-2 border-line pl-3">
                            <span className={`font-bold ${e.failed ? 'text-rose-700 dark:text-rose-400' : ''}`}>{e.title}</span>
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
                          <button key={`${set}-${r.id}`} type="button" onClick={() => setRecords([{ set, id: r.id }])} aria-label={`Open ${setOf(set).noun[0]} ${nameOf(setOf(set), r)}`} className="min-h-9 max-w-full px-3 rounded-lg border border-line text-xs font-bold text-teal-700 dark:text-teal-300 hover:border-teal-500 truncate" data-testid={`lifecycle-open-${set}`}>
                            {setOf(set).noun[0].replace(/^./, (c) => c.toUpperCase())} {nameOf(setOf(set), r)}
                          </button>
                        ))}
                        {ofStep.length > RECORDS_SHOWN && <span className={`${noteClass} self-center`}>and {ofStep.length - RECORDS_SHOWN} more</span>}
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
            <Card title="Item by item" testId="lifecycle-items">
              <ul className="divide-y divide-line-subtle">
                {items.map((l) => (
                  <li key={`${l.item}|${l.unit}`} className="py-3 first:pt-0 last:pb-0">
                    <p className="text-sm font-bold text-fg break-words">{l.item}</p>
                    <dl className="grid grid-cols-4 gap-2 mt-1 text-xs">
                      {([['Asked', l.asked], ['Ordered', l.ordered], ['Sent', l.sent], ['Received', l.received]] as const).map(([k, v]) => (
                        <div key={k} className="min-w-0">
                          <dt className="text-fg-muted">{k}</dt>
                          <dd className="font-bold tabular-nums text-fg break-words">{qtyText(v, l.unit)}</dd>
                        </div>
                      ))}
                    </dl>
                    {l.left > 0 && shown.at !== 'stopped' && <p className="text-xs font-bold text-lane-fg mt-1">{qtyText(l.left, l.unit)} still to come</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {files.length > 0 && (
            <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
              <Files files={files} title={row.number} />
            </div>
          )}
        </div>
      </div>
      {records.length > 0 && <RecordPanel explorer={explorer} stack={records} onOpen={(to) => setRecords((held) => [...held, to])} onBack={() => setRecords((held) => held.slice(0, -1))} onClose={() => setRecords([])} onView={onView} />}
    </div>
  );
}
