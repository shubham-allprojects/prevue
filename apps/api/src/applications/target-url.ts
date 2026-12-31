import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_URL_LENGTH = 2048;
const DNS_TIMEOUT_MS = 2000;
const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

export class TargetUrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetUrlValidationError';
  }
}

export async function normalizeAndValidateTargetUrl(value: string): Promise<string> {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new TargetUrlValidationError('URL is required.');
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new TargetUrlValidationError(`URL must be at most ${MAX_URL_LENGTH} characters.`);
  }

  const rawHostname = extractRawHostname(trimmed);
  if (rawHostname !== null && isDisguisedIpHostname(rawHostname.toLowerCase())) {
    throw new TargetUrlValidationError('URL hostname is not allowed.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new TargetUrlValidationError('URL must be a valid absolute URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TargetUrlValidationError('URL must use the http or https scheme.');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new TargetUrlValidationError('URL must not include credentials.');
  }
  if (parsed.hostname === '') {
    throw new TargetUrlValidationError('URL must include a hostname.');
  }

  const hostname = stripIpv6Brackets(parsed.hostname).toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.internal')) {
    throw new TargetUrlValidationError('URL hostname is not allowed.');
  }
  if (isDisguisedIpHostname(hostname)) {
    throw new TargetUrlValidationError('URL hostname is not allowed.');
  }

  if (isLocalDevelopmentHostname(hostname)) {
    return normalizeUrl(parsed);
  }

  const ipVersion = isIP(hostname);
  if (ipVersion !== 0) {
    assertAllowedAddress(hostname, false);
    return normalizeUrl(parsed);
  }

  await assertResolvedAddressesAllowed(hostname);
  return normalizeUrl(parsed);
}

export function isLoopbackHostname(hostname: string): boolean {
  return isLocalDevelopmentHostname(stripIpv6Brackets(hostname).toLowerCase());
}

export function assertResolvedAddressAllowed(address: string, allowLoopback: boolean): void {
  if (!isAllowedAddress(address, allowLoopback)) {
    throw new TargetUrlValidationError('URL must not target a private or reserved address.');
  }
}

export async function resolveHostnameAddresses(hostname: string): Promise<string[]> {
  const normalized = stripIpv6Brackets(hostname).toLowerCase();
  if (isIP(normalized) !== 0) {
    return [normalized];
  }

  try {
    const records = await withTimeout(lookup(normalized, { all: true, verbatim: true }), DNS_TIMEOUT_MS);
    if (records.length === 0) {
      throw new TargetUrlValidationError('URL hostname could not be resolved.');
    }
    return records.map((record) => record.address);
  } catch (error) {
    if (error instanceof TargetUrlValidationError) {
      throw error;
    }
    throw new TargetUrlValidationError('URL hostname could not be resolved.');
  }
}

export async function assertBrowserRequestAllowed(
  requestUrl: string,
  scanOrigin: string,
  isNavigation: boolean,
): Promise<void> {
  if (!requestUrl.startsWith('http://') && !requestUrl.startsWith('https://')) {
    return;
  }

  const normalized = await normalizeAndValidateTargetUrl(requestUrl);
  const destination = new URL(normalized);
  const scan = new URL(scanOrigin);
  if (isLoopbackHostname(destination.hostname) && !isLoopbackHostname(scan.hostname)) {
    throw new TargetUrlValidationError('URL must not target a private or reserved address.');
  }
  if (isNavigation && destination.origin !== scan.origin) {
    throw new TargetUrlValidationError('URL is outside the registered origin.');
  }
}

function normalizeUrl(parsed: URL): string {
  parsed.hash = '';
  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }

  let normalized = parsed.toString();
  if (parsed.pathname === '/' && parsed.search === '') {
    normalized = normalized.replace(/\/$/, '');
  }
  return normalized;
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function isLocalDevelopmentHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function extractRawHostname(value: string): string | null {
  const match = value.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^/?#]*@)?(\[[^\]]+\]|[^:/?#]+)/);
  return match?.[1] ?? null;
}

function isDisguisedIpHostname(hostname: string): boolean {
  const unbracketed = stripIpv6Brackets(hostname);
  return /^(0x[0-9a-f]+|\d+)$/i.test(unbracketed);
}

function assertAllowedAddress(address: string, allowLoopback: boolean): void {
  if (!isAllowedAddress(address, allowLoopback)) {
    throw new TargetUrlValidationError('URL must not target a private or reserved address.');
  }
}

function isAllowedAddress(address: string, allowLoopback: boolean): boolean {
  const mappedIpv4 = ipv4FromMappedIpv6(address);
  if (mappedIpv4 !== null) {
    return isAllowedIpv4(mappedIpv4, allowLoopback);
  }

  const version = isIP(address);
  if (version === 4) {
    return isAllowedIpv4(address, allowLoopback);
  }
  if (version === 6) {
    return isAllowedIpv6(address, allowLoopback);
  }
  return false;
}

function isAllowedIpv4(address: string, allowLoopback: boolean): boolean {
  const octets = address.split('.').map((part) => Number(part));
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }

  const [first, second] = octets;
  if (first === 127) {
    return allowLoopback;
  }
  if (
    first === 0 ||
    first === 10 ||
    first === 255 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    first >= 224
  ) {
    return false;
  }
  return true;
}

function isAllowedIpv6(address: string, allowLoopback: boolean): boolean {
  const normalized = address.toLowerCase();
  if (normalized === '::1') {
    return allowLoopback;
  }
  if (normalized === '::' || normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return false;
  }
  return true;
}

function ipv4FromMappedIpv6(address: string): string | null {
  const normalized = address.toLowerCase();
  const prefix = ':ffff:';
  const index = normalized.lastIndexOf(prefix);
  if (!normalized.startsWith('::ffff:') && index === -1) {
    return null;
  }
  const ipv4 = normalized.slice(normalized.lastIndexOf(':') + 1);
  return isIP(ipv4) === 4 ? ipv4 : null;
}

async function assertResolvedAddressesAllowed(hostname: string): Promise<void> {
  const addresses = await resolveHostnameAddresses(hostname);
  for (const address of addresses) {
    assertAllowedAddress(address, false);
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error('DNS lookup timed out.'));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
