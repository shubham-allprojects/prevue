import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getEvidenceDir } from '../database/storage-paths.js';

export type StoredEvidenceFile = {
  relativePath: string;
  sha256: string;
  byteSize: number;
  contentType: string;
};

export function storeEvidenceFile(
  scanId: string,
  fileName: string,
  contents: Buffer,
  contentType: string,
): StoredEvidenceFile {
  const relativePath = `${scanId}/${fileName}`.replaceAll('\\', '/');
  const absolutePath = resolve(getEvidenceDir(), relativePath);
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, contents);

  return {
    relativePath,
    sha256: createHash('sha256').update(contents).digest('hex'),
    byteSize: contents.byteLength,
    contentType,
  };
}
