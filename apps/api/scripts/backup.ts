import { config as loadEnv } from 'dotenv';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getPrevueDataDir, getSqliteDatabasePath } from '../src/database/storage-paths.ts';
import { createBackup } from './backup-lib.ts';

loadEnv({ path: resolve(import.meta.dirname, '../.env'), quiet: true });

try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: { dest: { type: 'string' } },
  });
  const destination = resolve(
    values.dest ?? (process.env.PREVUE_BACKUP_DIR?.trim() || resolve(homedir(), 'PrevueBackups')),
  );
  const { directory, manifest } = createBackup({
    dataDir: getPrevueDataDir(),
    databasePath: getSqliteDatabasePath(),
    destination,
  });
  console.log(`Backup created and verified: ${directory}`);
  console.log(`Scans: ${manifest.scanCount}. Evidence files: ${manifest.files.length - 1}.`);
  if (manifest.missingEvidence.length > 0) {
    console.warn(
      `Warning: ${manifest.missingEvidence.length} evidence file(s) listed in the database were already missing. See manifest.json.`,
    );
  }
} catch (error) {
  console.error(`Backup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
