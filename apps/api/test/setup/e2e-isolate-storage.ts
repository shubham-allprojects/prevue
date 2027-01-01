import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEvidenceDir, getSqliteDatabasePath } from '../../src/database/storage-paths.js';
import {
  isStrictlyInside,
  LIVE_DATA_DIR,
  requireRunDir,
  TEMPLATE_DATABASE,
  toDatabaseUrl,
} from './e2e-storage.js';

// Runs in every test file before the application is imported.
const runDir = requireRunDir(process.env.PREVUE_E2E_RUN_DIR);
const dataDir = mkdtempSync(resolve(runDir, 'file-'));
const databasePath = resolve(dataDir, 'prevue.db');
mkdirSync(resolve(dataDir, 'evidence'), { recursive: true });
copyFileSync(resolve(runDir, TEMPLATE_DATABASE), databasePath);

process.env.PREVUE_DATA_DIR = dataDir;
process.env.DATABASE_URL = toDatabaseUrl(databasePath);

for (const path of [getSqliteDatabasePath(), getEvidenceDir()]) {
  if (!isStrictlyInside(runDir, path) || isStrictlyInside(LIVE_DATA_DIR, path)) {
    throw new Error(`E2E tests refused to use storage outside the isolated run directory: ${path}`);
  }
}
