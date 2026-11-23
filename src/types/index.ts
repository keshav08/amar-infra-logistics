export type UserRole = 'site_engineer' | 'purchaser' | 'director' | 'store_accounts';

export interface UserProfile {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  site_id?: string; // If site_engineer, restricted to specific site or 'all'
  site_name?: string;
  avatar?: string;
}

export type RequirementStatus = 'Draft' | 'Submitted' | 'Approved' | 'Rejected' | 'Query';
export type PriorityLevel = 'normal' | 'urgent';
export type InputMode = 'typed' | 'photo' | 'voice';

export interface SteelQuantities {
  tmt_10mm: number;
  tmt_12mm: number;
  tmt_16mm: number;
  tmt_20mm: number;
  total_ton: number;
}

export interface GenericItemQuantity {
  item_name: string;
  quantity: number;
  unit: string;
  description?: string;
}

export interface SiteRequirement {
  id: string;
  site_id: string;
  site_name: string;
  item_category: string; // Steel, Cement, Gitti, Sand, Bitumen, Diesel, LDO, Shuttering Plate, Plant Maintenance, Maintenance General, Miscellaneous, Services
  input_mode: InputMode;
  steel_details?: SteelQuantities;
  item_details?: GenericItemQuantity;
  media_url?: string;
  voice_transcript?: string;
  priority: PriorityLevel;
  required_by_date: string;
  requested_by_id: string;
  requested_by_name: string;
  requested_by_phone: string;
  status: RequirementStatus;
  approval_comment?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  po_id?: string;
  advance_required?: boolean;
  advance_payment_id?: string;
  created_at: string;
  updated_at: string;
  sla_hours_elapsed?: number;
  is_offline_pending?: boolean;
}

export type POStatus = 'Issued' | 'Partially Received' | 'Received' | 'Cancelled';

export interface POLineItem {
  id: string;
  item_name: string;
  specifications: string;
  quantity: number;
  unit: string;
  rate: number;
  gst_percent: number;
  amount: number;
  freight_amount: number;
  steel_breakdown?: SteelQuantities;
}

export interface PurchaseOrder {
  id: string;
  requirement_id: string;
  po_number: string;
  site_id: string;
  site_name: string;
  site_address: string;
  site_incharge_name: string;
  site_incharge_mobile: string;
  vendor_id: string;
  vendor_name: string;
  vendor_gstin: string;
  vendor_phone: string;
  vendor_address: string;
  items: POLineItem[];
  total_base_amount: number;
  total_tax_amount: number;
  total_freight: number;
  grand_total: number;
  advance_amount_paid: number;
  balance_payable: number;
  delivery_date: string;
  terms_and_conditions: string;
  remarks?: string;
  status: POStatus;
  created_by_name: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
  pdf_url?: string;
}

export type GRNDiscrepancy = 'exact' | 'short' | 'excess';

export interface GRNAttachments {
  site_slip?: string;
  bill?: string;
  vehicle_photo_front?: string;
  vehicle_photo_back?: string;
  weighbridge_parchi?: string;
  receipt_register?: string;
}

export interface AttachmentTimestamps {
  site_slip?: string;
  bill?: string;
  vehicle_photo_front?: string;
  vehicle_photo_back?: string;
  weighbridge_parchi?: string;
  receipt_register?: string;
}

export interface GoodsReceiptNote {
  id: string;
  po_id: string;
  po_number: string;
  requirement_id?: string;
  site_id: string;
  site_name: string;
  item_name: string;
  unit: string;
  lot_number: number;
  vehicle_number: string;
  qty_ordered: number;
  qty_received: number;
  cumulative_received_so_far: number;
  balance_remaining: number;
  discrepancy_flag: GRNDiscrepancy;
  discrepancy_notes?: string;
  kata_weight_gross?: number;
  kata_weight_tare?: number;
  kata_weight_net?: number;
  attachments: GRNAttachments;
  attachment_timestamps: AttachmentTimestamps;
  remarks?: string;
  received_by_name: string;
  received_by_id: string;
  created_at: string;
  is_offline_pending?: boolean;
}

