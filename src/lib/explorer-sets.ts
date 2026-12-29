import { actionWords } from './audit-words';
import { markKey, MARK_WORDS, NOT_CHECKED, type HeldMark } from './audit-marks';
import type { AuditLog, PORevision, PurchaseOrder, SiteRequirement, UserProfile, Vehicle } from '@/types';
import { formatQty, lineAmount, lineTax, roundMoney, subtractMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { creditNoteReasonLabel, isCreditNoteActive } from './credit-notes';
import { exportRows, FREIGHT, type ExportRow } from './dashboard-export';
import { billRows, deliveryRows, NO_VEHICLE, owedAt, paymentRows, type DashboardData, type DayRange } from './dashboard-rows';
import { isCommittedPO, labelSite, poDeliveryMatrix, poLineOf, resolveMaterialCategory } from './finance';
import { vehicleKey, vehicleTotal } from './fleet';
import { MOVEMENT_LABEL, STORE_SHORT, inOutOf, withBalance } from './head-office-stock';
import { indexBy } from './index-by';
import { creditorOwnerLookup, NO_OWNER_LABEL } from './invoice-queue-export';
import { differenceText } from './invoice-difference';
import { poStageLookup } from './lifecycle';
import { rateItemKey } from './monthly-report';
import { advanceLedgerDate } from './payment-ledger';
import { changeText } from './po-revision';
import { purchaseMoney } from './purchase-trail';
import { headNamesOf } from './purchase-team';
import { requirementDateOf } from './requirement-date';
import { hidesAny, type Hidden } from './private-details';
import { rateChecks, rateResults, type RateCheck } from './rate-check';
import { AT_WORDS, lifeDays, lifeRows, type LifeData, type LifeRow, type LifeStep } from './requirement-lifecycle';
import { requirementQuantityText } from './requirement-quantity';
import { approvalDateOf, challanDateOf, poDateOf, receivedDateOf } from './step-dates';
import { isLow, minLevelOf } from './stock-view';
import { toLocalDateKey } from './utils';

/**
 * What the Explore screen can show (Sunny, 25 Dec): each kind of record the app keeps, one row each, with every fact
 * about it as a column that can be shown, filtered, sorted, added up or drawn. Money and days come from the same
 * functions as the Director's Home and Downloads, so the same question gives the same figure on every screen.
 */

/** A set of names (the materials of a PO) is a list; a day is YYYY-MM-DD. */
export type Cell = string | number | string[] | undefined;
export type FieldKind = 'text' | 'tags' | 'day' | 'number' | 'qty' | 'rate' | 'money';

export interface Field {
  id: string;
  label: string;
  kind: FieldKind;
  /** Long words that are not worth adding up by (remarks, item lists). */
  long?: boolean;
  /** Left out where the Director hides it from the login. */
  private?: keyof Hidden;
}

export interface ExploreRow {
  id: string;
  cells: Record<string, Cell>;
  /** The POs and the requirement it belongs to: how one record leads to the next. */
  po?: string[];
  req?: string;
  /** Ids its history lines carry. */
  ids?: string[];
  /** The record as saved, for "everything saved" and its photos and files. */
  raw?: object[];
}

export type TopicId = 'buying' | 'goods' | 'money' | 'stock' | 'places' | 'people';
export const TOPICS: { id: TopicId; label: string }[] = [
  { id: 'buying', label: 'Buying' },
  { id: 'goods', label: 'Goods' },
  { id: 'money', label: 'Money' },
  { id: 'stock', label: 'Stock and vehicles' },
  { id: 'places', label: 'Sites, parties, items' },
  { id: 'people', label: 'People and history' },
];

export type SetId =
  | 'requirements' | 'lifecycle' | 'requirement-items' | 'orders' | 'order-items' | 'rate-check' | 'revisions'
  | 'challans' | 'challan-items' | 'deliveries' | 'returns'
  | 'bills' | 'payments' | 'advances' | 'owed' | 'credit-notes'
  | 'stock' | 'stock-moves' | 'vehicles' | 'diesel'
  | 'sites' | 'parties' | 'items'
  | 'people' | 'activity' | 'deleted' | 'bank-changes';

export interface ExploreSet {
  id: SetId;
  topic: TopicId;
  title: string;
  noun: [string, string];
  fields: Field[];
  /** The columns shown to start with. */
  cols: string[];
  /** The day the dates at the top count by. None: the list is of things, not of days. */
  day?: string;
  /** What the dates at the top do to a list with no day of its own. */
  dates?: 'as of' | 'figures' | 'none';
  /** What is added up to start with, besides the count. */
  measure?: string;
  /** What it is added up by to start with. */
  by: string;
  /** The column that names a record on a phone, where that is not the first of its words. */
  heading?: string;
  /** The filter it opens with, shown as a chip that can be taken off. */
  start?: { f: string; values: string[]; label: string };
  /** What a figure is, where that is not plain. */
  note?: string;
}

const text = (id: string, label: string, long?: boolean): Field => ({ id, label, kind: 'text', ...(long ? { long } : {}) });
const tags = (id: string, label: string): Field => ({ id, label, kind: 'tags' });
const day = (id: string, label: string): Field => ({ id, label, kind: 'day' });
const num = (id: string, label: string): Field => ({ id, label, kind: 'number' });
const qty = (id: string, label: string): Field => ({ id, label, kind: 'qty' });
const rate = (id: string, label: string): Field => ({ id, label, kind: 'rate' });
const money = (id: string, label: string): Field => ({ id, label, kind: 'money' });

const SITE = text('site', 'Site');
const PARTY = text('party', 'Party');
const OWNER = text('owner', 'Creditor owner');
const MATERIALS = tags('material', 'Material');
const PO = text('po', 'PO');
const STATUS = text('status', 'Status');
const ENTERED = day('entered', 'Entered on');
const PHONE: Field = { ...text('phone', 'Phone'), private: 'phones' };
const REMARKS = text('remarks', 'Remarks', true);
const UNIT = text('unit', 'Unit');
const COUNTED = text('counted', 'Approved PO');
const APPROVED_ONLY = { f: 'counted', values: ['yes'], label: 'Approved POs only' };

/** The figures of a site or a party, for the dates chosen. */
const TOTALS = [num('orders', 'POs'), money('ordered', 'Ordered'), money('received', 'Received'), money('billed', 'Billed'), money('paid', 'Paid'), money('owed', 'Owed')];
const TOTALS_NOTE = 'Ordered, received, billed and paid are for the dates chosen. Owed is what was unpaid on the last of them, whatever the date of the bill.';

export const SETS: ExploreSet[] = [
  {
    id: 'requirements', topic: 'buying', title: 'Requirements', noun: ['requirement', 'requirements'], day: 'date', by: 'site',
    fields: [text('number', 'Requirement'), day('date', 'Date'), SITE, MATERIALS, text('items', 'Asked for', true), num('lines', 'Items'), STATUS, text('next', 'Where it stands'), text('priority', 'Priority'), day('needed', 'Needed by'), text('raisedBy', 'Raised by'), text('sentTo', 'Sent to'), day('approved', 'Approved on'), text('approvedBy', 'Approved by'), text('director', 'Director named'), num('daysToApprove', 'Days to approve'), PO, num('pos', 'POs'), num('daysToPO', 'Days from approval to PO'), text('how', 'How it was sent'), text('comment', 'Comment', true), ENTERED],
    cols: ['date', 'number', 'items', 'site', 'material', 'raisedBy', 'status', 'next'],
  },
  {
    id: 'lifecycle', topic: 'buying', title: 'Requirement lifecycle', noun: ['requirement', 'requirements'], day: 'date', by: 'standsAt', measure: 'waited',
    note: 'POs raised without a requirement are here too. Where a step has several days, its last is shown. Days waiting are from the last thing done.',
    fields: [text('number', 'Requirement'), day('date', 'Date'), SITE, MATERIALS, tags('parties', 'Parties'), PO, text('raisedBy', 'Raised by'), day('needed', 'Needed by'), text('standsAt', 'Stands at'), text('next', 'Where it stands'), num('waited', 'Days waiting'), num('over', 'Days over the limit'), day('approved', 'Approved on'), day('ordered', 'PO on'), day('sent', 'Sent on'), day('received', 'Received on'), day('billed', 'Billed on'), day('paid', 'Paid on'), num('toApprove', 'Days to approve'), num('toOrder', 'Days from approval to PO'), num('toReceive', 'Days from PO to receipt'), num('toBill', 'Days from receipt to bill'), num('toPay', 'Days from bill to payment'), num('days', 'Days in all'), num('late', 'Days late at site'), money('amount', 'Ordered'), money('receivedValue', 'Received value'), money('billedAmount', 'Billed'), money('paidAmount', 'Paid'), money('owed', 'Still to pay'), text('missing', 'Papers missing', true), text('from', 'Raised from')],
    cols: ['date', 'number', 'site', 'material', 'approved', 'ordered', 'sent', 'received', 'billed', 'paid', 'next', 'waited'],
  },
  {
    id: 'requirement-items', topic: 'buying', title: 'Items asked for', noun: ['item line', 'item lines'], day: 'date', by: 'material', measure: 'qty',
    fields: [day('date', 'Date'), text('number', 'Requirement'), SITE, text('material', 'Material'), text('item', 'Item'), text('specs', 'Details', true), qty('qty', 'Quantity'), UNIT, text('vehicle', 'For vehicle'), STATUS, text('raisedBy', 'Raised by'), day('needed', 'Needed by')],
    cols: ['date', 'number', 'site', 'material', 'item', 'qty', 'unit', 'status'],
  },
  {
    id: 'orders', topic: 'buying', title: 'Purchase orders', noun: ['purchase order', 'purchase orders'], day: 'date', by: 'site', measure: 'amount', start: APPROVED_ONLY,
    note: 'Amounts are with GST, freight and charges. Received, billed and paid are what has happened on the PO so far.',
    fields: [PO, day('date', 'PO date'), SITE, PARTY, OWNER, MATERIALS, text('items', 'Items', true), num('lines', 'Item lines'), money('base', 'Items before GST'), money('gst', 'GST on items'), money('freight', 'Freight before GST'), money('charges', 'Other charges before GST'), money('chargesGst', 'GST on charges'), money('amount', 'Amount'), money('advance', 'Advance paid'), money('received', 'Received value'), money('billed', 'Billed'), money('paid', 'Paid on bills'), money('owed', 'Still to pay'), STATUS, text('stage', 'Where it stands'), COUNTED, day('delivery', 'Delivery date'), num('daysLate', 'Days past delivery date'), text('missing', 'Papers missing', true), text('requirement', 'Requirement'), text('raisedBy', 'Raised by'), text('approvedBy', 'Approved by'), text('director', 'Director named'), text('company', 'Billed to company'), text('vehicle', 'Vehicle'), text('challan', 'Needs a challan'), num('revisions', 'Times revised'), REMARKS, ENTERED],
    cols: ['date', 'po', 'site', 'party', 'material', 'amount', 'received', 'billed', 'owed', 'stage'],
  },
  {
    id: 'order-items', topic: 'buying', title: 'Items ordered', noun: ['item line', 'item lines'], day: 'date', by: 'material', measure: 'amount', start: APPROVED_ONLY,
    note: 'Freight, other charges and rounding are a line of their own, so the lines add up to the POs.',
    fields: [day('date', 'PO date'), PO, SITE, PARTY, OWNER, text('material', 'Material'), text('item', 'Item'), text('specs', 'Details', true), qty('qty', 'Quantity'), UNIT, rate('rate', 'Rate before GST'), num('gstPercent', 'GST %'), money('base', 'Before GST'), money('gst', 'GST'), money('amount', 'Amount'), qty('receivedQty', 'Received'), qty('leftQty', 'Still to come'), text('vehicle', 'For vehicle'), STATUS, COUNTED, day('delivery', 'Delivery date'), text('raisedBy', 'Raised by')],
    cols: ['date', 'po', 'site', 'party', 'item', 'qty', 'unit', 'rate', 'amount', 'leftQty'],
  },
  {
    id: 'rate-check', topic: 'buying', title: 'Rate check', noun: ['item line', 'item lines'], day: 'date', by: 'party', measure: 'extra', start: { f: 'result', values: ['above the last rate', 'cheaper from another party'], label: 'Dearer than before or elsewhere' },
    note: 'Each item bought, against the last time it was bought and against other parties’ last rates of the 90 days before. The same item name and unit, before GST and freight. Under half a percent is not counted.',
    fields: [day('date', 'PO date'), PO, SITE, PARTY, OWNER, text('material', 'Material'), text('item', 'Item'), tags('result', 'Result'), qty('qty', 'Quantity'), UNIT, rate('rate', 'Rate before GST'), rate('lastRate', 'Last rate'), day('lastDay', 'Last bought'), text('lastParty', 'Last party'), num('rise', 'Above last rate %'), money('extra', 'Extra paid over last rate'), rate('cheaperRate', 'Cheaper rate'), text('cheaperParty', 'Cheaper party'), day('cheaperDay', 'Its date'), money('saving', 'Could have saved'), STATUS, text('raisedBy', 'Raised by'), text('approvedBy', 'Approved by')],
    cols: ['date', 'po', 'party', 'item', 'rate', 'lastRate', 'rise', 'extra', 'cheaperRate', 'cheaperParty', 'saving'],
  },
  {
    id: 'revisions', topic: 'buying', title: 'PO changes', noun: ['change', 'changes'], day: 'date', by: 'by', measure: 'change',
    fields: [day('date', 'Changed on'), PO, SITE, PARTY, OWNER, num('number', 'Revision'), text('by', 'Changed by'), text('reason', 'Reason', true), text('what', 'What changed', true), money('before', 'Total before'), money('after', 'Total after'), money('change', 'Difference'), text('again', 'Needed approval again')],
    cols: ['date', 'po', 'party', 'by', 'reason', 'before', 'after', 'change'],
  },
  {
    id: 'challans', topic: 'goods', title: 'Challans', noun: ['challan', 'challans'], day: 'date', by: 'site',
    fields: [text('number', 'Challan'), day('date', 'Date'), text('from', 'From'), SITE, PARTY, PO, text('items', 'Goods', true), num('lines', 'Item lines'), text('source', 'Goods from'), STATUS, text('vehicle', 'Vehicle'), text('takenBy', 'Taken by'), text('eway', 'E-way bill'), day('receivedOn', 'Received on'), num('daysToReceive', 'Days on the way'), text('receivedBy', 'Received by'), text('refused', 'Why refused', true), text('enteredBy', 'Entered by'), REMARKS, ENTERED],
    cols: ['date', 'number', 'from', 'site', 'party', 'items', 'vehicle', 'status'],
  },
  {
    id: 'challan-items', topic: 'goods', title: 'Goods sent', noun: ['line', 'lines'], day: 'date', by: 'site', measure: 'sent',
    fields: [day('date', 'Date'), text('number', 'Challan'), SITE, text('from', 'From'), PARTY, PO, text('item', 'Item'), qty('shop', 'Taken from the shop'), qty('sent', 'Sent to site'), qty('received', 'Received at site'), qty('short', 'Came short'), UNIT, text('store', 'Store'), text('forVehicle', 'For vehicle'), text('vehicle', 'Carried by'), text('source', 'Goods from'), STATUS],
    cols: ['date', 'number', 'site', 'item', 'sent', 'received', 'unit', 'vehicle', 'status'],
  },
  {
    id: 'deliveries', topic: 'goods', title: 'Deliveries received', noun: ['delivery', 'deliveries'], day: 'date', by: 'site', measure: 'amount',
    note: 'Valued at the PO’s prices with GST, freight and charges.',
    fields: [day('date', 'Received on'), text('number', 'GRN'), PO, SITE, PARTY, OWNER, text('material', 'Material'), text('item', 'Item'), qty('ordered', 'Ordered'), qty('qty', 'Received'), qty('short', 'Came short'), UNIT, money('amount', 'Value'), text('status', 'Receipt'), text('rest', 'The rest'), text('vehicle', 'Vehicle'), text('receivedBy', 'Received by'), text('verified', 'Verified by'), text('proof', 'Papers'), num('kata', 'Kata net weight'), REMARKS, ENTERED],
    cols: ['date', 'po', 'site', 'party', 'item', 'qty', 'unit', 'amount', 'status', 'receivedBy'],
  },
  {
    id: 'returns', topic: 'goods', title: 'Goods sent back', noun: ['return', 'returns'], day: 'date', by: 'party', measure: 'amount',
    fields: [day('date', 'Entered on'), text('number', 'Return'), PO, SITE, PARTY, OWNER, MATERIALS, text('items', 'Goods', true), text('reason', 'Reason'), STATUS, money('amount', 'Debit note'), money('taken', 'Taken off bills'), money('left', 'Vendor owes back'), text('challan', 'Return challan'), text('enteredBy', 'Entered by'), REMARKS],
    cols: ['date', 'number', 'po', 'party', 'items', 'reason', 'amount', 'left', 'status'],
  },
  {
    id: 'bills', topic: 'money', title: 'Bills', noun: ['bill', 'bills'], day: 'date', by: 'party', measure: 'amount',
    fields: [day('date', 'Bill date'), text('number', 'Bill no.'), PO, SITE, PARTY, OWNER, MATERIALS, money('amount', 'Amount'), money('poAmount', 'PO amount compared'), money('difference', 'Difference'), text('why', 'Why it differs', true), STATUS, text('file', 'Bill file'), text('enteredBy', 'Entered by'), ENTERED, num('daysToEnter', 'Days to enter')],
    cols: ['date', 'number', 'po', 'site', 'party', 'amount', 'difference', 'status'],
  },
  {
    id: 'payments', topic: 'money', title: 'Payments made', noun: ['payment', 'payments'], day: 'date', by: 'party', measure: 'amount',
    note: 'Part payments one by one, and advances paid.',
    fields: [day('date', 'Paid on'), text('type', 'Type'), text('number', 'Bill no.'), PO, SITE, PARTY, OWNER, MATERIALS, money('amount', 'Amount'), money('tds', 'TDS'), text('mode', 'Mode'), text('utr', 'UTR'), text('approvedBy', 'Approved by'), text('paidBy', 'Paid by'), ENTERED],
    cols: ['date', 'type', 'number', 'po', 'site', 'party', 'mode', 'utr', 'amount'],
  },
  {
    id: 'advances', topic: 'money', title: 'Advances', noun: ['advance', 'advances'], day: 'date', by: 'party', measure: 'amount',
    fields: [day('date', 'Asked on'), PO, SITE, PARTY, OWNER, money('amount', 'Amount'), num('percent', '% of the PO'), STATUS, text('askedBy', 'Asked by'), text('approvedBy', 'Approved by'), day('paidOn', 'Paid on'), text('paidBy', 'Paid by'), text('mode', 'Mode'), text('utr', 'UTR'), text('why', 'Why rejected or closed', true), REMARKS],
    cols: ['date', 'po', 'site', 'party', 'amount', 'status', 'approvedBy', 'paidOn'],
  },
  {
    id: 'owed', topic: 'money', title: 'Owed to parties', noun: ['unpaid bill', 'unpaid bills'], dates: 'as of', by: 'party', measure: 'amount',
    note: 'What was unpaid on the last day chosen, whatever the date of the bill. What vendors owe back is not taken off.',
    fields: [day('date', 'Bill date'), text('type', 'Type'), text('number', 'Bill no.'), PO, SITE, PARTY, OWNER, MATERIALS, money('amount', 'Still to pay'), day('due', 'Due on'), num('daysLate', 'Days late'), text('age', 'Age')],
    cols: ['date', 'number', 'po', 'site', 'party', 'due', 'daysLate', 'age', 'amount'],
  },
  {
    id: 'credit-notes', topic: 'money', title: 'Vendor credit notes', noun: ['credit note', 'credit notes'], day: 'date', by: 'party', measure: 'amount', start: { f: 'status', values: ['active'], label: 'Active only' },
    fields: [day('date', 'Entered on'), text('number', 'Credit note'), day('noteDate', 'Its date'), text('bill', 'Bill no.'), PO, SITE, PARTY, OWNER, money('amount', 'Amount'), money('taken', 'Taken off the bill'), money('left', 'Vendor owes back'), text('reason', 'Reason'), REMARKS, STATUS, text('enteredBy', 'Entered by')],
    cols: ['date', 'number', 'bill', 'po', 'party', 'reason', 'amount', 'left'],
  },
  {
    id: 'stock', topic: 'stock', title: 'Head Office stock', noun: ['item', 'items'], dates: 'figures', by: 'store', measure: 'value',
    note: 'In hand is as of now; came in and went out are for the dates chosen. Worth is at the last purchase rate before GST, or the opening rate; an item with neither has none.',
    fields: [text('item', 'Item'), text('store', 'Store'), qty('inHand', 'In hand'), UNIT, qty('opening', 'Opening stock'), qty('in', 'Came in'), qty('out', 'Went out'), rate('rate', 'Rate'), text('rateFrom', 'Rate from'), money('value', 'Worth'), qty('minimum', 'Minimum set'), text('level', 'Level'), day('lastIn', 'Last came in'), day('lastOut', 'Last went out'), num('idle', 'Days since it last moved')],
    cols: ['item', 'store', 'inHand', 'unit', 'in', 'out', 'rate', 'value', 'level'],
  },
  {
    id: 'stock-moves', topic: 'stock', title: 'Stock in and out', noun: ['movement', 'movements'], day: 'date', by: 'kind', measure: 'out',
    fields: [day('date', 'Date'), text('item', 'Item'), text('store', 'Store'), text('kind', 'What happened'), qty('in', 'In'), qty('out', 'Out'), qty('balance', 'In hand after'), UNIT, SITE, text('ref', 'Paper'), text('detail', 'Details', true)],
    cols: ['date', 'item', 'store', 'kind', 'in', 'out', 'balance', 'unit', 'site', 'ref'],
  },
  {
    id: 'vehicles', topic: 'stock', title: 'Vehicles', noun: ['vehicle', 'vehicles'], dates: 'figures', by: 'type', measure: 'dieselAmount',
    note: 'Diesel is what POs of the dates chosen bought for the vehicle, with GST. Spares and other goods are all it has had so far, before GST.',
    fields: [text('vehicle', 'Vehicle'), text('type', 'Type'), SITE, text('active', 'In use'), text('listed', 'In the fleet list'), qty('litres', 'Diesel'), UNIT, money('dieselAmount', 'Diesel amount'), num('fills', 'Diesel POs'), money('cost', 'Cost so far'), num('noRate', 'Goods with no rate')],
    cols: ['vehicle', 'type', 'site', 'litres', 'unit', 'dieselAmount', 'fills', 'cost'],
  },
  {
    id: 'diesel', topic: 'stock', title: 'Diesel', noun: ['diesel line', 'diesel lines'], day: 'date', by: 'vehicle', measure: 'qty',
    fields: [day('date', 'PO date'), PO, text('vehicle', 'Vehicle'), SITE, PARTY, OWNER, text('item', 'Fuel'), qty('qty', 'Litres'), UNIT, money('amount', 'Amount'), STATUS],
    cols: ['date', 'po', 'vehicle', 'site', 'party', 'item', 'qty', 'amount'],
  },
  {
    id: 'sites', topic: 'places', title: 'Sites', noun: ['site', 'sites'], dates: 'figures', by: 'state', measure: 'ordered', note: TOTALS_NOTE,
    fields: [SITE, text('code', 'Code'), text('state', 'State'), text('active', 'In use'), text('incharge', 'In charge'), PHONE, num('requirements', 'Requirements'), ...TOTALS, num('parties', 'Parties'), money('budget', 'Budget'), text('address', 'Address', true)],
    cols: ['site', 'requirements', 'orders', 'ordered', 'received', 'billed', 'paid', 'owed'],
  },
  {
    id: 'parties', topic: 'places', title: 'Parties', noun: ['party', 'parties'], dates: 'figures', by: 'owner', measure: 'ordered', note: TOTALS_NOTE,
    fields: [PARTY, OWNER, tags('material', 'Supplies'), ...TOTALS, num('sites', 'Sites'), day('lastPO', 'Last PO'), num('creditDays', 'Credit days'), PHONE, text('contact', 'Contact'), text('gstin', 'GSTIN'), ...[text('bankSaved', 'Bank details'), text('bank', 'Bank'), text('account', 'Account number'), text('ifsc', 'IFSC')].map((f): Field => ({ ...f, private: 'bank' })), text('address', 'Address', true)],
    cols: ['party', 'owner', 'orders', 'ordered', 'received', 'billed', 'paid', 'owed'],
  },
  {
    id: 'items', topic: 'places', title: 'Items and rates', noun: ['item', 'items'], dates: 'figures', by: 'material', measure: 'amount',
    note: 'From the approved POs of the dates chosen. Rates are before GST; the average is by quantity.',
    fields: [text('item', 'Item'), text('material', 'Material'), qty('qty', 'Quantity'), UNIT, money('amount', 'Before GST'), rate('average', 'Average rate'), rate('lowest', 'Lowest rate'), rate('highest', 'Highest rate'), num('spread', 'Highest over lowest %'), rate('last', 'Last rate'), day('lastDay', 'Last bought'), text('lastParty', 'Last party'), num('orders', 'POs'), num('parties', 'Parties'), num('sites', 'Sites')],
    cols: ['item', 'material', 'qty', 'unit', 'amount', 'lowest', 'average', 'highest', 'last', 'lastParty'],
  },
  {
    id: 'people', topic: 'people', title: 'People', noun: ['login', 'logins'], dates: 'figures', by: 'role', measure: 'steps',
    note: 'The counts are for the dates chosen.',
    fields: [text('person', 'Name'), text('role', 'Role'), PHONE, text('account', 'Login'), tags('site', 'Sites'), tags('material', 'Materials'), tags('head', 'Works under'), num('steps', 'Steps taken'), num('requirements', 'Requirements raised'), num('orders', 'POs raised'), money('ordered', 'Ordered'), num('receipts', 'Deliveries received'), day('last', 'Last step')],
    cols: ['person', 'role', 'account', 'steps', 'requirements', 'orders', 'ordered', 'receipts', 'last'],
  },
  {
    id: 'activity', topic: 'people', title: 'Everything done', noun: ['step', 'steps'], day: 'date', by: 'person', heading: 'action',
    note: 'The history the app keeps of each step: who, when and what.',
    fields: [day('date', 'Date'), text('time', 'Time'), text('person', 'Person'), text('role', 'Role'), text('action', 'What was done'), text('on', 'On'), text('number', 'Record'), SITE, PARTY, text('from', 'Status before'), text('to', 'Status after'), text('comment', 'Note', true)],
    cols: ['date', 'time', 'person', 'action', 'number', 'party', 'comment'],
  },
  {
    id: 'deleted', topic: 'people', title: 'Deleted entries', noun: ['deleted entry', 'deleted entries'], day: 'date', by: 'person', heading: 'number',
    note: 'Each delete made in the app, with its reason and what went with it. The entries themselves are no longer in the other lists.',
    fields: [day('date', 'Deleted on'), text('time', 'Time'), text('number', 'What was deleted'), text('on', 'Kind'), text('person', 'Deleted by'), text('comment', 'Reason', true), num('more', 'Entries that went with it'), text('with', 'What went with it', true), money('amount', 'Amount'), money('paid', 'Paid before it was deleted')],
    cols: ['date', 'number', 'on', 'person', 'comment', 'more', 'paid'],
  },
  {
    id: 'bank-changes', topic: 'people', title: 'Bank detail changes', noun: ['change', 'changes'], day: 'date', by: 'person', heading: 'party',
    note: 'Each time a party’s account number or IFSC was added, changed or removed.',
    fields: [day('date', 'Changed on'), text('time', 'Time'), PARTY, OWNER, text('action', 'What was done'), text('person', 'Changed by'), text('comment', 'Note', true)],
    cols: ['date', 'party', 'action', 'person', 'comment'],
  },
];

/** The records an Auditor marks as checked or asks about (Sunny, 27 Dec): each has the mark as columns of its own. */
export const MARKED_SETS: ReadonlySet<SetId> = new Set<SetId>(['requirements', 'orders', 'challans', 'deliveries', 'returns', 'bills', 'payments', 'advances', 'credit-notes', 'deleted', 'bank-changes']);
/** Those columns: the record's panel shows them in a place of their own. */
export const MARK_FIELDS: readonly Field[] = [text('mark', 'Audit'), text('markNote', 'Audit note', true), text('markBy', 'Audited by')];
for (const set of SETS) if (MARKED_SETS.has(set.id)) set.fields.push(...MARK_FIELDS);

let hidden: Hidden = { bank: false, phones: false };
let hiddenSets = new Map<SetId, ExploreSet>();
/** One login is signed in at a time: its lists are without the columns the Director hides from it. */
export function hideColumns(next: Hidden): void {
  if (next.bank === hidden.bank && next.phones === hidden.phones) return;
  hidden = next;
  hiddenSets = new Map(hidesAny(next) ? SETS.map((s) => [s.id, { ...s, fields: s.fields.filter((f) => !f.private || !next[f.private]) }]) : []);
}
export const setOf = (id: SetId): ExploreSet => hiddenSets.get(id) ?? SETS.find((s) => s.id === id)!;
export const fieldOf = (set: ExploreSet, id: string): Field | undefined => set.fields.find((f) => f.id === id);

export interface ExploreData extends DashboardData {
  users: UserProfile[];
  vehicles: Vehicle[];
  vehicleTotals: Map<string, ReturnType<typeof vehicleTotal>>;
  revisions: PORevision[];
  audit: AuditLog[];
  /** Days each step may take, as the Director set them. */
  stepDays?: LifeData['stepDays'];
  /** What the Auditors marked, by lib/audit-marks.ts's key. */
  marks?: ReadonlyMap<string, HeldMark>;
  /** What the Director hides from this login. */
  hide?: Hidden;
  /** The rate a stock item is worth, before GST. */
  stockRate: (item: string, unit: string | undefined, on: string, store?: string) => { rate: number; from: string } | undefined;
}

const ALL: DayRange = { from: '0000-01-01', to: '9999-12-31' };
const tidy = (s: string | undefined | null) => (s ?? '').replace(/\s+/g, ' ').trim();
/** Each name once, however it was capitalised, A to Z. */
const names = (list: readonly (string | undefined)[]) => [...new Map(list.map(tidy).filter(Boolean).map((n) => [n.toLowerCase(), n])).values()].sort((a, b) => a.localeCompare(b));
const key = (s: string | undefined | null) => tidy(s).toLowerCase();
const dayOf = (iso: string | undefined | null) => (iso ? toLocalDateKey(iso) || undefined : undefined);
const daysBetween = (from: string | undefined, to: string | undefined) => (from && to ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) : undefined);
/** "PAYMENT_APPROVED" as "Payment approved". */
export const plainWords = (code: string | undefined) => tidy((code ?? '').replace(/[_-]+/g, ' ').toLowerCase()).replace(/^./, (c) => c.toUpperCase()).replace(/\b(po|grn|gst|td|pin|utr|tds|gstin|ifsc|id)\b/gi, (w) => w.toUpperCase());
const yesNo = (v: unknown) => (v ? 'Yes' : 'No');
const optional = (n: number | undefined | null) => (n ? n : undefined);

