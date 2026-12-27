'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { ChevronLeft, FileText, LayoutDashboard, Route, X } from 'lucide-react';
import { mainButton, noteClass, plainButton } from '@/components/dashboard/DashboardParts';
import { useLightbox } from '@/context/LightboxContext';
import { cellSaid, cellText, type ViewSpec } from '@/lib/explorer';
import { filesOf, historyOf, jumpsOf, linkedRecords, mastersOf, nameOfRecord, savedFields, type RecordRef, type SavedField } from '@/lib/explorer-records';
import { countSaid } from '@/lib/explorer-words';
import { MARK_FIELDS, MARKED_SETS, plainWords, ROLE_WORDS, setOf, type Explorer, type ExploreRow, type ExploreSet, type SetId } from '@/lib/explorer-sets';
import { actionWords } from '@/lib/audit-words';
import { documentKindOf } from '@/lib/document-kind';
import { ourPapers, type OurPaper } from '@/lib/our-papers';
import type { PlaceRef } from '@/lib/place-page';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatDateTime } from '@/lib/utils';
import { iconButton } from './ExploreParts';
import { MarkPanel } from './MarkPanel';
import { PurchaseCompare } from './PurchaseCompare';
import { useSay } from './use-say';

const SHOWN = 8;
/** The records held side by side with the rest of their purchase. */
const COMPARED: ReadonlySet<SetId> = new Set<SetId>(['orders', 'deliveries', 'bills', 'payments']);

/** The rest of it in a line: the day, the party, the amount, where it stands. */
function glance(set: ExploreSet, row: ExploreRow): string {
  return ['date', 'party', 'item', 'items', 'type', 'amount', 'change', 'status', 'stage']
    .map((id) => set.fields.find((f) => f.id === id))
    .map((f) => (f ? cellText(row.cells[f.id], f.kind) : ''))
    .filter(Boolean)
    .slice(0, 4)
    .join(', ');
}

const heading = 'text-sm font-extrabold text-fg';

