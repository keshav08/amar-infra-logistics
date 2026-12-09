import { describe, it, expect } from 'vitest';
import { isMadeUpSpecification, typedSpecification } from '@/lib/po-lines';

/** Client item 56 (Changes.pdf 3.3): "We wrote only steel, this bracket comes by itself." */
describe('a PO line specification', () => {
  it('is made up when the old form wrote it by itself', () => {
    for (const text of ['Gitti Standard Spec', 'Steel Standard Spec', 'Machine Crushed Basalt', 'Spare Parts (In-House Store Stock)', ' Cement standard spec ']) {
      expect(isMadeUpSpecification(text)).toBe(true);
    }
  });

  it('is kept when someone typed it', () => {
    for (const text of ['Direct refinery tanker load', 'IS 383 graded blue aggregate for M35 concrete mix', 'Grid: 10mm (12.5T), 12mm (18T)', 'Standard Spec', '']) {
      expect(isMadeUpSpecification(text)).toBe(false);
    }
  });

  it('shows and prints only typed text', () => {
    expect(typedSpecification({ specifications: 'Gitti Standard Spec' })).toBe('');
    expect(typedSpecification({ specifications: 'Machine Crushed Basalt' })).toBe('');
    expect(typedSpecification({ specifications: ' Fresh factory batch ' })).toBe('Fresh factory batch');
  });
});

describe('the PO PDF', () => {
  it('prints the logo and only what was typed: no made-up specification, address, GSTIN or Director name', async () => {
    const { generatePOPDF } = await import('@/lib/pdf-generator');
    const po = {
      id: 'PO-1', po_number: 'PO-2026-0075-6U', created_at: '2026-12-09T06:00:00Z', vendor_name: 'GANPATI STONE CRUSHER', vendor_gstin: '', vendor_phone: '', vendor_address: '',
      site_name: 'CG-03 (P1) Hatma Kondagaon', site_incharge_name: 'Santosh Sahoo', site_incharge_mobile: '9777993242', delivery_date: '2026-12-12',
      items: [
        { id: 'a', item_name: 'Gitti', specifications: 'Gitti Standard Spec', quantity: 10, unit: 'Nos', rate: 1063, gst_percent: 18, amount: 10630, freight_amount: 0 },
        { id: 'b', item_name: 'steel', specifications: 'Machine Crushed Basalt', quantity: 50, unit: 'Brass', rate: 2932.2, gst_percent: 18, amount: 146610, freight_amount: 0 },
      ],
      total_base_amount: 157240, total_tax_amount: 28303.2, total_freight: 0, grand_total: 185543, advance_amount_paid: 0, terms_and_conditions: '', created_by_name: 'Authoriser',
    };
    const pdf = generatePOPDF(po as never).output();
    expect(pdf).toContain('/Subtype /Image');
    for (const absent of ['Standard Spec', 'Machine Crushed Basalt', '22AAACI9988D1ZP', 'Ring Road', 'Amar Singhania', 'undefined']) {
      expect(pdf).not.toContain(absent);
    }
    expect(pdf).toContain('PO-2026-0075-6U');
  });
});
