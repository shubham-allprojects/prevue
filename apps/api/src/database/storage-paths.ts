import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync } from 'node:fs';
import { userInfo } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';

function apiRoot(): string {
  return resolve(import.meta.dirname, '../..');
}

function repoRoot(): string {
  return resolve(apiRoot(), '../..');
}

export function isInside(parent: string, child: string): boolean {
  const pathFromParent = relative(parent, child);
  return pathFromParent === '' || (!pathFromParent.startsWith('..') && !isAbsolute(pathFromParent));
}

function parseSqliteFilePath(databaseUrl: string): string {
  if (!databaseUrl.startsWith('file:')) {
    throw new Error('DATABASE_URL must be a SQLite file: URL.');
  }

  let filePath = databaseUrl.slice('file:'.length);
  if (filePath.startsWith('///')) {
    filePath = filePath.slice(2);
  }
  if (/^\/[A-Za-z]:[\\/]/.test(filePath)) {
    filePath = filePath.slice(1);
  }

  filePath = decodeURIComponent(filePath);
  return isAbsolute(filePath) ? resolve(filePath) : resolve(apiRoot(), filePath);
}

function toSqliteUrl(databasePath: string): string {
  return `file:${databasePath.replaceAll('\\', '/')}`;
}

function allowsExternalDataDir(): boolean {
  return process.env.PREVUE_PUBLIC === '1' || process.env.PREVUE_ALLOW_EXTERNAL_DATA_DIR === '1';
}

export function getPrevueDataDir(): string {
  const configured = process.env.PREVUE_DATA_DIR?.trim();
  const dataDir = configured
    ? isAbsolute(configured)
      ? resolve(configured)
      : resolve(repoRoot(), configured)
    : resolve(repoRoot(), 'data');

  if (!allowsExternalDataDir() && !isInside(repoRoot(), dataDir)) {
    throw new Error('PREVUE_DATA_DIR must stay inside the Prevue repository.');
  }
  if (process.env.PREVUE_PUBLIC === '1' && isInside(repoRoot(), dataDir)) {
    throw new Error('PREVUE_DATA_DIR must stay outside the Prevue repository in public mode.');
  }

  return dataDir;
}

export function getEvidenceDir(): string {
  return resolve(getPrevueDataDir(), 'evidence');
}

// Evidence folders without a matching scan wait here for review. Prevue never deletes them.
export function getEvidenceQuarantineDir(): string {
  return resolve(getPrevueDataDir(), 'evidence-quarantine');
}

export function getSqliteDatabasePath(): string {
  const dataDir = getPrevueDataDir();
  const configuredUrl = process.env.DATABASE_URL?.trim();
  const databasePath = configuredUrl
    ? parseSqliteFilePath(configuredUrl)
    : resolve(dataDir, 'prevue.db');

  if (!isInside(dataDir, databasePath)) {
    throw new Error('DATABASE_URL must point inside the Prevue data directory.');
  }

  return databasePath;
}

export function resolveSqliteDatabaseUrl(): string {
  return toSqliteUrl(getSqliteDatabasePath());
}

function windowsAccount(): string {
  const domain = process.env.USERDOMAIN?.trim();
  const username = process.env.USERNAME?.trim() || userInfo().username;
  return domain ? `${domain}\\${username}` : username;
}

function restrictDirectoryAccess(directory: string): void {
  try {
    if (process.platform === 'win32') {
      const account = windowsAccount();
      // Grant first so removing inherited Users access cannot lock out the current process.
      execFileSync('icacls', [directory, '/grant:r', `${account}:(OI)(CI)F`, '/T'], {
        stdio: 'ignore',
      });
      execFileSync('icacls', [directory, '/inheritance:d', '/T'], { stdio: 'ignore' });
      execFileSync(
        'icacls',
        [directory, '/remove:g', 'BUILTIN\\Users', 'NT AUTHORITY\\Authenticated Users', '/T'],
        { stdio: 'ignore' },
      );
      execFileSync(
        'icacls',
        [
          directory,
          '/grant:r',
          `${account}:(OI)(CI)F`,
          'SYSTEM:(OI)(CI)F',
          'Administrators:(OI)(CI)F',
          '/T',
        ],
        { stdio: 'ignore' },
      );
      return;
    }
    chmodSync(directory, 0o700);
  } catch {
    // Directory creation still succeeded. A later start can retry the permission change.
  }
}

export function ensureStorageDirectories(): void {
  const dataDir = getPrevueDataDir();
  const evidenceDir = getEvidenceDir();
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  // Isolated e2e copies are temporary and must stay writable by the test process.
  if (!process.env.PREVUE_E2E_RUN_DIR) {
    restrictDirectoryAccess(dataDir);
  }
}
