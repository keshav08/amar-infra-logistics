import type { AdvancePaymentRecord, AppSettings, Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, SiteRequirement } from '@/types';
import { formatQty, subtractQty, sumMoney, sumQty } from './amounts';
import type { DashboardData } from './dashboard-rows';
import { isDirectBillPO } from './diesel-po';
import { leftToBill } from './direct-bill';
import { acceptedQty } from './head-office-stock';
import { isAwaitingInvoice, labelSite, outstandingAmountOf, paidAmountOf, poDeliveryMatrix } from './finance';
import { indexBy } from './index-by';
import { advanceLedgerDate } from './payment-ledger';
import { paymentPartsOf } from './payment-parts';
import { poMaterials, purchaseMoney, purchaseTimeline, requirementMaterials, trailOrder, type TrailEvent, type TrailStep } from './purchase-trail';
import { requirementSubject } from './purchase-person';
import { requirementDateOf } from './requirement-date';
import { approvalDateOf, challanDateOf, poDateOf, receivedDateOf } from './step-dates';
import { formatINR, toLocalDateKey } from './utils';
import { referenceWord } from './payment-reference';

/**
 * The whole life of a requirement on one line (Sunny, 25 Dec: "one tab where we can see all the lifecycle of the
 * requirement"): the seven steps it goes through, the day each was done, and the step it stands at now. A requirement
 * with several POs stands at the step of the PO that is furthest behind, so it is finished only when all of it is.
 */

export type LifeStep = 'asked' | 'approved' | 'ordered' | 'sent' | 'received' | 'billed' | 'paid';
export const LIFE_STEPS: { id: LifeStep; label: string; short: string }[] = [
  { id: 'asked', label: 'Requirement', short: 'Asked' },
  { id: 'approved', label: 'Approval', short: 'Approved' },
  { id: 'ordered', label: 'PO', short: 'PO' },
  { id: 'sent', label: 'Challan', short: 'Sent' },
  { id: 'received', label: 'Received', short: 'Received' },
  { id: 'billed', label: 'Bill', short: 'Bill' },
  { id: 'paid', label: 'Payment', short: 'Paid' },
];
const ORDER = LIFE_STEPS.map((s) => s.id);

/** part: some of it is done. skipped: not needed here (diesel has no challan, stock has no bill). failed: refused. */
export type StepState = 'done' | 'part' | 'waiting' | 'later' | 'skipped' | 'failed';

export interface StepInfo {
  state: StepState;
  /** The last day something was done on it. */
  day?: string;
  /** Why it is skipped, or how far it is. */
  note?: string;
}
type Steps = Record<LifeStep, StepInfo>;

/** Where it stands: at a step, finished, or stopped (rejected or cancelled). */
export type LifeAt = LifeStep | 'finished' | 'stopped';

/** The steps a time limit is set for: the first is over the moment the requirement is sent. */
export type TimedStep = Exclude<LifeStep, 'asked'>;
export const TIMED_STEPS = ['approved', 'ordered', 'sent', 'received', 'billed', 'paid'] as const satisfies readonly TimedStep[];
/** Days a step may wait until the Director sets their own. */
export const DEFAULT_STEP_DAYS: Record<TimedStep, number> = { approved: 2, ordered: 2, sent: 5, received: 3, billed: 3, paid: 30 };
export const stepDaysOf = (settings: Pick<AppSettings, 'step_days'>): Record<TimedStep, number> => ({ ...DEFAULT_STEP_DAYS, ...settings.step_days });

/** One finished step of one PO (or of the requirement, for its approval): how long it took and who did it. */
export interface StepSpan {
  step: TimedStep;
  days: number;
  person: string;
  party?: string;
}

export const AT_WORDS: Record<LifeAt, string> = { asked: 'Requirement', approved: 'Approval', ordered: 'PO', sent: 'Challan', received: 'Receipt', billed: 'Bill', paid: 'Payment', finished: 'Finished', stopped: 'Rejected or cancelled' };

