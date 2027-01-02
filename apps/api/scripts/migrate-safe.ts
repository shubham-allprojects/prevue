import { execFileSync } from 'node:child_process';
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getPrevueDataDir, getSqliteDatabasePath } from '../src/database/storage-paths.ts';
import { createBackup, isApiLockHeld, recoverProductionData, verifyBackup } from './backup-lib.ts';

loadEnv({ path: resolve(import.meta.dirname, '../.env'), quiet: true });

const API_ROOT = resolve(import.meta.dirname, '..');
const PRISMA_CLI = createRequire(import.meta.url).resolve('prisma/build/index.js');

try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: { 'backup-only': { type: 'boolean', default: false } },
  });

  const databasePath = existsSync(getSqliteDatabasePath()) ? getSqliteDatabasePath() : null;
  let backupDirectory: string | null = null;

  if (databasePath !== null && (values['backup-only'] === true || hasPendingMigrations())) {
    backupDirectory = createVerifiedPreMigrateBackup();
  }

  if (values['backup-only'] === true) {
    if (backupDirectory === null) {
      console.log('No production database was present, so no pre-migration backup was needed.');
    }
    process.exit(0);
  }

  try {
    runPrisma(['migrate', 'deploy']);
  } catch (error) {
    if (backupDirectory !== null) {
      const recovered = recoverProductionData({
        backup: backupDirectory,
        liveDataDir: getPrevueDataDir(),
      });
      console.error(
        `Migration failed. The previous database was restored to ${recovered.liveDataDir}.`,
      );
      if (recovered.failedDir !== null) {
        console.error(`The failed data was kept at ${recovered.failedDir} and was not deleted.`);
      }
    }
    throw error;
  }
} catch (error) {
  console.error(
    `Safe migration failed: ${error instanceof Error ? error.message : 'unknown error'}`,
  );
  process.exitCode = 1;
}

function createVerifiedPreMigrateBackup(): string {
  if (isApiLockHeld()) {
    throw new Error('Stop the Prevue API before taking the pre-migration backup.');
  }
  const destination = resolve(
    process.env.PREVUE_BACKUP_DIR?.trim() ||
      (process.env.PREVUE_PUBLIC === '1'
        ? '/var/backups/prevue'
        : resolve(homedir(), 'PrevueBackups')),
  );
  const { directory } = createBackup({
    dataDir: getPrevueDataDir(),
    databasePath: getSqliteDatabasePath(),
    destination,
    allowInterruptedScans: true,
  });
  verifyBackup(directory);
  console.log(`Pre-migration backup created and verified: ${directory}`);
  console.log(`PRE_MIGRATE_BACKUP=${directory}`);
  return directory;
}

function hasPendingMigrations(): boolean {
  try {
    runPrisma(['migrate', 'status'], true);
    return false;
  } catch (error) {
    const output =
      error instanceof Error && 'stdout' in error
        ? `${String((error as { stdout?: string }).stdout ?? '')}${String((error as { stderr?: string }).stderr ?? '')}`
        : error instanceof Error
          ? error.message
          : '';
    if (/have not yet been applied/i.test(output)) {
      return true;
    }
    throw error;
  }
}

function runPrisma(args: string[], capture = false): string {
  return execFileSync(process.execPath, [PRISMA_CLI, ...args], {
    cwd: API_ROOT,
    env: process.env,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
  });
}