export const ROLE_WORDS: Record<UserProfile['role'], string> = { director: 'Director', site_engineer: 'Site Engineer', purchase_head: 'Purchase Head', purchaser: 'Purchase Associate', viewer: 'View only', explorer: 'Auditor' };

/** The rows of every set, each worked out once and only when asked for. */
export class Explorer {
  private held = new Map<SetId, ExploreRow[]>();
  private ownerLookup: ReturnType<typeof creditorOwnerLookup>;
  private poById: Map<string, PurchaseOrder>;

  constructor(
    readonly data: ExploreData,
    readonly range: DayRange,
    readonly today: string
  ) {
    this.ownerLookup = creditorOwnerLookup(data.vendors);
    this.poById = new Map(data.pos.map((p) => [p.id, p]));
    hideColumns(data.hide ?? { bank: false, phones: false });
  }

  rows(id: SetId): ExploreRow[] {
    const known = this.held.get(id);
    if (known) return known;
    const rows = this.build(id);
    if (MARKED_SETS.has(id)) {
      for (const row of rows) {
        const mark = this.data.marks?.get(markKey(id, row.id));
        Object.assign(row.cells, { mark: mark ? MARK_WORDS[mark.state] : NOT_CHECKED, markNote: mark?.note, markBy: mark?.by });
      }
    }
    this.held.set(id, rows);
    return rows;
  }

