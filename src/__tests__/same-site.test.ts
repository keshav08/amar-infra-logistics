import { describe, expect, it } from 'vitest';
import { isCrossSiteWrite } from '@/lib/server/same-site';

const LIVE = 'siteprocure--amar-infra-ltd.asia-southeast1.hosted.app';
const OLD_LIVE = 'amar-infra-siteprocure--amar-infra-ltd.us-east4.hosted.app';

function req(method: string, headers: Record<string, string>, serverOrigin = 'http://0.0.0.0:8080') {
  return { method, headers: new Headers(headers), nextUrl: { origin: serverOrigin } };
}

describe('same-site check for writes', () => {
  it('accepts a write from the page the browser is on, even when the server sees an internal URL (App Hosting)', () => {
    expect(isCrossSiteWrite(req('POST', { origin: 'https://some.hosted.app', 'x-forwarded-host': 'some.hosted.app', host: '0.0.0.0:8080' }))).toBe(false);
    expect(isCrossSiteWrite(req('POST', { origin: 'https://some.hosted.app', host: 'some.hosted.app' }))).toBe(false);
  });

  it('accepts listed app addresses', () => {
    expect(isCrossSiteWrite(req('POST', { origin: `https://${LIVE}` }))).toBe(false);
    expect(isCrossSiteWrite(req('POST', { origin: `https://${OLD_LIVE}` }))).toBe(false);
    expect(isCrossSiteWrite(req('POST', { origin: 'https://siteprocure-demo--amar-infra-ltd.asia-southeast1.hosted.app' }))).toBe(false);
    expect(isCrossSiteWrite(req('POST', { origin: 'https://amarinfra.co.in' }))).toBe(false);
  });

  it('refuses a write whose page is on another site', () => {
    expect(isCrossSiteWrite(req('POST', { origin: 'https://evil.example', 'x-forwarded-host': LIVE, host: '0.0.0.0:8080' }))).toBe(true);
    expect(isCrossSiteWrite(req('POST', { origin: 'https://evil.example', host: LIVE }))).toBe(true);
    expect(isCrossSiteWrite(req('POST', { origin: 'null', host: LIVE }))).toBe(true);
    expect(isCrossSiteWrite(req('DELETE', { 'sec-fetch-site': 'cross-site', host: LIVE }))).toBe(true);
  });

  it('never blocks reads', () => {
    expect(isCrossSiteWrite(req('GET', { origin: 'https://evil.example' }))).toBe(false);
  });
});
