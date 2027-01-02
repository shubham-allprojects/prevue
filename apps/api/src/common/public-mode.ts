const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export const PUBLIC_SCAN_LIMIT = 5;
export const PUBLIC_SCAN_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PUBLIC_SCAN_COOLDOWN_MS = 60_000;
export const PUBLIC_SCAN_DURATION_MS = 300_000;
export const PUBLIC_MAX_PAGES = 20;
export const PUBLIC_READ_LIMIT = 120;
export const PUBLIC_WRITE_LIMIT = 30;
export const PUBLIC_RATE_WINDOW_MS = 60_000;

export function isPublicMode(): boolean {
  return process.env.PREVUE_PUBLIC === '1';
}

export function isTruthyEnvFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? '';
  return normalized === 'true' || normalized === '1';
}

export function isAiScanEnabled(): boolean {
  if (isPublicMode()) {
    return false;
  }
  return isTruthyEnvFlag(process.env.IS_LOCAL);
}

export function readPublicHost(): string {
  const host = process.env.PREVUE_PUBLIC_HOST?.trim().toLowerCase() ?? '';
  if (host === '' || host.includes('/') || host.includes(':') || LOOPBACK_HOSTS.has(host)) {
    throw new Error('PREVUE_PUBLIC_HOST must be the public hostname, such as prevue.example.com.');
  }
  return host;
}

export function allowedPublicHosts(): string[] {
  if (!isPublicMode()) {
    return [];
  }
  return [readPublicHost()];
}

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function assertPublicStartup(): void {
  if (!isPublicMode()) {
    return;
  }
  readPublicHost();
  const origin = process.env.PREVUE_WEB_ORIGIN?.trim() ?? '';
  const expected = `https://${readPublicHost()}`;
  if (origin !== expected) {
    throw new Error(`PREVUE_WEB_ORIGIN must be ${expected} in public mode.`);
  }
}
