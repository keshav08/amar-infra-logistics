import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { draftIssues, issuesSummary, lineFieldProblems, newDraft, type PODraft } from '@/lib/po-drafts';
import type { POLineItem } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

const line = (name: string, quantity: number, rate: number, unit = 'MT'): POLineItem => ({
  id: name || `line-${quantity}-${rate}`,
  item_name: name,
  specifications: '',
  quantity,
  unit,
  rate,
  gst_percent: 18,
  amount: quantity * rate,
  freight_amount: 0,
});
const complete = (key: string, vendorId: string, init: Partial<PODraft> = {}): PODraft => {
  const lineItems = init.lineItems ?? [line('TMT 16mm', 2, 50000)];
  return newDraft(key, { material: 'Steel', vendorId, deliveryDate: dateKeyDaysFromToday(10), lineItems, gstPicked: lineItems.map((l) => l.id), ...init });
};
const opts = { vendorExists: (id: string) => id.startsWith('vendor-'), needsMaterial: true };

describe('client 15 Dec, item 8: Multiple PO shows everything missing, where it is', () => {
  it('a complete PO has nothing missing', () => {
    expect(draftIssues(complete('po-1', 'vendor-a'), opts)).toEqual([]);
  });

  it('lists every missing thing of a PO, not only the first, each tied to its box', () => {
    const d = complete('po-2', '', { deliveryDate: '', lineItems: [line('TMT 16mm', 2, 0), line('', 0, 0, '')], gstPicked: ['TMT 16mm'] });
    const issues = draftIssues(d, opts);
    expect(issues.map((i) => [i.field, i.line, i.message])).toEqual([
      ['vendor', undefined, 'vendor missing'],
      ['line', 0, 'line 1: rate missing'],
      ['line', 1, 'line 2: item name, quantity, unit, rate and GST missing'],
    ]);
    // The delivery date is optional (Karan, 16-17 Dec): an empty one is not missing
    expect(issues[2].lineFields).toEqual(['name', 'qty', 'unit', 'rate', 'gst']);
  });

  it('the summary names the PO and the line: "PO 2: vendor missing; PO 3, line 1: rate missing"', () => {
    const drafts = [complete('po-1', 'vendor-a'), complete('po-2', ''), complete('po-3', 'vendor-c', { lineItems: [line('Cement', 10, 0, 'Bags')] })];
    const summary = issuesSummary(drafts.map((d) => draftIssues(d, opts)));
    expect(summary.map((s) => [s.index, s.text])).toEqual([
      [1, 'PO 2: vendor missing'],
      [2, 'PO 3, line 1: rate missing'],
    ]);
    // A single PO is not numbered
    expect(issuesSummary([draftIssues(complete('po-1', ''), opts)]).map((s) => s.text)).toEqual(['Vendor missing']);
  });

  it('marks the missing boxes of each line', () => {
    const lines = [line('A', 1, 10), line('B', 0, 10, '')];
    expect([...lineFieldProblems(lines, new Set(['A']))]).toEqual([[1, ['qty', 'unit', 'gst']]]);
  });

  it('the form shows the summary on top, red boxes, red tabs, and jumps to the first one', () => {
    const form = fs.readFileSync(path.join(process.cwd(), 'src/components/po/POCreateForm.tsx'), 'utf8');
    expect(form).toContain('data-testid="po-missing-summary"');
    expect(form).toMatch(/goToIssue\(problem\.index\)/);
    expect(form).toMatch(/\[data-testid="po-create-form"\] \[data-po-invalid\]/);
    expect(form).toMatch(/lineProblems=\{lineProblems\}/);
    expect(form).toMatch(/<MissingRing issue=\{issueOf\('vendor'\)\}>/);
    expect(fs.readFileSync(path.join(process.cwd(), 'src/components/po/POPartyTerms.tsx'), 'utf8')).toMatch(/deliveryIssue \? '!border-rose-500/);
  });
});
