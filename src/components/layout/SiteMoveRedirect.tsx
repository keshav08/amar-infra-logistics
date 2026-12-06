'use client';

import { useEffect } from 'react';
import { dbStore } from '@/lib/db-store';
import { offlineSyncManager } from '@/lib/offline-sync';
import { movedUrl, readyToMove } from '@/lib/site-move';
import { turnPushOffHere } from '@/lib/push-client';

/**
 * On an old address, sends the phone to the new one as soon as it has nothing left to send. Push alerts are turned
 * off here first: they belong to this address, and once the person turns them on at the new one they would
 * otherwise get every alert twice. Renders nothing.
 */
export function SiteMoveRedirect() {
  useEffect(() => {
    const target = movedUrl(window.location);
    if (!target) return;
    let moving = false;
    const check = () => {
      if (moving) return;
      const state = {
        // The signed-in user as this phone last knew it; cleared when the server says the session has ended
        signedIn: Boolean(localStorage.getItem('siteprocure_auth_user')),
        firstSyncDone: dbStore.hasFinishedFirstSync(),
        queuedChanges: offlineSyncManager.getQueue().length,
      };
      if (!readyToMove(state)) return;
      moving = true;
      void turnPushOffHere().finally(() => window.location.replace(target));
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, []);
  return null;
}
