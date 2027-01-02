import type { NextFunction, Request, Response } from 'express';
import type { IncomingHttpHeaders } from 'node:http';
import { allowedPublicHosts, isLoopbackHostname, isPublicMode } from './public-mode.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEFAULT_WEB_ORIGINS = ['http://localhost:3100', 'http://127.0.0.1:3100', 'http://[::1]:3100'];

// The API stays on this computer. Public visitors reach it only through the reverse proxy.
export function requireLoopbackHost(value: string | undefined): string {
  const host = value?.trim() || 'localhost';
  if (!LOOPBACK_HOSTS.has(host.toLowerCase()) && host !== '::1') {
    throw new Error(
      'HOST must be localhost, 127.0.0.1 or ::1. Prevue keeps the API on this computer.',
    );
  }
  return host === '[::1]' ? '::1' : host;
}

// PREVUE_WEB_ORIGIN replaces the default frontend address.
export function readWebOrigins(): string[] {
  const configured = process.env.PREVUE_WEB_ORIGIN?.trim();
  if (!configured) {
    if (isPublicMode()) {
      throw new Error('PREVUE_WEB_ORIGIN is required in public mode.');
    }
    return DEFAULT_WEB_ORIGINS;
  }
  const url = URL.canParse(configured) ? new URL(configured) : null;
  if (url === null || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('PREVUE_WEB_ORIGIN must be an http or https origin.');
  }
  if (isPublicMode()) {
    const publicHost = allowedPublicHosts()[0];
    if (url.protocol !== 'https:' || url.hostname !== publicHost) {
      throw new Error(`PREVUE_WEB_ORIGIN must be https://${publicHost} in public mode.`);
    }
    return [url.origin];
  }
  if (!isLoopbackHostname(url.hostname) && url.hostname !== '[::1]') {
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
  const host = parseHost(headers.host, localPort);
  if (host === null) {
    return 'Host is not allowed.';
  }
  // The frontend proxy rewrites Host and reports the original one here.
  const forwarded = [headers['x-forwarded-host'] ?? []].flat().flatMap((value) => value.split(','));
  if (forwarded.some((value) => parseForwardedHost(value.trim()) === null)) {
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

function parseHost(
  value: string | undefined,
  localPort: number | undefined,
): { hostname: string; port: number } | null {
  const parsed = splitHost(value);
  if (parsed === null) {
    return null;
  }
  if (isLoopbackHostname(parsed.hostname) || parsed.hostname === '[::1]') {
    if (localPort !== undefined && parsed.port !== localPort) {
      return null;
    }
    return parsed;
  }
  if (isPublicMode() && allowedPublicHosts().includes(parsed.hostname)) {
    return parsed;
  }
  return null;
}

function parseForwardedHost(value: string): { hostname: string; port: number } | null {
  const parsed = splitHost(value);
  if (parsed === null) {
    return null;
  }
  if (isLoopbackHostname(parsed.hostname) || parsed.hostname === '[::1]') {
    return parsed;
  }
  if (isPublicMode() && allowedPublicHosts().includes(parsed.hostname)) {
    return parsed;
  }
  return null;
}

function splitHost(value: string | undefined): { hostname: string; port: number } | null {
  const match = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(value ?? '');
  if (match === null) {
    return null;
  }
  const hostname = (match[1] ?? '').toLowerCase();
  const port = Number(match[2] ?? (isPublicMode() && !isLoopbackHostname(hostname) ? 443 : 80));
  return { hostname, port };
}
