import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_URL_LENGTH = 2048;
const DNS_TIMEOUT_MS = 2000;
const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.com',
  'instance-data',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

export class TargetUrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetUrlValidationError';
  }
}

// The hostname could not be looked up, which is a network failure and not a policy decision.
export class TargetUrlResolutionError extends TargetUrlValidationError {}

export function normalizeComparableTargetUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return normalizeUrl(parsed);
  } catch {
    return null;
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
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new TargetUrlValidationError('URL hostname is not allowed.');
  }
  if (isDisguisedIpHostname(hostname)) {
    throw new TargetUrlValidationError('URL hostname is not allowed.');
  }

  if (isLocalDevelopmentHostname(hostname)) {
    if (process.env.PREVUE_PUBLIC === '1') {
      throw new TargetUrlValidationError('URL must not target a private or reserved address.');
    }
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
  const normalized = stripIpv6Brackets(hostname).toLowerCase();
  if (isLocalDevelopmentHostname(normalized)) {
    return true;
  }
  const mappedIpv4 = ipv4FromMappedIpv6(normalized);
  return mappedIpv4 !== null && mappedIpv4.startsWith('127.');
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
    const records = await withTimeout(
      lookup(normalized, { all: true, verbatim: true }),
      DNS_TIMEOUT_MS,
    );
    if (records.length === 0) {
      throw new TargetUrlResolutionError('URL hostname could not be resolved.');
    }
    return records.map((record) => record.address);
  } catch (error) {
    if (error instanceof TargetUrlValidationError) {
      throw error;
    }
    throw new TargetUrlResolutionError('URL hostname could not be resolved.');
  }
}

export function registeredTrafficOrigins(baseUrl: string, apiBaseUrl: string | null): string[] {
  const origins = [parseOriginUrl(baseUrl).origin];
  if (apiBaseUrl !== null && apiBaseUrl.trim() !== '') {
    const apiOrigin = parseOriginUrl(apiBaseUrl).origin;
    if (!origins.includes(apiOrigin)) {
      origins.push(apiOrigin);
    }
  }
  return origins;
}

export async function assertBrowserRequestAllowed(
  requestUrl: string,
  scanOrigin: string,
  isNavigation: boolean,
  allowedOrigins: readonly string[] = [],
): Promise<void> {
  if (!requestUrl.startsWith('http://') && !requestUrl.startsWith('https://')) {
    return;
  }

  const normalized = await normalizeAndValidateTargetUrl(requestUrl);
  const destination = new URL(normalized);
  const scan = parseOriginUrl(scanOrigin);
  assertLoopbackDestinationScope(destination, scan, allowedOrigins);
  if (isNavigation && destination.origin !== scan.origin) {
    throw new TargetUrlValidationError('URL is outside the registered origin.');
  }
}

export async function assertBrowserConnectAllowed(
  host: string,
  port: number,
  scanOrigin: string,
  allowedOrigins: readonly string[] = [],
): Promise<void> {
  const probeUrl = `https://${formatConnectHost(host)}:${port}/`;
  const normalized = await normalizeAndValidateTargetUrl(probeUrl);
  const destination = new URL(normalized);
  const scan = parseOriginUrl(scanOrigin);
  if (isLoopbackHostname(destination.hostname) && !isLoopbackHostname(scan.hostname)) {
    throw new TargetUrlValidationError('URL must not target a private or reserved address.');
  }
  if (
    isLoopbackHostname(scan.hostname) &&
    isLoopbackHostname(destination.hostname) &&
    !matchesRegisteredLoopbackPort(destination, scan, allowedOrigins)
  ) {
    throw new TargetUrlValidationError('URL is outside the registered origin.');
  }
}

function assertLoopbackDestinationScope(
  destination: URL,
  scan: URL,
  allowedOrigins: readonly string[],
): void {
  if (isLoopbackHostname(destination.hostname) && !isLoopbackHostname(scan.hostname)) {
    throw new TargetUrlValidationError('URL must not target a private or reserved address.');
  }
  if (
    isLoopbackHostname(scan.hostname) &&
    isLoopbackHostname(destination.hostname) &&
    !registeredOriginSet(scan, allowedOrigins).has(destination.origin)
  ) {
    throw new TargetUrlValidationError('URL is outside the registered origin.');
  }
}

function matchesRegisteredLoopbackPort(
  destination: URL,
  scan: URL,
  allowedOrigins: readonly string[],
): boolean {
  const destinationHost = stripIpv6Brackets(destination.hostname).toLowerCase();
  const destinationPort = effectivePort(destination);
  for (const origin of registeredOriginSet(scan, allowedOrigins)) {
    const registered = new URL(origin);
    if (
      stripIpv6Brackets(registered.hostname).toLowerCase() === destinationHost &&
      effectivePort(registered) === destinationPort
    ) {
      return true;
    }
  }
  return false;
}

function registeredOriginSet(scan: URL, allowedOrigins: readonly string[]): Set<string> {
  const origins = new Set<string>([scan.origin]);
  for (const value of allowedOrigins) {
    origins.add(parseOriginUrl(value).origin);
  }
  return origins;
}

function parseOriginUrl(value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new TargetUrlValidationError('URL must be a valid absolute URL.');
  }
}

function effectivePort(parsed: URL): string {
  if (parsed.port !== '') {
    return parsed.port;
  }
  return parsed.protocol === 'https:' ? '443' : '80';
}

function formatConnectHost(host: string): string {
  const normalized = stripIpv6Brackets(host);
  return normalized.includes(':') ? `[${normalized}]` : normalized;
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
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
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
    (first === 192 && second === 0 && octets[2] === 2) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && octets[2] === 100) ||
    (first === 203 && second === 0 && octets[2] === 113) ||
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
  if (
    normalized === '::' ||
    normalized.startsWith('fe80:') ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('2001:db8:')
  ) {
    return false;
  }
  return true;
}

function ipv4FromMappedIpv6(address: string): string | null {
  const normalized = address.toLowerCase();
  if (!normalized.startsWith('::ffff:')) {
    return null;
  }

  const tail = normalized.slice('::ffff:'.length);
  if (isIP(tail) === 4) {
    return tail;
  }

  const parts = tail.split(':');
  if (parts.length !== 2 || parts.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) {
    return null;
  }

  const high = Number.parseInt(parts[0] ?? '', 16);
  const low = Number.parseInt(parts[1] ?? '', 16);
  if (!Number.isInteger(high) || !Number.isInteger(low)) {
    return null;
  }

  return `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`;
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
