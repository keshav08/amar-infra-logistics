import type { jsPDF } from 'jspdf';
import type { Challan, PurchaseOrder } from '@/types';
import { dbStore } from './db-store';
import type { SetId } from './explorer-sets';
import { generateDeliveryChallanPDF, generatePOPDF } from './pdf-generator';

/**
 * The papers the app itself makes: a PO's PDF and a challan's. They are drawn when asked for, so no file of them is
 * kept; the record's panel shows them beside its uploaded files (Karan, 26 Dec evening: the PO and the challan should
 * open there as the bill does).
 */
export interface OurPaper {
  id: string;
  /** "PO PDF" or "Challan PDF". */
  label: string;
  number: string;
  make: () => jsPDF;
}

/** A challan's PDF, as the Challan tab prints it: one for several POs carries the lines of each. */
export function challanPdf(challan: Challan): jsPDF {
  const poOf = (c: Challan) => dbStore.getPOs().find((p) => p.id === c.po_id);
  const members = challan.challan_group_id ? dbStore.getChallanGroup(challan).map((c) => ({ challan: c, po: poOf(c) })) : undefined;
  const first = members?.[0]?.challan ?? challan;
  return generateDeliveryChallanPDF(first, poOf(first), members);
}

export function ourPapers(set: SetId, raw: readonly object[] = []): OurPaper[] {
  if (set === 'orders') {
    return (raw as PurchaseOrder[]).map((po) => ({
      id: po.id, label: 'PO PDF', number: po.po_number,
      make: () => generatePOPDF(po, { directorName: dbStore.getRequirementById(po.requirement_id)?.confirmed_with_director_name }),
    }));
  }
  if (set === 'challans') return (raw as Challan[]).map((c) => ({ id: c.id, label: 'Challan PDF', number: c.challan_number, make: () => challanPdf(c) }));
  return [];
}
