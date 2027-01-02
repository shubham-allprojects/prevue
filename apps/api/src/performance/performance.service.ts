import { Injectable } from '@nestjs/common';
import { createServer } from 'node:net';
import type { Page } from 'playwright';
import {
  normalizeAndValidateTargetUrl,
  registeredTrafficOrigins,
} from '../applications/target-url.js';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { readScanBrowser } from '../browser/scan-browser.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { persistCompletedPage, readCompletedPageSet } from '../scans/scan-checkpoint-persist.js';
import { ScanControl } from '../scans/scan-control.js';
import { shouldRethrowTransientFailure } from '../scans/scan-retry.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { runLighthouseAudit } from './lighthouse-runner.js';
import { PerformanceCancelledError, PerformanceTimeoutError } from './performance.errors.js';
import { lighthouseSessionLock } from './session-lock.js';
import { evaluateThresholds, metric, type MetricValue } from './thresholds.js';

const LAB_DISCLAIMER =
  'These values are laboratory measurements from Lighthouse and Chrome DevTools Protocol. They are not real-user performance.';

@Injectable()
export class PerformanceTestingService {
  private cancelled = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly session: PlaywrightSession,
    private readonly scanControl: ScanControl,
  ) {}

  isBrowserOpen(): boolean {
    return this.session.isOpen();
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.session.cancel();
  }

  async execute(
    scanId: string,
    origin: string,
    limits: DiscoveryLimits,
    onProgress?: (completed: number, total: number) => Promise<void>,
  ): Promise<void> {
    this.cancelled = this.scanControl.isCancelled();
    const startedAt = Date.now();
    await lighthouseSessionLock.runExclusive(async () => {
      this.scanControl.throwIfCancelled();
      const routes = await this.prisma.discoveredRoute.findMany({
        where: { scanId },
        orderBy: { createdAt: 'asc' },
      });
      const browser = readScanBrowser(
        (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '',
      );
      if (browser !== 'chromium') {
        await this.recordResult(scanId, 'perf.audit', origin, 'untested');
        return;
      }
      const port = await allocateDebuggingPort();
      const page = await this.session.open(origin, {
        remoteDebuggingPort: port,
        allowedOrigins: await this.allowedOriginsForScan(scanId, origin),
        browser,
      });
      this.scanControl.throwIfCancelled();
      const total = Math.max(routes.length, 1);
      let completed = 0;

      try {
        const completedUrls = await readCompletedPageSet(this.prisma, scanId, 'performance');
        for (const route of routes) {
          this.assertActive(startedAt, limits.executionTimeoutMs);
          if (completedUrls.has(route.url)) {
            completed += 1;
            if (onProgress) {
              await onProgress(completed, total);
            }
            continue;
          }
          await this.auditRoute(scanId, page, route.url, origin, limits, port);
          await persistCompletedPage(this.prisma, scanId, 'performance', route.url);
          completed += 1;
          if (onProgress) {
            await onProgress(completed, total);
          }
        }
      } finally {
        await this.session.close();
      }
    });
  }

  private async auditRoute(
    scanId: string,
    page: Page,
    routeUrl: string,
    origin: string,
    limits: DiscoveryLimits,
    port: number,
  ): Promise<void> {
    try {
      const normalized = await normalizeAndValidateTargetUrl(routeUrl);
      if (new URL(normalized).origin !== origin) {
        await this.recordResult(scanId, 'perf.audit', routeUrl, 'untested');
        return;
      }

      const lighthouseResult = await runLighthouseAudit(
        normalized,
        port,
        limits.navigationTimeoutMs,
      );
      const cdpMetrics = await this.collectCdpMetrics(page, normalized, limits.navigationTimeoutMs);
      const metrics = mergeMetrics(lighthouseResult.metrics, cdpMetrics);
      const thresholds = evaluateThresholds(metrics);
      const failed = thresholds.some((item) => item.outcome === 'fail');

      await this.recordResult(scanId, 'perf.audit', routeUrl, failed ? 'fail' : 'pass');

      const screenshotPath = failed ? await this.persistScreenshot(scanId, page, routeUrl) : null;
      const payload = {
        routeUrl: normalized,
        measurementType: 'laboratory',
        disclaimer: LAB_DISCLAIMER,
        performanceScore: lighthouseResult.performanceScore,
        metrics,
        thresholds,
        audits: lighthouseResult.audits,
        cdpMetrics,
        runtimeError: lighthouseResult.runtimeError,
        screenshotPath,
      };
      const evidenceId = await this.persistJson(scanId, `perf-${routeUrl}`, payload);

      for (const threshold of thresholds) {
        await this.recordResult(scanId, threshold.checkId, routeUrl, threshold.outcome);
        if (threshold.outcome !== 'fail') {
          continue;
        }
        await this.recordFinding(scanId, threshold, routeUrl, evidenceId, screenshotPath);
      }
      await this.recordLighthouseAudits(
        scanId,
        routeUrl,
        lighthouseResult.audits,
        evidenceId,
        screenshotPath,
      );
    } catch (error) {
      if (this.cancelled || this.session.isCancelled() || this.scanControl.isCancelled()) {
        throw new PerformanceCancelledError();
      }
      if (shouldRethrowTransientFailure(error)) {
        throw error;
      }
      await this.recordResult(scanId, 'perf.audit', routeUrl, 'error');
    }
  }

  private async collectCdpMetrics(
    page: Page,
    url: string,
    navigationTimeoutMs: number,
  ): Promise<MetricValue[]> {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
      const client = await page.context().newCDPSession(page);
      await client.send('Performance.enable');
      const response = await client.send('Performance.getMetrics');
      await client.detach().catch(() => undefined);
      const values = new Map(response.metrics.map((item) => [item.name, item.value]));
      return [
        metric('cdp-js-heap-used', values.get('JSHeapUsedSize') ?? null, 'bytes'),
        metric('cdp-documents', values.get('Documents') ?? null, 'count'),
        metric('cdp-nodes', values.get('Nodes') ?? null, 'count'),
        metric('cdp-layout-duration', values.get('LayoutDuration') ?? null, 'seconds'),
      ];
    } catch {
      return [
        metric('cdp-js-heap-used', null, 'bytes'),
        metric('cdp-documents', null, 'count'),
        metric('cdp-nodes', null, 'count'),
        metric('cdp-layout-duration', null, 'seconds'),
      ];
    }
  }

  private async recordFinding(
    scanId: string,
    threshold: ReturnType<typeof evaluateThresholds>[number],
    routeUrl: string,
    evidenceId: string | null,
    screenshotPath: string | null,
  ): Promise<void> {
    const fingerprint = `${threshold.checkId}:${routeUrl}`;
    try {
      const finding = await this.prisma.finding.create({
        data: {
          scanId,
          fingerprint,
          classification: 'confirmed_defect',
          module: 'performance',
          severity: threshold.severity === 'informational' ? 'medium' : threshold.severity,
          title: `Laboratory ${threshold.checkId} exceeded the configured threshold on ${routeUrl}.`,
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
    }
  }

  private async recordLighthouseAudits(
    scanId: string,
    routeUrl: string,
    audits: Array<{ id: string; title: string; score: number | null; displayValue: string | null }>,
    evidenceId: string | null,
    screenshotPath: string | null,
  ): Promise<void> {
    const mapped: Record<string, string> = {
      'unused-javascript': 'perf.unused_javascript',
      'render-blocking-resources': 'perf.render_blocking',
      'uses-optimized-images': 'perf.unoptimized_images',
      'uses-responsive-images': 'perf.unoptimized_images',
      'uses-long-cache-ttl': 'perf.cache',
      'offscreen-images': 'perf.unoptimized_images',
    };
    const seen = new Set<string>();
    for (const audit of audits) {
      const checkId = mapped[audit.id];
      if (checkId === undefined || audit.score !== 0 || seen.has(checkId)) {
        continue;
      }
      seen.add(checkId);
      await this.recordResult(scanId, checkId, routeUrl, 'fail');
      await this.recordFinding(
        scanId,
        {
          checkId,
          metricId: audit.id,
          outcome: 'fail',
          severity: 'medium',
          threshold: 0,
          comparison: 'max',
        },
        routeUrl,
        evidenceId,
        screenshotPath,
      );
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
      fileName: `perf-${routeUrl.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.png`,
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
      fileName: `${name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.json`,
      contents: Buffer.from(JSON.stringify(payload), 'utf8'),
      contentType: 'application/json',
    });
    return stored.id;
  }

  private async recordResult(
    scanId: string,
    checkId: string,
    target: string,
    outcome: 'pass' | 'fail' | 'error' | 'untested',
  ): Promise<void> {
    try {
      await this.prisma.testResult.create({
        data: { scanId, checkId, target, outcome },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  private async allowedOriginsForScan(scanId: string, origin: string): Promise<string[]> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: { targetApplication: true },
    });
    return registeredTrafficOrigins(origin, scan?.targetApplication.apiBaseUrl ?? null);
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.cancelled || this.session.isCancelled() || this.scanControl.isCancelled()) {
      throw new PerformanceCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new PerformanceTimeoutError();
    }
  }
}

function mergeMetrics(lighthouseMetrics: MetricValue[], cdpMetrics: MetricValue[]): MetricValue[] {
  return [...lighthouseMetrics, ...cdpMetrics];
}

async function allocateDebuggingPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Unable to allocate a Chromium debugging port.'));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on('error', reject);
  });
}
