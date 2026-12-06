import { dbStore } from '@/lib/db-store';
import type { Challan, GRNAttachments, PurchaseOrder, UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

export const PHOTO = 'data:image/jpeg;base64,AAA';
export const REQUIRED_PHOTOS: GRNAttachments = { site_slip: PHOTO, bill: PHOTO, vehicle_photo_front: PHOTO };
export const DIRECTOR = { id: 'user-karan', name: 'Karan' };

/** Registers a user and approves them as the director would. */
export function addApprovedUser(input: Parameters<typeof dbStore.registerUser>[0]): UserProfile {
  const user = dbStore.registerUser(input);
  dbStore.approveUser(user.id, 'Karan', 'director');
  return user;
}

export interface FixtureOptions {
  siteIndex?: number;
  category?: string;
}

/** Steel 10 MT + cement 1000 bags, issued, no advance. */
export function createTwoLinePO({ siteIndex = 0, category = 'Steel' }: FixtureOptions = {}): PurchaseOrder {
  const site = dbStore.getSites()[siteIndex];
  const vendor = dbStore.getVendors()[0];
  const req = dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: category,
    input_mode: 'photo',
    item_details: { item_name: 'TMT Steel Fe550D', quantity: 10, unit: 'MT' },
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-se-1',
    requested_by_name: 'Raju Goyal',
    requested_by_phone: '7974261631',
    status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
  return dbStore.createPO({
    requirement_id: req.id,
    site_id: site.id,
    site_name: site.name,
    site_address: site.address,
    site_incharge_name: site.incharge_name,
    site_incharge_mobile: site.incharge_phone,
    vendor_id: vendor.id,
    vendor_name: vendor.name,
    vendor_gstin: vendor.gstin,
    vendor_phone: vendor.phone,
    vendor_address: vendor.address,
    items: [
      { id: 'steel', item_name: 'TMT Steel Fe550D', specifications: '', unit: 'MT', quantity: 10, rate: 60000, gst_percent: 18, amount: 600000, freight_amount: 0 },
      { id: 'cement', item_name: 'OPC 53 Cement', specifications: '', unit: 'Bags', quantity: 1000, rate: 400, gst_percent: 18, amount: 400000, freight_amount: 0 },
    ],
    total_base_amount: 1000000,
    total_tax_amount: 180000,
    total_freight: 0,
    grand_total: 1180000,
    advance_amount_paid: 0,
    balance_payable: 1180000,
    delivery_date: '2026-12-10',
    terms_and_conditions: '30 days net',
    status: 'Issued',
    created_by_id: 'user-pur-1',
    created_by_name: 'Purchaser',
  });
}

const LINE_NAMES = { steel: 'TMT Steel Fe550D', cement: 'OPC 53 Cement' } as const;
const LINE_ORDERED = { steel: 10, cement: 1000 } as const;

export function dispatch(
  po: PurchaseOrder,
  sent: { lineId: 'steel' | 'cement'; qty: number }[],
  actorRole: 'purchaser' | 'director' = 'purchaser'
): Challan {
  return dbStore.addChallan(
    {
      challan_number: `CHAL/${po.po_number}/${dbStore.getChallans().length + 1}`,
      po_id: po.id,
      po_number: po.po_number,
      requirement_id: po.requirement_id,
      vendor_id: po.vendor_id,
      vendor_name: po.vendor_name,
      site_from_id: 'shop-vendor',
      site_from_name: po.vendor_name,
      site_to_id: po.site_id,
      site_to_name: po.site_name,
      date: '2026-12-05',
      vehicle_number: 'CG-04-JB-8821',
      actual_qty: sent.reduce((sum, s) => sum + s.qty, 0),
      lines: sent.map((s, i) => ({
        id: `cl-${dbStore.getChallans().length}-${i}-${s.lineId}`,
        challan_id: '',
        po_line_id: s.lineId,
        item_name: LINE_NAMES[s.lineId],
        qty_received_shop: s.qty,
        qty_required_po: LINE_ORDERED[s.lineId],
        qty_sent_site: s.qty,
        outstanding_qty: 0,
        stock_qty: 0,
      })),
      attachments: {},
      created_by_id: 'user-pur-1',
      created_by_name: 'Purchaser',
    },
    'Purchaser',
    actorRole
  );
}

export function receiveAll(
  challan: Challan,
  overrides: Record<number, number> = {},
  who: { id: string; name: string } = { id: 'user-se-1', name: 'Raju Goyal' }
) {
  return dbStore.receiveChallan(challan.id, {
    lines: challan.lines.map((line, i) => ({ line_id: line.id, qty_received: overrides[i] ?? line.qty_sent_site })),
    attachments: REQUIRED_PHOTOS,
    receivedById: who.id,
    receivedByName: who.name,
  });
}
