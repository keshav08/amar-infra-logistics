import { describe, it, expect } from 'vitest';
import { buildCsv } from '@/lib/csv-export';

describe('buildCsv', () => {
  it('quotes cells containing commas, quotes and newlines', () => {
    const csv = buildCsv(['Site', 'Note'], [['Plot #3, Raipur', 'He said "ok"\nnext']]);
    expect(csv).toBe('Site,Note\n"Plot #3, Raipur","He said ""ok""\nnext"');
  });

  it('neutralises spreadsheet formulas in text cells', () => {
    const csv = buildCsv(['Vendor'], [['=HYPERLINK("http://evil")'], ['+1+1'], ['@SUM(A1)'], ['-2+3']]);
    const lines = csv.split('\n');
    expect(lines[1].startsWith(`"'=`)).toBe(true);
    expect(lines[2]).toBe("'+1+1");
    expect(lines[3]).toBe("'@SUM(A1)");
    expect(lines[4]).toBe("'-2+3");
  });

  it('leaves genuine negative numbers and percentages alone', () => {
    const csv = buildCsv(['Amount', 'Var'], [[-1500.5, '-20%'], ['-300', '+5']]);
    expect(csv.split('\n')[1]).toBe('-1500.5,-20%');
    expect(csv.split('\n')[2]).toBe('-300,+5');
  });

  it('writes empty cells for null and undefined', () => {
    expect(buildCsv(['A', 'B'], [[null, undefined]]).split('\n')[1]).toBe(',');
  });
});
