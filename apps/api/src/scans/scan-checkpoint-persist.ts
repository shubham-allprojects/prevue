import type { PrismaService } from '../prisma/prisma.service.js';
import {
  completedPagesFor,
  readCheckpoint,
  withCompletedPage,
  writeCheckpoint,
  type AiExplorationCheckpoint,
} from './scan-orchestration.js';

export async function readCompletedPageSet(
  prisma: PrismaService,
  scanId: string,
  stage: string,
): Promise<Set<string>> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  return new Set(completedPagesFor(scan?.configSnapshot ?? '', stage));
}

export async function persistCompletedPage(
  prisma: PrismaService,
  scanId: string,
  stage: string,
  url: string,
): Promise<void> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  if (scan === null) {
    return;
  }
  await prisma.scan.update({
    where: { id: scanId },
    data: {
      configSnapshot: writeCheckpoint(scan.configSnapshot, {
        completedPages: withCompletedPage(scan.configSnapshot, stage, url),
        lastCheckpoint: `${stage}:${url}`,
      }),
    },
  });
}

export async function persistAiExploration(
  prisma: PrismaService,
  scanId: string,
  exploration: AiExplorationCheckpoint,
): Promise<void> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  if (scan === null) {
    return;
  }
  await prisma.scan.update({
    where: { id: scanId },
    data: {
      configSnapshot: writeCheckpoint(scan.configSnapshot, {
        aiExploration: exploration,
        lastCheckpoint: exploration.currentPlan ?? 'ai_explore',
      }),
    },
  });
}

export async function readAiExplorationCheckpoint(
  prisma: PrismaService,
  scanId: string,
): Promise<AiExplorationCheckpoint | null> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  return readCheckpoint(scan?.configSnapshot ?? '').aiExploration;
}
