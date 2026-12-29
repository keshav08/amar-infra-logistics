import { auditToKeep, MAX_DEVICE_AUDIT, packRecords, unpackRecords, type PackedRecords } from './device-storage';
import { GRN_VERIFIERS_NEEDED, grnVerifierIds, isGRNVerifier, paymentVerifyHold, verifierChoices, verifiersPending, waitsForVerifier } from './grn-verify';
import {
  SiteMaster,
  ItemMaster,
  VendorMaster,
  SiteRequirement,
  PurchaseOrder,
  GoodsReceiptNote,
  PaymentRecord,
  AdvancePaymentRecord,
  StockLedgerEntry,
  DieselConsumptionEntry,
  AuditLog,
  RequirementStatus,
  POStatus,
  PaymentMode,
  UserRole,
  Challan,
  ChallanLine,
  GRNAttachments,
  ReceiptProof,
  AttachmentTimestamps,
  GRNDiscrepancy,
  Invoice,
  InvoicingClosure,
  POShortClosure,
  ShortReceiptChoice,
  PurchaseReturn,
  VendorCreditNote,
  Vehicle,
  AuditMark,
  SavedView,
  FollowedRequirement,
  PORevision,
  UserItemPermission,
  FinalChecklistStatus,
  UserProfile,
  NotificationRecord,
  NotificationType,
  AppSettings, BillingCompany,
  WaitsFor,
  ChallanEditChanges,
  ChallanEditRecord,
} from '@/types';
import { roleName } from '@/lib/role-name';
import { applyChallanEdit, challanEditProblem, changeSummary, changesProblem, editHolder, newEditRequest } from './challan-edit';
import { extraForStore, receivedFromShopBefore, sentToSiteBefore, tdChallanFigures } from './td-challan';
import { apiFetch } from './api-client';
import { ENGINEER_MAX_AGE_MS, MAX_AGE_MS, clearServerCopy, keepServerCopy, loadServerCopy, resumeFrom, withChanges } from './server-copy';
import { isInHouseStoreCategory } from './inhouse-store';
import { DIRECTOR_NOTICES, directorIsTold, type DirectorNotice } from './notice-routing';
import { asksBillingCompany, billingCompanies, billingCompanyFields, cleanBillingCompanies } from './billing-company';
import { lifeRows, stepDaysOf, type TimedStep } from './requirement-lifecycle';
import { STORE_CHANGES, ViewOnlyError, isViewOnly } from './view-only';
import { fleetNumberProblem, previewFleetImport, purchaseRates, vehicleHistory, vehicleKey, vehicleTotal, type FleetImportPreview, type VehicleHistoryRow } from './fleet';
import { allocateBillPayment, billGroupOutstanding, billGroupProblem, billGroupRows, newBillGroupId, splitByReceivedValue } from './invoice-group';
import { billPayment, deliveriesAwaitingInvoice, deliveriesCoveredBy, deliveryValueOf, foldDeliveries, splitForPartBill } from './invoice-billing';
import {
  CLOSING_REASONS,
  differenceNeedsReason,
  differenceText,
  invoiceDifferenceProblem,
  paymentNeedsDirectorForDifference,
} from './invoice-difference';
import { posAwaitingInvoice } from './invoice-queue';
import { MARK_NOTE_MAX, markKey, type HeldMark } from './audit-marks';
import { duplicateInvoiceMessage, findDuplicateInvoice, loggedBills } from './invoice-numbers';
import { shouldDeliverNotification } from './notification-routing';
import { poTakesVehicleNumber, poVehicleNumberProblem, isDieselLine, isDirectBillPO } from './diesel-po';
import { directBillDelivery } from './direct-bill';
import { chargesText } from './po-charges';
import { poLinesProblem } from './po-lines';
import { changeText, lineChanges, lineRemovalProblem } from './po-revision';
import { MATERIAL_TYPES, materialTypeFor } from './material-types';
import {
  INITIAL_SITES,
  INITIAL_ITEMS,
  INITIAL_VENDORS,
  INITIAL_REQUIREMENTS,
  INITIAL_POS,
  INITIAL_GRNS,
  INITIAL_PAYMENTS,
  INITIAL_ADVANCE_PAYMENTS,
  INITIAL_STOCK_LEDGER,
  INITIAL_DIESEL_LOGS,
  INITIAL_AUDIT_LOGS,
  INITIAL_CHALLANS,
  INITIAL_INVOICES,
  INITIAL_PURCHASE_RETURNS,
  INITIAL_PO_REVISIONS,
  INITIAL_USER_ITEM_PERMISSIONS,
  DEMO_USERS,
} from './seed-data';
import { offlineSyncManager } from './offline-sync';
import {
  advanceAmountFor,
  advanceRequestProblem,
  owedOnUntouchedBills,
  poTakesAdvance,
  isAdvanceOpen,
  advanceToTakeOffTasks,
  allocateCredit,
  applyDebitNote,
  availableReturnCredit,
  findPOLine,
  invoiceSettlement,
  isAwaitingInvoice,
  outstandingAmountOf,
  paymentReleaseAllowed,
  poDeliveryMatrix,
  poNetPosition,
  poReceiptStatus,
  type DeliveryMatrixLine,
  type PONetPosition,
} from './finance';
import { formatQty, lineValueAt, roundMoney, roundQty, subtractMoney, subtractQty, sumMoney, sumQty } from './amounts';
import { shortBy, shortLineText, shortReceiptProblem, type ReceiptLineCheck } from './short-receipt';
import { grnPhotosRequired, receiptProofFields, receiptProofProblem } from './grn-rules';
import { getEffectiveSiteScope, isRequirementVisibleToUser, isSiteVisibleToUser } from './access-scope';
import { formatDate, formatINR, formatVehicleNumber, todayDateKey, vehicleNumberProblem } from './utils';
import { buildReceiptPayment } from './receipt-payment';
import { renameLegacySiteNames } from './legacy-site-names';
import { highestRecordNumbers, mergeHighestNumbers, plainRecordNumber } from './record-numbers';
import { deleteRefusal, keptCreditRow, planEntryDeletion, type DeletableKind, type DeletePlan } from './entry-delete';
import { withPaymentPart } from './payment-parts';
import {
  STORES,
  HEAD_OFFICE_FROM,
  HEAD_OFFICE_SITE_ID,
  HEAD_OFFICE_STOCK_VENDOR_ID,
  OPENING_STOCK_CATEGORY,
  STOCK_COUNT_CATEGORY,
  STOCK_COUNT_REASONS,
  challanLineReturn,
  headOfficeSiteIds,
  headOfficeStock,
  isHeadOfficeChallan,
  STORE_NAME,
  isStoreId,
  mergedItemKey,
  storeItemKey,
  storeOfReceipt,
  storeOfRow,
  openingStockIndex,
  openingStockOf,
  openingTakenMessage,
  overIssueMessage,
  overIssued,
  stockCountDetail,
  takesFromHeadOfficeStock,
  type HeadOfficeItem,
  type StoreId,
} from './head-office-stock';
import { awaitsOrder, requirementServing, type Serving } from './stock-issue';
import { FROM_STOCK, challanGroupProblem, nextChallanNumber, nextMergedChallanNumber } from './challan-group';
import { previewOpeningImport, type OpeningImportPreview, type OpeningImportRow } from './opening-stock-import';
import { cleanDirectorNames, directorChoices, type DirectorChoice } from './directors';
import { advanceDetailsProblem, paidOnProblem, type AdvanceRecordInput } from './advance-record';
import {
  applyCreditNoteToPayment,
  creditNoteEffect,
  creditNoteRoom,
  creditNoteTooBig,
  creditNoteFormProblem,
  creditNoteNumberTaken,
  creditNoteReasonLabel,
  isCreditNoteActive,
  returnsForCreditNote,
  shortReceiptsForCreditNote,
  type CreditNoteInput,
} from './credit-notes';
import { canAddParty, findSameParty, tidyPartyName } from './party-add';
import { creditDaysProblem } from './payment-due';
import { bankDetailsChanged, bankDetailsProblem, canEditBankDetails, hasBankDetails, maskAccount, tidyBankDetails, type PartyBankDetails } from './party-bank';
import { afterPush, showsRefusal, withDismissed, withServerCopy, type NotSavedEntry, type Rec } from './not-saved';
import { recordKey, waitingOn, waitsToSend } from './waits-for';
import { purchasePersons, requirementSubject } from './purchase-person';
import { headIdsOf, headNamesOf, linkToHeads } from './purchase-team';
import { isStorePurchase, itemsText, poDestination, siteOfStore, storeMaterialProblem, storeNameOf } from './store-purchase';
import {
  TD_PERSON,
  TD_PERSON_NAME,
  hasFullRights,
  mayOrderWithoutRequirement,
  isTDOwnRequirement,
  isTDRequirement,
  isTransportAccount,
  isTransportSite,
  mayApproveTDRequirement,
  mayCountStock,
  mayEnterOpeningStock,
  mayIssueFromStock,
  keepsStore,
  storeOfAccount,
  receivesAtSite,
  purchaseHeadReceivesOn,
  takesTDSettings,
  tdApproverText,
  tdApprovers,
  transportAccounts,
  type TDFlags,
} from './transport-dept';
import { headsToSave, itemHeadsOf, withOwnerPersons } from './item-heads';
import { itemNameSuggestions, tidyUnit, unitsFrom } from './po-units';
import { lowStockText, newlyLow } from './stock-view';
import { seesStore, withStores, wrongStoreLine } from './stock-rights';
import { APP_SETTINGS_ID, DEFAULT_APP_SETTINGS, requiredByProblem, requirementDateProblem } from './requirement-date';
import { deliveryDateProblem, mayBackDate, poDateOf, poDateProblem, stepBeforeApproval, stepBeforePayment, stepBeforePODate, stepBeforeReceipt, stepDateProblem, type StepBefore } from './step-dates';
import { referenceMissing, referenceWord } from './payment-reference';

const DEVICE_TAG_KEY = 'siteprocure_device_tag';
/** Highest record numbers used anywhere, from the server: kept so numbers made offline still count on from them. */
const RECORD_NUMBERS_KEY = 'siteprocure_record_numbers';

/**
 * Next number in a record series such as REQ-2026-028: one past the highest number this device has seen (never
 * below `floor`), followed by this device's tag, e.g. REQ-2026-028-K7. Two devices that have not yet synced each
 * other's records pick the same number, so the tag keeps their records from overwriting each other in Neon.
 */
export function nextRecordNumber(prefix: string, existingIds: string[], width: number, floor: number, deviceTag: string): string {
  let highest = floor - 1;
  for (const id of existingIds) {
    if (!id?.startsWith(prefix)) continue;
    const n = parseInt(id.slice(prefix.length), 10);
    if (Number.isFinite(n) && n > highest) highest = n;
  }
  return `${prefix}${String(highest + 1).padStart(width, '0')}-${deviceTag}`;
}

function normaliseName(name: string): string {
  return name.toLowerCase().replace(/\b(sir|ji)\b/g, '').replace(/[^a-z0-9]/g, '');
}

/** Fallback when no company-level re-approval threshold is configured. */
export const DEFAULT_REAPPROVAL_THRESHOLD_PCT = 10;

/**
 * Whether receipts (and returns, and deleted receipts) count on a stock ledger row. Not on Head Office opening stock:
 * that row holds the opening figure, the Director's alone to change, and Head Office stock counts each receipt from
 * the receipt itself (13 Dec). Before, a receipt into stock by anyone else was refused there and showed "Not saved".
 */
const countsReceipts = (row: Pick<StockLedgerEntry, 'item_category'>) => row.item_category !== OPENING_STOCK_CATEGORY;

const STORAGE_KEYS = {
  SITES: 'siteprocure_sites',
  ITEMS: 'siteprocure_items',
  VENDORS: 'siteprocure_vendors',
  REQUIREMENTS: 'siteprocure_requirements',
  POS: 'siteprocure_pos',
  GRNS: 'siteprocure_grns',
  PAYMENTS: 'siteprocure_payments',
  ADVANCE: 'siteprocure_advance',
  STOCK: 'siteprocure_stock',
  DIESEL: 'siteprocure_diesel',
  AUDIT: 'siteprocure_audit',
  CHALLANS: 'siteprocure_challans',
  INVOICES: 'siteprocure_invoices',
  RETURNS: 'siteprocure_returns',
  CREDIT_NOTES: 'siteprocure_credit_notes',
  REVISIONS: 'siteprocure_po_revisions',
  PERMISSIONS: 'siteprocure_permissions',
  USERS: 'siteprocure_users',
  NOTIFICATIONS: 'siteprocure_app_notifications',
  SETTINGS: 'siteprocure_settings',
  VEHICLES: 'siteprocure_vehicles',
  VIEWS: 'siteprocure_views',
};

/**
 * Sample records and the demo accounts are loaded only outside production builds (development and tests).
 * A production device starts empty and downloads what its signed-in user may see.
 */
const SAMPLE_DATA = process.env.NODE_ENV !== 'production';
const sample = <T,>(records: T[]): T[] => (SAMPLE_DATA ? records : []);

/** The account whose data this device holds; another account signing in starts from an empty store. */
const DEVICE_OWNER_KEY = 'siteprocure_device_owner';

/**
 * The stock rows Neon holds, packed (see device-storage.ts), with the account they are for. Rows it does not hold yet
 * stay as plain records under STORAGE_KEYS.STOCK, where an older version of the app finds them too.
 */
const STOCK_PACKED_KEY = 'siteprocure_stock_packed';

/** Newest notifications kept on a device; older ones stay in Neon but are not loaded. */
const MAX_NOTIFICATIONS = 150;

/** Records removed on this device that Neon has not been told about yet (see removeRecords). */
const PENDING_REMOVALS_KEY = 'siteprocure_pending_removals';
/** Entries the server refused, and the notices already dismissed (12 Dec: "Not saved"). */
const NOT_SAVED_KEY = 'siteprocure_not_saved';
const NOT_SAVED_DISMISSED_KEY = 'siteprocure_not_saved_dismissed';

/**
 * The notices a device keeps: the newest MAX_NOTIFICATIONS for the account signed in on it, and as many of others'
 * (those it sent, waiting to sync). Others' notices no longer push the reader's own out, so their bell count does not
 * fall as other people work (QA 1313).
 */
function newestNotifications(
  list: NotificationRecord[],
  reader?: Pick<UserProfile, 'id' | 'name' | 'role'>
): NotificationRecord[] {
  const newest = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!reader) return newest.slice(0, MAX_NOTIFICATIONS);
  const mine = newest.filter((n) => shouldDeliverNotification(n, reader));
  const keep = new Set([...mine.slice(0, MAX_NOTIFICATIONS), ...newest.filter((n) => !shouldDeliverNotification(n, reader)).slice(0, MAX_NOTIFICATIONS)]);
  return newest.filter((n) => keep.has(n));
}

type StoreListener = () => void;
/** What goes out of Head Office stock on one challan. */
interface StockIssueInput {
  /** forVehicleId: the fleet vehicle the line is for (client 15 Dec, item 3), optional. */
  lines: { itemName: string; unit: string; qty: number; /** What the site asked for, optional. */ requirement?: number; forVehicleId?: string; store?: StoreId }[];
  vehicleNumber: string;
  /** General items, for no vehicle: whichever truck carries them. */
  general?: boolean;
  /** Who took the goods, optional (Sunny, 22 Dec). */
  takenByName?: string;
  date: string;
  remarks?: string;
}
type NoticePayload = Parameters<DatabaseStore['broadcastNotification']>[0];

type RealtimeNotificationListener = (payload: {
  type: NotificationType;
  title: string;
  message: string;
  data: unknown;
  targetRoles?: UserRole[];
  targetUserIds?: string[];
  targetNames?: string[];
}) => void;

class DatabaseStore {
  private sites: SiteMaster[] = [];
  private items: ItemMaster[] = [];
  private vendors: VendorMaster[] = [];
  private requirements: SiteRequirement[] = [];
  private pos: PurchaseOrder[] = [];
  private grns: GoodsReceiptNote[] = [];
  private payments: PaymentRecord[] = [];
  private advancePayments: AdvancePaymentRecord[] = [];
  private stockLedger: StockLedgerEntry[] = [];
  private dieselLogs: DieselConsumptionEntry[] = [];
  private auditLogs: AuditLog[] = [];
  private challans: Challan[] = [];
  private invoices: Invoice[] = [];
  private purchaseReturns: PurchaseReturn[] = [];
  private creditNotes: VendorCreditNote[] = [];
  private vehicles: Vehicle[] = [];
  private views: SavedView[] = [];
  private poRevisions: PORevision[] = [];
  private userItemPermissions: UserItemPermission[] = [];
  private users: UserProfile[] = [];
  private notifications: NotificationRecord[] = [];
  /** By collection: records removed here, sent to Neon marked deleted with the collection's next push. */
  private pendingRemovals: Record<string, Array<{ id: string; deleted_at: string; updated_at: string }>> = {};
  /** Entries the server refused: they stay on this device only, and it says so until dismissed or saved. */
  private notSaved: NotSavedEntry[] = [];
  private notSavedDismissed: string[] = [];
  /**
   * Each record as this device last held it (loaded or downloaded), and the records a person's action changed here
   * this session: only their refusals are shown as not saved, not copies the device sends again.
   */
  private localJson: Record<string, Map<string, string>> = {};
  private changedHere = new Set<string>();
  /** The Director's settings for everyone: a list of one record, synced like any other collection. */
  private appSettings: AppSettings[] = [];
  private checklistOverrides: Record<string, { reason: string; by: string; at: string }> = {};

  private listeners: Set<StoreListener> = new Set();
  private notificationListeners: Set<RealtimeNotificationListener> = new Set();
  /** While a bill for several POs is approved or paid, its per-PO notices are held here and sent as one (oneNoticePerBill). */
  private heldNotices: NoticePayload[] | null = null;
  private initialized: boolean = false;
  private enableRemoteSync: boolean = false;
  private syncTimers: Record<string, ReturnType<typeof setTimeout>> = {};
  private lastHydratedAt: string | null = null;
  /** What the server said this account sees, at the last download. */
  private readScope?: string;
  private firstSyncDone = false;
  private warnedStorageFull = false;
  private unkeptLocally = new Set<string>();
  /** The copy of each record Neon is known to hold (JSON by id, per collection); only records that differ are pushed. */
  private syncedJson: Record<string, Map<string, string>> = {};
  /** Stock rows loaded from this device's packed copy: Neon held them, though this session has not downloaded them yet. */
  private packedStockJson = new Map<string, string>();
  /** The version of a record Neon refused for good (JSON by id, per collection): not sent again unless changed. */
  private refusedJson: Record<string, Map<string, string>> = {};
  /** Collections holding a notice or history line that waits for a record Neon does not hold yet (see waits-for.ts). */
  private waitingCollections = new Set<string>();
  /** Saves go to the server one request at a time, in the order they were made (a receipt before its payment). */
  private pushQueue: Promise<unknown> = Promise.resolve();
  private signedOutListeners: Set<() => void> = new Set();
  private cachedDeviceTag: string | null = null;
  private knownHighestNumbers: Record<string, number> | null = null;

  constructor() {
    this.init();
  }

  private init() {
    if (this.initialized) return;

    if (typeof window !== 'undefined') {
      try {
        this.sites = this.load(STORAGE_KEYS.SITES, INITIAL_SITES);
        this.items = this.load(STORAGE_KEYS.ITEMS, INITIAL_ITEMS);
        this.vendors = this.load(STORAGE_KEYS.VENDORS, INITIAL_VENDORS);
        this.requirements = this.load(STORAGE_KEYS.REQUIREMENTS, sample(INITIAL_REQUIREMENTS));
        this.pos = this.load(STORAGE_KEYS.POS, sample(INITIAL_POS));
        this.grns = this.load(STORAGE_KEYS.GRNS, sample(INITIAL_GRNS));
        this.payments = this.load(STORAGE_KEYS.PAYMENTS, sample(INITIAL_PAYMENTS));
        this.pendingRemovals = this.load(PENDING_REMOVALS_KEY, {});
        this.notSaved = this.load(NOT_SAVED_KEY, []);
        this.notSavedDismissed = this.load(NOT_SAVED_DISMISSED_KEY, []);
        this.advancePayments = this.load(STORAGE_KEYS.ADVANCE, sample(INITIAL_ADVANCE_PAYMENTS));
        this.stockLedger = this.loadStock();
        this.dieselLogs = this.load(STORAGE_KEYS.DIESEL, sample(INITIAL_DIESEL_LOGS));
        this.auditLogs = this.load(STORAGE_KEYS.AUDIT, sample(INITIAL_AUDIT_LOGS));
        this.challans = this.load(STORAGE_KEYS.CHALLANS, sample(INITIAL_CHALLANS));
        this.invoices = this.load(STORAGE_KEYS.INVOICES, sample(INITIAL_INVOICES));
        this.purchaseReturns = this.load(STORAGE_KEYS.RETURNS, sample(INITIAL_PURCHASE_RETURNS));
        this.creditNotes = this.load<VendorCreditNote[]>(STORAGE_KEYS.CREDIT_NOTES, []);
        this.vehicles = this.load<Vehicle[]>(STORAGE_KEYS.VEHICLES, []);
        this.views = this.load<SavedView[]>(STORAGE_KEYS.VIEWS, []);
        this.poRevisions = this.load(STORAGE_KEYS.REVISIONS, sample(INITIAL_PO_REVISIONS));
        this.userItemPermissions = this.load(STORAGE_KEYS.PERMISSIONS, INITIAL_USER_ITEM_PERMISSIONS);
        this.notifications = this.load<NotificationRecord[]>(STORAGE_KEYS.NOTIFICATIONS, []);
        this.appSettings = this.load<AppSettings[]>(STORAGE_KEYS.SETTINGS, []);
        this.users = this.load(
          STORAGE_KEYS.USERS,
          sample(DEMO_USERS.map((u) => ({ ...u, pin: u.pin || '1234', account_status: 'Approved' as const })))
        );
        this.migrateLegacySiteNames();
        // Ensure live Admin Karan is present and remove legacy demo accounts
        const liveDemoIds = new Set(DEMO_USERS.map((u) => u.id));
        this.users = this.users.filter(
          (u) => liveDemoIds.has(u.id) || !u.id.startsWith('user-pm-') && !['user-engineer', 'user-purchaser', 'user-director', 'user-store', 'user-yogesh', 'user-spares', 'user-anay'].includes(u.id)
        );
        sample(DEMO_USERS).forEach((demo) => {
          if (!this.users.some((u) => u.id === demo.id)) {
            this.users.unshift({ ...demo, pin: demo.pin || '1234', account_status: 'Approved' });
          }
        });
        this.save(STORAGE_KEYS.USERS, this.users);

        // Synchronize and merge official sites & items from resource lists
        INITIAL_SITES.forEach((initSite) => {
          const idx = this.sites.findIndex((s) => s.id === initSite.id || s.code === initSite.code);
          if (idx === -1) {
            this.sites.push(initSite);
          } else {
            // The official list wins where it has a value; a blank in it (details still to come) keeps what the app holds
            this.sites[idx].name = initSite.name;
            if (initSite.address) this.sites[idx].address = initSite.address;
            if (initSite.incharge_name) this.sites[idx].incharge_name = initSite.incharge_name;
            if (initSite.incharge_phone) this.sites[idx].incharge_phone = initSite.incharge_phone;
            if (initSite.remarks) this.sites[idx].remarks = initSite.remarks;
          }
        });

        INITIAL_ITEMS.forEach((initItem) => {
          const idx = this.items.findIndex((i) => i.id === initItem.id || i.category === initItem.category);
          if (idx === -1) {
            this.items.push(initItem);
          } else {
            this.items[idx].responsible_person = initItem.responsible_person;
            // A master category renamed in the code (e.g. "Mess Items" to "Mess Item") is renamed on every device
            if (this.items[idx].id === initItem.id) this.items[idx].category = initItem.category;
          }
        });

        INITIAL_VENDORS.forEach((initVendor) => {
          const idx = this.vendors.findIndex((v) => v.id === initVendor.id);
          if (idx === -1) {
            this.vendors.push(initVendor);
          } else {
            if (initVendor.category) this.vendors[idx].category = initVendor.category;
            if (initVendor.categories) this.vendors[idx].categories = initVendor.categories;
            if (initVendor.assigned_owner) this.vendors[idx].assigned_owner = initVendor.assigned_owner;
          }
        });

        INITIAL_USER_ITEM_PERMISSIONS.forEach((initPerm) => {
          if (!this.userItemPermissions.some((p) => p.id === initPerm.id)) {
            this.userItemPermissions.push(initPerm);
          }
        });

        this.save(STORAGE_KEYS.SITES, this.sites);
        this.save(STORAGE_KEYS.ITEMS, this.items);
        this.save(STORAGE_KEYS.VENDORS, this.vendors);
        this.save(STORAGE_KEYS.PERMISSIONS, this.userItemPermissions);
      } catch (err) {
        console.error('Error initializing store from localStorage:', err);
        this.resetToDefaults();
      }
    } else {
      this.resetToDefaults();
    }

    this.initialized = true;

    if (typeof window !== 'undefined') {
      this.rememberAllLocal();
      this.enableRemoteSync = true;
      offlineSyncManager.registerProcessor(async (action) => {
        try {
          if (action.action_type === 'CREATE_REQUIREMENT') {
            this.requirements = this.requirements.map((r) =>
              r.is_offline_pending ? { ...r, is_offline_pending: false, updated_at: new Date().toISOString() } : r
            );
            this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
            await this.pushCollectionToNeon(STORAGE_KEYS.REQUIREMENTS, this.requirements);
          } else if (action.action_type === 'CREATE_GRN') {
            this.grns = this.grns.map((g) => (g.is_offline_pending ? { ...g, is_offline_pending: false } : g));
            this.save(STORAGE_KEYS.GRNS, this.grns);
            await this.pushCollectionToNeon(STORAGE_KEYS.GRNS, this.grns);
          } else if (action.action_type === 'CREATE_CHALLAN') {
            await this.pushCollectionToNeon(STORAGE_KEYS.CHALLANS, this.challans);
          } else if (action.action_type === 'CREATE_DIESEL_LOG') {
            await this.pushCollectionToNeon(STORAGE_KEYS.DIESEL, this.dieselLogs);
            await this.pushCollectionToNeon(STORAGE_KEYS.STOCK, this.stockLedger);
          } else if (action.action_type === 'CREATE_STOCK_ISSUE') {
            await this.pushCollectionToNeon(STORAGE_KEYS.STOCK, this.stockLedger);
          }
          this.notify();
          return true;
        } catch {
          return false;
        }
      });
    }
  }

  /** Renames site names saved by older seed data so every record uses the site-list name. */
  private migrateLegacySiteNames(): void {
    const collections: [string, unknown[], (records: never[]) => void][] = [
      [STORAGE_KEYS.REQUIREMENTS, this.requirements, (r) => (this.requirements = r as unknown as typeof this.requirements)],
      [STORAGE_KEYS.POS, this.pos, (r) => (this.pos = r as unknown as typeof this.pos)],
      [STORAGE_KEYS.GRNS, this.grns, (r) => (this.grns = r as unknown as typeof this.grns)],
      [STORAGE_KEYS.PAYMENTS, this.payments, (r) => (this.payments = r as unknown as typeof this.payments)],
      [STORAGE_KEYS.ADVANCE, this.advancePayments, (r) => (this.advancePayments = r as unknown as typeof this.advancePayments)],
      [STORAGE_KEYS.STOCK, this.stockLedger, (r) => (this.stockLedger = r as unknown as typeof this.stockLedger)],
      [STORAGE_KEYS.DIESEL, this.dieselLogs, (r) => (this.dieselLogs = r as unknown as typeof this.dieselLogs)],
      [STORAGE_KEYS.CHALLANS, this.challans, (r) => (this.challans = r as unknown as typeof this.challans)],
      [STORAGE_KEYS.INVOICES, this.invoices, (r) => (this.invoices = r as unknown as typeof this.invoices)],
      [STORAGE_KEYS.RETURNS, this.purchaseReturns, (r) => (this.purchaseReturns = r as unknown as typeof this.purchaseReturns)],
    ];
    collections.forEach(([key, records, assign]) => {
      const result = renameLegacySiteNames(records as object[]);
      if (!result.changed) return;
      assign(result.records as never[]);
      this.save(key, result.records);
    });
  }

  private load<T>(key: string, defaults: T): T {
    const item = localStorage.getItem(key);
    if (!item) {
      localStorage.setItem(key, JSON.stringify(defaults));
      return defaults;
    }
    try {
      return JSON.parse(item);
    } catch {
      return defaults;
    }
  }

  /** The stock list as this device keeps it: the packed rows, with the ones Neon does not hold back in their places. */
  private loadStock(): StockLedgerEntry[] {
    this.packedStockJson.clear();
    let packed: (PackedRecords & { owner?: string | null; at?: Array<[string, number]> }) | null = null;
    let rows: StockLedgerEntry[] = [];
    try {
      packed = JSON.parse(localStorage.getItem(STOCK_PACKED_KEY) || 'null');
      // Another account's rows are never shown (an older version of the app clears only its own keys)
      if (packed?.v !== 1 || (packed.owner ?? null) !== localStorage.getItem(DEVICE_OWNER_KEY)) packed = null;
      if (packed) rows = unpackRecords<StockLedgerEntry>(packed);
    } catch {
      packed = null;
      rows = [];
    }
    if (!packed) return this.load(STORAGE_KEYS.STOCK, sample(INITIAL_STOCK_LEDGER));
    for (const row of rows) this.packedStockJson.set(row.id, JSON.stringify(row));
    const plain = this.load<StockLedgerEntry[]>(STORAGE_KEYS.STOCK, []);
    const placeOf = new Map(packed.at ?? []);
    const heldAt = new Map(rows.map((r, i) => [r.id, i]));
    const added: StockLedgerEntry[] = [];
    for (const row of plain) {
      const held = heldAt.get(row.id);
      if (held === undefined) added.push(row);
      // An older version of the app wrote its whole list here: the newer copy of each row is the one kept
      else if ((row.updated_at ?? '') >= (rows[held].updated_at ?? '')) rows[held] = row;
    }
    added.sort((a, b) => (placeOf.get(a.id) ?? 0) - (placeOf.get(b.id) ?? 0));
    for (const row of added) rows.splice(placeOf.get(row.id) ?? 0, 0, row);
    return rows;
  }

  /** Whether Neon is known to hold this very version of a record. */
  private savedOnServer(key: string, record: { id?: unknown }): boolean {
    const id = String(record.id ?? '');
    const json = JSON.stringify(record);
    return this.syncedJson[key]?.get(id) === json || (key === STORAGE_KEYS.STOCK && this.packedStockJson.get(id) === json);
  }

  /** Writes a collection to this device's storage: the stock list packed, and of the history its newest lines. */
  private store(key: string, data: unknown): void {
    if (key === STORAGE_KEYS.AUDIT && Array.isArray(data)) {
      data = auditToKeep(data as AuditLog[], (log) => this.savedOnServer(key, log));
    }
    if (key !== STORAGE_KEYS.STOCK || !Array.isArray(data)) {
      localStorage.setItem(key, JSON.stringify(data));
      return;
    }
    const saved: StockLedgerEntry[] = [];
    const unsaved: StockLedgerEntry[] = [];
    const at: Array<[string, number]> = [];
    (data as StockLedgerEntry[]).forEach((row, i) => {
      if (this.savedOnServer(key, row)) saved.push(row);
      else {
        unsaved.push(row);
        at.push([row.id, i]);
      }
    });
    // The unsaved rows first: they are nowhere else
    localStorage.setItem(key, JSON.stringify(unsaved));
    localStorage.setItem(STOCK_PACKED_KEY, JSON.stringify({ ...packRecords(saved), owner: localStorage.getItem(DEVICE_OWNER_KEY), at }));
  }

  private save(key: string, data: unknown) {
    this.headOfficeCache = undefined;
    if (typeof window !== 'undefined') {
      // Saves while loading or merging a download are the app's own; after that, a save is a person's action
      if (this.enableRemoteSync) this.noteLocalChanges(key, data);
      this.writeLocal(key, data);
      // Sent to Neon even when this device's storage is full: the change must not stay on one phone
      if (this.enableRemoteSync && navigator.onLine) {
        this.scheduleRemoteSync(key, data);
      }
    }
  }

  /**
   * Keeps a collection on this device. When the browser's storage is full the write is skipped and the app works
   * from memory: one collection that no longer fits must not stop the others, or a download, from being kept.
   */
  private writeLocal(key: string, data: unknown): boolean {
    try {
      this.store(key, data);
      if (this.unkeptLocally.delete(key)) this.notify();
      return true;
    } catch (err) {
      if (!this.warnedStorageFull) {
        this.warnedStorageFull = true;
        console.warn('Device storage is full; working from memory:', err);
      }
      // Said on screen (enhancement 9): a phone that cannot keep its records must not look as if it works offline
      if (!this.unkeptLocally.has(key)) {
        this.unkeptLocally.add(key);
        this.notify();
      }
      return false;
    }
  }

  /** The collections this device could not keep in its storage (it is full): they live in memory until reloaded. */
  public storageFullCollections(): string[] {
    return [...this.unkeptLocally];
  }

  /**
   * How much of this device's storage the app's records take, in characters (enhancement 9). Browsers keep about
   * 5 million characters for a site; past it, records are kept only in memory.
   */
  public localStorageUse(): { total: number; byKey: Record<string, number> } {
    const byKey: Record<string, number> = {};
    let total = 0;
    if (typeof window === 'undefined') return { total, byKey };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const size = key.length + (localStorage.getItem(key)?.length ?? 0);
        byKey[key] = size;
        total += size;
      }
    } catch {
      // Storage not readable: report nothing
    }
    return { total, byKey };
  }

  /**
   * Removes records for good: kept here until Neon has been told (marked deleted, with the collection's next push),
   * so a device offline at the time still reports it, and a download meanwhile does not bring them back.
   */
  private removeRecords(collectionKey: string, records: Array<{ id: string }>): void {
    if (records.length === 0) return;
    const now = new Date().toISOString();
    const list = (this.pendingRemovals[collectionKey] ??= []);
    for (const record of records) {
      list.push({ ...record, deleted_at: now, updated_at: now });
      this.changedHere.add(`${collectionKey}|${record.id}`);
    }
    this.writeLocal(PENDING_REMOVALS_KEY, this.pendingRemovals);
  }

  private isPendingRemoval(collectionKey: string, id: string): boolean {
    return (this.pendingRemovals[collectionKey] ?? []).some((r) => r.id === id);
  }

  private scheduleRemoteSync(collectionKey: string, data: unknown) {
    if (this.syncTimers[collectionKey]) {
      clearTimeout(this.syncTimers[collectionKey]);
    }
    this.syncTimers[collectionKey] = setTimeout(() => {
      void this.pushCollectionToNeon(collectionKey, data);
    }, 500);
  }

  public async pushCollectionToNeon(collectionKey: string, data: unknown): Promise<boolean> {
    const removals = this.pendingRemovals[collectionKey] ?? [];
    if (typeof window === 'undefined' || !navigator.onLine || !Array.isArray(data) || (data.length === 0 && removals.length === 0)) {
      return false;
    }
    const synced = (this.syncedJson[collectionKey] ??= new Map());
    const refused = (this.refusedJson[collectionKey] ??= new Map());
    let waitingOnServer = false;
    const changed = ([...data, ...removals] as Array<{ id?: string }>)
      .filter((record) => record?.id)
      .map((record) => ({ record, json: JSON.stringify(record) }))
      .filter(({ record, json }) => synced.get(String(record.id)) !== json && refused.get(String(record.id)) !== json)
      // A record written beside one Neon does not hold yet (a new challan, maybe refused) waits for it: a notice, a
      // history line, a T.D challan's balance kept at Head Office. Only its first save waits: once Neon holds it,
      // changes to it (a payment approved on another device) go as any other
      .filter(({ record }) => {
        const waits = waitsToSend(record, (awaited) => this.serverHolds(awaited), synced.has(String(record.id)));
        if (waits) waitingOnServer = true;
        return !waits;
      });
    if (waitingOnServer) this.waitingCollections.add(collectionKey);
    else this.waitingCollections.delete(collectionKey);
    if (changed.length === 0) return true;

    const records = changed.map(({ record }) => record);
    const result = await this.enqueuePush(() => this.pushViaApi(collectionKey, records));
    if (!result) return false;
    this.noteRefusals(collectionKey, records, result);
    // Saved, or refused for good (not this user's to change): either way, stop sending it. A refused version is kept
    // apart, so Neon's own copy is still known: removing the entry from the device puts that back. "Retry" waits on
    // another record (a receipt's payment until its GRN is saved) and is sent again with the next save.
    let savedSome = false;
    const waitedReceipts: GoodsReceiptNote[] = [];
    for (const { record, json } of changed) {
      const id = String(record.id);
      if (result.retry.has(id)) continue;
      if (result.rejected.has(id)) {
        refused.set(id, json);
      } else {
        // A receipt that waited (a T.D challan's kept balance), saved for the first time, now counts on its site
        if (collectionKey === STORAGE_KEYS.GRNS && !synced.has(id) && waitingOn(record)) waitedReceipts.push(record as GoodsReceiptNote);
        synced.set(id, json);
        refused.delete(id);
        savedSome = true;
      }
    }
    // A receipt's change to its PO waits for the receipt (QA 1312, defect 1): it goes again once a GRN or challan is saved
    if (collectionKey === STORAGE_KEYS.POS && result.retry.size > 0) this.waitingCollections.add(collectionKey);
    if (waitedReceipts.length > 0) this.waitingReceiptsSaved(waitedReceipts);
    // What waited for a record saved now goes after it
    if (savedSome) this.sendWaiting();
    // Receipts at Head Office change what is in hand: a challan refused for stock is tried once more. A T.D challan's
    // kept balance is saved after its challan, and a stock issue sent with that challan may have needed it
    if (savedSome && collectionKey === STORAGE_KEYS.GRNS && this.refusedJson[STORAGE_KEYS.CHALLANS]?.size) {
      this.refusedJson[STORAGE_KEYS.CHALLANS].clear();
      this.scheduleRemoteSync(STORAGE_KEYS.CHALLANS, this.challans);
    }
    if (removals.length > 0) {
      // Reported (or refused for good): Neon has been told, so they are no longer kept here
      const sentIds = new Set(removals.map((r) => r.id).filter((id) => !result.retry.has(id)));
      this.pendingRemovals[collectionKey] = (this.pendingRemovals[collectionKey] ?? []).filter((r) => !sentIds.has(r.id));
      this.writeLocal(PENDING_REMOVALS_KEY, this.pendingRemovals);
    }
    return result.retry.size === 0;
  }

  /** Remembers a collection as this device holds it now: what it has not changed since. */
  private rememberLocal(key: string, records: unknown): void {
    if (!Array.isArray(records)) return;
    const held = new Map<string, string>();
    for (const record of records as Array<{ id?: unknown }>) if (record?.id) held.set(String(record.id), JSON.stringify(record));
    this.localJson[key] = held;
  }

  private rememberAllLocal(): void {
    this.localJson = {};
    this.changedHere.clear();
    for (const [key, records] of this.syncedCollections()) this.rememberLocal(key, records);
  }

  /** The records a save changed on this device: a person's action, so a refusal of one is theirs to know of. */
  private noteLocalChanges(key: string, records: unknown): void {
    if (!Array.isArray(records)) return;
    const held = (this.localJson[key] ??= new Map());
    for (const record of records as Array<{ id?: unknown }>) {
      if (!record?.id) continue;
      const id = String(record.id);
      const json = JSON.stringify(record);
      if (held.get(id) === json) continue;
      held.set(id, json);
      this.changedHere.add(`${key}|${id}`);
    }
  }

  /** The account signed in on this device, if any. */
  private deviceUser(): UserProfile | undefined {
    const id = typeof window !== 'undefined' ? localStorage.getItem(DEVICE_OWNER_KEY) : null;
    return id ? this.users.find((u) => u.id === id) : undefined;
  }

  /** Whether the login on this device is view only. */
  public isViewOnlyDevice(): boolean {
    return isViewOnly(this.deviceUser());
  }

  /** The signed-in account's role on this device. */
  private deviceRole(): UserRole | undefined {
    const id = typeof window !== 'undefined' ? localStorage.getItem(DEVICE_OWNER_KEY) : null;
    return this.users.find((u) => u.id === id)?.role;
  }

  /**
   * A refused entry stays on this device only: it is listed as not saved, with the server's reason, so the person
   * knows nobody else sees it. An entry saved after all is taken off the list. Only what a person changed here this
   * session is told of: not copies sent again (the built-in lists, an entry already told of), nor what the server
   * refuses by design (history, notices, a Site Engineer's payment task).
   */
  private noteRefusals(collectionKey: string, records: Array<{ id?: string }>, result: { retry: Set<string>; rejected: Map<string, string> }): void {
    const role = this.deviceRole();
    const shows = (id: string) => showsRefusal(collectionKey, role) && this.changedHere.has(`${collectionKey}|${id}`);
    const serverCopyOf = (id: string) => this.serverCopy(collectionKey, id);
    const next = afterPush(this.notSaved, this.notSavedDismissed, collectionKey, records as Rec[], result.rejected, result.retry, undefined, shows, serverCopyOf);
    if (JSON.stringify(next) === JSON.stringify(this.notSaved)) return;
    this.notSaved = next;
    this.writeLocal(NOT_SAVED_KEY, next);
    this.notify();
  }

  /** The entries the server refused, newest first: kept on this device only (12 Dec). */
  public getNotSaved(): NotSavedEntry[] {
    this.init();
    return this.notSaved;
  }

  /** Neon's copy of a record as last downloaded or saved this session, if it holds one. */
  private serverCopy(collectionKey: string, id: string): Rec | undefined {
    const json = this.syncedJson[collectionKey]?.get(id);
    if (!json) return undefined;
    try {
      return JSON.parse(json) as Rec;
    } catch {
      return undefined;
    }
  }

  /** Whether Neon holds a record: saved or downloaded this session. */
  private serverHolds(record: WaitsFor): boolean {
    return Boolean(this.syncedJson[record.collection]?.has(record.id));
  }

  /** Sends again each collection holding something that waits for a record: it goes if that record is saved now. */
  private sendWaiting(): void {
    if (this.waitingCollections.size === 0) return;
    for (const [key, records] of this.syncedCollections()) {
      if (this.waitingCollections.has(key)) this.scheduleRemoteSync(key, records);
    }
  }

  /**
   * Removes a refused entry from this device: the server's copy goes back in its place, as everyone else sees it (a
   * change undone, a delete undone), or the record goes when the server never had it. Nothing is sent: the server
   * already holds what the device now holds. The newest server copy known is used, else the one kept at refusal.
   */
  public removeNotSaved(key: string): boolean {
    this.init();
    const entry = this.notSaved.find((e) => e.key === key);
    if (!entry) return false;
    const { collection, id } = entry;
    const server = this.serverCopy(collection, id) ?? entry.serverCopy ?? null;
    const records = this.syncedCollections().find(([k]) => k === collection)?.[1] as Rec[] | undefined;
    if (records) {
      // In place: the store's lists are its fields, and every screen reads them again on notify
      records.splice(0, records.length, ...withServerCopy(records, id, server));
      this.writeLocal(collection, records);
      const held = (this.localJson[collection] ??= new Map());
      const now = records.find((r) => String(r?.id ?? '') === id);
      if (now) held.set(id, JSON.stringify(now));
      else held.delete(id);
    }
    // Gone from the device: its notice and history line, which waited for it and were never sent, go with it
    if (!records?.some((r) => String(r?.id ?? '') === id)) this.dropWaitingOn(key);
    this.refusedJson[collection]?.delete(id);
    this.changedHere.delete(key);
    this.notSaved = this.notSaved.filter((e) => e !== entry);
    this.writeLocal(NOT_SAVED_KEY, this.notSaved);
    this.notify();
    return true;
  }

  /** Takes off this device what waits for a record that will never be saved, and was never sent. */
  private dropWaitingOn(key: string): void {
    for (const [collection, records] of this.syncedCollections()) {
      const going = (records as Rec[]).filter((r) => {
        const awaited = waitingOn(r);
        return awaited && recordKey(awaited) === key && !this.serverHolds({ collection, id: String(r.id ?? '') });
      });
      if (going.length === 0) continue;
      const left = (records as Rec[]).filter((r) => !going.includes(r));
      records.splice(0, records.length, ...left);
      this.writeLocal(collection, records);
      for (const r of going) this.localJson[collection]?.delete(String(r.id));
    }
  }

  /** The person has read these notices (all of them when no keys are given): they go, and stay gone for that version. */
  public dismissNotSaved(keys?: readonly string[]): void {
    this.init();
    const gone = keys ? this.notSaved.filter((e) => keys.includes(e.key)) : this.notSaved;
    if (gone.length === 0) return;
    this.notSavedDismissed = withDismissed(this.notSavedDismissed, gone);
    this.notSaved = this.notSaved.filter((e) => !gone.includes(e));
    this.writeLocal(NOT_SAVED_KEY, this.notSaved);
    this.writeLocal(NOT_SAVED_DISMISSED_KEY, this.notSavedDismissed);
    this.notify();
  }

  private enqueuePush<T>(task: () => Promise<T>): Promise<T> {
    const run = this.pushQueue.then(task, task);
    this.pushQueue = run.catch(() => undefined);
    return run;
  }

  /**
   * Prepares the store for the account that has just signed in. One account's data never stays on a device for
   * another: when a different account (or nobody, on a device used before sign-in moved to the server) used it
   * last, the local copy is cleared and everything is downloaded afresh, filtered for this account.
   */
  public beginSession(userId: string): void {
    this.init();
    if (typeof window === 'undefined') return;
    if (localStorage.getItem(DEVICE_OWNER_KEY) === userId) return;
    this.clearLocalData();
    localStorage.setItem(DEVICE_OWNER_KEY, userId);
  }

  private clearLocalData(): void {
    this.pendingRemovals = {};
    this.writeLocal(PENDING_REMOVALS_KEY, this.pendingRemovals);
    this.notSaved = [];
    this.notSavedDismissed = [];
    this.writeLocal(NOT_SAVED_KEY, this.notSaved);
    this.writeLocal(NOT_SAVED_DISMISSED_KEY, this.notSavedDismissed);
    this.sites = [...INITIAL_SITES];
    this.items = [...INITIAL_ITEMS];
    this.vendors = [];
    this.requirements = [];
    this.pos = [];
    this.grns = [];
    this.payments = [];
    this.advancePayments = [];
    this.stockLedger = [];
    this.dieselLogs = [];
    this.auditLogs = [];
    this.challans = [];
    this.invoices = [];
    this.purchaseReturns = [];
    this.creditNotes = [];
    this.vehicles = [];
    this.views = [];
    this.poRevisions = [];
    this.userItemPermissions = [];
    this.users = [];
    this.notifications = [];
    this.appSettings = [];
    this.syncedJson = {};
    this.packedStockJson.clear();
    this.refusedJson = {};
    this.waitingCollections.clear();
    this.lastHydratedAt = null;
    this.firstSyncDone = false;
    void clearServerCopy();
    Object.values(this.syncTimers).forEach(clearTimeout);
    this.syncTimers = {};
    for (const [key, records] of this.syncedCollections()) {
      this.writeLocal(key, records);
    }
    this.rememberAllLocal();
    this.notify();
  }

  /** Called when the server says the session has ended; the app shows the sign-in screen. */
  public onSignedOut(listener: () => void): () => void {
    this.signedOutListeners.add(listener);
    return () => this.signedOutListeners.delete(listener);
  }

  private signedOut() {
    this.signedOutListeners.forEach((listener) => listener());
  }

  /** Saves through the sync API. Null when nothing was saved (offline, signed out, or a server error). */
  private async pushViaApi(
    collectionKey: string,
    records: Array<{ id?: string }>
  ): Promise<{ retry: Set<string>; rejected: Map<string, string> } | null> {
    const retry = new Set<string>();
    const rejected = new Map<string, string>();
    try {
      const chunkSize = 100;
      for (let i = 0; i < records.length; i += chunkSize) {
        const items = records.slice(i, i + chunkSize).map((record) => ({ collection: collectionKey, record }));
        const res = await apiFetch('/api/neon/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        });
        if (res.status === 401) {
          this.signedOut();
          return null;
        }
        const body = (await res.json().catch(() => null)) as {
          success?: boolean;
          retry?: Array<{ id: string }>;
          rejected?: Array<{ id: string; reason: string }>;
        } | null;
        if (!res.ok || body?.success !== true) return null;
        body.retry?.forEach((r) => retry.add(String(r.id)));
        body.rejected?.forEach((r) => rejected.set(String(r.id), r.reason));
      }
      return { retry, rejected };
    } catch {
      return null;
    }
  }

  /** Highest record numbers the server has reported (it sends them to Site Engineers, who hold only their sites). */
  private highestNumbers(): Record<string, number> {
    if (this.knownHighestNumbers) return this.knownHighestNumbers;
    let stored: Record<string, number> = {};
    try {
      stored = mergeHighestNumbers({}, JSON.parse(localStorage.getItem(RECORD_NUMBERS_KEY) || '{}'));
    } catch {
      // nothing stored, or no storage
    }
    this.knownHighestNumbers = stored;
    return stored;
  }

  private rememberHighestNumbers(numbering: Record<string, number> | undefined) {
    if (!numbering) return;
    this.knownHighestNumbers = mergeHighestNumbers(this.highestNumbers(), numbering);
    try {
      localStorage.setItem(RECORD_NUMBERS_KEY, JSON.stringify(this.knownHighestNumbers));
    } catch {
      // ignore
    }
  }

  /** The next record number: after every one on this device, and every one the server reported using. */
  private nextNumber(prefix: string, existingIds: string[], width: number, floor: number): string {
    const reported = this.highestNumbers()[prefix] ?? 0;
    return nextRecordNumber(prefix, existingIds, width, Math.max(floor, reported + 1), this.deviceTag());
  }

  /** Two characters kept on this device for good, added to the record numbers it creates. */
  private deviceTag(): string {
    if (this.cachedDeviceTag) return this.cachedDeviceTag;
    let tag: string | null = null;
    try {
      tag = localStorage.getItem(DEVICE_TAG_KEY);
    } catch {
      // no storage: a tag for this session only
    }
    if (!tag || !/^[A-Z0-9]{2}$/.test(tag)) {
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so it reads back unambiguously
      tag = Array.from({ length: 2 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
      try {
        localStorage.setItem(DEVICE_TAG_KEY, tag);
      } catch {
        // ignore
      }
    }
    this.cachedDeviceTag = tag;
    return tag;
  }

  /** Every synced collection with its records on this device. */
  private syncedCollections(): Array<[string, unknown[]]> {
    return [
      [STORAGE_KEYS.SITES, this.sites],
      [STORAGE_KEYS.ITEMS, this.items],
      [STORAGE_KEYS.VENDORS, this.vendors],
      [STORAGE_KEYS.REQUIREMENTS, this.requirements],
      [STORAGE_KEYS.POS, this.pos],
      [STORAGE_KEYS.GRNS, this.grns],
      // Opening stock before challans: the server checks a challan out of Head Office stock against what is in hand
      [STORAGE_KEYS.STOCK, this.stockLedger],
      [STORAGE_KEYS.CHALLANS, this.challans],
      [STORAGE_KEYS.INVOICES, this.invoices],
      [STORAGE_KEYS.PAYMENTS, this.payments],
      [STORAGE_KEYS.ADVANCE, this.advancePayments],
      [STORAGE_KEYS.DIESEL, this.dieselLogs],
      [STORAGE_KEYS.AUDIT, this.auditLogs],
      [STORAGE_KEYS.RETURNS, this.purchaseReturns],
      [STORAGE_KEYS.CREDIT_NOTES, this.creditNotes],
      [STORAGE_KEYS.VEHICLES, this.vehicles],
      [STORAGE_KEYS.VIEWS, this.views],
      [STORAGE_KEYS.REVISIONS, this.poRevisions],
      [STORAGE_KEYS.USERS, this.users],
      [STORAGE_KEYS.PERMISSIONS, this.userItemPermissions],
      [STORAGE_KEYS.NOTIFICATIONS, this.notifications],
      [STORAGE_KEYS.SETTINGS, this.appSettings],
    ];
  }

  /**
   * Uploads whatever this device holds that Neon does not have, or has an older copy of: records created while
   * saving was failing, or offline. Runs after the first full download, when Neon's copy of everything is known.
   */
  private async uploadUnsyncedRecords(): Promise<void> {
    for (const [key, records] of this.syncedCollections()) {
      await this.pushCollectionToNeon(key, records);
    }
  }

  /** True once this session's first full download, and the upload of anything Neon lacked, has finished. */
  public hasFinishedFirstSync(): boolean {
    return this.firstSyncDone;
  }
  /** Says so to the screens: what waits for the first sync looked before a slow upload was through, and never again. */
  private finishFirstSync(): void {
    if (this.firstSyncDone) return;
    this.firstSyncDone = true;
    this.notify();
  }

  public async hydrateFromNeon(): Promise<boolean> {
    if (typeof window === 'undefined' || !navigator.onLine) return false;
    try {
      let json: {
        success?: boolean;
        collections?: Record<string, Array<{ id: string }>>;
        latestUpdatedAt?: string;
        numbering?: Record<string, number>;
        full?: boolean;
        scope?: string;
        rows?: number;
        user?: string;
      } | null = null;

      // The first download of a session starts from the copy this device kept of an earlier one (server-copy.ts), so
      // only what changed since is fetched; from there on it is the same as if everything had been downloaded
      const startsAfresh = !this.lastHydratedAt;
      const owner = localStorage.getItem(DEVICE_OWNER_KEY);
      const kept = startsAfresh && owner ? await loadServerCopy(owner, this.deviceRole() === 'site_engineer' ? ENGINEER_MAX_AGE_MS : MAX_AGE_MS) : null;
      const since = kept ? resumeFrom(kept) : this.lastHydratedAt;
      const url = kept
        ? `/api/neon/sync?since=${encodeURIComponent(since!)}&scope=${encodeURIComponent(kept.scope)}&rows=${kept.rows}`
        : since
          ? `/api/neon/sync?since=${encodeURIComponent(since)}`
          : '/api/neon/sync';
      const res = await apiFetch(url, { cache: 'no-store' });
      if (res.status === 401) {
        this.signedOut();
        return false;
      }
      if (res.ok) json = await res.json().catch(() => null);

      if (!json?.success || !json.collections) return false;
      // Another account signed in while this was on its way. Its data starts empty, so only a full download made for
      // that account will do (on a new device the account is known only once this has been asked for)
      const ownerNow = localStorage.getItem(DEVICE_OWNER_KEY);
      if (ownerNow !== owner && !(json.full && json.user === ownerNow)) return this.hydrateFromNeon();
      // The Director changed what an Auditor login is sent while its app was open: everything again, now and not at
      // the next opening, so details hidden from it leave the device (Sunny, 25 Dec)
      const seesOtherwise = this.deviceRole() === 'explorer' && !json.full && Boolean(this.readScope && json.scope) && json.scope !== this.readScope;
      this.readScope = json.scope;
      if (seesOtherwise) {
        this.lastHydratedAt = null;
        return this.hydrateFromNeon();
      }
      const isFullDownload = !this.lastHydratedAt;

      if (json.latestUpdatedAt) {
        this.lastHydratedAt = json.latestUpdatedAt;
      }
      this.rememberHighestNumbers(json.numbering);

      const collections = kept && !json.full ? withChanges(kept.collections, json.collections) : json.collections;
      if (ownerNow) void keepServerCopy(ownerNow, since, json);
      // Neon's copy of each downloaded record: a local record equal to it has nothing to upload
      for (const [key, remoteRecords] of Object.entries(collections)) {
        const synced = (this.syncedJson[key] ??= new Map());
        remoteRecords.forEach((record) => record?.id && synced.set(String(record.id), JSON.stringify(record)));
      }
      if (Object.keys(collections).length === 0) {
        if (isFullDownload) {
          await this.uploadUnsyncedRecords();
          this.finishFirstSync();
        }
        return true;
      }

      const mergeById = <T extends { id: string; updated_at?: string; deleted_at?: string }>(
        local: T[],
        remote?: T[]
      ): T[] => {
        if (!remote || remote.length === 0) return local.filter((it) => !it.deleted_at);
        const map = new Map<string, T>();
        local.forEach((item) => map.set(item.id, item));
        remote.forEach((remoteItem) => {
          const existing = map.get(remoteItem.id);
          if (remoteItem.deleted_at) {
            map.delete(remoteItem.id);
            return;
          }
          if (!existing || !existing.updated_at || !remoteItem.updated_at || remoteItem.updated_at >= existing.updated_at) {
            map.set(remoteItem.id, remoteItem);
          }
        });
        return Array.from(map.values()).filter((it) => !it.deleted_at);
      };

      const prevRemoteSync = this.enableRemoteSync;
      this.enableRemoteSync = false;
      try {
        if (collections[STORAGE_KEYS.SITES]) {
          this.sites = mergeById(this.sites, collections[STORAGE_KEYS.SITES] as SiteMaster[]);
          this.writeLocal(STORAGE_KEYS.SITES, this.sites);
        }
        if (collections[STORAGE_KEYS.ITEMS]) {
          this.items = mergeById(this.items, collections[STORAGE_KEYS.ITEMS] as ItemMaster[]);
          this.writeLocal(STORAGE_KEYS.ITEMS, this.items);
        }
        if (collections[STORAGE_KEYS.VENDORS]) {
          this.vendors = mergeById(this.vendors, collections[STORAGE_KEYS.VENDORS] as VendorMaster[]);
          this.writeLocal(STORAGE_KEYS.VENDORS, this.vendors);
        }
        if (collections[STORAGE_KEYS.REQUIREMENTS]) {
          this.requirements = mergeById(this.requirements, collections[STORAGE_KEYS.REQUIREMENTS] as SiteRequirement[]);
          this.writeLocal(STORAGE_KEYS.REQUIREMENTS, this.requirements);
        }
        if (collections[STORAGE_KEYS.POS]) {
          this.pos = mergeById(this.pos, collections[STORAGE_KEYS.POS] as PurchaseOrder[]);
          this.writeLocal(STORAGE_KEYS.POS, this.pos);
        }
        if (collections[STORAGE_KEYS.GRNS]) {
          this.grns = mergeById(this.grns, collections[STORAGE_KEYS.GRNS] as GoodsReceiptNote[]);
          this.writeLocal(STORAGE_KEYS.GRNS, this.grns);
        }
        if (collections[STORAGE_KEYS.CHALLANS]) {
          this.challans = mergeById(this.challans, collections[STORAGE_KEYS.CHALLANS] as Challan[]);
          this.writeLocal(STORAGE_KEYS.CHALLANS, this.challans);
        }
        if (collections[STORAGE_KEYS.INVOICES]) {
          this.invoices = mergeById(this.invoices, collections[STORAGE_KEYS.INVOICES] as Invoice[]);
          this.writeLocal(STORAGE_KEYS.INVOICES, this.invoices);
        }
        if (collections[STORAGE_KEYS.PAYMENTS]) {
          // A task removed here and not yet reported to Neon stays removed
          this.payments = mergeById(this.payments, collections[STORAGE_KEYS.PAYMENTS] as PaymentRecord[]).filter(
            (p) => !this.isPendingRemoval(STORAGE_KEYS.PAYMENTS, p.id)
          );
          this.writeLocal(STORAGE_KEYS.PAYMENTS, this.payments);
        }
        if (collections[STORAGE_KEYS.ADVANCE]) {
          this.advancePayments = mergeById(this.advancePayments, collections[STORAGE_KEYS.ADVANCE] as AdvancePaymentRecord[]);
          this.writeLocal(STORAGE_KEYS.ADVANCE, this.advancePayments);
        }
        if (collections[STORAGE_KEYS.STOCK]) {
          this.stockLedger = mergeById(this.stockLedger, collections[STORAGE_KEYS.STOCK] as StockLedgerEntry[]);
          this.writeLocal(STORAGE_KEYS.STOCK, this.stockLedger);
        }
        if (collections[STORAGE_KEYS.DIESEL]) {
          this.dieselLogs = mergeById(this.dieselLogs, collections[STORAGE_KEYS.DIESEL] as DieselConsumptionEntry[]);
          this.writeLocal(STORAGE_KEYS.DIESEL, this.dieselLogs);
        }
        if (collections[STORAGE_KEYS.AUDIT]) {
          // Newest first: the older lines, not kept on the device, come back with the download
          this.auditLogs = mergeById(this.auditLogs, collections[STORAGE_KEYS.AUDIT] as AuditLog[]).sort((a, b) =>
            (b.created_at ?? '').localeCompare(a.created_at ?? '')
          );
          this.writeLocal(STORAGE_KEYS.AUDIT, this.auditLogs);
        }
        if (collections[STORAGE_KEYS.RETURNS]) {
          this.purchaseReturns = mergeById(this.purchaseReturns, collections[STORAGE_KEYS.RETURNS] as PurchaseReturn[]);
          this.writeLocal(STORAGE_KEYS.RETURNS, this.purchaseReturns);
        }
        if (collections[STORAGE_KEYS.VEHICLES]) {
          this.vehicles = mergeById(this.vehicles, collections[STORAGE_KEYS.VEHICLES] as Vehicle[]);
          this.writeLocal(STORAGE_KEYS.VEHICLES, this.vehicles);
        }
        if (collections[STORAGE_KEYS.VIEWS]) {
          this.views = mergeById(this.views, collections[STORAGE_KEYS.VIEWS] as SavedView[]);
          this.writeLocal(STORAGE_KEYS.VIEWS, this.views);
        }
        if (collections[STORAGE_KEYS.CREDIT_NOTES]) {
          this.creditNotes = mergeById(this.creditNotes, collections[STORAGE_KEYS.CREDIT_NOTES] as VendorCreditNote[]);
          this.writeLocal(STORAGE_KEYS.CREDIT_NOTES, this.creditNotes);
        }
        if (collections[STORAGE_KEYS.REVISIONS]) {
          this.poRevisions = mergeById(this.poRevisions, collections[STORAGE_KEYS.REVISIONS] as PORevision[]);
          this.writeLocal(STORAGE_KEYS.REVISIONS, this.poRevisions);
        }
        if (collections[STORAGE_KEYS.USERS]) {
          this.users = mergeById(this.users, collections[STORAGE_KEYS.USERS] as UserProfile[]);
          this.writeLocal(STORAGE_KEYS.USERS, this.users);
        }
        if (collections[STORAGE_KEYS.PERMISSIONS]) {
          this.userItemPermissions = mergeById(this.userItemPermissions, collections[STORAGE_KEYS.PERMISSIONS] as UserItemPermission[]);
          this.writeLocal(STORAGE_KEYS.PERMISSIONS, this.userItemPermissions);
        }
        if (collections[STORAGE_KEYS.SETTINGS]) {
          this.appSettings = mergeById(this.appSettings, collections[STORAGE_KEYS.SETTINGS] as AppSettings[]);
          this.writeLocal(STORAGE_KEYS.SETTINGS, this.appSettings);
        }
        if (collections[STORAGE_KEYS.NOTIFICATIONS]) {
          this.notifications = newestNotifications(
            mergeById(this.notifications, collections[STORAGE_KEYS.NOTIFICATIONS] as NotificationRecord[]),
            this.deviceUser()
          );
          this.writeLocal(STORAGE_KEYS.NOTIFICATIONS, this.notifications);
        }
        // What was downloaded is held now without a person changing it
        for (const [key, records] of this.syncedCollections()) if (collections[key]) this.rememberLocal(key, records);
      } finally {
        this.enableRemoteSync = prevRemoteSync;
      }

      this.notify();
      if (isFullDownload && this.enableRemoteSync) await this.uploadUnsyncedRecords();
      if (isFullDownload) this.finishFirstSync();
      return true;
    } catch {
      return false;
    }
  }

  public resetToDefaults() {
    this.sites = [...INITIAL_SITES];
    this.items = [...INITIAL_ITEMS];
    this.vendors = [...INITIAL_VENDORS];
    this.requirements = [...INITIAL_REQUIREMENTS];
    this.pos = [...INITIAL_POS];
    this.grns = [...INITIAL_GRNS];
    this.payments = [...INITIAL_PAYMENTS];
    this.advancePayments = [...INITIAL_ADVANCE_PAYMENTS];
    this.stockLedger = [...INITIAL_STOCK_LEDGER];
    this.dieselLogs = [...INITIAL_DIESEL_LOGS];
    this.auditLogs = [...INITIAL_AUDIT_LOGS];
    this.challans = [...INITIAL_CHALLANS];
    this.users = DEMO_USERS.map((u) => ({
      ...u,
      pin: u.pin || '1234',
      account_status: 'Approved' as const,
    }));
    this.invoices = [...INITIAL_INVOICES];
    this.purchaseReturns = [...INITIAL_PURCHASE_RETURNS];
    this.creditNotes = [];
    this.vehicles = [];
    this.views = [];
    this.poRevisions = [...INITIAL_PO_REVISIONS];
    this.userItemPermissions = [...INITIAL_USER_ITEM_PERMISSIONS];
    this.checklistOverrides = {};
    this.notifications = [];
    this.appSettings = [];
    this.pendingRemovals = {};
    this.notSaved = [];
    this.notSavedDismissed = [];

    if (typeof window !== 'undefined') {
      this.packedStockJson.clear();
      localStorage.removeItem(STOCK_PACKED_KEY);
      localStorage.setItem(PENDING_REMOVALS_KEY, JSON.stringify(this.pendingRemovals));
      localStorage.setItem(NOT_SAVED_KEY, '[]');
      localStorage.setItem(NOT_SAVED_DISMISSED_KEY, '[]');
      Object.keys(STORAGE_KEYS).forEach((k) => {
        const val = this[k.toLowerCase() as keyof DatabaseStore];
        localStorage.setItem((STORAGE_KEYS as Record<string, string>)[k], JSON.stringify(val));
      });
    }
    this.notify();
  }

  public subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public subscribeNotifications(listener: RealtimeNotificationListener): () => void {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  private notify() {
    this.headOfficeCache = undefined;
    this.listeners.forEach((listener) => listener());
  }

  /**
   * Records a notification and syncs it through Neon, so it reaches the recipient on whichever device
   * they are signed in on. Listeners on this device are told straight away.
   */
  public broadcastNotification(payload: {
    type: NotificationType;
    title: string;
    message: string;
    data: unknown;
    targetRoles?: UserRole[];
    targetUserIds?: string[];
    targetNames?: string[];
    /** A notice told beside a record the server may refuse waits for it (waits-for.ts). */
    waitsFor?: WaitsFor;
    /** Who acted, when not the account signed in on this device. */
    actorId?: string;
  }) {
    this.init();
    if (this.heldNotices) {
      this.heldNotices.push(payload);
      return;
    }
    const now = new Date().toISOString();
    // Whoever acted is never told of what they just did (QA 1313: "Ready to pay", "Payment made" to the payer)
    const actorId = payload.actorId ?? (typeof window !== 'undefined' ? localStorage.getItem(DEVICE_OWNER_KEY) ?? undefined : undefined);
    const subject = (payload.data ?? {}) as { id?: unknown; po_id?: unknown; requirement_id?: unknown };
    const entityId = typeof subject.id === 'string' ? subject.id : undefined;
    // A PO is its own PO; payments, invoices and challans name theirs. The requirement comes from the PO.
    const poId =
      typeof subject.po_id === 'string' ? subject.po_id : this.pos.some((p) => p.id === entityId) ? entityId : undefined;
    const requirementId =
      typeof subject.requirement_id === 'string'
        ? subject.requirement_id
        : this.pos.find((p) => p.id === poId)?.requirement_id || undefined;
    const record: NotificationRecord = {
      id: `NOTIF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: payload.type,
      title: payload.title,
      message: payload.message,
      entity_id: entityId,
      ...(poId ? { po_id: poId } : {}),
      ...(requirementId ? { requirement_id: requirementId } : {}),
      targetRoles: payload.targetRoles,
      targetUserIds: payload.targetUserIds,
      targetNames: payload.targetNames,
      ...(payload.waitsFor ? { waits_for: payload.waitsFor } : {}),
      ...(actorId ? { actor_id: actorId } : {}),
      created_at: now,
      updated_at: now,
    };
    this.notifications = newestNotifications([record, ...this.notifications], this.deviceUser());
    this.save(STORAGE_KEYS.NOTIFICATIONS, this.notifications);
    this.notificationListeners.forEach((listener) => listener(payload));
  }

  /**
   * Runs a step on a bill for several POs and sends its notices once per bill: the per-PO notices going to the same
   * people are merged into one by `merge`, so approving or paying one bill for three POs is one alert, not three.
   */
  private oneNoticePerBill<T>(action: () => T, merge: (group: NoticePayload[]) => NoticePayload): T {
    const outer = this.heldNotices;
    const held: NoticePayload[] = [];
    this.heldNotices = held;
    try {
      return action();
    } finally {
      this.heldNotices = outer;
      const groups = new Map<string, NoticePayload[]>();
      for (const note of held) {
        const key = JSON.stringify([note.type, note.targetRoles ?? [], note.targetUserIds ?? [], note.targetNames ?? [], note.actorId ?? '']);
        groups.set(key, [...(groups.get(key) ?? []), note]);
      }
      for (const group of groups.values()) this.broadcastNotification(group.length === 1 ? group[0] : merge(group));
    }
  }

  /**
   * Ids of every record deleted with "Delete entry" (the root and all that went with it), from the delete entries in
   * the audit log, which reach every phone. Notices about them leave the bell.
   */
  public deletedRecordIds(): Set<string> {
    this.init();
    const ids = new Set<string>();
    for (const log of this.auditLogs) {
      if (log.action !== 'ENTRY_DELETED') continue;
      if (log.entity_id) ids.add(log.entity_id);
      const meta = (log.metadata ?? {}) as { root?: { id?: unknown }; entries?: Array<{ id?: unknown }> };
      if (typeof meta.root?.id === 'string') ids.add(meta.root.id);
      for (const entry of meta.entries ?? []) if (typeof entry?.id === 'string') ids.add(entry.id);
    }
    return ids;
  }

  /** Whether a notice is about a record that was deleted since (its PO, requirement or the record itself). */
  public isAboutDeletedRecord(note: Pick<NotificationRecord, 'entity_id' | 'po_id' | 'requirement_id'>, deleted: Set<string> = this.deletedRecordIds()): boolean {
    return [note.entity_id, note.po_id, note.requirement_id].some((id) => Boolean(id && deleted.has(id)));
  }

  /** Every stored notification, newest first; callers filter to the signed-in user. */
  public getNotifications(): NotificationRecord[] {
    this.init();
    return this.notifications;
  }

  /**
   * Who a notice for a material's Purchase Head is addressed to: that head by name when they have an approved
   * account, otherwise every Purchase Head, so a notice for a head who is not using the app yet still reaches
   * someone who can act on it.
   */
  private headTargetNames(headName: string | undefined): string[] | undefined {
    if (!headName) return undefined;
    const key = normaliseName(headName);
    const hasAccount = this.users.some((u) => {
      if (u.role !== 'purchase_head' || (u.account_status || 'Approved') !== 'Approved') return false;
      const name = normaliseName(u.name);
      return Boolean(key && name && (name.includes(key) || key.includes(name)));
    });
    return hasAccount ? [headName] : undefined;
  }

  private namesOfHeadsToTell(associate: UserProfile): string[] | undefined {
    const names = headNamesOf(associate).flatMap((name) => this.headTargetNames(name) ?? []);
    return names.length > 0 ? names : undefined;
  }

  /**
   * Ids of the approved Purchase Associates a head's team notice goes to: those working under the head, and those
   * working under no head, who hear every head's notices (QA 1313: Alok heard nothing once anyone was assigned).
   * Undefined when none are assigned to the head (notify all).
   */
  private associateIdsFor(headName: string | undefined): string[] | undefined {
    if (!headName) return undefined;
    const key = normaliseName(headName);
    const associates = this.users.filter((u) => u.role === 'purchaser' && (u.account_status || 'Approved') === 'Approved');
    const assigned = associates.filter((u) => headNamesOf(u).some((name) => normaliseName(name) === key));
    if (assigned.length === 0) return undefined;
    const unassigned = associates.filter((u) => headIdsOf(u).length === 0 && headNamesOf(u).length === 0 && !u.transport_department);
    return [...assigned, ...unassigned].map((u) => u.id);
  }

  /**
   * Ids of the approved Site Engineers assigned to the given site. An engineer with no site is assigned to none,
   * as on the server, so a notice for one site never reaches engineers of others.
   */
  /** Who the Director is told about: DIRECTOR_NOTICES, unless a test swaps in its own flags. */
  public directorNoticeRouting: Record<DirectorNotice, boolean> = { ...DIRECTOR_NOTICES };

  private directorIsTold(notice: DirectorNotice): boolean {
    return directorIsTold(notice, this.directorNoticeRouting);
  }

  private siteEngineerIdsFor(siteId: string): string[] {
    return this.users
      .filter(
        (u) =>
          u.role === 'site_engineer' &&
          (u.account_status || 'Approved') === 'Approved' &&
          (getEffectiveSiteScope(u) ?? []).includes(siteId)
      )
      .map((u) => u.id);
  }

  /**
   * A notice for whoever receives material at a site: its Site Engineers, or the Director (who may receive at any
   * site) when no engineer is assigned there, such as Head Office.
   */
  private notifySiteReceivers(
    siteId: string,
    note: { type: NotificationType; title: string; message: string; data: unknown; waitsFor?: WaitsFor }
  ): void {
    // At Transport Dept, T.D receives (case 4)
    if (isTransportSite(siteId, this.sites)) {
      this.notifyTD(note);
      return;
    }
    const engineers = this.siteEngineerIdsFor(siteId);
    if (engineers.length > 0) {
      this.broadcastNotification({ ...note, targetRoles: ['site_engineer'], targetUserIds: engineers });
    } else {
      this.broadcastNotification({ ...note, targetRoles: ['director'] });
    }
  }

  /**
   * The Purchase Head a PO goes to: its purchase person (Changes.pdf 1.1), else its requirement's, else the head of
   * its material, from its requirement, else its first line.
   */
  private purchaseHeadForPO(po: PurchaseOrder): string | undefined {
    if (po.purchase_person_name) return po.purchase_person_name;
    const linkedRequirement = this.requirements.find((r) => r.id === po.requirement_id);
    if (linkedRequirement?.purchase_person_name) return linkedRequirement.purchase_person_name;
    return this.getResponsiblePurchaseHead(
      linkedRequirement?.item_category || po.items[0]?.category || po.items[0]?.item_name
    );
  }

  /** The Purchase Head a requirement goes to: the person the site picked, else the head of its material. */
  public purchaseHeadForRequirement(req: Pick<SiteRequirement, 'item_category' | 'purchase_person_name'>): string | undefined {
    return req.purchase_person_name || this.getResponsiblePurchaseHead(req.item_category);
  }

  /**
   * The people a requirement can be sent to: the active Purchase Head accounts, A to Z (Changes.pdf 1.1), then the
   * Transport Department, which every T.D account sees (and the Director, while no account is in T.D).
   */
  public getPurchasePersons(): UserProfile[] {
    this.init();
    return [...purchasePersons(this.users), TD_PERSON];
  }

  /**
   * Ids of the approved Purchase Heads a notice about a material goes to: its head when they have an account, else
   * every head (as headTargetNames does), leaving out whoever acted, so nobody is told what they just did.
   */
  private headIdsFor(headName: string | undefined, actor?: { id?: string; name?: string }): string[] {
    const heads = this.users.filter((u) => u.role === 'purchase_head' && (u.account_status || 'Approved') === 'Approved');
    const key = headName ? normaliseName(headName) : '';
    const named = key
      ? heads.filter((u) => {
          const name = normaliseName(u.name);
          return Boolean(name && (name.includes(key) || key.includes(name)));
        })
      : [];
    const isActor = (u: UserProfile) => u.id === actor?.id || (Boolean(actor?.name) && normaliseName(u.name) === normaliseName(actor!.name!));
    return (named.length > 0 ? named : heads).filter((u) => !isActor(u)).map((u) => u.id);
  }

  /** Ids of the associates a notice for a head's team goes to (all associates when none report to the head), less the actor. */
  private associateIdsExcept(headName: string | undefined, actorId?: string): string[] {
    const assigned = this.associateIdsFor(headName);
    const ids =
      assigned ??
      this.users.filter((u) => u.role === 'purchaser' && (u.account_status || 'Approved') === 'Approved').map((u) => u.id);
    return ids.filter((id) => id !== actorId);
  }

  /**
   * A notice for the Transport Department: its accounts (only its Purchase Heads, with `roles`), leaving out whoever
   * acted, or the Directors while T.D has nobody to take it (decision B: with nobody set up, the Director does every
   * step). Nobody is told what they just did.
   */
  private notifyTD(
    note: { type: NotificationType; title: string; message: string; data: unknown; waitsFor?: WaitsFor },
    except?: string | (string | undefined)[],
    roles: UserRole[] = ['purchase_head', 'purchaser']
  ): void {
    const left = new Set((Array.isArray(except) ? except : [except]).filter(Boolean));
    const accounts = transportAccounts(this.users).filter((u) => roles.includes(u.role));
    if (accounts.length === 0) {
      const directors = this.users
        .filter((u) => u.role === 'director' && (u.account_status || 'Approved') === 'Approved' && !u.deleted_at && !left.has(u.id))
        .map((u) => u.id);
      if (directors.length > 0) this.broadcastNotification({ ...note, targetRoles: ['director'], targetUserIds: directors });
      return;
    }
    const ids = accounts.map((u) => u.id).filter((id) => !left.has(id));
    if (ids.length > 0) this.broadcastNotification({ ...note, targetRoles: roles, targetUserIds: ids });
  }

  /** T.D's own requirement (case 4) waits for whoever the Director named to approve it, else the Director. */
  private notifyTDApprovers(req: SiteRequirement): void {
    const note = {
      type: 'NEW_REQUIREMENT' as const,
      title: `Approve T.D requirement: ${requirementSubject(req)}`,
      message: `${req.requested_by_name} raised a requirement at ${req.site_name} for the Transport Department to buy. It needs your approval.`,
      data: req,
    };
    const approvers = tdApprovers(this.users).filter((u) => u.id !== req.requested_by_id);
    if (approvers.length > 0) {
      this.broadcastNotification({ ...note, targetRoles: ['purchase_head', 'purchaser'], targetUserIds: approvers.map((u) => u.id) });
    } else {
      this.broadcastNotification({ ...note, targetRoles: ['director'] });
    }
  }

  /** Notifies the Purchase Head for a material and the associates working under them. */
  private notifyPurchaseTeam(
    note: { type: NotificationType; title: string; message: string; data: unknown; waitsFor?: WaitsFor },
    headName: string | undefined
  ): void {
    if (headName === TD_PERSON_NAME) {
      this.notifyTD(note);
      return;
    }
    this.broadcastNotification({ ...note, targetRoles: ['purchase_head'], targetNames: this.headTargetNames(headName) });
    this.broadcastNotification({ ...note, targetRoles: ['purchaser'], targetUserIds: this.associateIdsFor(headName) });
  }

  public getResponsiblePurchaseHead(category?: string): string | undefined {
    this.init();
    if (!category) return undefined;
    // The client's 16 material types decide first; a summary listing several ("Steel, Cement") goes by its first one
    const type = materialTypeFor(category) ?? category.split(',').map((part) => materialTypeFor(part)).find(Boolean);
    if (type) return type.head;
    // Anything else: the item master, skipping entries that name no one (duplicates like "Mess Item" vs "Mess Items")
    const target = category.trim().toLowerCase();
    const matchedItem = this.items.find(
      (it) =>
        Boolean(it.responsible_person) &&
        (it.category.toLowerCase() === target ||
          target.includes(it.category.toLowerCase()) ||
          it.category.toLowerCase().includes(target))
    );
    return matchedItem?.responsible_person;
  }

  // --- Audit Trail ---
  public logAudit(log: Omit<AuditLog, 'id' | 'created_at'>): AuditLog {
    const newLog: AuditLog = {
      id: `aud-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      ...log,
      created_at: new Date().toISOString(),
    };
    this.auditLogs = [newLog, ...this.auditLogs];
    this.save(STORAGE_KEYS.AUDIT, this.auditLogs);
    return newLog;
  }

  /** The history shown is only what this device keeps: older lines come with this session's first download. */
  public olderHistoryToCome(): boolean {
    this.init();
    return !this.lastHydratedAt && this.auditLogs.length >= MAX_DEVICE_AUDIT;
  }

  public getAuditLogs(entityType?: string, entityId?: string): AuditLog[] {
    this.init();
    if (!entityType && !entityId) return this.auditLogs;
    return this.auditLogs.filter((log) => {
      const matchType = !entityType || log.entity_type === entityType;
      const matchId = !entityId || log.entity_id === entityId;
      return matchType && matchId;
    });
  }

  // --- Sites ---
  public getSites(onlyApproved: boolean = true): SiteMaster[] {
    this.init();
    if (!onlyApproved) return this.sites;
    return this.sites.filter(
      (s) => s.active !== false && (s.approval_status === 'Approved' || !s.approval_status)
    );
  }

  public getPendingSites(): SiteMaster[] {
    this.init();
    return this.sites.filter((s) => s.approval_status === 'Pending');
  }

  public approveSite(siteId: string, adminName: string = 'Amar Agarwal'): SiteMaster | undefined {
    this.init();
    const site = this.sites.find((s) => s.id === siteId);
    if (!site) return undefined;

    site.active = true;
    site.approval_status = 'Approved';
    site.approved_by_name = adminName;
    site.approved_at = new Date().toISOString();

    this.save(STORAGE_KEYS.SITES, this.sites);
    this.logAudit({
      entity_type: 'site',
      entity_id: site.id,
      action: 'SITE_APPROVED',
      actor_id: 'user-amar',
      actor_name: adminName,
      actor_role: 'director',
      comment: `Site ${site.name} (${site.code}) approved.`,
    });

    this.notify();
    return site;
  }

  public rejectSite(siteId: string, adminName: string = 'Amar Agarwal', reason?: string): SiteMaster | undefined {
    this.init();
    const site = this.sites.find((s) => s.id === siteId);
    if (!site) return undefined;

    site.active = false;
    site.approval_status = 'Rejected';
    site.rejection_reason = reason || 'Declined by administrator';

    this.save(STORAGE_KEYS.SITES, this.sites);
    this.logAudit({
      entity_type: 'site',
      entity_id: site.id,
      action: 'SITE_REJECTED',
      actor_id: 'user-amar',
      actor_name: adminName,
      actor_role: 'director',
      comment: `Site proposal ${site.name} (${site.code}) rejected: ${site.rejection_reason}`,
    });

    this.notify();
    return site;
  }

  public addSite(
    siteData: Omit<SiteMaster, 'id' | 'open_requirements_count' | 'pending_pos_count' | 'pending_payments_count'>,
    creatorName: string = 'Amar Agarwal',
    creatorRole: UserRole = 'director',
    autoApprove: boolean = true
  ): SiteMaster {
    if (creatorRole !== 'director') {
      throw new Error('Only Admin (Director) can create new sites.');
    }
    const id = `site-${siteData.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const newSite: SiteMaster = {
      id,
      ...siteData,
      active: autoApprove,
      approval_status: autoApprove ? 'Approved' : 'Pending',
      requested_by_name: creatorName,
      requested_by_role: creatorRole,
      requested_at: new Date().toISOString(),
      approved_by_name: autoApprove ? creatorName : undefined,
      approved_at: autoApprove ? new Date().toISOString() : undefined,
      open_requirements_count: 0,
      pending_pos_count: 0,
      pending_payments_count: 0,
    };
    this.sites = [...this.sites, newSite];
    this.save(STORAGE_KEYS.SITES, this.sites);
    this.logAudit({
      entity_type: 'site',
      entity_id: newSite.id,
      action: autoApprove ? 'SITE_CREATED' : 'SITE_PROPOSED',
      actor_id: creatorRole === 'director' ? 'user-amar' : `user-${creatorRole}`,
      actor_name: creatorName,
      actor_role: creatorRole,
      comment: autoApprove
        ? `New site registered and approved: ${newSite.name} (${newSite.code})`
        : `New site proposed: ${newSite.name} (${newSite.code}), waiting for the Director's approval`,
    });

    if (!autoApprove && this.directorIsTold('newSite')) {
      this.broadcastNotification({
        type: 'NEW_SITE_PROPOSAL',
        title: `New site added: ${newSite.name} (${newSite.code})`,
        message: `${creatorName} added the site "${newSite.name}". Director approval required.`,
        data: newSite,
        targetRoles: ['director'],
      });
    }

    this.notify();
    return newSite;
  }

  // --- Items & Vendors ---
  public getItems(): ItemMaster[] {
    this.init();
    return this.items;
  }

  public addItem(item: Omit<ItemMaster, 'id'>): ItemMaster {
    const newItem: ItemMaster = {
      id: `item-${Date.now()}`,
      ...item,
    };
    this.items = [...this.items, newItem];
    this.save(STORAGE_KEYS.ITEMS, this.items);
    this.notify();
    return newItem;
  }

  private shownVendors?: { from: VendorMaster[]; list: VendorMaster[] };

  public getVendors(): VendorMaster[] {
    this.init();
    // One list per saved list, so a screen that keeps it does not see a new one on every read
    if (this.shownVendors?.from !== this.vendors) this.shownVendors = { from: this.vendors, list: withOwnerPersons(this.vendors) };
    return this.shownVendors.list;
  }

  public getVendorsForCategory(category?: string): VendorMaster[] {
    this.init();
    if (!category || category === 'all') return this.getVendors();
    const target = category.trim().toLowerCase();
    return this.getVendors().filter((v) => {
      const cats = [v.category, ...(v.categories || [])].filter(Boolean) as string[];
      return cats.some(
        (c) => c.toLowerCase() === target || c.toLowerCase().includes(target) || target.includes(c.toLowerCase())
      );
    });
  }

  /**
   * Adds a party to the vendor master (Changes.pdf point 6): by the purchase team or the Director, never twice under
   * one name (ignoring case and spaces), and always with its creditor owner.
   */
  public addVendor(
    vendorData: Omit<VendorMaster, 'id' | 'last_rates'>,
    actor: Pick<UserProfile, 'role'>
  ): VendorMaster {
    this.init();
    if (!canAddParty(actor)) throw new Error('Only the purchase team and the Director add a party.');
    const name = tidyPartyName(vendorData.name ?? '');
    if (!name) throw new Error('Type the party name.');
    const same = findSameParty(this.vendors, name);
    if (same) throw new Error(`"${same.name}" is already in the party list. Pick it from the list.`);
    const owner = vendorData.assigned_owner?.replace(/\s+/g, ' ').trim();
    if (!owner) throw new Error('Pick the creditor owner of this party.');
    const creditProblem = creditDaysProblem(vendorData.credit_days);
    if (creditProblem) throw new Error(creditProblem);
    const newVendor: VendorMaster = {
      id: `vendor-${Date.now()}`,
      ...vendorData,
      name,
      assigned_owner: owner,
      last_rates: [],
    };
    this.vendors = [...this.vendors, newVendor];
    this.save(STORAGE_KEYS.VENDORS, this.vendors);
    this.notify();
    return newVendor;
  }

  /**
   * Sets the days a party gives to pay after its bill (enhancement 3): the purchase team or the Director. Empty
   * (undefined) takes it off, and its bills go back to showing only their age.
   */
  public setPartyCreditDays(vendorId: string, days: number | undefined, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): VendorMaster {
    this.init();
    if (!canAddParty(actor)) throw new Error('Only the purchase team and the Director set credit days.');
    const problem = creditDaysProblem(days);
    if (problem) throw new Error(problem);
    const vendor = this.vendors.find((v) => v.id === vendorId);
    if (!vendor) throw new Error('This party is not on this phone.');
    const updated: VendorMaster = { ...vendor };
    if (days === undefined) delete updated.credit_days;
    else updated.credit_days = days;
    this.vendors = this.vendors.map((v) => (v.id === vendorId ? updated : v));
    this.save(STORAGE_KEYS.VENDORS, this.vendors);
    this.notify();
    return updated;
  }

  /**
   * Saves a party's bank details, the account the bank file pays into (19 Dec): the Director's alone. All three blank
   * takes them off. The change is written to the history with the old and new account's last 4 digits.
   */
  public setPartyBankDetails(
    vendorId: string,
    details: PartyBankDetails,
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): VendorMaster {
    this.init();
    if (!canEditBankDetails(actor)) throw new Error('Only the Director enters or changes bank details.');
    const problem = bankDetailsProblem(details);
    if (problem) throw new Error(problem);
    const vendor = this.vendors.find((v) => v.id === vendorId);
    if (!vendor) throw new Error('This party is not on this phone.');
    const next = tidyBankDetails(details);
    if (!bankDetailsChanged(vendor, next)) return vendor;
    const updated: VendorMaster = { ...vendor, ...next };
    this.vendors = this.vendors.map((v) => (v.id === vendorId ? updated : v));
    this.save(STORAGE_KEYS.VENDORS, this.vendors);
    const had = hasBankDetails(vendor);
    const action = !next.account_number ? 'Bank details removed' : had ? 'Bank details changed' : 'Bank details added';
    this.logAudit({
      entity_type: 'vendor',
      entity_id: vendorId,
      action,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${vendor.name}: ${action.toLowerCase()}${had ? `, was A/c ${maskAccount(vendor.account_number)} ${vendor.ifsc}` : ''}${
        next.account_number ? `, now A/c ${maskAccount(next.account_number)} ${next.ifsc}` : ''
      }`,
    });
    this.notify();
    return updated;
  }

  // --- Requirements ---
  public getRequirements(siteId?: string): SiteRequirement[] {
    this.init();
    if (!siteId || siteId === 'all') return this.requirements;
    return this.requirements.filter((r) => r.site_id === siteId);
  }

  public getRequirementById(id: string): SiteRequirement | undefined {
    this.init();
    return this.requirements.find((r) => r.id === id);
  }

  /** The Director's settings for everyone; the defaults until the Director first changes one. */
  public getAppSettings(): AppSettings {
    this.init();
    return this.appSettings.find((s) => s.id === APP_SETTINGS_ID) ?? DEFAULT_APP_SETTINGS;
  }

  /** Lets requirements be dated before the current month, or not. The Director's switch, for every phone. */
  public setAllowPastRequirementDates(allow: boolean, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings({ allow_past_requirement_dates: allow }, actor);
  }

  /** Makes the separate GRN photos required, or optional. The Director's switch, for every phone. */
  public setGrnPhotosRequired(required: boolean, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings({ grn_photos_required: required }, actor);
  }

  /** The Directors without a login, offered when an approval names which Director approved. The Director's list. */
  public setDirectorNames(names: string[], actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings({ director_names: cleanDirectorNames(names) }, actor);
  }

  /**
   * Turns deleting on or off (Changes.pdf 3.1). Off by default; it stays on until the Director turns it off, and a
   * banner on every screen says who turned it on and when.
   */
  public setAllowDeletingEntries(allow: boolean, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings(
      allow
        ? { allow_deleting_entries: true, deleting_turned_on_by: actor.name, deleting_turned_on_at: new Date().toISOString() }
        : { allow_deleting_entries: false },
      actor
    );
  }

  /** The Director's stock count switch (client 15 Dec, item 4): off by default, with a banner while on. */
  public setAllowStockCount(allow: boolean, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings(
      allow
        ? { allow_stock_count: true, stock_count_turned_on_by: actor.name, stock_count_turned_on_at: new Date().toISOString() }
        : { allow_stock_count: false },
      actor
    );
  }

  /** The Director's switch letting a Purchase Head verify and receive at sites (Sunny, 21 Dec): on unless turned off. */
  public setAllowPurchaseHeadGRN(allow: boolean, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings({ allow_purchase_head_grn: allow }, actor);
  }

  /**
   * The two people who verify every receipt before its bill can be paid (Sunny, 22 Dec); an empty list turns it off.
   * Receipts from the moment it is turned on wait for them; changing a name keeps that moment.
   */
  public setGRNVerifiers(ids: string[], actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    this.init();
    const chosen = [...new Set(ids.filter(Boolean))];
    if (chosen.length === 0) return this.changeAppSettings({ grn_verifier_ids: [], grn_verify_from: undefined }, actor);
    if (chosen.length !== GRN_VERIFIERS_NEEDED) throw new Error('Pick two different people to verify.');
    const allowed = new Set(verifierChoices(this.users).map((u) => u.id));
    if (chosen.some((id) => !allowed.has(id))) throw new Error('Pick approved accounts that are not site engineers.');
    const now = this.getAppSettings();
    const from = grnVerifierIds(now).length > 0 && now.grn_verify_from ? now.grn_verify_from : new Date().toISOString();
    return this.changeAppSettings({ grn_verifier_ids: chosen, grn_verify_from: from }, actor);
  }

  /** Whether people may ask for an account from the sign-in page, or only the Director makes logins (Sunny, 23 Dec). */
  public setSignUpOpen(open: boolean, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings({ sign_up_open: open }, actor);
  }

  /** The companies vendors bill (Sunny, 23 Dec). POs already made keep the company they were made with. */
  public setBillingCompanies(list: BillingCompany[], actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    return this.changeAppSettings({ billing_companies: cleanBillingCompanies(list) }, actor);
  }

  /** One of the two named people verifies the goods on a receipt, for themselves only. */
  public verifyGRN(grnId: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): GoodsReceiptNote {
    this.init();
    const grn = this.grns.find((g) => g.id === grnId);
    if (!grn) throw new Error('Receipt not found.');
    const settings = this.getAppSettings();
    if (!isGRNVerifier(actor.id, settings)) throw new Error('Only the two people the Director named in Settings verify receipts.');
    if (!waitsForVerifier(grn, actor.id, settings)) return grn;
    const updated: GoodsReceiptNote = {
      ...grn,
      verifications: [...(grn.verifications ?? []), { user_id: actor.id, name: actor.name, at: new Date().toISOString() }],
    };
    this.grns = this.grns.map((g) => (g.id === grnId ? updated : g));
    this.save(STORAGE_KEYS.GRNS, this.grns);
    const left = verifiersPending(updated, settings).map((id) => this.users.find((u) => u.id === id)?.name ?? 'the other person');
    this.logAudit({
      entity_type: 'grn',
      entity_id: grnId,
      action: 'GRN_VERIFIED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} verified ${updated.qty_received} ${updated.unit} of ${updated.item_name} received on ${updated.po_number}. ${
        left.length > 0 ? `Still to verify: ${left.join(' and ')}.` : 'Both have verified it.'
      }`,
    });
    this.notify();
    return updated;
  }

  /** Why a bill cannot be paid yet for want of the two people's verification, or null. */
  public paymentVerifyHold(payment: Pick<PaymentRecord, 'grn_ids' | 'po_id'>): string | null {
    this.init();
    return paymentVerifyHold(payment, this.grns, this.getAppSettings(), this.users);
  }

  /** Receipts just recorded that the two verifiers are yet to be told of; one delivery of many items is one notice. */
  private toVerify: GoodsReceiptNote[] = [];
  private tellVerifiers(grn: GoodsReceiptNote): void {
    if (verifiersPending(grn, this.getAppSettings()).length === 0) return;
    this.toVerify.push(grn);
    if (this.toVerify.length > 1) return;
    queueMicrotask(() => {
      const grns = this.toVerify;
      this.toVerify = [];
      const [first] = grns;
      const what = grns.map((g) => `${g.qty_received} ${g.unit} ${g.item_name.trim()}`);
      this.broadcastNotification({
        type: 'GRN_VERIFY',
        title: `Verify goods received: ${[...new Set(grns.map((g) => g.po_number))].join(', ')}`,
        message: `${what.slice(0, 3).join(', ')}${what.length > 3 ? ` and ${what.length - 3} more` : ''} received at ${first.site_name} by ${
          first.received_by_name
        }. Verify it on the GRN tab: the bill can be paid once both of you have.`,
        data: first,
        targetUserIds: grnVerifierIds(this.getAppSettings()),
        waitsFor: first.waits_for,
        actorId: first.received_by_id,
      });
    });
  }

  public isStockCountOn(): boolean {
    return Boolean(this.getAppSettings().allow_stock_count);
  }

  /** The PO amount from which quotes from 3 parties are needed (enhancement 6); 0 or empty makes quotes optional. */
  public setQuotesRequiredAbove(amount: number | undefined, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    if (amount !== undefined && !(amount >= 0)) throw new Error('The amount cannot be below 0.');
    return this.changeAppSettings({ quotes_required_above: amount && amount > 0 ? Math.round(amount) : 0 }, actor);
  }

  /** How many days each step of a purchase may wait before Lifecycle marks it; 0 for no limit (Sunny, 25 Dec). */
  public setStepDays(days: Partial<Record<TimedStep, number>>, actor: Pick<UserProfile, 'name' | 'role'>): AppSettings {
    for (const n of Object.values(days)) if (!Number.isInteger(n) || n < 0 || n > 365) throw new Error('Enter whole days, from 0 to 365.');
    return this.changeAppSettings({ step_days: { ...stepDaysOf(this.getAppSettings()), ...days } }, actor);
  }

  /** Who can be named as the Director who approved: the Director accounts and the Settings list, A to Z. */
  public getDirectorChoices(): DirectorChoice[] {
    this.init();
    return directorChoices(this.users, this.getAppSettings());
  }

  private changeAppSettings(
    change: Partial<
      Pick<
        AppSettings,
        | 'allow_past_requirement_dates'
        | 'grn_photos_required'
        | 'director_names'
        | 'allow_deleting_entries'
        | 'deleting_turned_on_by'
        | 'deleting_turned_on_at'
        | 'stock_item_aliases'
        | 'stock_min_levels'
        | 'quotes_required_above'
        | 'step_days'
        | 'allow_stock_count'
        | 'allow_purchase_head_grn'
        | 'grn_verifier_ids'
        | 'grn_verify_from'
        | 'sign_up_open'
        | 'billing_companies'
        | 'stock_count_turned_on_by'
        | 'stock_count_turned_on_at'
      >
    >,
    actor: Pick<UserProfile, 'name' | 'role'>
  ): AppSettings {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director changes this setting.');
    const updated: AppSettings = {
      ...this.getAppSettings(),
      ...change,
      updated_by: actor.name,
      updated_at: new Date().toISOString(),
    };
    this.appSettings = [updated, ...this.appSettings.filter((s) => s.id !== APP_SETTINGS_ID)];
    this.save(STORAGE_KEYS.SETTINGS, this.appSettings);
    this.notify();
    return updated;
  }

  public createRequirement(
    reqData: Omit<SiteRequirement, 'id' | 'created_at' | 'updated_at'>,
    actorRole: UserRole = 'site_engineer'
  ): SiteRequirement {
    // The day it is for: today unless chosen, within what the Director allows; required-by on or after it
    const requirementDate = reqData.requirement_date || todayDateKey();
    // Past dates only for whoever may back-date (the Director, or full rights), even with the switch on (Karan, 7 Dec)
    const raiser = this.users.find((u) => u.id === reqData.requested_by_id);
    const dateProblem = requirementDateProblem(
      requirementDate,
      mayBackDate(actorRole, this.getAppSettings()) || (raiser ? mayBackDate(raiser, this.getAppSettings()) : false)
    );
    if (dateProblem) throw new Error(dateProblem);
    const requiredByIssue = reqData.status === 'Draft' ? null : requiredByProblem(reqData.required_by_date, requirementDate);
    if (requiredByIssue) throw new Error(requiredByIssue);

    const id = this.nextNumber('REQ-2026-', this.requirements.map((r) => r.id), 3, this.requirements.length + 1);

    const now = new Date().toISOString();
    const resolvedStatus: RequirementStatus =
      reqData.status === 'Draft'
        ? 'Draft'
        : reqData.status === 'Approved' && (actorRole === 'purchase_head' || actorRole === 'director')
        ? 'Approved'
        : 'Submitted';

    const newReq: SiteRequirement = {
      id,
      ...reqData,
      // T.D's own requirement (case 4) is the Transport Department's to buy, whoever the form named
      ...(isTDOwnRequirement(reqData, this.sites) ? { purchase_person_id: TD_PERSON.id, purchase_person_name: TD_PERSON.name } : {}),
      requirement_date: requirementDate,
      status: resolvedStatus,
      reviewed_by:
        resolvedStatus === 'Approved'
          ? reqData.reviewed_by || 'Purchase Head Approved'
          : reqData.reviewed_by,
      reviewed_at: resolvedStatus === 'Approved' ? reqData.reviewed_at || now : reqData.reviewed_at,
      created_at: now,
      updated_at: now,
    };

    this.requirements = [newReq, ...this.requirements];
    this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);

    this.logAudit({
      entity_type: 'requirement',
      entity_id: id,
      action: 'CREATED',
      to_status: newReq.status,
      actor_id: newReq.requested_by_id,
      actor_name: newReq.requested_by_name,
      actor_role: actorRole,
      comment: `Raised requirement for ${requirementSubject(newReq)} (${newReq.priority.toUpperCase()})`,
    });

    // Route requirement notification exclusively to the respective Purchase Head (no other Purchase Head or Admin)
    if (newReq.status !== 'Draft' && isTDOwnRequirement(newReq, this.sites)) {
      // T.D's own requirement (case 4) goes to whoever the Director named to approve it, else the Director
      this.notifyTDApprovers(newReq);
    } else if (newReq.status !== 'Draft' && this.purchaseHeadForRequirement(newReq) === TD_PERSON_NAME) {
      const note = {
        type: 'NEW_REQUIREMENT' as const,
        title: `New Requirement: ${requirementSubject(newReq)}`,
        message: `${newReq.requested_by_name} raised a request at ${newReq.site_name} for the Transport Department.`,
        data: newReq,
      };
      this.notifyTD(note, newReq.requested_by_id);
      // A requirement is approved by a Purchase Head: with none in T.D, the Director decides it, so is told
      const tdHasHead = transportAccounts(this.users).some((u) => u.role === 'purchase_head');
      if (newReq.status === 'Submitted' && !tdHasHead && transportAccounts(this.users).length > 0) {
        this.broadcastNotification({ ...note, targetRoles: ['director'] });
      }
    } else if (newReq.status !== 'Draft') {
      const respectiveHead = this.purchaseHeadForRequirement(newReq);
      this.broadcastNotification({
        type: 'NEW_REQUIREMENT',
        title: `New Requirement: ${requirementSubject(newReq)}`,
        message:
          newReq.status === 'Submitted'
            ? `${newReq.requested_by_name} raised request at ${newReq.site_name} (Awaiting Purchase Head Approval)`
            : `${newReq.requested_by_name} raised request at ${newReq.site_name} (Ready for PO)`,
        data: newReq,
        targetRoles: ['purchase_head'],
        targetNames: this.headTargetNames(respectiveHead),
      });
      if (this.directorIsTold('newRequirement')) {
        this.broadcastNotification({
          type: 'NEW_REQUIREMENT',
          title: `New Requirement: ${requirementSubject(newReq)}`,
          message: `${newReq.requested_by_name} raised a request at ${newReq.site_name}.`,
          data: newReq,
          targetRoles: ['director'],
        });
      }
      if (newReq.status === 'Approved') {
        // Raised already approved: the associates who raise the PO need to know straight away.
        this.broadcastNotification({
          type: 'REQUIREMENT_APPROVED',
          title: `Requirement Approved: ${newReq.id}`,
          message: `${requirementSubject(newReq)} at ${newReq.site_name}, raised by ${newReq.requested_by_name}. Ready for PO creation.`,
          data: newReq,
          targetRoles: ['purchaser'],
          targetUserIds: this.associateIdsFor(respectiveHead),
        });
      }
    }

    this.notify();
    return newReq;
  }

  /**
   * The answer to a query (QA 1313): whoever raised the requirement replies, and it goes back to Submitted for the
   * Purchase Head (or Director) to decide again. Whoever asked the question is told, with the reply.
   */
  public replyToRequirementQuery(id: string, reply: string, actor: { id: string; name: string; role: UserRole }): SiteRequirement {
    this.init();
    const req = this.requirements.find((r) => r.id === id);
    if (!req) throw new Error('That requirement was not found.');
    if (req.status !== 'Query') throw new Error('Only a requirement with a query can be answered.');
    if (!reply.trim()) throw new Error('Type your answer to the query before sending it back.');
    if (actor.role === 'site_engineer' && req.requested_by_id !== actor.id) {
      throw new Error('Only the person who raised this requirement can answer its query.');
    }
    const asker = req.reviewed_by;
    const question = req.approval_comment;
    req.status = 'Submitted';
    req.approval_comment = `Reply from ${actor.name}: ${reply.trim()}`;
    req.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
    this.logAudit({
      entity_type: 'requirement',
      entity_id: id,
      action: 'STATUS_CHANGED',
      from_status: 'Query',
      to_status: 'Submitted',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Answered the query${question ? ` "${question}"` : ''}: ${reply.trim()}`,
    });

    const note = {
      type: 'NEW_REQUIREMENT' as const,
      title: `Query answered: ${requirementSubject(req)}`,
      message: `${actor.name} answered the query on ${req.id} at ${req.site_name}: "${reply.trim()}". It waits for approval again.`,
      data: req,
    };
    const head = this.purchaseHeadForRequirement(req);
    if (isTDOwnRequirement(req, this.sites)) {
      this.notifyTDApprovers(req);
    } else if (head === TD_PERSON_NAME) {
      this.notifyTD(note, actor.id);
    } else {
      const headIds = this.headIdsFor(head, actor);
      if (headIds.length > 0) this.broadcastNotification({ ...note, targetRoles: ['purchase_head'], targetUserIds: headIds });
    }
    // A Director who asked hears the answer too
    const askingDirector = asker
      ? this.users.find((u) => u.role === 'director' && u.id !== actor.id && normaliseName(u.name) === normaliseName(asker))
      : undefined;
    if (askingDirector) this.broadcastNotification({ ...note, targetRoles: ['director'], targetUserIds: [askingDirector.id] });

    this.notify();
    return req;
  }

  public updateRequirementStatus(
    id: string,
    newStatus: RequirementStatus,
    comment?: string,
    actorName: string = 'Yogesh Sir',
    actorRole: UserRole = 'purchase_head',
    confirmedWithDirector?: { id?: string; name: string },
    actorId?: string,
    /** An approval's date: today unless the Director, with past dates on, picks an earlier day (QA 1112, K1). */
    options?: { date?: string }
  ): SiteRequirement | undefined {
    this.init();
    const req = this.requirements.find((r) => r.id === id);
    if (!req) return undefined;
    // T.D's own requirement (case 4, decision D): approved by the account the Director named, else the Director.
    // Their approval is final: no Director step, no "which Director" question.
    const tdOwn = isTDOwnRequirement(req, this.sites);
    const actorAccount =
      (actorId ? this.users.find((u) => u.id === actorId) : undefined) ??
      this.users.find((u) => u.role === actorRole && normaliseName(u.name) === normaliseName(actorName));
    const approvalDate =
      newStatus === 'Approved' ? this.stepDate(options?.date, 'approval date', actorRole, stepBeforeApproval(req), actorAccount?.id) : undefined;
    const deciding = newStatus === 'Approved' || newStatus === 'Rejected';
    if (deciding && tdOwn) {
      if (!mayApproveTDRequirement(actorAccount ?? { id: actorId ?? '', role: actorRole }, this.users)) {
        throw new Error(`Transport Dept requirements are approved by ${tdApproverText(this.users)}.`);
      }
    } else if (deciding && actorRole !== 'purchase_head' && actorRole !== 'director' && !hasFullRights(actorAccount)) {
      throw new Error('Only Purchase Head or Director can approve or reject requirements.');
    }

    if (newStatus === 'Rejected' && actorRole !== 'director' && !comment?.trim()) {
      throw new Error('Give the reason for rejecting this requirement.');
    }
    if (newStatus === 'Query' && !comment?.trim()) {
      throw new Error('Add a comment explaining what needs to be clarified before raising a query.');
    }

    // A Purchase Head acts only on requirements for the materials they are responsible for.
    if (actorRole === 'purchase_head' && !(tdOwn && deciding)) {
      const actorUser = this.users.find(
        (u) => u.role === 'purchase_head' && normaliseName(u.name) === normaliseName(actorName)
      );
      if (actorUser && !isRequirementVisibleToUser(req, actorUser, this.users)) {
        throw new Error('You can only act on requirements for the materials you are responsible for.');
      }
    }

    // An approval names the Director who approved it (Changes.pdf 2.0): a Director account, or a name on the
    // Settings list. A Purchase Head must pick one; a Director who picks none is taken to be the one approving.
    let consultedDirector: { id?: string; name: string } | undefined;
    if (newStatus === 'Approved' && !tdOwn && (actorRole === 'purchase_head' || actorRole === 'director' || hasFullRights(actorAccount))) {
      if (confirmedWithDirector) {
        const wanted = confirmedWithDirector.name.trim().toLowerCase();
        const picked = directorChoices(this.users, this.getAppSettings()).find((d) =>
          confirmedWithDirector.id ? d.userId === confirmedWithDirector.id : !d.userId && d.name.toLowerCase() === wanted
        );
        if (!picked) throw new Error('Select the director who approved this requirement before approving it.');
        consultedDirector = { id: picked.userId, name: picked.name };
      } else if (actorRole === 'director') {
        const self = this.users.find((u) => u.role === 'director' && normaliseName(u.name) === normaliseName(actorName));
        consultedDirector = { id: self?.id, name: self?.name ?? actorName };
      } else {
        throw new Error('Select the director who approved this requirement before approving it.');
      }
    }

    const oldStatus = req.status;
    req.status = newStatus;
    req.approval_comment = comment || req.approval_comment;
    req.reviewed_by = actorName;
    req.reviewed_at = new Date().toISOString();
    if (approvalDate) req.approval_date = approvalDate;
    if (consultedDirector) {
      req.confirmed_with_director_id = consultedDirector.id;
      req.confirmed_with_director_name = consultedDirector.name;
    }
    if (tdOwn && newStatus === 'Approved') {
      req.td_approver_id = actorAccount?.id;
      req.td_approver_name = actorAccount?.name ?? actorName;
    }
    // The audit log names the Director, whatever the note says (or T.D's approver, for T.D's own requirement)
    const directorNote =
      consultedDirector && !(comment ?? '').includes(consultedDirector.name)
        ? ` (Director: ${consultedDirector.name})`
        : tdOwn && newStatus === 'Approved'
          ? ` (T.D approver: ${req.td_approver_name})`
          : '';
    req.updated_at = new Date().toISOString();

    this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);

    this.logAudit({
      entity_type: 'requirement',
      entity_id: id,
      action: 'STATUS_CHANGED',
      from_status: oldStatus,
      to_status: newStatus,
      actor_id: actorAccount?.id ?? 'actor',
      actor_name: actorName,
      actor_role: actorRole,
      comment: (comment || `Status updated from ${oldStatus} to ${newStatus}`) + directorNote + this.datedNote(approvalDate),
    });

    // Who approved, as the notices say it: the Director picked, and who recorded it if someone else did (QA 1313)
    const approvedBy = consultedDirector
      ? normaliseName(consultedDirector.name) === normaliseName(actorName)
        ? `Director ${consultedDirector.name}`
        : `Director ${consultedDirector.name} (recorded by ${actorName})`
      : actorName;

    if (newStatus === 'Approved' && this.purchaseHeadForRequirement(req) === TD_PERSON_NAME) {
      // Sent to the Transport Department: T.D raises the PO or issues from stock
      // (whoever raised it hears once, below)
      this.notifyTD(
        {
          type: 'REQUIREMENT_APPROVED',
          title: `Requirement Approved: ${req.id}`,
          message: `${requirementSubject(req)} at ${req.site_name} approved by ${approvedBy}. Issue it from stock or raise the PO.`,
          data: req,
        },
        [actorAccount?.id, req.requested_by_id]
      );
      if (req.requested_by_id !== actorAccount?.id) {
        this.broadcastNotification({
          type: 'REQUIREMENT_APPROVED',
          title: `Your requirement ${req.id} was approved`,
          message: `${requirementSubject(req)} at ${req.site_name} approved by ${approvedBy}.${tdOwn ? ' Raise the PO.' : ''}`,
          data: req,
          targetUserIds: [req.requested_by_id],
        });
      }
    } else if (newStatus === 'Approved') {
      // Tell the material's Purchase Head (unless they approved it themselves), the Purchase Associates who work
      // under them (or all of them if none are assigned), and the requesting Site Engineer.
      const responsibleHead = this.purchaseHeadForRequirement(req);
      const headIds = this.headIdsFor(responsibleHead, actorRole === 'purchase_head' ? { name: actorName } : undefined);
      if (headIds.length > 0) {
        this.broadcastNotification({
          type: 'REQUIREMENT_APPROVED',
          title: `Requirement Approved: ${req.id}`,
          message: `${requirementSubject(req)} at ${req.site_name} approved by ${approvedBy}. Your team can raise the PO.`,
          data: req,
          targetRoles: ['purchase_head'],
          targetUserIds: headIds,
        });
      }
      this.broadcastNotification({
        type: 'REQUIREMENT_APPROVED',
        title: `Requirement Approved: ${req.id}`,
        message: `${requirementSubject(req)} approved by ${approvedBy}. Ready for PO creation.`,
        data: req,
        targetRoles: ['purchaser'],
        targetUserIds: this.associateIdsFor(this.purchaseHeadForRequirement(req) ?? actorName),
      });
      this.broadcastNotification({
        type: 'REQUIREMENT_APPROVED',
        title: `Your requirement ${req.id} was approved`,
        message: `${requirementSubject(req)} at ${req.site_name} approved by ${approvedBy}. The purchase team will raise the PO.`,
        data: req,
        targetRoles: ['site_engineer'],
        targetUserIds: [req.requested_by_id],
      });
    }

    if (newStatus === 'Query') {
      this.broadcastNotification({
        type: 'REQUIREMENT_QUERY',
        title: `Query on your requirement ${req.id}`,
        message: `${actorName} asked: ${comment?.trim()}`,
        data: req,
        targetRoles: ['site_engineer'],
        targetUserIds: [req.requested_by_id],
      });
    }

    if (newStatus === 'Rejected') {
      this.broadcastNotification({
        type: 'REQUIREMENT_REJECTED',
        title: `Your requirement ${req.id} was rejected`,
        message: `${requirementSubject(req)} at ${req.site_name} rejected by ${actorName}${comment?.trim() ? `: ${comment.trim()}` : '.'}`,
        data: req,
        targetRoles: ['site_engineer'],
        targetUserIds: [req.requested_by_id],
      });
    }

    this.notify();
    return req;
  }

  // --- Advance Payments ---
  public getAdvancePayments(siteId?: string): AdvancePaymentRecord[] {
    this.init();
    if (!siteId || siteId === 'all') return this.advancePayments;
    return this.advancePayments.filter((a) => a.site_id === siteId);
  }

  public createAdvancePayment(data: Omit<AdvancePaymentRecord, 'id' | 'created_at'>): AdvancePaymentRecord {
    const id = this.nextNumber('ADV-2026-', this.advancePayments.map((a) => a.id), 3, this.advancePayments.length + 1);
    const newAdv: AdvancePaymentRecord = {
      id,
      ...data,
      created_at: new Date().toISOString(),
    };
    this.advancePayments = [newAdv, ...this.advancePayments];
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);

    // Update requirement advance_payment_id
    const req = this.requirements.find((r) => r.id === data.requirement_id);
    if (req) {
      req.advance_required = true;
      req.advance_payment_id = id;
      this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
    }

    this.logAudit({
      entity_type: 'advance_payment',
      entity_id: id,
      action: data.status === 'Paid' ? 'PAID' : 'CREATED',
      to_status: data.status,
      actor_id: 'purchaser',
      actor_name: data.paid_by || 'Alok Khandelwal',
      actor_role: 'purchaser',
      comment: `Advance payment of ₹${data.amount.toLocaleString('en-IN')} marked as ${data.status} (${referenceWord(data.payment_mode)} ${data.utr_reference})`,
    });

    this.notify();
    return newAdv;
  }

  /** Advances on one PO, newest first. */
  public getAdvancesForPO(poId: string): AdvancePaymentRecord[] {
    this.init();
    return this.advancePayments.filter((a) => a.po_id === poId);
  }

  /**
   * The purchase team asks for an advance on a PO, as an amount or a percentage of its value. Nothing is paid until
   * the Director approves it; the Director is told it is waiting.
   */
  public requestPOAdvance(
    poId: string,
    ask: { amount?: number; percent?: number; notes?: string },
    actor: { id: string; name: string; role: UserRole }
  ): AdvancePaymentRecord {
    this.init();
    if (actor.role === 'site_engineer') throw new Error('Advances are asked for by the purchase team.');
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('Purchase order not found.');
    const amount = advanceAmountFor(po, ask);
    const problem = advanceRequestProblem(po, amount, this.getAdvancesForPO(po.id), ask.percent);
    if (problem) throw new Error(problem);

    const now = new Date().toISOString();
    const id = this.nextNumber('ADV-2026-', this.advancePayments.map((a) => a.id), 3, this.advancePayments.length + 1);
    const advance: AdvancePaymentRecord = {
      id,
      requirement_id: po.requirement_id,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      amount,
      ...(ask.percent !== undefined ? { percent_of_po: ask.percent } : {}),
      payment_mode: 'NEFT/RTGS',
      utr_reference: '',
      status: 'Requested',
      requested_by_id: actor.id,
      requested_by_name: actor.name,
      requested_at: now,
      notes: ask.notes?.trim() || undefined,
      created_at: now,
      updated_at: now,
    };
    this.advancePayments = [advance, ...this.advancePayments];
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);

    const share = ask.percent !== undefined ? ` (${ask.percent}% of the PO value)` : '';
    this.logAudit({
      entity_type: 'advance_payment',
      entity_id: id,
      action: 'ADVANCE_REQUESTED',
      to_status: 'Requested',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} asked for an advance of ₹${amount.toLocaleString('en-IN')}${share} on ${po.po_number} to ${po.vendor_name}.${advance.notes ? ` Note: ${advance.notes}` : ''}`,
    });
    if (this.directorIsTold('advanceRequested')) {
      this.broadcastNotification({
        type: 'ADVANCE_REQUESTED',
        title: `Approve advance: ${po.po_number}`,
        message: `${actor.name} asks to pay ${po.vendor_name} an advance of ₹${amount.toLocaleString('en-IN')}${share} on ${po.po_number} (${po.site_name}, PO value ₹${po.grand_total.toLocaleString('en-IN')}).`,
        data: advance,
        targetRoles: ['director'],
      });
    }
    this.notify();
    return advance;
  }

  private openAdvance(advanceId: string, wanted: AdvancePaymentRecord['status']): AdvancePaymentRecord {
    this.init();
    const advance = this.advancePayments.find((a) => a.id === advanceId);
    if (!advance) throw new Error('Advance not found.');
    if (advance.status !== wanted) {
      throw new Error(`${advance.id} is ${advance.status === 'Requested' ? 'waiting for the Director' : advance.status.toLowerCase()}.`);
    }
    return advance;
  }

  /** Tells whoever asked for the advance, and the purchase team for the PO's material. */
  private notifyAdvanceTeam(advance: AdvancePaymentRecord, note: { type: NotificationType; title: string; message: string }): void {
    const po = this.pos.find((p) => p.id === advance.po_id);
    const headName = po ? this.purchaseHeadForPO(po) : undefined;
    this.notifyPurchaseTeam({ ...note, data: advance }, headName);
    // Whoever asked hears back, if the team above did not include them (another head's associate, say)
    const asker = this.users.find((u) => u.id === advance.requested_by_id);
    const toldAlready =
      asker &&
      (headName === TD_PERSON_NAME
        ? isTransportAccount(asker)
        : shouldDeliverNotification({ targetRoles: ['purchase_head'], targetNames: this.headTargetNames(headName) }, asker) ||
          shouldDeliverNotification({ targetRoles: ['purchaser'], targetUserIds: this.associateIdsFor(headName) }, asker));
    if (asker && asker.role !== 'director' && !toldAlready) {
      this.broadcastNotification({ ...note, data: advance, targetUserIds: [asker.id] });
    }
  }

  /** The Director approves an advance: the purchase team may now pay it. */
  public approvePOAdvance(advanceId: string, actor: { id: string; name: string; role: UserRole }): AdvancePaymentRecord {
    if (actor.role !== 'director') throw new Error('Only the Director approves an advance.');
    const advance = this.openAdvance(advanceId, 'Requested');
    const now = new Date().toISOString();
    advance.status = 'Approved';
    advance.approved_by_name = actor.name;
    advance.approved_at = now;
    advance.updated_at = now;
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
    this.logAudit({
      entity_type: 'advance_payment',
      entity_id: advance.id,
      action: 'APPROVED',
      from_status: 'Requested',
      to_status: 'Approved',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} approved the advance of ₹${advance.amount.toLocaleString('en-IN')} on ${advance.po_number}.`,
    });
    this.notifyAdvanceTeam(advance, {
      type: 'ADVANCE_APPROVED',
      title: `Pay advance: ${advance.po_number}`,
      message: `${actor.name} approved the advance of ₹${advance.amount.toLocaleString('en-IN')} to ${advance.vendor_name} on ${advance.po_number}. Pay it and enter the UTR, or the voucher number for cash.`,
    });
    this.notify();
    return advance;
  }

  /** The Director turns an advance down, saying why. */
  public rejectPOAdvance(advanceId: string, reason: string, actor: { id: string; name: string; role: UserRole }): AdvancePaymentRecord {
    if (actor.role !== 'director') throw new Error('Only the Director rejects an advance.');
    if (!reason.trim()) throw new Error('Say why the advance is rejected.');
    const advance = this.openAdvance(advanceId, 'Requested');
    const now = new Date().toISOString();
    advance.status = 'Rejected';
    advance.rejected_by_name = actor.name;
    advance.rejected_at = now;
    advance.rejected_reason = reason.trim();
    advance.updated_at = now;
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
    this.logAudit({
      entity_type: 'advance_payment',
      entity_id: advance.id,
      action: 'REJECTED',
      from_status: 'Requested',
      to_status: 'Rejected',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} rejected the advance of ₹${advance.amount.toLocaleString('en-IN')} on ${advance.po_number}: ${advance.rejected_reason}`,
    });
    this.notifyAdvanceTeam(advance, {
      type: 'ADVANCE_REJECTED',
      title: `Advance rejected: ${advance.po_number}`,
      message: `${actor.name} rejected the advance of ₹${advance.amount.toLocaleString('en-IN')} on ${advance.po_number}: ${advance.rejected_reason}`,
    });
    this.notify();
    return advance;
  }

  /**
   * A paid advance joins the PO's advance, which comes off its bills: off the payment tasks nothing has been paid from
   * yet, and off the lots still to arrive.
   */
  private applyPaidAdvance(po: PurchaseOrder, amount: number, now: string): void {
    po.advance_amount_paid = sumMoney([po.advance_amount_paid, amount]);
    po.balance_payable = Math.max(0, subtractMoney(po.grand_total, po.advance_amount_paid));
    po.updated_at = now;
    this.save(STORAGE_KEYS.POS, this.pos);

    const takes = advanceToTakeOffTasks(this.payments.filter((p) => p.po_id === po.id), amount);
    for (const { id, take } of takes) {
      const task = this.payments.find((p) => p.id === id)!;
      task.advance_adjusted = sumMoney([task.advance_adjusted, take]);
      task.amount_to_pay = subtractMoney(task.amount_to_pay, take);
      task.net_payable = subtractMoney(task.net_payable, take);
      task.updated_at = now;
    }
    if (takes.length > 0) this.save(STORAGE_KEYS.PAYMENTS, this.payments);
  }

  /**
   * An advance recorded once (client 11 Dec, item 1): with the PO, or later with "Record advance". Whoever records it
   * names the Director who approved it, so there is no separate approval. Paid already, it comes off the bills at once;
   * to be paid, it shows in Payments as an advance to pay. The Director named is told straight away (A1).
   */
  public recordPOAdvance(poId: string, input: AdvanceRecordInput, actor: { id: string; name: string; role: UserRole }): AdvancePaymentRecord {
    this.init();
    if (actor.role === 'site_engineer') throw new Error('Advances are recorded by the purchase team.');
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('Purchase order not found.');
    const ask = input.percent !== undefined ? { percent: input.percent } : { amount: input.amount };
    const amount = advanceAmountFor(po, ask);
    const problem = advanceRequestProblem(po, amount, this.getAdvancesForPO(po.id), input.percent, this.takesAdvance(po)) ?? advanceDetailsProblem(input);
    if (problem) throw new Error(problem);
    // After the bill only money that has gone is recorded: what is still to go is paid with Release Pay
    const billLimit = this.billedAdvanceLimit(po);
    if (billLimit !== null && !input.paid) throw new Error(`${po.po_number} is billed already: record what has been paid, and pay the rest with Release Pay.`);
    if (billLimit !== null && amount > billLimit) throw new Error(`The bills of ${po.po_number} owe ₹${billLimit.toLocaleString('en-IN')}: the amount is more than that.`);
    const director = directorChoices(this.users, this.getAppSettings()).find((d) => d.key === input.directorKey);
    if (!director) throw new Error('Pick the Director who approved the advance.');

    const now = new Date().toISOString();
    const id = this.nextNumber('ADV-2026-', this.advancePayments.map((a) => a.id), 3, this.advancePayments.length + 1);
    const utr = input.utr?.trim() ?? '';
    const advance: AdvancePaymentRecord = {
      id,
      requirement_id: po.requirement_id,
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      amount,
      ...(input.percent !== undefined ? { percent_of_po: input.percent } : {}),
      payment_mode: input.paid && input.mode ? input.mode : 'NEFT/RTGS',
      utr_reference: input.paid ? utr : '',
      ...(input.paid && input.proofUrl ? { proof_url: input.proofUrl } : {}),
      status: input.paid ? 'Paid' : 'Approved',
      recorded_at_po: true,
      requested_by_id: actor.id,
      requested_by_name: actor.name,
      requested_at: now,
      approved_by_name: director.name,
      ...(director.userId ? { approved_by_id: director.userId } : {}),
      approved_at: now,
      ...(input.paid ? { paid_at: now, paid_on: input.datePaid, paid_by: actor.name } : {}),
      notes: input.notes?.trim() || undefined,
      created_at: now,
      updated_at: now,
    };
    this.advancePayments = [advance, ...this.advancePayments];
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
    if (input.paid) this.applyPaidAdvance(po, amount, now);
    if (input.paid) this.syncInvoiceSettlement(po.id);

    const rupees = `₹${amount.toLocaleString('en-IN')}`;
    const paidText = input.paid
      ? `paid ${advance.payment_mode === 'Cash' ? 'in cash' : `by ${advance.payment_mode}`} on ${formatDate(input.datePaid)}, reference ${utr}`
      : 'to be paid';
    this.logAudit({
      entity_type: 'advance_payment',
      entity_id: id,
      action: input.paid ? 'ADVANCE_RECORDED_PAID' : 'ADVANCE_RECORDED_TO_PAY',
      to_status: advance.status,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} recorded an advance of ${rupees} on ${po.po_number} to ${po.vendor_name}, approved by ${director.name}, ${paidText}.${
        advance.notes ? ` Note: ${advance.notes}` : ''
      }`,
    });
    // The Director named hears at once, unless they recorded it themselves; a Director with no login: every Director
    const toldDirector = director.userId !== actor.id;
    if (toldDirector) {
      this.broadcastNotification({
        type: input.paid ? 'ADVANCE_PAID' : 'ADVANCE_APPROVED',
        title: `Advance recorded: ${po.po_number}`,
        message: `Advance ${rupees} recorded on ${po.po_number} (${po.vendor_name}), approved by ${director.userId ? 'you' : director.name}, ${paidText}, entered by ${actor.name}.`,
        data: advance,
        ...(director.userId ? { targetUserIds: [director.userId] } : { targetRoles: ['director'] }),
      });
    }
    this.notify();
    return advance;
  }

  /**
   * The purchase team pays an approved advance. It is added to the PO's advance, which comes off its bills: off the
   * payment tasks nothing has been paid from yet, and off the lots still to arrive.
   */
  public payPOAdvance(
    advanceId: string,
    payment: { payment_mode: PaymentMode; utr_reference: string; proof_url?: string; date_paid?: string },
    actor: { id: string; name: string; role: UserRole }
  ): AdvancePaymentRecord {
    if (actor.role === 'site_engineer') throw new Error('Advances are paid by the purchase team.');
    const utr = payment.utr_reference.trim();
    if (!utr) throw new Error(referenceMissing(payment.payment_mode, 'payment'));
    // The day the money went: today unless an earlier day is given, never a later one (client 11 Dec, item 1, A3)
    const paidOn = payment.date_paid ?? todayDateKey();
    const dateProblem = paidOnProblem(paidOn);
    if (dateProblem) throw new Error(dateProblem);
    const advance = this.openAdvance(advanceId, 'Approved');
    const po = this.pos.find((p) => p.id === advance.po_id);
    if (!po) throw new Error('Purchase order not found.');

    const now = new Date().toISOString();
    advance.status = 'Paid';
    advance.payment_mode = payment.payment_mode;
    advance.utr_reference = utr;
    advance.proof_url = payment.proof_url || undefined;
    advance.paid_at = now;
    advance.paid_on = paidOn;
    advance.paid_by = actor.name;
    advance.updated_at = now;
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
    this.applyPaidAdvance(po, advance.amount, now);

    this.logAudit({
      entity_type: 'advance_payment',
      entity_id: advance.id,
      action: 'PAID',
      from_status: 'Approved',
      to_status: 'Paid',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} paid the advance of ₹${advance.amount.toLocaleString('en-IN')} on ${po.po_number} by ${payment.payment_mode} (${referenceWord(payment.payment_mode)} ${utr}).`,
    });
    if (this.directorIsTold('paymentMade')) {
      this.broadcastNotification({
        type: 'ADVANCE_PAID',
        title: `Advance paid: ${po.po_number}`,
        message: `${actor.name} paid ${po.vendor_name} the advance of ₹${advance.amount.toLocaleString('en-IN')} on ${po.po_number} (${referenceWord(payment.payment_mode)} ${utr}). It comes off the PO's bills.`,
        data: advance,
        targetRoles: ['director'],
      });
    }
    this.notify();
    return advance;
  }

  // --- Purchase Orders ---
  public getPOs(siteId?: string): PurchaseOrder[] {
    this.init();
    if (!siteId || siteId === 'all') return this.pos;
    return this.pos.filter((p) => p.site_id === siteId);
  }

  public getPOById(id: string): PurchaseOrder | undefined {
    this.init();
    return this.pos.find((p) => p.id === id || p.po_number === id);
  }

  private isInHousePOData(poData: Pick<PurchaseOrder, 'stock_store' | 'is_inhouse_store' | 'without_requirement' | 'requirement_id' | 'items'>): boolean {
    // Raised for a site without a requirement: it goes to that site, whatever its material
    if (poData.without_requirement) return false;
    return (
      isStorePurchase(poData) ||
      Boolean(poData.is_inhouse_store) ||
      (!poData.requirement_id &&
        poData.items.length > 0 &&
        poData.items.every((it) => isInHouseStoreCategory(it.category || it.item_name)))
    );
  }

  /** What stops a PO being created, or null: a site PO needs its approved requirement, a vehicle typed on a diesel PO must be a usable one. */
  private poDataProblem(poData: Omit<PurchaseOrder, 'id' | 'po_number' | 'created_at' | 'updated_at'>): string | null {
    if (poData.stock_store !== undefined) {
      if (!isStoreId(poData.stock_store)) return 'Choose the store this is for.';
      if (poData.requirement_id || poData.without_requirement) return 'A purchase for our own store has no requirement.';
      if (!poData.site_incharge_name.trim()) return "Enter the store incharge's name.";
      const maker = this.users.find((u) => u.id === poData.created_by_id);
      const material = maker ? storeMaterialProblem(poData.items, poData.stock_store, maker) : null;
      if (material) return material;
    } else if (poData.without_requirement) {
      const maker = this.users.find((u) => u.id === poData.created_by_id);
      if (poData.requirement_id) return 'A PO without a requirement cannot name one.';
      if (!mayOrderWithoutRequirement(maker)) return 'Only the Director, or an account with full rights, raises a PO without a requirement.';
    } else if (!this.isInHousePOData(poData)) {
      if (!poData.requirement_id) return 'Purchase Order cannot be created without an approved requirement.';
      const linkedReq = this.requirements.find((r) => r.id === poData.requirement_id);
      if (!linkedReq) return `Requirement ${poData.requirement_id} not found.`;
      if (linkedReq.status !== 'Approved') {
        return `Purchase Order cannot be created: Requirement ${linkedReq.id} is "${linkedReq.status}" and must be approved by the Purchase Head first.`;
      }
    }
    if (asksBillingCompany(this.getAppSettings()) && !billingCompanies(this.getAppSettings()).some((c) => c.id === poData.billing_company_id)) {
      return 'Choose the company this PO is billed to.';
    }
    return poVehicleNumberProblem(poData);
  }

  /**
   * Several POs issued in one submit (Changes.pdf 2.1, Multiple PO): one per party, each with its own number and PDF,
   * marked as PO 1 of 2, 2 of 2. Nothing is created unless every one of them can be.
   */
  /**
   * A step's date (QA 1112, K1): today, or the day given, which only the Director with past dates on may set before
   * today, never after today and never before the step before it. Throws why a date is not allowed.
   */
  private stepDate(given: string | undefined, label: string, actorRole: UserRole | undefined, before?: StepBefore, actorId?: string): string {
    const today = todayDateKey();
    if (!given || given === today) return today;
    // The account, when known: a purchase account with full rights back-dates too (client 15 Dec, item 10)
    // (and only when it is the one acting: a role that does not match is taken as given)
    const account = actorId ? this.users.find((u) => u.id === actorId && (!actorRole || u.role === actorRole)) : undefined;
    const problem = stepDateProblem(given, label, { backDating: mayBackDate(account ?? actorRole, this.getAppSettings()), before, today });
    if (problem) throw new Error(problem);
    return given;
  }

  /** ", dated 26 Nov 2026" for a step dated before today, for its audit entry. */
  private datedNote(date: string | undefined): string {
    return date && date < todayDateKey() ? `, dated ${formatDate(date)}` : '';
  }

  /**
   * A new PO's date (Karan, 21 Dec): any day of this month up to today for whoever makes it, any past day for the
   * Director with past dates on; never before its requirement's date.
   */
  private poStepDate(poData: Pick<PurchaseOrder, 'po_date' | 'requirement_id'> & Partial<Pick<PurchaseOrder, 'created_by_id'>>, creatorRole: UserRole): string {
    const today = todayDateKey();
    const given = poData.po_date;
    if (!given || given === today) return today;
    const req = poData.requirement_id ? this.requirements.find((r) => r.id === poData.requirement_id) : undefined;
    const account = poData.created_by_id ? this.users.find((u) => u.id === poData.created_by_id && u.role === creatorRole) : undefined;
    const problem = poDateProblem(given, { backDating: mayBackDate(account ?? creatorRole, this.getAppSettings()), before: stepBeforePODate(req), today });
    if (problem) throw new Error(problem);
    return given;
  }

  public createPOSet(
    orders: Omit<PurchaseOrder, 'id' | 'po_number' | 'created_at' | 'updated_at'>[],
    creatorName: string,
    creatorRole: UserRole
  ): PurchaseOrder[] {
    this.init();
    if (orders.length === 0) throw new Error('There is no PO to issue.');
    orders.forEach((order, i) => {
      let problem = this.poDataProblem(order);
      // Every PO's date, and its delivery date after it, is checked before any is issued (QA 1112, K1; item 9)
      if (!problem) {
        try {
          problem = deliveryDateProblem(order.delivery_date, this.poStepDate(order, creatorRole));
        } catch (err) {
          problem = err instanceof Error ? err.message : String(err);
        }
      }
      if (problem) throw new Error(orders.length > 1 ? `PO ${i + 1}: ${problem}` : problem);
    });
    if (orders.length === 1) return [this.createPO(orders[0], creatorName, creatorRole)];
    const setId = `POSET-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    return orders.map((order, i) =>
      this.createPO({ ...order, po_set_id: setId, po_set_index: i + 1, po_set_size: orders.length }, creatorName, creatorRole)
    );
  }

  /** The units already used in the data (item master, material types, PO and requirement lines), A to Z (2.5). */
  public getUnits(): string[] {
    this.init();
    return unitsFrom([
      ...this.items.map((i) => i.default_unit),
      ...MATERIAL_TYPES.map((t) => t.unit),
      ...this.pos.flatMap((po) => po.items.map((l) => l.unit)),
      ...this.requirements.flatMap((r) => (r.items ?? []).map((l) => l.unit)),
    ]);
  }

  /** Item names to suggest on a PO line for a material: the item master's and the names already ordered (2.5). */
  public getItemNameSuggestions(material: string | undefined): string[] {
    this.init();
    return itemNameSuggestions(material, this.items, this.pos);
  }

  public createPO(
    poData: Omit<PurchaseOrder, 'id' | 'po_number' | 'created_at' | 'updated_at'>,
    creatorName: string = 'Alok Khandelwal',
    creatorRole: UserRole = 'purchaser'
  ): PurchaseOrder {
    this.init();
    const problem = this.poDataProblem(poData);
    if (problem) throw new Error(problem);
    const poDate = this.poStepDate(poData, creatorRole);
    // The goods cannot be due before the PO is placed (client 11 Dec, item 9)
    const deliveryProblem = deliveryDateProblem(poData.delivery_date, poDate);
    if (deliveryProblem) throw new Error(deliveryProblem);
    const isInHousePurchase = this.isInHousePOData(poData);

    // The id keeps this device's tag so it is unique; the PO number people read is plain (Sunny, 21 Dec)
    const id = this.nextNumber('PO-2026-', this.pos.flatMap((p) => [p.id, p.po_number]), 4, this.pos.length + 42);
    const poNumber = plainRecordNumber(id);

    // Only a diesel PO carries a vehicle number, and it may be left empty
    const { vehicle_number: vehicleNumber, ...orderData } = poData;
    // The Director who approved the requirement is printed on the PO (Changes.pdf 2.0)
    const sourceRequirement = this.requirements.find((r) => r.id === poData.requirement_id);
    const approvingDirector = sourceRequirement?.confirmed_with_director_name;
    // T.D's own requirement (case 4) names its T.D approver instead, and its PO takes no challan unless asked
    const tdOwn = sourceRequirement ? isTDOwnRequirement(sourceRequirement, this.sites) : false;
    const tdApprover = tdOwn ? sourceRequirement?.td_approver_name : undefined;
    // The PO goes to the requirement's purchase person, like the requirement (Changes.pdf 1.1)
    const person =
      sourceRequirement?.purchase_person_id && !orderData.purchase_person_id
        ? { purchase_person_id: sourceRequirement.purchase_person_id, purchase_person_name: sourceRequirement.purchase_person_name }
        : {};
    const newPO: PurchaseOrder = {
      id,
      po_number: poNumber,
      ...orderData,
      // The company as it is in Settings now, copied so the paper keeps it
      ...billingCompanyFields(billingCompanies(this.getAppSettings()).find((c) => c.id === orderData.billing_company_id)),
      ...person,
      ...(approvingDirector && !orderData.approving_director_name ? { approving_director_name: approvingDirector } : {}),
      ...(tdApprover && !orderData.td_approver_name ? { td_approver_name: tdApprover } : {}),
      ...(poTakesVehicleNumber(poData) && vehicleNumber?.trim() ? { vehicle_number: formatVehicleNumber(vehicleNumber), ...this.dieselVehicleIdOf(vehicleNumber) } : {}),
      is_inhouse_store: isInHousePurchase || undefined,
      // A purchase for our own store rests on no approved requirement, so a Director approves the PO itself before it
      // is issued (Sunny, 27 Dec); a Director's own needs nobody else's
      ...(isStorePurchase(poData)
        ? creatorRole === 'director'
          ? { status: 'Issued' as const, approving_director_name: creatorName }
          : { status: 'Pending Approval' as const }
        : {}),
      challan_required: isInHousePurchase ? false : tdOwn && poData.challan_required === undefined ? false : poData.challan_required,
      po_date: poDate,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    this.pos = [newPO, ...this.pos];
    this.save(STORAGE_KEYS.POS, this.pos);

    // Link PO to source requirement if present
    if (newPO.requirement_id) {
      const req = this.requirements.find((r) => r.id === newPO.requirement_id);
      if (req) {
        // A requirement can take a PO per party (Changes.pdf 2.1): po_id stays the first, po_ids lists them all
        req.po_ids = [...new Set([...(req.po_ids ?? (req.po_id ? [req.po_id] : [])), id])];
        req.po_id = req.po_id || id;
        req.updated_at = newPO.created_at;
        this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
      }

      // Also link any advance payment for this requirement to this PO
      // (Only the first PO: the next ones of a requirement must not take it over)
      const adv = this.advancePayments.find((a) => a.requirement_id === newPO.requirement_id);
      if (adv && !adv.po_id) {
        adv.po_id = id;
        this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
      }
    }

    // Update vendor last rates
    if (newPO.vendor_id && newPO.items.length > 0) {
      const vendor = this.vendors.find((v) => v.id === newPO.vendor_id);
      if (vendor) {
        newPO.items.forEach((item) => {
          vendor.last_rates = [
            {
              item_name: item.item_name,
              rate: item.rate,
              unit: item.unit,
              date: todayDateKey(),
            },
            ...(vendor.last_rates ?? []).slice(0, 4),
          ];
        });
        this.vendors = [...this.vendors]; // changed in place above: a new list, so getVendors shows it
        this.save(STORAGE_KEYS.VENDORS, this.vendors);
      }
    }

    this.logAudit({
      entity_type: 'po',
      entity_id: id,
      action: newPO.status === 'Pending Approval' ? 'CREATED' : 'ISSUED',
      to_status: newPO.status,
      actor_id: newPO.created_by_id,
      actor_name: creatorName,
      actor_role: creatorRole,
      comment:
        newPO.status === 'Pending Approval'
          ? `Submitted Purchase Order ${poNumber} (${newPO.vendor_name}) for PO Approval`
          : `Issued Purchase Order ${poNumber} to ${newPO.vendor_name} for ₹${newPO.grand_total.toLocaleString('en-IN')}`,
    });

    const amount = `₹${newPO.grand_total.toLocaleString('en-IN')}`;
    if (newPO.status === 'Pending Approval' && isStorePurchase(newPO)) {
      // Only a Director approves it, so only the Directors are asked
      this.broadcastNotification({
        type: 'PO_SUBMITTED',
        title: `Store purchase to approve: ${poNumber}`,
        message: `${creatorName} wants to buy ${itemsText(newPO)} for the ${storeNameOf(newPO)} from ${newPO.vendor_name} (${amount}). It is issued once you approve it.`,
        data: newPO,
        targetRoles: ['director'],
      });
    } else if (newPO.status === 'Pending Approval') {
      // Ask the Director, and the Purchase Head responsible for the material, to approve it.
      const message = `${creatorName} raised ${poNumber} for ${newPO.vendor_name} (${amount}) at ${newPO.site_name}. It needs approval before it is issued.`;
      if (this.directorIsTold('poAwaitingApproval')) {
        this.broadcastNotification({
          type: 'PO_SUBMITTED',
          title: `PO waiting for approval: ${poNumber}`,
          message,
          data: newPO,
          targetRoles: ['director'],
        });
      }
      const headName = this.purchaseHeadForPO(newPO);
      const note = { type: 'PO_SUBMITTED' as const, title: `PO waiting for approval: ${poNumber}`, message, data: newPO };
      if (headName === TD_PERSON_NAME) this.notifyTD(note, newPO.created_by_id, ['purchase_head']);
      else this.broadcastNotification({ ...note, targetRoles: ['purchase_head'], targetNames: this.headTargetNames(headName) });
    } else {
      this.notifyPOIssued(newPO);
      // The Purchase Head approved the requirement; tell them their associate has ordered it. A PO that takes a
      // challan already told them, with "Challan due" (notifyPOIssued), so they get one notice, not two.
      if (creatorRole !== 'purchase_head' && !this.takesChallan(newPO)) {
        const note = {
          type: 'PO_ISSUED' as const,
          title: `PO issued: ${poNumber}`,
          message: `${creatorName} issued ${poNumber} to ${newPO.vendor_name} (${amount}) for ${poDestination(newPO)}${
            newPO.requirement_id ? `, against ${newPO.requirement_id}` : ''
          }.`,
          data: newPO,
        };
        const headName = this.purchaseHeadForPO(newPO);
        if (headName === TD_PERSON_NAME) this.notifyTD(note, newPO.created_by_id, ['purchase_head']);
        else this.broadcastNotification({ ...note, targetRoles: ['purchase_head'], targetNames: this.headTargetNames(headName) });
      }
    }

    this.notify();
    return newPO;
  }

  public approvePO(
    id: string,
    actorName: string = 'Yogesh Sir',
    actorRole: UserRole = 'purchase_head'
  ): PurchaseOrder | undefined {
    const po = this.pos.find((p) => p.id === id || p.po_number === id);
    if (!po) return undefined;
    if (isStorePurchase(po)) {
      if (actorRole !== 'director') throw new Error('Only a Director approves a purchase for our own store.');
      if (po.status !== 'Pending Approval') throw new Error(`${po.po_number} is not waiting for approval: it is ${po.status}.`);
      // What the Director sees now is what is approved, with anything changed while it waited
      po.approving_director_name = actorName;
      po.approved_grand_total = po.grand_total;
      po.requires_director_reapproval = false;
    }

    const oldStatus = po.status;
    const now = new Date().toISOString();
    po.status = 'Issued';
    po.approved_by_name = actorName;
    po.approved_at = now;
    po.updated_at = now;
    this.save(STORAGE_KEYS.POS, this.pos);

    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'APPROVED',
      from_status: oldStatus,
      to_status: 'Issued',
      actor_id: 'approver',
      actor_name: actorName,
      actor_role: actorRole,
      comment: `PO ${po.po_number} approved by ${actorName} and moved to Active POs`,
    });

    if (oldStatus === 'Pending Approval') {
      // Tell whoever raised it that it can go ahead.
      this.broadcastNotification({
        type: 'PO_APPROVED',
        title: `PO approved: ${po.po_number}`,
        message: `${actorName} approved ${po.po_number} for ${po.vendor_name} (₹${po.grand_total.toLocaleString('en-IN')}). ${
          isStorePurchase(po)
            ? `It is issued: send it to the party. The goods are received into the ${storeNameOf(po)}.`
            : this.isDirectBill(po)
            ? 'It needs no challan or GRN: upload the invoice when it comes.'
            : po.challan_required === false ? 'No challan is needed for this PO.' : 'Raise the challan when the material is sent.'
        }`,
        data: po,
        targetUserIds: po.created_by_id ? [po.created_by_id] : undefined,
        targetNames: po.created_by_id ? undefined : [po.created_by_name],
      });
      this.notifyPOIssued(po);
    }

    this.notify();
    return po;
  }

  /** The Director turns down a purchase for our own store before it is issued (Sunny, 27 Dec), and says why. */
  public rejectStorePO(id: string, reason: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): PurchaseOrder {
    this.init();
    const po = this.pos.find((p) => p.id === id);
    if (!po) throw new Error('Purchase order not found.');
    if (!isStorePurchase(po)) throw new Error('Only a purchase for our own store is rejected here.');
    if (actor.role !== 'director') throw new Error('Only a Director rejects a purchase for our own store.');
    if (po.status !== 'Pending Approval') throw new Error(`${po.po_number} is not waiting for approval: it is ${po.status}.`);
    const why = reason.trim();
    if (!why) throw new Error('Write why it is rejected, so whoever raised it knows.');
    const now = new Date().toISOString();
    const rejected: PurchaseOrder = { ...po, status: 'Cancelled', rejected_by_name: actor.name, rejected_at: now, rejection_reason: why, updated_at: now };
    this.pos = this.pos.map((p) => (p.id === po.id ? rejected : p));
    this.save(STORAGE_KEYS.POS, this.pos);
    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'REJECTED',
      from_status: 'Pending Approval',
      to_status: 'Cancelled',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `PO ${po.po_number} rejected: ${why}`,
    });
    this.broadcastNotification({
      type: 'PO_REJECTED',
      title: `PO rejected: ${po.po_number}`,
      message: `${actor.name} rejected ${po.po_number} for the ${storeNameOf(po)} (${po.vendor_name}, ${formatINR(po.grand_total)}): ${why}`,
      data: rejected,
      targetUserIds: [po.created_by_id],
      actorId: actor.id,
    });
    this.notify();
    return rejected;
  }

  /** The store's keepers receive its goods; with no such account, a Director does. */
  private notifyStoreKeepers(po: PurchaseOrder): void {
    const keepers = this.users.filter((u) => (u.account_status || 'Approved') === 'Approved' && !u.deleted_at && keepsStore(u, po.stock_store!));
    const note = {
      type: 'PO_ISSUED' as const,
      title: `Receive into store: ${po.po_number}`,
      message: `${itemsText(po)} ordered from ${po.vendor_name} for the ${storeNameOf(po)}. When the goods arrive, open the PO and press Receive into stock.`,
      data: po,
    };
    if (keepers.length === 0) {
      this.broadcastNotification({ ...note, targetRoles: ['director'] });
      return;
    }
    // Whoever raised it was just told it is approved
    const ids = keepers.map((u) => u.id).filter((userId) => userId !== po.created_by_id);
    if (ids.length > 0) this.broadcastNotification({ ...note, targetRoles: ['purchase_head', 'purchaser'], targetUserIds: ids });
  }

  /** A PO whose material comes with a challan the purchase team enters (not in-house, not "challan not required"). */
  private takesChallan(po: PurchaseOrder): boolean {
    return !po.is_inhouse_store && po.challan_required !== false && !this.isDirectBill(po);
  }

  /**
   * Tells the Site Engineers of the PO's site that material has been ordered for them. With a challan they are told
   * again when it is dispatched; without one, this is their cue to receive the material on the GRN tab when it arrives.
   * A PO with a challan also tells the purchase team to enter the challan when the vendor dispatches.
   */
  private notifyPOIssued(po: PurchaseOrder): void {
    if (isStorePurchase(po)) {
      this.notifyStoreKeepers(po);
      return;
    }
    if (po.is_inhouse_store) return;
    const items = po.items.map((it) => it.item_name).join(', ');
    // Diesel takes no challan or GRN: the site has nothing to receive in the app, and the invoice comes next
    if (this.isDirectBill(po)) {
      this.notifyPurchaseTeam(
        {
          type: 'INVOICE_DUE',
          title: `Upload invoice: ${po.po_number}`,
          message: `${items} ordered from ${po.vendor_name} for ${po.site_name} (${formatINR(po.grand_total)}). A diesel PO needs no challan or GRN: upload the invoice when it comes, to move it to payment.`,
          data: po,
        },
        this.purchaseHeadForPO(po)
      );
      return;
    }
    const noChallan = po.challan_required === false;
    this.notifySiteReceivers(po.site_id, {
      type: noChallan ? 'RECEIVE_AT_SITE' : 'PO_APPROVED',
      title: noChallan ? `Receive at site: ${po.po_number}` : `PO issued for ${po.site_name}: ${po.po_number}`,
      message: noChallan
        ? `${items} ordered from ${po.vendor_name} for ${po.site_name}. No challan for this PO: when the material arrives, receive it on the GRN tab.`
        : `${items} ordered from ${po.vendor_name}. You will be notified when the challan is dispatched, to receive it on the GRN tab.`,
      data: po,
    });
    if (noChallan) return;
    // The purchase team enters the challan when the vendor dispatches: tell the material's head and associates,
    // but not whoever issued the PO
    const head = this.purchaseHeadForPO(po);
    const actor = { id: po.created_by_id, name: po.created_by_name };
    const note = {
      type: 'CHALLAN_DUE' as const,
      title: `Challan due: ${po.po_number}`,
      message: `${po.created_by_name} issued ${po.po_number} to ${po.vendor_name} (${formatINR(po.grand_total)}) for ${po.site_name}: ${items}. Enter the challan on the Challan tab when the vendor dispatches.`,
      data: po,
    };
    if (head === TD_PERSON_NAME) {
      this.notifyTD(note, po.created_by_id);
      return;
    }
    const headIds = this.headIdsFor(head, actor);
    if (headIds.length > 0) this.broadcastNotification({ ...note, targetRoles: ['purchase_head'], targetUserIds: headIds });
    const associateIds = this.associateIdsExcept(head, po.created_by_id);
    if (associateIds.length > 0) this.broadcastNotification({ ...note, targetRoles: ['purchaser'], targetUserIds: associateIds });
  }

  /**
   * Goods have arrived at site: the purchase team for the material uploads the vendor's invoice for the PO, and the
   * Director is told the invoice is now awaited.
   */
  /**
   * Closes a PO line short at receipt (client 11 Dec, item 10b): the site said the shortfall will not come, so the line
   * is complete at what arrived and the shortfall, at the line's price with GST, is not owed.
   */
  private closePOLineShort(
    po: PurchaseOrder,
    short: { lineId?: string; itemName: string; unit: string; qty: number; grnId?: string; challanId?: string; remark: string; byName: string; byId: string; byRole: UserRole }
  ): void {
    const line = (short.lineId ? po.items.find((it) => it.id === short.lineId) : undefined) ?? findPOLine(po.items, short.itemName);
    if (!line || !(short.qty > 0)) return;
    const closure: POShortClosure = {
      po_line_id: line.id,
      item_name: line.item_name,
      unit: line.unit || short.unit,
      qty: short.qty,
      value: lineValueAt(line, short.qty),
      ...(short.grnId ? { grn_id: short.grnId } : {}),
      ...(short.challanId ? { challan_id: short.challanId } : {}),
      remark: short.remark.trim(),
      closed_by_name: short.byName,
      closed_at: new Date().toISOString(),
    };
    po.short_closures = [...(po.short_closures ?? []), closure];
    po.updated_at = closure.closed_at;
    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'LINE_CLOSED_SHORT',
      actor_id: short.byId,
      actor_name: short.byName,
      actor_role: short.byRole,
      comment: `${line.item_name}: ${formatQty(short.qty)} ${closure.unit} will not come. The line is complete at what arrived; ${formatINR(closure.value)} is not owed. Remark: ${closure.remark}`,
    });
  }

  /** A receipt adds what came to its site's stock ledger row for the item, if the site keeps one. */
  private addReceiptToLedger(grn: GoodsReceiptNote): void {
    const stock = this.stockLedger.find(
      (s) => countsReceipts(s) && s.site_id === grn.site_id && (s.item_name.includes(grn.item_name) || grn.item_name.includes(s.item_name))
    );
    if (!stock) return;
    stock.received_qty = sumQty([stock.received_qty, grn.qty_received]);
    this.recomputeClosingStock(stock);
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
  }

  /**
   * What a receipt that waited (a T.D challan's kept balance) does once the server has saved it: it adds to the
   * stock ledger and moves its PO's status, as any receipt does when made (13 Dec).
   */
  private waitingReceiptsSaved(grns: GoodsReceiptNote[]): void {
    for (const grn of grns) this.addReceiptToLedger(grn);
    for (const poId of new Set(grns.map((g) => g.po_id))) this.refreshPOReceiptStatus(this.pos.find((p) => p.id === poId));
  }

  /** A PO's status from what has been received and closed short on its lines, once a receipt is saved. */
  private refreshPOReceiptStatus(po: PurchaseOrder | undefined): void {
    if (!po || (po.status !== 'Issued' && po.status !== 'Partially Received' && po.status !== 'Received')) return;
    const status = poReceiptStatus(poDeliveryMatrix(po, this.challans, this.grns));
    if (status && status !== po.status) {
      po.status = status;
      po.updated_at = new Date().toISOString();
    }
    this.save(STORAGE_KEYS.POS, this.pos);
  }

  /**
   * A receipt short of what was due, however small (client 11 Dec, item 10c): the purchase person of the requirement
   * (T.D for T.D) and the Director are told the PO, each short line with what was due and what arrived, the site's
   * choice and its remark. Whoever received it is not told what they just did.
   */
  private notifyShortReceipt(
    subject: { title: string; where: string; data: unknown },
    lines: ReceiptLineCheck[],
    remark: string,
    actor: { id: string; name: string },
    headName: string | undefined
  ): void {
    const short = lines.filter((l) => shortBy(l.due, l.arrived) > 0);
    if (short.length === 0) return;
    const note = {
      type: 'SHORT_RECEIPT' as const,
      title: subject.title,
      message: `${subject.where} arrived short. ${short.map(shortLineText).join('; ')}. Remark: "${remark.trim()}" (${actor.name}).`,
      data: subject.data,
    };
    this.notifyPurchaseTeam(note, headName);
    // T.D with nobody set up passes its notices to the Directors already
    const toldByTD = headName === TD_PERSON_NAME && !transportAccounts(this.users).some((u) => u.role === 'purchase_head' || u.role === 'purchaser');
    if (toldByTD) return;
    const directors = this.users
      .filter((u) => u.role === 'director' && (u.account_status || 'Approved') === 'Approved' && !u.deleted_at && u.id !== actor.id)
      .map((u) => u.id);
    if (directors.length > 0) this.broadcastNotification({ ...note, targetRoles: ['director'], targetUserIds: directors });
  }

  private notifyInvoiceDue(po: PurchaseOrder | undefined, received: string, headName: string | undefined, waitsFor?: WaitsFor): void {
    if (!po) return;
    this.notifyPurchaseTeam(
      {
        type: 'INVOICE_DUE',
        title: `Upload invoice: ${po.po_number}`,
        message: `${received} Upload ${po.vendor_name}'s invoice to move it to payment.`,
        data: po,
        waitsFor,
      },
      headName
    );
    if (this.directorIsTold('invoiceDue')) {
      this.broadcastNotification({
        type: 'INVOICE_DUE',
        title: `Invoice due: ${po.po_number}`,
        message: `${received} ${po.vendor_name}'s invoice is now awaited from the purchase team.`,
        data: po,
        targetRoles: ['director'],
        waitsFor,
      });
    }
  }

  public updatePOStatus(id: string, status: POStatus, comment?: string): PurchaseOrder | undefined {
    const po = this.pos.find((p) => p.id === id || p.po_number === id);
    if (!po) return undefined;

    const oldStatus = po.status;
    po.status = status;
    po.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.POS, this.pos);

    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'STATUS_CHANGED',
      from_status: oldStatus,
      to_status: status,
      actor_id: 'system',
      actor_name: 'Purchaser / Store',
      actor_role: 'purchaser',
      comment: comment || `PO status changed to ${status}`,
    });

    this.notify();
    return po;
  }

  /**
   * Keeps a dispatch reminder sent to the party from the Outstanding screen (enhancement 1): who sent it and when, so
   * the team sees the PO was chased. The message itself goes by WhatsApp from the sender's phone.
   */
  public recordDispatchReminder(poId: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): PurchaseOrder {
    this.init();
    if (actor.role === 'site_engineer') throw new Error('Only the purchase team and the Director send reminders.');
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('This PO is not on this phone.');
    const now = new Date().toISOString();
    const updated: PurchaseOrder = {
      ...po,
      dispatch_reminders: [...(po.dispatch_reminders ?? []), { at: now, by_id: actor.id, by_name: actor.name }],
      updated_at: now,
    };
    this.pos = this.pos.map((p) => (p.id === poId ? updated : p));
    this.save(STORAGE_KEYS.POS, this.pos);
    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'DISPATCH_REMINDER',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Dispatch reminder sent to ${po.vendor_name} by WhatsApp.`,
    });
    this.notify();
    return updated;
  }

  // --- Goods Receipt Notes (GRN) ---
  public getGRNs(siteId?: string): GoodsReceiptNote[] {
    this.init();
    if (!siteId || siteId === 'all') return this.grns;
    return this.grns.filter((g) => g.site_id === siteId);
  }

  public validateGRNReceipt(
    grnId: string,
    status: 'Validated' | 'Discrepancy Reported',
    actorName: string = 'Ramesh Mohanty',
    actorRole: UserRole = 'site_engineer',
    notes?: string
  ): GoodsReceiptNote | undefined {
    this.init();
    const grn = this.grns.find((g) => g.id === grnId);
    if (!grn) return undefined;

    const prevStatus = grn.site_validation_status || 'Pending';
    grn.site_validation_status = status;
    grn.validated_by_name = actorName;
    grn.validated_at = new Date().toISOString();
    if (notes) grn.validation_notes = notes;
    this.save(STORAGE_KEYS.GRNS, this.grns);

    this.logAudit({
      entity_type: 'grn',
      entity_id: grn.id,
      action: status === 'Validated' ? 'APPROVED' : 'STATUS_CHANGED',
      from_status: prevStatus,
      to_status: status,
      actor_id: actorRole,
      actor_name: actorName,
      actor_role: actorRole,
      comment:
        notes ||
        (status === 'Validated'
          ? `Site Engineer ${actorName} validated ${grn.qty_received} ${grn.unit} of ${grn.item_name} received against ${grn.po_number}.`
          : `Site Engineer ${actorName} flagged receipt discrepancy for ${grn.id}.`),
    });

    this.notify();
    return grn;
  }

  /** The store a receipt goes into (Sunny, 23 Dec: each has its own stock); undefined when it is not into Head Office stock. */
  private receiptStore(grn: Omit<GoodsReceiptNote, 'id' | 'created_at'>): StoreId | undefined {
    const po = this.pos.find((p) => p.id === grn.po_id || p.po_number === grn.po_number);
    if (!headOfficeSiteIds(this.sites).has(grn.site_id) && !po?.is_inhouse_store) return undefined;
    if (po && isStoreId(po.stock_store)) return po.stock_store;
    if (po && this.isTDPO(po)) return 'T.D';
    // Goods kept from a challan are T.D's only on a T.D PO (above); extra goods of any other PO go by the item
    const byItem = storeOfReceipt({ ...grn, kept_from_challan_id: undefined }, po, this.sites);
    const receiver = this.users.find((u) => u.id === grn.received_by_id);
    return byItem === 'Main' && storeOfAccount(receiver) === 'Mess' ? 'Mess' : byItem;
  }

  public createGRN(
    grnData: Omit<GoodsReceiptNote, 'id' | 'created_at'>,
    actorName: string = 'Ramesh Mohanty',
    actorRole: UserRole = 'site_engineer'
  ): GoodsReceiptNote {
    const id = this.nextNumber('GRN-2026-', this.grns.map((g) => g.id), 4, this.grns.length + 105);

    const intoStore = this.receiptStore(grnData);
    const newGRN: GoodsReceiptNote = {
      id,
      ...grnData,
      ...(intoStore ? { stock_store: intoStore } : {}),
      received_date: grnData.received_date || todayDateKey(),
      created_at: new Date().toISOString(),
    };

    this.grns = [newGRN, ...this.grns];
    this.save(STORAGE_KEYS.GRNS, this.grns);
    // A receipt that waits for another record (a T.D challan's kept balance) has its payment task, notice and
    // history line wait for it too
    const waitsFor = newGRN.waits_for;

    // Update parent PO status from what has been received on each of its lines. A receipt that waits moves the PO
    // once it is saved itself (see pushCollectionToNeon): a refused challan's kept balance never moves it
    const po = this.pos.find((p) => p.id === newGRN.po_id || p.po_number === newGRN.po_number);
    if (po && !waitsFor) {
      const receiptStatus = poReceiptStatus(poDeliveryMatrix(po, this.challans, this.grns));
      if (receiptStatus) {
        po.status = receiptStatus;
        po.updated_at = new Date().toISOString();
      }
      this.save(STORAGE_KEYS.POS, this.pos);
    }

    // Update Stock Ledger (received_qty increase); a receipt that waits does it once saved, as it moves its PO
    if (!waitsFor) this.addReceiptToLedger(newGRN);

    // Every lot generates its own payment task, priced against its own PO line.
    if (po) {
      const payId = this.nextNumber('PAY-2026-', this.payments.map((p) => p.id), 4, this.payments.length + 89);
      const built = buildReceiptPayment({
        id: payId,
        po,
        grn: newGRN,
        grnsOfPO: this.grns.filter((g) => g.po_id === po.id),
        paymentsOfPO: this.payments.filter((p) => p.po_id === po.id),
        invoicesOfPO: this.invoices.filter((inv) => inv.po_id === po.id),
        returnsOfPO: this.purchaseReturns.filter((r) => r.po_id === po.id),
        vendor: this.vendors.find((v) => v.id === po.vendor_id),
        now: new Date().toISOString(),
      });
      const newPayment: PaymentRecord = waitsFor ? { ...built, waits_for: waitsFor } : built;

      this.payments = [newPayment, ...this.payments];
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);

      // The payment stage starts with the vendor's invoice. A receipt asks the purchase team for the invoice (see
      // notifyInvoiceDue) and nothing more; the Director is asked to approve when the invoice is logged. Only where
      // the invoice was logged before the goods arrived is the task billed now, and so due for approval now.
      if (!isAwaitingInvoice(newPayment) && this.directorIsTold('paymentDue')) this.broadcastNotification({
        type: 'PAYMENT_DUE',
        title: `Approve payment: ${po.po_number}`,
        message: `${newGRN.qty_received} ${newGRN.unit} received${
          newGRN.challan_id ? ` via ${newGRN.vehicle_number}` : ' at site'
        } against invoice ${newPayment.bill_number} (₹${newPayment.bill_amount.toLocaleString('en-IN')}), logged earlier. Check it against the GRN and approve the payment.`,
        data: newPayment,
        targetRoles: ['director'],
        waitsFor,
      });
    }

    this.logAudit({
      entity_type: 'grn',
      entity_id: id,
      action: 'CREATED',
      actor_id: newGRN.received_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Recorded GRN Lot ${newGRN.lot_number} (${newGRN.qty_received} ${newGRN.unit}) via vehicle ${newGRN.vehicle_number}`,
      ...(waitsFor ? { waits_for: waitsFor } : {}),
    });

    this.tellVerifiers(newGRN);
    this.notify();
    return newGRN;
  }

  // --- Payments & 3-Way Match ---
  public getPayments(siteId?: string): PaymentRecord[] {
    this.init();
    if (!siteId || siteId === 'all') return this.payments;
    return this.payments.filter((p) => p.site_id === siteId);
  }

  public approvePayment(
    id: string,
    approvedByName: string = 'Amar Singhania (Director)',
    actorRole: UserRole = 'director'
  ): PaymentRecord | undefined {
    const payment = this.payments.find((p) => p.id === id);
    if (!payment) return undefined;

    payment.status = 'Approved';
    payment.approved_by = approvedByName;
    payment.approved_at = new Date().toISOString();
    payment.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.PAYMENTS, this.payments);

    this.logAudit({
      entity_type: 'payment',
      entity_id: id,
      action: 'STATUS_CHANGED',
      from_status: 'Pending',
      to_status: 'Approved',
      actor_id: 'director',
      actor_name: approvedByName,
      actor_role: actorRole,
      comment: `Payment approved for ₹${payment.amount_to_pay.toLocaleString('en-IN')}. Authorised for NEFT release.`,
    });

    const paymentPO = this.pos.find((p) => p.id === payment.po_id);
    this.notifyPurchaseTeam(
      {
        type: 'PAYMENT_APPROVED',
        title: `Payment Approved: ${payment.po_number}`,
        message: `${approvedByName} approved payment release of ₹${payment.amount_to_pay.toLocaleString('en-IN')}`,
        data: payment,
      },
      paymentPO ? this.purchaseHeadForPO(paymentPO) : undefined
    );

    this.notify();
    return payment;
  }

  /** Money goes to a vendor only against a bill the Director has approved. */
  private assertPaymentApproved(payment: PaymentRecord): void {
    if (!paymentReleaseAllowed(payment)) {
      throw new Error(
        `The Director has not approved this payment yet (${payment.po_number ?? payment.id}). Release it once it is approved.`
      );
    }
    // Nor before both named people have verified the goods (Sunny, 22 Dec)
    const hold = this.paymentVerifyHold(payment);
    if (hold) throw new Error(`This bill cannot be paid yet: ${hold}`);
  }

  /**
   * Records money paid against a bill. The bill stays open (Partially Paid) while anything is left to pay, and is
   * Paid only once nothing is: `isPartial` is what the payer meant, kept for the audit entry, and does not close a
   * bill that still has a balance (a ₹1 rounding difference aside).
   */
  public markPaymentPaid(
    id: string,
    amount: number,
    mode: PaymentMode,
    utr: string,
    proofUrl: string,
    isPartial: boolean,
    paidBy: string,
    remarks?: string,
    deductions?: { tdsRate?: number; retentionAmount?: number },
    /** The payment's date: today unless the Director, with past dates on, picks an earlier day (QA 1112, K1). */
    options?: { date?: string; actorRole?: UserRole; actorId?: string }
  ): PaymentRecord | undefined {
    this.init();
    const payment = this.payments.find((p) => p.id === id);
    if (!payment) return undefined;

    this.assertPaymentApproved(payment);
    const linkedPO = this.pos.find((p) => p.id === payment.po_id);
    if (linkedPO?.requires_director_reapproval) {
      throw new Error(
        `PO ${linkedPO.po_number} exceeded the revision re-approval threshold and requires Director Re-Approval before payment release.`
      );
    }

    const tdsRate = deductions?.tdsRate ?? 0;
    const tdsAmount = tdsRate > 0 ? roundMoney((amount * tdsRate) / 100) : 0;
    const retentionAmount = Math.max(0, deductions?.retentionAmount ?? 0);
    const settledCredit = sumMoney([amount, tdsAmount, retentionAmount]);
    // Never more than the bill still owes, TDS and retention included (₹1 rounding aside) (QA 1812)
    const owedNow = outstandingAmountOf(payment);
    if (!(amount > 0)) throw new Error('Enter the amount paid.');
    if (settledCredit > owedNow + 1) {
      throw new Error(
        `This bill owes ${formatINR(owedNow)}. The payment${tdsAmount || retentionAmount ? ' with TDS and retention' : ''} comes to ${formatINR(settledCredit)}, which is more than that.`
      );
    }
    const paidOn = this.stepDate(options?.date, 'payment date', options?.actorRole, stepBeforePayment(payment, this.grns, linkedPO), options?.actorId);
    const now = new Date().toISOString();
    // Every part keeps its own details: the fields below hold only the latest (QA 1112, E6)
    payment.payment_parts = withPaymentPart(payment, {
      amount,
      ...(tdsAmount ? { tds_amount: tdsAmount } : {}),
      ...(retentionAmount ? { retention_amount: retentionAmount } : {}),
      mode,
      utr,
      ...(proofUrl ? { proof_url: proofUrl } : {}),
      paid_by: paidBy,
      date: paidOn,
      at: now,
    });

    payment.amount_paid = sumMoney([payment.amount_paid, amount]);
    payment.paid_amount = payment.amount_paid;
    payment.tds_rate = tdsRate;
    payment.tds_amount = sumMoney([payment.tds_amount, tdsAmount]);
    payment.retention_amount = sumMoney([payment.retention_amount, retentionAmount]);
    payment.balance_outstanding = Math.max(
      0,
      subtractMoney(payment.amount_to_pay, sumMoney([payment.amount_paid, payment.tds_amount, payment.retention_amount]))
    );
    const leftOpen = payment.balance_outstanding > 1;
    payment.status = leftOpen ? 'Partially Paid' : 'Paid';
    payment.payment_mode = mode;
    payment.utr_number = utr;
    payment.reference_number = utr;
    payment.payment_proof_url = proofUrl;
    payment.paid_by = paidBy;
    payment.payment_date = paidOn;
    payment.is_partial = leftOpen;
    if (remarks) payment.remarks = remarks;
    payment.updated_at = now;

    // Update site spent amount with gross settled value
    const site = this.sites.find((s) => s.id === payment.site_id);
    if (site) {
      site.spent_amount = sumMoney([site.spent_amount, settledCredit]);
      this.save(STORAGE_KEYS.SITES, this.sites);
    }

    this.save(STORAGE_KEYS.PAYMENTS, this.payments);
    this.syncInvoiceSettlement(payment.po_id);

    this.logAudit({
      entity_type: 'payment',
      entity_id: payment.id,
      action: leftOpen ? 'PARTIAL_PAYMENT' : 'STATUS_CHANGED',
      from_status: 'Approved',
      to_status: payment.status,
      actor_id: 'purchaser',
      actor_name: paidBy,
      actor_role: 'purchaser',
      comment: `Disbursed ${formatINR(amount)} via ${mode} (${referenceWord(mode)} ${utr})${this.datedNote(paidOn)}. Remaining: ${formatINR(payment.balance_outstanding)}${
        leftOpen && !isPartial ? ' (recorded as full payment; the balance stays open)' : ''
      }`,
    });
    this.notifyPaymentPaid(payment, amount, paidBy);

    this.notify();
    return payment;
  }

  /** Tells the Director, the purchase team for the material and the site that money has gone to the vendor. */
  private notifyPaymentPaid(payment: PaymentRecord, amount: number, paidBy: string): void {
    const po = this.pos.find((p) => p.id === payment.po_id);
    const note = {
      type: 'PAYMENT_PAID' as const,
      title: `${payment.status === 'Partially Paid' ? 'Part payment' : 'Payment'} made: ${payment.po_number}`,
      message: `${paidBy} paid ₹${amount.toLocaleString('en-IN')} to ${payment.vendor_name}${
        payment.utr_number ? ` (${referenceWord(payment.payment_mode)} ${payment.utr_number})` : ''
      }.`,
      data: payment,
    };
    if (this.directorIsTold('paymentMade')) this.broadcastNotification({ ...note, targetRoles: ['director'] });
    this.notifyPurchaseTeam(note, po ? this.purchaseHeadForPO(po) : undefined);
    const siteId = payment.site_id || po?.site_id;
    // The site's engineers follow their requirement to payment; with none assigned, the Director (told above) is enough
    const engineers = siteId ? this.siteEngineerIdsFor(siteId) : [];
    if (engineers.length > 0) {
      this.broadcastNotification({ ...note, targetRoles: ['site_engineer'], targetUserIds: engineers });
    }
  }

  public recordPaymentDone(
    id: string,
    details: {
      amountPaid: number;
      mode: 'NEFT/RTGS' | 'UPI' | 'Cheque' | 'Cash';
      utr: string;
      proofUrl?: string;
      paidBy: string;
      remarks?: string;
    }
  ): PaymentRecord | undefined {
    const payment = this.payments.find((p) => p.id === id);
    if (!payment) return undefined;
    this.assertPaymentApproved(payment);
    const owedNow = outstandingAmountOf(payment);
    if (details.amountPaid > owedNow + 1) {
      throw new Error(`This bill owes ${formatINR(owedNow)}: ${formatINR(details.amountPaid)} is more than that.`);
    }

    payment.status = 'Paid';
    payment.amount_paid = details.amountPaid;
    payment.payment_mode = details.mode;
    payment.utr_number = details.utr;
    payment.payment_proof_url = details.proofUrl;
    payment.paid_by = details.paidBy;
    payment.payment_date = todayDateKey();
    payment.remarks = details.remarks || payment.remarks;
    payment.updated_at = new Date().toISOString();

    this.save(STORAGE_KEYS.PAYMENTS, this.payments);

    // Update site spent amount
    const site = this.sites.find((s) => s.id === payment.site_id);
    if (site) {
      site.spent_amount = sumMoney([site.spent_amount, details.amountPaid]);
      this.save(STORAGE_KEYS.SITES, this.sites);
    }

    this.logAudit({
      entity_type: 'payment',
      entity_id: id,
      action: 'STATUS_CHANGED',
      from_status: 'Approved',
      to_status: 'Paid',
      actor_id: 'purchaser',
      actor_name: details.paidBy,
      actor_role: 'purchaser',
      comment: `Payment of ₹${details.amountPaid.toLocaleString('en-IN')} completed via ${details.mode} (${referenceWord(details.mode)} ${details.utr})`,
    });
    this.notifyPaymentPaid(payment, details.amountPaid, details.paidBy);

    this.notify();
    return payment;
  }

  // --- Stock & Diesel ---
  /** Keeps the ledger identity Opening + Received - Issued = Closing true after any movement. */
  private recomputeClosingStock(stock: StockLedgerEntry): void {
    stock.closing_stock = subtractQty(sumQty([stock.opening_stock, stock.received_qty]), stock.issued_qty);
    stock.updated_at = new Date().toISOString();
  }

  public getStockLedger(siteId?: string): StockLedgerEntry[] {
    this.init();
    if (!siteId || siteId === 'all') return this.stockLedger;
    return this.stockLedger.filter((s) => s.site_id === siteId);
  }

  public getDieselLogs(siteId?: string): DieselConsumptionEntry[] {
    this.init();
    if (!siteId || siteId === 'all') return this.dieselLogs;
    return this.dieselLogs.filter((d) => d.site_id === siteId);
  }

  public addDieselLog(entry: Omit<DieselConsumptionEntry, 'id'>): DieselConsumptionEntry {
    const id = `dsl-${Date.now()}`;
    const newEntry: DieselConsumptionEntry = {
      id,
      ...entry,
    };
    this.dieselLogs = [newEntry, ...this.dieselLogs];
    this.save(STORAGE_KEYS.DIESEL, this.dieselLogs);

    // Deduct stock in diesel stock ledger
    const dieselStock = this.stockLedger.find(
      (s) => s.site_id === entry.site_id && s.item_category === 'Diesel'
    );
    if (dieselStock) {
      dieselStock.issued_qty = sumQty([dieselStock.issued_qty, entry.litres_filled]);
      this.recomputeClosingStock(dieselStock);
      this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    }

    this.notify();
    return newEntry;
  }

  // --- Challans (Delivery) ---
  public getChallans(siteId?: string): Challan[] {
    this.init();
    if (!siteId || siteId === 'all') return this.challans;
    return this.challans.filter((c) => c.site_to_id === siteId || c.site_from_id === siteId);
  }

  public getChallanById(id: string): Challan | undefined {
    this.init();
    return this.challans.find((c) => c.id === id);
  }

  public addChallan(
    entry: Omit<Challan, 'id' | 'created_at'>,
    actorName: string,
    actorRole: UserRole
  ): Challan {
    this.init();
    const checked = this.checkChallan(entry, actorRole);
    const challan = this.writeChallan(checked.entry, checked.stockBefore, actorName, actorRole);
    this.notify();
    return challan;
  }

  /**
   * A merged challan (client 15 Dec, item 1): several POs, of one party or more, to one site on one vehicle. Each PO gets its
   * own challan record, so its quantities, outstanding and stock move as with a challan of its own, and all share one
   * group id, number, vehicle and date. Every PO is checked first: if one is refused, nothing is saved.
   */
  public addChallanGroup(entries: Omit<Challan, 'id' | 'created_at'>[], actorName: string, actorRole: UserRole): Challan[] {
    this.init();
    const problem = challanGroupProblem(entries, headOfficeSiteIds(this.sites));
    if (problem) throw new Error(problem);
    const checked = entries.map((entry) => {
      try {
        return this.checkChallan(entry, actorRole);
      } catch (err) {
        throw new Error(`${entry.po_number}: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    const groupId = `CHG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const number = nextMergedChallanNumber(this.challans.map((c) => c.challan_number), todayDateKey().slice(0, 4));
    const poNumbers = entries.map((e) => e.po_number);
    const saved = checked.map(({ entry, stockBefore }, n) =>
      this.writeChallan(
        {
          ...entry,
          challan_number: number,
          challan_group_id: groupId,
          group_po_numbers: poNumbers,
          // Line ids stay unique across the POs of the group
          lines: entry.lines.map((l, i) => ({ ...l, id: `cl-${groupId}-${n + 1}-${i + 1}` })),
        },
        stockBefore,
        actorName,
        actorRole,
        true
      )
    );
    const first = saved[0];
    const lineCount = saved.reduce((sum, c) => sum + c.lines.length, 0);
    this.notifySiteReceivers(first.site_to_id, {
      type: 'GRN_CREATED',
      title: `Challan dispatched: ${number}`,
      message: `${poNumbers.join(', ')}: ${lineCount} line(s) on vehicle ${first.vehicle_number} for ${first.site_to_name}. Verify and receive it at site.`,
      data: first,
      waitsFor: { collection: STORAGE_KEYS.CHALLANS, id: first.id },
    });
    this.logAudit({
      entity_type: 'grn',
      entity_id: first.id,
      action: 'CHALLAN_DELIVERY_RECORDED',
      actor_id: first.created_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Merged challan ${number} recorded for vehicle ${first.vehicle_number}: ${poNumbers.join(', ')}.`,
      waits_for: { collection: STORAGE_KEYS.CHALLANS, id: first.id },
    });
    this.notify();
    return saved;
  }

  /** The challans of a merged challan, in PO order (one challan alone when it is not merged). */
  public getChallanGroup(challan: Pick<Challan, 'id' | 'challan_group_id'>): Challan[] {
    this.init();
    if (!challan.challan_group_id) return this.challans.filter((c) => c.id === challan.id);
    const members = this.challans.filter((c) => c.challan_group_id === challan.challan_group_id);
    const order = members[0]?.group_po_numbers ?? [];
    return [...members].sort((a, b) => order.indexOf(a.po_number) - order.indexOf(b.po_number));
  }

  /** The site receives a merged challan once: every PO's receipt is checked first, then each is saved. */
  public receiveChallanGroup(
    groupId: string,
    input: Omit<Parameters<DatabaseStore['receiveChallan']>[1], 'lines'> & { lines: Parameters<DatabaseStore['receiveChallan']>[1]['lines'] }
  ): { challans: Challan[]; grns: GoodsReceiptNote[] } {
    this.init();
    const members = this.challans.filter((c) => c.challan_group_id === groupId && c.status === 'Dispatched');
    if (members.length === 0) throw new Error('This challan has already been received.');
    const inputFor = (c: Challan) => ({ ...input, lines: input.lines.filter((l) => c.lines.some((cl) => cl.id === l.line_id)) });
    for (const c of members) {
      try {
        this.checkReceipt(c.id, inputFor(c));
      } catch (err) {
        throw new Error(`${c.po_number}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const results = members.map((c) => this.receiveChallan(c.id, inputFor(c)));
    return { challans: results.map((r) => r.challan), grns: results.flatMap((r) => r.grns) };
  }

  /** The site refuses a merged challan whole: every PO's record is rejected with the same reason. */
  public rejectChallanGroup(groupId: string, input: Parameters<DatabaseStore['rejectChallan']>[1]): Challan[] {
    this.init();
    const members = this.challans.filter((c) => c.challan_group_id === groupId && c.status === 'Dispatched');
    if (members.length === 0) throw new Error('This challan has already been received or rejected.');
    if (!input.reason.trim()) throw new Error('Enter the reason for rejecting this challan.');
    for (const c of members) this.assertCanReceiveAtSite(c, input.rejectedById);
    return members.map((c) => this.rejectChallan(c.id, input));
  }

  /**
   * Changing a saved challan (Sunny, 20 Dec): the Director's change is made at once; anyone else's waits on the
   * challan for the Director, who is told. A merged challan changes as one: the request sits on its first PO's record.
   */
  public requestChallanEdit(
    challanId: string,
    changes: ChallanEditChanges,
    reason: string,
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): { applied: boolean; challans: Challan[] } {
    this.init();
    const challan = this.challans.find((c) => c.id === challanId);
    if (!challan) throw new Error('Challan not found.');
    const members = this.getChallanGroup(challan);
    const problem = challanEditProblem(members) ?? changesProblem(members, changes);
    if (problem) throw new Error(problem);
    const holder = editHolder(members)!;
    if (holder.pending_edit) throw new Error(`A change asked by ${holder.pending_edit.requested_by_name} is already waiting for the Director.`);
    if (!reason.trim()) throw new Error('Write why the challan is being changed.');
    const vehicle = changes.vehicle_number !== undefined ? formatVehicleNumber(changes.vehicle_number) : undefined;
    if (vehicle !== undefined) {
      const vehicleProblem = vehicleNumberProblem(vehicle);
      if (vehicleProblem) throw new Error(vehicleProblem);
    }
    const tidy: ChallanEditChanges = { ...changes, ...(vehicle !== undefined ? { vehicle_number: vehicle } : {}) };
    // Checked now as well as when approved, so a change that cannot be made is refused while the asker is here
    this.checkChallanEdit(members, tidy, actor.role);
    const request = { ...newEditRequest(tidy, reason, actor), summary: changeSummary(members, tidy, formatQty) };

    if (actor.role === 'director') {
      const saved = this.applyChallanEditRequest(members, request, { name: actor.name, id: actor.id, role: actor.role }, undefined);
      return { applied: true, challans: saved };
    }

    this.challans = this.challans.map((c) => (c.id === holder.id ? { ...c, pending_edit: request } : c));
    this.save(STORAGE_KEYS.CHALLANS, this.challans);
    this.logAudit({
      entity_type: 'grn',
      entity_id: holder.id,
      action: 'CHALLAN_EDIT_REQUESTED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Change to challan ${holder.challan_number} asked: ${request.summary}. Reason: ${request.reason}`,
    });
    const directors = this.users.filter((u) => u.role === 'director' && (u.account_status || 'Approved') === 'Approved' && !u.deleted_at).map((u) => u.id);
    this.broadcastNotification({
      type: 'CHALLAN_EDIT_REQUESTED',
      title: `Approve challan change: ${holder.challan_number}`,
      message: `${actor.name} asks: ${request.summary}. Reason: ${request.reason}`,
      data: { id: holder.id, po_id: holder.po_id },
      targetRoles: ['director'],
      ...(directors.length > 0 ? { targetUserIds: directors } : {}),
      actorId: actor.id,
    });
    this.notify();
    return { applied: false, challans: this.getChallanGroup(holder) };
  }

  /** Challans with a change waiting for the Director, newest request first (one row per merged challan). */
  public getPendingChallanEdits(): Challan[] {
    this.init();
    return this.challans
      .filter((c) => c.pending_edit && !(c as { deleted_at?: string }).deleted_at)
      .sort((a, b) => (b.pending_edit!.requested_at > a.pending_edit!.requested_at ? 1 : -1));
  }

  /** The Director approves (the change is made) or refuses a waiting change; whoever asked is told either way. */
  public decideChallanEdit(
    challanId: string,
    approve: boolean,
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>,
    note = ''
  ): Challan[] {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director approves a challan change.');
    const challan = this.challans.find((c) => c.id === challanId);
    if (!challan) throw new Error('Challan not found.');
    const members = this.getChallanGroup(challan);
    const holder = editHolder(members)!;
    const request = holder.pending_edit;
    if (!request) throw new Error('No change is waiting on this challan.');
    if (!approve) {
      const record: ChallanEditRecord = { ...request, decision: 'Refused', decided_by_name: actor.name, decided_at: new Date().toISOString(), ...(note.trim() ? { note: note.trim() } : {}) };
      this.challans = this.challans.map((c) => {
        if (c.id !== holder.id) return c;
        const next = { ...c, edit_history: [...(c.edit_history ?? []), record] };
        delete next.pending_edit;
        return next;
      });
      this.save(STORAGE_KEYS.CHALLANS, this.challans);
      this.logAudit({
        entity_type: 'grn',
        entity_id: holder.id,
        action: 'CHALLAN_EDIT_REFUSED',
        actor_id: actor.id,
        actor_name: actor.name,
        actor_role: actor.role,
        comment: `Change to challan ${holder.challan_number} refused: ${request.summary ?? ''}${note.trim() ? `. Note: ${note.trim()}` : ''}`,
      });
      this.broadcastNotification({
        type: 'CHALLAN_EDIT_DECIDED',
        title: `Challan change refused: ${holder.challan_number}`,
        message: `${actor.name} refused: ${request.summary ?? 'your change'}.${note.trim() ? ` ${note.trim()}` : ''}`,
        data: { id: holder.id, po_id: holder.po_id },
        targetUserIds: [request.requested_by_id],
        actorId: actor.id,
      });
      this.notify();
      return this.getChallanGroup(holder);
    }
    const problem = challanEditProblem(members) ?? changesProblem(members, request.changes);
    if (problem) throw new Error(problem);
    this.checkChallanEdit(members, request.changes, actor.role);
    return this.applyChallanEditRequest(members, request, actor, note);
  }

  /** Whoever asked takes a waiting change back. */
  public withdrawChallanEdit(challanId: string, actor: Pick<UserProfile, 'id' | 'role'>): void {
    this.init();
    const challan = this.challans.find((c) => c.id === challanId);
    if (!challan) throw new Error('Challan not found.');
    const holder = editHolder(this.getChallanGroup(challan))!;
    if (!holder.pending_edit) return;
    if (holder.pending_edit.requested_by_id !== actor.id && actor.role !== 'director') throw new Error('Only whoever asked can take the change back.');
    this.challans = this.challans.map((c) => {
      if (c.id !== holder.id) return c;
      const next = { ...c };
      delete next.pending_edit;
      return next;
    });
    this.save(STORAGE_KEYS.CHALLANS, this.challans);
    this.notify();
  }

  /** A change must still fit the PO (not more than outstanding, but by the Director) and Head Office stock (for all). */
  private checkChallanEdit(members: Challan[], changes: ChallanEditChanges, actorRole: UserRole): void {
    const { kept } = applyChallanEdit(members, changes);
    const memberIds = new Set(members.map((c) => c.id));
    const others = this.challans.filter((c) => !memberIds.has(c.id));
    for (const after of kept) {
      const po = after.po_id ? this.pos.find((p) => p.id === after.po_id) : undefined;
      const before = members.find((m) => m.id === after.id)!;
      if (po && actorRole !== 'director') {
        const matrix = poDeliveryMatrix(po, [...others, after], this.grns);
        const was = poDeliveryMatrix(po, [...others, before], this.grns);
        const at = matrix.findIndex((row, i) => row.sent > row.ordered + 1e-9 && row.sent > was[i].sent + 1e-9);
        if (at >= 0) {
          const over = matrix[at];
          const sentByOthers = poDeliveryMatrix(po, others, this.grns)[at]?.sent ?? 0;
          const left = Math.max(0, subtractQty(over.ordered, sentByOthers));
          throw new Error(`${po.po_number}: "${over.itemName}" has only ${formatQty(left)} ${over.unit} left to send on this challan.`);
        }
      }
      if (takesFromHeadOfficeStock(after, headOfficeSiteIds(this.sites))) {
        const stockWithout = headOfficeStock({ sites: this.sites, grns: this.grns, pos: this.pos, challans: others, stock: this.stockLedger, aliases: this.stockAliases() });
        const over = overIssued(stockWithout, after.lines, this.stockAliases());
        if (over) throw new Error(overIssueMessage(over, formatQty));
      }
    }
  }

  /** Makes an approved change: the records are rewritten, POs taken off go, and whoever asked and the site are told. */
  private applyChallanEditRequest(
    members: Challan[],
    request: NonNullable<Challan['pending_edit']>,
    decider: Pick<UserProfile, 'id' | 'name' | 'role'>,
    note: string | undefined
  ): Challan[] {
    const holder = editHolder(members)!;
    const { kept, removed } = applyChallanEdit(members, request.changes);
    const now = new Date().toISOString();
    const record: ChallanEditRecord = { ...request, decision: 'Approved', decided_by_name: decider.name, decided_at: now, ...(note?.trim() ? { note: note.trim() } : {}) };
    // A PO taken off a merged challan: its record goes, as a delete would take it (nothing was received on it)
    for (const c of removed) this.deleteOneEntry('challan', c.id, `Taken off challan ${holder.challan_number}: ${request.reason}`, decider, true);
    if (kept.length === 0) {
      // The whole challan was cancelled: its records went above, with the reason in their delete remark
      this.logAudit({
        entity_type: 'grn',
        entity_id: holder.id,
        action: 'CHALLAN_EDITED',
        actor_id: decider.id,
        actor_name: decider.name,
        actor_role: decider.role,
        comment: `Challan ${holder.challan_number} cancelled${request.requested_by_id !== decider.id ? ` (asked by ${request.requested_by_name})` : ''}. Reason: ${request.reason}`,
      });
      if (request.requested_by_id !== decider.id) {
        this.broadcastNotification({
          type: 'CHALLAN_EDIT_DECIDED',
          title: `Challan cancel approved: ${holder.challan_number}`,
          message: `${decider.name} approved cancelling it. What it carried is outstanding again.`,
          data: { id: holder.id, po_id: holder.po_id },
          targetUserIds: [request.requested_by_id],
          actorId: decider.id,
        });
      }
      this.notifySiteReceivers(holder.site_to_id, {
        type: 'CHALLAN_EDIT_DECIDED',
        title: `Challan cancelled: ${holder.challan_number}`,
        message: `It will not come as entered. Reason: ${request.reason}`,
        data: { id: holder.id, po_id: holder.po_id },
      });
      this.notify();
      return [];
    }
    // The history stays with the first record that is left
    const newHolderId = kept[0]?.id;
    const history = [...(holder.edit_history ?? []), record];
    const byId = new Map(
      kept.map((c) => {
        const next: Challan = { ...c };
        delete next.pending_edit;
        if (c.id === newHolderId) next.edit_history = history;
        else delete next.edit_history;
        return [c.id, next];
      })
    );
    this.challans = this.challans.map((c) => byId.get(c.id) ?? c);
    this.save(STORAGE_KEYS.CHALLANS, this.challans);
    const lead = byId.get(newHolderId!)!;
    this.logAudit({
      entity_type: 'grn',
      entity_id: lead.id,
      action: 'CHALLAN_EDITED',
      actor_id: decider.id,
      actor_name: decider.name,
      actor_role: decider.role,
      comment: `Challan ${lead.challan_number} changed${request.requested_by_id !== decider.id ? ` (asked by ${request.requested_by_name})` : ''}: ${request.summary ?? ''}. Reason: ${request.reason}`,
    });
    if (request.requested_by_id !== decider.id) {
      this.broadcastNotification({
        type: 'CHALLAN_EDIT_DECIDED',
        title: `Challan change approved: ${lead.challan_number}`,
        message: `${decider.name} approved: ${request.summary ?? 'your change'}.`,
        data: { id: lead.id, po_id: lead.po_id },
        targetUserIds: [request.requested_by_id],
        actorId: decider.id,
      });
    }
    // The site waiting for it reads the challan as it now is
    this.notifySiteReceivers(lead.site_to_id, {
      type: 'CHALLAN_EDIT_DECIDED',
      title: `Challan changed: ${lead.challan_number}`,
      message: `${request.summary ?? 'Changed'}. Check the challan as it now reads before receiving it.`,
      data: { id: lead.id, po_id: lead.po_id },
    });
    this.notify();
    return [...byId.values()];
  }

  /**
   * Everything a challan is checked for before anything is written: what it carries, who sends out of Head Office
   * stock and how much, and what is still outstanding on its PO. Returns the entry with a T.D PO's figures worked out.
   */
  private checkChallan(
    entry: Omit<Challan, 'id' | 'created_at'>,
    actorRole: UserRole
  ): { entry: Omit<Challan, 'id' | 'created_at'>; stockBefore?: HeadOfficeItem[] } {
    const orderedOn = entry.po_id && !entry.stock_issue ? this.pos.find((p) => p.id === entry.po_id) : undefined;
    if (orderedOn) this.assertTakesReceipt(orderedOn);
    // A challan carries something (client 11 Dec, item 5): its boxes start empty, so one saved with nothing typed is
    // refused instead of recorded as an empty delivery. Received with nothing sent stays allowed: on a T.D PO that
    // balance goes into Head Office stock.
    if (entry.lines.length > 0 && entry.lines.every((l) => !(l.qty_sent_site > 0) && !(l.qty_received_shop > 0))) {
      throw new Error('Enter the quantity sent to site (or received from the shop) on at least one line.');
    }

    // Out of Head Office stock (4.1, and T.D's issues): only T.D accounts the Director allowed, or the Director
    // (decision C), and never more than is in hand, for anyone
    let stockBefore: HeadOfficeItem[] | undefined;
    if (takesFromHeadOfficeStock(entry, headOfficeSiteIds(this.sites))) {
      const actor = this.users.find((u) => u.id === entry.created_by_id) ?? { id: entry.created_by_id, role: actorRole };
      if (!mayIssueFromStock(actor)) {
        throw new Error('Only the Transport Department, as the Director allows, or the Director issues from Head Office stock.');
      }
      stockBefore = this.getHeadOfficeStock();
      // T.D's spare parts only by T.D, a store's items only by that store (Karan, 21 Dec evening)
      const wrong = wrongStoreLine(stockBefore, entry.lines, actor, this.stockAliases());
      if (wrong) throw new Error(wrong);
      // Each line says the store it comes from (Sunny, 23 Dec)
      entry = { ...entry, lines: withStores(stockBefore, entry.lines, actor, this.stockAliases()) };
      const over = overIssued(stockBefore, entry.lines, this.stockAliases());
      if (over) throw new Error(overIssueMessage(over, formatQty));
    }

    // A challan cannot send more than is still outstanding on its PO (the Director may override).
    const orderPO = entry.po_id ? this.pos.find((p) => p.id === entry.po_id) : undefined;
    if (orderPO && actorRole !== 'director') {
      const before = poDeliveryMatrix(orderPO, this.challans, this.grns);
      const after = poDeliveryMatrix(
        orderPO,
        [...this.challans, { po_id: orderPO.id, status: 'Dispatched', lines: entry.lines }],
        this.grns
      );
      const over = after.find((row, i) => row.sent > row.ordered + 1e-9 && row.sent > before[i].sent + 1e-9);
      if (over) {
        throw new Error(
          `Cannot send more than is outstanding on ${orderPO.po_number}: "${over.itemName}" has ${formatQty(before[after.indexOf(over)].outstandingToSend)} ${over.unit} left to send.`
        );
      }
    }

    // A T.D PO's challan says what the site needs (client 15 Dec, item 9): its outstanding is what the site still
    // needs and its stock what was kept at Head Office, worked out here so every device saves the same figures. The
    // challan screen makes it compulsory; an entry without it (an older device) keeps the figures it came with
    if (orderPO && this.isTDPO(orderPO)) {
      entry = {
        ...entry,
        lines: entry.lines.map((l) => {
          if (l.qty_site_needs === undefined) return l;
          const figures = tdChallanFigures({
            siteNeeds: l.qty_site_needs,
            receivedShop: l.qty_received_shop,
            sentSite: l.qty_sent_site,
            sentToSiteBefore: sentToSiteBefore(this.challans, orderPO.id, l),
          });
          return { ...l, outstanding_qty: figures.outstanding, stock_qty: figures.keptAtHeadOffice };
        }),
      };
    } else if (orderPO && this.sendsExtraToStore(orderPO, entry)) {
      // Any other PO: what was bought over the requirement goes into the store's stock (Sunny, 24 Dec), worked out
      // here so every screen that saves a challan keeps the same quantity
      const matrix = poDeliveryMatrix(orderPO, this.challans, this.grns);
      entry = {
        ...entry,
        lines: entry.lines.map((l) => {
          const row = matrix.find((r) => r.lineId === l.po_line_id);
          if (l.qty_requirement === undefined || !row) return l;
          const extra = extraForStore({
            requirement: l.qty_requirement,
            row,
            receivedBefore: receivedFromShopBefore(this.challans, orderPO.id, l),
            receivedShop: l.qty_received_shop,
            sentSite: l.qty_sent_site,
          });
          return extra > 0 ? { ...l, qty_kept_store: extra } : l;
        }),
      };
    }

    return { entry, stockBefore };
  }

  /** Writes a checked challan, with its notices and history line (`quiet`: a merged challan tells once, for all). */
  private writeChallan(
    entry: Omit<Challan, 'id' | 'created_at'>,
    stockBefore: HeadOfficeItem[] | undefined,
    actorName: string,
    actorRole: UserRole,
    quiet = false
  ): Challan {
    const orderPO = entry.po_id ? this.pos.find((p) => p.id === entry.po_id) : undefined;
    let id = `CHAL-${Date.now()}`;
    // Several challans saved in the same moment (a merged challan) each get their own id
    for (let n = 2; this.challans.some((c) => c.id === id); n++) id = `CHAL-${Date.now()}-${n}`;
    // A new challan is on its way: the Site Engineer receives it at site (see receiveChallan), and only
    // that receipt updates the GRNs, stock, PO status and payments.
    const newChallan: Challan = {
      id,
      ...entry,
      status: entry.status ?? 'Dispatched',
      created_at: new Date().toISOString(),
    };

    this.challans = [newChallan, ...this.challans];
    this.save(STORAGE_KEYS.CHALLANS, this.challans);

    // A T.D PO's challan (case 2): what came from the vendor but was not sent on to the site goes into Head Office stock
    // On any other PO, only what was bought over the requirement does
    if (orderPO && this.isTDPO(orderPO)) {
      this.keepChallanBalance(newChallan, orderPO, (l) => subtractQty(l.qty_received_shop, l.qty_sent_site), actorName, actorRole);
    } else if (orderPO) {
      this.keepChallanBalance(newChallan, orderPO, (l) => l.qty_kept_store ?? 0, actorName, actorRole);
    }

    // An issue that takes an item to or below the minimum level the Director set: the Director and T.D are told
    if (stockBefore) this.notifyLowStock(stockBefore, newChallan, entry.created_by_id);

    // Tell the Site Engineers of the destination site that a delivery is on its way.
    if (!quiet) this.notifySiteReceivers(newChallan.site_to_id, {
      type: 'GRN_CREATED',
      title: `Challan dispatched: ${newChallan.challan_number}`,
      message: `${newChallan.lines.length} line(s) on vehicle ${newChallan.vehicle_number} for ${newChallan.site_to_name}. Verify and receive it at site.`,
      data: newChallan,
      // Told only once the server has saved the challan: it may refuse it (stock just sent from another device)
      waitsFor: { collection: STORAGE_KEYS.CHALLANS, id },
    });

    // Audit log
    if (!quiet) this.logAudit({
      entity_type: 'grn',
      entity_id: id,
      action: 'CHALLAN_DELIVERY_RECORDED',
      actor_id: entry.created_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Delivery Challan ${entry.challan_number} recorded for vehicle ${entry.vehicle_number}. Actual Qty: ${entry.actual_qty}`,
      waits_for: { collection: STORAGE_KEYS.CHALLANS, id },
    });

    return newChallan;
  }

  /** Low stock after an issue from Head Office (see stock-view newlyLow): told once, when an item first goes low. */
  private notifyLowStock(before: HeadOfficeItem[], challan: Challan, actorId: string): void {
    const levels = this.stockMinLevels();
    if (Object.keys(levels).length === 0) return;
    const low = newlyLow(before, this.getHeadOfficeStock(), levels);
    if (low.length === 0) return;
    const active = (u: UserProfile) => (u.account_status || 'Approved') === 'Approved' && !u.deleted_at && u.id !== actorId;
    const directors = this.users.filter((u) => u.role === 'director' && active(u)).map((u) => u.id);
    const noteOf = (low: HeadOfficeItem[]) => ({
      type: 'STOCK_LOW' as const,
      title: low.length === 1 ? `Low stock: ${low[0].item}` : `Low stock: ${low.length} items`,
      message: `After challan ${challan.challan_number}: ${low.map((i) => lowStockText(i, levels)).join('; ')}.`,
      data: { id: challan.id },
      waitsFor: { collection: STORAGE_KEYS.CHALLANS, id: challan.id },
    });
    if (directors.length > 0) this.broadcastNotification({ ...noteOf(low), targetRoles: ['director'], targetUserIds: directors, actorId });
    // Each store's low stock is told to that store's people only (Sunny, 23 Dec): T.D's to T.D, the others' to who issues them
    for (const store of STORES) {
      const items = low.filter((i) => i.store === store);
      const keepers = this.users.filter((u) => active(u) && u.role !== 'director' && storeOfAccount(u) === store && (store === 'T.D' || mayIssueFromStock(u))).map((u) => u.id);
      if (items.length > 0 && keepers.length > 0) this.broadcastNotification({ ...noteOf(items), targetRoles: ['purchase_head', 'purchaser'], targetUserIds: keepers, actorId });
    }
  }

  /** Only the Site Engineer of the destination site, the purchase team or the Director may receive or reject a challan. */
  private assertCanReceiveAtSite(challan: Challan, userId: string): void {
    this.assertCanReceiveAt(challan.site_to_id, challan.site_to_name, userId);
  }

  /** Who receives material at a site: see receivesAtSite. A Site Engineer only at the sites they are assigned to. */
  private assertCanReceiveAt(siteId: string, siteName: string, userId: string): void {
    const user = this.users.find((u) => u.id === userId);
    if (!user || user.role === 'director') return;
    if (user.role !== 'site_engineer' && receivesAtSite(user, siteId, this.sites, purchaseHeadReceivesOn(this.getAppSettings()))) return;
    if (user.role !== 'site_engineer') {
      throw new Error(
        user.role !== 'purchase_head' && user.role !== 'purchaser'
          ? 'Only the Site Engineer of the destination site or the purchase team can receive material.'
          : !purchaseHeadReceivesOn(this.getAppSettings())
          ? 'The Director has turned off receiving by the purchase team. The site engineer receives this.'
          : 'Transport Dept receives its own material: a Transport Department account or the Director does this.'
      );
    }
    if (!isSiteVisibleToUser(siteId, user)) {
      throw new Error(`You are not assigned to this site (${siteName}), so you cannot receive material for it.`);
    }
  }

  /**
   * The Site Engineer refuses a delivery on a PO with no challan (client 11 Dec, item 8), as on a challan: wrong
   * material, damaged lot. Nothing is received: no GRN, no payment task, no stock. The whole quantity stays open on the
   * PO, the refusal is kept on it with the reason, and the purchase person is told.
   */
  public rejectDirectDelivery(
    poId: string,
    input: { reason: string; vehicleNumber?: string; rejectedById: string; rejectedByName: string; actorRole?: UserRole }
  ): PurchaseOrder {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('Purchase order not found.');
    this.assertTakesReceipt(po);
    if (po.challan_required !== false) throw new Error('This PO has a challan: reject the challan when it is dispatched.');
    if (po.status !== 'Issued' && po.status !== 'Partially Received') {
      throw new Error(po.status === 'Received' ? 'Everything on this PO has already been received.' : `This PO is ${po.status}.`);
    }
    this.assertCanReceiveAt(po.site_id, po.site_name, input.rejectedById);
    const reason = input.reason.trim();
    if (!reason) throw new Error('Enter the reason for rejecting this delivery.');
    const vehicle = input.vehicleNumber?.trim() ? formatVehicleNumber(input.vehicleNumber) : undefined;

    const now = new Date().toISOString();
    po.delivery_rejections = [
      ...(po.delivery_rejections ?? []),
      {
        id: `DR-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        reason,
        ...(vehicle ? { vehicle_number: vehicle } : {}),
        rejected_by_id: input.rejectedById,
        rejected_by_name: input.rejectedByName,
        rejected_at: now,
      },
    ];
    po.updated_at = now;
    this.save(STORAGE_KEYS.POS, this.pos);

    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'DELIVERY_REJECTED',
      actor_id: input.rejectedById,
      actor_name: input.rejectedByName,
      actor_role: input.actorRole ?? 'site_engineer',
      comment: `Delivery for ${po.po_number} rejected at ${po.site_name}${vehicle ? ` (vehicle ${vehicle})` : ''}: ${reason}`,
    });

    const headName = this.purchaseHeadForPO(po);
    const title = `Delivery rejected: ${po.po_number}`;
    const message = `${reason} (rejected by ${input.rejectedByName} at ${po.site_name}${vehicle ? `, vehicle ${vehicle}` : ''}). Nothing was received; the whole quantity is still open on the PO.`;
    if (headName === TD_PERSON_NAME) {
      this.notifyTD({ type: 'GRN_CREATED', title, message, data: po }, input.rejectedById);
    } else {
      this.broadcastNotification({ type: 'GRN_CREATED', title, message, data: po, targetRoles: ['purchase_head'], targetNames: this.headTargetNames(headName) });
      this.broadcastNotification({ type: 'GRN_CREATED', title, message, data: po, targetRoles: ['purchaser'], targetUserIds: this.associateIdsFor(headName) });
    }
    this.notify();
    return po;
  }

  /**
   * The Site Engineer refuses a dispatched challan (wrong material, damaged lot, wrong site). Nothing is
   * received, and the quantity goes back to being outstanding on the PO so it can be sent again.
   */
  public rejectChallan(
    challanId: string,
    input: { reason: string; rejectedById: string; rejectedByName: string; actorRole?: UserRole }
  ): Challan {
    this.init();
    const challan = this.challans.find((c) => c.id === challanId);
    if (!challan) throw new Error('Challan not found.');
    if (challan.status !== 'Dispatched') throw new Error('This challan has already been received or rejected.');
    this.assertCanReceiveAtSite(challan, input.rejectedById);
    if (!input.reason.trim()) throw new Error('Enter the reason for rejecting this challan.');

    const now = new Date().toISOString();
    challan.status = 'Rejected';
    challan.rejection_reason = input.reason.trim();
    challan.rejected_at = now;
    challan.received_by_name = input.rejectedByName;
    this.save(STORAGE_KEYS.CHALLANS, this.challans);

    this.logAudit({
      entity_type: 'grn',
      entity_id: challan.id,
      action: 'CHALLAN_REJECTED',
      actor_id: input.rejectedById,
      actor_name: input.rejectedByName,
      actor_role: input.actorRole ?? 'site_engineer',
      comment: `Challan ${challan.challan_number} rejected at ${challan.site_to_name}: ${challan.rejection_reason}`,
    });

    const po = this.pos.find((p) => p.id === challan.po_id);
    const linkedRequirement = this.requirements.find((r) => r.id === challan.requirement_id);
    const headName = po
      ? this.purchaseHeadForPO(po)
      : linkedRequirement
        ? this.purchaseHeadForRequirement(linkedRequirement)
        : this.getResponsiblePurchaseHead(challan.lines[0]?.item_name);
    const message = `${challan.rejection_reason} (rejected by ${input.rejectedByName} at ${challan.site_to_name}). ${
      challan.stock_issue ? 'It is back in Head Office stock, and the requirement is open again.' : 'The quantity is outstanding again.'
    }`;
    if (headName === TD_PERSON_NAME) {
      const title = `${challan.stock_issue ? 'Stock challan' : 'Challan'} rejected: ${challan.challan_number}`;
      this.notifyTD({ type: 'GRN_CREATED', title, message, data: challan }, input.rejectedById);
    } else {
      this.broadcastNotification({
        type: 'GRN_CREATED',
        title: `Challan rejected: ${challan.challan_number}`,
        message,
        data: challan,
        targetRoles: ['purchase_head'],
        targetNames: this.headTargetNames(headName),
      });
      this.broadcastNotification({
        type: 'GRN_CREATED',
        title: `Challan rejected: ${challan.challan_number}`,
        message,
        data: challan,
        targetRoles: ['purchaser'],
        targetUserIds: this.associateIdsFor(headName),
      });
    }

    this.notify();
    return challan;
  }

  /** Sent / received / outstanding quantities for every line of a PO, across all its challans. */
  public getPODeliveryMatrix(poId: string): DeliveryMatrixLine[] {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    return po ? poDeliveryMatrix(po, this.challans, this.grns) : [];
  }

  /**
   * A PO's net position (ordered, delivered, returned, net, per line and in value), its returns, and the
   * debit-note credit no bill has absorbed yet (owed back by the vendor until the next bill takes it off).
   */
  public getPONetPosition(poId: string): (PONetPosition & { returns: PurchaseReturn[]; creditOwedByVendor: number }) | null {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    if (!po) return null;
    const returns = this.purchaseReturns.filter((r) => r.po_id === po.id);
    return {
      ...poNetPosition(po, { challans: this.challans, grns: this.grns, returns }),
      returns,
      creditOwedByVendor: availableReturnCredit(returns, this.payments.filter((p) => p.po_id === po.id)),
    };
  }

  /**
   * The Site Engineer's receipt of a dispatched challan: confirms the quantity that arrived for each line
   * (with the mandatory photos), records one GRN per line received, and closes the challan. Stock, PO status
   * and payment tasks follow from those GRNs.
   */
  /** Everything a challan's receipt is checked for, before anything is written (a merged challan checks every PO first). */
  private checkReceipt(
    challanId: string,
    input: {
      /** A line that arrives short says whether the rest will still come (client 11 Dec, item 10b). */
      lines: { line_id: string; qty_received: number; short_choice?: ShortReceiptChoice }[];
      attachments: GRNAttachments;
      attachment_timestamps?: AttachmentTimestamps;
      /** The separate photos (default), one photo or PDF of the documents, or none with a reason. */
      proof?: ReceiptProof;
      documentsFile?: string;
      noPhotoReason?: string;
      remarks?: string;
      receivedById: string;
      receivedByName: string;
      actorRole?: UserRole;
      /** The day the goods arrived: today unless the Director, with past dates on, picks an earlier day (QA 1112, K1). */
      receivedDate?: string;
    }
  ) {
    const challan = this.challans.find((c) => c.id === challanId);
    if (!challan) throw new Error('Challan not found.');
    if (challan.status !== 'Dispatched') throw new Error('This challan has already been received.');

    this.assertCanReceiveAtSite(challan, input.receivedById);

    const proofProblem = receiptProofProblem({ ...input, photosRequired: grnPhotosRequired(this.getAppSettings()) });
    if (proofProblem) throw new Error(proofProblem);
    const proof = receiptProofFields(input);

    const receivedByLine = new Map<string, number>();
    for (const line of challan.lines) {
      const entered = input.lines.find((l) => l.line_id === line.id)?.qty_received;
      if (entered === undefined || !Number.isFinite(entered) || entered < 0) {
        throw new Error('Enter the received quantity (zero or more) for every challan line.');
      }
      if (roundQty(entered) !== entered) throw new Error(`${line.item_name}: the quantity can have up to 3 decimals.`);
      receivedByLine.set(line.id, entered);
    }
    // A line short of what the challan sent says whether the rest will come, with a remark (item 10b)
    const choices = new Map<string, ShortReceiptChoice | undefined>(input.lines.map((l) => [l.line_id, l.short_choice]));
    const checks: ReceiptLineCheck[] = challan.lines.map((line) => ({
      itemName: line.item_name,
      unit: line.unit ?? this.pos.find((p) => p.id === challan.po_id)?.items.find((it) => it.id === line.po_line_id)?.unit,
      due: line.qty_sent_site,
      arrived: receivedByLine.get(line.id) ?? 0,
      choice: choices.get(line.id),
    }));
    const shortProblem = shortReceiptProblem(checks, input.remarks);
    if (shortProblem) throw new Error(shortProblem);

    const actorRole = input.actorRole ?? 'site_engineer';
    const po = this.pos.find((p) => p.id === challan.po_id);
    const receivedDate = this.stepDate(input.receivedDate, 'received date', actorRole, stepBeforeReceipt(po, challan), input.receivedById);
    return { challan, proof, receivedByLine, choices, checks, actorRole, po, receivedDate };
  }

  public receiveChallan(
    challanId: string,
    input: {
      /** A line that arrives short says whether the rest will still come (client 11 Dec, item 10b). */
      lines: { line_id: string; qty_received: number; short_choice?: ShortReceiptChoice }[];
      attachments: GRNAttachments;
      attachment_timestamps?: AttachmentTimestamps;
      /** The separate photos (default), one photo or PDF of the documents, or none with a reason. */
      proof?: ReceiptProof;
      documentsFile?: string;
      noPhotoReason?: string;
      remarks?: string;
      receivedById: string;
      receivedByName: string;
      actorRole?: UserRole;
      /** The day the goods arrived: today unless the Director, with past dates on, picks an earlier day (QA 1112, K1). */
      receivedDate?: string;
    }
  ): { challan: Challan; grns: GoodsReceiptNote[] } {
    this.init();
    const { challan, proof, receivedByLine, choices, checks, actorRole, po, receivedDate } = this.checkReceipt(challanId, input);
    const now = new Date().toISOString();
    const grns: GoodsReceiptNote[] = [];

    challan.lines.forEach((line) => {
      const qtyReceived = receivedByLine.get(line.id) ?? 0;
      line.qty_received_site = qtyReceived;
      const shortQty = shortBy(line.qty_sent_site, qtyReceived);
      const choice = shortQty > 0 ? choices.get(line.id) : undefined;
      if (choice) line.short_choice = choice;
      else delete line.short_choice;
      if (qtyReceived <= 0) return;

      // The challan line names its PO line; older challans are matched by the item's name. A challan from the 17 Dec
      // interim build may hold several POs on one record, each line naming its own PO
      const linePO = line.po_id ? this.pos.find((p) => p.id === line.po_id) ?? po : po;
      const poLine = linePO ? linePO.items.find((it) => it.id === line.po_line_id) ?? findPOLine(linePO.items, line.item_name) : undefined;
      const matrixLine = linePO ? poDeliveryMatrix(linePO, this.challans, this.grns).find((row) => row.lineId === poLine?.id) : undefined;
      const ordered = poLine?.quantity ?? line.qty_required_po;
      const receivedBefore = matrixLine?.received ?? 0;
      const poRef = linePO?.id || challan.po_id || (challan.stock_issue ? 'FROM-STOCK' : 'IN-HOUSE-STORE');
      const lotNumber = this.grns.filter((g) => g.po_id === poRef && (poLine && g.po_line_id ? g.po_line_id === poLine.id : g.item_name === line.item_name)).length + 1;
      const difference = subtractQty(qtyReceived, line.qty_sent_site);
      const flag: GRNDiscrepancy = Math.abs(difference) < 0.001 ? 'exact' : difference < 0 ? 'short' : 'excess';

      grns.push(
        this.createGRN(
          {
            po_id: poRef,
            po_number: line.po_number || linePO?.po_number || challan.po_number || poRef,
            requirement_id: challan.requirement_id,
            site_id: challan.site_to_id,
            site_name: challan.site_to_name,
            item_name: line.item_name,
            unit: poLine?.unit ?? line.unit ?? 'Nos',
            lot_number: lotNumber,
            challan_id: challan.id,
            ...(poLine ? { po_line_id: poLine.id } : {}),
            vehicle_number: challan.vehicle_number,
            qty_ordered: ordered,
            qty_received: qtyReceived,
            cumulative_received_so_far: sumQty([receivedBefore, qtyReceived]),
            balance_remaining: subtractQty(ordered, sumQty([receivedBefore, qtyReceived])),
            discrepancy_flag: flag,
            discrepancy_notes:
              flag === 'exact'
                ? `Received in full against challan ${challan.challan_number}.`
                : `${flag === 'short' ? 'Short' : 'Excess'} against challan ${challan.challan_number}: sent ${formatQty(line.qty_sent_site)}, received ${formatQty(qtyReceived)}.${
                    choice ? ` ${choice === 'will_not_come' ? 'The rest will not come.' : 'More will come later.'}` : ''
                  }`,
            ...(choice ? { short_choice: choice, short_qty: shortQty } : {}),
            // Only the paperwork of the option chosen is kept
            attachments: proof.receipt_proof === 'photos' ? input.attachments : {},
            attachment_timestamps: proof.receipt_proof === 'photos' ? input.attachment_timestamps ?? {} : {},
            ...proof,
            remarks: input.remarks,
            received_by_name: input.receivedByName,
            received_by_id: input.receivedById,
            site_validation_status: 'Validated',
            validated_by_name: input.receivedByName,
            validated_at: now,
            received_date: receivedDate,
          },
          input.receivedByName,
          actorRole
        )
      );
    });

    const hasDiscrepancy = challan.lines.some(
      (line) => Math.abs((line.qty_received_site ?? 0) - line.qty_sent_site) >= 0.001
    );
    challan.status = hasDiscrepancy ? 'Discrepancy' : 'Received';
    challan.received_at = now;
    challan.received_by_name = input.receivedByName;
    this.save(STORAGE_KEYS.CHALLANS, this.challans);

    // "Short: will not come" on a PO's challan closes the PO line at what arrived (item 10b). On a stock challan the
    // shortfall is back in Head Office stock either way, and the requirement line closes at what arrived
    const touchedPOs = challan.po_ids && challan.po_ids.length > 0 ? challan.po_ids.map((id) => this.pos.find((p) => p.id === id)).filter((p): p is PurchaseOrder => Boolean(p)) : po ? [po] : [];
    for (const po of touchedPOs) {
      for (const line of challan.lines.filter((l) => l.short_choice === 'will_not_come' && (!l.po_id || l.po_id === po.id))) {
        const poLine = po.items.find((it) => it.id === line.po_line_id) ?? findPOLine(po.items, line.item_name);
        this.closePOLineShort(po, {
          lineId: poLine?.id,
          itemName: line.item_name,
          unit: poLine?.unit ?? line.unit ?? '',
          qty: shortBy(line.qty_sent_site, line.qty_received_site ?? 0),
          grnId: grns.find((g) => g.challan_id === challan.id && g.po_id === po.id && g.item_name === line.item_name)?.id,
          challanId: challan.id,
          remark: input.remarks ?? '',
          byName: input.receivedByName,
          byId: input.receivedById,
          byRole: actorRole,
        });
      }
      this.refreshPOReceiptStatus(po);
    }

    this.logAudit({
      entity_type: 'grn',
      entity_id: challan.id,
      action: 'CHALLAN_RECEIVED',
      actor_id: input.receivedById,
      actor_name: input.receivedByName,
      actor_role: actorRole,
      comment: `Challan ${challan.challan_number} received at ${challan.site_to_name}${
        hasDiscrepancy ? ' with a quantity discrepancy' : ' in full'
      }${this.datedNote(receivedDate)}.`,
    });
    this.logReceiptProof(challan.id, `challan ${challan.challan_number}`, proof, input.receivedById, input.receivedByName, actorRole);

    // Tell the Purchase Head responsible for the material and their associates that the goods have arrived.
    const linkedRequirement = this.requirements.find((r) => r.id === challan.requirement_id);
    const headName = po
      ? this.purchaseHeadForPO(po)
      : linkedRequirement
        ? this.purchaseHeadForRequirement(linkedRequirement)
        : this.getResponsiblePurchaseHead(challan.lines[0]?.item_name);
    if (grns.length > 0) {
      this.notifyInvoiceDue(
        po,
        `Challan ${challan.challan_number} received at ${challan.site_to_name}${
          hasDiscrepancy ? ' with a quantity discrepancy' : ''
        } by ${input.receivedByName}.`,
        headName
      );
    }
    // Every short line, however small, is told to the purchase person and the Director (item 10c)
    this.notifyShortReceipt(
      challan.stock_issue
        ? { title: `Stock challan received short: ${challan.challan_number}`, where: `${challan.challan_number} from Head Office stock at ${challan.site_to_name}`, data: challan }
        : { title: `Received short: ${challan.po_number}`, where: `Challan ${challan.challan_number} from ${challan.vendor_name} at ${challan.site_to_name}`, data: po ?? challan },
      checks,
      input.remarks ?? '',
      { id: input.receivedById, name: input.receivedByName },
      headName
    );
    // Sent from stock (T.D case 1): no invoice follows, so T.D is told here, with anything short back in stock
    if (challan.stock_issue) {
      const qty = (n: number, l: Challan['lines'][number]) => `${formatQty(n)} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' ').trim();
      const got = challan.lines.map((l) => qty(l.qty_received_site ?? 0, l)).join(', ');
      const back = challan.lines.filter((l) => challanLineReturn(challan, l) > 0).map((l) => qty(challanLineReturn(challan, l), l));
      this.notifyTD(
        {
          type: 'GRN_CREATED',
          title: `Stock challan received: ${challan.challan_number}`,
          message: `${challan.site_to_name} received ${got} (${input.receivedByName}).${back.length > 0 ? ` ${back.join(', ')} went back into Head Office stock.` : ''}`,
          data: challan,
        },
        input.receivedById
      );
    }

    this.notify();
    return { challan, grns };
  }

  /**
   * What is still to arrive on each line of a PO that has no challan: the Site Engineer receives such a PO
   * straight against it, lot by lot, until every line has arrived.
   */
  public getDirectReceiptLines(poId: string): { lineId: string; itemName: string; unit: string; ordered: number; received: number; toReceive: number }[] {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    if (!po) return [];
    return poDeliveryMatrix(po, this.challans, this.grns).map((row) => ({
      lineId: row.lineId,
      itemName: row.itemName,
      unit: row.unit,
      ordered: row.ordered,
      received: row.received,
      // A shortfall the site said will not come is no longer to receive (item 10b)
      toReceive: Math.max(0, subtractQty(row.ordered, sumQty([row.received, row.closedShort]))),
    }));
  }

  /** A diesel PO takes no challan or GRN: receiving it as well would leave it both billed and waiting for a bill. */
  private assertTakesReceipt(po: PurchaseOrder): void {
    if (this.isDirectBill(po)) throw new Error(`${po.po_number} is a diesel PO: it needs no challan or GRN. Upload its invoice on the Invoice tab.`);
  }

  /** POs with no challan that are waiting for material at site: issued, and not everything has arrived yet. */
  public getPOsAwaitingDirectReceipt(): PurchaseOrder[] {
    this.init();
    return this.pos.filter(
      (po) =>
        po.challan_required === false &&
        !po.is_inhouse_store &&
        !this.isDirectBill(po) &&
        (po.status === 'Issued' || po.status === 'Partially Received') &&
        this.getDirectReceiptLines(po.id).some((line) => line.toReceive > 0)
    );
  }

  /**
   * The Site Engineer's receipt of material for a PO that has no challan: the same checks and photos as a challan
   * receipt, one GRN per line received. A part delivery leaves the rest to be received later on the same PO.
   */
  public receivePODirect(
    poId: string,
    input: {
      /** A line that arrives short says whether the rest will still come (client 11 Dec, item 10b). */
      lines: { line_id: string; qty_received: number; short_choice?: ShortReceiptChoice }[];
      attachments: GRNAttachments;
      attachment_timestamps?: AttachmentTimestamps;
      /** The separate photos (default), one photo or PDF of the documents, or none with a reason. */
      proof?: ReceiptProof;
      documentsFile?: string;
      noPhotoReason?: string;
      remarks?: string;
      vehicleNumber?: string;
      receivedById: string;
      receivedByName: string;
      actorRole?: UserRole;
      /** The day the goods arrived: today unless the Director, with past dates on, picks an earlier day (QA 1112, K1). */
      receivedDate?: string;
    }
  ): GoodsReceiptNote[] {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('Purchase order not found.');
    this.assertTakesReceipt(po);
    if (po.challan_required !== false) throw new Error('This PO has a challan: receive the challan when it is dispatched.');
    if (po.status !== 'Issued' && po.status !== 'Partially Received') {
      throw new Error(po.status === 'Received' ? 'Everything on this PO has already been received.' : `This PO is ${po.status}.`);
    }
    this.assertCanReceiveAt(po.site_id, po.site_name, input.receivedById);
    // The vehicle that brought it, as on a challan (client 11 Dec, item 5): required, and kept as CG-07-LY-4441
    const vehicleProblem = vehicleNumberProblem(input.vehicleNumber);
    if (vehicleProblem) throw new Error(vehicleProblem);

    const proofProblem = receiptProofProblem({ ...input, photosRequired: grnPhotosRequired(this.getAppSettings()) });
    if (proofProblem) throw new Error(proofProblem);
    const proof = receiptProofFields(input);

    const lines = this.getDirectReceiptLines(po.id);
    const entered = new Map<string, number>();
    const choices = new Map<string, ShortReceiptChoice | undefined>(input.lines.map((l) => [l.line_id, l.short_choice]));
    for (const line of input.lines) {
      if (!Number.isFinite(line.qty_received) || line.qty_received < 0) {
        throw new Error('Enter the received quantity (zero or more) for every line.');
      }
      if (roundQty(line.qty_received) !== line.qty_received) throw new Error('A received quantity can have up to 3 decimals.');
      entered.set(line.line_id, line.qty_received);
    }
    if (![...entered.values()].some((qty) => qty > 0)) throw new Error('Enter the quantity that arrived.');
    // A line that arrived short of what was still to come says whether the rest will come, with a remark (item 10b).
    // A line with nothing on this delivery stays open, as before.
    const checks = lines
      .filter((line) => (entered.get(line.lineId) ?? 0) > 0)
      .map((line) => ({ lineId: line.lineId, itemName: line.itemName, unit: line.unit, due: line.toReceive, arrived: entered.get(line.lineId) ?? 0, choice: choices.get(line.lineId) }));
    const shortProblem = shortReceiptProblem(checks, input.remarks);
    if (shortProblem) throw new Error(shortProblem);

    const actorRole = input.actorRole ?? 'site_engineer';
    const now = new Date().toISOString();
    const receivedDate = this.stepDate(input.receivedDate, 'received date', actorRole, stepBeforeReceipt(po), input.receivedById);
    const vehicle = formatVehicleNumber(input.vehicleNumber!);
    const grns: GoodsReceiptNote[] = [];
    for (const line of lines) {
      const qtyReceived = entered.get(line.lineId) ?? 0;
      if (qtyReceived <= 0) continue;
      const difference = subtractQty(qtyReceived, line.toReceive);
      const flag: GRNDiscrepancy = Math.abs(difference) < 0.001 ? 'exact' : difference < 0 ? 'short' : 'excess';
      const shortQty = shortBy(line.toReceive, qtyReceived);
      const choice = shortQty > 0 ? choices.get(line.lineId) : undefined;
      const lotNumber = this.grns.filter((g) => g.po_id === po.id && (g.po_line_id ? g.po_line_id === line.lineId : g.item_name === line.itemName)).length + 1;
      grns.push(
        this.createGRN(
          {
            po_id: po.id,
            po_number: po.po_number,
            requirement_id: po.requirement_id,
            site_id: po.site_id,
            site_name: po.site_name,
            item_name: line.itemName,
            po_line_id: line.lineId,
            unit: line.unit,
            lot_number: lotNumber,
            vehicle_number: vehicle,
            qty_ordered: line.ordered,
            qty_received: qtyReceived,
            cumulative_received_so_far: sumQty([line.received, qtyReceived]),
            balance_remaining: subtractQty(line.ordered, sumQty([line.received, qtyReceived])),
            discrepancy_flag: flag,
            discrepancy_notes:
              flag === 'exact'
                ? 'Received in full at site (PO without challan).'
                : flag === 'short'
                  ? choice === 'will_not_come'
                    ? `Short by ${formatQty(shortQty)} ${line.unit}: will not come. The line is complete at what arrived.`
                    : `Part delivery: ${formatQty(shortQty)} ${line.unit} still to come.`
                  : `Excess: ${formatQty(difference)} ${line.unit} more than was outstanding.`,
            ...(choice ? { short_choice: choice, short_qty: shortQty } : {}),
            // Only the paperwork of the option chosen is kept
            attachments: proof.receipt_proof === 'photos' ? input.attachments : {},
            attachment_timestamps: proof.receipt_proof === 'photos' ? input.attachment_timestamps ?? {} : {},
            ...proof,
            remarks: input.remarks,
            received_by_name: input.receivedByName,
            received_by_id: input.receivedById,
            site_validation_status: 'Validated',
            validated_by_name: input.receivedByName,
            validated_at: now,
            received_date: receivedDate,
          },
          input.receivedByName,
          actorRole
        )
      );
    }

    // "Short: will not come": each such line closes at what arrived, and the shortfall is not owed (item 10b)
    for (const grn of grns.filter((g) => g.short_choice === 'will_not_come' && (g.short_qty ?? 0) > 0)) {
      this.closePOLineShort(po, { lineId: grn.po_line_id, itemName: grn.item_name, unit: grn.unit, qty: grn.short_qty!, grnId: grn.id, remark: input.remarks ?? '', byName: input.receivedByName, byId: input.receivedById, byRole: actorRole });
    }
    this.refreshPOReceiptStatus(po);

    this.logAudit({
      entity_type: 'grn',
      entity_id: po.id,
      action: 'DIRECT_RECEIPT',
      actor_id: input.receivedById,
      actor_name: input.receivedByName,
      actor_role: actorRole,
      comment: `Material for ${po.po_number} received at ${po.site_name} without a challan (${grns.length} line(s))${this.datedNote(receivedDate)}.`,
    });
    this.logReceiptProof(po.id, po.po_number, proof, input.receivedById, input.receivedByName, actorRole);

    this.notifyInvoiceDue(po, `${grns.map((g) => `${g.qty_received} ${g.unit} ${g.item_name}`).join(', ')} received at ${po.site_name} by ${input.receivedByName}.`, this.purchaseHeadForPO(po));
    // Every short line, however small, is told to the purchase person and the Director (item 10c)
    this.notifyShortReceipt(
      { title: `Received short: ${po.po_number}`, where: `${po.vendor_name}'s delivery at ${po.site_name}`, data: po },
      checks,
      input.remarks ?? '',
      { id: input.receivedById, name: input.receivedByName },
      this.purchaseHeadForPO(po)
    );

    this.notify();
    return grns;
  }

  /** A receipt saved with no document is recorded in the audit log with who did it and why. */
  private logReceiptProof(
    entityId: string,
    what: string,
    proof: ReturnType<typeof receiptProofFields>,
    actorId: string,
    actorName: string,
    actorRole: UserRole
  ): void {
    // One PDF of the documents is the usual way now; only a receipt with none is recorded as an exception
    if (proof.receipt_proof !== 'none') return;
    this.logAudit({
      entity_type: 'grn',
      entity_id: entityId,
      action: 'RECEIVED_WITHOUT_PHOTO',
      actor_id: actorId,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `${actorName} received ${what} without documents. Reason: ${proof.no_photo_reason}`,
    });
  }

  // --- Invoices ---
  public getInvoices(siteId?: string): Invoice[] {
    this.init();
    if (!siteId || siteId === 'all') return this.invoices;
    return this.invoices.filter((inv) => inv.site_id === siteId);
  }

  public getInvoiceById(id: string): Invoice | undefined {
    this.init();
    return this.invoices.find((i) => i.id === id);
  }

  public addInvoice(
    entry: Omit<Invoice, 'id' | 'created_at'>,
    actorName: string,
    actorRole: UserRole
  ): Invoice {
    this.init();
    // A vendor's invoice number is logged once a financial year, on whichever PO it came
    const earlier = findDuplicateInvoice(entry, loggedBills(this.invoices, this.payments));
    if (earlier) throw new Error(duplicateInvoiceMessage(entry, earlier));
    // A difference from the PO amount needs its reason (Changes.pdf 5.2), here as well as in the form
    if (entry.po_amount !== undefined) {
      const differenceProblem = invoiceDifferenceProblem({
        difference: entry.difference ?? 0,
        reason: entry.difference_reason,
        note: entry.difference_note,
      });
      if (differenceProblem) throw new Error(differenceProblem);
    }
    const id = `INV-${Date.now()}`;
    const { invoice: newInvoice, billedPayment } = this.writeInvoice({ id, ...entry, created_at: new Date().toISOString() }, actorName, actorRole);

    this.logAudit({
      entity_type: 'payment',
      entity_id: id,
      action: 'INVOICE_UPLOADED',
      actor_id: entry.uploaded_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Vendor Invoice ${entry.invoice_number} uploaded for ₹${entry.amount.toLocaleString('en-IN')}${
        billedPayment && billedPayment.grn_ids.length > 1 ? `, covering ${billedPayment.grn_ids.join(', ')} as one payment` : ''
      }${differenceText(entry) ? `. ${differenceText(entry)}` : ''}`,
    });

    this.notifyPaymentStage(newInvoice, billedPayment, actorName);

    this.notify();
    return newInvoice;
  }

  /** Saves an invoice and bills the deliveries it covers: the part addInvoice and addInvoiceGroup share. */
  private writeInvoice(newInvoice: Invoice, actorName: string, actorRole: UserRole): { invoice: Invoice; billedPayment?: PaymentRecord } {
    this.invoices = [newInvoice, ...this.invoices];
    this.save(STORAGE_KEYS.INVOICES, this.invoices);
    const billedPayment = this.billDeliveriesWithInvoice(newInvoice);
    this.closeUnpaidAdvancesOnBill(newInvoice, actorName, actorRole);
    return { invoice: newInvoice, billedPayment };
  }

  /**
   * One vendor invoice for several POs (client 15 Dec, item 2). Every PO is checked first, then each gets its own
   * invoice record sharing bill_group_id, the number, date and file; the amount is split by what each PO received
   * (see splitByReceivedValue) and the difference from the received value carries the one reason given.
   */
  public addInvoiceGroup(
    common: Pick<Invoice, 'invoice_number' | 'date' | 'amount' | 'files' | 'uploaded_by_id' | 'uploaded_by_name'> &
      Partial<Pick<Invoice, 'difference_reason' | 'difference_note'>>,
    parts: { po_id: string; grn_ids: string[] }[],
    actorName: string,
    actorRole: UserRole
  ): Invoice[] {
    this.init();
    if (actorRole === 'site_engineer') throw new Error('The purchase team logs vendor invoices.');
    if (!common.invoice_number.trim()) throw new Error('Please specify the vendor invoice number.');
    if (!(common.amount > 0)) throw new Error("Enter the invoice amount, as on the vendor's bill.");
    const resolved = parts.map((part) => {
      const po = this.pos.find((p) => p.id === part.po_id);
      if (!po) throw new Error('PO not found');
      const named = new Set(part.grn_ids);
      const direct = this.isDirectBill(po);
      const covered = this.deliveriesToBill(po.id).filter((d) => direct || (d.grn_ids ?? []).some((g) => named.has(g)));
      return { po, grnIds: part.grn_ids, received: sumMoney(covered.map(deliveryValueOf)) };
    });
    const problem = billGroupProblem(resolved.map((r) => ({ po_id: r.po.id, vendor_id: r.po.vendor_id, vendor_name: r.po.vendor_name, received: r.received })));
    if (problem) throw new Error(problem);
    // One bill is made to one company (Sunny, 23 Dec)
    const billedTo = [...new Set(resolved.map((r) => r.po.billing_company_name).filter(Boolean))];
    if (billedTo.length > 1) throw new Error(`These POs are billed to different companies (${billedTo.join(', ')}): one invoice cannot cover them.`);
    const first = resolved[0].po;
    const bill = { vendor_id: first.vendor_id, vendor_name: first.vendor_name, invoice_number: common.invoice_number, date: common.date };
    const earlier = findDuplicateInvoice(bill, loggedBills(this.invoices, this.payments));
    if (earlier) throw new Error(duplicateInvoiceMessage(bill, earlier));
    const receivedTotal = sumMoney(resolved.map((r) => r.received));
    const groupDifference = subtractMoney(common.amount, receivedTotal);
    const differenceProblem = invoiceDifferenceProblem({ difference: groupDifference, reason: common.difference_reason, note: common.difference_note });
    if (differenceProblem) throw new Error(differenceProblem.replace('the PO amount', 'what the POs received'));
    const withReason = differenceNeedsReason(groupDifference);

    const shares = splitByReceivedValue(common.amount, resolved.map((r) => r.received));
    const groupId = newBillGroupId(this.invoices);
    const poNumbers = resolved.map((r) => r.po.po_number);
    const stamp = Date.now();
    const now = new Date().toISOString();
    const written = resolved.map((r, i) => {
      const { invoice, billedPayment } = this.writeInvoice(
        {
          id: `INV-${stamp}-${i + 1}`,
          invoice_number: common.invoice_number.trim(),
          po_id: r.po.id,
          po_number: r.po.po_number,
          site_id: r.po.site_id,
          site_name: r.po.site_name,
          vendor_id: r.po.vendor_id,
          vendor_name: r.po.vendor_name,
          date: common.date,
          amount: shares[i],
          po_amount: r.received,
          difference: subtractMoney(shares[i], r.received),
          ...(withReason && common.difference_reason ? { difference_reason: common.difference_reason } : {}),
          ...(withReason && common.difference_note?.trim() ? { difference_note: common.difference_note.trim() } : {}),
          status: 'Payment Ready',
          grn_ids: r.grnIds,
          files: common.files,
          uploaded_by_id: common.uploaded_by_id,
          uploaded_by_name: common.uploaded_by_name,
          bill_group_id: groupId,
          group_po_numbers: poNumbers,
          group_amount: common.amount,
          created_at: now,
        },
        actorName,
        actorRole
      );
      if (billedPayment) {
        const row = this.payments.find((p) => p.id === billedPayment.id);
        if (row) row.bill_group_id = groupId;
      }
      return { invoice, billedPayment: billedPayment ? { ...billedPayment, bill_group_id: groupId } : undefined };
    });
    this.save(STORAGE_KEYS.PAYMENTS, this.payments);

    this.logAudit({
      entity_type: 'payment',
      entity_id: written[0].invoice.id,
      action: 'INVOICE_UPLOADED',
      actor_id: common.uploaded_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Vendor Invoice ${common.invoice_number.trim()} uploaded for ₹${common.amount.toLocaleString('en-IN')}, one bill for ${poNumbers.join(', ')}: ${written
        .map((w) => `${w.invoice.po_number} ₹${w.invoice.amount.toLocaleString('en-IN')}`)
        .join(', ')}${withReason ? `. ${differenceText({ ...written[0].invoice, difference: groupDifference, po_amount: receivedTotal })}` : ''}`,
    });
    // One notice for the bill, standing on its first PO's row
    const lead = written[0];
    this.notifyPaymentStage(
      { ...lead.invoice, po_number: poNumbers.join(', '), amount: common.amount, difference: groupDifference, po_amount: receivedTotal },
      lead.billedPayment && written.some((w) => !w.billedPayment || w.billedPayment.status === 'Pending') ? { ...lead.billedPayment, status: 'Pending' } : lead.billedPayment,
      actorName
    );
    this.notify();
    return written.map((w) => w.invoice);
  }

  /** The payment rows of one bill group, oldest PO first. */
  public getBillGroupRows(groupId: string): PaymentRecord[] {
    this.init();
    const order = this.invoices.find((i) => i.bill_group_id === groupId)?.group_po_numbers ?? [];
    return billGroupRows(groupId, this.payments, order);
  }

  /** Approves every row of a bill group waiting for approval. Payment approval is the Director's (Sunny, 16 Dec). */
  public approveBillGroup(groupId: string, approvedByName: string, actorRole: UserRole): PaymentRecord[] {
    this.init();
    if (actorRole !== 'director') throw new Error('Only the Director approves payments.');
    const pending = this.getBillGroupRows(groupId).filter((p) => p.status === 'Pending');
    if (pending.length === 0) throw new Error('Nothing on this bill is waiting for approval.');
    return this.oneNoticePerBill(
      () => pending.map((p) => this.approvePayment(p.id, approvedByName, actorRole)).filter((p): p is PaymentRecord => Boolean(p)),
      (group) => {
        const rows = group.map((n) => n.data as PaymentRecord);
        const total = sumMoney(rows.map((r) => r.amount_to_pay));
        const bill = rows[0].invoice_number || rows[0].bill_number;
        return {
          ...group[0],
          title: `Payment Approved: ${rows.map((r) => r.po_number).join(', ')}`,
          message: `${approvedByName} approved payment release of ${formatINR(total)} on ${bill ? `bill ${bill}` : 'one bill'} (${rows.length} POs)`,
        };
      }
    );
  }

  /**
   * A payment on a whole bill group: split across its rows oldest PO first (see allocateBillPayment), each part
   * recorded on its row with the same UTR, mode and date. Every row must be approved and the amount at most what the
   * bill still owes.
   */
  public payBillGroup(
    groupId: string,
    amount: number,
    mode: PaymentMode,
    utr: string,
    proofUrl: string,
    paidBy: string,
    remarks?: string,
    options?: { date?: string; actorRole?: UserRole; actorId?: string }
  ): PaymentRecord[] {
    this.init();
    const rows = this.getBillGroupRows(groupId);
    if (rows.length === 0) throw new Error('Bill not found');
    const owed = billGroupOutstanding(rows);
    if (!(amount > 0)) throw new Error('Enter the amount paid.');
    if (amount > owed + 1) throw new Error(`The bill owes ${formatINR(owed)}: the amount is more than that.`);
    const parts = allocateBillPayment(Math.min(amount, owed), rows);
    // Check every row before paying any, so the bill is never half paid by a refusal
    parts.forEach((part) => this.assertPaymentApproved(part.row));
    const partAmount = new Map(parts.map((part) => [part.row.id, part.amount]));
    return this.oneNoticePerBill(
      () =>
        parts
          .map((part) =>
            this.markPaymentPaid(part.row.id, part.amount, mode, utr, proofUrl, part.amount < outstandingAmountOf(part.row), paidBy, remarks, undefined, options)
          )
          .filter((p): p is PaymentRecord => Boolean(p)),
      (group) => {
        const rows = group.map((n) => n.data as PaymentRecord);
        const paid = sumMoney(rows.map((r) => partAmount.get(r.id) ?? 0));
        const part = group.some((n) => n.title.startsWith('Part payment'));
        return {
          ...group[0],
          title: `${part ? 'Part payment' : 'Payment'} made: ${rows.map((r) => r.po_number).join(', ')}`,
          message: `${paidBy} paid ${formatINR(paid)} to ${rows[0].vendor_name} on one bill for ${rows.length} POs${utr ? ` (${referenceWord(mode)} ${utr})` : ''}.`,
        };
      }
    );
  }

  /**
   * The invoice moves its receipt to payment. The purchase team, who release payments, are told it is ready to pay;
   * the Director is asked to approve it while it is still waiting for approval. Both notices carry the payment
   * task, so tapping one opens that payment on the Payments tab.
   */
  private notifyPaymentStage(invoice: Invoice, payment: PaymentRecord | undefined, actorName: string): void {
    const billed = `₹${invoice.amount.toLocaleString('en-IN')}`;
    const subject = payment ?? invoice;
    const needsApproval = !payment || payment.status === 'Pending';
    const billedPO = this.pos.find((p) => p.id === invoice.po_id);
    if (needsApproval && this.directorIsTold('approvePayment')) {
      this.broadcastNotification({
        type: 'INVOICE_LOGGED',
        title: `Approve payment: ${invoice.po_number}`,
        message: `${invoice.vendor_name} billed ${billed} on ${invoice.po_number} (${invoice.site_name}), invoice ${invoice.invoice_number} logged by ${actorName}. ${
          differenceText(invoice) ? `It is ${differenceText(invoice)}. ` : ''
        }Check it against the ${billedPO && this.isDirectBill(billedPO) ? 'PO' : 'GRN'} and approve the payment.${
          payment?.receipt_without_photo ? ` The goods were received without documents: ${payment.receipt_without_photo}.` : ''
        }`,
        data: subject,
        targetRoles: ['director'],
      });
    }
    this.notifyPurchaseTeam(
      {
        type: 'PAYMENT_READY',
        title: `Ready to pay: ${invoice.po_number}`,
        message: `Invoice ${invoice.invoice_number} from ${invoice.vendor_name} (${billed}) is logged against ${invoice.po_number}. ${
          needsApproval ? 'Release the payment once the Director approves it.' : 'The payment is approved: release it.'
        }`,
        data: subject,
      },
      billedPO ? this.purchaseHeadForPO(billedPO) : undefined
    );
  }

  /** Re-derives Payment Ready / Partially Paid / Paid for every invoice of a PO from its payments. */
  private syncInvoiceSettlement(poId: string): void {
    let changed = false;
    this.invoices
      .filter((inv) => inv.po_id === poId || inv.po_ids?.includes(poId))
      .forEach((inv) => {
        // An invoice from the 17 Dec interim build may cover several POs on one record
        const ids = new Set(inv.po_ids && inv.po_ids.length > 0 ? inv.po_ids : [inv.po_id]);
        const { status } = invoiceSettlement(inv, this.payments.filter((p) => ids.has(p.po_id)));
        if (inv.status !== status) {
          inv.status = status;
          changed = true;
        }
      });
    if (changed) this.save(STORAGE_KEYS.INVOICES, this.invoices);
  }


  /** A PO's deliveries still waiting for the vendor's invoice, oldest first: what an invoice can cover. */
  public getDeliveriesAwaitingInvoice(poId: string): PaymentRecord[] {
    this.init();
    return this.deliveriesToBill(poId);
  }

  /** Whether the PO is billed straight away, with no challan or GRN: a diesel PO (Karan's PDF of 24 Dec, point 5). */
  public isDirectBill(po: PurchaseOrder): boolean {
    return isDirectBillPO(po, this.challans);
  }

  /** Whether money can be recorded on this PO: before its bill (see poTakesAdvance), or on what its bills still owe. */
  public takesAdvance(po: PurchaseOrder): boolean {
    return this.takesAdvanceBeforeBill(po) || this.billedAdvanceLimit(po) !== null;
  }

  private takesAdvanceBeforeBill(po: PurchaseOrder): boolean {
    return poTakesAdvance(po, { directBill: this.isDirectBill(po), awaitsBill: this.getDeliveriesAwaitingInvoice(po.id).length > 0 });
  }

  /**
   * On a PO already billed, the most that can be recorded as paid: what its bills still owe (Karan, 25 Dec). Null
   * before the bill, or with nothing owed.
   */
  public billedAdvanceLimit(po: PurchaseOrder): number | null {
    if (po.status === 'Cancelled' || po.status === 'Pending Approval' || this.takesAdvanceBeforeBill(po)) return null;
    return owedOnUntouchedBills(this.payments.filter((p) => p.po_id === po.id)) || null;
  }

  /**
   * What an invoice on this PO can cover: its receipts still waiting for one or, on a diesel PO, which has no GRN, what
   * is left of the PO to bill. `besides` leaves out the invoice being logged.
   */
  private deliveriesToBill(poId: string, besides?: string): PaymentRecord[] {
    const po = this.pos.find((p) => p.id === poId);
    if (!po || !this.isDirectBill(po)) return deliveriesAwaitingInvoice(poId, this.payments);
    const waiting = directBillDelivery({
      id: this.nextNumber('PAY-2026-', this.payments.map((p) => p.id), 4, this.payments.length + 89),
      po,
      invoices: this.invoices.filter((inv) => inv.id !== besides),
      paymentsOfPO: this.payments.filter((p) => p.po_id === poId),
      vendor: this.vendors.find((v) => v.id === po.vendor_id),
      now: new Date().toISOString(),
    });
    return waiting ? [waiting] : [];
  }

  /**
   * Bills the deliveries the invoice covers (see deliveriesCoveredBy) as one payment task: their tasks are folded
   * into the oldest, which takes the bill and re-runs its 3-way match; the others are removed.
   */
  /**
   * An advance still unpaid when the vendor's bill arrives folds into the bill (client 11 Dec, item 1, A2): it closes,
   * and the bill is owed in full, so the same money is never counted as both an advance to pay and a bill.
   */
  private closeUnpaidAdvancesOnBill(invoice: Invoice, actorName: string, actorRole: UserRole): void {
    const open = this.advancePayments.filter((a) => a.po_id === invoice.po_id && isAdvanceOpen(a));
    if (open.length === 0) return;
    const now = new Date().toISOString();
    for (const advance of open) {
      const from = advance.status;
      advance.status = 'Closed';
      advance.closed_at = now;
      advance.closed_reason = `Not paid when invoice ${invoice.invoice_number} arrived: the bill is owed in full.`;
      advance.updated_at = now;
      this.logAudit({
        entity_type: 'advance_payment',
        entity_id: advance.id,
        action: 'ADVANCE_CLOSED',
        from_status: from,
        to_status: 'Closed',
        actor_id: 'system',
        actor_name: actorName,
        actor_role: actorRole,
        comment: `${advance.id} (₹${advance.amount.toLocaleString('en-IN')}) on ${advance.po_number} closed: ${advance.closed_reason}`,
      });
    }
    this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
  }

  private billDeliveriesWithInvoice(invoice: Invoice): PaymentRecord | undefined {
    const po = this.pos.find((p) => p.id === invoice.po_id);
    // A diesel PO has no receipt: the invoice bills what is left of the PO, and a part bill leaves its rest on the PO
    const direct = Boolean(po && this.isDirectBill(po));
    const covered = direct ? this.deliveriesToBill(invoice.po_id, invoice.id) : deliveriesCoveredBy(invoice, this.payments);
    if (covered.length === 0) return undefined;
    const now = new Date().toISOString();
    let deliveries = foldDeliveries(covered, now);
    // A part bill covers only part of the deliveries: the rest waits for the next invoice (Changes.pdf 5.4)
    let rest: PaymentRecord | undefined;
    const billedValue = subtractMoney(invoice.amount, invoice.returned_in_invoice ?? 0);
    if (invoice.difference_reason === 'part_bill' && billedValue < deliveryValueOf(deliveries)) {
      const restId = this.nextNumber('PAY-2026-', this.payments.map((p) => p.id), 4, this.payments.length + 89);
      ({ billed: deliveries, rest } = splitForPartBill(deliveries, billedValue, { id: restId, partBill: invoice.invoice_number }, now));
    }
    // The row owes the invoice, not the goods at PO prices (client item 40)
    let payment = billPayment(deliveries, invoice, now);
    // An invoice above the PO amount beyond the 2% tolerance waits for the Director, even if its deliveries were
    // approved (Changes.pdf 5.2)
    if (paymentNeedsDirectorForDifference(payment) && payment.status !== 'Pending') {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { approved_by, approved_at, ...unapproved } = payment;
      payment = { ...unapproved, status: 'Pending', approval_requested_at: now };
    }
    const folded = covered.filter((p) => p.id !== payment.id);
    const foldedIds = new Set(folded.map((p) => p.id));
    if (direct) this.payments = [payment, ...this.payments];
    else this.payments = [
      ...this.payments.filter((p) => !foldedIds.has(p.id)).map((p) => (p.id === payment.id ? payment : p)),
      ...(rest ? [rest] : []),
    ];
    this.removeRecords(STORAGE_KEYS.PAYMENTS, folded);
    this.save(STORAGE_KEYS.PAYMENTS, this.payments);
    for (const id of invoice.po_ids && invoice.po_ids.length > 0 ? invoice.po_ids : [invoice.po_id]) this.syncInvoiceSettlement(id);
    return payment;
  }

  /**
   * Closes a part-billed PO for invoicing (Changes.pdf 5.4): the vendor will not bill the rest. What the part bills
   * left is written off with the reason, their rest rows leave the Invoice tab, and the PO leaves "POs waiting for an
   * invoice". Deliveries still waiting for their own invoice are not closed: they keep the PO on the list.
   */
  public closePOInvoicing(
    poId: string,
    closing: { reason: InvoicingClosure['reason']; note?: string },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): InvoicingClosure {
    this.init();
    if (actor.role === 'site_engineer') throw new Error('The purchase team closes a PO for invoicing.');
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('PO not found');
    if (!CLOSING_REASONS.some((r) => r.value === closing.reason)) throw new Error('Pick the reason the rest will not be billed.');
    if (closing.reason === 'other' && !closing.note?.trim()) throw new Error('Write a note saying why: it is needed for "Other".');
    const row = posAwaitingInvoice([po], { grns: this.grns, invoices: this.invoices, returns: this.purchaseReturns, challans: this.challans })[0];
    const waiting = this.deliveriesToBill(poId);
    // On a diesel PO the rest of its part bills is not a row of its own
    const directRest = Boolean(row?.directBill && row.partBills.length > 0);
    const restRows = waiting.filter((p) => p.rest_of_bill);
    const otherWaiting = directRest ? 0 : sumMoney(waiting.filter((p) => !p.rest_of_bill).map(deliveryValueOf));
    const amount = Math.max(0, subtractMoney(row?.balanceToInvoice ?? 0, otherWaiting));
    if (amount <= 0) throw new Error('Nothing a part bill left is waiting on this PO. Log the invoice for the deliveries still waiting.');

    const now = new Date().toISOString();
    const closure: InvoicingClosure = {
      id: `CLOSE-${Date.now()}`,
      amount,
      rows_value: directRest ? amount : Math.min(amount, sumMoney(restRows.map(deliveryValueOf))),
      reason: closing.reason,
      ...(closing.note?.trim() ? { note: closing.note.trim() } : {}),
      closed_by_id: actor.id,
      closed_by_name: actor.name,
      closed_at: now,
    };
    po.invoicing_closures = [...(po.invoicing_closures ?? []), closure];
    po.updated_at = now;
    this.save(STORAGE_KEYS.POS, this.pos);
    if (restRows.length > 0) {
      const restIds = new Set(restRows.map((p) => p.id));
      this.payments = this.payments.filter((p) => !restIds.has(p.id));
      this.removeRecords(STORAGE_KEYS.PAYMENTS, restRows);
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);
    }
    this.logAudit({
      entity_type: 'po',
      entity_id: po.id,
      action: 'PO_INVOICING_CLOSED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${po.po_number} closed for invoicing: ₹${amount.toLocaleString('en-IN')} the part bills left will not be billed. ${
        [CLOSING_REASONS.find((r) => r.value === closing.reason)?.label, closure.note].filter(Boolean).join(', ')
      }`,
    });
    this.notify();
    return closure;
  }

  public updateInvoiceStatus(id: string, status: Invoice['status']) {
    this.init();
    const inv = this.invoices.find((i) => i.id === id);
    if (inv) {
      inv.status = status;
      this.save(STORAGE_KEYS.INVOICES, this.invoices);
      this.notify();
    }
  }

  // --- Purchase Returns & Debit Notes ---
  public getPurchaseReturns(siteId?: string): PurchaseReturn[] {
    this.init();
    if (!siteId || siteId === 'all') return this.purchaseReturns;
    return this.purchaseReturns.filter((r) => r.site_id === siteId);
  }

  public addPurchaseReturn(
    entry: Omit<PurchaseReturn, 'id' | 'created_at' | 'debit_note_number'>,
    actorName: string,
    actorRole: UserRole
  ): PurchaseReturn {
    this.init();
    const id = `RET-${Date.now()}`;
    const debitNoteNumber = `DN-2026-${String(this.purchaseReturns.length + 1).padStart(4, '0')}`;
    const newReturn: PurchaseReturn = {
      id,
      ...entry,
      debit_note_number: debitNoteNumber,
      created_at: new Date().toISOString(),
    };

    // Apply the debit note to the PO's open payment tasks, the delivery the goods came back from first; any excess
    // becomes a credit the vendor owes (shown in Creditors, and taken off this PO's next delivery)
    const returnedGrnIds = new Set(
      entry.grn_id ? [entry.grn_id] : entry.challan_id ? this.grns.filter((g) => g.challan_id === entry.challan_id).map((g) => g.id) : []
    );
    const fromReturnedDelivery = (p: PaymentRecord) => (p.grn_ids ?? []).some((id) => returnedGrnIds.has(id));
    const openPayments = this.payments
      .filter((p) => p.po_id === entry.po_id && outstandingAmountOf(p) > 0)
      .sort((a, b) => Number(fromReturnedDelivery(b)) - Number(fromReturnedDelivery(a)));
    const { allocations, unapplied } = allocateCredit(
      openPayments.map((p) => outstandingAmountOf(p)),
      entry.debit_note_amount
    );
    openPayments.forEach((payment, index) => {
      const credit = allocations[index];
      if (!credit) return;
      Object.assign(payment, applyDebitNote(payment, credit, debitNoteNumber), { updated_at: new Date().toISOString() });
    });
    this.save(STORAGE_KEYS.PAYMENTS, this.payments);
    newReturn.credit_applied = subtractMoney(entry.debit_note_amount, unapplied);
    newReturn.credit_unapplied = unapplied;

    this.purchaseReturns = [newReturn, ...this.purchaseReturns];
    this.save(STORAGE_KEYS.RETURNS, this.purchaseReturns);

    // Reduce stock ledger: the same item match as a receipt uses, so what came in is what goes out
    entry.lines.forEach((line) => {
      const returned = line.item_name.toLowerCase();
      const stock = this.stockLedger.find((s) => {
        const held = s.item_name.toLowerCase();
        return countsReceipts(s) && s.site_id === entry.site_id && (held.includes(returned) || returned.includes(held));
      });
      if (stock) {
        stock.received_qty = Math.max(0, subtractQty(stock.received_qty, line.qty_returned));
        this.recomputeClosingStock(stock);
      }
    });
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);

    this.logAudit({
      entity_type: 'po',
      entity_id: id,
      action: 'PURCHASE_RETURN_RAISED',
      actor_id: entry.created_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Purchase Return ${newReturn.return_number} raised with Debit Note ${debitNoteNumber} for ₹${entry.debit_note_amount.toLocaleString('en-IN')}`,
    });

    // The debit note lowered what is owed: the invoice's paid status follows (Karan's review, 17 Dec)
    this.syncInvoiceSettlement(entry.po_id);
    // The Director, who approves what is paid, is told the bill came down, as with a vendor's credit note
    this.broadcastNotification({
      type: 'CREDIT_NOTE_RECORDED',
      title: `Goods returned on ${entry.po_number}`,
      message: `${actorName} sent goods back to ${entry.vendor_name} on ${entry.po_number}: debit note ${debitNoteNumber} for ${formatINR(entry.debit_note_amount)}${
        unapplied > 0 ? `, of which ${formatINR(unapplied)} is owed back by the vendor` : ''
      }.`,
      data: { po_id: entry.po_id },
      targetRoles: ['director'],
      actorId: entry.created_by_id,
    });
    this.notify();
    return newReturn;
  }

  public updatePurchaseReturnStatus(
    id: string,
    status: PurchaseReturn['status'],
    actorName: string,
    actorRole: UserRole
  ) {
    this.init();
    const ret = this.purchaseReturns.find((r) => r.id === id);
    if (ret) {
      const oldStatus = ret.status;
      ret.status = status;
      this.save(STORAGE_KEYS.RETURNS, this.purchaseReturns);

      this.logAudit({
        entity_type: 'po',
        entity_id: id,
        action: 'PURCHASE_RETURN_STATUS_CHANGED',
        from_status: oldStatus,
        to_status: status,
        actor_id: 'user-director',
        actor_name: actorName,
        actor_role: actorRole,
        comment: `Purchase Return status updated to ${status}`,
      });

      this.notify();
    }
  }

  // --- Vendors' credit notes (client 11 Dec, item 11) ---
  /** Every credit note, deleted ones too (they show as deleted on their bill). */
  public getCreditNotes(): VendorCreditNote[] {
    this.init();
    return this.creditNotes;
  }

  /** The most a new credit note on this bill can be: see creditNoteRoom. */
  public creditNoteRoomOf(payment: PaymentRecord): ReturnType<typeof creditNoteRoom> {
    this.init();
    const bills = payment.bill_group_id ? this.getBillGroupRows(payment.bill_group_id) : [payment];
    return creditNoteRoom(bills, this.creditNotes);
  }

  /**
   * A vendor's credit note against one of its bills: it takes effect at once (A4). It comes off what is left on the
   * bill, and anything beyond that the vendor owes back. For returned goods it replaces the return's debit note, so
   * only the difference counts. The Director is told.
   */
  public addVendorCreditNote(input: CreditNoteInput, actor: { id: string; name: string; role: UserRole }): VendorCreditNote {
    this.init();
    if (actor.role === 'site_engineer') throw new Error('Credit notes are uploaded by the purchase team.');
    const problem = creditNoteFormProblem(input, todayDateKey());
    if (problem) throw new Error(problem);
    const payment = this.payments.find((p) => p.id === input.paymentId);
    if (!payment || payment.chain_deleted || !((payment.bill_amount ?? 0) > 0)) {
      throw new Error("A credit note goes against a bill: log the vendor's invoice first.");
    }
    const number = input.number.trim();
    const taken = creditNoteNumberTaken(
      { credit_note_number: number, credit_note_date: input.date, vendor_id: payment.vendor_id, vendor_name: payment.vendor_name },
      this.creditNotes
    );
    if (taken) {
      throw new Error(
        `Credit note ${taken.credit_note_number} from ${payment.vendor_name} is already saved, on ${taken.bill_number || taken.po_number} (${formatDate(taken.credit_note_date)}).`
      );
    }
    const ret = input.reason === 'damaged' ? returnsForCreditNote(payment.po_id, this.purchaseReturns, this.creditNotes).find((r) => r.id === input.returnId) : undefined;
    if (input.reason === 'damaged' && !ret) throw new Error('That return is not on this PO, or another credit note already covers it.');
    const shortGrn =
      input.reason === 'short_supply' && input.shortGrnId
        ? shortReceiptsForCreditNote(payment.po_id, this.grns, this.creditNotes).find((g) => g.id === input.shortGrnId)
        : undefined;
    if (input.reason === 'short_supply' && input.shortGrnId && !shortGrn) {
      throw new Error('That short receipt is not on this PO, or another credit note already covers it.');
    }

    const amount = roundMoney(input.amount);
    const tooBig = creditNoteTooBig(amount, this.creditNoteRoomOf(payment));
    if (tooBig) throw new Error(tooBig);
    const effect = creditNoteEffect(amount, outstandingAmountOf(payment), ret?.debit_note_amount ?? 0);
    const now = new Date().toISOString();
    const note: VendorCreditNote = {
      id: `CN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      credit_note_number: number,
      credit_note_date: input.date,
      amount,
      reason: input.reason as VendorCreditNote['reason'],
      ...(input.reasonNote?.trim() ? { reason_note: input.reasonNote.trim() } : {}),
      file_url: input.fileUrl,
      payment_id: payment.id,
      ...(payment.bill_number || payment.invoice_number ? { bill_number: payment.bill_number || payment.invoice_number } : {}),
      po_id: payment.po_id,
      po_number: payment.po_number,
      ...(payment.vendor_id ? { vendor_id: payment.vendor_id } : {}),
      vendor_name: payment.vendor_name,
      site_id: payment.site_id,
      site_name: payment.site_name,
      ...(shortGrn ? { short_grn_id: shortGrn.id } : {}),
      ...(ret ? { return_id: ret.id, replaces_debit_note: ret.debit_note_amount } : {}),
      applied: effect.applied,
      owes_back: effect.owesBack,
      status: 'Active',
      created_by_id: actor.id,
      created_by_name: actor.name,
      created_at: now,
      updated_at: now,
    };
    Object.assign(payment, applyCreditNoteToPayment(payment, effect, note.id), { updated_at: now });
    this.save(STORAGE_KEYS.PAYMENTS, this.payments);
    this.creditNotes = [note, ...this.creditNotes];
    this.save(STORAGE_KEYS.CREDIT_NOTES, this.creditNotes);
    this.syncInvoiceSettlement(payment.po_id);

    const bill = note.bill_number ? `bill ${note.bill_number}` : `the bill on ${note.po_number}`;
    const effectText =
      effect.applied < 0
        ? `It is ${formatINR(-effect.net)} less than our debit note ${ret?.debit_note_number ?? ''}: the bill owes that much more.`
        : `${formatINR(effect.applied)} off the balance${effect.owesBack > 0 ? `; the vendor owes back ${formatINR(effect.owesBack)}` : ''}.`;
    this.logAudit({
      entity_type: 'payment',
      entity_id: payment.id,
      action: 'CREDIT_NOTE_RECORDED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} saved credit note ${number} from ${payment.vendor_name} for ${formatINR(amount)} (${creditNoteReasonLabel(note.reason)}) on ${bill}. ${effectText}`,
    });
    // The Director is told at once (A4), unless they saved it themselves
    if (actor.role !== 'director') {
      this.broadcastNotification({
        type: 'CREDIT_NOTE_RECORDED',
        title: `Credit note on ${note.po_number}`,
        message: `${actor.name} saved credit note ${number} from ${payment.vendor_name} for ${formatINR(amount)} (${creditNoteReasonLabel(note.reason)}) on ${bill}. ${effectText} You can delete it in Payments.`,
        data: { id: payment.id, po_id: payment.po_id },
        targetRoles: ['director'],
      });
    }
    this.notify();
    return note;
  }

  /** The Director deletes a credit note, with a reason (A4): its effect on the bill is undone, and the uploader told. */
  public deleteVendorCreditNote(id: string, reason: string, actor: { id: string; name: string; role: UserRole }): VendorCreditNote {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director deletes a credit note.');
    const why = reason.trim();
    if (!why) throw new Error('Give the reason for deleting the credit note.');
    const note = this.creditNotes.find((n) => n.id === id);
    if (!note || !isCreditNoteActive(note)) throw new Error('That credit note is not active.');
    const now = new Date().toISOString();
    const payment = this.payments.find((p) => p.id === note.payment_id);
    if (payment) {
      Object.assign(payment, applyCreditNoteToPayment(payment, { applied: note.applied, owesBack: note.owes_back }, note.id, true), { updated_at: now });
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);
      this.syncInvoiceSettlement(payment.po_id);
    }
    note.status = 'Deleted';
    note.removed_by_name = actor.name;
    note.removed_at = now;
    note.removed_reason = why;
    note.updated_at = now;
    this.save(STORAGE_KEYS.CREDIT_NOTES, this.creditNotes);
    this.logAudit({
      entity_type: 'payment',
      entity_id: note.payment_id,
      action: 'CREDIT_NOTE_DELETED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} deleted credit note ${note.credit_note_number} from ${note.vendor_name} (${formatINR(note.amount)}): ${why}`,
    });
    if (note.created_by_id !== actor.id) {
      this.broadcastNotification({
        type: 'CREDIT_NOTE_DELETED',
        title: `Credit note deleted: ${note.credit_note_number}`,
        message: `${actor.name} deleted credit note ${note.credit_note_number} from ${note.vendor_name} (${formatINR(note.amount)}) on ${note.po_number}: ${why}. The bill is owed as before it.`,
        data: { id: note.payment_id, po_id: note.po_id },
        targetUserIds: [note.created_by_id],
      });
    }
    this.notify();
    return note;
  }

  // --- PO Revisions & Edits ---
  public getPORevisions(poId?: string): PORevision[] {
    this.init();
    if (!poId) return this.poRevisions;
    return this.poRevisions.filter((r) => r.po_id === poId);
  }

  public editPO(
    poId: string,
    updatedPO: Partial<PurchaseOrder>,
    reason: string,
    actorId: string,
    actorName: string,
    actorRole: UserRole,
    reapprovalThresholdPct: number = DEFAULT_REAPPROVAL_THRESHOLD_PCT
  ): PurchaseOrder {
    this.init();
    const poIndex = this.pos.findIndex((p) => p.id === poId);
    if (poIndex === -1) throw new Error('PO not found');

    const oldPO = this.pos[poIndex];
    const revNo = (oldPO.revision_number || 0) + 1;

    // A revision never takes a line's rate or quantity, or the PO's value, to nothing (client 11 Dec, item 12a)
    if (updatedPO.items) {
      if (updatedPO.items.length === 0) throw new Error(`${oldPO.po_number} keeps at least one line.`);
      const lineProblem = poLinesProblem(updatedPO.items);
      if (lineProblem) throw new Error(lineProblem);
      // A line can be added; one taken off must have nothing received, sent or closed against it (item 12b)
      const keptIds = new Set(updatedPO.items.map((line) => line.id));
      const matrix = poDeliveryMatrix(oldPO, this.challans, this.grns);
      for (const line of oldPO.items.filter((l) => !keptIds.has(l.id))) {
        const removalProblem = lineRemovalProblem(line, matrix.find((row) => row.lineId === line.id));
        if (removalProblem) throw new Error(removalProblem);
      }
    }
    if (updatedPO.grand_total !== undefined && !(updatedPO.grand_total > 0)) {
      throw new Error(`A revision cannot take ${oldPO.po_number} to ₹0: enter each line's rate and quantity.`);
    }

    // A diesel PO already billed keeps to diesel: another material would need a GRN, and the PO was billed without one
    const wasDirectBill = this.isDirectBill(oldPO);
    if (wasDirectBill && updatedPO.items?.some((line) => !isDieselLine(line)) && this.invoices.some((inv) => inv.po_id === poId || inv.po_ids?.includes(poId))) {
      throw new Error(`${oldPO.po_number} is a diesel PO with an invoice on it: raise another PO for the other material.`);
    }

    // A changed delivery date is not before the PO's date (client 11 Dec, item 9); an older one left as it is stays
    if (updatedPO.delivery_date && updatedPO.delivery_date !== oldPO.delivery_date) {
      const deliveryProblem = deliveryDateProblem(updatedPO.delivery_date, poDateOf(oldPO));
      if (deliveryProblem) throw new Error(deliveryProblem);
    }

    // Challan required or not can change until it would mix the two ways of receiving (Karan, 19 Dec)
    const challanChanged =
      updatedPO.challan_required !== undefined && (updatedPO.challan_required !== false) !== (oldPO.challan_required !== false);
    if (challanChanged) {
      const challanProblem = this.challanRequiredChangeProblem(oldPO);
      if (challanProblem) throw new Error(challanProblem);
    }

    // Detect field changes for diff
    const changes: { field: string; old_value: unknown; new_value: unknown }[] = [];
    if (updatedPO.delivery_date !== undefined && (updatedPO.delivery_date || '') !== (oldPO.delivery_date || '')) {
      changes.push({ field: 'Delivery Date', old_value: oldPO.delivery_date || 'Not set', new_value: updatedPO.delivery_date || 'Not set' });
    }
    if (updatedPO.grand_total && updatedPO.grand_total !== oldPO.grand_total) {
      changes.push({ field: 'Grand Total', old_value: oldPO.grand_total, new_value: updatedPO.grand_total });
    }
    if (updatedPO.remarks && updatedPO.remarks !== oldPO.remarks) {
      changes.push({ field: 'Remarks', old_value: oldPO.remarks, new_value: updatedPO.remarks });
    }
    if (updatedPO.terms_and_conditions !== undefined && updatedPO.terms_and_conditions !== oldPO.terms_and_conditions) {
      changes.push({ field: 'Terms', old_value: oldPO.terms_and_conditions, new_value: updatedPO.terms_and_conditions });
    }
    if (challanChanged) {
      const text = (required: boolean | undefined) => (required === false ? 'Not required' : 'Required');
      changes.push({ field: 'Delivery challan', old_value: text(oldPO.challan_required), new_value: text(updatedPO.challan_required) });
    }
    if (updatedPO.billing_company_id !== undefined && updatedPO.billing_company_id !== oldPO.billing_company_id) {
      const company = billingCompanies(this.getAppSettings()).find((c) => c.id === updatedPO.billing_company_id);
      if (!company) throw new Error('Choose one of the companies in Settings.');
      updatedPO = { ...updatedPO, ...billingCompanyFields(company) };
      changes.push({ field: 'Bill to', old_value: oldPO.billing_company_name ?? 'Not chosen', new_value: company.name });
    }
    if (updatedPO.items) changes.push(...lineChanges(oldPO.items, updatedPO.items));
    if (updatedPO.charges !== undefined) {
      const before = chargesText(oldPO);
      const after = chargesText({ items: updatedPO.items ?? oldPO.items, charges: updatedPO.charges });
      if (before !== after) changes.push({ field: 'Freight & charges', old_value: before, new_value: after });
    }
    if (updatedPO.vehicle_number !== undefined) {
      const vehicleProblem = poVehicleNumberProblem({ items: updatedPO.items ?? oldPO.items, vehicle_number: updatedPO.vehicle_number });
      if (vehicleProblem) throw new Error(vehicleProblem);
      updatedPO = { ...updatedPO, vehicle_number: formatVehicleNumber(updatedPO.vehicle_number), ...this.dieselVehicleIdOf(updatedPO.vehicle_number) };
      if (updatedPO.vehicle_number !== (oldPO.vehicle_number ?? '')) {
        changes.push({ field: 'Vehicle', old_value: oldPO.vehicle_number || 'Not set', new_value: updatedPO.vehicle_number || 'Not set' });
      }
    }

    const previousTotal = oldPO.grand_total;
    const newTotal = updatedPO.grand_total || oldPO.grand_total;
    // Measure against the last Director-approved total so repeated small bumps cannot creep past the
    // threshold, and never clear a pending re-approval until the Director explicitly re-approves.
    const approvedBaseline = oldPO.approved_grand_total ?? oldPO.grand_total;
    const percentageIncrease =
      approvedBaseline > 0 ? ((newTotal - approvedBaseline) / approvedBaseline) * 100 : 0;
    // A store purchase still waiting for the Director is approved as it then is, so a change to it asks nothing more
    const requiresReapproval =
      !(isStorePurchase(oldPO) && oldPO.status === 'Pending Approval') &&
      (Boolean(oldPO.requires_director_reapproval) || percentageIncrease > reapprovalThresholdPct);

    const revision: PORevision = {
      id: `rev-${Date.now()}`,
      po_id: poId,
      po_number: oldPO.po_number,
      revision_number: revNo,
      revised_by_id: actorId,
      revised_by_name: actorName,
      revised_at: new Date().toISOString(),
      reason,
      changes_json: changes,
      previous_total: previousTotal,
      new_total: newTotal,
      required_reapproval: requiresReapproval,
      previous_items: oldPO.items,
      ...(oldPO.charges ? { previous_charges: oldPO.charges } : {}),
    };

    this.poRevisions = [revision, ...this.poRevisions];
    this.save(STORAGE_KEYS.REVISIONS, this.poRevisions);

    const mergedPO: PurchaseOrder = {
      ...oldPO,
      ...updatedPO,
      revision_number: revNo,
      revisions: [revision, ...(oldPO.revisions || [])],
      approved_grand_total: approvedBaseline,
      requires_director_reapproval: requiresReapproval,
      updated_at: new Date().toISOString(),
    };

    this.pos[poIndex] = mergedPO;
    this.save(STORAGE_KEYS.POS, this.pos);
    // A line added, or more ordered, on a PO already received reopens it for the rest (item 12b)
    if (updatedPO.items) this.refreshPOReceiptStatus(mergedPO);

    this.logAudit({
      entity_type: 'po',
      entity_id: poId,
      action: 'PO_REVISED',
      actor_id: actorId,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `PO ${oldPO.po_number} Rev.${revNo} saved: ${reason}. Total changed from ₹${previousTotal.toLocaleString('en-IN')} to ₹${newTotal.toLocaleString('en-IN')}${
        // The total is said above; the lines and other fields changed follow
        changes.some((c) => c.field !== 'Grand Total') ? `. ${changes.filter((c) => c.field !== 'Grand Total').map(changeText).join('; ')}` : ''
      }`,
    });

    // Whoever acts next changes with it: the site receives straight away, or the purchase team enters a challan
    if ((challanChanged || wasDirectBill !== this.isDirectBill(mergedPO)) && (mergedPO.status === 'Issued' || mergedPO.status === 'Partially Received')) this.notifyPOIssued(mergedPO);
    // A revision past the threshold holds the PO's payment until the Director re-approves it: the Director is asked
    if (requiresReapproval && !oldPO.requires_director_reapproval) {
      this.broadcastNotification({
        type: 'PO_SUBMITTED',
        title: `Re-approve PO: ${mergedPO.po_number}`,
        message: `${actorName} revised ${mergedPO.po_number} (${mergedPO.vendor_name}) to ${formatINR(newTotal)}, from ${formatINR(approvedBaseline)} approved: ${reason}. Its payment is held until you re-approve it.`,
        data: mergedPO,
        targetRoles: ['director'],
        actorId,
      });
    }

    this.notify();
    return mergedPO;
  }

  /**
   * Why a PO's "Challan Required / Not Required" can no longer change, or null. A challan on its way must be received or
   * rejected first, or its goods could be received twice; and once goods came in without a challan the rest do too,
   * as challans do not count what was received that way.
   */
  public challanRequiredChangeProblem(po: PurchaseOrder): string | null {
    this.init();
    if (po.is_inhouse_store) return 'An in-house store PO takes no challan.';
    if (this.isDirectBill(po)) return 'A diesel PO needs no challan or GRN: its invoice is uploaded straight against the PO.';
    if (po.status === 'Received' || po.status === 'Cancelled') return `This PO is ${po.status}.`;
    if (po.challan_required === false) {
      return this.grns.some((g) => g.po_id === po.id && !g.challan_id && !g.kept_from_challan_id)
        ? 'Material has already been received on this PO without a challan, so the rest is received the same way.'
        : null;
    }
    const onTheWay = this.challans.find((c) => (c.po_id === po.id || c.po_ids?.includes(po.id)) && c.status === 'Dispatched');
    return onTheWay ? `Challan ${onTheWay.challan_number} is on its way: receive or reject it first.` : null;
  }

  public reapproveRevisedPO(
    poId: string,
    directorName: string,
    comment?: string,
    actorRole: UserRole = 'director'
  ): PurchaseOrder | undefined {
    this.init();
    // The revision went past what the Director approved, so only the Director re-approves it
    if (actorRole !== 'director') throw new Error('Only the Director re-approves a revised PO.');
    const poIndex = this.pos.findIndex((p) => p.id === poId);
    if (poIndex === -1) return undefined;
    const wasHeld = Boolean(this.pos[poIndex].requires_director_reapproval);

    const updated: PurchaseOrder = {
      ...this.pos[poIndex],
      approved_grand_total: this.pos[poIndex].grand_total,
      requires_director_reapproval: false,
      updated_at: new Date().toISOString(),
    };
    this.pos[poIndex] = updated;
    this.save(STORAGE_KEYS.POS, this.pos);

    this.logAudit({
      entity_type: 'po',
      entity_id: poId,
      action: 'PO_REVISION_REAPPROVED',
      actor_id: 'user-director',
      actor_name: directorName,
      actor_role: 'director',
      comment: comment || `Revised PO ${updated.po_number} sanctioned by ${directorName} for payment clearance.`,
    });
    // The purchase team, who release its payment, are told it is free to pay
    if (wasHeld) {
      this.notifyPurchaseTeam(
        {
          type: 'PO_APPROVED',
          title: `PO re-approved: ${updated.po_number}`,
          message: `${directorName} re-approved the revised ${updated.po_number} at ${formatINR(updated.grand_total)}. Its payment can be released.`,
          data: updated,
        },
        this.purchaseHeadForPO(updated)
      );
    }

    this.notify();
    return updated;
  }

  // --- Final 5-Item Checklist & Overrides ---
  public getFinalChecklistStatus(poId: string): FinalChecklistStatus {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    const req = po ? this.requirements.find((r) => r.id === po.requirement_id) : undefined;
    const challans = this.challans.filter((c) => c.po_id === poId);
    const invoices = this.invoices.filter((i) => i.po_id === poId || i.po_ids?.includes(poId));
    const override = this.checklistOverrides[poId];

    // A PO the Director let through without a requirement, or bought for our own store, has none to wait for
    const hasRequirement = Boolean(req || po?.requirement_id || po?.without_requirement || (po && isStorePurchase(po)));
    const hasApproval = Boolean(req ? req.status !== 'Rejected' : true);
    const hasPO = Boolean(po && (po.status === 'Issued' || po.status === 'Partially Received' || po.status === 'Received'));
    const hasChallan = po?.challan_required === false || challans.length > 0 || Boolean(po && this.isDirectBill(po));
    // A bill entered on its payment row before invoice records existed counts as the invoice
    const hasInvoice = invoices.length > 0 || this.payments.some((p) => p.po_id === poId && (p.bill_amount || 0) > 0 && Boolean(p.invoice_number || p.bill_number));
    const isAllPassed = hasRequirement && hasApproval && hasPO && hasChallan && hasInvoice;

    return {
      po_id: poId,
      po_number: po?.po_number || poId,
      has_requirement: hasRequirement,
      has_approval: hasApproval,
      has_po: hasPO,
      has_challan: hasChallan,
      has_invoice: hasInvoice,
      // Never paid without the vendor's invoice, not even by the Director's override (Karan, 7 Dec voice note)
      is_all_passed: isAllPassed || (Boolean(override) && hasInvoice),
      is_director_override: Boolean(override),
      director_override_reason: override?.reason,
      director_override_by: override?.by,
      director_override_at: override?.at,
    };
  }

  public overrideFinalChecklist(poId: string, reason: string, directorName: string) {
    this.init();
    this.checklistOverrides[poId] = {
      reason,
      by: directorName,
      at: new Date().toISOString(),
    };

    this.logAudit({
      entity_type: 'payment',
      entity_id: poId,
      action: 'CHECKLIST_DIRECTOR_OVERRIDE',
      actor_id: 'user-director',
      actor_name: directorName,
      actor_role: 'director',
      comment: `Director Override authorized for PO ${poId}: ${reason}`,
    });
    // The purchase team, who release the payment, are told it no longer waits on the missing documents
    const po = this.pos.find((p) => p.id === poId);
    if (po) {
      this.notifyPurchaseTeam(
        {
          type: 'PAYMENT_APPROVED',
          title: `Checklist overridden: ${po.po_number}`,
          message: `${directorName} let ${po.po_number} go to payment without its full set of documents: ${reason}`,
          data: { po_id: po.id },
        },
        this.purchaseHeadForPO(po)
      );
    }

    this.notify();
  }

  // --- User Item Permissions ---
  public getUserItemPermissions(userId: string): UserItemPermission[] {
    this.init();
    return this.userItemPermissions.filter((p) => p.user_id === userId || p.user_id === 'all');
  }

  // --- User Accounts & Role-Based Registration Approval ---
  public getUsers(): UserProfile[] {
    this.init();
    return this.users;
  }

  public getPendingUsersForRole(reviewerRole: UserRole): UserProfile[] {
    this.init();
    const pending = this.users.filter((u) => u.account_status === 'Pending');
    if (reviewerRole === 'director') {
      return pending;
    }
    if (reviewerRole === 'purchase_head') {
      return pending.filter((u) => u.role === 'purchaser');
    }
    return [];
  }

  /**
   * A sign-up on this device's copy of the data, by the same rules as the server's /api/auth/register: every account
   * waits for approval, and the PIN is not kept in the record (the server holds it, hashed). The app itself signs
   * people up through the API; this keeps local flows and tests in step with it.
   */
  public registerUser(input: {
    name: string;
    phone: string;
    role: UserRole;
    pin: string;
    assigned_site_ids?: string[];
    assigned_materials?: string[];
    reports_to_head_id?: string;
    reports_to_head_name?: string;
    reports_to_head_ids?: string[];
    reports_to_head_names?: string[];
  }): UserProfile {
    this.init();
    const cleanPhone = input.phone.replace(/\D/g, '').slice(-10);
    const now = new Date().toISOString();
    const existing = this.users.find(
      (u) => u.phone.replace(/\D/g, '').slice(-10) === cleanPhone && u.role === input.role
    );
    if (existing) {
      if (existing.account_status === 'Rejected') {
        existing.name = input.name.trim();
        existing.phone = input.phone.trim();
        delete existing.pin;
        existing.account_status = 'Pending';
        existing.approved_by_name = undefined;
        existing.approved_at = undefined;
        existing.assigned_site_ids = input.assigned_site_ids;
        existing.site_id = input.assigned_site_ids?.[0];
        existing.assigned_materials = input.assigned_materials;
        existing.reports_to_head_id = input.reports_to_head_id;
        existing.reports_to_head_name = input.reports_to_head_name;
        existing.reports_to_head_ids = input.reports_to_head_ids;
        existing.reports_to_head_names = input.reports_to_head_names;
        existing.updated_at = now;
        this.save(STORAGE_KEYS.USERS, this.users);
        this.notify();
      }
      return existing;
    }

    const newUser: UserProfile = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      phone: input.phone.trim(),
      role: input.role,
      account_status: 'Pending',
      assigned_site_ids: input.assigned_site_ids,
      site_id: input.assigned_site_ids?.[0],
      assigned_materials: input.assigned_materials,
      reports_to_head_id: input.reports_to_head_id,
      reports_to_head_name: input.reports_to_head_name,
      reports_to_head_ids: input.reports_to_head_ids,
      reports_to_head_names: input.reports_to_head_names,
      updated_at: now,
    };

    this.users = [newUser, ...this.users];
    this.save(STORAGE_KEYS.USERS, this.users);

    if (newUser.account_status === 'Pending') {
      // The Director approves every account; a Purchase Associate can also be approved by their own head.
      const accountNote = {
        type: 'NEW_SITE_PROPOSAL' as const,
        title: `New Account Approval: ${newUser.name}`,
        message: `${newUser.name} (${newUser.phone}) registered as ${newUser.role}. Approval required.`,
        data: newUser,
      };
      if (this.directorIsTold('newAccount')) this.broadcastNotification({ ...accountNote, targetRoles: ['director'] });
      if (newUser.role === 'purchaser') {
        this.broadcastNotification({
          ...accountNote,
          targetRoles: ['purchase_head'],
          // Every head they asked to work under; all heads when none of those has an account
          targetNames: this.namesOfHeadsToTell(newUser),
        });
      }
    }

    this.notify();
    return newUser;
  }

  public approveUser(
    userId: string,
    approverName: string,
    approverRole: UserRole
  ): UserProfile | undefined {
    this.init();
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;

    if ((user.role === 'site_engineer' || user.role === 'purchase_head') && approverRole !== 'director') {
      throw new Error('Only Director can approve Site Engineer or Purchase Head accounts.');
    }
    if (user.role === 'purchaser' && approverRole !== 'director' && approverRole !== 'purchase_head') {
      throw new Error('Only Admin (Director) or Purchase Head can approve Purchase Associate accounts.');
    }

    user.account_status = 'Approved';
    user.approved_by_name = approverName;
    user.approved_at = new Date().toISOString();
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.notify();
    return user;
  }

  public rejectUser(
    userId: string,
    approverName: string,
    approverRole: UserRole
  ): UserProfile | undefined {
    this.init();
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;

    if ((user.role === 'site_engineer' || user.role === 'purchase_head') && approverRole !== 'director') {
      throw new Error('Only Director can reject Site Engineer or Purchase Head accounts.');
    }
    if (user.role === 'purchaser' && approverRole !== 'director' && approverRole !== 'purchase_head') {
      throw new Error('Only Admin (Director) or Purchase Head can reject Purchase Associate accounts.');
    }

    user.account_status = 'Rejected';
    user.approved_by_name = approverName;
    user.approved_at = new Date().toISOString();
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.notify();
    return user;
  }

  public updateUserRole(
    userId: string,
    newRole: UserRole,
    actorName: string,
    actorRole: UserRole
  ): UserProfile | undefined {
    this.init();
    if (actorRole !== 'director') {
      throw new Error('Only Admin (Director) can change user roles.');
    }
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;

    user.role = newRole;
    user.approved_by_name = actorName;
    user.approved_at = new Date().toISOString();
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.notify();
    return user;
  }

  /**
   * The Director sets a purchase person's item heads (Changes.pdf point 7): the materials the PO form offers for them,
   * before their Miscellaneous. An empty list goes back to the client's sheet.
   */
  public setItemHeads(userId: string, heads: string[], actor: Pick<UserProfile, 'id' | 'name' | 'role'>): UserProfile {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director sets item heads.');
    const user = this.users.find((u) => u.id === userId);
    if (!user || user.role !== 'purchase_head') throw new Error('Item heads are set for a Purchase Head.');
    const saved = headsToSave(heads);
    const before = itemHeadsOf(user);
    user.assigned_materials = saved;
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.logAudit({
      entity_type: 'user',
      entity_id: user.id,
      action: 'ITEM_HEADS_SET',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Item heads of ${user.name}: ${itemHeadsOf(user).join(', ') || 'none'}${
        saved.length === 0 ? " (the client's sheet)" : ''
      } (were ${before.join(', ') || 'none'}).`,
    });
    this.notify();
    return user;
  }

  /**
   * The Director sets which Purchase Heads an associate works under: one, several or none (Sunny, 29 Dec). The
   * associate then sees, orders and is told about the work of each of them.
   */
  public setPurchaseHeads(userId: string, headIds: string[], actor: Pick<UserProfile, 'id' | 'name' | 'role'>): UserProfile {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director sets who an associate works under.');
    const user = this.users.find((u) => u.id === userId);
    if (!user || user.role !== 'purchaser') throw new Error('Purchase Heads are set for a Purchase Associate.');
    const persons = purchasePersons(this.users);
    const heads = [...new Set(headIds)].map((id) => persons.find((p) => p.id === id));
    if (heads.some((h) => !h)) throw new Error('One of these Purchase Heads no longer has an account. Close this and open it again.');
    const before = headNamesOf(user);
    Object.assign(user, linkToHeads(heads as UserProfile[]), { updated_at: new Date().toISOString() });
    this.save(STORAGE_KEYS.USERS, this.users);
    this.logAudit({
      entity_type: 'user',
      entity_id: user.id,
      action: 'PURCHASE_HEADS_SET',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${user.name} works under: ${headNamesOf(user).join(', ') || 'nobody in particular'} (was ${before.join(', ') || 'nobody in particular'}).`,
    });
    this.notify();
    return user;
  }

  /** Bank details and phone numbers kept from an Auditor login (Sunny, 25 Dec): the server stops sending them. */
  public setHiddenDetails(userId: string, hide: { bank: boolean; phones: boolean }, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): UserProfile {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director hides details from a login.');
    const user = this.users.find((u) => u.id === userId);
    if (!user || user.role !== 'explorer') throw new Error('Details are hidden from an Auditor login only.');
    user.hide_bank = hide.bank;
    user.hide_phones = hide.phones;
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.logAudit({
      entity_type: 'user',
      entity_id: user.id,
      action: 'HIDDEN_DETAILS_SET',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Hidden from ${user.name}: ${[hide.bank ? 'bank details' : '', hide.phones ? 'phone numbers' : ''].filter(Boolean).join(' and ') || 'nothing'}.`,
    });
    this.notify();
    return user;
  }

  /**
   * The Director's Transport Department settings (decision B), for every account at once: who is in T.D, which T.D
   * accounts may issue from Head Office stock (off by default; any account, for a store like Piyush Sir's), who approves T.D's own
   * requirements, and who may enter opening stock. Each change is in the audit log; old records keep their names.
   */
  public setTransportSettings(
    changes: Array<{ userId: string } & TDFlags>,
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): UserProfile[] {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director sets who is in the Transport Department.');
    const now = new Date().toISOString();
    const changed: UserProfile[] = [];
    const describe = (f: TDFlags) =>
      [
        f.transport_department ? (f.may_issue_from_stock ? 'in T.D, issues from stock' : 'in T.D') : f.may_issue_from_stock ? 'issues from stock' : '',
        f.approves_td_requirements ? "approves T.D's requirements" : '',
        f.may_enter_opening_stock ? 'enters opening stock' : '',
        f.full_rights ? 'full rights A to Z' : '',
        f.mess_store ? 'keeps the mess store' : '',
      ].filter(Boolean).join(', ') || 'none';
    for (const change of changes) {
      const user = this.users.find((u) => u.id === change.userId);
      if (!user || !takesTDSettings(user)) continue;
      const inTD = Boolean(change.transport_department);
      const next: TDFlags = {
        transport_department: inTD,
        // Not only T.D: Piyush Sir's store issues from stock too (client 14 Dec)
        may_issue_from_stock: Boolean(change.may_issue_from_stock),
        approves_td_requirements: Boolean(change.approves_td_requirements),
        may_enter_opening_stock: Boolean(change.may_enter_opening_stock),
        full_rights: Boolean(change.full_rights),
        // One store each: T.D's comes first
        mess_store: Boolean(change.mess_store) && !inTD,
      };
      const before: TDFlags = {
        transport_department: Boolean(user.transport_department),
        may_issue_from_stock: Boolean(user.may_issue_from_stock),
        approves_td_requirements: Boolean(user.approves_td_requirements),
        may_enter_opening_stock: Boolean(user.may_enter_opening_stock),
        full_rights: Boolean(user.full_rights),
        mess_store: Boolean(user.mess_store),
      };
      if ((Object.keys(next) as (keyof TDFlags)[]).every((k) => next[k] === before[k])) continue;
      Object.assign(user, next, { updated_at: now });
      changed.push(user);
      this.logAudit({
        entity_type: 'user',
        entity_id: user.id,
        action: 'TRANSPORT_SETTINGS_SET',
        actor_id: actor.id,
        actor_name: actor.name,
        actor_role: actor.role,
        comment: `Transport Department settings of ${user.name}: ${describe(next)} (were ${describe(before)}).`,
      });
    }
    if (changed.length > 0) {
      this.save(STORAGE_KEYS.USERS, this.users);
      this.notify();
    }
    return changed;
  }

  /**
   * The purchase person a requirement's PO is for: the person the site picked, else the Purchase Head account that
   * heads its material on the client's sheet. Undefined when neither has an active account.
   */
  // --- Head Office stock (Changes.pdf point 9) ---

  /** What Head Office holds, from its receipts, the in-house store and the challans sent out of it, A to Z. */
  /** Head Office stock as last worked out: dropped at every save and change, and when any record list is replaced. */
  private headOfficeCache?: { inputs: unknown[]; items: HeadOfficeItem[] };

  /**
   * Head Office stock, worked out from the records (see head-office-stock). Kept until the next change, so a screen
   * asking for it many times (a challan's lines, the Stock page) does not work out thousands of items each time.
   */
  public getHeadOfficeStock(): HeadOfficeItem[] {
    this.init();
    const inputs = [this.sites, this.grns, this.pos, this.challans, this.stockLedger, this.appSettings];
    const cached = this.headOfficeCache;
    if (cached && cached.inputs.every((v, i) => v === inputs[i])) return cached.items;
    const items = this.workOutHeadOfficeStock();
    this.headOfficeCache = { inputs, items };
    return items;
  }

  private workOutHeadOfficeStock(): HeadOfficeItem[] {
    return headOfficeStock({
      sites: this.sites,
      grns: this.grns,
      pos: this.pos,
      challans: this.challans,
      stock: this.stockLedger,
      aliases: this.stockAliases(),
    });
  }

  /** The Director's merges of Head Office stock items (alias key → the item's key). */
  public stockAliases(): Record<string, string> {
    return this.getAppSettings().stock_item_aliases ?? {};
  }

  /**
   * The Director merges two Head Office stock items that are one (T.D note): what was recorded under `fromName` counts
   * as `intoName` from now on, its movements included. Nothing is rewritten; "Separate" undoes it.
   */
  public mergeStockItems(fromName: string, intoName: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): AppSettings {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director merges stock items.');
    const aliases = this.stockAliases();
    const fromKey = mergedItemKey(fromName, aliases);
    const intoKey = mergedItemKey(intoName, aliases);
    if (!fromKey || !intoKey) throw new Error('Choose the two items to merge.');
    if (fromKey === intoKey) throw new Error(`${fromName} and ${intoName} are already one item.`);
    // Whatever pointed at the merged item now points at the item it joins, so no chain is left behind
    const next = Object.fromEntries(Object.entries(aliases).map(([k, v]) => [k, v === fromKey ? intoKey : v]));
    next[fromKey] = intoKey;
    const updated = this.changeAppSettings({ stock_item_aliases: next }, actor);
    this.logAudit({
      entity_type: 'site',
      entity_id: HEAD_OFFICE_SITE_ID,
      action: 'STOCK_ITEMS_MERGED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Head Office stock: ${fromName.trim()} merged into ${intoName.trim()}.`,
    });
    return updated;
  }

  /** Undoes a merge: the name merged in counts as its own item again. The Director's. */
  public separateStockItem(aliasKey: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): AppSettings {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director separates stock items.');
    const aliases = this.stockAliases();
    const into = aliases[aliasKey];
    if (!into) throw new Error(`${aliasKey} is not merged into another item.`);
    const next = { ...aliases };
    delete next[aliasKey];
    const updated = this.changeAppSettings({ stock_item_aliases: next }, actor);
    this.logAudit({
      entity_type: 'site',
      entity_id: HEAD_OFFICE_SITE_ID,
      action: 'STOCK_ITEMS_SEPARATED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Head Office stock: ${aliasKey} separated from ${into} again.`,
    });
    return updated;
  }

  /** A PO for T.D: for a requirement T.D serves, or sent to the Transport Department. */
  public isTDPO(po: Pick<PurchaseOrder, 'requirement_id' | 'purchase_person_id' | 'site_id'> & Partial<Pick<PurchaseOrder, 'stock_store'>>): boolean {
    this.init();
    // Bought for our own store: the store picked says whose it is, not who raised it
    if (isStorePurchase(po)) return po.stock_store === 'T.D';
    if (po.purchase_person_id === TD_PERSON.id) return true;
    const req = this.requirements.find((r) => r.id === po.requirement_id);
    return Boolean(req && this.isForTD(req));
  }

  /**
   * T.D case 2: a challan on a T.D PO received more from the vendor than it sent on to the site. The difference goes
   * into Head Office stock as a receipt against the PO, so the vendor is paid for everything supplied, while the
   * site's own GRN stays at the challan quantity.
   */
  private keepChallanBalance(
    challan: Challan,
    po: PurchaseOrder,
    /** What of a line is kept: on a T.D PO all that was not sent on, on any other only the extra over the requirement. */
    keptOf: (line: ChallanLine) => number,
    actorName: string,
    actorRole: UserRole
  ): GoodsReceiptNote[] {
    const hoIds = headOfficeSiteIds(this.sites);
    const store = this.sites.find((s) => hoIds.has(s.id) && !isTDOwnRequirement({ site_id: s.id }, this.sites)) ?? this.sites.find((s) => hoIds.has(s.id));
    const kept: GoodsReceiptNote[] = [];
    // Kept only once the challan is saved: until then nobody may count, issue or pay for it (13 Dec)
    const waitsFor: WaitsFor = { collection: STORAGE_KEYS.CHALLANS, id: challan.id };
    for (const line of challan.lines) {
      const balance = keptOf(line);
      if (!(balance > 0)) continue;
      const poLine = po.items.find((it) => it.id === line.po_line_id) ?? findPOLine(po.items, line.item_name);
      const matrix = poDeliveryMatrix(po, this.challans, this.grns).find((row) => row.lineId === poLine?.id);
      const ordered = poLine?.quantity ?? line.qty_required_po;
      const receivedBefore = matrix?.received ?? 0;
      kept.push(
        this.createGRN(
          {
            po_id: po.id,
            po_number: po.po_number,
            requirement_id: po.requirement_id,
            site_id: store?.id ?? HEAD_OFFICE_SITE_ID,
            site_name: store?.name ?? 'Head Office',
            item_name: line.item_name,
            unit: poLine?.unit ?? 'Nos',
            lot_number: this.grns.filter((g) => g.po_id === po.id && (poLine && g.po_line_id ? g.po_line_id === poLine.id : g.item_name === line.item_name)).length + 1,
            kept_from_challan_id: challan.id,
            waits_for: waitsFor,
            ...(poLine ? { po_line_id: poLine.id } : {}),
            vehicle_number: challan.vehicle_number,
            qty_ordered: ordered,
            qty_received: balance,
            cumulative_received_so_far: sumQty([receivedBefore, balance]),
            balance_remaining: subtractQty(ordered, sumQty([receivedBefore, balance])),
            discrepancy_flag: 'exact',
            discrepancy_notes:
              line.qty_kept_store !== undefined
                ? `Extra goods on challan ${challan.challan_number}: ${formatQty(balance)} bought over the requirement of ${formatQty(line.qty_requirement ?? 0)}, put into the store's stock.`
                : `Kept in Head Office stock from challan ${challan.challan_number}: ${formatQty(line.qty_received_shop)} came from the vendor, ${formatQty(
                    line.qty_sent_site
                  )} went on to ${challan.site_to_name}.`,
            attachments: {},
            attachment_timestamps: {},
            receipt_proof: 'none',
            no_photo_reason: `Balance of challan ${challan.challan_number}, kept at Head Office`,
            received_by_name: actorName,
            received_by_id: challan.created_by_id,
            site_validation_status: 'Validated',
            validated_by_name: actorName,
            validated_at: new Date().toISOString(),
          },
          actorName,
          actorRole
        )
      );
    }
    if (kept.length > 0) {
      this.logAudit({
        entity_type: 'grn',
        entity_id: challan.id,
        action: 'KEPT_IN_STOCK',
        actor_id: challan.created_by_id,
        actor_name: actorName,
        actor_role: actorRole,
        comment: `Challan ${challan.challan_number} on ${po.po_number}: ${kept.map((g) => `${formatQty(g.qty_received)} ${g.unit} ${g.item_name}`).join(', ')} kept in Head Office stock.`,
        waits_for: waitsFor,
      });
      this.notifyInvoiceDue(
        po,
        `${kept.map((g) => `${formatQty(g.qty_received)} ${g.unit} ${g.item_name}`).join(', ')} kept in Head Office stock from challan ${challan.challan_number}.`,
        this.purchaseHeadForPO(po),
        waitsFor
      );
    }
    return kept;
  }

  /**
   * Whether a challan of this PO puts goods bought over the requirement into the store's stock: a vendor's delivery to
   * a site. Not a T.D PO (it keeps everything not sent on), nor goods that come from, or go to, our own store.
   */
  public sendsExtraToStore(po: PurchaseOrder, challan: Pick<Challan, 'site_from_id' | 'site_from_name' | 'vendor_id' | 'site_to_id' | 'stock_issue'>): boolean {
    const hoIds = headOfficeSiteIds(this.sites);
    return !po.is_inhouse_store && !challan.stock_issue && !this.isTDPO(po) && !hoIds.has(challan.site_to_id) && !isHeadOfficeChallan(challan, hoIds);
  }

  /**
   * T.D receives into Head Office stock what is left on a T.D PO (case 2, still open with the client: the vendor
   * delivered to the site and the excess came to stock). Up to what is still to arrive on each line; the vendor is
   * paid for it like any receipt.
   */
  public receiveIntoStock(
    poId: string,
    input: { lines: { line_id: string; qty_received: number }[]; remarks?: string },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): GoodsReceiptNote[] {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('Purchase order not found.');
    const account = this.users.find((u) => u.id === actor.id) ?? actor;
    if (!this.mayReceiveIntoStock(po, account)) {
      throw new Error(
        isStorePurchase(po)
          ? `Only the Director, or whoever keeps the ${storeNameOf(po)}, receives this PO.`
          : this.isTDPO(po)
          ? 'The Transport Department, or the Director, receives into Head Office stock.'
          : 'Only the Director, or an account that issues from stock, receives this PO into Head Office stock.'
      );
    }
    if (po.status !== 'Issued' && po.status !== 'Partially Received') {
      throw new Error(po.status === 'Received' ? 'Everything on this PO has already been received.' : `This PO is ${po.status}.`);
    }
    this.assertTakesReceipt(po);
    const lines = this.getDirectReceiptLines(po.id);
    const wanted = input.lines.filter((l) => l.qty_received > 0);
    if (wanted.length === 0) throw new Error('Enter the quantity that came into stock.');
    const hoIds = headOfficeSiteIds(this.sites);
    const into = isStorePurchase(po) ? `the ${storeNameOf(po)}` : 'Head Office stock';
    const store = (isStorePurchase(po) ? siteOfStore(po.stock_store!, this.sites) : undefined) ?? this.sites.find((s) => hoIds.has(s.id) && !isTDOwnRequirement({ site_id: s.id }, this.sites)) ?? this.sites.find((s) => hoIds.has(s.id));
    const grns: GoodsReceiptNote[] = [];
    for (const want of wanted) {
      const line = lines.find((l) => l.lineId === want.line_id);
      if (!line) throw new Error('That line is not on this PO.');
      if (roundQty(want.qty_received) !== want.qty_received) throw new Error(`${line.itemName}: the quantity can have up to 3 decimals.`);
      if (want.qty_received > line.toReceive + 1e-9) {
        throw new Error(`${line.itemName}: only ${formatQty(line.toReceive)} ${line.unit} is still to arrive on ${po.po_number}.`);
      }
      grns.push(
        this.createGRN(
          {
            po_id: po.id,
            po_number: po.po_number,
            requirement_id: po.requirement_id,
            site_id: store?.id ?? HEAD_OFFICE_SITE_ID,
            site_name: store?.name ?? 'Head Office',
            item_name: line.itemName,
            po_line_id: line.lineId,
            unit: line.unit,
            lot_number: this.grns.filter((g) => g.po_id === po.id && (g.po_line_id ? g.po_line_id === line.lineId : g.item_name === line.itemName)).length + 1,
            vehicle_number: 'Not recorded',
            qty_ordered: line.ordered,
            qty_received: want.qty_received,
            cumulative_received_so_far: sumQty([line.received, want.qty_received]),
            balance_remaining: subtractQty(line.ordered, sumQty([line.received, want.qty_received])),
            discrepancy_flag: 'exact',
            discrepancy_notes: `Received into ${into} against ${po.po_number}.`,
            attachments: {},
            attachment_timestamps: {},
            receipt_proof: 'none',
            no_photo_reason: `Received into ${into} by ${this.isTDPO(po) ? 'the Transport Department' : actor.name}`,
            remarks: input.remarks,
            received_by_name: actor.name,
            received_by_id: actor.id,
            site_validation_status: 'Validated',
            validated_by_name: actor.name,
            validated_at: new Date().toISOString(),
          },
          actor.name,
          actor.role
        )
      );
    }
    this.logAudit({
      entity_type: 'grn',
      entity_id: po.id,
      action: 'RECEIVED_INTO_STOCK',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${grns.map((g) => `${formatQty(g.qty_received)} ${g.unit} ${g.item_name}`).join(', ')} of ${po.po_number} received into ${into}.`,
    });
    this.notifyInvoiceDue(po, `${grns.map((g) => `${formatQty(g.qty_received)} ${g.unit} ${g.item_name}`).join(', ')} received into ${into} by ${actor.name}.`, this.purchaseHeadForPO(po));
    this.notify();
    return grns;
  }

  /**
   * Who may receive a PO into Head Office stock: the Director; T.D for a T.D PO (case 2); and, for any other PO, an
   * account that issues from stock, such as Piyush's in-house store, when the PO delivers to Head Office (Karan, 17 Dec).
   */
  public mayReceiveIntoStock(
    po: Pick<PurchaseOrder, 'requirement_id' | 'purchase_person_id' | 'site_id'>,
    account: Pick<UserProfile, 'id' | 'role'> & Partial<UserProfile>
  ): boolean {
    if (account.role === 'director') return true;
    const forStore = (po as Partial<PurchaseOrder>).stock_store;
    if (forStore) return keepsStore(account as UserProfile, forStore);
    if (this.isTDPO(po)) return isTransportAccount(account as UserProfile);
    // Only a PO delivering to a Head Office site (the in-house stores), so a site's own PO is not taken into stock
    if (!mayIssueFromStock(account as UserProfile) || !headOfficeSiteIds(this.sites).has(po.site_id)) return false;
    // Each store receives its own (Sunny, 23 Dec): mess items for the mess, the rest for the main store
    const full = po as Partial<PurchaseOrder>;
    const isMess = [full.material, ...(full.items ?? []).map((l) => l.category)].some((c) => /\bmess\b/i.test(c ?? ''));
    return storeOfAccount(account) === (isMess ? 'Mess' : 'Main');
  }

  /** Whether T.D serves this requirement: sent to the Transport Department or a T.D account, or T.D's own. */
  public isForTD(req: Pick<SiteRequirement, 'site_id' | 'purchase_person_id'>): boolean {
    this.init();
    return isTDRequirement(req, this.users, this.sites);
  }

  /** How far a requirement has been served, from stock and on POs (T.D case 3). */
  public getServing(req: SiteRequirement): Serving {
    this.init();
    return requirementServing(req, { challans: this.challans, pos: this.pos }, this.stockAliases());
  }

  /** Whether an approved requirement is still waiting for a PO: for T.D, until it is served (cases 1–3). */
  public awaitsOrder(req: SiteRequirement): boolean {
    this.init();
    return awaitsOrder(req, this.isForTD(req), { challans: this.challans, pos: this.pos }, this.stockAliases());
  }

  /**
   * T.D issues a requirement from Head Office stock (case 1): a challan from Head Office (H.O.) with no PO, recording
   * that the Transport Department issued it. Stock falls as it is saved; the site receives it with a GRN, and nothing
   * goes to Payments, Creditors or the invoice list. It moves quantities only: no rate, nothing on any site's spend
   * (client 11 Dec, item 2.1, which took back "Charge to site").
   */
  // --- Fleet (client 15 Dec, item 3) ---
  /**
   * The fleet vehicle a diesel PO is for. Once the fleet list has vehicles, the number must be one of them; before
   * that the typed number stands alone, as it did.
   */
  private dieselVehicleIdOf(number: string | undefined): { vehicle_id?: string } {
    if (!number?.trim()) return { vehicle_id: undefined };
    const fleet = this.vehicles.filter((v) => !v.deleted_at && v.active);
    if (fleet.length === 0) return {};
    const vehicle = fleet.find((v) => vehicleKey(v.number) === vehicleKey(number));
    if (!vehicle) throw new Error(`${vehicleKey(number) || 'That vehicle'} is not in the fleet list. Pick the vehicle from the list, or add it with "+ Add vehicle".`);
    return { vehicle_id: vehicle.id };
  }

  /** The fleet list, A to Z by number; with active=true only vehicles offered in pick lists. */
  public getVehicles(opts: { activeOnly?: boolean } = {}): Vehicle[] {
    this.init();
    return this.vehicles
      .filter((v) => !v.deleted_at && (!opts.activeOnly || v.active))
      .sort((a, b) => a.number.localeCompare(b.number));
  }

  public getVehicleById(id: string): Vehicle | undefined {
    this.init();
    return this.vehicles.find((v) => v.id === id && !v.deleted_at);
  }

  private newVehicleId(): string {
    const used = new Set(this.vehicles.map((v) => v.id));
    const stamp = Date.now();
    let id = `VEH-${stamp}`;
    for (let n = 1; used.has(id); n++) id = `VEH-${stamp}-${n}`;
    return id;
  }

  /**
   * Adds a vehicle. The Director adds to the list; a T.D account adds one only while issuing ("+ Add vehicle"), and
   * it is marked for the Director to check. A number already in the list is refused.
   */
  public addVehicle(
    input: { number: string; type?: string; siteId?: string; fromIssue?: boolean },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): Vehicle {
    this.init();
    const account = this.users.find((u) => u.id === actor.id) ?? actor;
    const isDirector = actor.role === 'director';
    if (!isDirector && !(isTransportAccount(account) && input.fromIssue)) throw new Error('Only the Director or the Transport Department adds a vehicle.');
    const problem = fleetNumberProblem(input.number);
    if (problem) throw new Error(problem);
    const number = vehicleKey(input.number);
    const same = this.vehicles.find((v) => !v.deleted_at && vehicleKey(v.number) === number);
    if (same) throw new Error(`${number} is already in the fleet list.`);
    const site = input.siteId ? this.sites.find((x) => x.id === input.siteId) : undefined;
    const now = new Date().toISOString();
    const vehicle: Vehicle = {
      id: this.newVehicleId(),
      number,
      ...(input.type?.trim() ? { type: input.type.trim() } : {}),
      ...(site ? { site_id: site.id, site_name: site.name } : {}),
      active: true,
      ...(!isDirector ? { added_from_issue: true } : {}),
      created_by_id: actor.id,
      created_by_name: actor.name,
      created_at: now,
      updated_at: now,
    };
    this.vehicles = [...this.vehicles, vehicle];
    this.save(STORAGE_KEYS.VEHICLES, this.vehicles);
    this.logAudit({
      entity_type: 'vehicle',
      entity_id: vehicle.id,
      action: 'VEHICLE_ADDED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${number} added to the fleet${vehicle.type ? ` (${vehicle.type})` : ''}${vehicle.added_from_issue ? ' from an issue, for the Director to check' : ''}`,
    });
    this.notify();
    return vehicle;
  }

  /** The Director edits a vehicle's type, site or whether it is offered; marking it checked clears "added from an issue". */
  public updateVehicle(
    id: string,
    change: { type?: string; siteId?: string | null; active?: boolean; checked?: boolean },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): Vehicle {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director edits the fleet list.');
    const vehicle = this.vehicles.find((v) => v.id === id && !v.deleted_at);
    if (!vehicle) throw new Error('Vehicle not found.');
    if (change.type !== undefined) vehicle.type = change.type.trim() || undefined;
    if (change.siteId !== undefined) {
      const site = change.siteId ? this.sites.find((x) => x.id === change.siteId) : undefined;
      vehicle.site_id = site?.id;
      vehicle.site_name = site?.name;
    }
    if (change.active !== undefined) vehicle.active = change.active;
    if (change.checked) delete vehicle.added_from_issue;
    vehicle.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.VEHICLES, this.vehicles);
    this.notify();
    return vehicle;
  }

  public previewFleetImport(text: string): FleetImportPreview {
    this.init();
    return previewFleetImport(text, this.vehicles);
  }

  /** Imports the fleet file (Director only): new numbers are added, numbers already in the list are updated. */
  public importFleet(preview: FleetImportPreview, actor: Pick<UserProfile, 'id' | 'name' | 'role'>, fileName = ''): { added: number; updated: number } {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director imports the fleet list.');
    const siteOf = (name?: string) => {
      const key = (name ?? '').trim().toLowerCase();
      return key ? this.sites.find((x) => x.name.trim().toLowerCase() === key || (x.code ?? '').trim().toLowerCase() === key) : undefined;
    };
    const now = new Date().toISOString();
    const taken = new Set(this.vehicles.filter((v) => !v.deleted_at).map((v) => vehicleKey(v.number)));
    const added: Vehicle[] = [];
    preview.added.forEach((row, i) => {
      if (taken.has(row.number)) return;
      taken.add(row.number);
      const site = siteOf(row.site);
      added.push({
        id: `VEH-${Date.now()}-${i + 1}`,
        number: row.number,
        ...(row.type ? { type: row.type } : {}),
        ...(site ? { site_id: site.id, site_name: site.name } : row.site ? { site_name: row.site } : {}),
        active: true,
        created_by_id: actor.id,
        created_by_name: actor.name,
        created_at: now,
        updated_at: now,
      });
    });
    let updated = 0;
    for (const { row, existing } of preview.updated) {
      const vehicle = this.vehicles.find((v) => v.id === existing.id);
      if (!vehicle) continue;
      const site = siteOf(row.site);
      if (row.type) vehicle.type = row.type;
      if (row.site) {
        vehicle.site_id = site?.id;
        vehicle.site_name = site?.name ?? row.site;
      }
      vehicle.updated_at = now;
      updated++;
    }
    this.vehicles = [...this.vehicles, ...added];
    this.save(STORAGE_KEYS.VEHICLES, this.vehicles);
    this.logAudit({
      entity_type: 'vehicle',
      entity_id: added[0]?.id ?? 'fleet',
      action: 'FLEET_IMPORTED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Fleet list imported${fileName ? ` from ${fileName}` : ''}: ${added.length} added, ${updated} updated`,
    });
    this.notify();
    return { added: added.length, updated };
  }

  /** The signed-in Auditor login's saved views, A to Z (Sunny, 25 Dec). */
  public getViews(userId: string): SavedView[] {
    this.init();
    return this.views.filter((v) => v.user_id === userId && !v.follow && !v.mark && !v.deleted_at).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Saves a view, or changes one; a name already used is that view, saved again. */
  public saveView(userId: string, input: Pick<SavedView, 'name' | 'spec'> & Partial<Pick<SavedView, 'id' | 'board'>>): SavedView {
    this.init();
    const name = input.name.trim().slice(0, 60);
    if (!name) throw new Error('Give the view a name.');
    const mine = this.getViews(userId);
    const held = mine.find((v) => v.id === input.id) ?? mine.find((v) => v.name.toLowerCase() === name.toLowerCase());
    const now = new Date().toISOString();
    const view: SavedView = { id: held?.id ?? `VIEW-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, user_id: userId, created_at: held?.created_at ?? now, board: held?.board, ...input, name, updated_at: now };
    view.id = held?.id ?? view.id;
    this.views = [...this.views.filter((v) => v.id !== view.id), view];
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
    return view;
  }

  public deleteView(userId: string, id: string): void {
    this.init();
    const now = new Date().toISOString();
    this.views = this.views.map((v) => (v.id === id && v.user_id === userId ? { ...v, deleted_at: now, updated_at: now } : v));
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
  }

  /** Views other logins share with this one: to open and copy, not to change. */
  public getSharedViews(userId: string): SavedView[] {
    this.init();
    return this.views.filter((v) => v.user_id !== userId && !v.follow && !v.mark && !v.deleted_at && v.shared_with?.includes(userId)).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Who else may open one of the login's own views. Whoever is left out loses it at their next sync. */
  public shareView(owner: Pick<UserProfile, 'id' | 'name'>, id: string, withIds: readonly string[]): void {
    this.init();
    const now = new Date().toISOString();
    this.views = this.views.map((v) => {
      if (v.id !== id || v.user_id !== owner.id) return v;
      const shared_with = [...new Set(withIds)].filter((u) => u !== owner.id);
      const shared_before = [...new Set([...(v.shared_before ?? []), ...(v.shared_with ?? [])])].filter((u) => !shared_with.includes(u));
      return { ...v, shared_with, shared_before, owner_name: owner.name, updated_at: now };
    });
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
  }

  /** What the Auditors marked, by `${list}|${record id}`: the latest mark on each record, whoever made it (Sunny, 27 Dec). */
  public getAuditMarks(): Map<string, HeldMark> {
    this.init();
    const held = new Map<string, HeldMark>();
    for (const v of this.views) {
      if (!v.mark || v.deleted_at) continue;
      const key = markKey(v.mark.set, v.mark.id);
      if ((held.get(key)?.at ?? '') < v.updated_at) held.set(key, { ...v.mark, by: v.owner_name ?? '', userId: v.user_id, at: v.updated_at });
    }
    return held;
  }

  /** Marks a record as checked or asks a question about it. No state takes the login's own mark off. */
  public setAuditMark(user: Pick<UserProfile, 'id' | 'name' | 'role'>, on: { set: string; id: string; name: string }, state?: AuditMark['state'], note = ''): void {
    this.init();
    if (user.role !== 'explorer') throw new Error('Only an Auditor marks records.');
    const said = note.trim();
    if (state === 'question' && !said) throw new Error('Write the question.');
    if (said.length > MARK_NOTE_MAX) throw new Error('That note is too long.');
    const now = new Date().toISOString();
    const id = `MARK-${user.id}-${on.set}-${on.id}`;
    const held = this.views.find((v) => v.id === id);
    if (!state && !held) return;
    const record: SavedView = {
      id, user_id: user.id, owner_name: user.name, name: `Mark on ${on.name || on.id}`, spec: {}, created_at: held?.created_at ?? now, updated_at: now,
      mark: { set: on.set, id: on.id, state: state ?? held!.mark!.state, ...(said ? { note: said } : {}) },
      ...(state ? {} : { deleted_at: now }),
    };
    this.views = [...this.views.filter((v) => v.id !== id), record];
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
  }

  private followed(userId: string): (SavedView & { follow: FollowedRequirement })[] {
    return this.views.filter((v): v is SavedView & { follow: FollowedRequirement } => v.user_id === userId && Boolean(v.follow) && !v.deleted_at);
  }
  public getFollowed(userId: string): FollowedRequirement[] {
    this.init();
    return this.followed(userId).map((v) => v.follow);
  }

  /** Stars a requirement, or takes the star off. `at` is the step it stands at now. */
  public followRequirement(userId: string, row: { id: string; number: string; at: string }, on: boolean): void {
    this.init();
    const now = new Date().toISOString();
    const id = `FOLLOW-${userId}-${row.id}`;
    const others = this.views.filter((v) => v.id !== id);
    const record: SavedView = { id, user_id: userId, name: `Following ${row.number}`, spec: {}, follow: { id: row.id, at: row.at, moves: [] }, created_at: now, updated_at: now };
    this.views = [...others, on ? record : { ...record, deleted_at: now }];
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
  }

  /**
   * Notes the followed requirements that stand at another step than before, each once: kept with the star, so the notice
   * is the same on every device of the login. Quiet when nothing moved.
   */
  public noteFollowedMoves(userId: string, today = todayDateKey()): void {
    this.init();
    const followed = this.followed(userId);
    if (!followed.length) return;
    const ids = new Set(followed.map((v) => v.follow.id));
    const pos = this.pos.filter((p) => ids.has(p.id) || ids.has(p.requirement_id));
    const requirements = this.requirements.filter((r) => ids.has(r.id));
    const more = new Set(requirements.flatMap((r) => [r.po_id, ...(r.po_ids ?? [])]));
    const rows = lifeRows(
      {
        requirements, pos: [...pos, ...this.pos.filter((p) => more.has(p.id) && !pos.includes(p))], challans: this.challans, grns: this.grns, invoices: this.invoices, payments: this.payments,
        advances: this.advancePayments, returns: this.purchaseReturns, creditNotes: this.creditNotes, sites: this.sites, awaitsOrder: (r) => this.awaitsOrder(r),
      },
      today
    );
    const now = new Date().toISOString();
    const moved = new Map<string, SavedView>();
    for (const v of followed) {
      const row = rows.find((r) => r.id === v.follow.id);
      if (!row || row.at === v.follow.at) continue;
      moved.set(v.id, { ...v, follow: { ...v.follow, at: row.at, moves: [...v.follow.moves, { at: row.at, where: row.where, on: now }].slice(-10) }, updated_at: now });
    }
    if (!moved.size) return;
    this.views = this.views.map((v) => moved.get(v.id) ?? v);
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
  }

  /** The moves of what the login follows, as notices for the bell. */
  public getFollowNotices(userId: string): NotificationRecord[] {
    this.init();
    return this.followed(userId).flatMap((v) =>
      v.follow.moves.map((m): NotificationRecord => ({
        id: `${v.id}|${m.on}`, type: 'FOLLOWED_MOVED', title: `${v.name.replace('Following ', '')}: ${m.where}`, message: 'A requirement you follow has moved to another step.', entity_id: v.follow.id, requirement_id: v.follow.id, targetUserIds: [userId], created_at: m.on, updated_at: m.on,
      }))
    );
  }

  /** The views on the login's board, in this order; its other views are off it. */
  public setBoard(userId: string, ids: readonly string[]): void {
    this.init();
    const now = new Date().toISOString();
    this.views = this.views.map((v) => {
      const place = ids.indexOf(v.id);
      const board = place < 0 ? undefined : place;
      return v.user_id !== userId || v.board === board ? v : { ...v, board, updated_at: now };
    });
    this.save(STORAGE_KEYS.VIEWS, this.views);
    this.notify();
  }

  /** Everything issued or bought for a vehicle, newest first. */
  public getVehicleHistory(id: string): VehicleHistoryRow[] {
    this.init();
    const vehicle = this.vehicles.find((v) => v.id === id);
    if (!vehicle) return [];
    return vehicleHistory(vehicle, this.challans, this.pos, this.vehicleRateSources());
  }

  /** The rate stock is issued at, before GST: the item's last purchase on or before the day, else its opening rate. */
  public stockRates(): ReturnType<typeof purchaseRates> {
    this.init();
    return purchaseRates(this.pos, this.vehicleRateSources());
  }

  private vehicleRateSources() {
    return { opening: this.getOpeningStock(), aliases: this.stockAliases() };
  }

  /** What each vehicle has cost so far, before GST, by vehicle id (Sunny, 23 Dec: rates and totals per vehicle). */
  public getVehicleTotals(): Map<string, ReturnType<typeof vehicleTotal>> {
    this.init();
    const sources = this.vehicleRateSources();
    const rateOf = purchaseRates(this.pos, sources);
    return new Map(this.getVehicles().map((v) => [v.id, vehicleTotal(vehicleHistory(v, this.challans, this.pos, sources, rateOf))]));
  }

  public issueFromStock(
    input: StockIssueInput & {
      requirementId: string;
      /** For a requirement with no typed lines: whether this sends all of it. Counted from the lines otherwise. */
      sendsAll?: boolean;
    },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): Challan {
    this.init();
    this.assertIssuesFromStock(actor);
    const req = this.requirements.find((r) => r.id === input.requirementId);
    if (!req) throw new Error('Requirement not found.');
    // Not only T.D's requirements: an account allowed to issue from stock (Piyush Sir's store, client 14 Dec) serves any approved requirement from stock
    if (req.status !== 'Approved') throw new Error('Approve the requirement before issuing it from stock.');
    if (this.getServing(req).complete) throw new Error(`${req.id} has been served in full.`);
    const covered =
      (req.items ?? []).some((l) => l.item_name?.trim() && l.quantity > 0)
        ? undefined // counted from the typed lines
        : input.sendsAll;
    const entry = this.stockIssueEntry(input, { req, siteId: req.site_id, siteName: req.site_name, reference: req.id }, actor);
    const challan = this.addChallan({ ...entry, ...(covered ? { completes_requirement: true } : {}) }, actor.name, actor.role);
    this.logStockIssue(challan, req.id, actor);
    return challan;
  }

  /**
   * "Issue from store" on a PO's challan (Karan, 24 Dec evening): the PO's items and what our own store sends go on
   * one challan, one vehicle. The store's part is a stock issue of its own inside it: stock falls, nothing is billed.
   * With nothing of the PO on the vehicle (`poEntry` left out) it is a challan from the store alone. The PO's
   * requirement can be ordered in full already: the store sends beside the PO, not in place of it.
   */
  public addChallanWithStock(
    poEntry: Omit<Challan, 'id' | 'created_at'> | null,
    poId: string,
    stock: StockIssueInput,
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): Challan[] {
    this.init();
    this.assertIssuesFromStock(actor);
    const po = this.pos.find((p) => p.id === poId);
    if (!po) throw new Error('PO not found.');
    const req = po.requirement_id ? this.requirements.find((r) => r.id === po.requirement_id) : undefined;
    const entry = this.stockIssueEntry(stock, { req, siteId: po.site_id, siteName: po.site_name, reference: req?.id ?? po.po_number }, actor);
    const saved = poEntry
      ? this.addChallanGroup([poEntry, { ...entry, date: poEntry.date, vehicle_number: poEntry.vehicle_number }], actor.name, actor.role)
      : [this.addChallan(entry, actor.name, actor.role)];
    const fromStore = saved.find((c) => c.stock_issue)!;
    this.logStockIssue(fromStore, req?.id, actor);
    return saved;
  }

  private assertIssuesFromStock(actor: Pick<UserProfile, 'id' | 'name' | 'role'>): void {
    if (!mayIssueFromStock(this.users.find((u) => u.id === actor.id) ?? actor)) {
      throw new Error('Only the Transport Department, as the Director allows, or the Director issues from Head Office stock.');
    }
  }

  /** The challan of an issue from Head Office stock, checked but not saved. */
  private stockIssueEntry(
    input: StockIssueInput,
    to: { req?: SiteRequirement; siteId: string; siteName: string; reference: string },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): Omit<Challan, 'id' | 'created_at'> {
    const account = this.users.find((u) => u.id === actor.id) ?? actor;
    const lines = input.lines.filter((l) => l.itemName.trim());
    if (lines.length === 0) throw new Error('Pick at least one item from Head Office stock.');
    const wrongStore = wrongStoreLine(this.getHeadOfficeStock(), lines.map((l) => ({ item_name: l.itemName, ...(l.store ? { stock_store: l.store } : {}) })), account, this.stockAliases());
    if (wrongStore) throw new Error(wrongStore);
    for (const line of lines) {
      if (!(line.qty > 0)) throw new Error(`${line.itemName}: enter the quantity to send.`);
      if (roundQty(line.qty) !== line.qty) throw new Error(`${line.itemName}: the quantity can have up to 3 decimals.`);
    }
    const vehicleProblem = vehicleNumberProblem(input.vehicleNumber);
    if (vehicleProblem) throw new Error(vehicleProblem);
    // A store outside T.D (Piyush's) issues in its own name, not the Transport Department's (Karan, 17 Dec)
    const byTD = isTransportAccount(account as UserProfile) || Boolean(to.req && this.isForTD(to.req));
    const forVehicle = (id?: string) => {
      if (!id) return undefined;
      const vehicle = this.vehicles.find((v) => v.id === id && !v.deleted_at);
      if (!vehicle) throw new Error('That vehicle is not in the fleet list. Pick it again, or add it with "+ Add vehicle".');
      return vehicle;
    };
    const lineVehicles = lines.map((l) => forVehicle(l.forVehicleId));

    const hoIds = headOfficeSiteIds(this.sites);
    const fromId = this.sites.find((s) => hoIds.has(s.id) && !isTDOwnRequirement({ site_id: s.id }, this.sites))?.id ?? HEAD_OFFICE_SITE_ID;
    const site = this.sites.find((s) => s.id === to.siteId);
    const stamp = Date.now();
    const challanLines: ChallanLine[] = lines.map((line, i) => ({
      id: `cl-stock-${stamp}-${i}`,
      challan_id: '',
      po_line_id: `stock-${mergedItemKey(line.itemName, this.stockAliases())}`,
      item_name: line.itemName.trim(),
      unit: line.unit,
      qty_received_shop: line.qty,
      qty_required_po: line.qty,
      qty_sent_site: line.qty,
      outstanding_qty: 0,
      stock_qty: 0,
      ...(line.requirement ? { qty_requirement: roundQty(line.requirement) } : {}),
      ...(line.store ? { stock_store: line.store } : {}),
      ...(lineVehicles[i] ? { for_vehicle_id: lineVehicles[i]!.id, for_vehicle_number: lineVehicles[i]!.number } : {}),
    }));
    return {
      challan_number: nextChallanNumber(this.challans.map((c) => c.challan_number), to.reference, 'CHAL/HO'),
      po_id: '',
      po_number: FROM_STOCK,
      ...(to.req ? { requirement_id: to.req.id } : {}),
      vendor_id: HEAD_OFFICE_STOCK_VENDOR_ID,
      vendor_name: HEAD_OFFICE_FROM,
      site_from_id: fromId,
      site_from_name: HEAD_OFFICE_FROM,
      site_to_id: to.siteId,
      site_to_name: site?.name ?? to.siteName,
      date: input.date || todayDateKey(),
      challan_date: input.date || todayDateKey(),
      vehicle_number: formatVehicleNumber(input.vehicleNumber),
      ...(input.takenByName?.trim() ? { taken_by_name: input.takenByName.trim() } : {}),
      ...(input.general ? { general_items: true } : {}),
      actual_qty: sumQty(challanLines.map((l) => l.qty_sent_site)),
      lines: challanLines,
      attachments: {},
      remarks: input.remarks?.trim() || `Issued from Head Office stock for ${to.reference}`,
      stock_issue: true,
      issued_by_department: byTD ? TD_PERSON_NAME : actor.name,
      created_by_id: actor.id,
      created_by_name: actor.name,
    };
  }

  /** The history line of an issue from stock, on its requirement (or on the challan, when there is none). */
  private logStockIssue(challan: Challan, requirementId: string | undefined, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): void {
    const by = challan.issued_by_department === TD_PERSON_NAME ? `the Transport Department (${actor.name})` : actor.name;
    this.logAudit({
      entity_type: requirementId ? 'requirement' : 'grn',
      entity_id: requirementId ?? challan.id,
      action: 'ISSUED_FROM_STOCK',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Issued from Head Office stock on ${challan.challan_number} by ${by}: ${challan.lines
        .map((l) => `${formatQty(l.qty_sent_site)} ${l.unit ?? ''} ${l.item_name}`.replace(/\s+/g, ' '))
        .join(', ')}. Quantity only.`,
      waits_for: { collection: STORAGE_KEYS.CHALLANS, id: challan.id },
    });
  }

  /**
   * Marks a requirement served (case 3): nothing more will be sent or ordered for it, whatever is left. Whoever can
   * serve it may; the note says why.
   */
  public markRequirementComplete(requirementId: string, note: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): SiteRequirement {
    this.init();
    const req = this.requirements.find((r) => r.id === requirementId);
    if (!req) throw new Error('Requirement not found.');
    if (actor.role === 'site_engineer') throw new Error('The purchase team marks a requirement complete.');
    if (req.status !== 'Approved') throw new Error('Only an approved requirement can be marked complete.');
    if (!note.trim()) throw new Error('Say why nothing more is needed.');
    const now = new Date().toISOString();
    req.served_complete_at = now;
    req.served_complete_by = actor.name;
    req.served_complete_note = note.trim();
    req.updated_at = now;
    this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
    this.logAudit({
      entity_type: 'requirement',
      entity_id: req.id,
      action: 'MARKED_COMPLETE',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Marked complete by ${actor.name}: ${req.served_complete_note}`,
    });
    if (req.requested_by_id && req.requested_by_id !== actor.id) {
      this.broadcastNotification({
        type: 'REQUIREMENT_APPROVED',
        title: `Requirement complete: ${req.id}`,
        message: `${actor.name} marked ${requirementSubject(req)} complete: ${req.served_complete_note}. Nothing more will be sent on it.`,
        data: req,
        targetUserIds: [req.requested_by_id],
      });
    }
    this.notify();
    return req;
  }

  /**
   * The opening stock at Head Office: what it held before anything was recorded in the app (T.D note, decision G).
   * Entered by the Director and the accounts the Director allows, once per item: a second entry is refused with the
   * figure already entered. The Director corrects it (correctOpeningStock). Each records who and when.
   */
  public addOpeningStock(
    entry: { itemName: string; unit: string; qty: number; date: string; rate?: number; group?: string },
    actor: Pick<UserProfile, 'name' | 'role'> & Partial<Pick<UserProfile, 'id'>>
  ): StockLedgerEntry {
    this.init();
    this.assertEntersOpening(actor, entry.group);
    const hoIds = headOfficeSiteIds(this.sites);
    const row = this.openingRow(entry, actor, hoIds, this.openingUnits(), (name) =>
      openingStockOf(this.stockLedger, name, hoIds, this.stockAliases(), undefined, storeOfRow({ stock_group: entry.group?.trim() }))
    );
    this.stockLedger = [row, ...this.stockLedger];
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    this.logAudit({
      entity_type: 'site',
      entity_id: row.site_id,
      action: 'OPENING_STOCK_SET',
      actor_id: actor.id ?? actor.name,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Opening stock at Head Office: ${row.item_name} ${formatQty(row.opening_stock)} ${row.unit}${row.opening_rate ? ` at Rs. ${row.opening_rate}` : ''}${row.stock_group ? ` (${row.stock_group})` : ''}, as of ${entry.date || todayDateKey()}.`,
    });
    this.notify();
    return row;
  }

  private assertEntersOpening(actor: Pick<UserProfile, 'name' | 'role'> & Partial<Pick<UserProfile, 'id'>>, group?: string): void {
    const account = (actor.id && this.users.find((u) => u.id === actor.id)) || actor;
    if (!mayEnterOpeningStock({ id: actor.id ?? '', ...account })) {
      throw new Error('Only the Director, or whom the Director allows, enters the opening stock.');
    }
    const store = storeOfRow({ stock_group: group?.trim() });
    if (!seesStore(store, { id: actor.id ?? '', ...account })) throw new Error(`You enter opening stock for your own store, not the ${STORE_NAME[store]}.`);
  }

  /** The units already used at Head Office, so "nos" typed is saved as the "Nos" in use. */
  private openingUnits(): string[] {
    return unitsFrom(this.stockLedger.map((r) => r.unit));
  }

  /** A new opening stock row, checked: its figures, and that the item has none yet (`earlier` finds one). */
  private openingRow(
    entry: { itemName: string; unit: string; qty: number; date: string; rate?: number; group?: string },
    actor: Pick<UserProfile, 'name'>,
    hoIds: Set<string>,
    units: readonly string[],
    earlier: (itemName: string) => StockLedgerEntry | undefined
  ): StockLedgerEntry {
    const itemName = entry.itemName.replace(/\s+/g, ' ').trim();
    const unit = tidyUnit(entry.unit, units);
    this.checkOpeningFigures({ itemName, unit, qty: entry.qty, date: entry.date, rate: entry.rate });
    const taken = earlier(itemName);
    if (taken) throw new Error(openingTakenMessage(taken, formatQty));
    const site = this.sites.find((s) => hoIds.has(s.id));
    const now = new Date().toISOString();
    const qty = roundQty(entry.qty);
    const group = entry.group?.trim();
    return {
      id: `HO-OPEN-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      site_id: site?.id ?? HEAD_OFFICE_SITE_ID,
      site_name: site?.name ?? 'Head Office',
      item_category: OPENING_STOCK_CATEGORY,
      item_name: itemName,
      unit,
      opening_stock: qty,
      received_qty: 0,
      issued_qty: 0,
      closing_stock: qty,
      minimum_threshold: 0,
      opening_date: entry.date ? `${entry.date}T00:00:00.000Z` : now,
      opening_entered_by: actor.name,
      ...(entry.rate ? { opening_rate: roundMoney(entry.rate) } : {}),
      ...(group && group !== 'Main' ? { stock_group: group } : {}),
      own_store: true,
      updated_at: now,
    };
  }

  /**
   * A stock count (client 15 Dec, item 4): for each item counted, an adjustment of counted − book, dated now. Past
   * movements are never edited. Only while the Director's switch is on, by the Director or T.D with stock rights; a
   * reason is compulsory ("Other" needs a note). An item counted as the book holds adds nothing.
   */
  public recordStockCount(
    counts: Array<{ itemKey: string; counted: number }>,
    why: { reason: string; note?: string },
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>
  ): StockLedgerEntry[] {
    this.init();
    if (!this.isStockCountOn()) throw new Error('Stock count update is off. The Director turns it on in Settings.');
    const account = this.users.find((u) => u.id === actor.id) ?? actor;
    if (!mayCountStock({ ...account, id: actor.id })) throw new Error('Only the Director, or T.D with stock rights, updates a stock count.');
    const reason = why.reason.trim();
    const note = why.note?.replace(/\s+/g, ' ').trim();
    if (!(STOCK_COUNT_REASONS as readonly string[]).includes(reason)) throw new Error('Pick why the count differs.');
    if (reason === 'Other' && !note) throw new Error('Write a note for "Other".');
    if (counts.length === 0) throw new Error('Enter the counted quantity of at least one item.');
    const items = new Map(this.getHeadOfficeStock().map((i) => [i.key, i]));
    const hoIds = headOfficeSiteIds(this.sites);
    const site = this.sites.find((s) => hoIds.has(s.id));
    const now = new Date().toISOString();
    const rows: StockLedgerEntry[] = [];
    for (const { itemKey, counted } of counts) {
      const item = items.get(itemKey);
      if (!item || !seesStore(item.store, { ...account, id: actor.id })) throw new Error('That item is not in your store.');
      if (!Number.isFinite(counted) || counted < 0) throw new Error(`${item.item}: the count cannot be below 0.`);
      const countedQty = roundQty(counted);
      const book = roundQty(item.inHand);
      const adjustment = subtractQty(countedQty, book);
      if (adjustment === 0) continue;
      rows.push({
        id: `HO-COUNT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        site_id: site?.id ?? HEAD_OFFICE_SITE_ID,
        site_name: site?.name ?? 'Head Office',
        item_category: STOCK_COUNT_CATEGORY,
        item_name: item.item,
        unit: item.unit,
        opening_stock: 0,
        received_qty: 0,
        issued_qty: 0,
        closing_stock: countedQty,
        minimum_threshold: 0,
        counted_qty: countedQty,
        book_qty: book,
        adjustment_qty: adjustment,
        count_reason: reason,
        ...(note ? { count_note: note } : {}),
        counted_by_id: actor.id,
        counted_by_name: actor.name,
        counted_at: now,
        ...(item.store !== 'Main' ? { stock_group: item.store } : {}),
        own_store: true,
        updated_at: now,
      });
    }
    if (rows.length === 0) return rows;
    this.stockLedger = [...rows, ...this.stockLedger];
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    this.logAudit({
      entity_type: 'site',
      entity_id: rows[0].site_id,
      action: 'STOCK_COUNT',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Stock count: ${rows
        .map((r) => `${r.item_name} counted ${formatQty(r.counted_qty ?? 0)}, book ${formatQty(r.book_qty ?? 0)} (${(r.adjustment_qty ?? 0) > 0 ? '+' : ''}${formatQty(r.adjustment_qty ?? 0)} ${r.unit})`)
        .join('; ')}. Reason: ${reason}${note ? ` (${note})` : ''}.`,
    });
    this.notify();
    return rows;
  }

  /**
   * The Director moves stock from one store to another (Sunny, 23 Dec): what was in the wrong store when each got its
   * own. Two rows, out of one and into the other, so both trails show it and nothing already entered is changed.
   */
  public moveStock(itemKey: string, to: StoreId, qty: number, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): StockLedgerEntry[] {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director moves stock between stores.');
    const item = this.getHeadOfficeStock().find((i) => i.key === itemKey);
    if (!item) throw new Error('That item is not in Head Office stock.');
    if (item.store === to) throw new Error(`${item.item} is already in the ${STORE_NAME[to]}.`);
    if (!(qty > 0)) throw new Error('Enter the quantity to move.');
    if (roundQty(qty) !== qty) throw new Error('The quantity can have up to 3 decimals.');
    if (qty > item.inHand + 1e-9) throw new Error(`Only ${formatQty(item.inHand)} ${item.unit} of ${item.item} is in the ${STORE_NAME[item.store]}.`);
    const hoIds = headOfficeSiteIds(this.sites);
    const site = this.sites.find((s) => hoIds.has(s.id));
    const now = new Date().toISOString();
    const moveId = `MOVE-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const held = this.getHeadOfficeStock().find((i) => i.key === storeItemKey(item.nameKey, to))?.inHand ?? 0;
    const row = (store: StoreId, change: number, book: number, note: string): StockLedgerEntry => ({
      id: `HO-${moveId}-${change < 0 ? 'OUT' : 'IN'}`,
      site_id: site?.id ?? HEAD_OFFICE_SITE_ID,
      site_name: site?.name ?? 'Head Office',
      item_category: STOCK_COUNT_CATEGORY,
      item_name: item.item,
      unit: item.unit,
      opening_stock: 0,
      received_qty: 0,
      issued_qty: 0,
      closing_stock: sumQty([book, change]),
      minimum_threshold: 0,
      counted_qty: sumQty([book, change]),
      book_qty: book,
      adjustment_qty: change,
      count_reason: 'Moved',
      count_note: note,
      counted_by_id: actor.id,
      counted_by_name: actor.name,
      counted_at: now,
      ...(store !== 'Main' ? { stock_group: store } : {}),
      own_store: true,
      stock_move_id: moveId,
      updated_at: now,
    });
    const rows = [
      row(item.store, -qty, item.inHand, `to the ${STORE_NAME[to]}`),
      row(to, qty, held, `from the ${STORE_NAME[item.store]}`),
    ];
    this.stockLedger = [...rows, ...this.stockLedger];
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    this.logAudit({
      entity_type: 'site',
      entity_id: rows[0].site_id,
      action: 'STOCK_MOVED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${formatQty(qty)} ${item.unit} ${item.item} moved from the ${STORE_NAME[item.store]} to the ${STORE_NAME[to]}.`,
    });
    this.notify();
    return rows;
  }

  /** Every stock count adjustment, newest first, for the Director's review. */
  public getStockCounts(): StockLedgerEntry[] {
    this.init();
    return this.stockLedger
      .filter((r) => r.item_category === STOCK_COUNT_CATEGORY)
      .sort((a, b) => String(b.counted_at ?? b.updated_at).localeCompare(String(a.counted_at ?? a.updated_at)));
  }

  /** The Director deletes a wrong count adjustment, with deleting on: the book goes back to what it was without it. */
  public deleteStockCount(id: string, remark: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): void {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director deletes a stock count.');
    if (!this.isDeletingOn()) throw new Error('Turn on deleting in Settings first.');
    if (!remark.trim()) throw new Error('Write why this count is deleted.');
    const row = this.stockLedger.find((r) => r.id === id && r.item_category === STOCK_COUNT_CATEGORY);
    if (!row) throw new Error('That stock count no longer exists.');
    // Stock moved between stores is two rows, out of one and into the other: both go
    const gone = row.stock_move_id ? this.stockLedger.filter((r) => r.stock_move_id === row.stock_move_id) : [row];
    this.stockLedger = this.stockLedger.filter((r) => !gone.includes(r));
    this.removeRecords(STORAGE_KEYS.STOCK, gone);
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    this.logAudit({
      entity_type: 'site',
      entity_id: row.site_id,
      action: 'STOCK_COUNT_DELETED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Deleted the stock count of ${row.item_name} (${stockCountDetail(row, formatQty)}). Remark: ${remark.trim()}.`,
    });
    this.notify();
  }

  /** What a file of opening stock would add (decision G): nothing is written until importOpeningStock. */
  public previewOpeningImport(text: string, asOf: string, group = ''): OpeningImportPreview {
    this.init();
    const hoIds = headOfficeSiteIds(this.sites);
    const aliases = this.stockAliases();
    const index = openingStockIndex(this.stockLedger, hoIds, aliases);
    return previewOpeningImport(text, { existing: (name) => index.get(storeItemKey(mergedItemKey(name, aliases), storeOfRow({ stock_group: group }))), asOf, today: todayDateKey(), aliases });
  }

  /**
   * Saves the rows of a preview the user confirmed, each checked as a hand entry is; any refused is listed. Saved in
   * one go (one write, one sync, one history line), so a file of thousands of rows does not freeze the phone: each
   * row saved on its own wrote the whole stock list again, thousands of times.
   */
  public importOpeningStock(
    rows: OpeningImportRow[],
    actor: Pick<UserProfile, 'name' | 'role'> & Partial<Pick<UserProfile, 'id'>>,
    { group, fileName }: { group?: string; fileName?: string } = {}
  ): { saved: StockLedgerEntry[]; refused: { row: OpeningImportRow; reason: string }[] } {
    this.init();
    this.assertEntersOpening(actor, group);
    const hoIds = headOfficeSiteIds(this.sites);
    const aliases = this.stockAliases();
    const index = openingStockIndex(this.stockLedger, hoIds, aliases);
    const units = this.openingUnits();
    const keyOf = (name: string) => storeItemKey(mergedItemKey(name, aliases), storeOfRow({ stock_group: group?.trim() }));
    const saved: StockLedgerEntry[] = [];
    const refused: { row: OpeningImportRow; reason: string }[] = [];
    for (const row of rows) {
      try {
        const made = this.openingRow({ itemName: row.itemName, unit: row.unit, qty: row.qty, date: row.date, rate: row.rate, group }, actor, hoIds, units, (name) =>
          index.get(keyOf(name))
        );
        index.set(keyOf(made.item_name), made);
        if (!units.some((u) => u.toLowerCase() === made.unit.toLowerCase())) units.push(made.unit);
        saved.push(made);
      } catch (err) {
        refused.push({ row, reason: err instanceof Error ? err.message : 'Could not save.' });
      }
    }
    if (saved.length === 0) return { saved, refused };
    this.stockLedger = [...saved].reverse().concat(this.stockLedger);
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    const shown = saved.slice(0, 20).map((r) => `${r.item_name} ${formatQty(r.opening_stock)} ${r.unit}`);
    this.logAudit({
      entity_type: 'site',
      entity_id: saved[0].site_id,
      action: 'OPENING_STOCK_SET',
      actor_id: actor.id ?? actor.name,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Opening stock at Head Office imported${fileName ? ` from ${fileName}` : ''}${group ? ` as ${group}` : ''}: ${saved.length} ${saved.length === 1 ? 'item' : 'items'} (${shown.join('; ')}${saved.length > shown.length ? `; and ${saved.length - shown.length} more` : ''}).`,
    });
    this.notify();
    return { saved, refused };
  }

  /**
   * The Director marks opening stock rows as one store's (T.D's spare parts), or takes the mark off (group empty):
   * for items entered before the import screen asked. Only the store's list changes; no quantity does.
   */
  public setOpeningGroup(ids: readonly string[], group: string, actor: Pick<UserProfile, 'name' | 'role'> & Partial<Pick<UserProfile, 'id'>>): number {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director changes which list an item is in.');
    const wanted = new Set(ids);
    const now = new Date().toISOString();
    const tag = group.trim();
    if (tag && !isStoreId(tag)) throw new Error('Pick one of the stores.');
    let changed = 0;
    this.stockLedger = this.stockLedger.map((r) => {
      if (!wanted.has(r.id) || r.item_category !== OPENING_STOCK_CATEGORY || (r.stock_group ?? '') === tag) return r;
      changed++;
      const next: StockLedgerEntry = { ...r, stock_group: tag, updated_at: now };
      if (!tag) delete next.stock_group;
      return next;
    });
    if (changed === 0) return 0;
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    this.logAudit({
      entity_type: 'site',
      entity_id: HEAD_OFFICE_SITE_ID,
      action: 'OPENING_STOCK_GROUP',
      actor_id: actor.id ?? actor.name,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: tag ? `${changed} opening stock ${changed === 1 ? 'item' : 'items'} marked as ${tag}.` : `${changed} opening stock ${changed === 1 ? 'item' : 'items'} taken off their store list.`,
    });
    this.notify();
    return changed;
  }

  /** The minimum levels the Director set for Head Office stock items (item key → quantity). */
  public stockMinLevels(): Record<string, number> {
    return this.getAppSettings().stock_min_levels ?? {};
  }

  /** The Director sets an item's minimum level (0 takes it off): at or below it the item shows as low. */
  public setStockMinLevel(itemName: string, level: number, actor: Pick<UserProfile, 'name' | 'role'>, store: StoreId = 'Main'): AppSettings {
    this.init();
    if (!(level >= 0)) throw new Error('The minimum level cannot be below 0.');
    const nameKey = mergedItemKey(itemName, this.stockAliases());
    const key = storeItemKey(nameKey, store);
    const next = { ...this.stockMinLevels() };
    if (level > 0) next[key] = roundQty(level);
    // A level kept by name alone from before counts for every store: 0 takes it off this one
    else if (store !== 'Main' && next[nameKey]) next[key] = 0;
    else delete next[key];
    return this.changeAppSettings({ stock_min_levels: next }, actor);
  }

  /** The Director corrects an opening stock figure (decision G): a reason is compulsory, and kept in the audit log. */
  public correctOpeningStock(
    id: string,
    change: { qty: number; unit: string; date: string; rate?: number; reason: string },
    actor: Pick<UserProfile, 'name' | 'role'> & Partial<Pick<UserProfile, 'id'>>
  ): StockLedgerEntry {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director corrects the opening stock.');
    const row = this.stockLedger.find((r) => r.id === id && r.item_category === OPENING_STOCK_CATEGORY);
    if (!row) throw new Error('That opening stock entry was not found.');
    const reason = change.reason.replace(/\s+/g, ' ').trim();
    if (!reason) throw new Error('Say why the opening stock is corrected.');
    const unit = change.unit.replace(/\s+/g, ' ').trim();
    this.checkOpeningFigures({ itemName: row.item_name, unit, qty: change.qty, date: change.date, rate: change.rate });
    const now = new Date().toISOString();
    const qty = roundQty(change.qty);
    const updated: StockLedgerEntry = {
      ...row,
      unit,
      opening_stock: qty,
      closing_stock: qty,
      opening_date: change.date ? `${change.date}T00:00:00.000Z` : row.opening_date,
      opening_rate: change.rate ? roundMoney(change.rate) : undefined,
      opening_corrected_by: actor.name,
      opening_corrected_at: now,
      opening_correction_reason: reason,
      updated_at: now,
    };
    if (!updated.opening_rate) delete updated.opening_rate;
    this.stockLedger = this.stockLedger.map((r) => (r.id === id ? updated : r));
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    const was = `${formatQty(row.opening_stock)} ${row.unit}${row.opening_rate ? ` at Rs. ${row.opening_rate}` : ''}`;
    const after = `${formatQty(qty)} ${unit}${updated.opening_rate ? ` at Rs. ${updated.opening_rate}` : ''}`;
    this.logAudit({
      entity_type: 'site',
      entity_id: row.site_id,
      action: 'OPENING_STOCK_CORRECTED',
      actor_id: actor.id ?? actor.name,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `Opening stock of ${row.item_name} corrected from ${was} to ${after}. Reason: ${reason}`,
    });
    this.notify();
    return updated;
  }

  /** The opening stock rows at Head Office, A to Z: for the Director's corrections. */
  public getOpeningStock(): StockLedgerEntry[] {
    this.init();
    const hoIds = headOfficeSiteIds(this.sites);
    return this.stockLedger
      .filter((r) => hoIds.has(r.site_id) && r.item_category === OPENING_STOCK_CATEGORY)
      .sort((a, b) => a.item_name.localeCompare(b.item_name, 'en', { sensitivity: 'base' }));
  }

  /** The figures of an opening stock entry: an item, a unit, a quantity above 0, a day not after today, a rate if any. */
  private checkOpeningFigures(entry: { itemName: string; unit: string; qty: number; date: string; rate?: number }): void {
    if (!entry.itemName) throw new Error('Enter the item name.');
    if (!entry.unit) throw new Error('Enter the unit.');
    if (!(entry.qty > 0)) throw new Error('Enter the quantity in hand.');
    if (entry.date && entry.date > todayDateKey()) throw new Error('The opening stock cannot be dated after today.');
    if (entry.rate !== undefined && entry.rate !== 0 && !(entry.rate > 0)) throw new Error('The rate cannot be below 0.');
  }

  // --- Deleting a wrong entry (Changes.pdf 3.1) ---

  /** Whether the Director's switch for deleting is on. */
  public isDeletingOn(): boolean {
    return Boolean(this.getAppSettings().allow_deleting_entries);
  }

  /** What deleting this entry takes with it and gives back, for the dialog to list before anything is deleted. */
  public planDeletion(kind: DeletableKind, id: string): DeletePlan {
    this.init();
    const made: string[] = [];
    return planEntryDeletion(
      kind,
      id,
      {
        requirements: this.requirements,
        pos: this.pos,
        challans: this.challans,
        grns: this.grns,
        invoices: this.invoices,
        payments: this.payments,
        advances: this.advancePayments,
        returns: this.purchaseReturns,
        vendors: this.vendors,
        sites: this.sites,
        stock: this.stockLedger,
        aliases: this.stockAliases(),
      },
      {
        newPaymentId: () => {
          const next = this.nextNumber('PAY-2026-', [...this.payments.map((p) => p.id), ...made], 4, this.payments.length + 89);
          made.push(next);
          return next;
        },
        now: new Date().toISOString(),
      }
    );
  }

  /** Why this person may not delete this entry now, or null when they may. */
  public deleteRefusal(plan: DeletePlan, user: Pick<UserProfile, 'id' | 'role'>): string | null {
    return deleteRefusal(plan, user, this.isDeletingOn());
  }

  /**
   * Deletes an entry with everything after it and undoes what it did: received quantities and stock, PO and
   * challan status, what is owed, the site's spend, and a requirement left with no PO goes back to awaiting one.
   * Nothing is erased: every entry is marked deleted with the remark, and the audit log keeps the full list.
   */
  public deleteEntry(kind: DeletableKind, id: string, remark: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): DeletePlan {
    this.init();
    // A merged challan goes whole (client 15 Dec, item 1): every PO's record is checked first, then each is deleted
    const merged = kind === 'challan' ? this.challans.find((c) => c.id === id && c.challan_group_id) : undefined;
    if (merged) {
      if (!remark.replace(/\s+/g, ' ').trim()) throw new Error('Write a remark: why is this entry being deleted?');
      const members = this.getChallanGroup(merged);
      for (const m of members) {
        const refusal = this.deleteRefusal(this.planDeletion('challan', m.id), actor);
        if (refusal) throw new Error(`${m.po_number}: ${refusal}`);
      }
      const plans = members.map((m) => this.deleteOneEntry('challan', m.id, remark, actor));
      return plans.find((p) => p.root.id === id) ?? plans[0];
    }
    // One invoice for several POs goes whole too (client 15 Dec, item 2)
    const grouped = kind === 'invoice' ? this.invoices.find((i) => i.id === id && i.bill_group_id) : undefined;
    if (grouped) {
      if (!remark.replace(/\s+/g, ' ').trim()) throw new Error('Write a remark: why is this entry being deleted?');
      const members = this.invoices.filter((i) => i.bill_group_id === grouped.bill_group_id);
      for (const m of members) {
        const refusal = this.deleteRefusal(this.planDeletion('invoice', m.id), actor);
        if (refusal) throw new Error(`${m.po_number}: ${refusal}`);
      }
      const plans = members.map((m) => this.deleteOneEntry('invoice', m.id, remark, actor));
      return plans.find((p) => p.root.id === id) ?? plans[0];
    }
    return this.deleteOneEntry(kind, id, remark, actor);
  }

  /**
   * Whether all that goes with a challan is what it put into our own stock when it was saved: those receipts and their
   * payment tasks, not billed and not paid. Cancelling the challan then takes them back with it.
   */
  private onlyKeptGoods(plan: DeletePlan, challanId: string): boolean {
    const { ids } = plan;
    return (
      plan.paid === 0 &&
      plan.keptAsCredit.length === 0 &&
      plan.rebuilt.length === 0 &&
      plan.entries.every((e) => e.kind === 'grn' || e.kind === 'payment') &&
      this.grns.filter((g) => ids.grns.has(g.id)).every((g) => g.kept_from_challan_id === challanId) &&
      this.payments.filter((p) => ids.payments.has(p.id)).every((p) => !(p.bill_amount > 0) && (p.grn_ids ?? []).every((g) => ids.grns.has(g)))
    );
  }

  private deleteOneEntry(
    kind: DeletableKind,
    id: string,
    remark: string,
    actor: Pick<UserProfile, 'id' | 'name' | 'role'>,
    /** A challan still on its way, taken off by a change the Director approved (Sunny, 20 Dec): no switch needed. */
    approvedChallanCancel = false
  ): DeletePlan {
    const note = remark.replace(/\s+/g, ' ').trim();
    if (!note) throw new Error('Write a remark: why is this entry being deleted?');
    const plan = this.planDeletion(kind, id);
    const cancelling =
      approvedChallanCancel &&
      kind === 'challan' &&
      actor.role === 'director' &&
      this.challans.find((c) => c.id === id)?.status === 'Dispatched' &&
      (plan.entries.length === 0 || this.onlyKeptGoods(plan, id));
    const refusal = cancelling ? plan.stockProblem : this.deleteRefusal(plan, actor);
    if (refusal) throw new Error(refusal);
    const now = new Date().toISOString();
    const mark = {
      ...(cancelling ? { cancelled_by_edit: true } : {}),
      deleted_at: now,
      updated_at: now,
      deleted_by_id: actor.id,
      deleted_by_name: actor.name,
      delete_remark: note,
      delete_root: { kind, id },
    };
    const lessSpend = (siteId: string, amount: number) => {
      const site = this.sites.find((s) => s.id === siteId);
      if (!site || !(amount > 0)) return;
      site.spent_amount = Math.max(0, subtractMoney(site.spent_amount, amount));
      this.save(STORAGE_KEYS.SITES, this.sites);
    };

    if (kind === 'payment') {
      // Only the payment goes: the bill stays approved and is owed again
      const p = this.payments.find((r) => r.id === id)!;
      lessSpend(p.site_id, plan.paid);
      const reset: PaymentRecord = {
        ...p,
        status: p.status === 'Paid' || p.status === 'Partially Paid' ? 'Approved' : p.status,
        amount_paid: 0,
        paid_amount: 0,
        tds_amount: 0,
        tds_rate: 0,
        retention_amount: 0,
        balance_outstanding: p.amount_to_pay,
        is_partial: false,
        updated_at: now,
      };
      for (const field of ['payment_mode', 'utr_number', 'reference_number', 'payment_proof_url', 'paid_by', 'payment_date', 'payment_parts'] as const) {
        delete reset[field];
      }
      this.payments = this.payments.map((r) => (r.id === id ? reset : r));
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);
      this.syncInvoiceSettlement(p.po_id);
    } else {
      const { ids } = plan;
      const goingGrns = this.grns.filter((g) => ids.grns.has(g.id));
      const goingChallans = this.challans.filter((c) => ids.challans.has(c.id));
      const goingPayments = this.payments.filter((p) => ids.payments.has(p.id));
      const drop = <T extends { id: string }>(key: string, list: T[], set: Set<string>): T[] => {
        const going = list.filter((r) => set.has(r.id));
        if (going.length === 0) return list;
        this.removeRecords(key, going.map((r) => ({ ...r, ...mark })));
        return list.filter((r) => !set.has(r.id));
      };

      // Stock received with a GRN that goes comes off again
      let stockChanged = false;
      for (const grn of goingGrns) {
        const stock = this.stockLedger.find(
          (s) => countsReceipts(s) && s.site_id === grn.site_id && (s.item_name.includes(grn.item_name) || grn.item_name.includes(s.item_name))
        );
        if (stock) {
          stock.received_qty = Math.max(0, subtractQty(stock.received_qty, grn.qty_received));
          this.recomputeClosingStock(stock);
          stockChanged = true;
        }
      }
      if (stockChanged) this.save(STORAGE_KEYS.STOCK, this.stockLedger);

      // Money paid on rows that go comes off the site's spend
      for (const p of goingPayments) lessSpend(p.site_id, sumMoney([p.amount_paid, p.tds_amount, p.retention_amount]));

      this.requirements = drop(STORAGE_KEYS.REQUIREMENTS, this.requirements, ids.requirements);
      this.pos = drop(STORAGE_KEYS.POS, this.pos, ids.pos);
      this.challans = drop(STORAGE_KEYS.CHALLANS, this.challans, ids.challans);
      this.grns = drop(STORAGE_KEYS.GRNS, this.grns, ids.grns);
      this.invoices = drop(STORAGE_KEYS.INVOICES, this.invoices, ids.invoices);
      this.payments = [...drop(STORAGE_KEYS.PAYMENTS, this.payments, ids.payments), ...plan.rebuilt];
      // Money actually paid stays in Payments, paid, as what the vendor owes back (QA 1112, J5)
      const keptIds = new Set(plan.keptAsCredit.map((k) => k.id));
      const keptFromPOs = this.payments.filter((p) => keptIds.has(p.id)).map((p) => p.po_id);
      this.payments = this.payments.map((p) =>
        keptIds.has(p.id) ? keptCreditRow(p, { rootLabel: plan.root.label, remark: note, at: now, byName: actor.name }) : p
      );
      this.advancePayments = drop(STORAGE_KEYS.ADVANCE, this.advancePayments, ids.advances);
      this.purchaseReturns = drop(STORAGE_KEYS.RETURNS, this.purchaseReturns, ids.returns);

      // A requirement's advance stays with it, no longer linked to the PO that went
      for (const adv of this.advancePayments.filter((a) => plan.unlinkAdvanceIds.includes(a.id))) {
        delete adv.po_id;
        delete adv.po_number;
        adv.updated_at = now;
      }
      // A requirement that loses its POs goes back to awaiting a PO
      for (const req of this.requirements.filter((r) => plan.requirementsLosingPO.includes(r.id))) {
        const kept = (req.po_ids ?? (req.po_id ? [req.po_id] : [])).filter((poId) => !ids.pos.has(poId));
        const stillLinked = this.pos.filter((p) => p.requirement_id === req.id).map((p) => p.id);
        const left = [...new Set([...kept, ...stillLinked])];
        if (left.length > 0) {
          req.po_ids = left;
          req.po_id = left[0];
        } else {
          delete req.po_ids;
          delete req.po_id;
        }
        req.updated_at = now;
      }
      // A challan whose receipt goes is waiting to be received again
      const reopenedChallans = new Set<string>();
      for (const challan of this.challans) {
        const lost = goingGrns.some((g) => g.challan_id === challan.id);
        const left = this.grns.some((g) => g.challan_id === challan.id);
        if (lost && !left && (challan.status === 'Received' || challan.status === 'Discrepancy')) {
          challan.status = 'Dispatched';
          delete challan.received_at;
          delete challan.received_by_name;
          challan.lines = challan.lines.map((l) => {
            const line = { ...l };
            delete line.qty_received_site;
            delete line.short_choice;
            return line;
          });
          reopenedChallans.add(challan.id);
        }
      }
      // A shortfall closed by a receipt that goes is open again (client 11 Dec, item 10b)
      const reopenedShort: string[] = [];
      for (const po of this.pos.filter((p) => (p.short_closures ?? []).length > 0)) {
        const kept = po.short_closures!.filter(
          (c) => !(c.grn_id && ids.grns.has(c.grn_id)) && !(c.challan_id && (ids.challans.has(c.challan_id) || reopenedChallans.has(c.challan_id)))
        );
        if (kept.length === po.short_closures!.length) continue;
        po.short_closures = kept;
        po.updated_at = now;
        reopenedShort.push(po.id);
      }
      // A PO that keeps going takes its status from what is still received against it
      const touchedPOs = new Set([...goingGrns.map((g) => g.po_id), ...goingChallans.map((c) => c.po_id), ...reopenedShort]);
      for (const po of this.pos.filter((p) => touchedPOs.has(p.id))) {
        if (po.status !== 'Issued' && po.status !== 'Partially Received' && po.status !== 'Received') continue;
        const status = poReceiptStatus(poDeliveryMatrix(po, this.challans, this.grns)) ?? 'Issued';
        if (status !== po.status) {
          po.status = status;
          po.updated_at = now;
        }
      }

      this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
      this.save(STORAGE_KEYS.POS, this.pos);
      this.save(STORAGE_KEYS.CHALLANS, this.challans);
      this.save(STORAGE_KEYS.GRNS, this.grns);
      this.save(STORAGE_KEYS.INVOICES, this.invoices);
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);
      this.save(STORAGE_KEYS.ADVANCE, this.advancePayments);
      this.save(STORAGE_KEYS.RETURNS, this.purchaseReturns);
      const settle = new Set([...plan.rebuilt.map((p) => p.po_id), ...goingPayments.map((p) => p.po_id), ...keptFromPOs]);
      settle.forEach((poId) => this.pos.some((p) => p.id === poId) && this.syncInvoiceSettlement(poId));

      // Numbers are never used again, though the records holding them leave this device
      this.rememberHighestNumbers(
        highestRecordNumbers([
          ...ids.requirements,
          ...ids.grns,
          ...ids.payments,
          ...goingPayments.map((p) => p.po_number),
          ...plan.entries.filter((e) => e.kind === 'po').map((e) => e.label),
          ...(kind === 'po' ? [plan.root.label] : []),
        ])
      );
    }

    this.logAudit({
      entity_type: kind === 'challan' || kind === 'grn' ? 'grn' : kind === 'invoice' || kind === 'payment' ? 'payment' : kind,
      entity_id: id,
      action: 'ENTRY_DELETED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${plan.root.label} deleted${plan.entries.length > 0 ? ` with ${plan.entries.length} more` : ''}: ${note}`,
      metadata: {
        kind,
        root: plan.root,
        entries: plan.entries,
        remark: note,
        paid: plan.paid,
        kept_as_credit: plan.keptAsCredit,
        creditors_fall: plan.creditorsFall,
        back_to_awaiting_po: plan.backToAwaitingPO,
        rebuilt_payment_ids: plan.rebuilt.map((p) => p.id),
      },
    });
    this.notify();
    return plan;
  }

  /** The deletes made, newest first, from the audit log: the Director's "Deleted entries" list. */
  public getDeletedEntries(): AuditLog[] {
    this.init();
    return this.auditLogs.filter((log) => log.action === 'ENTRY_DELETED');
  }

  public getPurchasePersonForRequirement(req: Pick<SiteRequirement, 'item_category' | 'purchase_person_id' | 'purchase_person_name'>): UserProfile | undefined {
    this.init();
    const persons = purchasePersons(this.users);
    if (req.purchase_person_id) {
      const picked = persons.find((u) => u.id === req.purchase_person_id);
      if (picked) return picked;
    }
    const name = this.purchaseHeadForRequirement(req);
    const key = name ? normaliseName(name) : '';
    if (!key) return undefined;
    const named = persons.filter((u) => {
      const n = normaliseName(u.name);
      return Boolean(n && (n.includes(key) || key.includes(n)));
    });
    return named.length === 1 ? named[0] : undefined;
  }

  public updateUserScope(
    userId: string,
    scope: {
      assigned_site_ids?: string[];
      assigned_materials?: string[];
    }
  ): UserProfile | undefined {
    this.init();
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;

    if (scope.assigned_site_ids !== undefined) {
      user.assigned_site_ids = scope.assigned_site_ids;
      user.site_id = scope.assigned_site_ids[0];
    }
    if (scope.assigned_materials !== undefined) {
      user.assigned_materials = scope.assigned_materials;
    }
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.notify();
    return user;
  }

  /**
   * Deletes an account: the Director only, never their own. It can no longer sign in, its signed-in phones are
   * signed out, and it leaves every phone at its next sync; what the person entered stays, under their name.
   * Sent to the server at once and kept only once the server has it, as no later save of the users would carry an
   * account that has left the list.
   */
  public async deleteUser(userId: string, actor: Pick<UserProfile, 'id' | 'name' | 'role'>): Promise<void> {
    this.init();
    if (actor.role !== 'director') throw new Error('Only the Director deletes accounts.');
    if (userId === actor.id) throw new Error('You cannot delete your own account.');
    const user = this.users.find((u) => u.id === userId);
    if (!user) throw new Error('This account no longer exists.');

    const now = new Date().toISOString();
    const deleted: UserProfile = { ...user, deleted_at: now, updated_at: now };
    if (this.enableRemoteSync && typeof window !== 'undefined') {
      if (!navigator.onLine) throw new Error('Connect to the internet to delete an account.');
      const result = await this.enqueuePush(() => this.pushViaApi(STORAGE_KEYS.USERS, [deleted]));
      const refusal = result?.rejected.get(userId);
      if (refusal) throw new Error(refusal);
      if (!result || result.retry.size > 0) throw new Error('Could not delete the account. Please try again.');
    }

    this.users = this.users.filter((u) => u.id !== userId);
    this.syncedJson[STORAGE_KEYS.USERS]?.delete(userId);
    this.writeLocal(STORAGE_KEYS.USERS, this.users);
    this.logAudit({
      entity_type: 'user',
      entity_id: userId,
      action: 'USER_DELETED',
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      comment: `${actor.name} deleted the account of ${user.name} (${roleName(user.role)}, ${user.phone}).`,
    });
    this.notify();
  }

  public updateUserDetails(
    userId: string,
    updates: { name?: string; phone?: string },
    actorId: string,
    actorRole: UserRole
  ): UserProfile | undefined {
    this.init();
    if (actorRole !== 'director' && actorId !== userId) {
      throw new Error('Only Admin (Director) or the account owner can edit profile details.');
    }
    const user = this.users.find((u) => u.id === userId);
    if (!user) return undefined;

    if (updates.name !== undefined) {
      const trimmedName = updates.name.trim();
      if (!trimmedName) {
        throw new Error('Name cannot be empty.');
      }
      user.name = trimmedName;
    }
    if (updates.phone !== undefined) {
      const trimmedPhone = updates.phone.trim();
      if (trimmedPhone.replace(/\D/g, '').length < 10) {
        throw new Error('Please enter a valid 10-digit contact number.');
      }
      user.phone = trimmedPhone;
    }

    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.notify();
    return user;
  }

}

// A view-only login changes nothing (Sunny, 23 Dec): each method that changes records refuses it before doing anything
for (const name of STORE_CHANGES) {
  const methods = DatabaseStore.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const change = methods[name];
  methods[name] = function (this: DatabaseStore, ...args: unknown[]) {
    if (this.isViewOnlyDevice()) throw new ViewOnlyError();
    return change.apply(this, args);
  };
}

export const dbStore = new DatabaseStore();

