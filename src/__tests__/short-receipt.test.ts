import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { lineValueAt } from '@/lib/amounts';
import { poBalancePayable, poSettlementSummary } from '@/lib/finance';
import { shortReceiptProblem } from '@/lib/short-receipt';
import { notificationTab } from '@/lib/notification-links';
import { TD_PERSON_ID, TD_PERSON_NAME } from '@/lib/transport-dept';
import type { ShortReceiptChoice } from '@/types';
import { DIRECTOR, ENGINEER, REQUIRED_PHOTOS, dispatchLines, line, raisePOWith } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, items 10b and 10c: 124.78 of 125 Bags arrived and the screen said "still to come later". A shortfall
 * is not always to come: the site says which, the remark is then compulsory, and the purchase person and the
 * Director are told of every short receipt, however small.
 */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const CEMENT = () => line('cem', 'Cement OPC 53', 'Bags', 125, 300);
const poNow = (id: string) => dbStore.getPOById(id)!;
const payments = () => dbStore.getPayments('all');
const receiveDirect = (poId: string, qty: number, choice?: ShortReceiptChoice, remarks?: string) =>
  dbStore.receivePODirect(poId, {
    vehicleNumber: 'CG07LY4441',
    lines: [{ line_id: 'cem', qty_received: qty, ...(choice ? { short_choice: choice } : {}) }],
    ...(remarks !== undefined ? { remarks } : {}),
    attachments: REQUIRED_PHOTOS,
    receivedById: ENGINEER.id,
    receivedByName: ENGINEER.name,
  });

describe('the rule', () => {
  it('a short line needs the choice, then the remark; a full receipt needs neither', () => {
    const due = { itemName: 'Cement OPC 53', unit: 'Bags', due: 125, arrived: 124.78 };
    expect(shortReceiptProblem([due], '')).toBe('Cement OPC 53: 0.22 Bags short. Choose "More will come later" or "Short: will not come".');
    expect(shortReceiptProblem([{ ...due, choice: 'will_not_come' }], '  ')).toBe('Enter the receiving remark: what arrived short, and why.');
    expect(shortReceiptProblem([{ ...due, choice: 'will_not_come' }], 'Two bags torn')).toBeNull();
    expect(shortReceiptProblem([{ ...due, arrived: 125 }], '')).toBeNull();
  });
});

