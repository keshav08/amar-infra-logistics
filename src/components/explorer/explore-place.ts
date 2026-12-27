'use client';

import { useMemo } from 'react';
import { readDashboardData, useRecordsVersion } from '@/components/dashboard/DashboardParts';
import { useAuth } from '@/context/AuthContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { dbStore } from '@/lib/db-store';
import type { ViewSpec } from '@/lib/explorer';
import type { RecordRef } from '@/lib/explorer-records';
import { Explorer } from '@/lib/explorer-sets';
import type { PlaceRef } from '@/lib/place-page';
import { hiddenFrom } from '@/lib/private-details';
import { stepDaysOf } from '@/lib/requirement-lifecycle';
import { todayDateKey } from '@/lib/utils';

/** One stop on the way: a view, and the saved one it was opened from. */
export interface Stop {
  spec: ViewSpec;
  viewId?: string;
}
export interface Place {
  /** The views gone through, the one on screen last. Empty: the board. */
  trail: Stop[];
  records: RecordRef[];
  /** A site or a party on a screen of its own, over the view it was opened from. */
  page?: PlaceRef;
}
/** Where Explore was left, kept while the app is open so a look at the other tab does not lose a view being built. For the login that built it. */
export const keptPlace: { at?: { userId: string; place: Place } } = {};

/** Every record, ready to be listed: worked out again only when a record or the dates change. */
export function useExplorer(): Explorer {
  const { currentUser } = useAuth();
  const version = useRecordsVersion();
  const { range } = usePeriodFilter();
  const today = todayDateKey();
  return useMemo(() => {
    return new Explorer(
      { ...readDashboardData(currentUser), users: dbStore.getUsers(), vehicles: dbStore.getVehicles(), vehicleTotals: dbStore.getVehicleTotals(), revisions: dbStore.getPORevisions(), audit: dbStore.getAuditLogs(), marks: dbStore.getAuditMarks(), stockRate: dbStore.stockRates(), stepDays: stepDaysOf(dbStore.getAppSettings()), hide: hiddenFrom(dbStore.getUsers().find((u) => u.id === currentUser?.id) ?? currentUser) },
      range,
      today
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, currentUser, range, today]);
}
