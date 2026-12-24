import { describe, expect, it } from 'vitest';
import { documentKindOf, documentKindOfBytes, downloadName } from '@/lib/document-kind';
import { poTotals } from '@/lib/amounts';
import { formatRate } from '@/lib/utils';
import { poLinesProblem } from '@/lib/po-lines';

/** Karan's handwritten PDF of 24 Dec. */
describe('point 3: a rate with 3 decimals', () => {
  it('is accepted, and brings 1,000 bags at 230 with 18% GST in it within a rupee of the bill', () => {
    const line = { item_name: 'Cement', quantity: 1000, unit: 'Bags', rate: 194.915, gst_percent: 18, freight_amount: 0 };
    expect(poLinesProblem([line])).toBeNull();
    expect(poTotals([line]).grandTotal).toBe(229999.7);
    expect(poTotals([{ ...line, rate: 194.92 }]).grandTotal).toBe(230005.6);
  });

  it('is shown in full, and a rate of 2 decimals or none as before', () => {
    expect(formatRate(194.915)).toBe('₹194.915');
    expect(formatRate(123456.005)).toBe('₹1,23,456.005');
    expect(formatRate(194.92)).toBe('₹194.92');
    expect(formatRate(385)).toBe('₹385');
    expect(formatRate(undefined)).toBe('₹0');
  });
});

describe('point 3: a PDF bill opens as a PDF', () => {
  it('is told from a photo by its address, and by its bytes when the address does not say', () => {
    expect(documentKindOf('/api/files/vendor-invoices/2026-12/abc.pdf')).toBe('pdf');
    expect(documentKindOf('/api/files/vendor-invoices/2026-12/abc.jpg')).toBe('image');
    expect(documentKindOf('data:application/pdf;base64,JVBERi0=')).toBe('pdf');
    expect(documentKindOf('data:image/jpeg;base64,/9j/')).toBe('image');
    expect(documentKindOf('/api/files/vendor-invoices/1766-bill')).toBeUndefined();
    expect(documentKindOfBytes(new TextEncoder().encode('%PDF-1.7'))).toBe('pdf');
    expect(documentKindOfBytes(new Uint8Array([0xff, 0xd8, 0xff, 0, 0]))).toBe('image');
  });

  it('is downloaded with the right ending', () => {
    expect(downloadName('RCPI/2026-27/457 (RAIPUR CEMENT)', 'pdf', '/api/files/a/b.pdf')).toBe('RCPI-2026-27-457-RAIPUR-CEMENT.pdf');
    expect(downloadName('bill.jpg', 'image', '/api/files/a/b.png')).toBe('bill.png');
  });
});
