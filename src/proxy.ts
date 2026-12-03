import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const ALLOWED_ORIGINS = new Set([
  'https://amarinfra.co.in',
  'https://www.amarinfra.co.in',
  'https://amar-infra-ltd.web.app',
  'https://amar-infra-ltd.firebaseapp.com',
  'http://localhost:3000',
  'http://localhost:3005',
  'http://localhost:5000',
]);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function applyCorsHeaders(headers: Headers, origin: string | null) {
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  headers.set('Vary', 'Origin');
}

/**
 * A request that changes data must come from this app's own pages. The session cookie is already never sent
 * from other sites (SameSite=Strict); this refuses such requests outright as well.
 */
function isCrossSiteWrite(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method)) return false;
  const origin = request.headers.get('origin');
  if (origin) return origin !== request.nextUrl.origin && !ALLOWED_ORIGINS.has(origin);
  return request.headers.get('sec-fetch-site') === 'cross-site';
}

export function proxy(request: NextRequest) {
  const origin = request.headers.get('origin');

  if (request.method === 'OPTIONS') {
    const preflightHeaders = new Headers();
    applyCorsHeaders(preflightHeaders, origin);
    return new NextResponse(null, { status: 204, headers: preflightHeaders });
  }

  if (isCrossSiteWrite(request)) {
    return NextResponse.json({ success: false, error: 'Requests from other sites are not accepted.' }, { status: 403 });
  }

  const response = NextResponse.next();
  applyCorsHeaders(response.headers, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = {
  matcher: '/api/:path*',
};
