import type { Logger } from '@nestjs/common';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEvidenceDir, getEvidenceQuarantineDir, isInside } from '../database/storage-paths.js';

export function deleteScanEvidenceFiles(
  logger: Logger,
  scanId: string,
  relativePaths: string[],
): void {
  const evidenceDir = getEvidenceDir();
  const scanDir = resolve(evidenceDir, scanId);
  if (isInside(evidenceDir, scanDir) && existsSync(scanDir)) {
    try {
      rmSync(scanDir, { recursive: true, force: true });
    } catch (error) {
      logger.error(
        `Failed to delete evidence directory for scan ${scanId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  for (const relativePath of relativePaths) {
    const normalized = relativePath.replaceAll('\\', '/');
    if (!normalized.startsWith(`${scanId}/`)) {
      logger.error(
        `Skipped evidence path ${relativePath} because it does not belong to scan ${scanId}.`,
      );
      continue;
    }
    const absolutePath = resolve(evidenceDir, normalized);
    if (!isInside(evidenceDir, absolutePath) || !existsSync(absolutePath)) {
      continue;
    }
    try {
      rmSync(absolutePath, { force: true });
    } catch (error) {
      logger.error(
        `Failed to delete evidence file ${relativePath}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}

export async function quarantineOrphanEvidenceDirectories(
  logger: Logger,
  loadScanIds: () => Promise<Set<string>>,
): Promise<void> {
  const evidenceDir = getEvidenceDir();
  if (!existsSync(evidenceDir)) {
    return;
  }

  // Folders are listed before scan IDs, so a scan that starts in between is not mistaken for an orphan.
  const entries = readdirSync(evidenceDir, { withFileTypes: true }).filter((entry) =>
    entry.isDirectory(),
  );
  const scanIds = await loadScanIds();
  const batchDir = resolve(
    getEvidenceQuarantineDir(),
    new Date().toISOString().replace(/[:.]/g, '-'),
  );
  for (const entry of entries) {
    if (scanIds.has(entry.name)) {
      continue;
    }
    const orphanDir = resolve(evidenceDir, entry.name);
    if (!isInside(evidenceDir, orphanDir)) {
      continue;
    }
    try {
      mkdirSync(batchDir, { recursive: true });
      renameSync(orphanDir, resolve(batchDir, entry.name));
      logger.warn(`Moved unmatched evidence folder ${entry.name} to quarantine for review.`);
    } catch (error) {
      logger.error(
        `Failed to quarantine unmatched evidence folder ${entry.name}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