  private heldLife?: LifeRow[];
  /** Every requirement with where it stands, for the Lifecycle tab and the list of it here. */
  life(): LifeRow[] {
    return (this.heldLife ??= lifeRows(this.data, this.today));
  }

  private heldRates?: Map<string, RateCheck>;
  /** Every item line against what was paid before, by `${po id}|${its place}`. */
  rateChecks(): Map<string, RateCheck> {
    return (this.heldRates ??= rateChecks(this.data.pos));
  }

  private site(id: string | undefined, saved?: string) {
    return labelSite(id ?? '', this.data.sites, saved).siteName;
  }
  private party(vendorId: string | undefined, name: string | undefined) {
    return { party: tidy(name), owner: this.ownerLookup(vendorId, name) ?? NO_OWNER_LABEL };
  }
  private materialsOf(poIds: readonly string[]) {
    return names(poIds.flatMap((id) => this.poById.get(id)?.items.map((l) => this.material(this.poById.get(id)!, l)) ?? []));
  }
  private material(po: Pick<PurchaseOrder, 'material'>, line: { category?: string; item_name: string }) {
    return resolveMaterialCategory({ category: line.category || po.material, item_name: line.item_name });
  }
  private poNumbers(poIds: readonly string[]) {
    return names(poIds.map((id) => this.poById.get(id)?.po_number)).join(', ');
  }
  /** A row of the Downloads screen's lists, as cells. */
  private listed(r: ExportRow): Record<string, Cell> {
    return { date: r.day || undefined, site: r.site, number: r.number, party: r.party, owner: r.owner, material: r.materials, po: r.po, item: r.item, vehicle: r.vehicle, qty: r.qty, unit: r.unit, amount: r.amount, status: r.status };
  }
  private inRange(d: Cell) {
    return this.allDates || (typeof d === 'string' && d >= this.range.from && d <= this.range.to);
  }
  private get allDates() {
    return this.range.from <= '1900-01-01' && this.range.to >= '2999-12-31';
  }

