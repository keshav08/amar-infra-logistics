/**
 * Which browser requests count as coming from this app's own pages. Kept apart from src/proxy.ts so it can be tested.
 */
type RequestLike = { method: string; headers: Headers; nextUrl: { origin: string } };

export const ALLOWED_ORIGINS = new Set([
  'https://amarinfra.co.in',
  'https://www.amarinfra.co.in',
  'https://amar-infra-ltd.web.app',
  'https://amar-infra-ltd.firebaseapp.com',
  'https://amar-infra-siteprocure--amar-infra-ltd.us-east4.hosted.app',
  'https://siteprocure--amar-infra-ltd.asia-southeast1.hosted.app',
  'https://siteprocure-demo--amar-infra-ltd.asia-southeast1.hosted.app',
  'http://localhost:3000',
  'http://localhost:3005',
  'http://localhost:5000',
]);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The host the browser sent the request to. Behind App Hosting's proxy the server's own URL is an internal one. */
function requestedHost(request: RequestLike): string | null {
  const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('host');
}

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

/**
 * A request that changes data must come from this app's own pages. The session cookie is already never sent
 * from other sites (SameSite=Strict); this refuses such requests outright as well. A browser always names the
 * page's site in Origin and cannot be made to fake the Host it sends to, so a matching pair means a same-site page.
 */
export function isCrossSiteWrite(request: RequestLike): boolean {
  if (SAFE_METHODS.has(request.method)) return false;
  const origin = request.headers.get('origin');
  if (origin) {
    if (ALLOWED_ORIGINS.has(origin) || origin === request.nextUrl.origin) return false;
    const host = hostOf(origin);
    return host === null || host !== requestedHost(request);
  }
  return request.headers.get('sec-fetch-site') === 'cross-site';
}
