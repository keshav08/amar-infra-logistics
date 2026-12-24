import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder, SiteRequirement } from '@/types';
import { outstandingAmountOf } from './finance';
import { indexBy } from './index-by';
import { isDirectBillPO } from './diesel-po';
import { leftToBill } from './direct-bill';

export type PoStage =
  | 'PO Awaiting Approval'
  | 'PO Issued'
  | 'In Transit'
  | 'Partially Received'
  | 'Received'
  | 'Invoiced'
  | 'Settled'
  | 'Cancelled';

export type RequirementStage =
  | 'Draft'
  | 'Awaiting Purchase Head'
  | 'Query Raised'
  | 'Rejected'
  | 'Approved - PO Pending'
  // A requirement T.D served from stock (T.D note, cases 1 and 3), with no PO or before its PO
  | 'Sent from stock'
  | 'Part sent from stock'
  | 'Marked complete'
  | PoStage;

export type StageTone = 'neutral' | 'info' | 'warning' | 'success' | 'danger';

/** Records linked to a PO that decide how far its lifecycle has progressed. */
export interface LifecycleRecords {
  challans: Pick<Challan, 'po_id' | 'status'>[];
  grns: Pick<GoodsReceiptNote, 'po_id'>[];
  invoices: (Pick<Invoice, 'po_id'> & Partial<Pick<Invoice, 'amount' | 'po_amount' | 'difference' | 'difference_reason'>>)[];
  payments: Pick<PaymentRecord, 'po_id' | 'status' | 'amount_to_pay' | 'amount_paid' | 'paid_amount' | 'balance_outstanding'>[];
}

/** What a PO's stage is worked out from: its status, and its lines for a diesel PO, which has no GRN. */
export type StagePO = Pick<PurchaseOrder, 'id' | 'status'> & Partial<Pick<PurchaseOrder, 'items' | 'is_inhouse_store' | 'grand_total' | 'invoicing_closures'>>;

/**
 * Where a PO is in its lifecycle: approval, issue, delivery (challan dispatched, goods received),
 * invoicing and settlement. Derived from the linked records so existing data needs no migration.
 */
export function poStage(po: StagePO, records: LifecycleRecords): PoStage {
  if (po.status === 'Cancelled') return 'Cancelled';
  if (po.status === 'Pending Approval') return 'PO Awaiting Approval';

  const invoices = records.invoices.filter((inv) => inv.po_id === po.id);
  const payments = records.payments.filter((pay) => pay.po_id === po.id);

  // A diesel PO goes from issue to its invoice, with no challan or GRN between (Karan's PDF of 24 Dec, point 5)
  if (invoices.length > 0 && isDirectBillPO(po, records.challans)) {
    const billed = leftToBill({ ...po, grand_total: po.grand_total ?? 0 }, invoices.map((inv) => ({ ...inv, amount: inv.amount ?? 0 }))) === 0;
    const allPaid = payments.length > 0 && payments.every((pay) => outstandingAmountOf(pay) === 0);
    return billed && allPaid ? 'Settled' : 'Invoiced';
  }

  if (po.status === 'Received') {
    if (invoices.length > 0) {
      const allPaid = payments.length > 0 && payments.every((pay) => outstandingAmountOf(pay) === 0);
      return allPaid ? 'Settled' : 'Invoiced';
    }
    return 'Received';
  }

  if (po.status === 'Partially Received') return 'Partially Received';

  // Legacy challans have no status and count as already received.
  const hasChallanInTransit = records.challans.some((c) => c.po_id === po.id && c.status === 'Dispatched');
  return hasChallanInTransit ? 'In Transit' : 'PO Issued';
}

/**
 * poStage for a whole list: the records are put by PO once, not searched for every row (Karan's PDF of 24 Dec, point
 * 11). The answer for each PO is kept.
 */
export function poStageLookup(records: LifecycleRecords): (po: StagePO) => PoStage {
  const challans = indexBy(records.challans, (c) => c.po_id);
  const invoices = indexBy(records.invoices, (i) => i.po_id);
  const payments = indexBy(records.payments, (p) => p.po_id);
  const stages = new Map<string, PoStage>();
  return (po) => {
    const known = stages.get(po.id);
    if (known) return known;
    const stage = poStage(po, { challans: challans.get(po.id) ?? [], grns: [], invoices: invoices.get(po.id) ?? [], payments: payments.get(po.id) ?? [] });
    stages.set(po.id, stage);
    return stage;
  };
}

/**
 * Where a requirement T.D serves stands while no PO says more (T.D note): served from stock in full, in part, or
 * marked complete. Undefined when there is a PO, or nothing was sent from stock.
 */
export function servedStage(
  serving: { complete: boolean; completeBy?: string; stockChallans: Pick<Challan, 'status'>[]; pos: unknown[] } | null
): RequirementStage | undefined {
  if (!serving || serving.pos.length > 0) return undefined;
  if (serving.completeBy === 'marked') return 'Marked complete';
  const sent = serving.stockChallans.some((c) => c.status !== 'Rejected');
  if (!sent) return undefined;
  return serving.complete ? 'Sent from stock' : 'Part sent from stock';
}

/** Where a requirement is: its own approval stages first, then the stage of the PO raised against it. */
export function requirementStage(
  requirement: Pick<SiteRequirement, 'status'>,
  po: StagePO | undefined,
  records: LifecycleRecords
): RequirementStage {
  if (po) return poStage(po, records);

  switch (requirement.status) {
    case 'Draft':
      return 'Draft';
    case 'Submitted':
      return 'Awaiting Purchase Head';
    case 'Query':
      return 'Query Raised';
    case 'Rejected':
      return 'Rejected';
    default:
      return 'Approved - PO Pending';
  }
}

export function stageTone(stage: RequirementStage): StageTone {
  switch (stage) {
    case 'Settled':
    case 'Received':
    case 'Sent from stock':
    case 'Marked complete':
      return 'success';
    case 'Rejected':
    case 'Cancelled':
      return 'danger';
    case 'In Transit':
    case 'Part sent from stock':
    case 'Partially Received':
    case 'PO Issued':
    case 'Invoiced':
      return 'info';
    case 'Awaiting Purchase Head':
    case 'Query Raised':
    case 'Approved - PO Pending':
    case 'PO Awaiting Approval':
      return 'warning';
    default:
      return 'neutral';
  }
}
