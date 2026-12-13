import type { AppSettings, SiteRequirement } from '@/types';
import { toLocalDateKey, todayDateKey } from './utils';

/** The one settings record every phone shares. */
export const APP_SETTINGS_ID = 'app-settings';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  id: APP_SETTINGS_ID,
  allow_past_requirement_dates: false,
  grn_photos_required: true,
  updated_at: '1970-01-01T00:00:00.000Z',
};

/** The day a requirement is for: its requirement date, or for older records the day it was entered. */
export function requirementDateOf(req: Pick<SiteRequirement, 'requirement_date' | 'created_at'>): string {
  return req.requirement_date || (req.created_at ? toLocalDateKey(req.created_at) : '');
}

/** The first day of the month `dateKey` falls in. */
export function monthStartOf(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`;
}

/**
 * The days a new requirement may be dated: never after today, and with past dates off, not before the 1st of the
 * current month. `min` is undefined when any past day is allowed.
 */
export function requirementDateWindow(allowPast: boolean, today: string = todayDateKey()): { min?: string; max: string } {
  return { min: allowPast ? undefined : monthStartOf(today), max: today };
}

/** Why a requirement date is not allowed, or null when it is. */
export function requirementDateProblem(date: string | undefined, allowPast: boolean, today: string = todayDateKey()): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Pick the requirement date.';
  const { min, max } = requirementDateWindow(allowPast, today);
  if (date > max) return 'The requirement date cannot be after today.';
  if (min && date < min) return 'Requirements can be dated only in the current month. The Director can allow earlier dates in Settings.';
  return null;
}

/**
 * "Required By" is off the requirement form (Changes.pdf 1.2, a default until the client confirms): a requirement is
 * saved as required this many days after its date, as the form's own default was.
 */
export const REQUIRED_BY_DAYS = 7;

/** Why a required-by date is not allowed for a requirement dated `requirementDate`, or null when it is. */
export function requiredByProblem(requiredBy: string | undefined, requirementDate: string): string | null {
  if (!requiredBy || !/^\d{4}-\d{2}-\d{2}$/.test(requiredBy)) return 'Pick a required-by date.';
  if (requiredBy < requirementDate) return 'The required-by date cannot be before the requirement date.';
  return null;
}

/** The day `days` after `dateKey`, as YYYY-MM-DD. */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}