  private build(id: SetId): ExploreRow[] {
    const { data, today } = this;
    switch (id) {
      case 'requirements': {
        const posOf = indexBy(data.pos.filter((p) => p.requirement_id), (p) => p.requirement_id);
        return data.requirements.map((r) => {
          const pos = posOf.get(r.id) ?? [];
          const approved = r.status === 'Approved' ? approvalDateOf(r) : undefined;
          const firstPO = pos.filter((p) => p.status !== 'Cancelled').map(poDateOf).sort()[0];
          const date = requirementDateOf(r);
          return {
            id: r.id, req: r.id, po: pos.map((p) => p.id), ids: [r.id], raw: [r],
            cells: {
              number: r.id, date, site: this.site(r.site_id, r.site_name), material: requirementMaterials(r), items: requirementText(r), lines: r.items?.length || 1, status: REQUIREMENT_WORDS[r.status], priority: plainWords(r.priority), needed: dayOf(r.required_by_date),
              next: r.status !== 'Approved' ? REQUIREMENT_WORDS[r.status] : data.awaitsOrder(r) ? 'Waiting for a PO' : pos.length ? 'PO raised' : 'Served without a PO',
              raisedBy: tidy(r.requested_by_name), sentTo: tidy(r.purchase_person_name), approved, approvedBy: tidy(r.reviewed_by), director: tidy(r.confirmed_with_director_name || r.td_approver_name), daysToApprove: daysBetween(date, approved),
              po: pos.map((p) => p.po_number).join(', '), pos: pos.length, daysToPO: daysBetween(approved, firstPO), how: { typed: 'Typed', photo: 'Photo', voice: 'Voice' }[r.input_mode] ?? tidy(r.input_mode), comment: tidy(r.approval_comment || r.served_complete_note), entered: dayOf(r.created_at),
            },
          };
        });
      }
      case 'lifecycle': {
        const doneOn = (r: LifeRow, s: LifeStep) => (r.steps[s].state === 'done' ? r.steps[s].day : undefined);
        return this.life().map((r) => ({
          id: r.id, req: r.requirement?.id, po: r.pos.map((p) => p.id), ids: [r.id], raw: r.requirement ? [r.requirement] : r.pos,
          cells: {
            number: r.number, date: r.raisedOn, site: r.site, material: names(r.materials), parties: names(r.parties), po: r.pos.map((p) => p.po_number).join(', '), raisedBy: tidy(r.raisedBy), needed: r.neededBy,
            standsAt: AT_WORDS[r.at], next: r.where, waited: r.since ? r.waited : undefined, over: r.over,
            approved: r.steps.approved.day, ordered: r.steps.ordered.day, sent: r.steps.sent.day, received: r.steps.received.day, billed: r.steps.billed.day, paid: r.steps.paid.day,
            toApprove: lifeDays(doneOn(r, 'asked'), doneOn(r, 'approved')), toOrder: lifeDays(doneOn(r, 'approved'), doneOn(r, 'ordered')), toReceive: lifeDays(doneOn(r, 'ordered'), doneOn(r, 'received')), toBill: lifeDays(doneOn(r, 'received'), doneOn(r, 'billed')), toPay: lifeDays(doneOn(r, 'billed'), doneOn(r, 'paid')),
            days: r.days, late: r.lateBy, amount: r.ordered, receivedValue: r.received, billedAmount: r.billed, paidAmount: r.paid, owed: r.owed, missing: r.missing.join(', '), from: r.requirement ? 'A requirement' : 'Without a requirement',
          },
        }));
      }
      case 'requirement-items':
        return data.requirements.flatMap((r) =>
          (r.items?.length ? r.items : r.item_details ? [{ ...r.item_details, id: '0', category: r.item_category, specs_or_description: r.item_details.description }] : []).map((l, i): ExploreRow => ({
            id: `${r.id}#${l.id || i}#${i}`, req: r.id, ids: [r.id], raw: [l],
            cells: {
              date: requirementDateOf(r), number: r.id, site: this.site(r.site_id, r.site_name), material: resolveMaterialCategory({ category: l.category, item_name: l.item_name }), item: tidy(l.item_name), specs: tidy(l.specs_or_description), qty: l.quantity, unit: tidy(l.unit),
              vehicle: 'for_vehicle_number' in l ? tidy(l.for_vehicle_number as string) : undefined, status: REQUIREMENT_WORDS[r.status], raisedBy: tidy(r.requested_by_name), needed: dayOf(r.required_by_date),
            },
          }))
        );
      case 'orders': {
        const stage = poStageLookup(data);
        const money = purchaseMoney(data);
        return data.pos.map((po) => {
          const m = money(po);
          const delivery = dayOf(po.delivery_date);
          const waiting = po.status === 'Issued' || po.status === 'Partially Received';
          return {
            id: po.id, po: [po.id], req: po.requirement_id || undefined, ids: [po.id], raw: [po],
            cells: {
              po: po.po_number, date: poDateOf(po), site: this.site(po.site_id, po.site_name), ...this.party(po.vendor_id, po.vendor_name), material: this.materialsOf([po.id]), items: po.items.map((l) => tidy(`${l.item_name} ${formatQty(l.quantity)} ${l.unit}`)).join('; '), lines: po.items.length,
              base: po.total_base_amount, gst: po.total_tax_amount, freight: po.total_freight, charges: po.total_other_charges, chargesGst: po.total_charges_tax, amount: po.grand_total || 0, advance: optional(po.advance_amount_paid), received: m.received, billed: m.invoiced, paid: m.paid, owed: m.outstanding,
              status: po.status, stage: stage(po), counted: yesNo(isCommittedPO(po)), delivery, daysLate: waiting && delivery && delivery < today ? daysBetween(delivery, today) : undefined, missing: m.missingDocs.map((d) => d.replace(`${po.po_number}: `, '')).join(', '),
              requirement: po.requirement_id || (po.without_requirement ? 'Without a requirement' : ''), raisedBy: tidy(po.created_by_name), approvedBy: tidy(po.approved_by_name), director: tidy(po.approving_director_name || po.td_approver_name), company: tidy(po.billing_company_name), vehicle: tidy(po.vehicle_number), challan: yesNo(po.challan_required), revisions: optional(po.revision_number), remarks: tidy(po.remarks), entered: dayOf(po.created_at),
            },
          };
        });
      }
      case 'order-items': {
        const [grnsOf, challansOf] = [indexBy(data.grns, (g) => g.po_id), indexBy(data.challans, (c) => c.po_id)];
        return data.pos.flatMap((po) => {
          const matrix = poDeliveryMatrix(po, challansOf.get(po.id) ?? [], grnsOf.get(po.id) ?? []);
          const common = { date: poDateOf(po), po: po.po_number, site: this.site(po.site_id, po.site_name), ...this.party(po.vendor_id, po.vendor_name), status: po.status, counted: yesNo(isCommittedPO(po)), delivery: dayOf(po.delivery_date), raisedBy: tidy(po.created_by_name) };
          const at = { po: [po.id], req: po.requirement_id || undefined, ids: [po.id] };
          const lines = po.items.map((l, i): ExploreRow => {
            const base = lineAmount(l.quantity, l.rate);
            const gst = lineTax(l.quantity, l.rate, l.gst_percent);
            const moved = matrix[i];
            return {
              id: `${po.id}#${l.id || i}#${i}`, ...at, raw: [l],
              cells: {
                ...common, material: this.material(po, l), item: tidy(l.item_name), specs: tidy(l.specifications), qty: l.quantity, unit: tidy(l.unit), rate: l.rate, gstPercent: l.gst_percent, base, gst, amount: roundMoney(base + gst), vehicle: tidy(l.for_vehicle_number || po.vehicle_number),
                receivedQty: moved?.received, leftQty: moved && po.status !== 'Cancelled' ? Math.max(0, subtractQty(moved.ordered, sumQty([moved.received, moved.closedShort]))) : undefined,
              },
            };
          });
          const rest = subtractMoney(po.grand_total || 0, sumMoney(lines.map((l) => l.cells.amount as number)));
          return rest ? [...lines, { id: `${po.id}#rest`, ...at, raw: [], cells: { ...common, material: FREIGHT, item: 'Freight, other charges and rounding', amount: rest } }] : lines;
        });
      }
      case 'rate-check': {
        const checks = this.rateChecks();
        return data.pos.flatMap((po) =>
          po.items.flatMap((l, i): ExploreRow[] => {
            const c = checks.get(`${po.id}|${i}`);
            if (!c) return [];
            return [{
              id: `${po.id}#${l.id || i}#${i}`, po: [po.id], req: po.requirement_id || undefined, ids: [po.id], raw: [l],
              cells: {
                date: poDateOf(po), po: po.po_number, site: this.site(po.site_id, po.site_name), ...this.party(po.vendor_id, po.vendor_name), material: this.material(po, l), item: tidy(l.item_name), result: rateResults(c), qty: l.quantity, unit: tidy(l.unit), rate: l.rate,
                lastRate: c.last?.rate, lastDay: c.last?.day, lastParty: tidy(c.last?.party), rise: c.rise, extra: c.extra, cheaperRate: c.cheaper?.rate, cheaperParty: tidy(c.cheaper?.party), cheaperDay: c.cheaper?.day, saving: c.saving,
                status: po.status, raisedBy: tidy(po.created_by_name), approvedBy: tidy(po.approved_by_name),
              },
            }];
          })
        );
      }
      case 'revisions':
        return data.revisions.map((r) => {
          const po = this.poById.get(r.po_id);
          return {
            id: r.id, po: [r.po_id], ids: [r.id], raw: [r],
            cells: { date: dayOf(r.revised_at), po: r.po_number, site: po && this.site(po.site_id, po.site_name), ...this.party(po?.vendor_id, po?.vendor_name), number: r.revision_number, by: tidy(r.revised_by_name), reason: tidy(r.reason), what: (r.changes_json ?? []).map(changeText).join('; '), before: r.previous_total, after: r.new_total, change: subtractMoney(r.new_total, r.previous_total), again: yesNo(r.required_reapproval) },
          };
        });
      case 'challans':
        return data.challans.map((c) => {
          const date = dayOf(challanDateOf(c));
          return {
            id: c.id, po: poIdsOf(c), req: c.requirement_id, ids: [c.id], raw: [c],
            cells: { ...this.challan(c), date, items: c.lines.map((l) => tidy(`${l.item_name} ${formatQty(l.qty_sent_site)} ${l.unit ?? ''}`)).join('; '), lines: c.lines.length, takenBy: tidy(c.taken_by_name), eway: tidy(c.eway_bill_number), receivedOn: dayOf(c.received_at), daysToReceive: daysBetween(date, dayOf(c.received_at)), receivedBy: tidy(c.received_by_name), refused: tidy(c.rejection_reason), enteredBy: tidy(c.created_by_name), remarks: tidy(c.remarks), entered: dayOf(c.created_at) },
          };
        });
      case 'challan-items':
        return data.challans.flatMap((c) =>
          c.lines.map((l, i): ExploreRow => {
            const po = this.poById.get(l.po_id || c.po_id);
            const came = l.qty_received_site;
            return {
              id: `${c.id}#${l.id || i}#${i}`, po: poIdsOf(c), req: c.requirement_id, ids: [c.id], raw: [l],
              cells: { ...this.challan(c), date: dayOf(challanDateOf(c)), item: tidy(l.item_name), shop: l.qty_received_shop, sent: l.qty_sent_site, received: came, short: came !== undefined && came < l.qty_sent_site ? subtractQty(l.qty_sent_site, came) : undefined, unit: tidy(l.unit || po?.items.find((x) => x.id === l.po_line_id)?.unit || (po && poLineOf(po, l.item_name)?.unit)), store: l.stock_store && STORE_SHORT[l.stock_store], forVehicle: tidy(l.for_vehicle_number) },
            };
          })
        );
      case 'deliveries': {
        const grns = new Map(data.grns.map((g) => [g.id, g]));
        return deliveryRows(data, ALL).map((r) => {
          const g = grns.get(r.id)!;
          const po = this.poById.get(g.po_id);
          const line = po && poLineOf(po, g.item_name, g.po_line_id);
          return {
            id: g.id, po: [g.po_id], req: g.requirement_id || po?.requirement_id || undefined, ids: [g.id], raw: [g],
            cells: {
              date: receivedDateOf(g), number: g.id, po: g.po_number, site: r.site, ...this.party(po?.vendor_id, r.party), material: po && line ? this.material(po, line) : undefined, item: tidy(g.item_name), ordered: g.qty_ordered, qty: g.qty_received, short: optional(g.short_qty), unit: tidy(g.unit), amount: r.amount, status: r.status,
              rest: g.short_choice === 'more_to_come' ? 'Still to come' : g.short_choice === 'will_not_come' ? 'Will not come' : undefined, vehicle: tidy(g.vehicle_number), receivedBy: tidy(g.received_by_name), verified: (g.verifications ?? []).map((v) => v.name).join(', '), proof: g.receipt_proof === 'none' ? 'None' : g.receipt_proof === 'one_file' ? 'One file' : 'Photos', kata: optional(g.kata_weight_net), remarks: tidy(g.remarks || g.discrepancy_notes || g.no_photo_reason), entered: dayOf(g.created_at),
            },
          };
        });
      }
      case 'returns':
        return data.returns.map((r) => ({
          id: r.id, po: [r.po_id], ids: [r.id], raw: [r],
          cells: { date: dayOf(r.created_at), number: r.return_number, po: r.po_number, site: this.site(r.site_id, r.site_name), ...this.party(r.vendor_id, r.vendor_name), material: this.materialsOf([r.po_id]), items: r.lines.map((l) => tidy(`${l.item_name} ${formatQty(l.qty_returned)} ${l.unit}`)).join('; '), reason: plainWords(r.reason), status: r.status, amount: r.debit_note_amount || 0, taken: r.credit_applied, left: r.credit_unapplied, challan: tidy(r.vendor_return_challan_number), enteredBy: tidy(r.created_by_name), remarks: tidy(r.remarks) },
        }));
      case 'bills': {
        const invoices = indexBy(data.invoices, (i) => (i.bill_group_id ? `${i.bill_group_id}|${i.site_id}` : i.id));
        const paymentOf = new Map(data.payments.map((p) => [p.id, p]));
        return billRows(data, ALL, 'bill date').map((r) => {
          const saved = invoices.get(r.id) ?? [];
          const old = saved.length ? undefined : paymentOf.get(r.id);
          const entered = dayOf(saved[0]?.created_at ?? old?.created_at);
          const compared = saved.filter((i) => i.po_amount !== undefined);
          return {
            id: r.id, po: r.poIds, ids: saved.length ? saved.map((i) => i.id) : [r.id], raw: saved.length ? saved : old ? [old] : [],
            cells: { date: r.day || undefined, number: r.number || 'No number', po: this.poNumbers(r.poIds ?? []), site: r.site, ...this.party(r.vendorId, r.party), material: this.materialsOf(r.poIds ?? []), amount: r.amount, poAmount: compared.length ? sumMoney(compared.map((i) => i.po_amount)) : undefined, difference: compared.length ? sumMoney(compared.map((i) => i.difference)) : undefined, why: names(saved.map((i) => differenceText(i) || undefined)).join('; '), status: r.status, file: saved.some((i) => i.files?.length) || old?.bill_photo_url ? 'Attached' : 'Missing', enteredBy: tidy(r.person), entered, daysToEnter: daysBetween(r.day, entered) },
          };
        });
      }
      case 'payments': {
        const [payments, advances] = [new Map(data.payments.map((p) => [p.id, p])), new Map(data.advances.map((a) => [a.id, a]))];
        const inGroup = indexBy(data.payments.filter((p) => p.bill_group_id), (p) => `${p.bill_group_id}|${p.site_id}`);
        return paymentRows(data, ALL).map((r) => {
          const one = payments.get(r.id.split('#')[0]);
          const raw = r.advance ? [advances.get(r.id)!] : one ? [one] : (inGroup.get(r.id.split('|').slice(0, 2).join('|')) ?? []);
          return {
            id: r.id, po: r.poIds, ids: raw.map((x) => x.id), raw,
            cells: { date: r.day || undefined, type: r.advance ? 'Advance' : 'Bill payment', number: r.number, po: this.poNumbers(r.poIds ?? []), site: r.site, ...this.party(r.vendorId, r.party), material: this.materialsOf(r.poIds ?? []), amount: r.amount, tds: optional(r.tds), mode: r.status, utr: tidy(r.utr), approvedBy: names(raw.map((x) => ('approved_by_name' in x ? x.approved_by_name : 'approved_by' in x ? x.approved_by : undefined))).join(', '), paidBy: tidy(r.person), entered: r.advance ? dayOf(advances.get(r.id)!.paid_at) : dayOf(one?.payment_parts?.[Number(r.id.split('#')[1])]?.at) },
          };
        });
      }
      case 'advances':
        return data.advances.map((a) => ({
          id: a.id, po: a.po_id ? [a.po_id] : [], req: a.requirement_id || undefined, ids: [a.id], raw: [a],
          cells: { date: dayOf(a.requested_at || a.created_at), po: a.po_number, site: this.site(a.site_id, a.site_name), ...this.party(a.vendor_id, a.vendor_name), amount: a.amount, percent: a.percent_of_po, status: a.status === 'Closed' ? 'Closed, part of the bill' : a.status, askedBy: tidy(a.requested_by_name), approvedBy: tidy(a.approved_by_name), paidOn: a.status === 'Paid' ? dayOf(advanceLedgerDate(a)) : undefined, paidBy: tidy(a.paid_by), mode: a.status === 'Paid' ? a.payment_mode : undefined, utr: tidy(a.utr_reference), why: tidy(a.rejected_reason || a.closed_reason), remarks: tidy(a.notes) },
        }));
      case 'owed': {
        const parts = owedAt(data, this.range.to < today ? this.range.to : today, today).rows;
        const poIds = new Map(parts.map((r) => [r.id, r.poIds ?? []]));
        return exportRows(data, 'owed', { from: this.range.from, to: this.range.to < today ? this.range.to : today }, today).map((r) => ({
          id: r.id, po: poIds.get(r.id), raw: [],
          cells: { ...this.listed(r), type: r.kind, due: r.due, daysLate: r.daysLate, age: r.status },
        }));
      }
      case 'credit-notes':
        return data.creditNotes.map((n) => ({
          id: n.id, po: [n.po_id], ids: [n.id], raw: [n],
          cells: { date: dayOf(n.created_at), number: n.credit_note_number, noteDate: dayOf(n.credit_note_date), bill: tidy(n.bill_number), po: n.po_number, site: this.site(n.site_id, n.site_name), ...this.party(n.vendor_id, n.vendor_name), amount: n.amount, taken: n.applied, left: optional(n.owes_back), reason: creditNoteReasonLabel(n.reason), remarks: tidy(n.reason_note || n.removed_reason), status: isCreditNoteActive(n) ? 'Active' : 'Deleted', enteredBy: tidy(n.created_by_name) },
        }));
      case 'stock':
        return data.stock.map((s) => {
          const moved = s.movements.map((m) => ({ ...inOutOf(m), kind: m.kind, day: dayOf(m.date) }));
          const shown = moved.filter((m) => m.kind !== 'opening' && this.inRange(m.day));
          const last = (way: 'in' | 'out') => moved.filter((m) => m[way] > 0 && m.kind !== 'opening').map((m) => m.day ?? '').sort().at(-1) || undefined;
          const [lastIn, lastOut] = [last('in'), last('out')];
          const worth = data.stockRate(s.item, s.unit, today, s.store);
          return {
            id: s.key, raw: [],
            cells: {
              item: s.item, store: STORE_SHORT[s.store], inHand: s.inHand, unit: s.unit, opening: optional(sumQty(moved.filter((m) => m.kind === 'opening').map((m) => m.in))), in: sumQty(shown.map((m) => m.in)), out: sumQty(shown.map((m) => m.out)), rate: worth?.rate, rateFrom: worth?.from, value: worth ? lineAmount(Math.max(0, s.inHand), worth.rate) : undefined,
              minimum: minLevelOf(s, data.stockLevels), level: s.inHand < 0 ? 'Below zero' : isLow(s, data.stockLevels) ? 'Running low' : s.inHand === 0 ? 'None left' : 'In stock', lastIn, lastOut, idle: daysBetween([lastIn, lastOut].filter(Boolean).sort().at(-1), today),
            },
          };
        });
      case 'stock-moves': {
        const siteOf = new Map(data.sites.map((s) => [s.code, s.name]));
        return data.stock.flatMap((s) =>
          withBalance(s.movements).map((m, i): ExploreRow => {
            const { in: came, out } = inOutOf(m);
            return { id: `${s.key}#${i}`, raw: [m], cells: { date: dayOf(m.date), item: s.item, store: STORE_SHORT[s.store], kind: MOVEMENT_LABEL[m.kind], in: came || undefined, out: out || undefined, balance: m.balance, unit: s.unit, site: m.site ? (siteOf.get(m.site) ?? m.site) : undefined, ref: tidy(m.ref), detail: tidy(m.detail) } };
          })
        );
      }
      case 'vehicles': {
        const diesel = indexBy(this.rows('diesel').filter((r) => this.inRange(r.cells.date) && r.cells.vehicle !== NO_VEHICLE), (r) => vehicleKey(String(r.cells.vehicle)));
        const facts = (k: string) => {
          const rows = diesel.get(k) ?? [];
          return { litres: sumQty(rows.map((r) => r.cells.qty as number)), unit: 'L', dieselAmount: sumMoney(rows.map((r) => r.cells.amount as number)), fills: new Set(rows.map((r) => r.cells.po)).size, };
        };
        const listed = new Set(data.vehicles.map((v) => vehicleKey(v.number)));
        return [
          ...data.vehicles.map((v): ExploreRow => {
            const cost = data.vehicleTotals.get(v.id);
            return { id: v.id, ids: [v.id], raw: [v], cells: { vehicle: v.number, type: tidy(v.type), site: v.site_id ? this.site(v.site_id, v.site_name) : tidy(v.site_name), active: yesNo(v.active), listed: 'Yes', ...facts(vehicleKey(v.number)), cost: cost?.amount, noRate: optional(cost?.noRate) } };
          }),
          ...[...diesel].filter(([k]) => !listed.has(k)).map(([k, rows]): ExploreRow => ({ id: `diesel:${k}`, raw: [], cells: { vehicle: String(rows[0].cells.vehicle), listed: 'No', ...facts(k) } })),
        ];
      }
      case 'diesel':
        return exportRows(data, 'diesel', ALL, today).map((r) => ({ id: r.id, po: [r.id.slice(0, r.id.lastIndexOf('#'))], raw: [], cells: this.listed(r) }));
      case 'sites': {
        const facts = this.placeTotals('site');
        const asked = indexBy(this.rows('requirements').filter((r) => this.inRange(r.cells.date) && r.cells.status !== 'Draft'), (r) => key(r.cells.site as string));
        return data.sites.map((s) => {
          const site = this.site(s.id, s.name);
          return { id: s.id, ids: [s.id], raw: [s], cells: { site, code: s.code, state: tidy(s.state), active: yesNo(s.active), incharge: tidy(s.incharge_name), phone: tidy(s.incharge_phone), requirements: asked.get(key(site))?.length ?? 0, ...facts(site), budget: optional(s.allocated_budget), address: tidy(s.address) } };
        });
      }
      case 'parties': {
        const facts = this.placeTotals('party');
        const known = new Set(data.vendors.map((v) => key(v.name)));
        const lastPO = new Map<string, string>();
        for (const r of this.rows('orders')) if (r.cells.counted === 'Yes') lastPO.set(key(r.cells.party as string), [lastPO.get(key(r.cells.party as string)) ?? '', String(r.cells.date)].sort()[1]);
        const oneTime = names(['orders', 'bills', 'payments'].flatMap((s) => this.rows(s as SetId).map((r) => r.cells.party as string))).filter((n) => !known.has(key(n)));
        return [
          ...data.vendors.map((v): ExploreRow => ({
            id: v.id, ids: [v.id], raw: [v],
            cells: { ...this.party(v.id, v.name), material: names(v.categories?.length ? v.categories : [v.category]), ...facts(v.name), lastPO: lastPO.get(key(v.name)), creditDays: v.credit_days, phone: tidy(v.phone), contact: tidy(v.contact_person), gstin: tidy(v.gstin), bankSaved: v.account_number && v.ifsc ? 'Saved' : 'Missing', bank: tidy(v.bank_name), account: tidy(v.account_number), ifsc: tidy(v.ifsc), address: tidy(v.address) },
          })),
          ...oneTime.map((n): ExploreRow => ({ id: `party:${key(n)}`, raw: [], cells: { ...this.party(undefined, n), material: [], ...facts(n), lastPO: lastPO.get(key(n)), bankSaved: 'Missing' } })),
        ];
      }
      case 'items': {
        const lines = this.rows('order-items').filter((r) => r.cells.counted === 'Yes' && r.cells.material !== FREIGHT && this.inRange(r.cells.date) && (r.cells.qty as number) > 0);
        return [...indexBy(lines, (r) => rateItemKey(String(r.cells.item), String(r.cells.unit)))].map(([k, rows]): ExploreRow => {
          const last = [...rows].sort((a, b) => String(b.cells.date).localeCompare(String(a.cells.date)))[0].cells;
          const rates = rows.map((r) => r.cells.rate as number).filter((r) => r > 0);
          const [lowest, highest] = rates.length ? [rates.reduce((a, b) => Math.min(a, b)), rates.reduce((a, b) => Math.max(a, b))] : [];
          const priced = rows.filter((r) => (r.cells.rate as number) > 0);
          const count = (f: string) => new Set(rows.map((r) => key(r.cells[f] as string))).size;
          return {
            id: k, raw: [],
            cells: { item: last.item, material: last.material, qty: sumQty(rows.map((r) => r.cells.qty as number)), unit: last.unit, amount: sumMoney(rows.map((r) => r.cells.base as number)), average: priced.length ? sumMoney(priced.map((r) => r.cells.base as number)) / sumQty(priced.map((r) => r.cells.qty as number)) : undefined, lowest, highest, spread: lowest && highest ? Math.round(((highest - lowest) / lowest) * 1000) / 10 : undefined, last: last.rate, lastDay: last.date, lastParty: last.party, orders: count('po'), parties: count('party'), sites: count('site') },
          };
        });
      }
      case 'people': {
        const by = (id: SetId, f: string, keep: (r: ExploreRow) => boolean = () => true) => indexBy(this.rows(id).filter((r) => this.inRange(r.cells.date) && keep(r)), (r) => key(r.cells[f] as string));
        const steps = indexBy(data.audit, (a) => a.actor_id);
        const [asked, ordered, received] = [by('requirements', 'raisedBy'), by('orders', 'raisedBy', (r) => r.cells.counted === 'Yes'), by('deliveries', 'receivedBy')];
        return data.users.map((u) => {
          const mine = (steps.get(u.id) ?? []).map((a) => dayOf(a.created_at));
          const pos = ordered.get(key(u.name)) ?? [];
          return {
            id: u.id, ids: [u.id], raw: [withoutPin(u)],
            cells: { person: tidy(u.name), role: ROLE_WORDS[u.role] ?? plainWords(u.role), phone: tidy(u.phone), account: u.account_status ?? 'Approved', site: names((u.assigned_site_ids ?? []).map((s) => this.site(s))), material: names(u.assigned_materials ?? []), head: names(headNamesOf(u)), steps: mine.filter((d) => this.inRange(d)).length, requirements: asked.get(key(u.name))?.length ?? 0, orders: pos.length, ordered: sumMoney(pos.map((r) => r.cells.amount as number)), receipts: received.get(key(u.name))?.length ?? 0, last: mine.filter(Boolean).sort().at(-1) },
          };
        });
      }
      case 'activity': {
        const about = this.subjects();
        return data.audit.map((a) => {
          const on = about(a);
          return {
            id: a.id, ids: [a.id], po: on.po, req: on.req, raw: [a],
            cells: { date: dayOf(a.created_at), time: timeOf(a.created_at), person: tidy(a.actor_name), role: ROLE_WORDS[a.actor_role] ?? plainWords(a.actor_role), action: actionWords(a), on: plainWords(a.entity_type), number: on.name, site: on.site, party: on.party, from: tidy(a.from_status), to: tidy(a.to_status), comment: tidy(a.comment) },
          };
        });
      }
      case 'deleted':
        return data.audit.filter((a) => a.action === 'ENTRY_DELETED').map((a) => {
          const kept = deletedOf(a);
          return {
            id: a.id, ids: [a.entity_id], raw: [a],
            cells: { date: dayOf(a.created_at), time: timeOf(a.created_at), number: kept.label, on: plainWords(kept.kind ?? a.entity_type), person: tidy(a.actor_name), comment: tidy(kept.remark ?? a.comment), more: optional(kept.entries.length), with: kept.entries.map((e) => tidy(`${e.label}${e.detail ? `, ${e.detail}` : ''}`)).join('; '), amount: optional(kept.amount), paid: optional(kept.paid) },
          };
        });
      case 'bank-changes': {
        const vendors = new Map(data.vendors.map((v) => [v.id, v]));
        return data.audit.filter((a) => a.entity_type === 'vendor' && /^bank details/i.test(a.action)).map((a) => ({
          id: a.id, ids: [a.entity_id], raw: [a],
          cells: { date: dayOf(a.created_at), time: timeOf(a.created_at), ...this.party(a.entity_id, vendors.get(a.entity_id)?.name ?? a.comment?.split(':')[0]), action: actionWords(a), person: tidy(a.actor_name), comment: tidy(a.comment) },
        }));
      }
    }
  }

