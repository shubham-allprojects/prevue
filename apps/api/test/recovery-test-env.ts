import { resolve } from 'node:path';

export function resolveRepoDataDir(name: string): {
  relative: string;
  absolute: string;
  databaseUrl: string;
} {
  const relative = `data/${name}`;
  const absolute = resolve(import.meta.dirname, '../../..', relative);
  const databasePath = resolve(absolute, 'prevue.db').replaceAll('\\', '/');
  return {
    relative,
    absolute,
    databaseUrl: `file:${databasePath}`,
  };
}
