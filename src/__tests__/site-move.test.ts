import { describe, expect, it } from 'vitest';
import { movedUrl, readyToMove } from '@/lib/site-move';

const at = (host: string, pathname = '/', search = '', hash = '') => ({ host, pathname, search, hash });

describe('moving from the US addresses to Singapore', () => {
  it('sends the old live and demo addresses to their Singapore ones, keeping the page', () => {
    expect(movedUrl(at('amar-infra-siteprocure--amar-infra-ltd.us-east4.hosted.app', '/login', '?next=1'))).toBe(
      'https://siteprocure--amar-infra-ltd.asia-southeast1.hosted.app/login?next=1'
    );
    expect(movedUrl(at('amar-infra-demo--amar-infra-ltd.us-east4.hosted.app'))).toBe(
      'https://siteprocure-demo--amar-infra-ltd.asia-southeast1.hosted.app/'
    );
  });

  it('leaves the new addresses, local development and anything else where they are', () => {
    expect(movedUrl(at('siteprocure--amar-infra-ltd.asia-southeast1.hosted.app'))).toBeNull();
    expect(movedUrl(at('localhost:3000'))).toBeNull();
  });

  it('waits until a signed-in phone has finished its first sync, which uploads anything the server lacks', () => {
    expect(readyToMove({ signedIn: true, firstSyncDone: false, queuedChanges: 0 })).toBe(false);
    expect(readyToMove({ signedIn: true, firstSyncDone: true, queuedChanges: 0 })).toBe(true);
  });

  it('never leaves changes behind in the offline queue', () => {
    expect(readyToMove({ signedIn: true, firstSyncDone: true, queuedChanges: 2 })).toBe(false);
    // Signed out with queued changes: stay, so the person can sign in here and send them
    expect(readyToMove({ signedIn: false, firstSyncDone: false, queuedChanges: 1 })).toBe(false);
  });

  it('moves a signed-out phone with nothing queued straight away', () => {
    expect(readyToMove({ signedIn: false, firstSyncDone: false, queuedChanges: 0 })).toBe(true);
  });
});
