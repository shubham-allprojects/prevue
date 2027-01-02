import { config as loadEnv } from 'dotenv';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getPrevueDataDir, getSqliteDatabasePath } from '../src/database/storage-paths.ts';
import { createBackup, isApiLockHeld } from './backup-lib.ts';

loadEnv({ path: resolve(import.meta.dirname, '../.env'), quiet: true });

try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: {
      dest: { type: 'string' },
      'pre-migrate': { type: 'boolean', default: false },
    },
  });
  const destination = resolve(
    values.dest ??
      (process.env.PREVUE_BACKUP_DIR?.trim() ||
        (process.env.PREVUE_PUBLIC === '1'
          ? '/var/backups/prevue'
          : resolve(homedir(), 'PrevueBackups'))),
  );
  const preMigrate = values['pre-migrate'] === true;
  if (preMigrate && isApiLockHeld()) {
    throw new Error('Stop the Prevue API before taking the pre-migration backup.');
  }
  const { directory, manifest } = createBackup({
    dataDir: getPrevueDataDir(),
    databasePath: getSqliteDatabasePath(),
    destination,
    allowInterruptedScans: preMigrate,
  });
  console.log(`Backup created and verified: ${directory}`);
  console.log(`Scans: ${manifest.scanCount}. Evidence files: ${manifest.files.length - 1}.`);
} catch (error) {
  console.error(`Backup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
