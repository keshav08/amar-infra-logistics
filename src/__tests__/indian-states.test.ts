import { describe, expect, it } from 'vitest';
import { INDIAN_STATES } from '@/lib/indian-states';
import { INITIAL_SITES } from '@/lib/seed-data';

describe('State box of a site', () => {
  it('lists the 28 states and 8 union territories once each, A to Z', () => {
    expect(new Set(INDIAN_STATES).size).toBe(36);
    expect([...INDIAN_STATES]).toEqual([...INDIAN_STATES].sort((a, b) => a.localeCompare(b)));
  });

  it('keeps every state already used on a site', () => {
    for (const site of INITIAL_SITES) expect(INDIAN_STATES).toContain(site.state);
  });
});