export interface LifeRow {
  /** The requirement's id, or the PO's for one raised without a requirement. */
  id: string;
  /** What it is called: the requirement number, or the PO number. */
  number: string;
  requirement?: SiteRequirement;
  pos: PurchaseOrder[];
  siteId: string;
  site: string;
  subject: string;
  materials: string[];
  parties: string[];
  raisedOn: string;
  raisedBy: string;
  neededBy?: string;
  steps: Steps;
  at: LifeAt;
  /** The same in words: "Waiting for the bill". */
  where: string;
  /** The day it began to wait, and the days since. */
  since?: string;
  waited?: number;
  /** Days past the time its step may take. */
  over?: number;
  /** How long each finished step took. */
  spans: StepSpan[];
  /** Days from the day it was asked for to its last payment, or to today. */
  days?: number;
  /** Days past the day it was needed by: still not all received, or received late. */
  lateBy?: number;
  ordered: number;
  received: number;
  billed: number;
  /** On its bills and as advances. */
  paid: number;
  owed: number;
  missing: string[];
}

export type LifeData = Pick<DashboardData, 'requirements' | 'pos' | 'challans' | 'grns' | 'invoices' | 'payments' | 'advances' | 'returns' | 'creditNotes' | 'sites' | 'awaitsOrder'> & { stepDays?: Partial<Record<TimedStep, number>> };

const isOver = (s: StepInfo) => s.state === 'done' || s.state === 'skipped';
const last = (days: (string | undefined)[]) => days.filter((d): d is string => Boolean(d)).sort().at(-1);
const dayOf = (iso: string | undefined) => (iso ? toLocalDateKey(iso) || undefined : undefined);
export const lifeDays = (from: string | undefined, to: string | undefined) => (from && to ? Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)) : undefined);

/** One way the goods come: a PO, or the challans out of Head Office stock. */
interface Branch {
  steps: Pick<Steps, 'ordered' | 'sent' | 'received' | 'billed' | 'paid'>;
  at: LifeAt;
  where: string;
  /** The last thing done on it up to where it stands. */
  since?: string;
  spans: StepSpan[];
}

const FROM_ORDER = ['ordered', 'sent', 'received', 'billed', 'paid'] as const;
type Of<T> = readonly T[];

