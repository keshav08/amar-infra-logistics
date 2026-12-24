import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getNeonSql } from '@/lib/neon-postgres';
import { buildReceiptPayment } from '@/lib/receipt-payment';
import {
  C,
  SYNCED_COLLECTIONS,
  addsMoney,
  authorizeWrite,
  engineerSites,
  filterForRead,
  recordSites,
  storable,
  type DeleteContext,
  type ReadRow,
  type WriteItem,
} from '@/lib/server/access-policy';
import { DELETABLE_COLLECTION, entryCreatorId, type DeletableKind } from '@/lib/entry-delete';
import { grnVerifierIds, keptVerifications, paymentVerifyHold } from '@/lib/grn-verify';
import { APP_SETTINGS_ID } from '@/lib/requirement-date';
import { STOCK_COUNT_CATEGORY } from '@/lib/head-office-stock';
import { mergedChallanRefusals, refusalsForGroup } from '@/lib/challan-group';
import { jsonError, requireUser, serverError } from '@/lib/server/request-auth';
import { FILE_ROUTE_PREFIX } from '@/lib/server/upload-policy';
import type { PublicUser } from '@/lib/server/login';
import { sendPushForNotifications } from '@/lib/server/push-sender';
import { maybeSendDailyDigest } from '@/lib/server/daily-digest';
import { recordKey, waitingOn } from '@/lib/waits-for';
import { receiptPOCheck } from '@/lib/server/receipt-po-check';
import type { GoodsReceiptNote, Invoice, NotificationRecord, PaymentRecord, PurchaseOrder, PurchaseReturn, VendorMaster } from '@/types';
import { freePONumber, highestRecordNumbers, NUMBERED_COLLECTIONS } from '@/lib/record-numbers';
import { deleteStockRefusals, isNewOpeningStock, isNewStockChallan, openingRefusals, stockRefusals, type DeletingRecord, type StockRecords } from '@/lib/server/stock-check';
import type { AppSettings, Challan, StockLedgerEntry } from '@/types';

type Rec = Record<string, unknown> & { id?: unknown };

/** Largest sync request: 100 records, some carrying photos taken offline. */
const MAX_SYNC_REQUEST_BYTES = 20 * 1024 * 1024;

