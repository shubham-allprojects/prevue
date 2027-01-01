import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isInside } from '../src/database/storage-paths.ts';

export const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const MANIFEST_FILE = 'manifest.json';
const DATABASE_FILE = 'prevue.db';
const FILE_DIRECTORIES = ['evidence', 'evidence-quarantine'];
const MAX_ATTEMPTS = 3;

type FileEntry = { path: string; byteSize: number; sha256: string };

export type BackupManifest = {
  formatVersion: 1;
  createdAt: string;
  scanCount: number;
  // Evidence the database refers to that was already missing when the backup was made.
  missingEvidence: string[];
  files: FileEntry[];
};

export class BackupError extends Error {}

class ChangedDuringBackupError extends BackupError {}

export type BackupOptions = {
  dataDir: string;
  databasePath: string;
  destination: string;
  // Lets tests change the source data in the middle of a backup.
  afterSnapshot?: (attempt: number) => void;
};

// Creates a new backup folder each time. Existing backups are never changed or removed.
export function createBackup(options: BackupOptions): { directory: string; manifest: BackupManifest } {
  if (!existsSync(options.databasePath)) {
    throw new BackupError('The Prevue database was not found, so there is nothing to back up.');
  }
  assertOutsideRepo(options.destination);
  mkdirSync(options.destination, { recursive: true });
  // Checked again on the real path, in case the destination is a link back into the project.
  assertOutsideRepo(realpathSync(options.destination));

  const directory = uniqueDirectory(options.destination);
  const partial = `${directory}.partial`;
  for (let attempt = 1; ; attempt += 1) {
    mkdirSync(partial);
    try {
      const manifest = copyConsistently(options, partial, attempt);
      verifyBackup(partial);
      renameSync(partial, directory);
      return { directory, manifest };
    } catch (error) {
      rmSync(partial, { recursive: true, force: true });
      if (!(error instanceof ChangedDuringBackupError) || attempt >= MAX_ATTEMPTS) {
        throw error;
      }
    }
  }
}

