import { mkdirSync } from 'node:fs';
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

export function getPrevueDataDir(): string {
  const configured = process.env.PREVUE_DATA_DIR?.trim();
  const dataDir = configured
    ? isAbsolute(configured)
      ? resolve(configured)
      : resolve(repoRoot(), configured)
    : resolve(repoRoot(), 'data');

  if (!isInside(repoRoot(), dataDir)) {
    throw new Error('PREVUE_DATA_DIR must stay inside the Prevue repository.');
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

export function ensureStorageDirectories(): void {
  mkdirSync(getPrevueDataDir(), { recursive: true });
  mkdirSync(getEvidenceDir(), { recursive: true });
}
