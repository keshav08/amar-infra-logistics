'use client';

import { useEffect } from 'react';
import { dbStore } from '@/lib/db-store';
import { offlineSyncManager } from '@/lib/offline-sync';
import { movedUrl, readyToMove } from '@/lib/site-move';

/** On an old address, sends the phone to the new one as soon as it has nothing left to send. Renders nothing. */
export function SiteMoveRedirect() {
  useEffect(() => {
    const target = movedUrl(window.location);
    if (!target) return;
    const check = () => {
      const state = {
        // The signed-in user as this phone last knew it; cleared when the server says the session has ended
        signedIn: Boolean(localStorage.getItem('siteprocure_auth_user')),
        firstSyncDone: dbStore.hasFinishedFirstSync(),
        queuedChanges: offlineSyncManager.getQueue().length,
      };
      if (readyToMove(state)) window.location.replace(target);
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, []);
  return null;
}