describe('a receipt without a challan, short', () => {
  it('is refused until the site says whether the rest will come, and gives a remark', () => {
    const po = raisePOWith([CEMENT()], false);
    expect(() => receiveDirect(po.id, 124.78)).toThrow('Cement OPC 53: 0.22 Bags short.');
    expect(() => receiveDirect(po.id, 124.78, 'will_not_come', '')).toThrow('Enter the receiving remark');
    expect(dbStore.getGRNs().filter((g) => g.po_id === po.id)).toHaveLength(0);
  });

  it('"More will come later" keeps the rest open on the PO, as before', () => {
    const po = raisePOWith([CEMENT()], false);
    const [grn] = receiveDirect(po.id, 124.78, 'more_to_come', 'Rest with the next truck');
    expect(grn).toMatchObject({ discrepancy_flag: 'short', short_choice: 'more_to_come', short_qty: 0.22 });
    expect(poNow(po.id).status).toBe('Partially Received');
    expect(dbStore.getDirectReceiptLines(po.id)[0].toReceive).toBe(0.22);
    expect(poNow(po.id).short_closures ?? []).toEqual([]);
  });

  it('"Short: will not come" completes the PO at what arrived, and the shortfall is not owed', () => {
    const po = raisePOWith([CEMENT()], false);
    const owedBefore = poBalancePayable(poNow(po.id), payments());
    const [grn] = receiveDirect(po.id, 124.78, 'will_not_come', 'Two bags torn, vendor will not replace');
    expect(grn).toMatchObject({ short_choice: 'will_not_come', short_qty: 0.22 });
    expect(grn.discrepancy_notes).toContain('will not come');
    const after = poNow(po.id);
    expect(after.status).toBe('Received');
    expect(dbStore.getDirectReceiptLines(po.id)[0].toReceive).toBe(0);
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).not.toContain(po.id);
    const value = lineValueAt(CEMENT(), 0.22);
    expect(after.short_closures).toEqual([
      expect.objectContaining({ po_line_id: 'cem', qty: 0.22, unit: 'Bags', value, grn_id: grn.id, remark: 'Two bags torn, vendor will not replace', closed_by_name: ENGINEER.name }),
    ]);
    // 0.22 Bags at ₹300 + 18% GST is ₹77.88 off what is owed and off what is still to invoice
    expect(value).toBe(77.88);
    expect(poBalancePayable(after, payments())).toBe(owedBefore - 77.88);
    expect(poSettlementSummary(after, [], payments()).yetToInvoice).toBe(after.grand_total - 77.88);
  });

  it('tells the purchase team and the Director, with due, arrived, the difference, the choice and the remark', () => {
    const po = raisePOWith([CEMENT()], false);
    receiveDirect(po.id, 124.78, 'will_not_come', 'Two bags torn');
    const notices = dbStore.getNotifications().filter((n) => n.type === 'SHORT_RECEIPT' && n.entity_id === po.id);
    expect(notices.some((n) => n.targetRoles?.includes('director'))).toBe(true);
    expect(notices.some((n) => n.targetRoles?.includes('purchase_head'))).toBe(true);
    expect(notices[0].title).toBe(`Received short: ${po.po_number}`);
    expect(notices[0].message).toContain('Cement OPC 53: due 125 Bags, arrived 124.78, short 0.22 (Short: will not come). Remark: "Two bags torn" (Ramesh Mohanty).');
    expect(notificationTab({ type: 'SHORT_RECEIPT', title: notices[0].title }, 'purchase_head')).toBe('pos');
    // A full receipt tells nobody of a shortfall
    const full = raisePOWith([CEMENT()], false);
    receiveDirect(full.id, 125);
    expect(dbStore.getNotifications().some((n) => n.type === 'SHORT_RECEIPT' && n.entity_id === full.id)).toBe(false);
  });

  it('deleting the receipt opens the shortfall again', () => {
    const po = raisePOWith([CEMENT()], false);
    const [grn] = receiveDirect(po.id, 124.78, 'will_not_come', 'Two bags torn');
    dbStore.setAllowDeletingEntries(true, { ...DIRECTOR, role: 'director' } as never);
    dbStore.deleteEntry('grn', grn.id, 'Entered on the wrong PO', { ...DIRECTOR, role: 'director' });
    expect(poNow(po.id).short_closures).toEqual([]);
    expect(poNow(po.id).status).toBe('Issued');
    expect(dbStore.getDirectReceiptLines(po.id)[0].toReceive).toBe(125);
  });
});

