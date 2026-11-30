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
  Invoice,
  PurchaseReturn,
  PORevision,
  UserItemPermission,
  FinalChecklistStatus,
  UserProfile,
} from '@/types';
import { apiFetch } from './api-client';
import { isInHouseStoreCategory } from './inhouse-store';
import {
  isDirectNeonConfigured,
  fetchEntitiesDirectFromNeon,
  upsertEntitiesDirectToNeon,
} from './neon-browser-fallback';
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
  REVISIONS: 'siteprocure_po_revisions',
  PERMISSIONS: 'siteprocure_permissions',
  USERS: 'siteprocure_users',
};

type StoreListener = () => void;
type RealtimeNotificationListener = (payload: {
  type: 'NEW_REQUIREMENT' | 'REQUIREMENT_APPROVED' | 'GRN_CREATED' | 'PAYMENT_DUE' | 'PAYMENT_APPROVED' | 'NEW_SITE_PROPOSAL';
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
  private poRevisions: PORevision[] = [];
  private userItemPermissions: UserItemPermission[] = [];
  private users: UserProfile[] = [];
  private checklistOverrides: Record<string, { reason: string; by: string; at: string }> = {};

  private listeners: Set<StoreListener> = new Set();
  private notificationListeners: Set<RealtimeNotificationListener> = new Set();
  private initialized: boolean = false;
  private enableRemoteSync: boolean = false;
  private syncTimers: Record<string, ReturnType<typeof setTimeout>> = {};
  private lastHydratedAt: string | null = null;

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
        this.requirements = this.load(STORAGE_KEYS.REQUIREMENTS, INITIAL_REQUIREMENTS);
        this.pos = this.load(STORAGE_KEYS.POS, INITIAL_POS);
        this.grns = this.load(STORAGE_KEYS.GRNS, INITIAL_GRNS);
        this.payments = this.load(STORAGE_KEYS.PAYMENTS, INITIAL_PAYMENTS);
        this.advancePayments = this.load(STORAGE_KEYS.ADVANCE, INITIAL_ADVANCE_PAYMENTS);
        this.stockLedger = this.load(STORAGE_KEYS.STOCK, INITIAL_STOCK_LEDGER);
        this.dieselLogs = this.load(STORAGE_KEYS.DIESEL, INITIAL_DIESEL_LOGS);
        this.auditLogs = this.load(STORAGE_KEYS.AUDIT, INITIAL_AUDIT_LOGS);
        this.challans = this.load(STORAGE_KEYS.CHALLANS, INITIAL_CHALLANS);
        this.invoices = this.load(STORAGE_KEYS.INVOICES, INITIAL_INVOICES);
        this.purchaseReturns = this.load(STORAGE_KEYS.RETURNS, INITIAL_PURCHASE_RETURNS);
        this.poRevisions = this.load(STORAGE_KEYS.REVISIONS, INITIAL_PO_REVISIONS);
        this.userItemPermissions = this.load(STORAGE_KEYS.PERMISSIONS, INITIAL_USER_ITEM_PERMISSIONS);
        this.users = this.load(
          STORAGE_KEYS.USERS,
          DEMO_USERS.map((u) => ({ ...u, pin: u.pin || '1234', account_status: 'Approved' as const }))
        );
        // Ensure live Admin Karan is present and remove legacy demo accounts
        const liveDemoIds = new Set(DEMO_USERS.map((u) => u.id));
        this.users = this.users.filter(
          (u) => liveDemoIds.has(u.id) || !u.id.startsWith('user-pm-') && !['user-engineer', 'user-purchaser', 'user-director', 'user-store', 'user-yogesh', 'user-spares', 'user-anay'].includes(u.id)
        );
        DEMO_USERS.forEach((demo) => {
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
            this.sites[idx].name = initSite.name;
            this.sites[idx].address = initSite.address;
            this.sites[idx].incharge_name = initSite.incharge_name;
            this.sites[idx].incharge_phone = initSite.incharge_phone;
            if (initSite.remarks) this.sites[idx].remarks = initSite.remarks;
          }
        });

        INITIAL_ITEMS.forEach((initItem) => {
          const idx = this.items.findIndex((i) => i.id === initItem.id || i.category === initItem.category);
          if (idx === -1) {
            this.items.push(initItem);
          } else {
            this.items[idx].responsible_person = initItem.responsible_person;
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

  private save(key: string, data: unknown) {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(key, JSON.stringify(data));
        if (this.enableRemoteSync && navigator.onLine) {
          this.scheduleRemoteSync(key, data);
        }
      } catch (err) {
        console.warn('Storage save failed:', err);
      }
    }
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
    if (typeof window === 'undefined' || !navigator.onLine || !Array.isArray(data) || data.length === 0) {
      return false;
    }
    try {
      const chunkSize = 100;
      for (let i = 0; i < data.length; i += chunkSize) {
        const items = data.slice(i, i + chunkSize).map((record) => ({
          collection: collectionKey,
          record,
        }));
        const res = await apiFetch('/api/neon/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        });
        if (!res.ok) {
          if (isDirectNeonConfigured()) {
            return upsertEntitiesDirectToNeon(
              collectionKey,
              data as Array<{ id?: string; site_id?: string; [key: string]: unknown }>
            );
          }
          return false;
        }
      }
      return true;
    } catch {
      if (isDirectNeonConfigured()) {
        try {
          return await upsertEntitiesDirectToNeon(
            collectionKey,
            data as Array<{ id?: string; site_id?: string; [key: string]: unknown }>
          );
        } catch {
          return false;
        }
      }
      return false;
    }
  }

  public async hydrateFromNeon(): Promise<boolean> {
    if (typeof window === 'undefined' || !navigator.onLine) return false;
    try {
      let json: {
        success?: boolean;
        collections?: Record<string, Array<{ id: string }>>;
        latestUpdatedAt?: string;
      } | null = null;

      try {
        const url = this.lastHydratedAt
          ? `/api/neon/sync?since=${encodeURIComponent(this.lastHydratedAt)}`
          : '/api/neon/sync';
        const res = await apiFetch(url, { cache: 'no-store' });
        if (res.ok) {
          json = await res.json();
        }
      } catch {
        // Fallback to direct Neon browser client if configured
      }

      if (!json?.success && isDirectNeonConfigured()) {
        const direct = await fetchEntitiesDirectFromNeon(undefined, this.lastHydratedAt || undefined);
        if (direct) {
          json = {
            success: true,
            collections: direct.collections as Record<string, Array<{ id: string }>>,
            latestUpdatedAt: direct.latestUpdatedAt,
          };
        }
      }

      if (!json?.success || !json.collections) return false;

      if (json.latestUpdatedAt) {
        this.lastHydratedAt = json.latestUpdatedAt;
      }

      const collections = json.collections as Record<string, Array<{ id: string }>>;
      if (Object.keys(collections).length === 0) return true;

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
          localStorage.setItem(STORAGE_KEYS.SITES, JSON.stringify(this.sites));
        }
        if (collections[STORAGE_KEYS.ITEMS]) {
          this.items = mergeById(this.items, collections[STORAGE_KEYS.ITEMS] as ItemMaster[]);
          localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(this.items));
        }
        if (collections[STORAGE_KEYS.VENDORS]) {
          this.vendors = mergeById(this.vendors, collections[STORAGE_KEYS.VENDORS] as VendorMaster[]);
          localStorage.setItem(STORAGE_KEYS.VENDORS, JSON.stringify(this.vendors));
        }
        if (collections[STORAGE_KEYS.REQUIREMENTS]) {
          this.requirements = mergeById(this.requirements, collections[STORAGE_KEYS.REQUIREMENTS] as SiteRequirement[]);
          localStorage.setItem(STORAGE_KEYS.REQUIREMENTS, JSON.stringify(this.requirements));
        }
        if (collections[STORAGE_KEYS.POS]) {
          this.pos = mergeById(this.pos, collections[STORAGE_KEYS.POS] as PurchaseOrder[]);
          localStorage.setItem(STORAGE_KEYS.POS, JSON.stringify(this.pos));
        }
        if (collections[STORAGE_KEYS.GRNS]) {
          this.grns = mergeById(this.grns, collections[STORAGE_KEYS.GRNS] as GoodsReceiptNote[]);
          localStorage.setItem(STORAGE_KEYS.GRNS, JSON.stringify(this.grns));
        }
        if (collections[STORAGE_KEYS.CHALLANS]) {
          this.challans = mergeById(this.challans, collections[STORAGE_KEYS.CHALLANS] as Challan[]);
          localStorage.setItem(STORAGE_KEYS.CHALLANS, JSON.stringify(this.challans));
        }
        if (collections[STORAGE_KEYS.INVOICES]) {
          this.invoices = mergeById(this.invoices, collections[STORAGE_KEYS.INVOICES] as Invoice[]);
          localStorage.setItem(STORAGE_KEYS.INVOICES, JSON.stringify(this.invoices));
        }
        if (collections[STORAGE_KEYS.PAYMENTS]) {
          this.payments = mergeById(this.payments, collections[STORAGE_KEYS.PAYMENTS] as PaymentRecord[]);
          localStorage.setItem(STORAGE_KEYS.PAYMENTS, JSON.stringify(this.payments));
        }
        if (collections[STORAGE_KEYS.ADVANCE]) {
          this.advancePayments = mergeById(this.advancePayments, collections[STORAGE_KEYS.ADVANCE] as AdvancePaymentRecord[]);
          localStorage.setItem(STORAGE_KEYS.ADVANCE, JSON.stringify(this.advancePayments));
        }
        if (collections[STORAGE_KEYS.STOCK]) {
          this.stockLedger = mergeById(this.stockLedger, collections[STORAGE_KEYS.STOCK] as StockLedgerEntry[]);
          localStorage.setItem(STORAGE_KEYS.STOCK, JSON.stringify(this.stockLedger));
        }
        if (collections[STORAGE_KEYS.DIESEL]) {
          this.dieselLogs = mergeById(this.dieselLogs, collections[STORAGE_KEYS.DIESEL] as DieselConsumptionEntry[]);
          localStorage.setItem(STORAGE_KEYS.DIESEL, JSON.stringify(this.dieselLogs));
        }
        if (collections[STORAGE_KEYS.AUDIT]) {
          this.auditLogs = mergeById(this.auditLogs, collections[STORAGE_KEYS.AUDIT] as AuditLog[]);
          localStorage.setItem(STORAGE_KEYS.AUDIT, JSON.stringify(this.auditLogs));
        }
        if (collections[STORAGE_KEYS.RETURNS]) {
          this.purchaseReturns = mergeById(this.purchaseReturns, collections[STORAGE_KEYS.RETURNS] as PurchaseReturn[]);
          localStorage.setItem(STORAGE_KEYS.RETURNS, JSON.stringify(this.purchaseReturns));
        }
        if (collections[STORAGE_KEYS.REVISIONS]) {
          this.poRevisions = mergeById(this.poRevisions, collections[STORAGE_KEYS.REVISIONS] as PORevision[]);
          localStorage.setItem(STORAGE_KEYS.REVISIONS, JSON.stringify(this.poRevisions));
        }
        if (collections[STORAGE_KEYS.USERS]) {
          this.users = mergeById(this.users, collections[STORAGE_KEYS.USERS] as UserProfile[]);
          localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(this.users));
        }
        if (collections[STORAGE_KEYS.PERMISSIONS]) {
          this.userItemPermissions = mergeById(this.userItemPermissions, collections[STORAGE_KEYS.PERMISSIONS] as UserItemPermission[]);
          localStorage.setItem(STORAGE_KEYS.PERMISSIONS, JSON.stringify(this.userItemPermissions));
        }
      } finally {
        this.enableRemoteSync = prevRemoteSync;
      }

      this.notify();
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
    this.poRevisions = [...INITIAL_PO_REVISIONS];
    this.userItemPermissions = [...INITIAL_USER_ITEM_PERMISSIONS];
    this.checklistOverrides = {};

    if (typeof window !== 'undefined') {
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
    this.listeners.forEach((listener) => listener());
  }

  public broadcastNotification(payload: {
    type: 'NEW_REQUIREMENT' | 'REQUIREMENT_APPROVED' | 'GRN_CREATED' | 'PAYMENT_DUE' | 'PAYMENT_APPROVED' | 'NEW_SITE_PROPOSAL';
    title: string;
    message: string;
    data: unknown;
    targetRoles?: UserRole[];
    targetUserIds?: string[];
    targetNames?: string[];
  }) {
    this.notificationListeners.forEach((listener) => listener(payload));
  }

  public getResponsiblePurchaseHead(category?: string): string | undefined {
    this.init();
    if (!category) return undefined;
    const target = category.trim().toLowerCase();
    const matchedItem = this.items.find(
      (it) =>
        it.category.toLowerCase() === target ||
        target.includes(it.category.toLowerCase()) ||
        it.category.toLowerCase().includes(target)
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
      comment: `Construction site ${site.name} (${site.code}) approved by admin for project operations.`,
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
      comment: `Construction site proposal ${site.name} (${site.code}) rejected: ${site.rejection_reason}`,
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
        ? `New construction site registered & approved: ${newSite.name} (${newSite.code})`
        : `New construction site proposal submitted: ${newSite.name} (${newSite.code}) - Pending Admin Approval`,
    });

    if (!autoApprove) {
      this.broadcastNotification({
        type: 'NEW_SITE_PROPOSAL',
        title: `New Construction Site Added: ${newSite.name} (${newSite.code})`,
        message: `${creatorName} added new construction site "${newSite.name}". Director approval required.`,
        data: newSite,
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

  public getVendors(): VendorMaster[] {
    this.init();
    return this.vendors;
  }

  public getVendorsForCategory(category?: string): VendorMaster[] {
    this.init();
    if (!category || category === 'all') return this.vendors;
    const target = category.trim().toLowerCase();
    return this.vendors.filter((v) => {
      const cats = [v.category, ...(v.categories || [])].filter(Boolean) as string[];
      return cats.some(
        (c) => c.toLowerCase() === target || c.toLowerCase().includes(target) || target.includes(c.toLowerCase())
      );
    });
  }

  public addVendor(vendorData: Omit<VendorMaster, 'id' | 'last_rates'>): VendorMaster {
    const newVendor: VendorMaster = {
      id: `vendor-${Date.now()}`,
      ...vendorData,
      last_rates: [],
    };
    this.vendors = [...this.vendors, newVendor];
    this.save(STORAGE_KEYS.VENDORS, this.vendors);
    this.notify();
    return newVendor;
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

  public createRequirement(
    reqData: Omit<SiteRequirement, 'id' | 'created_at' | 'updated_at'>,
    actorRole: UserRole = 'site_engineer'
  ): SiteRequirement {
    const count = this.requirements.length + 1;
    const padded = String(count).padStart(3, '0');
    const id = `REQ-2026-${padded}`;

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
      comment: `Raised requirement for ${newReq.item_category} (${newReq.priority.toUpperCase()})`,
    });

    // Route requirement notification exclusively to the respective Purchase Head (no other Purchase Head or Admin)
    if (newReq.status !== 'Draft') {
      const respectiveHead = this.getResponsiblePurchaseHead(newReq.item_category);
      this.broadcastNotification({
        type: 'NEW_REQUIREMENT',
        title: `New Requirement: ${newReq.item_category}`,
        message:
          newReq.status === 'Submitted'
            ? `${newReq.requested_by_name} raised request at ${newReq.site_name} (Awaiting Purchase Head Approval)`
            : `${newReq.requested_by_name} raised request at ${newReq.site_name} (Ready for PO)`,
        data: newReq,
        targetRoles: ['purchase_head'],
        targetNames: respectiveHead ? [respectiveHead] : undefined,
      });
    }

    this.notify();
    return newReq;
  }

  public updateRequirementStatus(
    id: string,
    newStatus: RequirementStatus,
    comment?: string,
    actorName: string = 'Yogesh Sir',
    actorRole: UserRole = 'purchase_head'
  ): SiteRequirement | undefined {
    const req = this.requirements.find((r) => r.id === id);
    if (!req) return undefined;

    if (
      (newStatus === 'Approved' || newStatus === 'Rejected') &&
      actorRole !== 'purchase_head' &&
      actorRole !== 'director'
    ) {
      throw new Error('Only Purchase Head or Director can approve or reject requirements.');
    }

    const oldStatus = req.status;
    req.status = newStatus;
    req.approval_comment = comment || req.approval_comment;
    req.reviewed_by = actorName;
    req.reviewed_at = new Date().toISOString();
    req.updated_at = new Date().toISOString();

    this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);

    this.logAudit({
      entity_type: 'requirement',
      entity_id: id,
      action: 'STATUS_CHANGED',
      from_status: oldStatus,
      to_status: newStatus,
      actor_id: 'actor',
      actor_name: actorName,
      actor_role: actorRole,
      comment: comment || `Status updated from ${oldStatus} to ${newStatus}`,
    });

    if (newStatus === 'Approved') {
      this.broadcastNotification({
        type: 'REQUIREMENT_APPROVED',
        title: `Requirement Approved: ${req.id}`,
        message: `${req.item_category} approved by ${actorName}. Ready for PO creation.`,
        data: req,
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
    const id = `ADV-2026-${String(this.advancePayments.length + 1).padStart(3, '0')}`;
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
      comment: `Advance payment of ₹${data.amount.toLocaleString('en-IN')} marked as ${data.status} (UTR: ${data.utr_reference})`,
    });

    this.notify();
    return newAdv;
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

  public createPO(
    poData: Omit<PurchaseOrder, 'id' | 'po_number' | 'created_at' | 'updated_at'>,
    creatorName: string = 'Alok Khandelwal',
    creatorRole: UserRole = 'purchaser'
  ): PurchaseOrder {
    this.init();
    const isInHousePurchase =
      Boolean(poData.is_inhouse_store) ||
      (!poData.requirement_id &&
        poData.items.length > 0 &&
        poData.items.every((it) => isInHouseStoreCategory(it.category || it.item_name)));

    if (!isInHousePurchase) {
      if (!poData.requirement_id) {
        throw new Error('Purchase Order cannot be created without an approved requirement.');
      }
      const linkedReq = this.requirements.find((r) => r.id === poData.requirement_id);
      if (!linkedReq) {
        throw new Error(`Requirement ${poData.requirement_id} not found.`);
      }
      if (linkedReq.status !== 'Approved') {
        throw new Error(
          `Purchase Order cannot be created: Requirement ${linkedReq.id} is "${linkedReq.status}" and must be approved by the Purchase Head first.`
        );
      }
    }

    const count = this.pos.length + 42;
    const poNumber = `PO-2026-${String(count).padStart(4, '0')}`;
    const id = poNumber;

    const newPO: PurchaseOrder = {
      id,
      po_number: poNumber,
      ...poData,
      is_inhouse_store: isInHousePurchase || undefined,
      challan_required: isInHousePurchase ? false : poData.challan_required,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    this.pos = [newPO, ...this.pos];
    this.save(STORAGE_KEYS.POS, this.pos);

    // Link PO to source requirement if present
    if (newPO.requirement_id) {
      const req = this.requirements.find((r) => r.id === newPO.requirement_id);
      if (req) {
        req.po_id = id;
        this.save(STORAGE_KEYS.REQUIREMENTS, this.requirements);
      }

      // Also link any advance payment for this requirement to this PO
      const adv = this.advancePayments.find((a) => a.requirement_id === newPO.requirement_id);
      if (adv) {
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
              date: new Date().toISOString().split('T')[0],
            },
            ...vendor.last_rates.slice(0, 4),
          ];
        });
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

    this.notify();
    return po;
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

  public createGRN(
    grnData: Omit<GoodsReceiptNote, 'id' | 'created_at'>,
    actorName: string = 'Ramesh Mohanty',
    actorRole: UserRole = 'site_engineer'
  ): GoodsReceiptNote {
    const count = this.grns.length + 105;
    const id = `GRN-2026-${String(count).padStart(4, '0')}`;

    const newGRN: GoodsReceiptNote = {
      id,
      ...grnData,
      created_at: new Date().toISOString(),
    };

    this.grns = [newGRN, ...this.grns];
    this.save(STORAGE_KEYS.GRNS, this.grns);

    // Update parent PO status to Partially Received or Received
    const po = this.pos.find((p) => p.id === newGRN.po_id || p.po_number === newGRN.po_number);
    if (po) {
      if (newGRN.balance_remaining <= 0) {
        po.status = 'Received';
      } else {
        po.status = 'Partially Received';
      }
      this.save(STORAGE_KEYS.POS, this.pos);
    }

    // Update Stock Ledger (received_qty increase)
    const stock = this.stockLedger.find(
      (s) => s.site_id === newGRN.site_id && (s.item_name.includes(newGRN.item_name) || newGRN.item_name.includes(s.item_name))
    );
    if (stock) {
      stock.received_qty += newGRN.qty_received;
      stock.updated_at = new Date().toISOString();
      this.save(STORAGE_KEYS.STOCK, this.stockLedger);
    }

    // Check if Payment Task should be generated for Purchaser
    const existingPayment = this.payments.find((p) => p.po_id === newGRN.po_id);
    if (po && !existingPayment) {
      const estimatedValue = (po.grand_total / po.items[0]?.quantity || 1) * newGRN.qty_received;
      const match = {
        po_amount: po.grand_total,
        grn_calculated_value: Math.round(estimatedValue),
        bill_amount: Math.round(estimatedValue),
        is_matched: true,
        variance_percentage: 0.0,
        warnings: [] as string[],
      };

      const payCount = this.payments.length + 89;
      const payId = `PAY-2026-${String(payCount).padStart(4, '0')}`;
      const newPayment: PaymentRecord = {
        id: payId,
        po_id: po.id,
        po_number: po.po_number,
        grn_ids: [newGRN.id],
        site_id: newGRN.site_id,
        site_name: newGRN.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        vendor_bank_account: '50200012345678',
        vendor_ifsc: 'HDFC0000123',
        po_value: po.grand_total,
        advance_adjusted: po.advance_amount_paid,
        net_payable: Math.max(0, estimatedValue - po.advance_amount_paid),
        grn_quantity_verified: newGRN.qty_received,
        bill_number: `INV-${newGRN.vehicle_number.replace(/[^a-zA-Z0-9]/g, '')}`,
        bill_amount: Math.round(estimatedValue),
        bill_photo_url: newGRN.attachments.bill,
        three_way_match: match,
        status: 'Pending',
        approval_requested_at: new Date().toISOString(),
        amount_to_pay: Math.max(0, estimatedValue - po.advance_amount_paid),
        amount_paid: 0,
        is_partial: newGRN.balance_remaining > 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      this.payments = [newPayment, ...this.payments];
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);

      // Trigger "Payment Due" task notification for purchaser
      this.broadcastNotification({
        type: 'PAYMENT_DUE',
        title: `Payment Due: ${po.po_number}`,
        message: `${newGRN.qty_received} ${newGRN.unit} received via ${newGRN.vehicle_number}. Payment 3-way match task generated.`,
        data: newPayment,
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
    });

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

    this.broadcastNotification({
      type: 'PAYMENT_APPROVED',
      title: `Payment Approved: ${payment.po_number}`,
      message: `Director approved payment release of ₹${payment.amount_to_pay.toLocaleString('en-IN')}`,
      data: payment,
    });

    this.notify();
    return payment;
  }

  public markPaymentPaid(
    id: string,
    amount: number,
    mode: PaymentMode,
    utr: string,
    proofUrl: string,
    isPartial: boolean,
    paidBy: string,
    remarks?: string,
    deductions?: { tdsRate?: number; retentionAmount?: number }
  ): PaymentRecord | undefined {
    this.init();
    const payment = this.payments.find((p) => p.id === id);
    if (!payment) return undefined;

    const linkedPO = this.pos.find((p) => p.id === payment.po_id);
    if (linkedPO?.requires_director_reapproval) {
      throw new Error(
        `PO ${linkedPO.po_number} exceeded the 10% revision threshold and requires Director Re-Approval before payment release.`
      );
    }

    const tdsRate = deductions?.tdsRate ?? 0;
    const tdsAmount = tdsRate > 0 ? Math.round((amount * tdsRate) / 100) : 0;
    const retentionAmount = Math.max(0, deductions?.retentionAmount ?? 0);
    const settledCredit = amount + tdsAmount + retentionAmount;

    payment.status = isPartial ? 'Partially Paid' : 'Paid';
    payment.amount_paid = (payment.amount_paid || 0) + amount;
    payment.paid_amount = payment.amount_paid;
    payment.tds_rate = tdsRate;
    payment.tds_amount = (payment.tds_amount || 0) + tdsAmount;
    payment.retention_amount = (payment.retention_amount || 0) + retentionAmount;
    payment.balance_outstanding = Math.max(
      0,
      payment.amount_to_pay - (payment.amount_paid + (payment.tds_amount || 0) + (payment.retention_amount || 0))
    );
    payment.payment_mode = mode;
    payment.utr_number = utr;
    payment.reference_number = utr;
    payment.payment_proof_url = proofUrl;
    payment.paid_by = paidBy;
    payment.payment_date = new Date().toISOString().split('T')[0];
    payment.is_partial = isPartial;
    if (remarks) payment.remarks = remarks;
    payment.updated_at = new Date().toISOString();

    // Update site spent amount with gross settled value
    const site = this.sites.find((s) => s.id === payment.site_id);
    if (site) {
      site.spent_amount += settledCredit;
      this.save(STORAGE_KEYS.SITES, this.sites);
    }

    this.save(STORAGE_KEYS.PAYMENTS, this.payments);

    this.logAudit({
      entity_type: 'payment',
      entity_id: payment.id,
      action: isPartial ? 'PARTIAL_PAYMENT' : 'STATUS_CHANGED',
      from_status: 'Approved',
      to_status: payment.status,
      actor_id: 'purchaser',
      actor_name: paidBy,
      actor_role: 'purchaser',
      comment: `Disbursed ₹${amount.toLocaleString('en-IN')} via ${mode} (UTR: ${utr}). Remaining: ₹${payment.balance_outstanding.toLocaleString('en-IN')}`,
    });

    this.notify();
    return payment;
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

    payment.status = 'Paid';
    payment.amount_paid = details.amountPaid;
    payment.payment_mode = details.mode;
    payment.utr_number = details.utr;
    payment.payment_proof_url = details.proofUrl;
    payment.paid_by = details.paidBy;
    payment.payment_date = new Date().toISOString().split('T')[0];
    payment.remarks = details.remarks || payment.remarks;
    payment.updated_at = new Date().toISOString();

    this.save(STORAGE_KEYS.PAYMENTS, this.payments);

    // Update site spent amount
    const site = this.sites.find((s) => s.id === payment.site_id);
    if (site) {
      site.spent_amount += details.amountPaid;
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
      comment: `Payment of ₹${details.amountPaid.toLocaleString('en-IN')} completed via ${details.mode} (UTR: ${details.utr})`,
    });

    this.notify();
    return payment;
  }

  // --- Stock & Diesel ---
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
      dieselStock.issued_qty += entry.litres_filled;
      dieselStock.updated_at = new Date().toISOString();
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
    const id = `CHAL-${Date.now()}`;
    const newChallan: Challan = {
      id,
      ...entry,
      created_at: new Date().toISOString(),
    };

    this.challans = [newChallan, ...this.challans];
    this.save(STORAGE_KEYS.CHALLANS, this.challans);

    // For REQ -> CHALLAN -> GRN (in-house store dispatch without PO), auto-create GRN for Site Engineer validation
    if (entry.requirement_id && !entry.po_id && entry.lines.length > 0) {
      const primaryLine = entry.lines[0];
      const grnId = `GRN-2026-${String(this.grns.length + 105).padStart(4, '0')}`;
      const qtyReceived = primaryLine.qty_sent_site || entry.actual_qty;
      const qtyOrdered = primaryLine.qty_required_po || qtyReceived;
      const newGRN: GoodsReceiptNote = {
        id: grnId,
        po_id: 'IN-HOUSE-STORE',
        po_number: 'IN-HOUSE-STORE',
        requirement_id: entry.requirement_id,
        site_id: entry.site_to_id,
        site_name: entry.site_to_name,
        item_name: primaryLine.item_name,
        unit: 'Nos',
        lot_number: 1,
        vehicle_number: entry.vehicle_number,
        qty_ordered: qtyOrdered,
        qty_received: qtyReceived,
        cumulative_received_so_far: qtyReceived,
        balance_remaining: Math.max(0, qtyOrdered - qtyReceived),
        discrepancy_flag: qtyReceived < qtyOrdered ? 'short' : qtyReceived > qtyOrdered ? 'excess' : 'exact',
        attachments: entry.attachments,
        attachment_timestamps: entry.attachment_timestamps || {},
        remarks: entry.remarks || `In-house store dispatch (${newChallan.challan_number})`,
        received_by_name: actorName,
        received_by_id: actorRole,
        site_validation_status: 'Pending',
        created_at: new Date().toISOString(),
      };
      this.grns = [newGRN, ...this.grns];
      this.save(STORAGE_KEYS.GRNS, this.grns);
    }

    // Update PO status based on lot delivery running totals
    const targetPO = this.pos.find((p) => p.id === entry.po_id);
    if (targetPO) {
      // Calculate cumulative sent for this PO across all challans
      const allChallansForPO = this.challans.filter((c) => c.po_id === targetPO.id);
      let totalRequired = 0;
      let totalSent = 0;

      targetPO.items.forEach((item) => {
        totalRequired += item.quantity;
      });

      allChallansForPO.forEach((c) => {
        c.lines.forEach((l) => {
          totalSent += l.qty_sent_site;
        });
      });

      if (totalSent >= totalRequired) {
        targetPO.status = 'Received';
      } else if (totalSent > 0) {
        targetPO.status = 'Partially Received';
      }
      targetPO.updated_at = new Date().toISOString();
      this.save(STORAGE_KEYS.POS, this.pos);
    }

    // Update Stock Ledger for site
    entry.lines.forEach((line) => {
      const stock = this.stockLedger.find(
        (s) => s.site_id === entry.site_to_id && s.item_name.toLowerCase().includes(line.item_name.toLowerCase())
      );
      if (stock) {
        stock.received_qty += line.qty_sent_site;
        stock.closing_stock = stock.opening_stock + stock.received_qty - stock.issued_qty;
        stock.updated_at = new Date().toISOString();
      }
    });
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);

    // Audit log
    this.logAudit({
      entity_type: 'grn',
      entity_id: id,
      action: 'CHALLAN_DELIVERY_RECORDED',
      actor_id: entry.created_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Delivery Challan ${entry.challan_number} recorded for vehicle ${entry.vehicle_number}. Actual Qty: ${entry.actual_qty}`,
    });

    this.notify();
    return newChallan;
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
    const id = `INV-${Date.now()}`;
    const newInvoice: Invoice = {
      id,
      ...entry,
      created_at: new Date().toISOString(),
    };

    this.invoices = [newInvoice, ...this.invoices];
    this.save(STORAGE_KEYS.INVOICES, this.invoices);

    this.logAudit({
      entity_type: 'payment',
      entity_id: id,
      action: 'INVOICE_UPLOADED',
      actor_id: entry.uploaded_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Vendor Invoice ${entry.invoice_number} uploaded for ₹${entry.amount.toLocaleString('en-IN')}`,
    });

    this.notify();
    return newInvoice;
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

    this.purchaseReturns = [newReturn, ...this.purchaseReturns];
    this.save(STORAGE_KEYS.RETURNS, this.purchaseReturns);

    // Reduce stock ledger
    entry.lines.forEach((line) => {
      const stock = this.stockLedger.find(
        (s) => s.site_id === entry.site_id && s.item_name.toLowerCase().includes(line.item_name.toLowerCase())
      );
      if (stock) {
        stock.received_qty = Math.max(0, stock.received_qty - line.qty_returned);
        stock.closing_stock = stock.opening_stock + stock.received_qty - stock.issued_qty;
        stock.updated_at = new Date().toISOString();
      }
    });
    this.save(STORAGE_KEYS.STOCK, this.stockLedger);

    // Reduce payable on payments table if exists
    const payment = this.payments.find((p) => p.po_id === entry.po_id);
    if (payment) {
      payment.net_payable = Math.max(0, payment.net_payable - entry.debit_note_amount);
      payment.amount_to_pay = Math.max(0, payment.amount_to_pay - entry.debit_note_amount);
      this.save(STORAGE_KEYS.PAYMENTS, this.payments);
    }

    this.logAudit({
      entity_type: 'po',
      entity_id: id,
      action: 'PURCHASE_RETURN_RAISED',
      actor_id: entry.created_by_id,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `Purchase Return ${newReturn.return_number} raised with Debit Note ${debitNoteNumber} for ₹${entry.debit_note_amount.toLocaleString('en-IN')}`,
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
    actorRole: UserRole
  ): PurchaseOrder {
    this.init();
    const poIndex = this.pos.findIndex((p) => p.id === poId);
    if (poIndex === -1) throw new Error('PO not found');

    const oldPO = this.pos[poIndex];
    const revNo = (oldPO.revision_number || 0) + 1;

    // Detect field changes for diff
    const changes: { field: string; old_value: unknown; new_value: unknown }[] = [];
    if (updatedPO.delivery_date && updatedPO.delivery_date !== oldPO.delivery_date) {
      changes.push({ field: 'Delivery Date', old_value: oldPO.delivery_date, new_value: updatedPO.delivery_date });
    }
    if (updatedPO.grand_total && updatedPO.grand_total !== oldPO.grand_total) {
      changes.push({ field: 'Grand Total', old_value: oldPO.grand_total, new_value: updatedPO.grand_total });
    }
    if (updatedPO.remarks && updatedPO.remarks !== oldPO.remarks) {
      changes.push({ field: 'Remarks', old_value: oldPO.remarks, new_value: updatedPO.remarks });
    }

    const previousTotal = oldPO.grand_total;
    const newTotal = updatedPO.grand_total || oldPO.grand_total;
    const percentageIncrease = previousTotal > 0 ? ((newTotal - previousTotal) / previousTotal) * 100 : 0;
    const requiresReapproval = percentageIncrease > 10;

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
    };

    this.poRevisions = [revision, ...this.poRevisions];
    this.save(STORAGE_KEYS.REVISIONS, this.poRevisions);

    const mergedPO: PurchaseOrder = {
      ...oldPO,
      ...updatedPO,
      revision_number: revNo,
      revisions: [revision, ...(oldPO.revisions || [])],
      requires_director_reapproval: requiresReapproval,
      updated_at: new Date().toISOString(),
    };

    this.pos[poIndex] = mergedPO;
    this.save(STORAGE_KEYS.POS, this.pos);

    this.logAudit({
      entity_type: 'po',
      entity_id: poId,
      action: 'PO_REVISED',
      actor_id: actorId,
      actor_name: actorName,
      actor_role: actorRole,
      comment: `PO ${oldPO.po_number} Rev.${revNo} saved: ${reason}. Total changed from ₹${previousTotal.toLocaleString('en-IN')} to ₹${newTotal.toLocaleString('en-IN')}`,
    });

    this.notify();
    return mergedPO;
  }

  public reapproveRevisedPO(
    poId: string,
    directorName: string,
    comment?: string
  ): PurchaseOrder | undefined {
    this.init();
    const poIndex = this.pos.findIndex((p) => p.id === poId);
    if (poIndex === -1) return undefined;

    const updated: PurchaseOrder = {
      ...this.pos[poIndex],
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

    this.notify();
    return updated;
  }

  // --- Final 5-Item Checklist & Overrides ---
  public getFinalChecklistStatus(poId: string): FinalChecklistStatus {
    this.init();
    const po = this.pos.find((p) => p.id === poId);
    const req = po ? this.requirements.find((r) => r.id === po.requirement_id) : undefined;
    const challans = this.challans.filter((c) => c.po_id === poId);
    const invoices = this.invoices.filter((i) => i.po_id === poId);
    const override = this.checklistOverrides[poId];

    const hasRequirement = Boolean(req || po?.requirement_id);
    const hasApproval = Boolean(req ? req.status !== 'Rejected' : true);
    const hasPO = Boolean(po && (po.status === 'Issued' || po.status === 'Partially Received' || po.status === 'Received'));
    const hasChallan = po?.challan_required === false || challans.length > 0;
    const hasInvoice = invoices.length > 0;
    const isAllPassed = hasRequirement && hasApproval && hasPO && hasChallan && hasInvoice;

    return {
      po_id: poId,
      po_number: po?.po_number || poId,
      has_requirement: hasRequirement,
      has_approval: hasApproval,
      has_po: hasPO,
      has_challan: hasChallan,
      has_invoice: hasInvoice,
      is_all_passed: isAllPassed || Boolean(override),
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

  public async hydrateUsersFromNeon(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      let remoteUsers: UserProfile[] | undefined;
      try {
        const res = await apiFetch(`/api/neon/sync?collection=${encodeURIComponent(STORAGE_KEYS.USERS)}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const json = await res.json();
          remoteUsers = json?.collections?.[STORAGE_KEYS.USERS] as UserProfile[] | undefined;
        }
      } catch {
        // Fallback to direct Neon browser client if configured
      }

      if (!remoteUsers && isDirectNeonConfigured()) {
        const direct = await fetchEntitiesDirectFromNeon(STORAGE_KEYS.USERS);
        remoteUsers = direct?.collections?.[STORAGE_KEYS.USERS] as UserProfile[] | undefined;
      }

      if (!Array.isArray(remoteUsers) || remoteUsers.length === 0) return;

      this.init();
      const map = new Map<string, UserProfile>();
      this.users.forEach((u) => map.set(u.id, u));
      remoteUsers.forEach((ru) => {
        const existing = map.get(ru.id);
        if (!existing || !existing.updated_at || !ru.updated_at || ru.updated_at >= existing.updated_at) {
          map.set(ru.id, ru);
        }
      });
      this.users = Array.from(map.values());
      localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(this.users));
      this.notify();
    } catch {
      // Ignore offline/network errors during login hydration
    }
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

  public registerUser(input: {
    name: string;
    phone: string;
    role: UserRole;
    pin: string;
    assigned_site_ids?: string[];
    assigned_materials?: string[];
    reports_to_head_id?: string;
    reports_to_head_name?: string;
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
        existing.pin = input.pin.trim();
        existing.account_status = input.role === 'director' ? 'Approved' : 'Pending';
        existing.approved_by_name = input.role === 'director' ? 'System Admin' : undefined;
        existing.approved_at = input.role === 'director' ? now : undefined;
        existing.assigned_site_ids = input.assigned_site_ids;
        existing.site_id = input.assigned_site_ids?.[0];
        existing.assigned_materials = input.assigned_materials;
        existing.reports_to_head_id = input.reports_to_head_id;
        existing.reports_to_head_name = input.reports_to_head_name;
        existing.updated_at = now;
        this.save(STORAGE_KEYS.USERS, this.users);
        this.notify();
      }
      return existing;
    }

    const isDirector = input.role === 'director';
    const newUser: UserProfile = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      phone: input.phone.trim(),
      role: input.role,
      pin: input.pin.trim(),
      account_status: isDirector ? 'Approved' : 'Pending',
      approved_by_name: isDirector ? 'System Admin' : undefined,
      approved_at: isDirector ? now : undefined,
      assigned_site_ids: input.assigned_site_ids,
      site_id: input.assigned_site_ids?.[0],
      assigned_materials: input.assigned_materials,
      reports_to_head_id: input.reports_to_head_id,
      reports_to_head_name: input.reports_to_head_name,
      updated_at: now,
    };

    this.users = [newUser, ...this.users];
    this.save(STORAGE_KEYS.USERS, this.users);

    if (newUser.account_status === 'Pending') {
      const targetRoles: UserRole[] =
        newUser.role === 'purchaser' ? ['director', 'purchase_head'] : ['director'];
      this.broadcastNotification({
        type: 'NEW_SITE_PROPOSAL',
        title: `New Account Approval: ${newUser.name}`,
        message: `${newUser.name} (${newUser.phone}) registered as ${newUser.role}. Approval required.`,
        data: newUser,
        targetRoles,
      });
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

  public updateUserScope(
    userId: string,
    scope: {
      assigned_site_ids?: string[];
      assigned_materials?: string[];
      reports_to_head_id?: string;
      reports_to_head_name?: string;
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
    if (scope.reports_to_head_id !== undefined) {
      user.reports_to_head_id = scope.reports_to_head_id;
      user.reports_to_head_name = scope.reports_to_head_name;
    }
    user.updated_at = new Date().toISOString();
    this.save(STORAGE_KEYS.USERS, this.users);
    this.notify();
    return user;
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

  public verifyUserLogin(phone: string, role: UserRole, pin: string): {
    ok: boolean;
    reason?: 'NOT_FOUND' | 'INVALID_PIN' | 'PENDING_APPROVAL' | 'REJECTED';
    user?: UserProfile;
  } {
    this.init();
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    const matched = this.users.find(
      (u) => u.phone.replace(/\D/g, '').slice(-10) === cleanPhone && u.role === role
    );
    if (!matched) {
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (matched.account_status === 'Pending') {
      return { ok: false, reason: 'PENDING_APPROVAL', user: matched };
    }
    if (matched.account_status === 'Rejected') {
      return { ok: false, reason: 'REJECTED', user: matched };
    }
    if ((matched.pin || '1234') !== pin.trim()) {
      return { ok: false, reason: 'INVALID_PIN', user: matched };
    }
    return { ok: true, user: matched };
  }
}

export const dbStore = new DatabaseStore();

