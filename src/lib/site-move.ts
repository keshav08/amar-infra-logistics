/**
 * The app moved from the US (us-east4) to Singapore (asia-southeast1) on 2026-12-04, to be nearer its users in India.
 * The US addresses still run and save to the Singapore database, so a phone that has changes it has not sent yet
 * (made offline, or while saving was failing) sends them from there first, then moves to the new address.
 */
export const MOVED_TO: Readonly<Record<string, string>> = {
  'amar-infra-siteprocure--amar-infra-ltd.us-east4.hosted.app': 'https://siteprocure--amar-infra-ltd.asia-southeast1.hosted.app',
  'amar-infra-demo--amar-infra-ltd.us-east4.hosted.app': 'https://siteprocure-demo--amar-infra-ltd.asia-southeast1.hosted.app',
};

/** The new address for a page on an old host, or null when this host has not moved. */
export function movedUrl(location: Pick<Location, 'host' | 'pathname' | 'search' | 'hash'>): string | null {
  const origin = MOVED_TO[location.host];
  return origin ? origin + location.pathname + location.search + location.hash : null;
}

/**
 * Whether this phone can leave the old address without leaving anything behind: nothing waiting in the offline
 * queue, and, when someone is signed in, the first full sync done (it uploads whatever the server does not have).
 * A signed-out phone with queued changes stays, so the person can sign in here and send them.
 */
export function readyToMove(state: { signedIn: boolean; firstSyncDone: boolean; queuedChanges: number }): boolean {
  if (state.queuedChanges > 0) return false;
  return !state.signedIn || state.firstSyncDone;
}
