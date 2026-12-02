import { describe, it, expect } from 'vitest';
import {
  computePresetRange,
  inferPreset,
  DEFAULT_PERIOD_PRESET,
  PRESET_LABELS,
} from '@/lib/period-presets';

const NOW = new Date(2026, 11, 2); // 2 Dec 2026

describe('period presets', () => {
  it('defaults to the financial year so records raised earlier this year are visible', () => {
    expect(DEFAULT_PERIOD_PRESET).toBe('this_financial_year');
    expect(computePresetRange('this_financial_year', NOW)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
  });

  it('offers an all-time range that includes any plausible record date', () => {
    const range = computePresetRange('all_time', NOW);
    expect(range.from <= '2000-01-01').toBe(true);
    expect(range.to >= '2099-12-31').toBe(true);
    expect(PRESET_LABELS.all_time).toBe('All Time');
  });

  it('recognises a range from the URL as the preset it matches, not "Custom"', () => {
    expect(inferPreset({ from: '2026-12-01', to: '2026-12-31' }, NOW)).toBe('this_month');
    expect(inferPreset({ from: '2026-04-01', to: '2027-03-31' }, NOW)).toBe('this_financial_year');
    expect(inferPreset(computePresetRange('all_time', NOW), NOW)).toBe('all_time');
  });

  it('labels a hand-picked range as custom', () => {
    expect(inferPreset({ from: '2026-11-03', to: '2026-11-19' }, NOW)).toBe('custom');
  });
});
