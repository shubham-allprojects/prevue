import { relative as relativePath, resolve } from 'node:path';
import { requireRunDir, toDatabaseUrl } from './setup/e2e-storage.js';

export function resolveRepoDataDir(name: string): {
  relative: string;
  absolute: string;
  databaseUrl: string;
} {
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const absolute = resolve(requireRunDir(process.env.PREVUE_E2E_RUN_DIR), name);
  return {
    relative: relativePath(repoRoot, absolute),
    absolute,
    databaseUrl: toDatabaseUrl(resolve(absolute, 'prevue.db')),
  };
}
