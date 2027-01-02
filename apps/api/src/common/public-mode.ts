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
  if (process.env.NODE_ENV !== 'production') {
    throw new Error('NODE_ENV must be production in public mode.');
  }
  if (isTruthyEnvFlag(process.env.IS_LOCAL)) {
    throw new Error('IS_LOCAL must be false in public mode.');
  }
  readPublicHost();
  const origin = process.env.PREVUE_WEB_ORIGIN?.trim() ?? '';
  const expected = `https://${readPublicHost()}`;
  if (origin !== expected) {
    throw new Error(`PREVUE_WEB_ORIGIN must be ${expected} in public mode.`);
  }
  const dataDir = process.env.PREVUE_DATA_DIR?.trim() ?? '';
  const absoluteDataDir = dataDir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dataDir);
  if (dataDir === '' || !absoluteDataDir) {
    throw new Error('PREVUE_DATA_DIR must be an absolute path outside the application repository.');
  }
  const databaseUrl = process.env.DATABASE_URL?.trim() ?? '';
  if (!databaseUrl.startsWith('file:')) {
    throw new Error('DATABASE_URL must be a SQLite file: URL in public mode.');
  }
  if ((process.env.PREVUE_BACKUP_KEY?.trim() ?? '') === '') {
    throw new Error('PREVUE_BACKUP_KEY must be set in public mode.');
  }
  const backupDir = process.env.PREVUE_BACKUP_DIR?.trim() ?? '';
  const absoluteBackupDir = backupDir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(backupDir);
  if (backupDir === '' || !absoluteBackupDir) {
    throw new Error('PREVUE_BACKUP_DIR must be an absolute path outside the application repository.');
  }
  const trusted = process.env.PREVUE_TRUSTED_PROXY?.trim() ?? '';
  if (trusted === '') {
    throw new Error('PREVUE_TRUSTED_PROXY must list the reverse-proxy address in public mode.');
  }
}

