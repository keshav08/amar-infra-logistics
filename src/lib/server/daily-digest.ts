import { getNeonSql } from '@/lib/neon-postgres';
import { headOfficeStock } from '@/lib/head-office-stock';
import { awaitsOrder } from '@/lib/stock-issue';
import { isTDRequirement } from '@/lib/transport-dept';
import { digestMessage, indiaDayKey, stuckWork, type StuckLine } from '@/lib/stuck-work';
import { APP_SETTINGS_ID } from '@/lib/requirement-date';
import { sendPushForNotifications } from './push-sender';
import type {
  AdvancePaymentRecord,
  AppSettings,
  Challan,
  GoodsReceiptNote,
  Invoice,
  NotificationRecord,
  PaymentRecord,
  PurchaseOrder,
  SiteMaster,
  SiteRequirement,
  StockLedgerEntry,
  UserProfile,
  VendorMaster,
} from '@/types';

/**
 * The daily alert of stuck work (enhancement 2, 15 Dec). The app has no scheduler, so the first sync after 8 AM India
 * time each day sends it: one row per day in siteprocure_daily_runs makes sure only one request does, however many
 * phones sync at once. The Director gets every line; the purchase team gets the lines they act on (approved
 * requirements with no PO, late deliveries, low stock). Each is a notice in the bell and a push alert. From 6 PM a
 * second, end-of-day report repeats what is pending on invoices and payments (Karan, 8 Dec voice note).
 */

/** India time from which the day's alert goes. */
export const DIGEST_HOUR_IST = 8;
/** India time from which the end-of-day report of invoices and payments goes (Karan, 8 Dec voice note). */
export const EVENING_HOUR_IST = 18;
/** The lines the end-of-day report carries: invoices still to come in, bills to approve, overdue and due bills. */
export const EVENING_LINE_IDS: readonly StuckLine['id'][] = ['invoices_not_uploaded', 'bills_to_approve', 'bills_overdue', 'bills_due_week'];

const DAILY_RUNS_DDL = `
CREATE TABLE IF NOT EXISTS public.siteprocure_daily_runs (
  run_key TEXT PRIMARY KEY,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);
`;

const NOTIFICATIONS = 'siteprocure_app_notifications';

/** The last day this server instance saw the alert claimed, so later syncs that day ask the database nothing. */
let settledDay: string | null = null;

/** India's hour (0-23) now. */
export function indiaHour(now: Date = new Date()): number {
  return new Date(now.getTime() + 330 * 60_000).getUTCHours();
}

