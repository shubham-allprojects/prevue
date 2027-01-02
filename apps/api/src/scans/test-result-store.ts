import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { readScanBrowser, type ScanBrowser } from '../browser/scan-browser.js';

export async function createTestResult(
  prisma: PrismaService,
  data: {
    scanId: string;
    checkId: string;
    target: string;
    outcome: 'pass' | 'fail' | 'error' | 'skipped' | 'potential_issue' | 'untested';
    browser?: ScanBrowser;
  },
): Promise<void> {
  const browser = data.browser ?? (await activeScanBrowser(prisma, data.scanId));
  try {
    await prisma.testResult.create({
      data: {
        scanId: data.scanId,
        checkId: data.checkId,
        target: data.target,
        outcome: data.outcome,
        browser,
      },
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      throw error;
    }
  }
}

export async function activeScanBrowser(
  prisma: PrismaService,
  scanId: string,
): Promise<ScanBrowser> {
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    select: { configSnapshot: true },
  });
  return readScanBrowser(scan?.configSnapshot ?? '');
}

export function browserEvidenceName(browser: ScanBrowser, name: string): string {
  return `${browser}-${name}`;
}