  /** What a line of the history is about, by the name people know it by, with its site and party. */
  private subjects(): (a: AuditLog) => { name: string; site?: string; party?: string; po?: string[]; req?: string } {
    const { data } = this;
    const byId = <T extends { id: string }>(list: readonly T[]) => new Map(list.map((x) => [x.id, x]));
    const [reqs, grns, challans, payments, invoices, advances] = [byId(data.requirements), byId(data.grns), byId(data.challans), byId(data.payments), byId(data.invoices), byId(data.advances)];
    const returns = byId(data.returns);
    const [vendors, sites, users, vehicles] = [byId(data.vendors), byId(data.sites), byId(data.users), byId(data.vehicles)];
    const ofPO = (id: string | undefined) => {
      const po = id ? this.poById.get(id) : undefined;
      return po ? { site: this.site(po.site_id, po.site_name), party: tidy(po.vendor_name), po: [po.id], req: po.requirement_id || undefined } : {};
    };
    return (a) => {
      const id = a.entity_id;
      if (a.action === 'ENTRY_DELETED') return { name: deletedOf(a).label };
      const po = this.poById.get(id);
      if (po) return { name: po.po_number, ...ofPO(id) };
      const req = reqs.get(id);
      if (req) return { name: req.id, site: this.site(req.site_id, req.site_name), req: req.id };
      const challan = challans.get(id);
      if (challan) return { name: challan.challan_number, ...ofPO(challan.po_id), site: this.site(challan.site_to_id, challan.site_to_name) };
      const grn = grns.get(id);
      if (grn) return { name: grn.id, ...ofPO(grn.po_id) };
      const bill = payments.get(id) ?? invoices.get(id);
      if (bill) {
        const number = bill.invoice_number || ('bill_number' in bill ? bill.bill_number : '');
        return { name: number ? `Bill ${number}` : bill.po_number, ...ofPO(bill.po_id), site: this.site(bill.site_id, bill.site_name), party: tidy(bill.vendor_name) };
      }
      const advance = advances.get(id);
      if (advance) return { name: advance.po_number ? `Advance on ${advance.po_number}` : id, ...ofPO(advance.po_id), site: this.site(advance.site_id, advance.site_name), party: tidy(advance.vendor_name) };
      const sentBack = returns.get(id);
      if (sentBack) return { name: sentBack.return_number, ...ofPO(sentBack.po_id) };
      const vendor = vendors.get(id);
      if (vendor) return { name: tidy(vendor.name), party: tidy(vendor.name) };
      return sites.has(id) ? { name: this.site(id), site: this.site(id) } : { name: tidy(users.get(id)?.name ?? vehicles.get(id)?.number) || id };
    };
  }