function branchOfPO(po: PurchaseOrder, of: { challans: Of<Challan>; grns: Of<GoodsReceiptNote>; invoices: Of<Invoice>; payments: Of<PaymentRecord>; advances: Of<AdvancePaymentRecord>; owed: number }): Branch {
  const direct = isDirectBillPO(po, of.challans);
  const challans = of.challans.filter((c) => c.status !== 'Rejected');
  const moving = challans.some((c) => c.status === 'Dispatched');
  const allIn = po.status === 'Received';
  const unapproved = po.status === 'Pending Approval';
  const ordered: StepInfo = { state: unapproved ? 'part' : 'done', day: poDateOf(po) };

  const allSent = challans.length > 0 && poDeliveryMatrix(po, challans, [...of.grns]).every((l) => l.sent >= l.ordered);
  const sent: StepInfo = direct
    ? { state: 'skipped', note: 'Diesel needs no challan' }
    : challans.length
      ? { state: allIn || allSent ? 'done' : 'part', day: last(challans.map(challanDateOf)) }
      : allIn || of.grns.length || po.challan_required === false
        ? { state: 'skipped', note: allIn || of.grns.length ? 'Received without a challan' : 'No challan needed' }
        : { state: unapproved ? 'later' : 'waiting' };

  const received: StepInfo = direct
    ? { state: 'skipped', note: 'Diesel needs no GRN' }
    : allIn
      ? { state: 'done', day: last(of.grns.map(receivedDateOf)) }
      : of.grns.length || po.status === 'Partially Received'
        ? { state: 'part', day: last(of.grns.map(receivedDateOf)) }
        : { state: !unapproved && (moving || sent.state !== 'waiting') ? 'waiting' : 'later' };

  // Goods in with no bill against them yet wait for one; a diesel PO, for a bill of all that was ordered
  const unbilled = direct ? leftToBill(po, of.invoices) > 0 : !allIn || of.payments.some((p) => isAwaitingInvoice(p) && outstandingAmountOf(p) > 0);
  const billed: StepInfo = of.invoices.length
    ? { state: unbilled ? 'part' : 'done', day: last(of.invoices.map((i) => dayOf(i.date) ?? dayOf(i.created_at))) }
    : { state: !unapproved && received.state !== 'later' && received.state !== 'waiting' ? 'waiting' : 'later' };

  const paidParts = of.payments.filter((p) => paidAmountOf(p) > 0);
  const advances = of.advances.filter((a) => a.status === 'Paid');
  const paidDay = last([...paidParts.flatMap((p) => paymentPartsOf(p).map((x) => dayOf(x.date))), ...paidParts.map((p) => dayOf(p.payment_date)), ...advances.map((a) => dayOf(advanceLedgerDate(a)))]);
  const settled = billed.state === 'done' && of.owed === 0 && of.payments.length > 0;
  const paid: StepInfo = settled
    ? { state: 'done', day: paidDay }
    : paidParts.length || advances.length
      ? { state: 'part', day: paidDay, ...(paidParts.length ? {} : { note: 'Advance paid' }) }
      : { state: of.invoices.length ? 'waiting' : 'later' };

  const steps = { ordered, sent, received, billed, paid };
  let at: LifeAt = FROM_ORDER.find((s) => !isOver(steps[s])) ?? 'finished';
  // What was sent and has not arrived is waited for before the rest is sent
  if (at === 'sent' && sent.state === 'part' && moving) at = 'received';
  const where = ((): string => {
    switch (at) {
      case 'ordered': return 'PO waiting for approval';
      case 'sent': return sent.state === 'part' ? 'Rest of the goods still to be sent' : 'Waiting for the goods to be sent';
      case 'received': return moving ? 'On the way to the site' : received.state === 'part' ? 'Rest of the goods still to come' : 'Waiting for the goods';
      case 'billed': return billed.state === 'part' ? 'Waiting for the rest of the bill' : 'Waiting for the bill';
      case 'paid': return paidParts.length || advances.length ? 'Part paid' : 'Bill in, not paid yet';
      default: return 'Finished';
    }
  })();
  // Who did the last of each step
  const latest = <T>(rows: Of<T>, on: (r: T) => string | undefined) => [...rows].sort((a, b) => (on(a) ?? '').localeCompare(on(b) ?? '')).at(-1);
  const people: Record<(typeof FROM_ORDER)[number], string | undefined> = {
    ordered: po.created_by_name,
    sent: latest(challans, challanDateOf)?.created_by_name,
    received: latest(of.grns, receivedDateOf)?.received_by_name,
    billed: latest(of.invoices, (i) => i.created_at)?.uploaded_by_name,
    paid: latest(paidParts, (p) => p.payment_date)?.paid_by,
  };
  return { steps, at, where, since: lastUpTo(steps, at), spans: spansOf(steps, people, po.vendor_name.trim()) };
}
/** From the day of the step before to the day of each finished step; the PO's own wait is counted from the approval. */
function spansOf(steps: Branch['steps'], people: Partial<Record<LifeStep, string>>, party: string): StepSpan[] {
  return FROM_ORDER.slice(1).flatMap((step, i): StepSpan[] => {
    const before = FROM_ORDER.slice(0, i + 1).filter((s) => steps[s].state === 'done').map((s) => steps[s].day).filter(Boolean).at(-1);
    const days = steps[step].state === 'done' ? lifeDays(before, steps[step].day) : undefined;
    return days === undefined ? [] : [{ step: step as TimedStep, days, person: tidyName(people[step]), party }];
  });
}
const tidyName = (name: string | undefined) => name?.replace(/\s+/g, ' ').trim() || 'Not recorded';
/** An advance paid early does not start the wait for the bill, so what is past the step does not count. */
const lastUpTo = (steps: Branch['steps'], at: LifeAt) => last(FROM_ORDER.slice(0, FROM_ORDER.indexOf(at as never) + 1).map((s) => steps[s].day));

