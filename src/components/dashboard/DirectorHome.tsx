'use client';

import React, { useEffect, useState } from 'react';
import type { ActiveTab } from '@/components/layout/BottomNav';
import { DayView } from './DayView';
import { DownloadsView } from './DownloadsView';
import { MonthView } from './MonthView';

type HomeView = 'overview' | 'day' | 'month' | 'downloads';
const VIEWS: { id: HomeView; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'day', label: 'End of day' },
  { id: 'month', label: 'End of month' },
  { id: 'downloads', label: 'Downloads' },
];

/** Kept while the app is open, so coming Home from a tab a line opened returns to the same screen. */
let lastView: HomeView = 'overview';

/** The Director's Home: the overview as it was, and the End of day, End of month and Downloads screens beside it. */
export function DirectorHome({ overview, onNavigateTab }: { overview: React.ReactNode; onNavigateTab: (tab: ActiveTab) => void }) {
  const [view, setView] = useState<HomeView>(lastView);
  useEffect(() => {
    lastView = view;
  }, [view]);
  return (
    <div className="space-y-4 sm:space-y-6">
      <div role="group" aria-label="Dashboard" className="grid grid-cols-2 sm:inline-flex gap-1 p-1 rounded-xl border border-line bg-surface">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}
            data-testid={`home-view-${v.id}`}
            className={`min-h-11 px-2 sm:px-5 rounded-lg text-sm font-bold whitespace-nowrap ${view === v.id ? 'bg-road-laid text-white' : 'text-fg hover:bg-surface-muted'}`}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === 'day' ? <DayView onNavigateTab={onNavigateTab} /> : view === 'month' ? <MonthView /> : view === 'downloads' ? <DownloadsView /> : overview}
    </div>
  );
}
