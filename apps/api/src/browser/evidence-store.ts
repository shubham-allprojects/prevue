import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { getEvidenceDir, isInside } from '../database/storage-paths.js';
import { redactSecrets, redactValue } from '../security/redact.js';

export type StoredEvidenceFile = {
  relativePath: string;
  sha256: string;
  byteSize: number;
  contentType: string;
};

export type EvidenceWrite = {
  scanId: string;
  findingId?: string;
  type: 'screenshot' | 'console' | 'network' | 'snapshot' | 'api_exchange' | 'correlation';
  redacted?: boolean;
};

export function storeEvidenceFile(
  scanId: string,
  fileName: string,
  contents: Buffer,
  contentType: string,
): StoredEvidenceFile {
  const safeName = basename(fileName.replaceAll('\\', '/'));
  if (safeName === '' || safeName === '.' || safeName === '..') {
    throw new Error('Evidence file name is invalid.');
  }
  const relativePath = `${scanId}/${safeName}`;
  const evidenceDir = getEvidenceDir();
  const absolutePath = resolve(evidenceDir, relativePath);
  if (!isInside(evidenceDir, absolutePath)) {
    throw new Error('Evidence path must stay inside the evidence directory.');
  }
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

// Writes the file and the Evidence row together. If the row cannot be saved, the new file is removed.
export async function persistEvidenceFile(
  prisma: PrismaService,
  input: EvidenceWrite & {
    fileName: string;
    contents: Buffer;
    contentType: string;
  },
): Promise<StoredEvidenceFile & { id: string | null }> {
  const stored = storeEvidenceFile(input.scanId, input.fileName, input.contents, input.contentType);
  try {
    const created = await prisma.evidence.create({
      data: {
        scanId: input.scanId,
        findingId: input.findingId,
        type: input.type,
        relativePath: stored.relativePath,
        sha256: stored.sha256,
        byteSize: stored.byteSize,
        contentType: stored.contentType,
        redacted: input.redacted ?? true,
      },
    });
    return { ...stored, id: created.id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.evidence.findUnique({
        where: {
          scanId_relativePath: { scanId: input.scanId, relativePath: stored.relativePath },
        },
        select: { id: true },
      });
      return { ...stored, id: existing?.id ?? null };
    }
    removeEvidenceFile(stored.relativePath);
    throw error;
  }
}

export function removeEvidenceFile(relativePath: string): void {
  const evidenceDir = getEvidenceDir();
  const absolutePath = resolve(evidenceDir, relativePath);
  if (!isInside(evidenceDir, absolutePath)) {
    return;
  }
  rmSync(absolutePath, { force: true });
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
  return contentType.startsWith('text/')
    ? Buffer.from(redactSecrets(contents.toString('utf8')), 'utf8')
    : contents;
}