function branchOfStock(challans: Of<Challan>): Branch {
  const moving = challans.some((c) => c.status === 'Dispatched');
  const nothing: StepInfo = { state: 'skipped', note: 'From Head Office stock, nothing to pay' };
  const sentOn = last(challans.map(challanDateOf));
  return {
    since: sentOn,
    spans: [],
    steps: {
      ordered: { state: 'skipped', note: 'From Head Office stock' },
      sent: { state: 'done', day: sentOn },
      received: moving ? { state: 'waiting' } : { state: 'done', day: last(challans.map((c) => dayOf(c.received_at))) },
      billed: nothing,
      paid: nothing,
    },
    at: moving ? 'received' : 'finished',
    where: moving ? 'On the way to the site' : 'Finished',
  };
}

/** Several POs as one step: done when all are, part done when any is. */
function together(infos: StepInfo[]): StepInfo {
  if (infos.length === 1) return infos[0];
  const has = (s: StepState) => infos.some((i) => i.state === s);
  const day = last(infos.map((i) => i.day));
  if (infos.every((i) => i.state === 'skipped')) return infos[0];
  if (infos.every(isOver)) return { state: 'done', day };
  if (has('part') || has('done')) return { state: 'part', day };
  return { state: has('waiting') ? 'waiting' : 'later' };
}

const LATER: Branch['steps'] = { ordered: { state: 'later' }, sent: { state: 'later' }, received: { state: 'later' }, billed: { state: 'later' }, paid: { state: 'later' } };
const allSkipped = (note: string): Branch['steps'] => ({ ordered: { state: 'skipped', note }, sent: { state: 'skipped', note }, received: { state: 'skipped', note }, billed: { state: 'skipped', note }, paid: { state: 'skipped', note } });

