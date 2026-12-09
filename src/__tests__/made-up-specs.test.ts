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
