import { isAbsolute, relative, resolve } from 'node:path';

const API_ROOT = resolve(import.meta.dirname, '../..');
const REPO_ROOT = resolve(API_ROOT, '../..');

export const E2E_DATA_ROOT = resolve(API_ROOT, '.e2e-data');
export const LIVE_DATA_DIR = resolve(REPO_ROOT, 'data');
export const TEMPLATE_DATABASE = 'template.db';

export function toDatabaseUrl(databasePath: string): string {
  return `file:${databasePath.replaceAll('\\', '/')}`;
}

export function isStrictlyInside(parent: string, child: string): boolean {
  const pathFromParent = relative(parent, child);
  return pathFromParent !== '' && !pathFromParent.startsWith('..') && !isAbsolute(pathFromParent);
}

export function requireRunDir(value: string | undefined): string {
  if (value === undefined || value.trim() === '') {
    throw new Error('PREVUE_E2E_RUN_DIR is not set. Run API E2E tests with vitest.config.e2e.ts.');
  }
  const runDir = resolve(value);
  if (!isStrictlyInside(E2E_DATA_ROOT, runDir)) {
    throw new Error(`E2E storage must stay inside ${E2E_DATA_ROOT}.`);
  }
  return runDir;
}
