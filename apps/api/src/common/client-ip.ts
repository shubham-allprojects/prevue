import { isIP } from 'node:net';
import { isLoopbackHostname, isPublicMode } from './public-mode.js';

const TRUSTED_PROXY_DEFAULTS = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

export function readTrustedProxies(): string[] {
  const configured = process.env.PREVUE_TRUSTED_PROXY?.trim();
  if (!configured) {
    return TRUSTED_PROXY_DEFAULTS;
  }
  return configured
    .split(',')
    .map((value) => normalizeIp(value.trim()))
    .filter((value) => value !== '');
}

export function clientIpFromRequest(request: {
  ip?: string;
  socket: { remoteAddress?: string };
  headers: { [key: string]: string | string[] | undefined };
}): string {
  const peer = normalizeIp(request.socket.remoteAddress ?? request.ip ?? '');
  if (peer === '') {
    return 'unknown';
  }
  if (!isTrustedProxy(peer)) {
    return peer;
  }

  const forwarded = firstForwardedIp(request.headers['x-forwarded-for']);
  if (forwarded !== null) {
    return forwarded;
  }
  const realIp = headerValue(request.headers['x-real-ip']);
  if (realIp !== null && isIP(normalizeIp(realIp)) !== 0) {
    return normalizeIp(realIp);
  }
  return peer;
}

export function isTrustedProxy(address: string): boolean {
  const normalized = normalizeIp(address);
  return readTrustedProxies().includes(normalized);
}

export function isDirectLoopbackRequest(request: {
  socket: { remoteAddress?: string };
  headers: { [key: string]: string | string[] | undefined };
}): boolean {
  const peer = normalizeIp(request.socket.remoteAddress ?? '');
  if (!isLoopbackHostname(peer) && peer !== '::ffff:127.0.0.1') {
    return false;
  }
  if (!isPublicMode()) {
    return true;
  }
  const forwardedHost = headerValue(request.headers['x-forwarded-host']);
  return forwardedHost === null;
}

function firstForwardedIp(value: string | string[] | undefined): string | null {
  const raw = headerValue(value);
  if (raw === null) {
    return null;
  }
  // The trusted proxy appends the real client. Use the right-most untrusted hop.
  const parts = raw
    .split(',')
    .map((part) => normalizeIp(part.trim()))
    .filter((part) => part !== '');
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const candidate = parts[index] ?? '';
    if (!isTrustedProxy(candidate) && isIP(candidate) !== 0) {
      return candidate;
    }
  }
  return null;
}

function headerValue(value: string | string[] | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const text = Array.isArray(value) ? value[0] : value;
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function normalizeIp(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice('::ffff:'.length);
  }
  return trimmed === '::1' ? '::1' : trimmed;
}
