export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_financial_year'
  | 'all_time'
  | 'custom';

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
}

export function formatDateKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computePresetRange(preset: PeriodPreset, now: Date = new Date()): DateRange {
  const todayStr = formatDateKey(now);

  switch (preset) {
    case 'today':
      return { from: todayStr, to: todayStr };

    case 'yesterday': {
      const yest = new Date(now);
      yest.setDate(now.getDate() - 1);
      const yestStr = formatDateKey(yest);
      return { from: yestStr, to: yestStr };
    }

    case 'this_week': {
      const current = new Date(now);
      // Monday as first day of week (India standard)
      const day = current.getDay();
      const diff = current.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(current.setDate(diff));
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      return { from: formatDateKey(monday), to: formatDateKey(sunday) };
    }

    case 'this_month': {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { from: formatDateKey(firstDay), to: formatDateKey(lastDay) };
    }

    case 'last_month': {
      const firstDay = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth(), 0);
      return { from: formatDateKey(firstDay), to: formatDateKey(lastDay) };
    }

    case 'this_quarter': {
      // Indian Financial Quarters: Q1: Apr-Jun, Q2: Jul-Sep, Q3: Oct-Dec, Q4: Jan-Mar
      const month = now.getMonth(); // 0-11
      const year = now.getFullYear();
      let startMonth = 0;
      let endMonth = 2;
      const qYear = year;

      if (month >= 3 && month <= 5) {
        // Q1: Apr - Jun
        startMonth = 3;
        endMonth = 5;
      } else if (month >= 6 && month <= 8) {
        // Q2: Jul - Sep
        startMonth = 6;
        endMonth = 8;
      } else if (month >= 9 && month <= 11) {
        // Q3: Oct - Dec
        startMonth = 9;
        endMonth = 11;
      } else {
        // Q4: Jan - Mar
        startMonth = 0;
        endMonth = 2;
      }
      const firstDay = new Date(qYear, startMonth, 1);
      const lastDay = new Date(qYear, endMonth + 1, 0);
      return { from: formatDateKey(firstDay), to: formatDateKey(lastDay) };
    }

    case 'this_financial_year': {
      // Indian FY: Apr 1 of current FY to Mar 31 of next
      const month = now.getMonth(); // 0-11
      const year = now.getFullYear();
      const fyStartYear = month >= 3 ? year : year - 1;
      const firstDay = new Date(fyStartYear, 3, 1); // April 1
      const lastDay = new Date(fyStartYear + 1, 2, 31); // March 31
      return { from: formatDateKey(firstDay), to: formatDateKey(lastDay) };
    }

    case 'all_time':
      return { from: '1900-01-01', to: '2999-12-31' };

    case 'custom':
    default: {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { from: formatDateKey(firstDay), to: formatDateKey(lastDay) };
    }
  }
}

export const PRESET_LABELS: Record<PeriodPreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This Week',
  this_month: 'This Month',
  last_month: 'Last Month',
  this_quarter: 'This Quarter',
  this_financial_year: 'This Financial Year (Apr-Mar)',
  all_time: 'All Time',
  custom: 'Custom Range',
};


/** Compact labels for narrow screens such as the phone header chip. */
export const PRESET_SHORT_LABELS: Record<PeriodPreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This Week',
  this_month: 'This Month',
  last_month: 'Last Month',
  this_quarter: 'This Qtr',
  this_financial_year: 'This FY',
  all_time: 'All Time',
  custom: 'Custom',
};

/** Financial year (Apr-Mar) keeps records raised earlier in the year in view. */
export const DEFAULT_PERIOD_PRESET: PeriodPreset = 'this_financial_year';

const INFERRABLE_PRESETS: PeriodPreset[] = [
  'today',
  'yesterday',
  'this_week',
  'this_month',
  'last_month',
  'this_quarter',
  'this_financial_year',
  'all_time',
];

/**
 * Names the preset a date range corresponds to, so a range restored from the
 * URL shows "This Month" rather than "Custom Range".
 */
export function inferPreset(range: DateRange, now: Date = new Date()): PeriodPreset {
  const match = INFERRABLE_PRESETS.find((preset) => {
    const candidate = computePresetRange(preset, now);
    return candidate.from === range.from && candidate.to === range.to;
  });
  return match ?? 'custom';
}

/** The period as a printed list states it: "All Time", or its name and days ("This Month, 01 Dec 2026 to 31 Dec 2026"). */
export function periodDescription(preset: PeriodPreset, range: DateRange): string {
  if (preset === 'all_time') return PRESET_LABELS.all_time;
  const day = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
  };
  const days = range.from === range.to ? day(range.from) : `${day(range.from)} to ${day(range.to)}`;
  return preset === 'custom' ? days : `${PRESET_LABELS[preset]}, ${days}`;
}