  private challan(c: ExploreData['challans'][number]): Record<string, Cell> {
    const poIds = poIdsOf(c);
    return { number: c.challan_number, from: tidy(c.site_from_name), site: this.site(c.site_to_id, c.site_to_name), party: c.stock_issue ? undefined : tidy(c.vendor_name), po: c.stock_issue ? undefined : this.poNumbers(poIds) || tidy(c.po_number), source: c.stock_issue ? 'Head Office stock' : 'Vendor', status: c.status ?? 'Received', vehicle: tidy(c.vehicle_number) };
  }

  /** What was ordered, received, billed, paid and is owed at each site or with each party, from the lists of the same name. */
  private placeTotals(field: 'site' | 'party') {
    const across = field === 'site' ? 'party' : 'site';
    const by = (id: SetId, keep: (r: ExploreRow) => boolean) => indexBy(this.rows(id).filter(keep), (r) => key(r.cells[field] as string));
    const dated = (r: ExploreRow) => this.inRange(r.cells.date);
    const [orders, received, billed, paid, owed] = [by('orders', (r) => dated(r) && r.cells.counted === 'Yes'), by('deliveries', dated), by('bills', dated), by('payments', dated), by('owed', () => true)];
    return (name: string): Record<string, Cell> => {
      const sum = (m: Map<string, ExploreRow[]>) => sumMoney((m.get(key(name)) ?? []).map((r) => r.cells.amount as number));
      const pos = orders.get(key(name)) ?? [];
      return { orders: pos.length, ordered: sum(orders), received: sum(received), billed: sum(billed), paid: sum(paid), owed: sum(owed), [across === 'party' ? 'parties' : 'sites']: new Set(pos.map((r) => key(r.cells[across] as string))).size };
    };
  }
}

