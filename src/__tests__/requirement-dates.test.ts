import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import {
  addDaysToDateKey,
  monthStartOf,
  requiredByProblem,
  requirementDateOf,
  requirementDateProblem,
  requirementDateWindow,
} from '@/lib/requirement-date';
import { buildPurchaseRows } from '@/lib/purchase-trail';
import { todayDateKey } from '@/lib/utils';
import type { SiteRequirement } from '@/types';

const TODAY = todayDateKey();
const MONTH_START = monthStartOf(TODAY);
const LAST_MONTH = addDaysToDateKey(MONTH_START, -1); // the last day of the previous month
const LONG_AGO = addDaysToDateKey(MONTH_START, -200);
const TOMORROW = addDaysToDateKey(TODAY, 1);
const DIRECTOR = { name: 'Karan', role: 'director' as const };

function raise(
  requirementDate: string | undefined,
  requiredBy = addDaysToDateKey(requirementDate ?? TODAY, 7),
  by: 'director' | 'site_engineer' = 'director'
): SiteRequirement {
  return dbStore.createRequirement({
    site_id: 'site-odi',
    site_name: 'OD-01 Narbhangpur Odisha',
    item_category: 'Cement',
    input_mode: 'photo',
    item_details: { item_name: 'OPC 53', quantity: 100, unit: 'Bags' },
    priority: 'urgent',
    required_by_date: requiredBy,
    requirement_date: requirementDate,
    requested_by_id: 'user-engineer',
    requested_by_name: 'Ramesh Mohanty',
    requested_by_phone: '9826100099',
    status: 'Submitted',
  }, by);
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the dates a requirement may have', () => {
  it('with past dates off: the 1st of this month to today', () => {
    expect(requirementDateWindow(false, '2026-12-06')).toEqual({ min: '2026-12-01', max: '2026-12-06' });
    expect(requirementDateProblem('2026-12-01', false, '2026-12-06')).toBeNull();
    expect(requirementDateProblem('2026-11-30', false, '2026-12-06')).toMatch(/current month/);
    // On the 1st, only the 1st
    expect(requirementDateProblem('2026-12-01', false, '2026-12-01')).toBeNull();
    expect(requirementDateProblem('2026-11-30', false, '2026-12-01')).toMatch(/current month/);
  });

  it('with past dates on: any day up to today, never a future one', () => {
    expect(requirementDateWindow(true, '2026-12-06')).toEqual({ min: undefined, max: '2026-12-06' });
    expect(requirementDateProblem('2025-04-01', true, '2026-12-06')).toBeNull();
    expect(requirementDateProblem('2026-12-07', true, '2026-12-06')).toMatch(/after today/);
    expect(requirementDateProblem('', true, '2026-12-06')).toMatch(/Pick/);
  });

  it('required-by is on or after the requirement date, even when that is in the past', () => {
    expect(requiredByProblem('2026-11-20', '2026-11-15')).toBeNull();
    expect(requiredByProblem('2026-11-15', '2026-11-15')).toBeNull();
    expect(requiredByProblem('2026-11-14', '2026-11-15')).toMatch(/before the requirement date/);
  });

  it('older requirements, entered before the date existed, are dated the day they were entered', () => {
    expect(requirementDateOf({ requirement_date: '2026-11-03', created_at: '2026-12-06T05:00:00.000Z' })).toBe('2026-11-03');
    expect(requirementDateOf({ created_at: '2026-11-20T06:00:00.000Z' })).toBe('2026-11-20');
  });

  it('counts days across month and year ends', () => {
    expect(addDaysToDateKey('2026-12-01', -1)).toBe('2026-11-30');
    expect(addDaysToDateKey('2026-12-28', 7)).toBe('2027-01-04');
    expect(monthStartOf('2026-12-19')).toBe('2026-12-01');
  });
});

describe("the Director's switch for past requirement dates", () => {
  it('is off until the Director turns it on', () => {
    expect(dbStore.getAppSettings().allow_past_requirement_dates).toBe(false);
  });

  it('off: a requirement is dated today unless chosen, and only within the current month', () => {
    expect(raise(undefined).requirement_date).toBe(TODAY);
    expect(raise(MONTH_START).requirement_date).toBe(MONTH_START);
    expect(() => raise(LAST_MONTH)).toThrow(/current month/);
    expect(() => raise(TOMORROW)).toThrow(/after today/);
  });

  it('on: a requirement can be dated in an earlier month, with its required-by date in the past', () => {
    dbStore.setAllowPastRequirementDates(true, DIRECTOR);
    const backdated = raise(LONG_AGO, addDaysToDateKey(LONG_AGO, 3));
    expect(backdated.requirement_date).toBe(LONG_AGO);
    expect(backdated.required_by_date).toBe(addDaysToDateKey(LONG_AGO, 3));
    expect(() => raise(LONG_AGO, addDaysToDateKey(LONG_AGO, -1))).toThrow(/before the requirement date/);
    expect(() => raise(TOMORROW)).toThrow(/after today/);

    // Only the Director back-dates, even with the switch on (Karan, 7 Dec): a site engineer stays in this month
    expect(() => raise(LONG_AGO, addDaysToDateKey(LONG_AGO, 3), 'site_engineer')).toThrow(/current month/);
    expect(raise(MONTH_START, undefined, 'site_engineer').requirement_date).toBe(MONTH_START);

    // Turned off again, earlier months are refused again
    dbStore.setAllowPastRequirementDates(false, DIRECTOR);
    expect(() => raise(LAST_MONTH)).toThrow(/current month/);
  });

  it('only the Director can change it, and the change is kept for the next session', () => {
    for (const role of ['purchase_head', 'purchaser', 'site_engineer'] as const) {
      expect(() => dbStore.setAllowPastRequirementDates(true, { name: 'Someone', role })).toThrow(/Only the Director/);
    }
    const saved = dbStore.setAllowPastRequirementDates(true, DIRECTOR);
    expect(saved).toMatchObject({ allow_past_requirement_dates: true, updated_by: 'Karan' });
    const stored = JSON.parse(memoryStorage.get('siteprocure_settings')!);
    expect(stored[0]).toMatchObject({ id: 'app-settings', allow_past_requirement_dates: true });
  });

  it('a backdated requirement counts in the month it is dated, in the Purchases view', () => {
    dbStore.setAllowPastRequirementDates(true, DIRECTOR);
    const req = raise(LONG_AGO);
    const rows = buildPurchaseRows({ requirements: [req], pos: [], challans: [], grns: [], invoices: [], payments: [] });
    expect(rows[0].raisedAt).toBe(LONG_AGO);
  });
});
