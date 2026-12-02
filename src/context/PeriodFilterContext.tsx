'use client';

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { toLocalDateKey } from '@/lib/utils';

export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_financial_year'
  | 'custom';

export interface DateRange {
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
}

interface PeriodFilterContextType {
  preset: PeriodPreset;
  range: DateRange;
  setPreset: (preset: PeriodPreset) => void;
  setCustomRange: (from: string, to: string) => void;
  isDateInRange: (dateString?: string) => boolean;
  presetLabel: string;
}

const PeriodFilterContext = createContext<PeriodFilterContextType | null>(null);

function formatDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computePresetRange(preset: PeriodPreset): DateRange {
  const now = new Date();
  const todayStr = formatDate(now);

  switch (preset) {
    case 'today':
      return { from: todayStr, to: todayStr };

    case 'yesterday': {
      const yest = new Date(now);
      yest.setDate(now.getDate() - 1);
      const yestStr = formatDate(yest);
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
      return { from: formatDate(monday), to: formatDate(sunday) };
    }

    case 'this_month': {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { from: formatDate(firstDay), to: formatDate(lastDay) };
    }

    case 'last_month': {
      const firstDay = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth(), 0);
      return { from: formatDate(firstDay), to: formatDate(lastDay) };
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
      return { from: formatDate(firstDay), to: formatDate(lastDay) };
    }

    case 'this_financial_year': {
      // Indian FY: Apr 1 of current FY to Mar 31 of next
      const month = now.getMonth(); // 0-11
      const year = now.getFullYear();
      const fyStartYear = month >= 3 ? year : year - 1;
      const firstDay = new Date(fyStartYear, 3, 1); // April 1
      const lastDay = new Date(fyStartYear + 1, 2, 31); // March 31
      return { from: formatDate(firstDay), to: formatDate(lastDay) };
    }

    case 'custom':
    default: {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { from: formatDate(firstDay), to: formatDate(lastDay) };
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
  custom: 'Custom Range',
};

export function PeriodFilterProvider({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();

  // Initialize from search params if provided
  const paramFrom = searchParams?.get('from');
  const paramTo = searchParams?.get('to');

  const [preset, setPresetState] = useState<PeriodPreset>(() => {
    if (paramFrom && paramTo) return 'custom';
    return 'this_month';
  });

  const [range, setRangeState] = useState<DateRange>(() => {
    if (paramFrom && paramTo) {
      return { from: paramFrom, to: paramTo };
    }
    return computePresetRange('this_month');
  });

  // Sync state to URL search params
  const syncToURL = useCallback(
    (from: string, to: string) => {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      params.set('from', from);
      params.set('to', to);
      const newUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState(null, '', newUrl);
    },
    []
  );

  // Sync to URL initially if not present
  useEffect(() => {
    if (!paramFrom || !paramTo) {
      syncToURL(range.from, range.to);
    }
  }, [paramFrom, paramTo, range.from, range.to, syncToURL]);

  const setPreset = useCallback(
    (newPreset: PeriodPreset) => {
      setPresetState(newPreset);
      if (newPreset !== 'custom') {
        const computed = computePresetRange(newPreset);
        setRangeState(computed);
        syncToURL(computed.from, computed.to);
      }
    },
    [syncToURL]
  );

  const setCustomRange = useCallback(
    (from: string, to: string) => {
      setPresetState('custom');
      setRangeState({ from, to });
      syncToURL(from, to);
    },
    [syncToURL]
  );

  const isDateInRange = useCallback(
    (dateString?: string): boolean => {
      if (!dateString) return true;
      const dayKey = toLocalDateKey(dateString);
      return dayKey !== '' && dayKey >= range.from && dayKey <= range.to;
    },
    [range.from, range.to]
  );

  const value = useMemo(
    () => ({
      preset,
      range,
      setPreset,
      setCustomRange,
      isDateInRange,
      presetLabel: PRESET_LABELS[preset] || 'This Month',
    }),
    [preset, range, setPreset, setCustomRange, isDateInRange]
  );

  return <PeriodFilterContext.Provider value={value}>{children}</PeriodFilterContext.Provider>;
}

export function usePeriodFilter() {
  const context = useContext(PeriodFilterContext);
  if (!context) {
    throw new Error('usePeriodFilter must be used within a PeriodFilterProvider');
  }
  return context;
}