/** Every requirement, then every PO raised without one, each with where it stands. Newest first. */
export function lifeRows(data: LifeData, today: string): LifeRow[] {
  const byPO = <T extends { po_id: string }>(rows: Of<T>) => indexBy(rows, (r) => r.po_id);
  const [grns, invoices, payments] = [byPO(data.grns), byPO(data.invoices), byPO(data.payments)];
  const advances = indexBy(data.advances.filter((a) => a.po_id), (a) => a.po_id!);
  const challans = byPO(data.challans.filter((c) => !c.stock_issue));
  // A record of the 17 Dec interim build names several POs
  const several = { challans: data.challans.filter((c) => c.po_ids?.length), invoices: data.invoices.filter((i) => i.po_ids?.length) };
  const withSeveral = <T extends { po_ids?: string[] }>(own: T[] | undefined, more: T[], id: string) => [...new Set([...(own ?? []), ...more.filter((r) => r.po_ids!.includes(id))])];
  const stock = indexBy(data.challans.filter((c) => c.stock_issue && c.requirement_id && c.status !== 'Rejected'), (c) => c.requirement_id!);
  const moneyOf = purchaseMoney(data as Parameters<typeof purchaseMoney>[0]);

  // A PO names its requirement; on older records the requirement names its POs
  const requirementIds = new Set(data.requirements.map((r) => r.id));
  const owner = new Map(data.pos.filter((p) => p.requirement_id && requirementIds.has(p.requirement_id)).map((p) => [p.id, p.requirement_id]));
  for (const r of data.requirements) for (const id of [r.po_id, ...(r.po_ids ?? [])]) if (id && !owner.has(id)) owner.set(id, r.id);
  const posOf = indexBy(data.pos.filter((p) => owner.has(p.id)), (p) => owner.get(p.id)!);

  const build = (req: SiteRequirement | undefined, all: PurchaseOrder[]): LifeRow => {
    const pos = [...all].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const live = pos.filter((p) => p.status !== 'Cancelled');
    const money = pos.map(moneyOf);
    const sum = (f: (m: ReturnType<typeof moneyOf>) => number) => sumMoney(money.map(f));
    const branches = live.map((po) => {
      const m = money[pos.indexOf(po)];
      return branchOfPO(po, { challans: withSeveral(challans.get(po.id), several.challans, po.id), grns: grns.get(po.id) ?? [], invoices: withSeveral(invoices.get(po.id), several.invoices, po.id), payments: payments.get(po.id) ?? [], advances: advances.get(po.id) ?? [], owed: m.outstanding });
    });
    const fromStock = req ? (stock.get(req.id) ?? []) : [];
    if (fromStock.length) branches.push(branchOfStock(fromStock));

    const first = pos[0];
    const raisedOn = req ? requirementDateOf(req) : poDateOf(first);
    const asked: StepInfo = req ? { state: req.status === 'Draft' ? 'waiting' : 'done', day: raisedOn } : { state: 'skipped', note: 'Raised without a requirement' };
    let approved: StepInfo = req ? { state: 'done', day: req.reviewed_at || req.approval_date ? approvalDateOf(req) : undefined } : { state: 'skipped', note: 'Raised without a requirement' };
    let rest = LATER;
    let at: LifeAt;
    let where: string;
    let began: string | undefined;

    if (branches.length) {
      rest = Object.fromEntries(FROM_ORDER.map((s) => [s, together(branches.map((b) => b.steps[s]))])) as Branch['steps'];
      const behind = [...branches].sort((a, b) => FROM_ORDER.indexOf(a.at as never) - FROM_ORDER.indexOf(b.at as never)).find((b) => b.at !== 'finished');
      at = behind?.at ?? 'finished';
      where = behind?.where ?? 'Finished';
      began = behind?.since;
      // An older requirement may not name the PO that names it
      if (req && !req.served_complete_at && at !== 'ordered' && data.awaitsOrder({ ...req, po_id: req.po_id ?? live[0]?.id })) {
        at = 'ordered';
        where = 'The rest still to be ordered';
        began = rest.ordered.day;
        rest = { ...rest, ordered: { state: 'part', day: rest.ordered.day } };
      }
    } else if (!req) {
      rest = { ...LATER, ordered: { state: 'failed', day: poDateOf(first), note: 'Cancelled' } };
      [at, where] = ['stopped', 'PO cancelled'];
    } else if (req.status === 'Draft') {
      approved = { state: 'later' };
      [at, where] = ['asked', 'Draft, not sent yet'];
    } else if (req.status === 'Rejected') {
      approved = { state: 'failed', day: approved.day, note: 'Rejected' };
      [at, where] = ['stopped', 'Rejected'];
    } else if (req.status !== 'Approved') {
      approved = { state: 'waiting', ...(req.status === 'Query' ? { note: 'Query raised' } : {}) };
      [at, where] = ['approved', req.status === 'Query' ? 'Query waiting for an answer' : 'Waiting for approval'];
    } else if (req.served_complete_at) {
      rest = allSkipped('Marked complete without a PO');
      [at, where] = ['finished', 'Marked complete'];
    } else {
      rest = { ...LATER, ordered: { state: 'waiting' } };
      [at, where] = ['ordered', pos.length ? 'PO cancelled, a new one is needed' : 'Waiting for a PO'];
    }

    const steps: Steps = { asked, approved, ...rest };
    const lastDay = last(ORDER.map((s) => steps[s].day));
    const index = ORDER.indexOf(at as LifeStep);
    const since = index < 0 ? undefined : began ?? last(ORDER.slice(0, index + 1).map((s) => steps[s].day)) ?? raisedOn;
    const neededBy = dayOf(req?.required_by_date ?? first?.delivery_date);
    const arrived = steps.received.state === 'done' ? steps.received.day : steps.received.state === 'skipped' || at === 'stopped' || at === 'finished' ? neededBy : today;
    const late = neededBy ? lifeDays(neededBy, arrived) : undefined;
    const waited = lifeDays(since, today);
    const limit = data.stepDays?.[at as TimedStep];
    const over = limit && waited !== undefined && waited > limit ? waited - limit : undefined;
    const toApprove = asked.state === 'done' && approved.state === 'done' ? lifeDays(asked.day, approved.day) : undefined;
    const spans: StepSpan[] = [
      ...(req && toApprove !== undefined ? [{ step: 'approved' as const, days: toApprove, person: tidyName(req.reviewed_by) }] : []),
      ...branches.flatMap((b, i) => {
        const po: PurchaseOrder | undefined = live[i];
        const toOrder = po && req && b.steps.ordered.state === 'done' && approved.state === 'done' ? lifeDays(approved.day, b.steps.ordered.day) : undefined;
        return [...(toOrder === undefined ? [] : [{ step: 'ordered' as const, days: toOrder, person: tidyName(po.created_by_name), party: po.vendor_name.trim() }]), ...b.spans];
      }),
    ];
    return {
      id: req?.id ?? first.id,
      number: req?.id ?? first.po_number,
      ...(req ? { requirement: req } : {}),
      pos,
      siteId: req?.site_id ?? first.site_id,
      site: labelSite(req?.site_id ?? first.site_id, data.sites, req?.site_name ?? first.site_name).siteName,
      subject: req ? requirementSubject(req) : poMaterials(first).join(', '),
      materials: req ? requirementMaterials(req) : poMaterials(first),
      parties: [...new Set((live.length ? live : pos).map((p) => p.vendor_name.trim()))],
      raisedOn,
      raisedBy: req?.requested_by_name ?? first.created_by_name,
      neededBy,
      steps, at, where, since,
      waited,
      ...(over ? { over } : {}),
      spans,
      days: lifeDays(raisedOn, index < 0 ? lastDay : today),
      ...(late ? { lateBy: late } : {}),
      ordered: sum((m) => m.ordered), received: sum((m) => m.received), billed: sum((m) => m.invoiced), paid: sumMoney([sum((m) => m.paid), ...live.flatMap((p) => (advances.get(p.id) ?? []).filter((a) => a.status === 'Paid').map((a) => a.amount))]), owed: sum((m) => m.outstanding),
      missing: money.flatMap((m) => m.missingDocs),
    };
  };
  return [...data.requirements.map((r) => build(r, posOf.get(r.id) ?? [])), ...data.pos.filter((p) => !owner.has(p.id)).map((p) => build(undefined, [p]))].sort((a, b) => b.raisedOn.localeCompare(a.raisedOn) || b.number.localeCompare(a.number, undefined, { numeric: true }));
}

