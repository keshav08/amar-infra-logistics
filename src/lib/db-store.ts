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
  PaymentStatus,
  UserRole,
} from '@/types';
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
} from './seed-data';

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
};

type StoreListener = () => void;
type RealtimeNotificationListener = (payload: {
  type: 'NEW_REQUIREMENT' | 'REQUIREMENT_APPROVED' | 'GRN_CREATED' | 'PAYMENT_DUE' | 'PAYMENT_APPROVED';
  title: string;
  message: string;
  data: unknown;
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

  private listeners: Set<StoreListener> = new Set();
  private notificationListeners: Set<RealtimeNotificationListener> = new Set();
  private initialized: boolean = false;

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
      } catch (err) {
        console.error('Error initializing store from localStorage:', err);
        this.resetToDefaults();
      }
    } else {
      this.resetToDefaults();
    }

    this.initialized = true;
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
      } catch (err) {
        console.warn('Storage save failed:', err);
      }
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
    type: 'NEW_REQUIREMENT' | 'REQUIREMENT_APPROVED' | 'GRN_CREATED' | 'PAYMENT_DUE' | 'PAYMENT_APPROVED';
    title: string;
    message: string;
    data: unknown;
  }) {
    this.notificationListeners.forEach((listener) => listener(payload));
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
  public getSites(): SiteMaster[] {
    this.init();
    return this.sites;
  }

  public addSite(siteData: Omit<SiteMaster, 'id' | 'open_requirements_count' | 'pending_pos_count' | 'pending_payments_count'>): SiteMaster {
    const newSite: SiteMaster = {
      id: `site-${siteData.code.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      ...siteData,
      open_requirements_count: 0,
      pending_pos_count: 0,
      pending_payments_count: 0,
    };
    this.sites = [...this.sites, newSite];
    this.save(STORAGE_KEYS.SITES, this.sites);
    this.logAudit({
      entity_type: 'site',
      entity_id: newSite.id,
      action: 'SITE_CREATED',
      actor_id: 'director',
      actor_name: 'Amar Singhania',
      actor_role: 'director',
      comment: `New construction site registered: ${newSite.name} (${newSite.code})`,
    });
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

    const newReq: SiteRequirement = {
      id,
      ...reqData,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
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

    // Broadcast real-time pop-up notification for Director & Purchaser
    if (newReq.status === 'Submitted') {
      this.broadcastNotification({
        type: 'NEW_REQUIREMENT',
        title: `New Requirement: ${newReq.item_category}`,
        message: `${newReq.requested_by_name} raised request at ${newReq.site_name}`,
        data: newReq,
      });
    }

    this.notify();
    return newReq;
  }

  public updateRequirementStatus(
    id: string,
    newStatus: RequirementStatus,
    comment?: string,
    actorName: string = 'Amar Singhania',
    actorRole: UserRole = 'director'
  ): SiteRequirement | undefined {
    const req = this.requirements.find((r) => r.id === id);
    if (!req) return undefined;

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
  public getAdvancePayments(): AdvancePaymentRecord[] {
    this.init();
    return this.advancePayments;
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
    const count = this.pos.length + 42;
    const poNumber = `PO-2026-${String(count).padStart(4, '0')}`;
    const id = poNumber;

    const newPO: PurchaseOrder = {
      id,
      po_number: poNumber,
      ...poData,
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
      action: 'ISSUED',
      to_status: 'Issued',
      actor_id: newPO.created_by_id,
      actor_name: creatorName,
      actor_role: creatorRole,
      comment: `Issued Purchase Order ${poNumber} to ${newPO.vendor_name} for ₹${newPO.grand_total.toLocaleString('en-IN')}`,
    });

    this.notify();
    return newPO;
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
}

export const dbStore = new DatabaseStore();

