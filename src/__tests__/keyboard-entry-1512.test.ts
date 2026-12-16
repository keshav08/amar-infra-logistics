import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { entersMoveOn, stepIndex } from '@/lib/keyboard-entry';

const src = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const el = (tagName: string, type?: string, insideSignIn = false) => ({ tagName, type, closest: () => (insideSignIn ? {} : null) });

describe('client 15 Dec, item 6: keyboard entry', () => {
  it('Down and Up go through the options and round, starting from the first or the last', () => {
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, 1)).toBe(1);
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
    expect(stepIndex(7, 3, 1)).toBe(0);
  });

  it('Enter moves on from typing boxes and dropdowns, not from buttons, ticks or text areas, and signing in still submits', () => {
    expect(entersMoveOn(el('INPUT', 'text'))).toBe(true);
    expect(entersMoveOn(el('INPUT', 'number'))).toBe(true);
    expect(entersMoveOn(el('INPUT', 'search'))).toBe(true);
    expect(entersMoveOn(el('INPUT', ''))).toBe(true);
    expect(entersMoveOn(el('SELECT'))).toBe(true);
    expect(entersMoveOn(el('INPUT', 'submit'))).toBe(false);
    expect(entersMoveOn(el('INPUT', 'checkbox'))).toBe(false);
    expect(entersMoveOn(el('BUTTON'))).toBe(false);
    expect(entersMoveOn(el('TEXTAREA'))).toBe(false);
    expect(entersMoveOn(el('INPUT', 'password', true))).toBe(false);
    expect(entersMoveOn(null)).toBe(false);
  });

  it('is installed for the whole app; sign-in and PIN forms opt out', () => {
    expect(src('src/app/page.tsx')).toContain('useEffect(() => installEnterMovesOn(), []);');
    expect(src('src/components/auth/LoginModal.tsx')).toMatch(/<form onSubmit=\{handleSubmit\} data-enter-submits/);
    expect(src('src/components/auth/PinDialog.tsx')).toMatch(/<form\s+data-enter-submits/);
  });

  it('the stock search, the item picker and the party search answer the arrow keys', () => {
    // Issue from stock's rows and the PO lines' item box share one box that does (15 Dec, item 7)
    expect(src('src/components/requirement/StockIssueDialog.tsx')).toMatch(/<SuggestBox/);
    expect(src('src/components/po/POLinesEditor.tsx')).toMatch(/<SuggestBox/);
    expect(src('src/components/common/SuggestBox.tsx')).toMatch(/e\.key === 'ArrowDown' && shown\.length > 0/);
    expect(src('src/components/stock/StockPage.tsx')).toMatch(/onKeyDown=\{keys\.onKeyDown\}/);
    expect(src('src/components/po/POPartyPick.tsx')).toMatch(/e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/);
  });

  it('Escape in an open suggestion list closes only the list, not the form', () => {
    expect(src('src/lib/modal-stack.ts')).toMatch(/getAttribute\('role'\) === 'combobox'\) return;/);
  });
});
