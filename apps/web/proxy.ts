import { NextResponse, type NextRequest } from 'next/server';

const IS_DEV = process.env.NODE_ENV === 'development';
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

// Prevue has no login, so pages and the /backend API proxy only answer requests from this computer.
export function proxy(request: NextRequest): NextResponse {
  const path = request.nextUrl.pathname;
  const problem = findAccessProblem(request);
  // The API sets its own policy on /backend responses, and static files do not need one.
  if (problem === null && /^\/(?:backend|_next)\//.test(path)) {
    return NextResponse.next();
  }

  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  // Next.js reads the nonce from the request and adds it to the scripts it renders.
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy);
  headers.set('x-nonce', nonce);
  const response = problem === null ? NextResponse.next({ request: { headers } }) : reject(problem);
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'self'",
    // React uses eval for debugging in development only.
    `script-src 'self' 'nonce-${nonce}'${IS_DEV ? " 'unsafe-eval'" : ''}`,
    // The hash allows style="color:transparent", which next/image puts on every image.
    IS_DEV
      ? "style-src 'self' 'unsafe-inline'"
      : `style-src 'self' 'nonce-${nonce}' 'unsafe-hashes' 'sha256-zlqnbDt84zf1iSefLU/ImC54isoprH/MRiVZGskwexk='`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${IS_DEV ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function findAccessProblem(request: NextRequest): string | null {
  const host = request.headers.get('host') ?? '';
  // Next.js fetches local images for its optimizer without any headers. Only a real request has a Host.
  if (host === '' && request.nextUrl.pathname.startsWith('/_next/')) {
    return null;
  }
  if (!LOOPBACK_HOST.test(host)) {
    return 'Host is not allowed.';
  }

  const origin = request.headers.get('origin');
  if (origin !== null && (!URL.canParse(origin) || new URL(origin).host !== host.toLowerCase())) {
    return 'Origin is not allowed.';
  }

  const opensPage =
    request.method === 'GET' &&
    request.headers.get('sec-fetch-mode') === 'navigate' &&
    request.headers.get('sec-fetch-dest') === 'document';
  if (request.headers.get('sec-fetch-site') === 'cross-site' && !opensPage) {
    return 'Cross-site requests are not allowed.';
  }
  return null;
}

function reject(message: string): NextResponse {
  return NextResponse.json({ statusCode: 403, error: 'Forbidden', message }, { status: 403 });
}