// Checks every file against the manifest and the database against SQLite's own integrity check.
export function verifyBackup(directory: string): BackupManifest {
  const manifestPath = resolve(directory, MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    throw new BackupError('This folder is not a complete Prevue backup: manifest.json is missing.');
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest;
  if (manifest.formatVersion !== 1 || !Array.isArray(manifest.files)) {
    throw new BackupError('This backup uses an unsupported format.');
  }
  if (!manifest.files.some((file) => file.path === DATABASE_FILE)) {
    throw new BackupError('This backup does not contain the Prevue database.');
  }
  for (const file of manifest.files) {
    const path = resolve(directory, file.path);
    if (!isInside(directory, path)) {
      throw new BackupError(`The backup lists a file outside its own folder: ${file.path}`);
    }
    if (!existsSync(path) || hashFile(path) !== file.sha256) {
      throw new BackupError(`The backup is damaged: ${file.path} is missing or changed.`);
    }
  }
  const database = new DatabaseSync(resolve(directory, DATABASE_FILE), { readOnly: true });
  try {
    const result = database.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (result.integrity_check !== 'ok') {
      throw new BackupError('The database in this backup failed its integrity check.');
    }
  } finally {
    database.close();
  }
  return manifest;
}

// Restores into a new folder only, so the data in use is never overwritten.
export function restoreBackup(options: { backup: string; target: string; liveDataDir: string }): BackupManifest {
  const { backup, target, liveDataDir } = options;
  if (isInside(liveDataDir, target) || isInside(target, liveDataDir)) {
    throw new BackupError('Restore into a separate folder. The Prevue data in use is never overwritten.');
  }
  if (isInside(backup, target)) {
    throw new BackupError('Restore into a folder outside the backup.');
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new BackupError('The restore folder already contains files. Choose a new or empty folder.');
  }

  const manifest = verifyBackup(backup);
  const partial = `${target}.partial`;
  if (existsSync(partial)) {
    throw new BackupError(`An unfinished restore already exists at ${partial}. Review it or choose another folder.`);
  }
  try {
    for (const file of manifest.files) {
      copyAndHash(resolve(backup, file.path), resolve(partial, file.path), file.sha256);
    }
    mkdirSync(resolve(partial, 'evidence'), { recursive: true });
    if (existsSync(target)) {
      rmSync(target, { recursive: true });
    }
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  return manifest;
}

function copyConsistently(options: BackupOptions, partial: string, attempt: number): BackupManifest {
  const live = new DatabaseSync(options.databasePath, { readOnly: true, timeout: 10_000 });
  try {
    // data_version changes whenever another connection commits, including the running API.
    const versionBefore = dataVersion(live);
    const active = live.prepare("SELECT COUNT(*) AS total FROM Scan WHERE status IN ('queued', 'running')").get() as {
      total: number;
    };
    if (active.total > 0) {
      throw new BackupError('A scan is queued or running. Wait for it to finish, or pause it, then back up again.');
    }

    const filesBefore = listFiles(options.dataDir);
    const snapshotPath = resolve(partial, DATABASE_FILE);
    live.prepare('VACUUM INTO ?').run(snapshotPath);
    options.afterSnapshot?.(attempt);

    const files: FileEntry[] = [
      { path: DATABASE_FILE, byteSize: statSync(snapshotPath).size, sha256: hashFile(snapshotPath) },
    ];
    for (const file of filesBefore) {
      const source = resolve(options.dataDir, file.path);
      let sha256: string;
      try {
        sha256 = copyAndHash(source, resolve(partial, file.path));
      } catch (error) {
        if (!existsSync(source)) {
          throw new ChangedDuringBackupError('Evidence changed while it was being copied.');
        }
        throw error;
      }
      files.push({ path: file.path, byteSize: file.byteSize, sha256 });
    }

    if (
      dataVersion(live) !== versionBefore ||
      JSON.stringify(listFiles(options.dataDir)) !== JSON.stringify(filesBefore)
    ) {
      throw new ChangedDuringBackupError(
        'Prevue data kept changing during the backup. Try again when no scan is running.',
      );
    }

    const manifest = describeSnapshot(snapshotPath, files);
    writeFileSync(resolve(partial, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  } finally {
    live.close();
  }
}

function describeSnapshot(snapshotPath: string, files: FileEntry[]): BackupManifest {
  const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const scans = snapshot.prepare('SELECT COUNT(*) AS total FROM Scan').get() as { total: number };
    const evidence = snapshot.prepare('SELECT relativePath FROM Evidence').all() as Array<{ relativePath: string }>;
    const copied = new Set(files.map((file) => file.path));
    return {
      formatVersion: 1,
      createdAt: new Date().toISOString(),
      scanCount: scans.total,
      missingEvidence: evidence
        .map((row) => row.relativePath)
        .filter((path) => !copied.has(`evidence/${path.replaceAll('\\', '/')}`)),
      files,
    };
  } finally {
    snapshot.close();
  }
}

function dataVersion(database: DatabaseSync): number {
  return (database.prepare('PRAGMA data_version').get() as { data_version: number }).data_version;
}

function listFiles(dataDir: string): Array<{ path: string; byteSize: number; modifiedMs: number }> {
  const files: Array<{ path: string; byteSize: number; modifiedMs: number }> = [];
  for (const name of FILE_DIRECTORIES) {
    const root = resolve(dataDir, name);
    if (!existsSync(root)) {
      continue;
    }
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      const path = resolve(entry.parentPath, entry.name);
      const stats = entry.isFile() ? statSync(path, { throwIfNoEntry: false }) : undefined;
      if (stats !== undefined) {
        files.push({
          path: relative(dataDir, path).replaceAll('\\', '/'),
          byteSize: stats.size,
          modifiedMs: stats.mtimeMs,
        });
      }
    }
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function copyAndHash(source: string, destination: string, expected?: string): string {
  const contents = readFileSync(source);
  const sha256 = createHash('sha256').update(contents).digest('hex');
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, contents, { flag: 'wx' });
  if (hashFile(destination) !== sha256 || (expected !== undefined && sha256 !== expected)) {
    throw new BackupError(`${basename(source)} could not be copied correctly.`);
  }
  return sha256;
}

function hashFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function assertOutsideRepo(destination: string): void {
  if (isInside(REPO_ROOT, destination)) {
    throw new BackupError('Choose a backup destination outside the Prevue project folder.');
  }
}

function uniqueDirectory(destination: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = resolve(destination, `prevue-backup-${stamp}`);
  let candidate = base;
  for (let suffix = 2; existsSync(candidate) || existsSync(`${candidate}.partial`); suffix += 1) {
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}
