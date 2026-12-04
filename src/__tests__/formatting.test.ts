import { describe, it, expect, vi, afterEach } from 'vitest';

// Pin the zone before any Date is created: the app is used in IST, where UTC and local dates differ at night.
process.env.TZ = 'Asia/Kolkata';

import { formatINR, formatRelativeTime, toLocalDateKey, todayDateKey } from '@/lib/utils';

describe('formatINR compact edge cases', () => {
  it('puts the minus sign before the rupee symbol for negative compact values', () => {
    expect(formatINR(-150000, true)).toBe('-₹1.50 L');
    expect(formatINR(-12000000, true)).toBe('-₹1.20 Cr');
  });

  it('rolls up to the next unit instead of printing 100 of the smaller one', () => {
    expect(formatINR(9999500, true)).toBe('₹1.00 Cr');
    expect(formatINR(99999.5, true)).toBe('₹1.00 L');
  });

  it('treats non-finite numbers as zero', () => {
    expect(formatINR(Infinity)).toBe('₹0');
    expect(formatINR(-Infinity, true)).toBe('₹0');
  });

  it('does not print a negative zero', () => {
    expect(formatINR(-0.004)).toBe('₹0');
  });

  it('keeps the usual Indian grouping and compact units for ordinary values', () => {
    expect(formatINR(1234567)).toBe('₹12,34,567');
    expect(formatINR(15000000, true)).toBe('₹1.50 Cr');
    expect(formatINR(250000, true)).toBe('₹2.50 L');
    expect(formatINR(4500, true)).toBe('₹4.5 K');
  });
});

describe('toLocalDateKey', () => {
  it('runs in the Indian time zone for this suite', () => {
    expect(new Date(2026, 11, 1, 2, 0).getTimezoneOffset()).toBe(-330);
  });

  it('files an early-morning IST timestamp under its local calendar day, not the UTC day', () => {
    const lateNightIst = new Date(2026, 11, 1, 2, 0).toISOString(); // 01-Dec 02:00 IST = 30-Nov 20:30 UTC
    expect(lateNightIst.startsWith('2026-11-30')).toBe(true);
    expect(toLocalDateKey(lateNightIst)).toBe('2026-12-01');
  });

  it('returns plain calendar dates unchanged', () => {
    expect(toLocalDateKey('2026-12-01')).toBe('2026-12-01');
  });

  it('returns an empty key for invalid input', () => {
    expect(toLocalDateKey('not a date')).toBe('');
  });
});

describe('todayDateKey', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the local calendar day even when UTC is still on the previous day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 1, 1, 0)); // 01-Dec 01:00 IST = 30-Nov 19:30 UTC
    expect(todayDateKey()).toBe('2026-12-01');
  });
});

describe('formatRelativeTime', () => {
  const now = new Date(2026, 11, 4, 10, 0); // 04-Dec 10:00 IST
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  it('says how long ago, in a few words', () => {
    expect(formatRelativeTime(ago(0), now)).toBe('Just now');
    expect(formatRelativeTime(ago(5), now)).toBe('5 min ago');
    expect(formatRelativeTime(ago(180), now)).toBe('3 h ago');
  });

  it('says Yesterday for the day before, even when under 24 hours ago', () => {
    expect(formatRelativeTime(ago(11 * 60), now)).toBe('Yesterday'); // 03-Dec 23:00
    expect(formatRelativeTime(ago(30 * 60), now)).toBe('Yesterday'); // 03-Dec 04:00
  });

  it('falls back to the date for anything older', () => {
    expect(formatRelativeTime(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe('01 Dec 2026');
    expect(formatRelativeTime(undefined, now)).toBe('-');
  });
});
