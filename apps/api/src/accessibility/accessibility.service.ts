import { Injectable } from '@nestjs/common';
import type { Page } from 'playwright';
import {
  normalizeAndValidateTargetUrl,
  registeredTrafficOrigins,
} from '../applications/target-url.js';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { readScanBrowser } from '../browser/scan-browser.js';
import { browserEvidenceName, createTestResult } from '../scans/test-result-store.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { persistCompletedPage, readCompletedPageSet } from '../scans/scan-checkpoint-persist.js';
import { ScanControl } from '../scans/scan-control.js';
import { shouldRethrowTransientFailure } from '../scans/scan-retry.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { AccessibilityCancelledError, AccessibilityTimeoutError } from './accessibility.errors.js';
import { runAxeAudit, severityFromImpact, type AxeViolationResult } from './axe-runner.js';

@Injectable()
export class AccessibilityTestingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly session: PlaywrightSession,
    private readonly scanControl: ScanControl,
  ) {}

  isBrowserOpen(): boolean {
    return this.session.isOpen();
  }

  async cancel(): Promise<void> {
    await this.session.cancel();
  }

  async execute(
    scanId: string,
    origin: string,
    limits: DiscoveryLimits,
    onProgress?: (completed: number, total: number) => Promise<void>,
  ): Promise<void> {
    const startedAt = Date.now();
    const routes = await this.prisma.discoveredRoute.findMany({
      where: { scanId },
      orderBy: { createdAt: 'asc' },
    });

    this.scanControl.throwIfCancelled();
    const page = await this.session.open(origin, {
      allowedOrigins: await this.allowedOriginsForScan(scanId, origin),
      browser: readScanBrowser(
        (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '',
      ),
    });
    this.scanControl.throwIfCancelled();
    const total = Math.max(routes.length, 1);
    let completed = 0;

    try {
      const browser = readScanBrowser(
        (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '',
      );
      const completedUrls = await readCompletedPageSet(
        this.prisma,
        scanId,
        `accessibility:${browser}`,
      );
      for (const route of routes) {
        this.assertActive(startedAt, limits.executionTimeoutMs);
        if (completedUrls.has(route.url)) {
          completed += 1;
          if (onProgress) {
            await onProgress(completed, total);
          }
          continue;
        }
        await this.auditRoute(scanId, page, route.url, origin, limits);
        await persistCompletedPage(this.prisma, scanId, `accessibility:${browser}`, route.url);
        completed += 1;
        if (onProgress) {
          await onProgress(completed, total);
        }
      }
    } finally {
      await this.session.close();
    }
  }

  private async auditRoute(
    scanId: string,
    page: Page,
    routeUrl: string,
    origin: string,
    limits: DiscoveryLimits,
  ): Promise<void> {
    try {
      await page.goto(routeUrl, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      const finalUrl = await normalizeAndValidateTargetUrl(page.url());
      if (new URL(finalUrl).origin !== origin) {
        await this.recordResult(scanId, 'a11y.audit', routeUrl, 'untested');
        return;
      }

      const results = await runAxeAudit(page);
      if (results.violations.length === 0) {
        await this.recordResult(scanId, 'a11y.audit', routeUrl, 'pass');
      } else {
        await this.recordResult(scanId, 'a11y.audit', routeUrl, 'fail');
        const screenshotPath = await this.persistScreenshot(scanId, page, routeUrl);
        for (const violation of results.violations) {
          await this.recordViolation(scanId, routeUrl, violation, screenshotPath, 'fail');
        }
      }

      for (const incomplete of results.incomplete) {
        await this.recordViolation(scanId, routeUrl, incomplete, null, 'potential_issue');
      }
    } catch (error) {
      if (this.session.isCancelled() || this.scanControl.isCancelled()) {
        throw new AccessibilityCancelledError();
      }
      if (shouldRethrowTransientFailure(error)) {
        throw error;
      }
      await this.recordResult(scanId, 'a11y.audit', routeUrl, 'error');
    }
  }

  private async recordViolation(
    scanId: string,
    routeUrl: string,
    violation: AxeViolationResult,
    screenshotPath: string | null,
    outcome: 'fail' | 'potential_issue',
  ): Promise<void> {
    const nodes =
      violation.nodes.length > 0
        ? violation.nodes
        : [{ html: '', target: ['html'], failureSummary: null }];
    for (const node of nodes) {
      const selector = node.target.join(' ') || 'html';
      const target = `${routeUrl}#${selector}`;
      const checkId = `a11y.${violation.id}`;
      await this.recordResult(scanId, checkId, target, outcome);

      const payload = {
        routeUrl,
        ruleId: violation.id,
        impact: violation.impact,
        severity: severityFromImpact(violation.impact),
        standards: violation.tags.filter((tag) => tag.startsWith('wcag') || tag.startsWith('cat.')),
        tags: violation.tags,
        help: violation.help,
        helpUrl: violation.helpUrl,
        description: violation.description,
        selector,
        html: node.html.slice(0, 2000),
        failureSummary: node.failureSummary,
        screenshotPath,
        complianceClaim:
          'Automated accessibility checks do not establish complete WCAG compliance.',
      };
      const evidenceId = await this.persistJson(
        scanId,
        `a11y-${violation.id}-${routeUrl}-${selector}`,
        payload,
      );

      if (outcome !== 'fail') {
        continue;
      }

      const fingerprint = `${checkId}:${target}`;
      try {
        const finding = await this.prisma.finding.create({
          data: {
            scanId,
            fingerprint,
            classification: 'confirmed_defect',
            module: 'accessibility',
            severity: severityFromImpact(violation.impact),
            title: `Automated accessibility rule ${violation.id} failed on ${routeUrl}.`,
            status: 'open',
          },
        });
        if (evidenceId !== null) {
          await this.prisma.evidence.update({
            where: { id: evidenceId },
            data: { findingId: finding.id },
          });
        }
        if (screenshotPath !== null) {
          const screenshot = await this.prisma.evidence.findUnique({
            where: { scanId_relativePath: { scanId, relativePath: screenshotPath } },
          });
          if (screenshot !== null && screenshot.findingId === null) {
            await this.prisma.evidence.update({
              where: { id: screenshot.id },
              data: { findingId: finding.id },
            });
          }
        }
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
        const existing = await this.prisma.finding.findUnique({
          where: { scanId_fingerprint: { scanId, fingerprint } },
        });
        if (existing !== null) {
          if (evidenceId !== null) {
            await this.prisma.evidence.updateMany({
              where: { id: evidenceId, findingId: null },
              data: { findingId: existing.id },
            });
          }
          if (screenshotPath !== null) {
            await this.prisma.evidence.updateMany({
              where: { scanId, relativePath: screenshotPath, findingId: null },
              data: { findingId: existing.id },
            });
          }
        }
      }
    }
  }

  private async persistScreenshot(
    scanId: string,
    page: Page,
    routeUrl: string,
  ): Promise<string | null> {
    const image = await takeRedactedScreenshot(page).catch(() => null);
    if (image === null) {
      return null;
    }
    const stored = await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'screenshot',
      fileName: `${browserEvidenceName(
        readScanBrowser(
          (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '',
        ),
        `a11y-${routeUrl.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 70)}`,
      )}.png`,
      contents: image,
      contentType: 'image/png',
    });
    return stored.relativePath;
  }

  private async persistJson(
    scanId: string,
    name: string,
    payload: unknown,
  ): Promise<string | null> {
    const stored = await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'snapshot',
      fileName: `${browserEvidenceName(
        readScanBrowser(
          (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '',
        ),
        name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 70),
      )}.json`,
      contents: Buffer.from(JSON.stringify(payload), 'utf8'),
      contentType: 'application/json',
    });
    return stored.id;
  }

  private async recordResult(
    scanId: string,
    checkId: string,
    target: string,
    outcome: 'pass' | 'fail' | 'error' | 'potential_issue' | 'untested',
  ): Promise<void> {
    await createTestResult(this.prisma, { scanId, checkId, target, outcome });
  }

  private async allowedOriginsForScan(scanId: string, origin: string): Promise<string[]> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: { targetApplication: true },
    });
    return registeredTrafficOrigins(origin, scan?.targetApplication.apiBaseUrl ?? null);
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.session.isCancelled() || this.scanControl.isCancelled()) {
      throw new AccessibilityCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new AccessibilityTimeoutError();
    }
  }
}
