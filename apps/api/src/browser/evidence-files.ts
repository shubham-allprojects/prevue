import { existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { getEvidenceDir, isInside } from '../database/storage-paths.js';

export type ResolvedEvidenceFile = {
  absolutePath: string;
  fileName: string;
  byteSize: number;
};

export function resolveStoredEvidenceFile(relativePath: string): ResolvedEvidenceFile | null {
  if (relativePath.trim() === '' || relativePath.includes('\0')) {
    return null;
  }

  const evidenceDir = getEvidenceDir();
  const absolutePath = resolve(evidenceDir, relativePath);
  if (!isInside(evidenceDir, absolutePath) || !existsSync(absolutePath)) {
    return null;
  }

  const stats = statSync(absolutePath);
  if (!stats.isFile()) {
    return null;
  }

  return {
    absolutePath,
    fileName: basename(absolutePath),
    byteSize: stats.size,
  };
}