/** One record in full, over the list it came from. Its linked records open in the same panel, with Back. */
export function RecordPanel({ explorer, stack, onOpen, onBack, onClose, onView, onLifecycle, onPage }: { explorer: Explorer; stack: readonly RecordRef[]; onOpen: (to: RecordRef) => void; onBack: () => void; onClose: () => void; onView?: (spec: ViewSpec) => void; onLifecycle?: (id: string) => void; onPage?: (page: PlaceRef) => void }) {
  const say = useSay();
  const at = stack[stack.length - 1];
  useModalDismiss({ isOpen: true, onDismiss: stack.length > 1 ? onBack : onClose, modalId: `explore-record-${stack.length}`, priority: 20 });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo(0, 0);
    box.current?.focus();
  }, [at.set, at.id]);
  const set = setOf(at.set);
  const row = explorer.rows(at.set).find((r) => r.id === at.id);
  const parts = useMemo(
    () => row && { linked: linkedRecords(explorer, at.set, row), history: historyOf(explorer.data.audit, row), jumps: jumpsOf(explorer, at.set, row), masters: mastersOf(explorer, at.set, row), files: filesOf(row.raw), papers: ourPapers(at.set, row.raw), saved: (row.raw ?? []).map(savedFields).filter((f) => f.length) },
    [explorer, at.set, row]
  );
  const fields = set.fields.filter((f) => !MARK_FIELDS.includes(f));
  const filled = row ? fields.filter((f) => cellText(row.cells[f.id], f.kind)) : [];
  const empty = fields.filter((f) => !filled.includes(f));
  const title = row ? nameOfRecord(set, row) : '';
  const lifeId = row?.req || row?.po?.[0];
  return (
    <div className="fixed inset-0 z-60 bg-black/60 flex justify-end" onClick={onClose}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="explore-record-title" onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-2xl h-full overflow-y-auto overscroll-contain bg-surface border-l border-line text-fg outline-none pb-safe" data-testid="explore-record">
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-surface px-3 sm:px-5 py-2 pt-safe">
          {stack.length > 1 && (
            <button type="button" onClick={onBack} aria-label={say('Back to the record before')} className={iconButton} data-testid="explore-record-back">
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </button>
          )}
          <div className="flex-1 min-w-0">
            <p className={noteClass}>{say(set.title)}</p>
            <h2 id="explore-record-title" className="text-base font-extrabold break-words">
              {title || say('Not here any more')}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label={say('Close')} className={iconButton} data-testid="explore-record-close">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        {!row || !parts ? (
          <p className="p-5 text-sm text-fg-muted">{say('This record is no longer on this device.')}</p>
        ) : (
          <div className="p-4 sm:p-5 space-y-6">
            {MARKED_SETS.has(at.set) && <MarkPanel key={`${at.set}-${at.id}`} set={at.set} id={at.id} name={title} changedOn={parts.history[0]?.created_at} />}
            {onPage && (at.set === 'sites' || at.set === 'parties') && (
              <button type="button" onClick={() => onPage({ kind: at.set as PlaceRef['kind'], id: at.id })} className={mainButton} data-testid="explore-page">
                <LayoutDashboard className="w-4 h-4" aria-hidden="true" /> {say(at.set === 'sites' ? 'Open the site page' : 'Open the party page')}
              </button>
            )}
            {onLifecycle && lifeId && (
              <button type="button" onClick={() => onLifecycle(lifeId)} className={plainButton} data-testid="explore-lifecycle">
                <Route className="w-4 h-4" aria-hidden="true" /> {say('See its lifecycle')}
              </button>
            )}
            {onView && parts.jumps.length > 0 && (
              <section aria-label={say('Everything of it, all dates')}>
                <h3 className={`${heading} mb-2`}>{say('Everything of it, all dates')}</h3>
                <div className="flex flex-wrap gap-2">
                  {parts.jumps.map((j) => (
                    <button key={j.label} type="button" onClick={() => onView(j.spec)} className={plainButton}>
                      {say(j.label)} <span className="text-fg-muted tabular-nums">{j.count.toLocaleString('en-IN')}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {COMPARED.has(at.set) && row.po?.length === 1 && <PurchaseCompare explorer={explorer} poId={row.po[0]} />}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-3" data-testid="explore-record-fields">
              {filled.map((f) => (
                <div key={f.id} className={f.long ? 'col-span-2' : 'min-w-0'}>
                  <dt className={noteClass}>{say(f.label)}</dt>
                  <dd className={`text-sm break-words ${f.kind === 'money' || f.kind === 'qty' || f.kind === 'rate' || f.kind === 'number' ? 'font-bold tabular-nums' : 'font-semibold'}`}>
                    {cellSaid(say, row.cells[f.id], f)}
                    {f.kind === 'qty' && row.cells.unit ? ` ${row.cells.unit}` : ''}
                  </dd>
                </div>
              ))}
            </dl>
            {empty.length > 0 && <p className={noteClass}>{say('Not filled in')}: {empty.map((f) => say(f.label)).join(', ')}.</p>}

            {parts.masters.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {parts.masters.map((m) => (
                  <button key={m.set} type="button" onClick={() => onOpen({ set: m.set, id: m.row.id })} className={plainButton}>
                    {say('About {name}', { name: m.label })}
                  </button>
                ))}
              </div>
            )}

            <Files files={parts.files} papers={parts.papers} title={title} />

            {parts.linked.length > 0 && (
              <section aria-label={say('The rest of this purchase')} data-testid="explore-linked">
                <h3 className={`${heading} mb-2`}>{say('The rest of this purchase')}</h3>
                <div className="space-y-4">
                  {parts.linked.map(({ set: id, rows }) => (
                    <div key={id}>
                      <p className={`${noteClass} font-bold`}>{countSaid(say, rows.length, setOf(id).noun)}</p>
                      <ul className="divide-y divide-line-subtle">
                        {rows.slice(0, SHOWN).map((r) => (
                          <li key={r.id}>
                            <button type="button" onClick={() => onOpen({ set: id, id: r.id })} className="w-full text-left py-2 min-h-11 hover:bg-surface-muted rounded-lg px-2 -mx-2" data-testid={`explore-link-${id}`}>
                              <span className="block text-sm font-bold text-teal-700 dark:text-teal-300 break-words">{nameOfRecord(setOf(id), r)}</span>
                              <span className={`${noteClass} block break-words line-clamp-2`}>{glance(setOf(id), r)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {rows.length > SHOWN && <p className={noteClass}>{say('and {n} more', { n: rows.length - SHOWN })}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {parts.history.length > 0 && (
              <section aria-label={say('History')}>
                <h3 className={`${heading} mb-2`}>{say('History')}</h3>
                <ol className="space-y-2">
                  {parts.history.map((a) => (
                    <li key={a.id} className="text-sm">
                      <span className="font-bold">{say(actionWords(a))}</span>
                      {a.to_status && a.from_status !== a.to_status ? `: ${a.from_status ? `${a.from_status} to ` : ''}${a.to_status}` : ''}
                      <span className={`${noteClass} block`}>
                        {formatDateTime(a.created_at)}, {a.actor_name} ({say(ROLE_WORDS[a.actor_role] ?? plainWords(a.actor_role))})
                      </span>
                      {a.comment && <span className="block text-xs">{a.comment}</span>}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {parts.saved.length > 0 && (
              <details className="rounded-xl border border-line" data-testid="explore-saved">
                <summary className="min-h-11 px-3 py-3 text-sm font-extrabold cursor-pointer">{say('Everything saved on this record')}</summary>
                <div className="px-3 pb-3 space-y-4">
                  {parts.saved.map((fields, i) => (
                    <Saved key={i} fields={fields} />
                  ))}
                </div>
              </details>
            )}

            <button type="button" className={`${mainButton} w-full`} onClick={onClose}>
              {say('Back to the list')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Every photo and paper, to open large: the PO's and the challan's own PDF first, drawn when it is opened. */
export function Files({ files, papers = [], title }: { files: readonly { url: string; label: string }[]; papers?: readonly OurPaper[]; title: string }) {
  const { openLightbox } = useLightbox();
  const say = useSay();
  if (files.length + papers.length === 0) return null;
  return (
    <section aria-label={say('Files')}>
      <h3 className={`${heading} mb-2`}>{say('Files')}</h3>
      <ul className="flex flex-wrap gap-3">
        {papers.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => openLightbox({ url: p.make().output('datauristring'), title: `${p.label} ${p.number}` })} aria-label={say('Open {what}', { what: `${say(p.label)} ${p.number}` })} className="w-24 text-left" data-testid="explore-paper">
              <span className="grid place-items-center w-24 h-20 rounded-xl border border-teal-600/50 bg-teal-500/10">
                <FileText className="w-6 h-6 text-teal-700 dark:text-teal-300" aria-hidden="true" />
              </span>
              <span className={`${noteClass} mt-1 block break-words`}>
                <span className="font-bold text-fg">{say(p.label)}</span> {p.number}
              </span>
            </button>
          </li>
        ))}
        {files.map((f, i) => (
          <li key={f.url}>
            <button type="button" onClick={() => openLightbox({ url: f.url, title: `${title}, ${f.label.toLowerCase()}`, files: files.map((x) => ({ url: x.url, name: x.label })) })} className="w-24 text-left" data-testid="explore-file">
              <span className="grid place-items-center w-24 h-20 rounded-xl border border-line bg-surface-muted overflow-hidden">
                {documentKindOf(f.url) === 'image' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt="" loading="lazy" className="w-full h-full object-cover" />
                ) : (
                  <FileText className="w-6 h-6 text-fg-muted" aria-hidden="true" />
                )}
              </span>
              <span className={`${noteClass} mt-1 block break-words`}>
                {f.label}
                {files.length > 1 ? ` ${i + 1}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Saved({ fields }: { fields: SavedField[] }) {
  return (
    <dl className="text-xs space-y-1">
      {fields.map((f, i) =>
        f.inner ? (
          <div key={i}>
            <dt className="font-bold text-fg mt-2">{f.label}</dt>
            <dd className="border-l-2 border-line pl-3">
              <Saved fields={f.inner} />
            </dd>
          </div>
        ) : (
          <div key={i} className="flex flex-wrap gap-x-2">
            <dt className="text-fg-muted">{f.label}</dt>
            <dd className="text-fg break-all min-w-0">{f.value}</dd>
          </div>
        )
      )}
    </dl>
  );
}

