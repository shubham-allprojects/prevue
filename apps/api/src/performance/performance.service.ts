import { Injectable } from '@nestjs/common';
import { createServer } from 'node:net';
import type { Page } from 'playwright';
import {
  normalizeAndValidateTargetUrl,
  registeredTrafficOrigins,
} from '../applications/target-url.js';
import { persistEvidenceFile } from '../browser/evidence-store.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { readScanBrowser, readScanBrowserPlan, type ScanBrowser } from '../browser/scan-browser.js';
import { setActiveScanBrowser } from '../browser/scan-browser-plan.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { persistCompletedPage, readCompletedPageSet } from '../scans/scan-checkpoint-persist.js';
import { browserEvidenceName, createTestResult } from '../scans/test-result-store.js';
import { ScanControl } from '../scans/scan-control.js';
import { shouldRethrowTransientFailure } from '../scans/scan-retry.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { runLighthouseAudit } from './lighthouse-runner.js';
import {
  collectNativePerformance,
  compareNativePerformance,
  emptyPerformanceSummary,
  nativeThresholds,
  readPerformanceSummary,
  writePerformanceSummary,
  type NativePerformanceResult,
  type ScanPerformanceSummary,
} from './native-metrics.js';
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
      const snapshot =
        (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '';
      const plan = readScanBrowserPlan(snapshot);
      const available = plan?.available ?? [readScanBrowser(snapshot)];
      const summary = readPerformanceSummary(snapshot) ?? emptyPerformanceSummary();
      const nativeResults: NativePerformanceResult[] = [];
      const total = Math.max(routes.length * Math.max(available.length, 1), 1);
      let completed = 0;

      for (const browser of available) {
        this.assertActive(startedAt, limits.executionTimeoutMs);
        await setActiveScanBrowser(this.prisma, scanId, browser);
        const browserSummary = {
          browser,
          lighthouse: browser === 'chromium',
          native: true,
          routes: [] as ScanPerformanceSummary['browsers'][number]['routes'],
        };

        let page: Page;
        let port: number | null = null;
        try {
          if (browser === 'chromium') {
            port = await allocateDebuggingPort();
          }
          page = await this.session.open(origin, {
            ...(port === null ? {} : { remoteDebuggingPort: port }),
            allowedOrigins: await this.allowedOriginsForScan(scanId, origin),
            browser,
          });
        } catch (error) {
          if (this.cancelled || this.session.isCancelled() || this.scanControl.isCancelled()) {
            throw new PerformanceCancelledError();
          }
          for (const route of routes) {
            await this.recordResult(scanId, 'perf.audit', route.url, 'error', browser);
          }
          summary.browsers = [
            ...summary.browsers.filter((item) => item.browser !== browser),
            browserSummary,
          ];
          completed += routes.length;
          if (onProgress) {
            await onProgress(completed, total);
          }
          continue;
        }

        try {
          const completedUrls = await readCompletedPageSet(
            this.prisma,
            scanId,
            `performance:${browser}`,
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
            const native =
              browser === 'chromium' && port !== null
                ? await this.auditChromiumRoute(
                    scanId,
                    page,
                    route.url,
                    origin,
                    limits,
                    port,
                  )
                : await this.auditNativeRoute(scanId, page, route.url, origin, limits, browser);
            if (native !== null) {
              nativeResults.push(native);
              browserSummary.routes.push({
                url: native.routeUrl,
                metrics: native.metrics,
                slowResources: native.slowResources,
              });
            }
            await persistCompletedPage(this.prisma, scanId, `performance:${browser}`, route.url);
            completed += 1;
            if (onProgress) {
              await onProgress(completed, total);
            }
          }
        } finally {
          await this.session.close();
        }

        summary.browsers = [
          ...summary.browsers.filter((item) => item.browser !== browser),
          browserSummary,
        ];
      }

      summary.differences = compareNativePerformance(nativeResults);
      await this.recordDifferences(scanId, summary);
      await this.persistSummary(scanId, summary);
      await setActiveScanBrowser(this.prisma, scanId, null);
    });
  }

  private async auditChromiumRoute(
    scanId: string,
    page: Page,
    routeUrl: string,
    origin: string,
    limits: DiscoveryLimits,
    port: number,
  ): Promise<NativePerformanceResult | null> {
    try {
      const normalized = await normalizeAndValidateTargetUrl(routeUrl);
      if (new URL(normalized).origin !== origin) {
        await this.recordResult(scanId, 'perf.audit', routeUrl, 'untested', 'chromium');
        return null;
      }

      const lighthouseResult = await runLighthouseAudit(
        normalized,
        port,
        limits.navigationTimeoutMs,
      );
      const cdpMetrics = await this.collectCdpMetrics(page, normalized, limits.navigationTimeoutMs);
      const native = await collectNativePerformance(page, 'chromium', normalized);
      const metrics = mergeMetrics(lighthouseResult.metrics, cdpMetrics);
      const thresholds = evaluateThresholds(metrics);
      const failed = thresholds.some((item) => item.outcome === 'fail');

      await this.recordResult(scanId, 'perf.audit', routeUrl, failed ? 'fail' : 'pass', 'chromium');

      const screenshotPath = failed ? await this.persistScreenshot(scanId, page, routeUrl) : null;
      const payload = {
        routeUrl: normalized,
        browser: 'chromium',
        measurementType: 'laboratory',
        source: 'lighthouse',
        disclaimer: LAB_DISCLAIMER,
        performanceScore: lighthouseResult.performanceScore,
        metrics,
        thresholds,
        audits: lighthouseResult.audits,
        cdpMetrics,
        runtimeError: lighthouseResult.runtimeError,
        screenshotPath,
      };
      const evidenceId = await this.persistJson(scanId, `perf-${routeUrl}`, payload, 'chromium', false);
      await this.persistJson(
        scanId,
        `perf-native-${routeUrl}`,
        { ...native, source: 'browser-native' },
        'chromium',
      );

      for (const threshold of thresholds) {
        await this.recordResult(scanId, threshold.checkId, routeUrl, threshold.outcome, 'chromium');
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
      await this.recordSlowResources(scanId, native, evidenceId, screenshotPath);
      return native;
    } catch (error) {
      if (this.cancelled || this.session.isCancelled() || this.scanControl.isCancelled()) {
        throw new PerformanceCancelledError();
      }
      if (shouldRethrowTransientFailure(error)) {
        throw error;
      }
      await this.recordResult(scanId, 'perf.audit', routeUrl, 'error', 'chromium');
      return null;
    }
  }

  private async auditNativeRoute(
    scanId: string,
    page: Page,
    routeUrl: string,
    origin: string,
    limits: DiscoveryLimits,
    browser: ScanBrowser,
  ): Promise<NativePerformanceResult | null> {
    try {
      const normalized = await normalizeAndValidateTargetUrl(routeUrl);
      if (new URL(normalized).origin !== origin) {
        await this.recordResult(scanId, 'perf.audit', routeUrl, 'untested', browser);
        return null;
      }

      await page.goto(normalized, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      const native = await collectNativePerformance(page, browser, normalized);
      const thresholds = nativeThresholds(native);
      const failed =
        thresholds.some((item) => item.outcome === 'fail') || native.slowResources.length > 0;
      await this.recordResult(scanId, 'perf.audit', routeUrl, failed ? 'fail' : 'pass', browser);
      await this.recordResult(scanId, 'perf.score', routeUrl, 'untested', browser);
      await this.recordResult(scanId, 'perf.tbt', routeUrl, 'untested', browser);
      await this.recordResult(scanId, 'perf.inp', routeUrl, 'untested', browser);

      const screenshotPath = failed ? await this.persistScreenshot(scanId, page, routeUrl) : null;
      const evidenceId = await this.persistJson(
        scanId,
        `perf-native-${routeUrl}`,
        { ...native, source: 'browser-native' },
        browser,
      );

      for (const threshold of thresholds) {
        const target =
          threshold.checkId === 'perf.long_task' ? `${routeUrl}#perf.long_task` : routeUrl;
        await this.recordResult(scanId, threshold.checkId, target, threshold.outcome, browser);
        if (threshold.outcome !== 'fail') {
          continue;
        }
        await this.recordFinding(
          scanId,
          {
            checkId: threshold.checkId,
            metricId: threshold.metricId,
            outcome: 'fail',
            severity: threshold.severity,
            threshold: 0,
            comparison: 'max',
          },
          target,
          evidenceId,
          screenshotPath,
          `${threshold.observation} This is a browser-native laboratory measurement, not a Lighthouse result.`,
        );
      }
      await this.recordSlowResources(scanId, native, evidenceId, screenshotPath);
      return native;
    } catch (error) {
      if (this.cancelled || this.session.isCancelled() || this.scanControl.isCancelled()) {
        throw new PerformanceCancelledError();
      }
      if (shouldRethrowTransientFailure(error)) {
        throw error;
      }
      await this.recordResult(scanId, 'perf.audit', routeUrl, 'error', browser);
      return null;
    }
  }

  private async recordSlowResources(
    scanId: string,
    native: NativePerformanceResult,
    evidenceId: string | null,
    screenshotPath: string | null,
  ): Promise<void> {
    if (native.slowResources.length === 0) {
      await this.recordResult(scanId, 'perf.slow_resource', native.routeUrl, 'pass', native.browser);
      return;
    }
    await this.recordResult(scanId, 'perf.slow_resource', native.routeUrl, 'fail', native.browser);
    const slowest = native.slowResources[0];
    await this.recordFinding(
      scanId,
      {
        checkId: 'perf.slow_resource',
        metricId: 'slow-resource',
        outcome: 'fail',
        severity: slowest && slowest.durationMs >= 3000 ? 'high' : 'medium',
        threshold: 1500,
        comparison: 'max',
      },
      native.routeUrl,
      evidenceId,
      screenshotPath,
      `${native.browser} loaded ${native.slowResources.length} resource(s) slower than 1500ms on ${native.routeUrl}. Slowest: ${slowest?.name ?? 'unknown'} (${slowest?.durationMs ?? 0}ms).`,
    );
  }

  private async recordDifferences(
    scanId: string,
    summary: ScanPerformanceSummary,
  ): Promise<void> {
    for (const difference of summary.differences) {
      for (const value of difference.values) {
        await this.recordResult(
          scanId,
          'perf.browser_difference',
          `${difference.routeUrl}#${difference.metricId}`,
          'potential_issue',
          value.browser,
        );
      }
      const values = difference.values
        .map((item) => `${item.browser}: ${Math.round(item.value * 1000) / 1000}${difference.unit === 'ms' ? 'ms' : ''}`)
        .join('; ');
      const evidenceId = await this.persistJson(
        scanId,
        `perf-compare-${difference.metricId}-${difference.routeUrl}`,
        {
          checkId: 'perf.browser_difference',
          target: `${difference.routeUrl}#${difference.metricId}`,
          routeUrl: difference.routeUrl,
          observation: `Browsers reported different ${difference.metricId} values on ${difference.routeUrl}. ${values}. Only metrics measured in each browser were compared.`,
          steps: [
            `Open ${difference.routeUrl}`,
            'Compare the recorded browser-native performance measurements.',
          ],
          difference,
        },
        difference.values[0]?.browser ?? 'chromium',
      );
      await this.recordFinding(
        scanId,
        {
          checkId: 'perf.browser_difference',
          metricId: difference.metricId,
          outcome: 'fail',
          severity: 'medium',
          threshold: 0,
          comparison: 'max',
        },
        `${difference.routeUrl}#${difference.metricId}`,
        evidenceId,
        null,
        `Browsers reported different ${difference.metricId} values on ${difference.routeUrl}. ${values}.`,
        'potential_issue',
      );
    }
  }

  private async persistSummary(scanId: string, summary: ScanPerformanceSummary): Promise<void> {
    const scan = await this.prisma.scan.findUnique({ where: { id: scanId } });
    if (scan === null) {
      return;
    }
    await this.prisma.scan.update({
      where: { id: scanId },
      data: { configSnapshot: writePerformanceSummary(scan.configSnapshot, summary) },
    });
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
    title?: string,
    classification: 'confirmed_defect' | 'potential_issue' = 'confirmed_defect',
  ): Promise<void> {
    const fingerprint = `${threshold.checkId}:${routeUrl}`;
    try {
      const finding = await this.prisma.finding.create({
        data: {
          scanId,
          fingerprint,
          classification,
          module: 'performance',
          severity: threshold.severity === 'informational' ? 'medium' : threshold.severity,
          title:
            title ??
            `Laboratory ${threshold.checkId} exceeded the configured threshold on ${routeUrl}.`,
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
      await this.recordResult(scanId, checkId, routeUrl, 'fail', 'chromium');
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
    const browser = readScanBrowser(
      (await this.prisma.scan.findUnique({ where: { id: scanId } }))?.configSnapshot ?? '',
    );
    const stored = await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'screenshot',
      fileName: `${browserEvidenceName(
        browser,
        `perf-${routeUrl.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 70)}`,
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
    browser: ScanBrowser,
    prefixBrowser = true,
  ): Promise<string | null> {
    const safeName = name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 70);
    const stored = await persistEvidenceFile(this.prisma, {
      scanId,
      type: 'snapshot',
      fileName: `${prefixBrowser ? browserEvidenceName(browser, safeName) : safeName}.json`,
      contents: Buffer.from(JSON.stringify(payload), 'utf8'),
      contentType: 'application/json',
    });
    return stored.id;
  }

  private async recordResult(
    scanId: string,
    checkId: string,
    target: string,
    outcome: 'pass' | 'fail' | 'error' | 'untested' | 'potential_issue',
    browser?: ScanBrowser,
  ): Promise<void> {
    await createTestResult(this.prisma, { scanId, checkId, target, outcome, browser });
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
