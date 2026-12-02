import { describe, it, expect } from 'vitest';
import { getInitials } from '@/lib/utils';

describe('getInitials', () => {
  it('uses the first letters of the first two words', () => {
    expect(getInitials('Ramesh Mohanty')).toBe('RM');
    expect(getInitials('Alok Kumar Khandelwal')).toBe('AK');
  });

  it('handles a single name, extra spaces and lower case', () => {
    expect(getInitials('karan')).toBe('K');
    expect(getInitials('  yogesh   sir ')).toBe('YS');
  });

  it('returns a placeholder for an empty name', () => {
    expect(getInitials('   ')).toBe('?');
  });
});
