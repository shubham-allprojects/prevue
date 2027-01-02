import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getPrevueDataDir } from '../src/database/storage-paths.ts';
import { recoverProductionData } from './backup-lib.ts';

loadEnv({ path: resolve(import.meta.dirname, '../.env'), quiet: true });

try {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== '--'),
    options: { from: { type: 'string' } },
  });
  if (values.from === undefined) {
    throw new Error('Pass the verified pre-migration backup folder with --from "<path>".');
  }
  const recovered = recoverProductionData({
    backup: resolve(values.from),
    liveDataDir: getPrevueDataDir(),
  });
  console.log(`Verified backup restored to: ${recovered.liveDataDir}`);
  if (recovered.failedDir !== null) {
    console.log(`The previous data was moved aside and kept at: ${recovered.failedDir}`);
  }
  console.log('Start Prevue only after the matching application release is in place.');
} catch (error) {
  console.error(`Recovery failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