export type PaymentStatus = 'Not Due' | 'Pending' | 'Approved' | 'Paid';
export type PaymentMode = 'NEFT/RTGS' | 'UPI' | 'Cheque' | 'Cash';

export interface ThreeWayMatchResult {
  po_amount: number;
  grn_calculated_value: number;
  bill_amount: number;
  is_matched: boolean;
  variance_percentage: number;
  warnings: string[];
}

export interface AdvancePaymentRecord {
  id: string;
  requirement_id: string;
  po_id?: string;
  site_id: string;
  site_name: string;
  vendor_id?: string;
  vendor_name?: string;
  amount: number;
  payment_mode: PaymentMode;
  utr_reference: string;
  proof_url?: string;
  status: 'Pending' | 'Paid';
  paid_at?: string;
  paid_by?: string;
  notes?: string;
  created_at: string;
}

export interface PaymentRecord {
  id: string;
  po_id: string;
  po_number: string;
  grn_ids: string[];
  site_id: string;
  site_name: string;
  vendor_id: string;
  vendor_name: string;
  vendor_bank_account?: string;
  vendor_ifsc?: string;
  po_value: number;
  advance_adjusted: number;
  net_payable: number;
  grn_quantity_verified: number;
  bill_number: string;
  bill_amount: number;
  bill_photo_url?: string;
  three_way_match: ThreeWayMatchResult;
  status: PaymentStatus;
  approval_requested_at?: string;
  approved_by?: string;
  approved_at?: string;
  amount_to_pay: number;
  amount_paid: number;
  payment_mode?: PaymentMode;
  utr_number?: string;
  payment_proof_url?: string;
  is_partial: boolean;
  payment_date?: string;
  paid_by?: string;
  remarks?: string;
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: string;
  entity_type: 'requirement' | 'po' | 'grn' | 'payment' | 'advance_payment' | 'site';
  entity_id: string;
  action: string;
  from_status?: string;
  to_status?: string;
  actor_id: string;
  actor_name: string;
  actor_role: UserRole;
  comment?: string;
  created_at: string;
  metadata?: Record<string, unknown>;
}

export interface SiteMaster {
  id: string;
  code: string;
  name: string;
  state: string;
  address: string;
  incharge_name: string;
  incharge_phone: string;
  allocated_budget: number;
  spent_amount: number;
  active: boolean;
  open_requirements_count?: number;
  pending_pos_count?: number;
  pending_payments_count?: number;
}

export interface ItemMaster {
  id: string;
  category: string;
  name: string;
  default_unit: string;
  description: string;
  is_active: boolean;
  typical_rate: number;
}

export interface VendorMaster {
  id: string;
  name: string;
  gstin: string;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  bank_name: string;
  account_number: string;
  ifsc: string;
  last_rates: {
    item_name: string;
    rate: number;
    unit: string;
    date: string;
  }[];
}

export interface StockLedgerEntry {
  id: string;
  site_id: string;
  site_name: string;
  item_category: string;
  item_name: string;
  unit: string;
  opening_stock: number;
  received_qty: number;
  issued_qty: number;
  closing_stock: number;
  minimum_threshold: number;
  updated_at: string;
}

export interface DieselConsumptionEntry {
  id: string;
  site_id: string;
  site_name: string;
  vehicle_or_machine_id: string;
  vehicle_name: string;
  vehicle_type: 'Tipper' | 'Excavator' | 'Transit Mixer' | 'Batching Plant' | 'DG Set' | 'Roller' | 'Grader';
  hours_run_or_km: number;
  litres_filled: number;
  date: string;
  driver_operator: string;
  slip_no: string;
  kmpl_or_lph: number; // efficiency
  fuel_type: 'Diesel' | 'LDO';
}

export interface OfflineAction {
  id: string;
  action_type: 'CREATE_REQUIREMENT' | 'CREATE_GRN';
  payload: unknown;
  created_at: string;
}