/** Asked for or ordered in these dates; the rest of those still going on are apart, for the "still open" tick. */
export function lifeInDates(rows: Of<LifeRow>, { from, to }: { from: string; to: string }): { inDates: LifeRow[]; openBefore: LifeRow[] } {
  const inside = (d: string) => d >= from && d <= to;
  const inDates: LifeRow[] = [];
  const openBefore: LifeRow[] = [];
  for (const r of rows) {
    if (inside(r.raisedOn) || r.pos.some((p) => p.status !== 'Cancelled' && inside(poDateOf(p)))) inDates.push(r);
    else if (r.at !== 'finished' && r.at !== 'stopped') openBefore.push(r);
  }
  return { inDates, openBefore };
}

/* ---------- one requirement in full ---------- */

const STEP_OF: Record<TrailStep, LifeStep> = { requirement: 'asked', approval: 'approved', po: 'ordered', challan: 'sent', grn: 'received', return: 'received', invoice: 'billed', payment: 'paid' };

/** Everything that happened on it, by step, oldest first: the purchase's trail, with its advances. One PO alone when named. */
export function lifeEvents(row: Pick<LifeRow, 'requirement' | 'pos'>, data: LifeData, poId?: string): Record<LifeStep, TrailEvent[]> {
  const pos = poId ? row.pos.filter((p) => p.id === poId) : row.pos;
  const ids = new Set(pos.map((p) => p.id));
  const advances = data.advances.filter((a) => a.po_id && ids.has(a.po_id)).flatMap((a): TrailEvent[] => {
    const ref = a.po_number;
    return [
      ...(a.approved_at && a.status !== 'Rejected' ? [{ step: 'payment' as const, title: 'Advance approved', at: a.approved_at, by: a.approved_by_name, detail: formatINR(a.amount), ref }] : []),
      ...(a.status === 'Rejected' && a.rejected_at ? [{ step: 'payment' as const, title: 'Advance refused', at: a.rejected_at, by: a.rejected_by_name, detail: a.rejected_reason ?? '', ref, failed: true }] : []),
      ...(a.status === 'Paid' ? [{ step: 'payment' as const, title: 'Advance paid', at: a.paid_on || a.paid_at || a.created_at, by: a.paid_by, detail: `${formatINR(a.amount)}${a.utr_reference ? `, ${referenceWord(a.payment_mode)} ${a.utr_reference}` : ''}`, ref }] : []),
    ];
  });
  const found = Object.fromEntries(ORDER.map((s) => [s, []])) as unknown as Record<LifeStep, TrailEvent[]>;
  for (const e of [...purchaseTimeline({ requirement: row.requirement, pos }, data as Parameters<typeof purchaseTimeline>[1]), ...advances].sort(trailOrder)) found[e.title === 'Marked complete' ? 'ordered' : STEP_OF[e.step]].push(e);
  return found;
}

