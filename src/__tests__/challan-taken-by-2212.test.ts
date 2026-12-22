import { describe, expect, it } from 'vitest';
import { applyChallanEdit, changeSummary, changesLockedChallanFields, isEmptyEdit } from '@/lib/challan-edit';
import { generateDeliveryChallanPDF } from '@/lib/pdf-generator';
import { vehicleForReceipt } from '@/lib/fleet';
import type { Challan } from '@/types';

const challan = {
  id: 'c1', challan_number: 'CHAL/2026-0102/1', po_id: 'P', po_number: 'PO-2026-0102', vendor_name: 'V', site_from_name: 'V', site_to_name: 'S', date: '2026-12-22',
  vehicle_number: 'Auto - 1234', taken_by_name: 'Ramu Yadav', status: 'Dispatched', actual_qty: 1, attachments: {}, created_by_name: 'A', created_at: '2026-12-22',
  lines: [{ id: 'l', challan_id: 'c1', po_line_id: 'p', item_name: 'Belt', qty_received_shop: 1, qty_required_po: 1, qty_sent_site: 1, outstanding_qty: 0, stock_qty: 0 }],
} as unknown as Challan;

/** Sunny, 22 Dec: who took the goods, beside the vehicle; and the GRN carries the challan's vehicle (Karan). */
describe('who took the goods', () => {
  it('prints on the challan, and only when named', () => {
    expect(generateDeliveryChallanPDF(challan).output()).toContain('Taken by: Ramu Yadav');
    expect(generateDeliveryChallanPDF({ ...challan, taken_by_name: undefined }).output()).not.toContain('Taken by');
  });

  it('changes like the vehicle does: through the Director, with the change in words', () => {
    const changes = { taken_by_name: 'Shyam' };
    expect(isEmptyEdit([challan], changes)).toBe(false);
    expect(isEmptyEdit([challan], { taken_by_name: 'Ramu Yadav' })).toBe(true);
    expect(changeSummary([challan], changes)).toBe('Taken by Ramu Yadav → Shyam');
    const [kept] = applyChallanEdit([challan], changes).kept;
    expect(kept.taken_by_name).toBe('Shyam');
    expect(changesLockedChallanFields({ ...challan }, { ...kept })).toBe(true);
    // A challan saved before this has no name: receiving it is not a change
    expect(changesLockedChallanFields({ ...challan, taken_by_name: undefined }, { ...challan, taken_by_name: undefined, status: 'Received' })).toBe(false);
  });
});

describe('the vehicle on a receipt', () => {
  it('a receipt starts with the vehicle of the challan on its way, else the diesel PO’s, else empty', () => {
    const c = (status: 'Dispatched' | 'Received', vehicle_number: string, created_at: string) => ({ po_id: 'P', status, vehicle_number, date: '', created_at });
    const all = [c('Dispatched', 'CG-07-CK-1111', '2026-12-20'), c('Dispatched', 'CG-07-CK-2222', '2026-12-21'), c('Received', 'CG-07-CK-3333', '2026-12-22')];
    expect(vehicleForReceipt({ id: 'P' }, all)).toBe('CG-07-CK-2222');
    expect(vehicleForReceipt({ id: 'Q', vehicle_number: 'CG-04-JB-8821' }, all)).toBe('CG-04-JB-8821');
    expect(vehicleForReceipt({ id: 'Q' }, all)).toBe('');
  });
});
