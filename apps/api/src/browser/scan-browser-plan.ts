import type { PrismaService } from '../prisma/prisma.service.js';
import { detectLaunchableBrowsers } from './browser-availability.js';
import {
  emptyBrowserPlan,
  readScanBrowserPlan,
  writeBrowserPlan,
  type ScanBrowser,
  type ScanBrowserPlan,
} from './scan-browser.js';

export async function persistBrowserPlan(
  prisma: PrismaService,
  scanId: string,
  plan: ScanBrowserPlan,
): Promise<void> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  if (scan === null) {
    return;
  }
  await prisma.scan.update({
    where: { id: scanId },
    data: { configSnapshot: writeBrowserPlan(scan.configSnapshot, plan) },
  });
}

export async function detectAndStoreBrowserPlan(
  prisma: PrismaService,
  scanId: string,
): Promise<ScanBrowserPlan> {
  const existing = await prisma.scan.findUnique({ where: { id: scanId } });
  const stored = readScanBrowserPlan(existing?.configSnapshot ?? '');
  if (stored !== null && stored.available.length + stored.unavailable.length > 0) {
    return stored;
  }

  const detected = await detectLaunchableBrowsers();
  const plan: ScanBrowserPlan = {
    ...emptyBrowserPlan(),
    detected: detected.map((item) => item.browser),
    available: detected.filter((item) => item.available).map((item) => item.browser),
    unavailable: detected
      .filter((item) => !item.available)
      .map((item) => ({
        browser: item.browser,
        reason: item.reason ?? `${item.browser} could not be launched.`,
      })),
    current: detected.find((item) => item.available)?.browser ?? null,
  };
  await persistBrowserPlan(prisma, scanId, plan);
  return plan;
}

export async function setActiveScanBrowser(
  prisma: PrismaService,
  scanId: string,
  browser: ScanBrowser | null,
): Promise<ScanBrowserPlan> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  const plan = readScanBrowserPlan(scan?.configSnapshot ?? '') ?? emptyBrowserPlan();
  const next = { ...plan, current: browser };
  await persistBrowserPlan(prisma, scanId, next);
  return next;
}

export async function markBrowserExecuted(
  prisma: PrismaService,
  scanId: string,
  browser: ScanBrowser,
): Promise<void> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  const plan = readScanBrowserPlan(scan?.configSnapshot ?? '') ?? emptyBrowserPlan();
  if (!plan.executed.includes(browser)) {
    plan.executed = [...plan.executed, browser];
  }
  plan.failed = plan.failed.filter((item) => item.browser !== browser);
  await persistBrowserPlan(prisma, scanId, plan);
}

export async function markBrowserFailed(
  prisma: PrismaService,
  scanId: string,
  browser: ScanBrowser,
  reason: string,
): Promise<void> {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  const plan = readScanBrowserPlan(scan?.configSnapshot ?? '') ?? emptyBrowserPlan();
  plan.failed = [...plan.failed.filter((item) => item.browser !== browser), { browser, reason }];
  plan.executed = plan.executed.filter((item) => item !== browser);
  await persistBrowserPlan(prisma, scanId, plan);
}
