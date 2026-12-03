import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { ALLOWED_ORIGINS, isCrossSiteWrite } from '@/lib/server/same-site';

function applyCorsHeaders(headers: Headers, origin: string | null) {
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  headers.set('Vary', 'Origin');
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
