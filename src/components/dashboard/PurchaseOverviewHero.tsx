'use client';

import React from 'react';
import { formatDate, formatINR } from '@/lib/utils';

/*
 * The Director's first read of the period, drawn as a stretch of road.
 * The full length is everything committed on purchase orders. The part
 * already received is laid asphalt with a centre line; the rest is the
 * aggregate base still waiting for material. The rail underneath is what
 * has been paid. One picture answers "how far along is our money?".
 */

interface PendingCounts {
  payments: number;
  pos: number;
  /** Advances on POs asked for by the purchase team, approved on the PO. */
  advances: number;
  users: number;
  sites: number;
}

interface PurchaseOverviewHeroProps {
  periodLabel: string;
  rangeFrom: string;
  rangeTo: string;
  committed: number;
  received: number;
  paid: number;
  owedToCreditors: number;
  /** Received at site with the vendor's invoice still to come: not owed to creditors until it is in. */
  awaitingInvoice: { count: number; value: number };
  poCount: number;
  siteCount: number;
  linesAwaitingChallan: number;
  pending: PendingCounts;
  /** A view-only login (Sunny, 23 Dec) sees what waits, but it is not theirs to approve, and it has no Users tab. */
  viewOnly?: boolean;
  approvalsOpen: boolean;
  trackingOpen: boolean;
  onOpenReceipts: () => void;
  onOpenPayments: () => void;
  onOpenPOs: () => void;
  onOpenUsers: () => void;
  onOpenSites: () => void;
  onOpenCreditors: () => void;
  onOpenInvoices: () => void;
  onToggleApprovals: () => void;
  onToggleTracking: () => void;
}

const pct = (part: number, whole: number) =>
  whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// One dash + gap per tile; `round` repeat fits whole tiles so the line never ends in a stub.
const LANE_MARK: React.CSSProperties = {
  backgroundImage: 'linear-gradient(90deg, var(--road-mark) 0 56%, transparent 56% 100%)',
  backgroundSize: '32px 100%',
  backgroundRepeat: 'round',
};
const BASE_HATCH =
  'repeating-linear-gradient(135deg, var(--road-base-hatch) 0 2px, transparent 2px 7px)';

function LaidSwatch() {
  return (
    <span aria-hidden="true" className="relative inline-block w-7 h-3.5 rounded-[3px] bg-road-laid shrink-0">
      <span
        className="absolute left-1 right-1 top-1/2 -translate-y-1/2 h-0.5"
        style={{ backgroundImage: 'repeating-linear-gradient(90deg, var(--road-mark) 0 5px, transparent 5px 8px)' }}
      />
    </span>
  );
}

function RailSwatch() {
  return <span aria-hidden="true" className="inline-block w-7 h-1.5 rounded-full bg-primary shrink-0" />;
}

function BaseSwatch() {
  return (
    <span
      aria-hidden="true"
      className="inline-block w-7 h-3.5 rounded-[3px] bg-road-base shrink-0"
      style={{ backgroundImage: BASE_HATCH }}
    />
  );
}

function LegendItem({
  swatch,
  value,
  caption,
  onClick,
  expanded,
}: {
  swatch: React.ReactNode;
  value: string;
  caption: string;
  onClick: () => void;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className="group flex items-start gap-3 text-left rounded-lg -mx-2 px-2 py-2 hover:bg-surface-muted transition-colors"
    >
      <span className="pt-1.5">{swatch}</span>
      <span className="min-w-0">
        <span className="block text-base font-bold text-fg tabular-nums group-hover:underline underline-offset-4 decoration-line">
          {value}
        </span>
        <span className="block text-sm text-fg-muted">{caption}</span>
      </span>
    </button>
  );
}

