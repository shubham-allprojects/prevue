import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getPrevueDataDir, isInside } from '../src/database/storage-paths.ts';
import { decryptBackupBytes, encryptBackupBytes } from './backup-crypto.ts';

export const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const MANIFEST_FILE = 'manifest.json';
const DATABASE_FILE = 'prevue.db';
const FILE_DIRECTORIES = ['evidence', 'evidence-quarantine'];
const MAX_ATTEMPTS = 3;

type FileEntry = { path: string; byteSize: number; sha256: string };

export type BackupManifest = {
  formatVersion: 1 | 2;
  encryption?: 'aes-256-gcm';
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
  // Pre-migration backups run after the API has stopped, so interrupted scans may still be marked active.
  allowInterruptedScans?: boolean;
  // Lets tests change the source data in the middle of a backup.
  afterSnapshot?: (attempt: number) => void;
};

// Creates a new backup folder each time. Existing backups are never changed or removed.
export function createBackup(options: BackupOptions): {
  directory: string;
  manifest: BackupManifest;
} {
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
  if (
    (manifest.formatVersion !== 1 && manifest.formatVersion !== 2) ||
    !Array.isArray(manifest.files)
  ) {
    throw new BackupError('This backup uses an unsupported format.');
  }
  if (manifest.formatVersion === 2 && manifest.encryption !== 'aes-256-gcm') {
    throw new BackupError('This backup uses an unsupported encryption format.');
  }
  if (!manifest.files.some((file) => file.path === DATABASE_FILE)) {
    throw new BackupError('This backup does not contain the Prevue database.');
  }
  if (!Array.isArray(manifest.missingEvidence)) {
    throw new BackupError('This backup is missing its evidence integrity record.');
  }
  if (manifest.missingEvidence.length > 0) {
    throw new BackupError(
      `This backup is incomplete because evidence listed in the database is missing: ${manifest.missingEvidence.join(', ')}`,
    );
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
  withReadableDatabase(directory, manifest, (databasePath) => {
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const result = database.prepare('PRAGMA integrity_check').get() as {
        integrity_check: string;
      };
      if (result.integrity_check !== 'ok') {
        throw new BackupError('The database in this backup failed its integrity check.');
      }
      assertEvidencePresent(database, manifest.files);
    } finally {
      database.close();
    }
  });
  return manifest;
}