/** The day's notices: one for the Director(s), one for the purchase team; none for an audience with nothing stuck. */
export function digestNotices(lines: readonly StuckLine[], day: string, nowIso: string): NotificationRecord[] {
  const notices: NotificationRecord[] = [];
  const director = digestMessage(lines, 'all');
  if (director) {
    notices.push({
      id: `daily-summary-${day}-director`,
      type: 'DAILY_SUMMARY',
      title: 'Good morning: work waiting today',
      message: director,
      targetRoles: ['director'],
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  const purchase = digestMessage(lines, 'purchase');
  if (purchase) {
    notices.push({
      id: `daily-summary-${day}-purchase`,
      type: 'DAILY_SUMMARY',
      title: 'Good morning: purchase work waiting',
      message: purchase,
      targetRoles: ['purchase_head', 'purchaser'],
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  return notices;
}

/** The end-of-day notices: invoices and payments still pending, for the Director and the purchase team. */
export function eveningNotices(lines: readonly StuckLine[], day: string, nowIso: string): NotificationRecord[] {
  const money = lines.filter((l) => EVENING_LINE_IDS.includes(l.id));
  return digestNotices(money, day, nowIso).map((n) => ({
    ...n,
    id: n.id.replace('daily-summary-', 'evening-summary-'),
    title: n.targetRoles?.includes('director') ? 'End of day: invoices and payments pending' : 'End of day: invoices pending',
  }));
}

type Sql = ReturnType<typeof getNeonSql>;

async function load<T>(sql: Sql, collection: string): Promise<T[]> {
  const rows = (await sql`SELECT payload FROM public.siteprocure_entities WHERE collection = ${collection}`) as Array<{ payload: T }>;
  // A deleted entry stays in the table marked deleted_at: the summary must not count it (QA 1812)
  return rows.map((r) => r.payload).filter((p) => !(p as { deleted_at?: string }).deleted_at);
}

/** Works out today's stuck work from the database. */
export async function stuckWorkFromDb(sql: Sql, day: string): Promise<StuckLine[]> {
  const [requirements, pos, payments, advances, vendors, users, sites, grns, challans, stock, settings, invoices] = await Promise.all([
    load<SiteRequirement>(sql, 'siteprocure_requirements'),
    load<PurchaseOrder>(sql, 'siteprocure_pos'),
    load<PaymentRecord>(sql, 'siteprocure_payments'),
    load<AdvancePaymentRecord>(sql, 'siteprocure_advance'),
    load<VendorMaster>(sql, 'siteprocure_vendors'),
    load<UserProfile>(sql, 'siteprocure_users'),
    load<SiteMaster>(sql, 'siteprocure_sites'),
    load<GoodsReceiptNote>(sql, 'siteprocure_grns'),
    load<Challan>(sql, 'siteprocure_challans'),
    load<StockLedgerEntry>(sql, 'siteprocure_stock'),
    load<AppSettings>(sql, 'siteprocure_settings'),
    load<Invoice>(sql, 'siteprocure_invoices'),
  ]);
  const appSettings = settings.find((s) => s.id === APP_SETTINGS_ID);
  const aliases = appSettings?.stock_item_aliases ?? {};
  const levels = appSettings?.stock_min_levels ?? {};
  let lowStockCount = 0;
  if (Object.keys(levels).length > 0) {
    const items = headOfficeStock({ sites, grns, pos, challans, stock, aliases });
    // Low as the Stock page counts it (stock-view's isLow, kept here so the server does not load the PDF writer)
    lowStockCount = items.filter((i) => {
      const min = levels[i.key] ?? levels[i.nameKey] ?? 0;
      return min > 0 && i.inHand <= min + 1e-9;
    }).length;
  }
  return stuckWork(
    {
      requirements,
      pos,
      payments,
      challans,
      invoices,
      advances,
      vendors,
      awaitsOrder: (req) => awaitsOrder(req, isTDRequirement(req, users, sites), { challans, pos }, aliases),
      lowStockCount,
    },
    day
  );
}

/**
 * Sends today's alert if it is past 8 AM in India and no request has sent it yet. Never throws: a sync must not fail
 * because the alert did. Returns the notices sent (none most of the time).
 */
export async function maybeSendDailyDigest(sql: Sql, now: Date = new Date()): Promise<NotificationRecord[]> {
  try {
    const hour = indiaHour(now);
    if (hour < DIGEST_HOUR_IST) return [];
    const day = indiaDayKey(now);
    const due = hour >= EVENING_HOUR_IST ? `${day}-evening` : day;
    if (settledDay === due) return [];
    await sql.query(DAILY_RUNS_DDL);
    const runs: { key: string; notices: (lines: StuckLine[]) => NotificationRecord[] }[] = [
      { key: `digest-${day}`, notices: (lines) => digestNotices(lines, day, now.toISOString()) },
    ];
    if (hour >= EVENING_HOUR_IST) runs.push({ key: `evening-${day}`, notices: (lines) => eveningNotices(lines, day, now.toISOString()) });
    const sent: NotificationRecord[] = [];
    let lines: StuckLine[] | null = null;
    for (const run of runs) {
      const claimed = (await sql`
        INSERT INTO public.siteprocure_daily_runs (run_key) VALUES (${run.key})
        ON CONFLICT (run_key) DO NOTHING
        RETURNING run_key
      `) as Array<{ run_key: string }>;
      if (claimed.length === 0) continue;
      lines ??= await stuckWorkFromDb(sql, day);
      const notices = run.notices(lines);
      for (const n of notices) {
        await sql`
          INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
          VALUES (${NOTIFICATIONS}, ${n.id}, ${null}, ${JSON.stringify(n)}::jsonb, NOW())
          ON CONFLICT (collection, record_id) DO NOTHING
        `;
      }
      sent.push(...notices);
    }
    settledDay = due;
    if (sent.length) await sendPushForNotifications(sent, 'system');
    return sent;
  } catch (error) {
    console.error('[daily-digest]', error instanceof Error ? error.message : error);
    return [];
  }
}
