import type { NextFunction, Request, Response } from 'express';
import type { IncomingHttpHeaders } from 'node:http';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEFAULT_WEB_ORIGINS = ['http://localhost:3100', 'http://127.0.0.1:3100', 'http://[::1]:3100'];

// Prevue has no login, so the API may only listen on this computer.
export function requireLoopbackHost(value: string | undefined): string {
  const host = value?.trim() || 'localhost';
  if (!LOOPBACK_HOSTS.has(host.toLowerCase()) && host !== '::1') {
    throw new Error(
      'HOST must be localhost, 127.0.0.1 or ::1. Prevue only accepts connections from this computer.',
    );
  }
  return host === '[::1]' ? '::1' : host;
}

// PREVUE_WEB_ORIGIN replaces the default frontend address, for example when it runs on another port.
export function readWebOrigins(): string[] {
  const configured = process.env.PREVUE_WEB_ORIGIN?.trim();
  if (!configured) {
    return DEFAULT_WEB_ORIGINS;
  }
  const url = URL.canParse(configured) ? new URL(configured) : null;
  if (
    url === null ||
    !['http:', 'https:'].includes(url.protocol) ||
    !LOOPBACK_HOSTS.has(url.hostname)
  ) {
    throw new Error('PREVUE_WEB_ORIGIN must be a local address such as http://localhost:3100.');
  }
  return [url.origin];
}

export function findAccessProblem(
  request: { method: string; headers: IncomingHttpHeaders; localPort: number | undefined },
  webOrigins: string[],
): string | null {
  const { method, headers, localPort } = request;

  // A rebinding attack reaches this port under the attacker's own hostname.
  const host = parseHost(headers.host);
  if (host === null || (localPort !== undefined && host.port !== localPort)) {
    return 'Host is not allowed.';
  }
  // The frontend proxy rewrites Host and reports the original one here.
  const forwarded = [headers['x-forwarded-host'] ?? []].flat().flatMap((value) => value.split(','));
  if (forwarded.some((value) => parseHost(value.trim()) === null)) {
    return 'Forwarded host is not allowed.';
  }
  if (headers.origin !== undefined && !webOrigins.includes(headers.origin)) {
    return 'Origin is not allowed.';
  }
  if (headers['sec-fetch-site'] === 'cross-site') {
    const opensPage =
      method === 'GET' &&
      headers['sec-fetch-mode'] === 'navigate' &&
      headers['sec-fetch-dest'] === 'document';
    const referer = headers.referer;
    const fromFrontend =
      referer !== undefined &&
      URL.canParse(referer) &&
      webOrigins.includes(new URL(referer).origin);
    if (!opensPage && !fromFrontend) {
      return 'Cross-site requests are not allowed.';
    }
  }
  return null;
}

export function localAccessMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const problem = findAccessProblem(
    { method: request.method, headers: request.headers, localPort: request.socket.localPort },
    readWebOrigins(),
  );
  if (problem === null) {
    next();
    return;
  }
  response.status(403).json({ statusCode: 403, error: 'Forbidden', message: problem });
}

function parseHost(value: string | undefined): { port: number } | null {
  const match = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i.exec(value ?? '');
  return match === null ? null : { port: Number(match[2] ?? 80) };
}
