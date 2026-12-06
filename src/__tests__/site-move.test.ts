import { describe, expect, it } from 'vitest';
import { MOVED_TO, movedUrl, readyToMove } from '@/lib/site-move';
import { ALLOWED_ORIGINS } from '@/lib/server/same-site';

const at = (host: string, pathname = '/', search = '', hash = '') => ({ host, pathname, search, hash });

describe('moving to the current addresses', () => {
  it('sends both earlier live addresses straight to amarinfra.co.in, keeping the page', () => {
    expect(movedUrl(at('siteprocure--amar-infra-ltd.asia-southeast1.hosted.app', '/login', '?next=1', '#top'))).toBe(
      'https://amarinfra.co.in/login?next=1#top'
    );
    // The first live address, in the US, goes there directly rather than through Singapore
    expect(movedUrl(at('amar-infra-siteprocure--amar-infra-ltd.us-east4.hosted.app', '/login'))).toBe('https://amarinfra.co.in/login');
  });

  it('sends the old US demo to the Singapore demo, which stays where it is', () => {
    expect(movedUrl(at('amar-infra-demo--amar-infra-ltd.us-east4.hosted.app'))).toBe(
      'https://siteprocure-demo--amar-infra-ltd.asia-southeast1.hosted.app/'
    );
    expect(movedUrl(at('siteprocure-demo--amar-infra-ltd.asia-southeast1.hosted.app'))).toBeNull();
  });

  it('leaves the domain, local development and anything else where they are', () => {
    expect(movedUrl(at('amarinfra.co.in'))).toBeNull();
    expect(movedUrl(at('www.amarinfra.co.in'))).toBeNull();
    expect(movedUrl(at('localhost:3000'))).toBeNull();
  });

  it('never moves a site to an address the server would refuse requests from', () => {
    for (const target of Object.values(MOVED_TO)) expect(ALLOWED_ORIGINS.has(target)).toBe(true);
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