function ActionChip({ children, onClick, tone = 'plain' }: { children: React.ReactNode; onClick: () => void; tone?: 'plain' | 'lane' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-9 px-3 rounded-lg text-sm font-semibold transition-colors ${
        tone === 'lane'
          ? 'bg-lane text-on-lane hover:brightness-95'
          : 'bg-surface-muted text-fg border border-line hover:border-fg-muted'
      }`}
    >
      {children}
    </button>
  );
}

export function PurchaseOverviewHero(props: PurchaseOverviewHeroProps) {
  const {
    periodLabel,
    rangeFrom,
    rangeTo,
    committed,
    received,
    paid,
    owedToCreditors,
    awaitingInvoice,
    poCount,
    siteCount,
    linesAwaitingChallan,
    pending,
  } = props;

  const receivedPct = pct(received, committed);
  const paidPct = pct(paid, committed);
  const paidOfReceivedPct = Math.round(pct(paid, received));
  const yetToArrive = Math.max(0, committed - received);
  const totalPending = pending.payments + pending.pos + pending.advances + pending.users + pending.sites;

  return (
    <section aria-labelledby="purchases-heading" className="bg-surface border border-line rounded-2xl shadow-card">
      <div className="p-5 sm:p-7">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h1 id="purchases-heading" className="text-lg font-bold text-fg">
            Purchases
          </h1>
          <p className="text-sm text-fg-muted tabular-nums" title={periodLabel}>
            {formatDate(rangeFrom)} to {formatDate(rangeTo)}
          </p>
        </div>

        <p className="mt-5 sm:mt-6 text-fg">
          <span className="block text-4xl sm:text-5xl font-extrabold tracking-tight tabular-nums leading-none">
            {formatINR(committed, true)}
          </span>
          <span className="block mt-2 text-base text-fg-muted">
            committed on {plural(poCount, 'purchase order', 'purchase orders')} across{' '}
            {plural(siteCount, 'site', 'sites')}
          </span>
        </p>

        {/* The road: full length = committed. */}
        <div className="mt-6">
          <div
            role="img"
            aria-label={`${formatINR(received, true)} of ${formatINR(committed, true)} received, ${formatINR(paid, true)} paid`}
            className="relative h-10 sm:h-12 rounded-[4px] overflow-hidden bg-road-base"
            style={{ backgroundImage: BASE_HATCH }}
          >
            {receivedPct > 0 && (
              <div
                className="absolute inset-y-0 left-0 bg-road-laid origin-left animate-road-lay"
                style={{ width: `${receivedPct}%` }}
              >
                <div className="absolute left-3 right-3 top-1/2 -translate-y-1/2 h-[3px]" style={LANE_MARK} />
              </div>
            )}
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-line-subtle overflow-hidden" aria-hidden="true">
            <div className="h-full rounded-full bg-primary" style={{ width: `${paidPct}%` }} />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-1">
          <LegendItem
            swatch={<LaidSwatch />}
            value={`${formatINR(received, true)} received`}
            caption={`${Math.round(receivedPct)}% of what was ordered`}
            onClick={props.onOpenReceipts}
          />
          <LegendItem
            swatch={<RailSwatch />}
            value={`${formatINR(paid, true)} paid`}
            caption={`${paidOfReceivedPct}% of what was received`}
            onClick={props.onOpenPayments}
          />
          <LegendItem
            swatch={<BaseSwatch />}
            value={`${formatINR(yetToArrive, true)} yet to arrive`}
            caption={
              linesAwaitingChallan > 0
                ? `${plural(linesAwaitingChallan, 'line', 'lines')} waiting on a challan`
                : 'Every line has a challan'
            }
            onClick={props.onToggleTracking}
            expanded={props.trackingOpen}
          />
        </div>
      </div>

      {/* What needs the Director now. */}
      <div className="border-t border-line grid grid-cols-1 lg:grid-cols-2 lg:divide-x divide-line">
        <div className="p-5 sm:px-7 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-fg-muted">Owed to creditors</p>
            <p
              data-testid="creditors-total"
              data-value={owedToCreditors}
              className={`text-2xl font-extrabold tabular-nums ${owedToCreditors > 0 ? 'text-lane-fg' : 'text-fg'}`}
            >
              {formatINR(owedToCreditors, true)}
            </p>
            {awaitingInvoice.count > 0 && (
              <button
                type="button"
                onClick={props.onOpenInvoices}
                data-testid="awaiting-invoice"
                data-count={awaitingInvoice.count}
                className="mt-1 text-sm text-fg-muted text-left underline decoration-line underline-offset-4 hover:text-fg"
              >
                Awaiting the vendor&apos;s invoice: {plural(awaitingInvoice.count, 'PO', 'POs')}, {formatINR(awaitingInvoice.value, true)}
              </button>
            )}
          </div>
          <ActionChip onClick={props.onOpenCreditors}>Open creditor ledger</ActionChip>
        </div>

        <div className="p-5 sm:px-7 flex flex-wrap items-center justify-between gap-3 border-t lg:border-t-0 border-line">
          <div>
            <p className="text-sm text-fg-muted">{props.viewOnly ? 'Waiting for approval' : 'Waiting for your approval'}</p>
            <p className={`text-2xl font-extrabold tabular-nums ${totalPending > 0 ? 'text-lane-fg' : 'text-fg'}`}>
              {totalPending > 0 ? totalPending : 'Nothing'}
            </p>
          </div>
          {totalPending > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {pending.payments > 0 && (
                <ActionChip tone="lane" onClick={props.onOpenPayments}>
                  {plural(pending.payments, 'payment', 'payments')}
                </ActionChip>
              )}
              {pending.pos > 0 && (
                <ActionChip tone="lane" onClick={props.onOpenPOs}>
                  {plural(pending.pos, 'PO', 'POs')}
                </ActionChip>
              )}
              {pending.advances > 0 && (
                <ActionChip tone="lane" onClick={props.onOpenPOs}>
                  {plural(pending.advances, 'advance', 'advances')}
                </ActionChip>
              )}
              {pending.users > 0 && !props.viewOnly && (
                <ActionChip tone="lane" onClick={props.onOpenUsers}>
                  {plural(pending.users, 'new user', 'new users')}
                </ActionChip>
              )}
              {pending.sites > 0 && (
                <ActionChip tone="lane" onClick={props.onOpenSites}>
                  {plural(pending.sites, 'new site', 'new sites')}
                </ActionChip>
              )}
              <ActionChip onClick={props.onToggleApprovals}>
                {props.approvalsOpen ? 'Hide list' : 'Show list'}
              </ActionChip>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
