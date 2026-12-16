import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { chargesGstProblem, freightRow, otherChargeRow } from '@/lib/po-charges';
import { emptyPOLine, linesGstProblem } from '@/lib/po-lines';
import { itemSuggestionsFor } from '@/lib/po-units';

/**
 * Client 11 Dec, item 6 (QA 1112, B4): on Issue PO a new line came with GST at 18%, the Freight and Other charges rows
 * at a real 0%, the item suggestions hung over the Quantity, Unit and Rate boxes, and an empty box was refused with the
 * browser's "Please fill in this field". GST now starts as "Select GST" and is picked; the suggestions open under the
 * name box; refusals name the line.
 */
describe('GST is picked, never pre-set', () => {
  it('a line names itself until its GST is picked', () => {
    const lines = [{ ...emptyPOLine('a'), item_name: 'Cement OPC 53' }, emptyPOLine('b')];
    expect(linesGstProblem(lines, new Set())).toBe('Line 1 (Cement OPC 53): select the GST. Line 2: select the GST.');
    expect(linesGstProblem(lines, new Set(['a']))).toBe('Line 2: select the GST.');
    expect(linesGstProblem(lines, new Set(['a', 'b']))).toBeNull();
  });

  it('a charge with an amount needs its GST picked, 0% included; an empty row needs none', () => {
    const rows = [{ ...freightRow(), amount: 500 }, { ...otherChargeRow('c1'), name: 'Packing', amount: 200 }, otherChargeRow('c2')];
    expect(chargesGstProblem(rows, new Set())).toBe('Freight: select the GST. Other charge 1 (Packing): select the GST.');
    expect(chargesGstProblem(rows, new Set(['freight', 'c1']))).toBeNull();
    expect(chargesGstProblem([freightRow()], new Set())).toBeNull();
  });
});

describe('the item suggestions under the name box', () => {
  const names = ['TMT Steel (10/12/16/20mm)', 'Binding Wire', 'Steel Plate 6mm', 'TMT Steel 8mm'];
  it('offer the names containing what is typed, those starting with it first', () => {
    expect(itemSuggestionsFor('steel', names)).toEqual(['Steel Plate 6mm', 'TMT Steel (10/12/16/20mm)', 'TMT Steel 8mm']);
    expect(itemSuggestionsFor('', names)).toEqual(names);
    expect(itemSuggestionsFor('cement', names)).toEqual([]);
  });

  it('close once the name matches one, and offer at most 8', () => {
    expect(itemSuggestionsFor('binding wire', names)).toEqual([]);
    expect(itemSuggestionsFor('', Array.from({ length: 12 }, (_, i) => `Item ${i}`))).toHaveLength(8);
  });
});

describe('the Issue PO line boxes', () => {
  const editor = readFileSync('src/components/po/POLinesEditor.tsx', 'utf8');
  it('use our own list under the name box, not the browser datalist, and picking fills the name only', () => {
    expect(editor).not.toContain('<datalist');
    // The list is the shared SuggestBox (client 15 Dec, item 7); picking puts the name in, nothing else
    expect(readFileSync('src/components/common/SuggestBox.tsx', 'utf8')).toContain('role="listbox"');
    expect(editor).toMatch(/onPick=\{\(option\) => onChange\(option\.key\)\}/);
  });

  it('leave empty boxes to the form, which names the line, and start GST at "Select GST"', () => {
    expect(editor).not.toMatch(/\brequired\b\s*\/?>/);
    expect(editor).toContain('Select GST');
    expect(readFileSync('src/components/po/POChargesEditor.tsx', 'utf8')).toContain('Select GST');
    expect(readFileSync('src/lib/po-drafts.ts', 'utf8')).not.toContain('defaultGstFor');
  });
});
