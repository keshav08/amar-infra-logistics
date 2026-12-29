/**
 * `viewer` (Sunny, 23 Dec): sees everything, payments included, and changes nothing. `explorer` (Sunny, 25 Dec): the
 * same, and opens on the Explore screen, where every record can be filtered, added up and followed as wanted.
 */
export type UserRole = 'director' | 'site_engineer' | 'purchase_head' | 'purchaser' | 'viewer' | 'explorer';


export interface UserProfile {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  pin?: string;
  account_status?: 'Approved' | 'Pending' | 'Rejected';
  approved_by_name?: string;
  approved_at?: string;
  site_id?: string; // If site_engineer, primary site or 'all'
  site_name?: string;
  assigned_site_ids?: string[]; // Sites this Site Engineer is incharge of
  assigned_materials?: string[]; // Material categories this Purchase Head manages
  reports_to_head_id?: string; // Purchase Head ID this Purchase Associate works under
  reports_to_head_name?: string; // Purchase Head display name
  /** Every Purchase Head this Purchase Associate works under (Sunny, 29 Dec); the two above are the first of them. See lib/purchase-team. */
  reports_to_head_ids?: string[];
  reports_to_head_names?: string[];
  avatar?: string;
  /**
   * The Transport Department (client's note "Transport department.pdf", decision B). The Director sets these on the
   * Users screen; nothing names a person in the code. With nobody set, the Director does every step.
   *  transport_department: the account belongs to T.D, and sees and orders the requirements sent to T.D.
   *  may_issue_from_stock: a T.D account that may issue from Head Office stock (off by default).
   *  approves_td_requirements: approves T.D's own requirements (at Transport Dept), in place of the Director.
   *  may_enter_opening_stock: may enter the opening stock at Head Office, as the Director does.
   */
  transport_department?: boolean;
  may_issue_from_stock?: boolean;
  approves_td_requirements?: boolean;
  may_enter_opening_stock?: boolean;
  /** Keeps the mess's store: sees and issues the mess's stock only (Sunny, 23 Dec). Not with transport_department. */
  mess_store?: boolean;
  /**
   * "Full rights: A to Z" (client 15 Dec, item 10), set by the Director per account, not per role: a Purchase
   * Associate (or Head) who may also approve requirements (naming the Director who approved), receive goods (GRN) at
   * any site, and date each step in the past while the Director's past-date switch is on. Off by default.
   */
  full_rights?: boolean;
  /** An Auditor login that is not sent bank details, or phone numbers (Sunny, 25 Dec). The Director's choice. */
  hide_bank?: boolean;
  hide_phones?: boolean;
  updated_at?: string;
  deleted_at?: string; // Set when the Director deletes the account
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

export interface RequirementLineItem {
  id: string;
  category: string;
  item_name: string;
  quantity: number;
  unit: string;
  specs_or_description?: string;
  steel_details?: SteelQuantities;
  /** On a T.D requirement: the fleet vehicle the line is for (client 15 Dec, item 3), its number copied. */
  for_vehicle_id?: string;
  for_vehicle_number?: string;
}

export interface SiteRequirement {
  id: string;
  site_id: string;
  site_name: string;
  item_category: string; // Summary string e.g. "Steel, Cement" or "Multi-Category"
  categories?: string[]; // Array of unique categories e.g. ["Steel", "Cement"]
  items?: RequirementLineItem[]; // Detailed line items across categories
  input_mode: InputMode;
  steel_details?: SteelQuantities;
  item_details?: GenericItemQuantity;
  media_url?: string;
  voice_transcript?: string;
  priority: PriorityLevel;
  required_by_date: string;
  /** The day the requirement is for (YYYY-MM-DD). Older records have none: their date is the day they were entered. */
  requirement_date?: string;
  requested_by_id: string;
  requested_by_name: string;
  requested_by_phone: string;
  project_manager_id?: string;
  project_manager_name?: string;
  status: RequirementStatus;
  approval_comment?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  /**
   * The day it was approved (YYYY-MM-DD), as the approver dated it: today, or an earlier day the Director picks with
   * past dates on (QA 1112, K1). Older records have none: their day is reviewed_at's.
   */
  approval_date?: string;
  /**
   * The Director who approved it, picked at Approve by the Purchase Head or the Director (Changes.pdf 2.0): recorded,
   * not a second approval step. The id is set when that Director has an account.
   */
  confirmed_with_director_id?: string;
  confirmed_with_director_name?: string;
  /**
   * T.D's own requirement (raised at Transport Dept, case 4) is approved by the account the Director named, with no
   * Director step: who approved it. Unset on every other requirement.
   */
  td_approver_id?: string;
  td_approver_name?: string;
  /**
   * A requirement T.D serves from stock, by PO or both (cases 1–3) is done when everything asked for has been sent or
   * ordered, or when someone marks it complete: who, when and why. Unset while it is open.
   */
  served_complete_at?: string;
  served_complete_by?: string;
  served_complete_note?: string;
  /**
   * The purchase person the site sent it to (Changes.pdf 1.1): a Purchase Head account, picked on the form instead of
   * a material. It decides who sees the requirement, who is told, whose badge rises and whose parties show on the PO.
   * Older requirements have none and go to the Purchase Head their material maps to.
   */
  purchase_person_id?: string;
  purchase_person_name?: string;
  /** The first PO issued against it. Kept for older screens and records: po_ids lists every one. */
  po_id?: string;
  /** Every PO issued against it, in the order issued (Changes.pdf 2.1: one PO per party). */
  po_ids?: string[];
  advance_required?: boolean;
  advance_payment_id?: string;
  created_at: string;
  updated_at: string;
  sla_hours_elapsed?: number;
  is_offline_pending?: boolean;
}

export type POStatus = 'Pending Approval' | 'Issued' | 'Partially Received' | 'Received' | 'Cancelled';

export interface POLineItem {
  id: string;
  item_name: string;
  specifications: string;
  /** Text the old PO form wrote here by itself, kept when scripts/clear-made-up-specs.mjs blanked it. */
  specifications_auto?: string;
  quantity: number;
  unit: string;
  /** Before GST. To the paisa when typed; worked back from rate_incl_gst it keeps more decimals, so the total holds. */
  rate: number;
  /** The rate as the shop quoted it, GST included (Karan, 23 Dec); absent on a line whose rate was typed before GST. */
  rate_incl_gst?: number;
  gst_percent: number;
  amount: number;
  /**
   * Freight typed on the line by the old PO form. New lines keep 0: freight and other charges are entered once under
   * the lines (PurchaseOrder.charges). An old PO shows the sum of its line freights as PO freight at 0% GST.
   */
  freight_amount: number;
  steel_breakdown?: SteelQuantities;
  category?: string;
  /** The fleet vehicle the line is for (client 15 Dec, item 3), kept from the T.D requirement line or picked. */
  for_vehicle_id?: string;
  for_vehicle_number?: string;
}

/**
 * A charge under a PO's lines (Changes.pdf 2.6): the freight, or another charge whose name is typed (packing,
 * loading). Each carries its own GST. A PO has at most one freight row and any number of other charges.
 */
export interface POCharge {
  id: string;
  kind: 'freight' | 'other';
  /** "Freight" for the freight row; what was typed for another charge. */
  name: string;
  /** Before GST. */
  amount: number;
  gst_percent: number;
}

export interface PurchaseOrder {
  id: string;
  requirement_id: string;
  /** The requirement's purchase person (Changes.pdf 1.1), copied when the PO is issued: routes the PO like its requirement. */
  purchase_person_id?: string;
  purchase_person_name?: string;
  /** The material picked first on the PO form (Changes.pdf 2.2): one of the person's item heads, or their Miscellaneous. */
  material?: string;
  /** POs issued together in one submit (Changes.pdf 2.1, Multiple PO): the set's id, this PO's place in it and its size. */
  po_set_id?: string;
  po_set_index?: number;
  po_set_size?: number;
  po_number: string;
  /** The company the vendor bills (Sunny, 23 Dec), copied as it was when chosen. Absent on a PO from before it, or while there is only one. */
  billing_company_id?: string;
  billing_company_name?: string;
  billing_company_gstin?: string;
  billing_company_address?: string;
  site_id: string;
  site_name: string;
  site_address: string;
  site_incharge_name: string;
  site_incharge_mobile: string;
  /** The vehicle (gaadi) that carries a diesel PO, as CG-04-JB-8821; may be left empty (Karan, 24 Dec). */
  vehicle_number?: string;
  /** That vehicle in the fleet list, when picked from it (client 15 Dec, item 3); vehicle_number still holds the number. */
  vehicle_id?: string;
  vendor_id: string;
  vendor_name: string;
  vendor_gstin: string;
  vendor_phone: string;
  vendor_address: string;
  items: POLineItem[];
  /** Freight and other charges under the lines. Unset on POs raised before they existed. */
  charges?: POCharge[];
  /** Items value: quantity × rate over the lines. */
  total_base_amount: number;
  /** GST on the items. */
  total_tax_amount: number;
  /** Freight before GST: the freight row, or on an old PO the sum of its line freights. */
  total_freight: number;
  /** Other charges before GST. */
  total_other_charges?: number;
  /** GST on the freight and other charges. */
  total_charges_tax?: number;
  grand_total: number;
  advance_amount_paid: number;
  balance_payable: number;
  delivery_date: string;
  terms_and_conditions: string;
  remarks?: string;
  status: POStatus;
  challan_required?: boolean;
  is_inhouse_store?: boolean;
  /**
   * "Purchase for Store" (Karan, 27 Dec): the store of ours the goods are for, with nothing asked for by a site. Its
   * incharge and address are kept in the site_incharge_ and site_address fields. Issued once a Director approves it.
   */
  stock_store?: 'T.D' | 'Mess' | 'Main';
  /** A store purchase the Director rejected: its status is Cancelled. */
  rejected_by_name?: string;
  rejected_at?: string;
  rejection_reason?: string;
  /** Raised with no requirement behind it, for an old entry (Karan, 7 Dec): the Director, or an account with full rights. */
  without_requirement?: boolean;
  approved_by_name?: string;
  approved_at?: string;
  /**
   * The PO's date (YYYY-MM-DD): the day it was issued, or an earlier day the Director picks with past dates on
   * (QA 1112, K1). Older POs have none: their date is the day they were created.
   */
  po_date?: string;
  /** The Director who approved its requirement, printed on the PO above the signatory line (Changes.pdf 2.0). */
  approving_director_name?: string;
  /** For T.D's own requirement (case 4): the T.D approver who approved it, printed in place of the Director. */
  td_approver_name?: string;
  created_by_name: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
  pdf_url?: string;
  revision_number?: number;
  revisions?: PORevision[];
  requires_director_reapproval?: boolean;
  /** Last Director-approved grand total; revision increases are measured against this, not the previous revision. */
  approved_grand_total?: number;
  /** The rest of part bills that someone closed for invoicing, with the reason (Changes.pdf 5.4). */
  invoicing_closures?: InvoicingClosure[];
  /** Shortfalls the site said will not come (client 11 Dec, item 10b): each line is complete at what arrived. */
  short_closures?: POShortClosure[];
  /**
   * Deliveries the site refused on a PO with no challan (client 11 Dec, item 8): nothing was received, and the whole
   * quantity stays open on the PO. Only ever added to.
   */
  delivery_rejections?: PODeliveryRejection[];
  /** Dispatch reminders sent to the party from the Outstanding screen (enhancement 1, 15 Dec). Only ever added to. */
  dispatch_reminders?: { at: string; by_id: string; by_name: string }[];
  /** Quotes taken from parties before this PO (enhancement 6, 15 Dec), the chosen party's included. */
  quotes?: POQuote[];
  /** Why a party other than the cheapest quote was chosen; asked when the PO is not with the lowest. */
  quote_choice_reason?: string;
}

/** A party's quote for the PO's goods, taken before raising it (enhancement 6). */
export interface POQuote {
  id: string;
  vendor_name: string;
  /** The quote's total for the same goods, before GST unless the note says otherwise. */
  amount: number;
  note?: string;
}

/** A delivery refused at site on a PO with no challan: why, on which vehicle, by whom (client 11 Dec, item 8). */
export interface PODeliveryRejection {
  id: string;
  reason: string;
  vehicle_number?: string;
  rejected_by_id: string;
  rejected_by_name: string;
  rejected_at: string;
}

/**
 * What the site said of a shortfall at receipt (client 11 Dec, item 10b): the rest will still come and stays open,
 * or it will not come and the line closes at what arrived.
 */
export type ShortReceiptChoice = 'more_to_come' | 'will_not_come';

/** A PO line closed short at receipt: that quantity will not come, and is not owed. */
export interface POShortClosure {
  po_line_id: string;
  item_name: string;
  unit: string;
  /** The quantity that will not come. */
  qty: number;
  /** What it is worth at the PO line's rate with GST: taken off what is owed and what is still to invoice. */
  value: number;
  /** The receipt that closed it: its GRN, or the challan whose line arrived short (an empty line makes no GRN). */
  grn_id?: string;
  challan_id?: string;
  remark: string;
  closed_by_name: string;
  closed_at: string;
}

/** A part-billed PO closed for invoicing: the vendor will not bill the rest. */
export interface InvoicingClosure {
  id: string;
  /** The balance to invoice written off. */
  amount: number;
  /** Of that, the value of the rest-of-part-bill rows that were taken off the Invoice tab. */
  rows_value: number;
  reason: Exclude<InvoiceDifferenceReason, 'part_bill'>;
  note?: string;
  closed_by_id: string;
  closed_by_name: string;
  closed_at: string;
}

export interface PORevision {
  id: string;
  po_id: string;
  po_number: string;
  revision_number: number;
  revised_by_id: string;
  revised_by_name: string;
  revised_at: string;
  reason: string;
  changes_json: {
    field: string;
    old_value: unknown;
    new_value: unknown;
  }[];
  previous_total: number;
  new_total: number;
  required_reapproval: boolean;
  /**
   * The PO's lines and charges as they were before this revision, so the earlier revision stays readable in the PO's
   * history (client 11 Dec, item 12b). Revisions saved before this was kept have none.
   */
  previous_items?: POLineItem[];
  previous_charges?: POCharge[];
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

/**
 * How a receipt's paperwork was recorded: the separate photos (site slip, bill, vehicle front and the optional ones),
 * one file of all the documents (a PDF, as the app asks for now), or none at all, with the reason.
 */
export type ReceiptProof = 'photos' | 'one_file' | 'none';

/** One of the two people the Director names has verified the goods received (Sunny, 22 Dec). See lib/grn-verify.ts. */
export interface GRNVerification {
  user_id: string;
  name: string;
  at: string;
}

export interface GoodsReceiptNote {
  id: string;
  po_id: string;
  po_number: string;
  requirement_id?: string;
  /** Received into Head Office stock: the store it went into (Sunny, 23 Dec). Absent on older receipts. */
  stock_store?: 'T.D' | 'Mess' | 'Main';
  site_id: string;
  site_name: string;
  item_name: string;
  unit: string;
  lot_number: number;
  /** Challan this receipt was recorded against; unset for GRNs raised without a challan. */
  challan_id?: string;
  /**
   * T.D case 2: the part of a PO challan that came from the vendor but was not sent on to the site, received into
   * Head Office stock when the challan was saved. The vendor is paid for it like any receipt.
   */
  kept_from_challan_id?: string;
  /** A T.D challan's balance kept at Head Office waits for that challan to be saved first (13 Dec). */
  waits_for?: WaitsFor;
  /**
   * The PO line received. A PO can list the same material on two lines (two rates, two sizes), so the item name
   * alone does not say which; unset on older receipts, which are matched by name.
   */
  po_line_id?: string;
  vehicle_number: string;
  qty_ordered: number;
  qty_received: number;
  cumulative_received_so_far: number;
  balance_remaining: number;
  discrepancy_flag: GRNDiscrepancy;
  discrepancy_notes?: string;
  /** On a short receipt: what the site said of the shortfall (client 11 Dec, item 10b), and how much was short. */
  short_choice?: ShortReceiptChoice;
  short_qty?: number;
  kata_weight_gross?: number;
  kata_weight_tare?: number;
  kata_weight_net?: number;
  attachments: GRNAttachments;
  attachment_timestamps: AttachmentTimestamps;
  /** How the paperwork was recorded; unset on older receipts, which all had the separate photos. */
  receipt_proof?: ReceiptProof;
  /** With 'one_file': one photo or PDF of all the documents, in place of the separate photos. */
  documents_file?: string;
  /** With 'none': why there is no photo, as the receiver wrote it. */
  no_photo_reason?: string;
  remarks?: string;
  received_by_name: string;
  received_by_id: string;
  site_validation_status?: 'Pending' | 'Validated' | 'Discrepancy Reported';
  validated_by_name?: string;
  validated_at?: string;
  validation_notes?: string;
  /** Who of the two named people has verified this receipt; its bill is payable once both have. */
  verifications?: GRNVerification[];
  /**
   * The day the goods were received (YYYY-MM-DD): the day it was recorded, or an earlier day the Director picks with
   * past dates on (QA 1112, K1). Older receipts have none: their day is created_at's.
   */
  received_date?: string;
  created_at: string;
  is_offline_pending?: boolean;
}

export type PaymentStatus = 'Not Due' | 'Pending' | 'Approved' | 'Partially Paid' | 'Paid';
export type PaymentMode = 'NEFT/RTGS' | 'UPI' | 'Cheque' | 'Cash';

/** One disbursal against a payment row (see PaymentRecord.payment_parts). */
export interface PaymentPart {
  /** Cash paid to the vendor in this part. */
  amount: number;
  tds_amount?: number;
  retention_amount?: number;
  mode?: PaymentMode;
  utr?: string;
  proof_url?: string;
  paid_by?: string;
  /** The day it was paid, YYYY-MM-DD. */
  date?: string;
  /** When it was recorded. */
  at?: string;
}

export interface ThreeWayMatchResult {
  po_amount: number;
  grn_calculated_value: number;
  bill_amount: number;
  is_matched: boolean;
  variance_percentage: number;
  warnings: string[];
  /** Debit notes for returned goods taken off this bill; the match then compares net figures. */
  debit_note_amount?: number;
}

/**
 * An advance to a vendor against a PO, before its goods arrive. The purchase team asks for it, the Director approves
 * (or rejects) it, and the purchase team pays it. Once paid it comes off the PO's bills. Older records, made before
 * advances were approved, are 'Paid' from the start ('Pending' was never used).
 */
/**
 * Closed: still unpaid when the vendor's bill arrived, so it folded into the bill, which is owed in full (client 11 Dec,
 * item 1, A2).
 */
export type AdvanceStatus = 'Requested' | 'Approved' | 'Rejected' | 'Pending' | 'Paid' | 'Closed';

/** Why the vendor sent a credit note (client 11 Dec, item 11). */
export type CreditNoteReason = 'short_supply' | 'rate_difference' | 'damaged' | 'other';

/**
 * A vendor's credit note against one of its bills (client 11 Dec, item 11): the vendor agreeing to lower the bill.
 * Our own debit note is what we raise when goods go back (PurchaseReturn). It takes effect when saved; the Director is
 * told and can delete it, with a reason (A4).
 */
export interface VendorCreditNote {
  id: string;
  /** As printed on the vendor's credit note: once per vendor in a financial year, like invoice numbers. */
  credit_note_number: string;
  /** The credit note's date (a day, YYYY-MM-DD). */
  credit_note_date: string;
  amount: number;
  reason: CreditNoteReason;
  /** What it is for, in the uploader's words: needed for "Other". */
  reason_note?: string;
  /** The vendor's credit note: a photo or PDF. */
  file_url: string;
  /** The bill it lowers: its payment row, and that row's PO. */
  payment_id: string;
  bill_number?: string;
  po_id: string;
  po_number: string;
  vendor_id?: string;
  vendor_name: string;
  site_id: string;
  site_name: string;
  /** Short supply: the short receipt (its GRN) it covers. One short receipt takes one credit note. */
  short_grn_id?: string;
  /** Damaged / returned: the return it covers, whose debit note it replaces on the bill. */
  return_id?: string;
  /** That return's debit note, already counted before this credit note: only the difference changes the bill. */
  replaces_debit_note?: number;
  /** What it took off the bill's balance when saved (negative when it replaced a larger debit note). */
  applied: number;
  /** More than was left on the bill: the vendor owes this back. */
  owes_back: number;
  status: 'Active' | 'Deleted';
  created_by_id: string;
  created_by_name: string;
  created_at: string;
  updated_at?: string;
  /** The Director's delete (A4): not deleted_at, which is the "Deleting" switch's delete of a record. */
  removed_by_name?: string;
  removed_at?: string;
  removed_reason?: string;
}

export interface AdvancePaymentRecord {
  id: string;
  requirement_id: string;
  po_id?: string;
  po_number?: string;
  site_id: string;
  site_name: string;
  vendor_id?: string;
  vendor_name?: string;
  amount: number;
  /** Asked for as a percentage of the PO value; the amount is then that share of it. */
  percent_of_po?: number;
  payment_mode: PaymentMode;
  /** The bank reference, entered when it is paid; empty until then. */
  utr_reference: string;
  proof_url?: string;
  status: AdvanceStatus;
  requested_by_id?: string;
  requested_by_name?: string;
  requested_at?: string;
  approved_by_name?: string;
  /** The Director's account, when the Director named as approving it has one (client 11 Dec, item 1). */
  approved_by_id?: string;
  approved_at?: string;
  rejected_by_name?: string;
  rejected_at?: string;
  rejected_reason?: string;
  /** When it was recorded as paid. */
  paid_at?: string;
  /** The day the money went (YYYY-MM-DD): today or an earlier day, never a later one (item 1, A3). */
  paid_on?: string;
  paid_by?: string;
  /** Recorded in one go, with the Director who approved it, at the PO or with "Record advance" (item 1). */
  recorded_at_po?: boolean;
  closed_at?: string;
  closed_reason?: string;
  notes?: string;
  created_at: string;
  updated_at?: string;
}

export interface PaymentRecord {
  id: string;
  po_id: string;
  po_number: string;
  grn_ids: string[];
  /** The payment task for a T.D challan's kept balance waits for that challan to be saved first (13 Dec). */
  waits_for?: WaitsFor;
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
  /** The receipt had no photo: the receiver's reason, shown to the Director before approving. */
  receipt_without_photo?: string;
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
  /**
   * Each disbursal, oldest first, when the bill is paid (QA 1112, E6): a bill paid in parts keeps every part's own
   * amount, date, mode, UTR, proof and payer. payment_mode, utr_number, payment_proof_url, payment_date and paid_by
   * above hold the latest part. Rows paid before this have none (see paymentPartsOf).
   */
  payment_parts?: PaymentPart[];
  remarks?: string;
  paid_amount?: number;
  balance_outstanding?: number;
  tds_rate?: number;
  tds_amount?: number;
  retention_amount?: number;
  /** Credit from purchase returns (debit notes) taken off this bill, so returned goods are never paid for. */
  debit_note_adjusted?: number;
  /**
   * Of debit_note_adjusted, the part the vendor's bill already left out: credit taken off this task before it was
   * billed, for goods the vendor then did not bill. It does not come off what is owed a second time.
   */
  debit_note_in_bill?: number;
  debit_note_numbers?: string[];
  /**
   * The vendor's credit notes on this bill (client 11 Dec, item 11): what they took off the balance in all. A credit
   * note for returned goods replaces that return's debit note, so a vendor figure below ours adds back (can be < 0).
   */
  credit_note_adjusted?: number;
  /** The credit notes behind credit_note_adjusted, by id. */
  credit_note_ids?: string[];
  /** The part of those credit notes beyond what was left on the bill: the vendor owes it back. */
  credit_note_owes_back?: number;
  /** The PO amount the bill was compared with, its difference and the reason, from the invoice (Changes.pdf 5.2). */
  bill_po_amount?: number;
  bill_difference?: number;
  bill_difference_reason?: InvoiceDifferenceReason;
  bill_difference_note?: string;
  /**
   * Set on the rest of deliveries a part bill covered only in part (Changes.pdf 5.4): the part bill's invoice number.
   * The row waits for the vendor's next invoice, worth what the part bill left.
   */
  rest_of_bill?: string;
  /** Billed by one vendor invoice for several POs (client 15 Dec, item 2): Payments shows the rows of one id as one bill. */
  bill_group_id?: string;
  /**
   * Set when the Director deleted this row's chain after money was paid on it (QA 1112, J5; user's choice of 11 Dec):
   * the row stays in Payments, paid, and is no longer tied to the PO (po_id becomes CHAIN_DELETED_PO_ID). What was
   * paid stays in Paid and the vendor owes it back. The bill and the PO it had are kept here.
   */
  chain_deleted?: {
    po_id: string;
    bill_amount: number;
    bill_number?: string;
    owed_back: number;
    root_label: string;
    remark: string;
    at: string;
    by_name: string;
  };
  invoice_number?: string;
  bill_date?: string;
  ageing_days?: number;
  reference_number?: string;
  item_name?: string;
  created_at: string;
  updated_at: string;
}

/** The record a notice or history line waits for: it is not sent, nor kept by the server, until that one is saved. */
export interface WaitsFor {
  collection: string;
  id: string;
}

export interface AuditLog {
  id: string;
  entity_type: 'requirement' | 'po' | 'grn' | 'payment' | 'advance_payment' | 'site' | 'user' | 'vehicle' | 'vendor';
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
  /** Written beside a record the server may refuse (a new challan): waits for it to be saved (12 Dec). */
  waits_for?: WaitsFor;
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
  approval_status?: 'Approved' | 'Pending' | 'Rejected';
  requested_by_name?: string;
  requested_by_role?: UserRole;
  requested_at?: string;
  approved_by_name?: string;
  approved_at?: string;
  rejection_reason?: string;
  open_requirements_count?: number;
  pending_pos_count?: number;
  pending_payments_count?: number;
  remarks?: string;
}

export interface ItemMaster {
  id: string;
  category: string;
  name: string;
  default_unit: string;
  description: string;
  is_active: boolean;
  typical_rate: number;
  responsible_person?: string;
}

export interface VendorMaster {
  id: string;
  name: string;
  category?: string;
  categories?: string[];
  assigned_owner?: string;
  gstin: string;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  bank_name: string;
  account_number: string;
  ifsc: string;
  /** Days the party gives to pay after its bill (enhancement 3, 15 Dec): a bill is due on its bill date plus these. */
  credit_days?: number;
  last_rates: {
    item_name: string;
    rate: number;
    unit: string;
    date: string;
  challan_date?: string;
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
  /** Opening stock the Director entered at Head Office (Changes.pdf point 9): when, and by whom. */
  opening_date?: string;
  opening_entered_by?: string;
  /** The rate typed with the opening stock (optional), for the record: stock issues carry no rate (client 11 Dec, item 2.1). */
  opening_rate?: number;
  /** A Director's correction of the opening figure: who, when and why (also in the audit log). */
  opening_corrected_by?: string;
  opening_corrected_at?: string;
  opening_correction_reason?: string;
  /** Which store's list an opening stock row belongs to: "T.D" for the Transport Department's spare parts. */
  stock_group?: string;
  /** Written since each store has its own stock (23 Dec): challans from before, which name no store, never draw on it. */
  own_store?: boolean;
  /** The two rows of one move of stock between stores share this. */
  stock_move_id?: string;
  /**
   * A stock count (client 15 Dec, item 4), on a row of category "Stock count": what was counted, what the book said,
   * and the adjustment (counted − book) it adds. It never edits a past movement.
   */
  counted_qty?: number;
  book_qty?: number;
  adjustment_qty?: number;
  count_reason?: string;
  count_note?: string;
  counted_by_id?: string;
  counted_by_name?: string;
  counted_at?: string;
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
  challan_date?: string;
  driver_operator: string;
  slip_no: string;
  kmpl_or_lph: number; // efficiency
  fuel_type: 'Diesel' | 'LDO';
}

export interface OfflineAction {
  id: string;
  action_type:
    | 'CREATE_REQUIREMENT'
    | 'CREATE_GRN'
    | 'CREATE_CHALLAN'
    | 'CREATE_DIESEL_LOG'
    | 'CREATE_STOCK_ISSUE';
  payload: unknown;
  created_at: string;
}

export interface ChallanLine {
  id: string;
  challan_id: string;
  po_line_id: string;
  /** Only on challans from the 17 Dec interim build, which put several POs on one record; new ones use challan_group_id. */
  po_id?: string;
  po_number?: string;
  item_name: string;
  qty_received_shop: number;
  qty_required_po: number;
  qty_sent_site: number;
  /** Quantity the Site Engineer confirmed on receipt; unset until the challan is received. */
  qty_received_site?: number;
  /**
   * Received short: whether the rest will still come (it is to send again) or will not (the line closes at what
   * arrived; on a stock challan it is back in stock either way). Client 11 Dec, item 10b.
   */
  short_choice?: ShortReceiptChoice;
  outstanding_qty: number;
  stock_qty: number;
  /**
   * On a T.D PO's challan (client 15 Dec, item 9): what the site needs, typed, which may be less than the PO bought.
   * Outstanding is then what the site still needs, and what came beyond it is kept at Head Office, never both.
   * Absent on older challans, which counted against the PO's quantity.
   */
  qty_site_needs?: number;
  /**
   * The requirement's quantity for this line (Karan, 21 Dec evening), typed or taken from the linked requirement, on
   * a challan of any other PO: the PO may buy more to keep stock (requirement 50, PO 100). When given, the line's
   * outstanding is what the requirement still needs sent to site. Absent: outstanding counts against the PO.
   */
  qty_requirement?: number;
  /**
   * Bought over the requirement on a PO that is not T.D's, and so received into the store's stock when the challan was
   * saved (Sunny, 24 Dec: "Extra goods will in store stock"). Its receipt names the challan (kept_from_challan_id).
   */
  qty_kept_store?: number;
  /** On a challan out of Head Office stock: the store it came from (Sunny, 23 Dec). Absent on older challans. */
  stock_store?: 'T.D' | 'Mess' | 'Main';
  /** On a challan issued from Head Office stock (case 1): the item's unit. */
  unit?: string;
  /**
   * The vehicle this line's material is for (client 15 Dec, item 3), picked from the fleet: its id and its number,
   * copied so the paper still reads right if the vehicle is renamed. Not the truck that carries it (vehicle_number).
   */
  for_vehicle_id?: string;
  for_vehicle_number?: string;
  /**
   * The rate a stock challan was charged at before client 11 Dec, item 2.1 took "Charge to site" back. Kept on old
   * records so nothing is lost; read by nothing. New challans never set it.
   */
  rate?: number;
  /** Where that old rate came from. Read by nothing. */
  rate_source?: string;
}

/** A challan is Dispatched until the Site Engineer receives it; legacy challans without a status count as Received. */
export type ChallanStatus = 'Dispatched' | 'Received' | 'Discrepancy' | 'Rejected';

export interface Challan {
  id: string;
  challan_number: string;
  status?: ChallanStatus;
  received_at?: string;
  received_by_name?: string;
  /** Why the Site Engineer refused the delivery; set only when the challan is Rejected. */
  rejection_reason?: string;
  rejected_at?: string;
  po_id: string;
  po_number: string;
  /** Only on challans from the 17 Dec interim build (one record for several POs); new ones use challan_group_id. */
  po_ids?: string[];
  po_numbers?: string[];
  requirement_id?: string;
  vendor_id: string;
  vendor_name: string;
  site_from_id: string;
  site_from_name: string;
  site_to_id: string;
  site_to_name: string;
  date: string;
  challan_date?: string;
  vehicle_number: string;
  /** Who took the goods away with the vehicle (Sunny, 22 Dec): typed, optional. */
  taken_by_name?: string;
  /** Issued from stock as general items, for no vehicle: the truck that carried them is not charged for them. */
  general_items?: boolean;
  eway_bill_number?: string;
  actual_qty: number;
  lines: ChallanLine[];
  attachments: GRNAttachments;
  attachment_timestamps?: AttachmentTimestamps;
  remarks?: string;
  /**
   * Issued from Head Office stock against a requirement (T.D case 1): no PO, no invoice, nothing in Payments or
   * Creditors. It moves quantities only (client 11 Dec, item 2.1).
   */
  stock_issue?: boolean;
  /** Set on stock challans issued before item 2.1 (two on demo, none on live). Kept, read by nothing. */
  charge_to_site?: boolean;
  /** "Transport Department": who issued it from stock. */
  issued_by_department?: string;
  /**
   * The issuer said this sends everything the requirement asked for (asked when the requirement has no typed lines
   * to count against): the requirement is then done, with no PO.
   */
  completes_requirement?: boolean;
  /**
   * A merged challan (client 15 Dec, item 1): several POs (of one party or more) to one site, saved as one challan
   * record per PO, all with this id, the same number, vehicle and date. Unset on a challan of one PO.
   */
  challan_group_id?: string;
  /** The POs of the merged challan, in order, so lists and the PDF name them all. */
  group_po_numbers?: string[];
  /**
   * A change asked for by someone other than the Director, waiting for the Director (Sunny, 20 Dec). On a merged
   * challan it sits on the first PO's record and covers them all.
   */
  pending_edit?: ChallanEditRequest;
  /** Changes made, approved or refused, oldest first (on the first PO's record of a merged challan). */
  edit_history?: ChallanEditRecord[];
  created_by_id: string;
  created_by_name: string;
  created_at: string;
}

/** What a challan change asks for; a field left out stays as it is. */
export interface ChallanEditChanges {
  vehicle_number?: string;
  taken_by_name?: string;
  date?: string;
  eway_bill_number?: string;
  remarks?: string;
  /** The new quantity sent, by line id (across all the records of a merged challan). */
  lines?: { line_id: string; qty_sent_site: number }[];
  /** A merged challan's POs to take off it: their challan records go. */
  remove_challan_ids?: string[];
}

export interface ChallanEditRequest {
  id: string;
  requested_by_id: string;
  requested_by_name: string;
  requested_at: string;
  reason: string;
  changes: ChallanEditChanges;
  /** "Vehicle A → B; Cement 10 → 8", as it read when asked. */
  summary?: string;
}

export interface ChallanEditRecord extends ChallanEditRequest {
  decision: 'Approved' | 'Refused';
  decided_by_name: string;
  decided_at: string;
  note?: string;
}

export interface InvoiceFile {
  id: string;
  invoice_id: string;
  file_url: string;
  file_name: string;
  file_size?: number;
  uploaded_at: string;
}

/** Why a vendor's invoice differs from the PO amount (Changes.pdf 5.2). */
export type InvoiceDifferenceReason = 'discount' | 'rate_difference' | 'part_bill' | 'extra_charges' | 'other';

export interface Invoice {
  id: string;
  invoice_number: string;
  po_id: string;
  po_number: string;
  /** Only on invoices from the 17 Dec interim build (one record for several POs); new ones use bill_group_id. */
  po_ids?: string[];
  po_numbers?: string[];
  challan_id?: string;
  site_id: string;
  site_name: string;
  vendor_id: string;
  vendor_name: string;
  date: string;
  challan_date?: string;
  amount: number;
  status: 'Pending' | 'Payment Ready' | 'Paid' | 'Partially Paid';
  /**
   * The deliveries (GRNs) this invoice covers, ticked when it was logged; their payment tasks become one Payments row
   * for it. Unset on older invoices, and where no delivery was waiting: then it covers every delivery still waiting.
   */
  grn_ids?: string[];
  /**
   * The PO amount the invoice was compared with when it was logged (Changes.pdf 5.2): what had been received and kept,
   * after returns, for the deliveries it covers. Unset on invoices logged before this existed.
   */
  po_amount?: number;
  /** Debit notes for returned goods that the invoice still bills: they come off it. */
  returned_in_invoice?: number;
  /** The invoice less returned_in_invoice, less po_amount: negative when the invoice is lower. */
  difference?: number;
  /** Why the invoice differs from the PO amount; compulsory when it does by a rupee or more. */
  difference_reason?: InvoiceDifferenceReason;
  /** A note on the reason; compulsory for "Other". */
  difference_note?: string;
  files: InvoiceFile[];
  uploaded_by_id: string;
  uploaded_by_name: string;
  /**
   * One vendor invoice for several POs (client 15 Dec, item 2): one invoice record per PO, all with this id, the same
   * number, date and file; `amount` is this PO's share (by received value). Unset on an invoice of one PO.
   */
  bill_group_id?: string;
  /** The POs of that invoice, in order, and the invoice's whole amount, so every record can show the bill. */
  group_po_numbers?: string[];
  group_amount?: number;
  created_at: string;
}

export interface PurchaseReturnLine {
  id: string;
  return_id: string;
  item_name: string;
  qty_returned: number;
  unit: string;
  unit_rate: number;
  total_deduction: number;
}

export interface PurchaseReturn {
  id: string;
  return_number: string;
  po_id: string;
  po_number: string;
  /** The delivery the goods came on: a challan, or a GRN for POs received without one. */
  challan_id?: string;
  grn_id?: string;
  /** Number of the return challan the goods went back to the vendor on. */
  vendor_return_challan_number?: string;
  vendor_id: string;
  vendor_name: string;
  site_id: string;
  site_name: string;
  date: string;
  challan_date?: string;
  reason: 'damaged' | 'wrong_spec' | 'excess';
  status: 'Raised' | 'Approved' | 'Sent back' | 'Credit received';
  photos: string[];
  debit_note_number?: string;
  debit_note_amount: number;
  /** Part of the debit note that reduced open payment tasks on the PO. */
  credit_applied?: number;
  /** Part of the debit note nothing payable could absorb: owed back by the vendor. */
  credit_unapplied?: number;
  lines: PurchaseReturnLine[];
  remarks?: string;
  created_by_id: string;
  created_by_name: string;
  created_at: string;
}

export interface CompanySettings {
  id: string;
  company_name: string;
  logo_url?: string;
  address: string;
  gstin: string;
  phone: string;
  email: string;
  reapproval_threshold_percentage: number;
  advance_payment_enabled: boolean;
  updated_at: string;
}

/** Settings the Director sets for everyone: one record, synced to every phone. */
/** A company of the client's that vendors bill: the Director types its name, GSTIN and address in Settings. */
export interface BillingCompany {
  id: string;
  name: string;
  gstin?: string;
  address?: string;
}

export interface AppSettings {
  id: string;
  /** On: a requirement may be dated any day up to today. Off: only from the 1st of the current month. */
  allow_past_requirement_dates: boolean;
  /**
   * On (or unset, as on records saved before it existed): a receipt needs the PDF of its documents, or a reason for
   * having none. Off: the PDF is optional. (Named for the separate photos it first controlled.)
   */
  grn_photos_required?: boolean;
  /**
   * Off: the sign-in page offers no "New User Request", so every login is made by the Director (Sunny, 23 Dec). On, or
   * unset: a person may still ask for an account, which waits for approval.
   */
  sign_up_open?: boolean;
  /** The companies vendors bill (Sunny, 23 Dec), chosen on each PO. One or none: the PO form does not ask. */
  billing_companies?: BillingCompany[];
  /**
   * Directors without a login, offered with the Director accounts when an approval names which Director approved
   * (Changes.pdf 2.0). The Director keeps the list in Settings; until one does, it is DEFAULT_DIRECTOR_NAMES.
   */
  director_names?: string[];
  /**
   * On: whoever made an entry, and the Director, can delete it with everything after it (Changes.pdf 3.1). Off by
   * default; every screen shows a banner while it is on, naming who turned it on and when.
   */
  allow_deleting_entries?: boolean;
  deleting_turned_on_by?: string;
  deleting_turned_on_at?: string;
  /**
   * Head Office stock items the Director merged (T.D note): an item's key, pointing at the key of the item it is the
   * same as, so "Tyre 10.00x20" and "Tyre 10.00-20" are counted as one.
   */
  stock_item_aliases?: Record<string, string>;
  /** Head Office stock minimum levels the Director set (item key → quantity): at or below it, the item is low. */
  stock_min_levels?: Record<string, number>;
  /**
   * A PO at or above this grand total needs quotes from 3 parties, its own included (enhancement 6, 15 Dec). Unset or
   * 0: quotes are optional on every PO.
   */
  quotes_required_above?: number;
  /**
   * How many days a purchase may wait at each step before Lifecycle shows it as over its limit (Sunny, 25 Dec). A step
   * not in it has the app's own limit (DEFAULT_STEP_DAYS); 0 is no limit.
   */
  step_days?: Partial<Record<'approved' | 'ordered' | 'sent' | 'received' | 'billed' | 'paid', number>>;
  /**
   * On: T.D (with stock rights) and the Director can enter a counted quantity, which adds an adjustment (client 15
   * Dec, item 4). Off by default; every screen shows a banner while it is on.
   */
  allow_stock_count?: boolean;
  /**
   * Whether a Purchase Head or Purchase Associate verifies and receives at sites (GRN), Transport Dept aside (Sunny, 21 and 28 Dec). Unset is on:
   * the Director turns it off in Settings.
   */
  allow_purchase_head_grn?: boolean;
  /**
   * The two accounts that verify every receipt before its bill can be paid (Sunny, 22 Dec: Karan and Ansari ji). Empty
   * is off. Receipts recorded before `grn_verify_from`, when it was turned on, do not wait.
   */
  grn_verifier_ids?: string[];
  grn_verify_from?: string;
  stock_count_turned_on_by?: string;
  stock_count_turned_on_at?: string;
  updated_by?: string;
  updated_at: string;
}

export interface UserItemPermission {
  id: string;
  user_id: string;
  item_category: string;
  can_view_payment: boolean;
}

export interface FinalChecklistStatus {
  po_id: string;
  po_number: string;
  has_requirement: boolean;
  has_approval: boolean;
  has_po: boolean;
  has_challan: boolean;
  has_invoice: boolean;
  is_all_passed: boolean;
  is_director_override?: boolean;
  director_override_reason?: string;
  director_override_by?: string;
  director_override_at?: string;
}



export type NotificationType =
  | 'NEW_REQUIREMENT'
  | 'REQUIREMENT_APPROVED'
  | 'REQUIREMENT_QUERY'
  | 'REQUIREMENT_REJECTED'
  | 'PO_SUBMITTED'
  | 'PO_APPROVED'
  /** The Director rejected a purchase for our own store (Sunny, 27 Dec): whoever raised it is told, with the reason. */
  | 'PO_REJECTED'
  | 'PO_ISSUED'
  /** A PO with no challan was issued: the site receives the material straight against the PO. */
  | 'RECEIVE_AT_SITE'
  /** A PO that takes a challan was issued: the purchase team enters the challan when the vendor dispatches. */
  | 'CHALLAN_DUE'
  | 'GRN_CREATED'
  /** Goods were received: the two people the Director names verify them (Sunny, 22 Dec). */
  | 'GRN_VERIFY'
  /** Goods arrived at site short of what was due: the purchase person and the Director are told (client 11 Dec, 10c). */
  | 'SHORT_RECEIPT'
  /** Goods were received at site: the purchase team uploads the vendor's invoice for that PO. */
  | 'INVOICE_DUE'
  /** The vendor's invoice was logged: the Director approves the payment it belongs to, if not approved yet. */
  | 'INVOICE_LOGGED'
  /** A requirement the reader follows moved to another step (Sunny, 25 Dec): made on the device, never stored as a notice. */
  | 'FOLLOWED_MOVED'
  /** The vendor's invoice was logged: the purchase team, who release payments, can pay it once approved. */
  | 'PAYMENT_READY'
  | 'PAYMENT_DUE'
  | 'PAYMENT_APPROVED'
  | 'PAYMENT_PAID'
  /** The purchase team asked for an advance on a PO: the Director approves or rejects it. */
  | 'ADVANCE_REQUESTED'
  /** The Director approved an advance: the purchase team pays it. */
  | 'ADVANCE_APPROVED'
  | 'ADVANCE_REJECTED'
  | 'ADVANCE_PAID'
  /** A vendor's credit note lowered a bill: the Director is told, and can delete it (client 11 Dec, item 11, A4). */
  | 'CREDIT_NOTE_RECORDED'
  /** The Director deleted a credit note: whoever uploaded it is told, with the reason. */
  | 'CREDIT_NOTE_DELETED'
  /** An issue from Head Office stock took an item to or below the minimum level the Director set. */
  | 'STOCK_LOW'
  /** Someone asked to change a challan: the Director approves or refuses it (Sunny, 20 Dec). */
  | 'CHALLAN_EDIT_REQUESTED'
  /** The Director approved or refused a challan change, or changed a challan: whoever asked and the site are told. */
  | 'CHALLAN_EDIT_DECIDED'
  /** The morning summary of stuck work, sent once a day by the server (enhancement 2, 15 Dec). */
  | 'DAILY_SUMMARY'
  | 'NEW_SITE_PROPOSAL';

/**
 * A notification as stored and synced through Neon, so it reaches the recipient on any device.
 * It carries only the id of the record it is about, never the record itself (which can hold photos).
 */
export interface NotificationRecord {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  entity_id?: string;
  /**
   * The PO and requirement the notice is about, when it has them: tapping it opens the right record even on a
   * phone that does not hold the entity itself (a Site Engineer told of a payment holds no payments).
   */
  po_id?: string;
  requirement_id?: string;
  targetRoles?: UserRole[];
  targetUserIds?: string[];
  targetNames?: string[];
  created_at: string;
  updated_at: string;
  /** Told beside a record the server may refuse (a new challan): waits for it to be saved (12 Dec). */
  waits_for?: WaitsFor;
  /** Who acted: they are never told of what they just did, on the bell or by push (QA 1313). */
  actor_id?: string;
}

/** A vehicle of the client's fleet (client 15 Dec, item 3): what material is issued or bought for. */
export interface Vehicle {
  id: string;
  /** Unique, in one format: CG07LY4441. */
  number: string;
  /** Tipper, Hyva, JCB, Grader, Car… free text. */
  type?: string;
  /** Where it usually works. */
  site_id?: string;
  site_name?: string;
  /** Off hides it from pick lists; its history stays. */
  active: boolean;
  /** Added with "+ Add vehicle" while issuing, for the Director to check. */
  added_from_issue?: boolean;
  created_by_id?: string;
  created_by_name?: string;
  created_at: string;
  updated_at?: string;
  deleted_at?: string;
}

/** A view an Auditor login saved: its own on every device it signs in on, and nobody else's (Sunny, 25 Dec). */
export interface SavedView {
  id: string;
  user_id: string;
  name: string;
  /** What is shown and how: lib/explorer.ts reads it, and drops what it no longer knows. */
  spec: Record<string, unknown>;
  /** Its place on the login's board; not on the board when unset. */
  board?: number;
  /** The other Auditor logins that may open it, and those it was taken back from. Only its owner changes it. */
  shared_with?: string[];
  shared_before?: string[];
  owner_name?: string;
  /** Not a view but a requirement this login follows on Lifecycle, with the steps it has moved to since. */
  follow?: FollowedRequirement;
  /** Not a view but an Auditor's mark on a record: checked, or a question about it (Sunny, 27 Dec). */
  mark?: AuditMark;
  created_at: string;
  updated_at: string;
  deleted_at?: string;
}

/** What an Auditor found on looking at a record. The record itself is not changed. */
export interface AuditMark {
  /** The list it is in and its id there: lib/explorer-sets.ts. */
  set: string;
  id: string;
  state: 'checked' | 'question';
  note?: string;
}

export interface FollowedRequirement {
  /** The requirement, or the PO of one raised without a requirement. */
  id: string;
  /** Where it stood when last looked at: a step of lib/requirement-lifecycle.ts. */
  at: string;
  moves: { at: string; where: string; on: string }[];
}