// Encrypts an older unencrypted backup in place after verifying it.
export function encryptPlaintextBackup(directory: string): BackupManifest {
  const manifest = verifyBackup(directory);
  if (manifest.formatVersion === 2) {
    return manifest;
  }

  const partial = `${directory}.encrypting`;
  if (existsSync(partial)) {
    throw new BackupError(
      `An unfinished backup encryption already exists at ${partial}. Review it before retrying.`,
    );
  }

  mkdirSync(partial);
  try {
    const encryptedFiles: FileEntry[] = [];
    for (const file of manifest.files) {
      const source = resolve(directory, file.path);
      const destination = resolve(partial, file.path);
      copyAndHash(source, destination, file.sha256);
      encryptedFiles.push(encryptStoredFile(destination, file.path));
    }
    const encryptedManifest: BackupManifest = {
      ...manifest,
      formatVersion: 2,
      encryption: 'aes-256-gcm',
      files: encryptedFiles,
    };
    writeFileSync(
      resolve(partial, MANIFEST_FILE),
      `${JSON.stringify(encryptedManifest, null, 2)}\n`,
    );
    verifyBackup(partial);

    for (const file of encryptedManifest.files) {
      writeFileSync(resolve(directory, file.path), readFileSync(resolve(partial, file.path)));
    }
    writeFileSync(
      resolve(directory, MANIFEST_FILE),
      `${JSON.stringify(encryptedManifest, null, 2)}\n`,
    );
    return verifyBackup(directory);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

// Restores into a new folder only, so the data in use is never overwritten.
export function restoreBackup(options: {
  backup: string;
  target: string;
  liveDataDir: string;
}): BackupManifest {
  const { backup, target, liveDataDir } = options;
  if (isInside(liveDataDir, target) || isInside(target, liveDataDir)) {
    throw new BackupError(
      'Restore into a separate folder. The Prevue data in use is never overwritten.',
    );
  }
  if (isInside(backup, target)) {
    throw new BackupError('Restore into a folder outside the backup.');
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new BackupError(
      'The restore folder already contains files. Choose a new or empty folder.',
    );
  }

  const manifest = verifyBackup(backup);
  const partial = `${target}.partial`;
  if (existsSync(partial)) {
    throw new BackupError(
      `An unfinished restore already exists at ${partial}. Review it or choose another folder.`,
    );
  }
  try {
    for (const file of manifest.files) {
      restoreFile(resolve(backup, file.path), resolve(partial, file.path), file.sha256, manifest);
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

function copyConsistently(
  options: BackupOptions,
  partial: string,
  attempt: number,
): BackupManifest {
  const live = new DatabaseSync(options.databasePath, { readOnly: true, timeout: 10_000 });
  try {
    // data_version changes whenever another connection commits, including the running API.
    const versionBefore = dataVersion(live);
    const active = live
      .prepare("SELECT COUNT(*) AS total FROM Scan WHERE status IN ('queued', 'running')")
      .get() as {
      total: number;
    };
    if (active.total > 0 && options.allowInterruptedScans !== true) {
      throw new BackupError(
        'A scan is queued or running. Wait for it to finish, or pause it, then back up again.',
      );
    }

    const filesBefore = listFiles(options.dataDir);
    const snapshotPath = resolve(partial, DATABASE_FILE);
    live.prepare('VACUUM INTO ?').run(snapshotPath);
    options.afterSnapshot?.(attempt);

    const files: FileEntry[] = [
      {
        path: DATABASE_FILE,
        byteSize: statSync(snapshotPath).size,
        sha256: hashFile(snapshotPath),
      },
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

    const described = describeSnapshot(snapshotPath, files);
    if (described.missingEvidence.length > 0) {
      throw new BackupError(
        `Evidence listed in the database is missing: ${described.missingEvidence.join(', ')}`,
      );
    }
    const encryptedFiles = files.map((file) =>
      encryptStoredFile(resolve(partial, file.path), file.path),
    );
    const manifest: BackupManifest = {
      ...described,
      formatVersion: 2,
      encryption: 'aes-256-gcm',
      files: encryptedFiles,
    };
    writeFileSync(resolve(partial, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  } finally {
    live.close();
  }
}

function describeSnapshot(
  snapshotPath: string,
  files: FileEntry[],
): Omit<BackupManifest, 'formatVersion' | 'encryption' | 'files'> {
  const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const scans = snapshot.prepare('SELECT COUNT(*) AS total FROM Scan').get() as { total: number };
    const evidence = snapshot.prepare('SELECT relativePath FROM Evidence').all() as Array<{
      relativePath: string;
    }>;
    const copied = new Set(files.map((file) => file.path));
    return {
      createdAt: new Date().toISOString(),
      scanCount: scans.total,
      missingEvidence: evidence
        .map((row) => row.relativePath)
        .filter((path) => !copied.has(`evidence/${path.replaceAll('\\', '/')}`)),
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

function restoreFile(
  source: string,
  destination: string,
  expected: string,
  manifest: BackupManifest,
): void {
  if (manifest.formatVersion === 1) {
    copyAndHash(source, destination, expected);
    return;
  }
  if (hashFile(source) !== expected) {
    throw new BackupError(`${basename(source)} could not be copied correctly.`);
  }
  const plain = decryptStoredBytes(readFileSync(source));
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, plain, { flag: 'wx' });
}

function encryptStoredFile(path: string, relativePath: string): FileEntry {
  const encrypted = encryptBackupBytes(readFileSync(path));
  writeFileSync(path, encrypted);
  return {
    path: relativePath,
    byteSize: encrypted.byteLength,
    sha256: createHash('sha256').update(encrypted).digest('hex'),
  };
}

function withReadableDatabase(
  directory: string,
  manifest: BackupManifest,
  visit: (databasePath: string) => void,
): void {
  const stored = resolve(directory, DATABASE_FILE);
  if (manifest.formatVersion === 1) {
    visit(stored);
    return;
  }
  const scratch = mkdtempSync(resolve(tmpdir(), 'prevue-backup-verify-'));
  const databasePath = resolve(scratch, DATABASE_FILE);
  try {
    writeFileSync(databasePath, decryptStoredBytes(readFileSync(stored)));
    visit(databasePath);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function decryptStoredBytes(payload: Buffer): Buffer {
  try {
    return decryptBackupBytes(payload);
  } catch {
    throw new BackupError(
      'This backup could not be decrypted. Use the same PREVUE_BACKUP_KEY or ~/.prevue-backup-key that created it.',
    );
  }
}

function hashFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function assertOutsideRepo(destination: string): void {
  if (isInside(REPO_ROOT, destination)) {
    throw new BackupError('Choose a backup destination outside the Prevue project folder.');
  }
}

function assertEvidencePresent(database: DatabaseSync, files: FileEntry[]): void {
  const evidence = database.prepare('SELECT relativePath FROM Evidence').all() as Array<{
    relativePath: string;
  }>;
  const copied = new Set(files.map((file) => file.path));
  const missing = evidence
    .map((row) => row.relativePath)
    .filter((path) => !copied.has(`evidence/${path.replaceAll('\\', '/')}`));
  if (missing.length > 0) {
    throw new BackupError(
      `This backup is incomplete because evidence listed in the database is missing: ${missing.join(', ')}`,
    );
  }
}

// Restores a verified backup into the live data folder only after moving the current data aside.
export function recoverProductionData(options: { backup: string; liveDataDir: string }): {
  failedDir: string | null;
  liveDataDir: string;
} {
  if (isApiLockHeld(options.liveDataDir)) {
    throw new BackupError('Stop the Prevue API before recovering.');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const restoredDir = `${options.liveDataDir}.restored-${stamp}`;
  restoreBackup({
    backup: options.backup,
    target: restoredDir,
    liveDataDir: options.liveDataDir,
  });

  let failedDir: string | null = null;
  if (existsSync(options.liveDataDir)) {
    failedDir = `${options.liveDataDir}.failed-${stamp}`;
    if (existsSync(failedDir)) {
      throw new BackupError(`A previous recovery folder already exists at ${failedDir}.`);
    }
    renameSync(options.liveDataDir, failedDir);
  }

  try {
    renameSync(restoredDir, options.liveDataDir);
  } catch (error) {
    if (failedDir !== null && existsSync(failedDir) && !existsSync(options.liveDataDir)) {
      renameSync(failedDir, options.liveDataDir);
    }
    throw error;
  }

  return { failedDir, liveDataDir: options.liveDataDir };
}

export function isApiLockHeld(dataDir = getPrevueDataDir()): boolean {
  const lockPath = resolve(dataDir, 'prevue-api.lock');
  if (!existsSync(lockPath)) {
    return false;
  }
  const handle = new DatabaseSync(lockPath, { timeout: 100 });
  try {
    handle.exec('BEGIN EXCLUSIVE');
    handle.exec('ROLLBACK');
    return false;
  } catch {
    return true;
  } finally {
    handle.close();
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
