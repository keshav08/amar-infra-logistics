'use client';

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { toLocalDateKey } from '@/lib/utils';

import {
  computePresetRange,
  inferPreset,
  PRESET_LABELS,
  PRESET_SHORT_LABELS,
  DEFAULT_PERIOD_PRESET,
  type DateRange,
  type PeriodPreset,
} from '@/lib/period-presets';

export { computePresetRange, PRESET_LABELS };
export type { DateRange, PeriodPreset };

interface PeriodFilterContextType {
  preset: PeriodPreset;
  range: DateRange;
  setPreset: (preset: PeriodPreset) => void;
  setCustomRange: (from: string, to: string) => void;
  isDateInRange: (dateString?: string) => boolean;
  presetLabel: string;
  presetShortLabel: string;
}

const PeriodFilterContext = createContext<PeriodFilterContextType | null>(null);

export function PeriodFilterProvider({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();

  // Initialize from search params if provided
  const paramFrom = searchParams?.get('from');
  const paramTo = searchParams?.get('to');

  const [preset, setPresetState] = useState<PeriodPreset>(() => {
    if (paramFrom && paramTo) return inferPreset({ from: paramFrom, to: paramTo });
    return DEFAULT_PERIOD_PRESET;
  });

  const [range, setRangeState] = useState<DateRange>(() => {
    if (paramFrom && paramTo) {
      return { from: paramFrom, to: paramTo };
    }
    return computePresetRange(DEFAULT_PERIOD_PRESET);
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
      presetLabel: PRESET_LABELS[preset],
      presetShortLabel: PRESET_SHORT_LABELS[preset],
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

