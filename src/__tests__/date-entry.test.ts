import { describe, it, expect } from 'vitest';
import { dateKeyToDisplay, dateLimitProblem, maskDateTyping, parseDisplayDate } from '@/lib/date-entry';

/** Changes.pdf 1.3: dates typed as DD/MM/YYYY; saved as YYYY-MM-DD. */
describe('typing a date', () => {
  it('adds the slashes as he types', () => {
    expect(maskDateTyping('0')).toBe('0');
    expect(maskDateTyping('09')).toBe('09');
    expect(maskDateTyping('091')).toBe('09/1');
    expect(maskDateTyping('0912')).toBe('09/12');
    expect(maskDateTyping('09122')).toBe('09/12/2');
    expect(maskDateTyping('09122026')).toBe('09/12/2026');
    expect(maskDateTyping('091220261')).toBe('09/12/2026');
  });

  it('takes slashes he types himself, a one-digit day or month included', () => {
    expect(maskDateTyping('09/')).toBe('09/');
    expect(maskDateTyping('9/')).toBe('09/');
    expect(maskDateTyping('9/12/2026')).toBe('09/12/2026');
    expect(maskDateTyping('9/1/2026')).toBe('09/01/2026');
    expect(maskDateTyping('09/12/')).toBe('09/12/');
  });

  it('leaves out anything that is not a digit', () => {
    expect(maskDateTyping('09-12-2026')).toBe('09/12/2026');
    expect(maskDateTyping('ab09.12')).toBe('09/12');
    expect(maskDateTyping('')).toBe('');
  });

  it('lets him delete back through the slashes', () => {
    expect(maskDateTyping('09/1')).toBe('09/1');
    expect(maskDateTyping('09')).toBe('09');
  });
});

describe('reading a typed date', () => {
  it('is day first, never swapped', () => {
    expect(parseDisplayDate('05/12/2026')).toEqual({ key: '2026-12-05' });
    expect(parseDisplayDate('12/05/2026')).toEqual({ key: '2026-05-12' });
  });

  it('refuses a date that does not exist, saying why', () => {
    expect(parseDisplayDate('31/02/2026').problem).toMatch(/no day 31/);
    expect(parseDisplayDate('29/02/2026').problem).toMatch(/no day 29/);
    expect(parseDisplayDate('29/02/2028')).toEqual({ key: '2028-02-29' });
    expect(parseDisplayDate('12/13/2026').problem).toMatch(/no month 13/);
    expect(parseDisplayDate('00/12/2026').problem).toMatch(/no day 00/);
    expect(parseDisplayDate('9/12/26').problem).toMatch(/DD\/MM\/YYYY/);
  });

  it('an empty box is no date', () => {
    expect(parseDisplayDate('  ')).toEqual({ key: '' });
  });

  it('shows a saved date as DD/MM/YYYY', () => {
    expect(dateKeyToDisplay('2026-12-09')).toBe('09/12/2026');
    expect(dateKeyToDisplay('2026-12-09T10:00:00Z')).toBe('09/12/2026');
    expect(dateKeyToDisplay('')).toBe('');
  });

  it('keeps the days allowed', () => {
    expect(dateLimitProblem('2026-11-30', '2026-12-01', '2026-12-10')).toBe('Pick a date from 01/12/2026 to 10/12/2026.');
    expect(dateLimitProblem('2026-12-11', undefined, '2026-12-10')).toBe('Pick a date up to 10/12/2026.');
    expect(dateLimitProblem('2026-12-05', '2026-12-01', '2026-12-10')).toBeUndefined();
  });
});