const REQUIREMENT_WORDS: Record<SiteRequirement['status'], string> = { Draft: 'Draft', Submitted: 'Waiting for approval', Approved: 'Approved', Rejected: 'Rejected', Query: 'Query raised' };

const requirementMaterials = (r: SiteRequirement) => names(r.categories?.length ? r.categories : r.items?.length ? r.items.map((l) => l.category) : [r.item_category]);
function requirementText(r: SiteRequirement): string {
  const lines = r.items ?? [];
  if (lines.length) return lines.map((l) => tidy(`${l.item_name} ${formatQty(l.quantity)} ${l.unit}`)).join('; ');
  return tidy(`${r.item_details?.item_name || r.item_category} ${requirementQuantityText(r)}`);
}

/** What a delete's history line kept of it (db-store.ts, deleteEntry). */
function deletedOf(a: AuditLog) {
  const meta = (a.metadata ?? {}) as { kind?: string; root?: { label?: string; amount?: number }; entries?: { label: string; detail?: string }[]; remark?: string; paid?: number };
  return { label: tidy(meta.root?.label) || a.entity_id, amount: meta.root?.amount, kind: meta.kind, entries: meta.entries ?? [], remark: meta.remark, paid: meta.paid };
}

const poIdsOf = (c: { po_id: string; po_ids?: string[] }) => [...new Set([c.po_id, ...(c.po_ids ?? [])].filter(Boolean))];

function timeOf(iso: string): string | undefined {
  const at = new Date(iso);
  return iso.length > 10 && !Number.isNaN(at.getTime()) ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : undefined;
}

function withoutPin(u: UserProfile): object {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { pin, ...rest } = u;
  return rest;
}
