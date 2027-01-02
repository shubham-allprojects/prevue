import type { NextFunction, Request, Response } from 'express';

// The API returns data and downloads, never pages, so its responses may not load or frame anything.
// Next.js does not add its own headers to the /backend responses it forwards, so these cover them too.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

export function securityHeadersMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  response.set(SECURITY_HEADERS);
  const forwarded = request.headers['x-forwarded-proto'];
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (process.env.PREVUE_PUBLIC === '1' && proto === 'https') {
    response.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}
