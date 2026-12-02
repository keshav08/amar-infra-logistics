import { describe, it, expect } from 'vitest';
import { canDispatchChallan } from '@/lib/access-scope';

describe('canDispatchChallan', () => {
  it('lets the purchase side and the director record a dispatch', () => {
    expect(canDispatchChallan('purchaser')).toBe(true);
    expect(canDispatchChallan('purchase_head')).toBe(true);
    expect(canDispatchChallan('director')).toBe(true);
  });

  it('never offers dispatch to the Site Engineer, who only receives goods', () => {
    expect(canDispatchChallan('site_engineer')).toBe(false);
  });
});
