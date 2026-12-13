import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

/* The 1312/1313 minor screen items, checked in the source the screens are built from. */
const source = (path: string) => fs.readFileSync(`${process.cwd()}/${path}`, 'utf8');

describe('screen fixes from QA 1312/1313', () => {
  it('Issue from stock refuses typing more than is in hand', () => {
    const dialog = source('src/components/requirement/StockIssueDialog.tsx');
    expect(dialog).toMatch(/max=\{held\}\s+refuseAboveMax/);
    const field = source('src/components/common/NumberField.tsx');
    expect(field).toMatch(/refuseAboveMax && max !== undefined && nextValue !== undefined && nextValue > max/);
  });
});