const ENTITY_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS public.siteprocure_entities (
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  site_id TEXT,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  PRIMARY KEY (collection, record_id)
);
`;

let tableReady: Promise<unknown> | null = null;
async function db() {
  const sql = getNeonSql();
  tableReady ??= sql.query(ENTITY_TABLE_DDL).catch((error) => {
    tableReady = null;
    throw error;
  });
  await tableReady;
  return sql;
}

/** Links saved before files moved behind sign-in pointed at the bucket directly; they now go through the file route. */
function withFileRouteLinks<T>(value: T): T {
  const endpoint = (process.env.AWS_ENDPOINT_URL_S3 || '').replace(/\/+$/, '');
  if (!endpoint) return value;
  const json = JSON.stringify(value);
  const bucketPrefix = `${endpoint}/assets/`;
  if (!json.includes(bucketPrefix)) return value;
  return JSON.parse(json.split(bucketPrefix).join(FILE_ROUTE_PREFIX));
}

/** Raise this when filterForRead, or what it relies on, lets a user see records it did not before: each device then downloads afresh once. */
const READ_RULES_VERSION = 1;

/** What a user's downloads depend on besides the records: their account as it stands, and the read rules. */
function readScope(user: PublicUser): string {
  const { updated_at: _changed, ...account } = user;
  return crypto.createHash('sha256').update(JSON.stringify([READ_RULES_VERSION, account])).digest('hex').slice(0, 24);
}

/**
 * Records changed since a time (or all of them), filtered to what the signed-in user may see.
 *
 * A device opening the app again sends the time, `scope` and `rows` it kept with its copy (server-copy.ts). It gets
 * everything instead (`full`) when that copy cannot be brought up to date by changes alone: the account or the read
 * rules changed, or records have been taken out of the database.
 */
export async function GET(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;
    const { user } = signedIn;

    const { searchParams } = new URL(request.url);
    const collection = searchParams.get('collection');
    const sinceText = searchParams.get('since');
    if (collection && !SYNCED_COLLECTIONS.includes(collection)) return jsonError(400, 'Unknown collection.');
    let since = sinceText && !Number.isNaN(Date.parse(sinceText)) ? new Date(sinceText).toISOString() : null;

    const sql = await db();
    const scope = readScope(user);
    const [{ total }] = (await sql`SELECT count(*)::int AS total FROM public.siteprocure_entities`) as Array<{ total: number }>;
    const heldScope = searchParams.get('scope');
    if (heldScope !== null && (heldScope !== scope || !(Number(searchParams.get('rows')) <= total))) since = null;
    // The first sync after 8 AM India time sends the day's stuck-work alert (enhancement 2)
    await maybeSendDailyDigest(sql);
    const rows = (await sql`
      SELECT collection, payload, updated_at
      FROM public.siteprocure_entities
      WHERE (${collection}::text IS NULL OR collection = ${collection})
        AND (${since}::timestamptz IS NULL OR updated_at > ${since}::timestamptz)
      ORDER BY updated_at DESC
    `) as Array<{ collection: string; payload: Rec; updated_at: string | Date }>;

    // Audit entries are shown to a Site Engineer only for the records they can see, changed or not
    let visibleEntityIds: Set<string> | undefined;
    if (user.role === 'site_engineer' && rows.some((r) => r.collection === C.AUDIT)) {
      const sites = engineerSites(user);
      const scoped = (await sql`
        SELECT collection, record_id, payload->>'site_id' AS site_id, payload->>'site_to_id' AS site_to_id,
               payload->>'site_from_id' AS site_from_id
        FROM public.siteprocure_entities
        WHERE collection = ANY(${[C.REQUIREMENTS, C.POS, C.GRNS, C.CHALLANS]})
      `) as Array<{ collection: string; record_id: string; site_id: string | null; site_to_id: string | null; site_from_id: string | null }>;
      visibleEntityIds = new Set(
        scoped
          .filter((r) => recordSites(r.collection, { id: r.record_id, site_id: r.site_id, site_to_id: r.site_to_id, site_from_id: r.site_from_id }).some((s) => sites.has(s)))
          .map((r) => r.record_id)
      );
    }

    const collections = withFileRouteLinks(filterForRead(user, rows as ReadRow[], visibleEntityIds));

    // The highest numbers used anywhere, deleted records included: a Site Engineer's phone holds only its own sites'
    // records, and a deleted record leaves every device, but no number is used twice (a receipt's payment, say)
    // The database works them out, so a check that finds nothing new does not read every record's number (24 Dec)
    const highest = (await sql`
      SELECT prefix, max(number)::text AS highest
      FROM (
        SELECT substring(used from '^[A-Z]+-[0-9]{4}-') AS prefix, substring(used from '^[A-Z]+-[0-9]{4}-([0-9]+)')::numeric AS number
        FROM public.siteprocure_entities, unnest(ARRAY[record_id, payload->>'po_number']) AS used
        WHERE collection = ANY(${[...NUMBERED_COLLECTIONS]})
      ) AS numbers
      WHERE number IS NOT NULL
      GROUP BY prefix
    `) as Array<{ prefix: string; highest: string }>;
    const numbering = Object.fromEntries(highest.map((h) => [h.prefix, Number(h.highest)]));
    const latestUpdatedAt = rows.reduce((latest, r) => {
      const iso = new Date(r.updated_at).toISOString();
      return iso > latest ? iso : latest;
    }, since ?? new Date(0).toISOString());

    return NextResponse.json({
      success: true,
      count: Object.values(collections).reduce((n, list) => n + list.length, 0),
      collections,
      latestUpdatedAt,
      numbering,
      full: since === null,
      scope,
      rows: total,
      user: user.id,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return serverError('neon/sync GET', error);
  }
}

async function storedRecords(sql: Awaited<ReturnType<typeof db>>, collection: string, ids: string[]): Promise<Map<string, Rec>> {
  if (ids.length === 0) return new Map();
  const rows = (await sql`
    SELECT record_id, payload FROM public.siteprocure_entities
    WHERE collection = ${collection} AND record_id = ANY(${ids})
  `) as Array<{ record_id: string; payload: Rec }>;
  return new Map(rows.map((r) => [r.record_id, r.payload]));
}

async function payloadsWhere(sql: Awaited<ReturnType<typeof db>>, collection: string, field: string, value: string): Promise<Rec[]> {
  const rows = (await sql`
    SELECT payload FROM public.siteprocure_entities
    WHERE collection = ${collection} AND payload->>${field} = ${value}
  `) as Array<{ payload: Rec }>;
  return rows.map((r) => r.payload).filter((p) => !p.deleted_at);
}

/**
 * The payment task for a Site Engineer's receipt, rebuilt from the stored PO, its earlier payments and invoices,
 * and the vendor, none of which the engineer can see. Null until the receipt (GRN) itself has been saved.
 */
async function rebuildReceiptPayment(sql: Awaited<ReturnType<typeof db>>, sent: Rec): Promise<PaymentRecord | null> {
  const poId = typeof sent.po_id === 'string' ? sent.po_id : '';
  const grnId = Array.isArray(sent.grn_ids) && typeof sent.grn_ids[0] === 'string' ? sent.grn_ids[0] : '';
  if (!poId || !grnId) return null;
  const [po] = (await storedRecords(sql, C.POS, [poId])).values() as unknown as PurchaseOrder[];
  const [grn] = (await storedRecords(sql, C.GRNS, [grnId])).values() as unknown as GoodsReceiptNote[];
  if (!po || !grn || grn.po_id !== po.id) return null;
  const [grns, payments, invoices, returns, vendors] = await Promise.all([
    payloadsWhere(sql, C.GRNS, 'po_id', po.id),
    payloadsWhere(sql, C.PAYMENTS, 'po_id', po.id),
    payloadsWhere(sql, C.INVOICES, 'po_id', po.id),
    payloadsWhere(sql, C.RETURNS, 'po_id', po.id),
    storedRecords(sql, C.VENDORS, [po.vendor_id]),
  ]);
  const now = new Date().toISOString();
  return buildReceiptPayment({
    id: String(sent.id),
    po,
    grn,
    grnsOfPO: grns as unknown as GoodsReceiptNote[],
    paymentsOfPO: (payments as unknown as PaymentRecord[]).filter((p) => p.id !== sent.id),
    invoicesOfPO: (invoices as unknown as Invoice[]).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
    returnsOfPO: returns as unknown as PurchaseReturn[],
    vendor: vendors.get(po.vendor_id) as unknown as VendorMaster | undefined,
    now,
  });
}

/**
 * For a write that deletes records (Changes.pdf 3.1): whether the Director's switch is on, and who made each entry a
 * delete started from, read from the stored records, not from what the device sent.
 */
async function deleteContext(sql: Awaited<ReturnType<typeof db>>, items: WriteItem[]): Promise<DeleteContext> {
  const rootCreators = new Map<string, string>();
  if (!items.some((i) => i.record.deleted_at)) return { deletingOn: false, rootCreators };
  const settings = (await storedRecords(sql, C.SETTINGS, [APP_SETTINGS_ID])).get(APP_SETTINGS_ID);
  const roots = new Map<string, { kind: DeletableKind; id: string }>();
  for (const { record } of items) {
    const root = record.delete_root as { kind?: unknown; id?: unknown } | undefined;
    if (root && typeof root.kind === 'string' && root.kind in DELETABLE_COLLECTION && typeof root.id === 'string') {
      roots.set(`${root.kind}|${root.id}`, { kind: root.kind as DeletableKind, id: root.id });
    }
  }
  for (const [key, { kind, id }] of roots) {
    const stored = (await storedRecords(sql, DELETABLE_COLLECTION[kind], [id])).get(id);
    rootCreators.set(key, stored ? entryCreatorId(kind, stored) : '');
  }
  return { deletingOn: Boolean(settings?.allow_deleting_entries), rootCreators };
}

/** Every stored record Head Office stock is worked out from (deleted ones left out), for the stock check. */
async function stockRecords(sql: Awaited<ReturnType<typeof db>>): Promise<StockRecords> {
  const rows = (await sql`
    SELECT collection, payload FROM public.siteprocure_entities
    WHERE collection = ANY(${[C.SITES, C.GRNS, C.POS, C.CHALLANS, C.STOCK, C.SETTINGS]})
      AND (payload->>'deleted_at') IS NULL
  `) as Array<{ collection: string; payload: Rec }>;
  const of = <T,>(collection: string) => rows.filter((r) => r.collection === collection).map((r) => r.payload as unknown as T);
  const settings = of<AppSettings>(C.SETTINGS).find((s) => s.id === APP_SETTINGS_ID);
  return {
    sites: of(C.SITES),
    grns: of(C.GRNS),
    pos: of(C.POS),
    challans: of(C.CHALLANS),
    stock: of(C.STOCK),
    aliases: settings?.stock_item_aliases ?? {},
  };
}

/**
 * Saves the records this user may write and reports the rest:
 *  rejected: never accepted for this user (the device stops sending them);
 *  retry:    waiting on another record (a receipt's payment before its GRN arrives, a challan's notice before the
 *            challan is saved).
 */
export async function POST(request: Request) {
  try {
    const signedIn = await requireUser(request);
    if (signedIn instanceof NextResponse) return signedIn;
    const { user } = signedIn;

    if (Number(request.headers.get('content-length') || '0') > MAX_SYNC_REQUEST_BYTES) {
      return jsonError(413, 'Too much to save at once.');
    }
    const body = (await request.json().catch(() => null)) as {
      items?: Array<{ collection?: unknown; record?: unknown }>;
      collection?: unknown;
      record?: unknown;
    } | null;

    const raw = Array.isArray(body?.items) ? body.items : body?.collection ? [{ collection: body.collection, record: body.record }] : [];
    const items: WriteItem[] = raw
      .filter((e) => typeof e?.collection === 'string' && e.record && typeof e.record === 'object' && typeof (e.record as Rec).id === 'string')
      .slice(0, 200)
      .map((e) => ({ collection: e.collection as string, record: e.record as Rec }));
    if (items.length === 0) return jsonError(400, 'Missing collection or record with id.');

    const sql = await db();
    const existing = new Map<string, Rec>();
    for (const collection of new Set(items.map((i) => i.collection))) {
      const stored = await storedRecords(sql, collection, items.filter((i) => i.collection === collection).map((i) => String(i.record.id)));
      stored.forEach((payload, id) => existing.set(`${collection}|${id}`, payload));
    }

    // A notice or history line written beside a record waits until that record is saved (12 Dec): a challan refused
    // for sending stock already sent must not reach the site engineers, by app or phone alert, as "Challan dispatched"
    const awaited = new Map<string, Set<string>>();
    for (const { record } of items) {
      const w = waitingOn(record);
      if (w) awaited.set(w.collection, (awaited.get(w.collection) ?? new Set()).add(w.id));
    }
    const held = new Set<string>();
    for (const [collection, ids] of awaited) {
      (await storedRecords(sql, collection, [...ids])).forEach((_, id) => held.add(`${collection}|${id}`));
    }

    const deleting = await deleteContext(sql, items);
    // A stock count is taken only while the Director's switch is on (client 15 Dec, item 4)
    if (items.some((i) => i.collection === C.STOCK && i.record.item_category === STOCK_COUNT_CATEGORY)) {
      const settings = (await storedRecords(sql, C.SETTINGS, [APP_SETTINGS_ID])).get(APP_SETTINGS_ID);
      deleting.stockCountOn = Boolean(settings?.allow_stock_count);
    }
    // A new challan out of Head Office stock cannot send more than is in hand (T.D note), checked on the stored records
    const stockChallans = items
      .filter((i) => isNewStockChallan(i.collection, i.record, existing.get(`${i.collection}|${String(i.record.id)}`), C.CHALLANS))
      .map((i) => i.record as unknown as Challan);
    // and opening stock is entered once per item (decision G)
    const openingRows = items
      .filter((i) => isNewOpeningStock(i.collection, i.record, existing.get(`${i.collection}|${String(i.record.id)}`), C.STOCK))
      .map((i) => i.record as unknown as StockLedgerEntry);
    // and a delete cannot leave Head Office having sent out stock it never held (QA 1112, T17)
    const deletingRecords: DeletingRecord[] = items.flatMap((i) => {
      const before = existing.get(`${i.collection}|${String(i.record.id)}`);
      const root = i.record.delete_root as { kind?: unknown; id?: unknown } | undefined;
      if (!i.record.deleted_at || !before || before.deleted_at || !root || typeof root.kind !== 'string' || typeof root.id !== 'string') return [];
      return [{ collection: i.collection, id: String(i.record.id), root: `${root.kind}|${root.id}` }];
    });
    const deletesStock = deletingRecords.some((d) => d.collection === C.GRNS || d.collection === C.CHALLANS);
    const stored = stockChallans.length > 0 || openingRows.length > 0 || deletesStock ? await stockRecords(sql) : undefined;
    const overStock = stored && stockChallans.length > 0 ? stockRefusals(stored, stockChallans, user) : new Map<string, string>();
    const openingTaken = stored && openingRows.length > 0 ? openingRefusals(stored, openingRows) : new Map<string, string>();
    const deleteStock = stored && deletesStock ? deleteStockRefusals(stored, deletingRecords, { grns: C.GRNS, challans: C.CHALLANS }) : new Map<string, string>();
    // A merged challan's records agree on site, number, vehicle and date (client 15 Dec, item 1)
    const newChallans = items.filter((i) => i.collection === C.CHALLANS && !existing.has(`${i.collection}|${String(i.record.id)}`)).map((i) => i.record as unknown as Challan);
    const groupRefused = new Map([...mergedChallanRefusals(newChallans), ...refusalsForGroup(newChallans, overStock)]);
    // PO numbers are plain now (Sunny, 21 Dec), so two phones offline can pick the same one: the later PO gets the
    // next free number. Read only when new POs arrive.
    const newPOs = items.filter((i) => i.collection === C.POS && !existing.has(`${i.collection}|${String(i.record.id)}`));
    const poNumbers =
      newPOs.length > 0
        ? ((await sql`
            SELECT record_id, payload->>'po_number' AS po_number FROM public.siteprocure_entities WHERE collection = ${C.POS}
          `) as Array<{ record_id: string; po_number: string | null }>)
        : [];
    const takenPONumbers = new Set(poNumbers.map((r) => r.po_number).filter((n): n is string => Boolean(n)));
    const poHighest = highestRecordNumbers(poNumbers.flatMap((r) => [r.record_id, r.po_number]));
    const renumbered: Array<{ id: string; po_number: string }> = [];

    // Two named people verify each receipt, each for themselves, and its bill is not paid before both have (Sunny, 22 Dec)
    const receiptItems = items.filter((i) => i.collection === C.GRNS);
    const paying = items.filter((i) => i.collection === C.PAYMENTS && addsMoney(i.record, existing.get(`${i.collection}|${String(i.record.id)}`)));
    const verifySettings =
      receiptItems.length > 0 || paying.length > 0
        ? ((await storedRecords(sql, C.SETTINGS, [APP_SETTINGS_ID])).get(APP_SETTINGS_ID) as unknown as AppSettings | undefined)
        : undefined;
    const withKeptVerifications = (sent: Rec, before: Rec | undefined): Rec => {
      const { verifications: _sent, ...rest } = sent;
      const kept = keptVerifications(_sent, before?.verifications, user, verifySettings);
      return kept.length > 0 ? { ...rest, verifications: kept } : rest;
    };
    const unverified = new Map<string, string>();
    if (paying.length > 0 && grnVerifierIds(verifySettings).length > 0) {
      const people = (await storedRecords(sql, C.USERS, grnVerifierIds(verifySettings))) as unknown as Map<string, { id: string; name: string }>;
      for (const { record } of paying) {
        const id = String(record.id);
        // The receipts the server's own copy of the bill names, not only those the phone sent
        const before = existing.get(`${C.PAYMENTS}|${id}`);
        const idsOf = (r: Rec | undefined) => (Array.isArray(r?.grn_ids) ? r.grn_ids.filter((g): g is string => typeof g === 'string') : []);
        const bill = { grn_ids: [...new Set([...idsOf(before), ...idsOf(record)])], po_id: String(before?.po_id ?? record.po_id ?? '') };
        const rows =
          bill.grn_ids.length > 0
            ? [...(await storedRecords(sql, C.GRNS, bill.grn_ids)).values()].filter((g) => !g.deleted_at)
            : await payloadsWhere(sql, C.GRNS, 'po_id', bill.po_id);
        // A receipt verified in this same request counts
        const grns = rows.map((g) => {
          const sent = receiptItems.find((i) => i.record.id === g.id)?.record;
          return sent ? withKeptVerifications({ ...g, verifications: sent.verifications }, g) : g;
        });
        const hold = paymentVerifyHold(bill, grns as unknown as GoodsReceiptNote[], verifySettings, [...people.values()]);
        if (hold) unverified.set(id, `This bill cannot be paid yet: ${hold}`);
      }
    }

    const rejected: Array<{ collection: string; id: string; reason: string }> = [];
    const retry: Array<{ collection: string; id: string }> = [];
    let saved = 0;
    const newNotifications: NotificationRecord[] = [];

    for (const item of items) {
      const id = String(item.record.id);
      const decision = authorizeWrite(user, item, existing.get(`${item.collection}|${id}`), deleting);
      if (!decision.ok) {
        rejected.push({ collection: item.collection, id, reason: decision.reason });
        continue;
      }
      const awaitedRecord = waitingOn(item.record);
      if (awaitedRecord && !existing.has(`${item.collection}|${id}`) && !held.has(recordKey(awaitedRecord))) {
        retry.push({ collection: item.collection, id });
        continue;
      }
      if (item.collection === C.CHALLANS && overStock.has(id)) {
        rejected.push({ collection: item.collection, id, reason: overStock.get(id)! });
        continue;
      }
      if (item.collection === C.CHALLANS && groupRefused.has(id)) {
        rejected.push({ collection: item.collection, id, reason: groupRefused.get(id)! });
        continue;
      }
      if (item.collection === C.PAYMENTS && unverified.has(id)) {
        rejected.push({ collection: item.collection, id, reason: unverified.get(id)! });
        continue;
      }
      if (item.collection === C.STOCK && openingTaken.has(id)) {
        rejected.push({ collection: item.collection, id, reason: openingTaken.get(id)! });
        continue;
      }
      if (deleteStock.has(`${item.collection}|${id}`)) {
        rejected.push({ collection: item.collection, id, reason: deleteStock.get(`${item.collection}|${id}`)! });
        continue;
      }

      // A Site Engineer's receipt moves the PO only as far as the receipts the server holds (QA 1312, defect 1)
      if ('checkReceipt' in decision) {
        const check = receiptPOCheck(existing.get(`${item.collection}|${id}`)!, item.record, {
          grns: await payloadsWhere(sql, C.GRNS, 'po_id', id),
          challans: await payloadsWhere(sql, C.CHALLANS, 'po_id', id),
        });
        if (!check.ok) {
          if ('retry' in check) retry.push({ collection: item.collection, id });
          else rejected.push({ collection: item.collection, id, reason: check.reason });
          continue;
        }
      }

      let record = storable(item.collection, item.record, existing.get(`${item.collection}|${id}`));
      if (item.collection === C.GRNS) record = withKeptVerifications(record, existing.get(`${item.collection}|${id}`));
      if (item.collection === C.POS && !existing.has(`${item.collection}|${id}`) && typeof record.po_number === 'string') {
        const free = freePONumber(record.po_number, takenPONumbers, poHighest);
        if (free) {
          // A newer updated_at, so the phone that made it takes the new number on its next sync
          record = { ...record, po_number: free, updated_at: new Date().toISOString() };
          renumbered.push({ id, po_number: free });
        }
        takenPONumbers.add(String(record.po_number));
      }
      if ('rebuildPayment' in decision) {
        const rebuilt = await rebuildReceiptPayment(sql, item.record);
        if (!rebuilt) {
          retry.push({ collection: item.collection, id });
          continue;
        }
        if (!recordSites(C.PAYMENTS, rebuilt as unknown as Rec).some((s) => engineerSites(user).has(s))) {
          rejected.push({ collection: item.collection, id, reason: 'That record belongs to a site you are not assigned to.' });
          continue;
        }
        record = rebuilt as unknown as Rec;
      }

      const siteId =
        (typeof record.site_id === 'string' && record.site_id) ||
        (typeof record.site_to_id === 'string' && record.site_to_id) ||
        (item.collection === C.SITES ? id : null) ||
        null;

      await sql`
        INSERT INTO public.siteprocure_entities (collection, record_id, site_id, payload, updated_at)
        VALUES (${item.collection}, ${id}, ${siteId}, ${JSON.stringify(record)}::jsonb, NOW())
        ON CONFLICT (collection, record_id)
        DO UPDATE SET
          site_id = EXCLUDED.site_id,
          payload = EXCLUDED.payload,
          updated_at = NOW()
        WHERE COALESCE(public.siteprocure_entities.payload->>'updated_at', '') <= COALESCE(EXCLUDED.payload->>'updated_at', '')
           OR COALESCE(EXCLUDED.payload->>'updated_at', '') = '';
      `;
      saved++;
      held.add(`${item.collection}|${id}`);
      if (item.collection === C.NOTIFICATIONS && !existing.has(`${item.collection}|${id}`)) {
        newNotifications.push(record as unknown as NotificationRecord);
      }
    }

    // Phones get an alert even with the app closed; a failed push never fails the save
    if (newNotifications.length > 0) await sendPushForNotifications(newNotifications, user.id);

    return NextResponse.json({
      success: true,
      syncedCount: saved,
      rejected,
      retry,
      ...(renumbered.length > 0 ? { renumbered } : {}),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return serverError('neon/sync POST', error);
  }
}