describe('a challan received short', () => {
  const TWO = () => [line('steel', 'TMT Steel 12mm', 'MT', 10, 60000), line('sand', 'River Sand', 'CUM', 20, 1500)];
  const receive = (challanId: string, qty: number[], choice?: ShortReceiptChoice, remarks = 'Checked at the gate') => {
    const challan = dbStore.getChallans().find((c) => c.id === challanId)!;
    return dbStore.receiveChallan(challanId, {
      lines: challan.lines.map((l, i) => ({ line_id: l.id, qty_received: qty[i], ...(choice ? { short_choice: choice } : {}) })),
      remarks,
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
  };

  it('"More will come later": the rest is to send again on a new challan', () => {
    const po = raisePOWith(TWO());
    const challan = dispatchLines(po, [{ lineId: 'steel', qty: 10 }]);
    expect(() => receive(challan.id, [8])).toThrow('TMT Steel 12mm: 2 MT short.');
    receive(challan.id, [8], 'more_to_come');
    const steel = dbStore.getPODeliveryMatrix(po.id)[0];
    expect(steel).toMatchObject({ sent: 8, received: 8, outstandingToSend: 2, closedShort: 0 });
    expect(poNow(po.id).status).toBe('Partially Received');
    expect(dispatchLines(poNow(po.id), [{ lineId: 'steel', qty: 2 }]).lines[0].qty_sent_site).toBe(2);
  });

  it('"Short: will not come": the line closes at what arrived, a line that arrived empty too', () => {
    const po = raisePOWith(TWO());
    const challan = dispatchLines(po, [
      { lineId: 'steel', qty: 10 },
      { lineId: 'sand', qty: 20 },
    ]);
    const { grns } = receive(challan.id, [8, 0], 'will_not_come', 'Two MT and the sand never loaded');
    expect(grns).toHaveLength(1);
    const matrix = dbStore.getPODeliveryMatrix(po.id);
    expect(matrix[0]).toMatchObject({ received: 8, closedShort: 2, outstandingToSend: 0 });
    expect(matrix[1]).toMatchObject({ received: 0, closedShort: 20, outstandingToSend: 0 });
    expect(poNow(po.id).status).toBe('Received');
    expect(poNow(po.id).short_closures?.map((c) => [c.po_line_id, c.qty, Boolean(c.grn_id), c.challan_id])).toEqual([
      ['steel', 2, true, challan.id],
      ['sand', 20, false, challan.id],
    ]);
    expect(dbStore.getChallans().find((c) => c.id === challan.id)?.lines.map((l) => l.short_choice)).toEqual(['will_not_come', 'will_not_come']);
  });
});

describe('a stock challan received short', () => {
  it('"Short: will not come": the shortfall is back in stock, and the requirement line closes at what arrived', () => {
    const karan = dbStore.getUsers().find((u) => u.id === 'user-karan')!;
    const req = dbStore.createRequirement({
      site_id: 'site-odi', site_name: 'OD-01 Narbhangpur Odisha', item_category: 'Spare Parts', categories: ['Spare Parts'],
      items: [{ id: 'l1', category: 'Spare Parts', item_name: 'Tyre 10.00-20', quantity: 4, unit: 'Nos' }],
      input_mode: 'typed', priority: 'normal', required_by_date: '2026-12-31',
      requested_by_id: ENGINEER.id, requested_by_name: ENGINEER.name, requested_by_phone: '9826100099', status: 'Submitted',
      purchase_person_id: TD_PERSON_ID, purchase_person_name: TD_PERSON_NAME,
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director', undefined, 'user-karan');
    dbStore.addOpeningStock({ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 10, date: '2026-12-01' }, karan);
    const challan = dbStore.issueFromStock(
      { requirementId: req.id, lines: [{ itemName: 'Tyre 10.00-20', unit: 'Nos', qty: 4 }], chargeToSite: false, vehicleNumber: 'CG07LY4441', date: '2026-12-11' },
      karan
    );
    dbStore.receiveChallan(challan.id, {
      lines: [{ line_id: challan.lines[0].id, qty_received: 3, short_choice: 'will_not_come' }],
      remarks: 'One tyre damaged in transit, not needed now',
      attachments: REQUIRED_PHOTOS,
      receivedById: ENGINEER.id,
      receivedByName: ENGINEER.name,
    });
    const tyre = dbStore.getHeadOfficeStock().find((i) => i.item === 'Tyre 10.00-20')!;
    expect(tyre.inHand).toBe(7);
    expect(dbStore.getServing(dbStore.getRequirementById(req.id)!).lines[0]).toMatchObject({ fromStock: 3, closedShort: 1, left: 0 });
  });
});

describe('the receive screens', () => {
  it('ask the choice on each short line, and make the remark compulsory once anything is short', () => {
    const src = readFileSync('src/components/grn/ChallanReceiveView.tsx', 'utf8');
    // Both panels (challan, which covers a stock challan, and without a challan) ask, check and send the choice
    expect(src.match(/<ShortChoice\b/g)).toHaveLength(2);
    expect(src.match(/shortReceiptProblem\(shortChecks, remarks\)/g)).toHaveLength(2);
    expect(src.match(/short_choice: check\.choice/g)).toHaveLength(2);
    expect(src.match(/<ReceivingRemarks [^>]*required=\{anyShort\}/g)).toHaveLength(2);
    expect(src).toContain("required ? 'Receiving remarks *' : 'Receiving remarks'");
    expect(src).not.toContain('Receiving remarks (optional)');
    expect(src).toContain('fromStock={challan.stock_issue}');
  });
});