export interface LifeItem {
  item: string;
  unit: string;
  asked?: number;
  ordered: number;
  sent: number;
  received: number;
  /** Of what was ordered, or asked for where nothing was, still to come. */
  left: number;
}

/** Item by item: asked for, ordered, sent and received. An item typed under another name on the PO is a line of its own. */
export function lifeItems(row: Pick<LifeRow, 'requirement' | 'pos'>, data: LifeData, poId?: string): LifeItem[] {
  const lines = new Map<string, LifeItem>();
  const lineOf = (item: string, unit: string | undefined) => {
    const key = item.trim().toLowerCase().replace(/\s+/g, ' ');
    // Stock challans do not always say the unit: then it is the item's own line
    const at = [...lines.keys()].find((k) => k === `${key}|${(unit ?? '').toLowerCase()}` || (!unit && k.startsWith(`${key}|`))) ?? `${key}|${(unit ?? '').toLowerCase()}`;
    if (!lines.has(at)) lines.set(at, { item: item.trim(), unit: unit ?? '', ordered: 0, sent: 0, received: 0, left: 0 });
    return lines.get(at)!;
  };
  const req = row.requirement;
  if (!poId) for (const l of req?.items?.length ? req.items : req?.item_details ? [req.item_details] : []) {
    if (!l.item_name?.trim()) continue;
    const line = lineOf(l.item_name, l.unit);
    line.asked = sumQty([line.asked ?? 0, l.quantity]);
  }
  for (const po of row.pos.filter((p) => p.status !== 'Cancelled' && (!poId || p.id === poId))) {
    const challans = data.challans.filter((c) => c.po_id === po.id || c.po_ids?.includes(po.id));
    for (const m of poDeliveryMatrix(po, challans, data.grns.filter((g) => g.po_id === po.id))) {
      const line = lineOf(m.itemName, m.unit);
      line.ordered = sumQty([line.ordered, m.ordered]);
      line.sent = sumQty([line.sent, m.sent]);
      line.received = sumQty([line.received, m.received]);
      line.left = sumQty([line.left, isDirectBillPO(po, challans) || po.status === 'Received' ? 0 : Math.max(0, subtractQty(m.ordered, sumQty([m.received, m.closedShort])))]);
    }
  }
  if (req && !poId) for (const c of data.challans.filter((x) => x.stock_issue && x.requirement_id === req.id && x.status !== 'Rejected')) for (const l of c.lines) {
    const line = lineOf(l.item_name, l.unit);
    line.sent = sumQty([line.sent, l.qty_sent_site]);
    if (c.status !== 'Dispatched') line.received = sumQty([line.received, acceptedQty(c, l)]);
  }
  const over = req?.status === 'Rejected' || Boolean(req?.served_complete_at);
  return [...lines.values()].map((l) => (l.ordered === 0 && l.asked && !over ? { ...l, left: Math.max(0, subtractQty(l.asked, l.received)) } : l));
}

/** "20 Bags", or a dash where there is none. */
export const qtyText = (n: number | undefined, unit: string) => (n ? `${formatQty(n)} ${unit}`.trim() : '–');
