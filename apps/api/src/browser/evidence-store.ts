import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getEvidenceDir } from '../database/storage-paths.js';
import { redactSecrets, redactValue } from '../security/redact.js';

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
  const redacted = redactContents(contents, contentType);
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, redacted);

  return {
    relativePath,
    sha256: createHash('sha256').update(redacted).digest('hex'),
    byteSize: redacted.byteLength,
    contentType,
  };
}

// Every new text evidence file passes through here, so no scan stage can skip redaction.
function redactContents(contents: Buffer, contentType: string): Buffer {
  if (contentType.startsWith('application/json')) {
    const text = contents.toString('utf8');
    try {
      return Buffer.from(JSON.stringify(redactValue(JSON.parse(text) as unknown)), 'utf8');
    } catch {
      return Buffer.from(redactSecrets(text), 'utf8');
    }
  }
  return contentType.startsWith('text/') ? Buffer.from(redactSecrets(contents.toString('utf8')), 'utf8') : contents;
}
