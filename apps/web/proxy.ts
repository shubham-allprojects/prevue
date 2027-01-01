import { NextResponse, type NextRequest } from 'next/server';

const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

// Prevue has no login, so pages and the /backend API proxy only answer requests from this computer.
export function proxy(request: NextRequest): NextResponse {
  const host = request.headers.get('host') ?? '';
  if (!LOOPBACK_HOST.test(host)) {
    return reject('Host is not allowed.');
  }

  const origin = request.headers.get('origin');
  if (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== host.toLowerCase())) {
    return reject('Origin is not allowed.');
  }

  const opensPage =
    request.method === 'GET' &&
    request.headers.get('sec-fetch-mode') === 'navigate' &&
    request.headers.get('sec-fetch-dest') === 'document';
  if (request.headers.get('sec-fetch-site') === 'cross-site' && !opensPage) {
    return reject('Cross-site requests are not allowed.');
  }
  return NextResponse.next();
}

function reject(message: string): NextResponse {
  return NextResponse.json({ statusCode: 403, error: 'Forbidden', message }, { status: 403 });
}
