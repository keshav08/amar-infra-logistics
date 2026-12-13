import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatQty, receiptDifference } from '@/lib/amounts';

/**
 * Client 11 Dec, item 10a: 124.78 of 125 Bags typed on "POs to receive at site" read
 * "0.21999999999999886 still to come later". Every shortfall or excess shown is worked to 3 decimals.
 */
describe('what arrived against what was due', () => {
  it('125 − 124.78 is 0.22 short, shown as 0.22', () => {
    expect(125 - 124.78).not.toBe(0.22);
    const { short, excess } = receiptDifference(125, 124.78);
    expect(short).toBe(0.22);
    expect(excess).toBe(0);
    expect(formatQty(short)).toBe('0.22');
  });

  it('an excess, an exact receipt and thousandths', () => {
    expect(receiptDifference(111.7, 111.72)).toEqual({ short: 0, excess: 0.02 });
    expect(receiptDifference(225, 225)).toEqual({ short: 0, excess: 0 });
    expect(receiptDifference(0.3, 0.1)).toEqual({ short: 0.2, excess: 0 });
    expect(receiptDifference(10, 9.999)).toEqual({ short: 0.001, excess: 0 });
  });

  it('the receive screens, PO lots and dispatch desk print no raw subtraction', () => {
    const receive = readFileSync('src/components/grn/ChallanReceiveView.tsx', 'utf8');
    expect(receive).not.toMatch(/line\.toReceive - entered|entered - line\.qty_sent_site/);
    expect(receive).toContain('{formatQty(short)} still to come later');
    // The short text, with the site's choice once made (client 11 Dec, item 10b), is worked out in one place
    expect(receive).toContain('shortStatusText(short, choice)');
    expect(readFileSync('src/lib/short-receipt.ts', 'utf8')).toContain('`Short by ${formatQty(short)}`');
    expect(readFileSync('src/components/po/POList.tsx', 'utf8')).not.toMatch(/sentSoFar \+=|orderedQty - sentSoFar/);
    expect(readFileSync('src/components/challan/POOutstandingView.tsx', 'utf8')).not.toMatch(/rec - sent|sum \+ l\.qty_received_shop/);
  });
});
