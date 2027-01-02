import { config as loadEnv } from 'dotenv';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getPrevueDataDir, isInside } from '../src/database/storage-paths.ts';
import { REPO_ROOT, restoreBackup } from './backup-lib.ts';

loadEnv({ path: resolve(import.meta.dirname, '../.env'), quiet: true });

try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: { from: { type: 'string' }, to: { type: 'string' } },
  });
  if (values.from === undefined) {
    throw new Error('Pass the backup folder with --from "<path>".');
  }
  const backup = resolve(values.from);
  const target = resolve(values.to ?? resolve(REPO_ROOT, 'restored-data', basename(backup)));
  const manifest = restoreBackup({ backup, target, liveDataDir: getPrevueDataDir() });

  console.log(`Backup verified and restored to: ${target}`);
  console.log(`Scans: ${manifest.scanCount}. Evidence files: ${manifest.files.length - 1}.`);
  console.log('The data Prevue currently uses was not changed.');
  const path = target.replaceAll('\\', '/');
  console.log(
    'To use the restored copy, stop Prevue, set these values in apps/api/.env, and start it again:',
  );
  console.log(`PREVUE_DATA_DIR="${path}"`);
  console.log(`DATABASE_URL="file:${path}/prevue.db"`);
  if (!isInside(REPO_ROOT, target) && process.env.PREVUE_PUBLIC !== '1') {
    console.log(
      'This restored folder is outside the project. Set PREVUE_ALLOW_EXTERNAL_DATA_DIR=1 or PREVUE_PUBLIC=1 before starting Prevue.',
    );
  }
} catch (error) {
  console.error(`Restore failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
