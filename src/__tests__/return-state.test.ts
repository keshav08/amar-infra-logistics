import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { poReturnState, returnableQty } from '@/lib/finance';
import type { Challan } from '@/types';

/**
 * Client 11 Dec, item 7: "Return goods to vendor" on PO-2026-0115-6H (J.K. LAXMI CEMENT, 1,000 Ton TMT Steel)
 * read "Returnable (received − returned): 0 Ton" with a dead box. The demo's records match the PO line; the PO was
 * issued at 9:11 and received at 9:18, so the screen had been opened before anything arrived. It now says so, and
 * the PO row offers "Return to vendor" only once something can go back.
 */
const PO = { id: 'PO-2026-0115-6H', items: [{ id: 'po-1796960103387-2-line-1', item_name: 'TMT Steel (10/12/16/20mm)', unit: 'Ton' }] };
const GRN = { po_id: PO.id, item_name: 'TMT Steel (10/12/16/20mm)', qty_received: 1000 };
const none = { grns: [], challans: [] as Challan[], priorReturns: [] };

describe('what can go back to the vendor on a PO', () => {
  it('before the receipt: nothing received, so nothing to offer', () => {
    expect(returnableQty({ poId: PO.id, itemName: PO.items[0].item_name, ...none })).toBe(0);
    expect(poReturnState(PO, none)).toBe('nothing-received');
  });

  it('after GRN-2026-0187-6H for 1,000 Ton: all of it can go back', () => {
    const records = { ...none, grns: [GRN] };
    expect(returnableQty({ poId: PO.id, itemName: PO.items[0].item_name, ...records })).toBe(1000);
    expect(poReturnState(PO, records)).toBe('returnable');
  });

  it('once everything received has gone back, nothing is left to return', () => {
    const records = { ...none, grns: [GRN], priorReturns: [{ po_id: PO.id, lines: [{ item_name: 'TMT Steel (10/12/16/20mm)', qty_returned: 1000 }] }] };
    expect(poReturnState(PO, records)).toBe('all-returned');
    const part = { ...records, priorReturns: [{ po_id: PO.id, lines: [{ item_name: 'TMT Steel (10/12/16/20mm)', qty_returned: 999.5 }] }] };
    expect(poReturnState(PO, part)).toBe('returnable');
    expect(returnableQty({ poId: PO.id, itemName: PO.items[0].item_name, ...part })).toBe(0.5);
  });

  it('a receipt on another PO does not count', () => {
    expect(poReturnState(PO, { ...none, grns: [{ ...GRN, po_id: 'PO-2026-0116-6H' }] })).toBe('nothing-received');
  });

  it('the PO row and the return screen use it, and the screen refreshes as records arrive', () => {
    const list = readFileSync('src/components/po/POList.tsx', 'utf8');
    expect(list).toMatch(/poReturnState\(po, \{[^}]*\}\) === 'returnable' && \(\s*<button onClick=\{\(\) => onOpenPurchaseReturn/);
    const modal = readFileSync('src/components/returns/PurchaseReturnModal.tsx', 'utf8');
    expect(modal).toContain('Nothing has been received on ${activePO?.po_number');
    expect(modal).toContain('dbStore.subscribe(() => setStoreTick');
    expect(modal).toContain('[activePO, source, storeTick]');
    expect(modal).not.toContain('disabled={line.max_qty <= 0}');
  });
});
