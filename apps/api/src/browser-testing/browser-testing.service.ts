import type { BrowserElementHost } from './browser-element-checks.js';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { ConsoleMessage, Page, Request, Response } from 'playwright';
import {
  normalizeAndValidateTargetUrl,
  registeredTrafficOrigins,
} from '../applications/target-url.js';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { persistCompletedPage, readCompletedPageSet } from '../scans/scan-checkpoint-persist.js';
import { redactAndTruncate } from '../security/redact.js';
import { ScanControl } from '../scans/scan-control.js';
import { shouldRethrowTransientFailure } from '../scans/scan-retry.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import {
  BrowserTestingCancelledError,
  BrowserTestingTimeoutError,
} from './browser-testing.errors.js';
import { BrowserElementChecks } from './browser-element-checks.js';
import { errorMessage, listObservation } from './browser-testing.helpers.js';
import type {
  CheckResultDraft,
  ElementRecord,
  NetworkObservation,
  Observation,
  RouteEvidence,
  RouteRecord,
} from './browser-testing.types.js';

const DESTRUCTIVE_PATTERN =
  /\b(delete|remove|logout|sign[\s-]?out|pay|purchase|destroy|unsubscribe|cancel account)\b/i;
const BLOCKED_BY_PREVUE = 'Blocked by the Prevue network policy.';
// Errors an application raises when a request it depends on does not go through.
const REQUEST_FAILURE_PATTERN = /failed to fetch|networkerror|load failed|network error/i;
const RESPONSE_BODY_LIMIT = 4000;

@Injectable()
export class BrowserTestingService implements BrowserElementHost {
  private readonly elementChecks = new BrowserElementChecks(this);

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
    const elements = await this.prisma.discoveredElement.findMany({
      where: { scanId },
      orderBy: { createdAt: 'asc' },
    });

    this.scanControl.throwIfCancelled();
    const page = await this.session.open(origin, {
      allowedOrigins: await this.allowedOriginsForScan(scanId, origin),
    });
    this.scanControl.throwIfCancelled();
    const total = Math.max(routes.length, 1);
    let completed = 0;

    try {
      const completedUrls = await readCompletedPageSet(this.prisma, scanId, 'browser');
      for (const route of routes) {
        this.assertActive(startedAt, limits.executionTimeoutMs);
        if (completedUrls.has(route.url)) {
          completed += 1;
          if (onProgress) {
            await onProgress(completed, total);
          }
          continue;
        }
        await this.testRoute(scanId, page, route, elements, origin, limits, startedAt);
        await persistCompletedPage(this.prisma, scanId, 'browser', route.url);
        completed += 1;
        if (onProgress) {
          await onProgress(completed, total);
        }
      }
    } finally {
      await this.session.close();
    }
  }

  private async testRoute(
    scanId: string,
    page: Page,
    route: RouteRecord,
    elements: ElementRecord[],
    origin: string,
    limits: DiscoveryLimits,
    startedAt: number,
  ): Promise<void> {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const failedResponses: string[] = [];
    let blockedRequests = 0;
    const evidence: RouteEvidence = {
      routeUrl: route.url,
      loadedUrl: route.url,
      paused: false,
      action: null,
      consoleErrors,
      pageErrors,
      requests: [],
      interactions: [],
      bodyJobs: [],
    };
    const requestStartedAt = new Map<string, number>();
    const causes = new Map<string, string | null>();
    const noteProblem = (list: string[], text: string): void => {
      list.push(text);
      if (!causes.has(text)) {
        causes.set(text, evidence.action);
      }
    };

    const blockedBefore = this.session.blockedDependencyCount();
    const causedByBlock = (message: string): boolean =>
      this.session.blockedDependencyCount() > blockedBefore &&
      REQUEST_FAILURE_PATTERN.test(message);
    const onConsole = (message: ConsoleMessage) => {
      if (
        !evidence.paused &&
        message.type() === 'error' &&
        !this.session.isBlockedUrl(message.location().url) &&
        !causedByBlock(message.text())
      ) {
        noteProblem(consoleErrors, message.text());
      }
    };
    const onPageError = (error: Error) => {
      if (!evidence.paused && !causedByBlock(error.message)) {
        noteProblem(pageErrors, error.message);
      }
    };
    const onRequest = (request: Request) => {
      if (evidence.paused) {
        return;
      }
      requestStartedAt.set(`${request.method()} ${request.url()}`, Date.now());
      if (request.resourceType() === 'fetch' || request.resourceType() === 'xhr') {
        evidence.requests.push({
          method: request.method(),
          url: request.url(),
          status: null,
          durationMs: null,
          contentType: null,
          resourceType: request.resourceType(),
          source: 'browser',
          pageUrl: route.url,
          failed: false,
          failureText: null,
          body: null,
          startedAt: Date.now(),
        });
      }
    };
    // A blocked request is kept as evidence, but it is not a failure of the application.
    const recordBlocked = (request: Request) => {
      blockedRequests += 1;
      evidence.requests.push({
        method: request.method(),
        url: request.url(),
        status: null,
        durationMs: null,
        contentType: null,
        resourceType: request.resourceType(),
        source: 'browser',
        pageUrl: route.url,
        failed: false,
        failureText: BLOCKED_BY_PREVUE,
        body: null,
        startedAt: requestStartedAt.get(`${request.method()} ${request.url()}`) ?? null,
      });
    };
    const onResponse = (response: Response) => {
      if (evidence.paused) {
        return;
      }
      if (this.session.wasBlocked(response.request())) {
        recordBlocked(response.request());
        return;
      }
      if (response.status() >= 400) {
        noteProblem(failedResponses, `${response.status()} ${response.url()}`);
      }
      const method = response.request().method();
      const started = requestStartedAt.get(`${method} ${response.url()}`);
      const observation: NetworkObservation = {
        method,
        url: response.url(),
        status: response.status(),
        durationMs: started === undefined ? null : Date.now() - started,
        contentType: response.headers()['content-type'] ?? null,
        resourceType: response.request().resourceType(),
        source: 'browser',
        pageUrl: route.url,
        failed: response.status() >= 400,
        failureText: null,
        body: null,
        startedAt: started ?? null,
      };
      evidence.requests.push(observation);
      if (this.shouldCaptureBody(observation)) {
        evidence.bodyJobs.push(
          response
            .text()
            .then((body) => {
              observation.body = redactAndTruncate(body, RESPONSE_BODY_LIMIT);
            })
            .catch(() => undefined),
        );
      }
    };
    const onObservedRequestFailed = (request: Request) => {
      if (evidence.paused) {
        return;
      }
      if (this.session.wasBlocked(request)) {
        recordBlocked(request);
        return;
      }
      const failureText = request.failure()?.errorText ?? 'failed';
      if (failureText.includes('ERR_ABORTED')) {
        // The page or a navigation cancelled it. The server did not fail.
        return;
      }
      noteProblem(failedRequests, `${request.url()} ${failureText}`);
      evidence.requests.push({
        method: request.method(),
        url: request.url(),
        status: null,
        durationMs: null,
        contentType: null,
        resourceType: request.resourceType(),
        source: 'browser',
        pageUrl: route.url,
        failed: true,
        failureText,
        body: null,
        startedAt: requestStartedAt.get(`${request.method()} ${request.url()}`) ?? null,
      });
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('request', onRequest);
    page.on('requestfailed', onObservedRequestFailed);
    page.on('response', onResponse);

    let opened = false;
    try {
      const response = await page.goto(route.url, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      await normalizeAndValidateTargetUrl(page.url());
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => undefined);
      await Promise.all(evidence.bodyJobs);
      opened = true;
      evidence.loadedUrl = page.url();

      await this.recordCheck(
        scanId,
        page,
        'page.http_error',
        route.url,
        response === null || response.status() >= 400
          ? {
              observation:
                response === null
                  ? `Opening ${route.url} returned no response.`
                  : `${route.url} returned HTTP ${response.status()}.`,
              steps: [`Open ${route.url}`, 'Check the HTTP status of the page response.'],
            }
          : null,
      );

      const pageText = await this.readBodyText(page);
      const pageScreenshot = await this.persistScreenshot(scanId, page, `page-${route.url}`);
      evidence.interactions.push({
        kind: 'page',
        routeUrl: route.url,
        action: 'navigate',
        elementId: null,
        elementName: null,
        role: null,
        beforeUrl: route.url,
        afterUrl: page.url(),
        beforeText: '',
        afterText: pageText,
        uiUnchanged: false,
        requests: [...evidence.requests],
        screenshotPath: pageScreenshot,
        consoleErrors: [...consoleErrors],
      });

      const routeElements = elements.filter((element) => element.routeId === route.id);
      for (const element of routeElements) {
        this.assertActive(startedAt, limits.executionTimeoutMs);
        await this.elementChecks.testElement(
          scanId,
          page,
          route,
          element,
          origin,
          limits,
          evidence,
        );
      }

      await Promise.all(evidence.bodyJobs);
      await this.recordCheck(
        scanId,
        page,
        'console.error',
        route.url,
        listObservation(
          route.url,
          'Console errors',
          consoleErrors,
          causes,
          'Open the browser console and read the errors.',
        ),
      );
      await this.recordCheck(
        scanId,
        page,
        'page.error',
        route.url,
        listObservation(
          route.url,
          'Uncaught page errors',
          pageErrors,
          causes,
          'Open the browser console and read the uncaught errors.',
        ),
      );
      const failures = listObservation(
        route.url,
        'Failed requests',
        [...failedResponses, ...failedRequests],
        causes,
        'Open the network panel and find the failed requests.',
      );
      if (failures === null && blockedRequests > 0) {
        await this.record(scanId, page, {
          checkId: 'network.request_failed',
          target: route.url,
          outcome: 'untested',
        });
      } else {
        await this.recordCheck(scanId, page, 'network.request_failed', route.url, failures);
      }
      await this.persistNetworkEvidence(scanId, evidence.requests);
      await this.persistJsonEvidence(scanId, 'console', `console-${route.url}`, {
        routeUrl: route.url,
        errors: consoleErrors,
      });
      for (const interaction of evidence.interactions) {
        await this.persistJsonEvidence(
          scanId,
          'snapshot',
          `snapshot-${interaction.kind}-${interaction.elementId ?? route.url}`,
          interaction,
        );
      }
    } catch (error) {
      if (this.session.isCancelled() || this.scanControl.isCancelled()) {
        throw new BrowserTestingCancelledError();
      }
      if (shouldRethrowTransientFailure(error)) {
        throw error;
      }
      if (opened) {
        // The page did load, so this is a check that could not finish and not an unreachable page.
        await this.record(scanId, page, {
          checkId: 'page.unreachable',
          target: route.url,
          outcome: 'untested',
        });
      } else {
        await this.recordCheck(scanId, page, 'page.unreachable', route.url, {
          observation: `${route.url} could not be opened: ${errorMessage(error)}`,
          steps: [`Open ${route.url}`, 'Observe that the page does not load.'],
        });
      }
    } finally {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('request', onRequest);
      page.off('requestfailed', onObservedRequestFailed);
      page.off('response', onResponse);
    }
  }

  private async persistNetworkEvidence(
    scanId: string,
    requests: NetworkObservation[],
  ): Promise<void> {
    const unique = new Map<string, NetworkObservation>();
    for (const request of requests) {
      const key = `${request.method} ${request.url}`;
      const current = unique.get(key);
      if (
        current === undefined ||
        (current.status === null && request.status !== null) ||
        (request.body !== null && current.body === null) ||
        (request.failureText !== null && current.failureText === null) ||
        request.failed
      ) {
        unique.set(key, request);
      }
    }

    for (const request of unique.values()) {
      const fileName = `network-${request.method}-${request.url.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60)}.json`;
      await this.persistJsonEvidence(scanId, 'network', fileName.replace(/\.json$/, ''), request);
    }
  }

  private async persistJsonEvidence(
    scanId: string,
    type: 'network' | 'console' | 'snapshot' | 'correlation',
    name: string,
    payload: unknown,
    maxNameLength = 80,
  ): Promise<void> {
    const fileName = `${name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, maxNameLength)}.json`;
    const stored = storeEvidenceFile(
      scanId,
      fileName,
      Buffer.from(JSON.stringify(payload), 'utf8'),
      'application/json',
    );
    try {
      await this.prisma.evidence.create({
        data: {
          scanId,
          type,
          relativePath: stored.relativePath,
          sha256: stored.sha256,
          byteSize: stored.byteSize,
          contentType: stored.contentType,
          redacted: true,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  async reopenRoute(
    page: Page,
    route: RouteRecord,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    evidence.paused = true;
    evidence.action = null;
    try {
      await page.goto(route.url, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => undefined);
    } catch {
      // The checks that follow find nothing to test on a page that did not load.
    } finally {
      evidence.paused = false;
    }
  }

  async persistScreenshot(scanId: string, page: Page, name: string): Promise<string | null> {
    const image = await takeRedactedScreenshot(page).catch(() => null);
    if (image === null) {
      return null;
    }
    const stored = storeEvidenceFile(
      scanId,
      `${name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.png`,
      image,
      'image/png',
    );
    try {
      await this.prisma.evidence.create({
        data: {
          scanId,
          type: 'screenshot',
          relativePath: stored.relativePath,
          sha256: stored.sha256,
          byteSize: stored.byteSize,
          contentType: stored.contentType,
          redacted: true,
        },
      });
      return stored.relativePath;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return stored.relativePath;
      }
      throw error;
    }
  }

  // Passes when there is nothing to report.
  recordCheck(
    scanId: string,
    page: Page,
    checkId: string,
    target: string,
    problem: Observation | null,
  ): Promise<void> {
    return this.record(
      scanId,
      page,
      problem === null
        ? { checkId, target, outcome: 'pass' }
        : { checkId, target, outcome: 'fail', ...problem },
    );
  }

  async record(scanId: string, page: Page, result: CheckResultDraft): Promise<void> {
    try {
      await this.prisma.testResult.create({
        data: {
          scanId,
          checkId: result.checkId,
          target: result.target,
          outcome: result.outcome,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }

    if (result.outcome !== 'fail') {
      return;
    }

    const target = result.target.replaceAll(/[^a-zA-Z0-9._-]+/g, '_');
    // Long addresses can share their first 80 characters, so those names also get a hash.
    const suffix =
      target.length > 80
        ? `-${createHash('sha256').update(result.target).digest('hex').slice(0, 8)}`
        : '';
    const name = `${result.checkId}-${target.slice(0, 80)}${suffix}`;
    await this.persistJsonEvidence(
      scanId,
      'correlation',
      name,
      {
        checkId: result.checkId,
        target: result.target,
        routeUrl: page.url(),
        observation: result.observation,
        steps: result.steps,
      },
      name.length,
    );

    const image = await takeRedactedScreenshot(page).catch(() => null);
    if (image === null) {
      return;
    }

    const stored = storeEvidenceFile(scanId, `${name}.png`, image, 'image/png');

    try {
      await this.prisma.evidence.create({
        data: {
          scanId,
          type: 'screenshot',
          relativePath: stored.relativePath,
          sha256: stored.sha256,
          byteSize: stored.byteSize,
          contentType: stored.contentType,
          redacted: true,
        },
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  async readBodyText(page: Page): Promise<string> {
    return page
      .locator('body')
      .innerText()
      .catch(() => '');
  }

  private shouldCaptureBody(request: NetworkObservation): boolean {
    const contentType = request.contentType ?? '';
    return (
      request.resourceType === 'fetch' ||
      request.resourceType === 'xhr' ||
      contentType.includes('application/json') ||
      request.url.includes('/api/')
    );
  }

  isDestructive(element: ElementRecord): boolean {
    return DESTRUCTIVE_PATTERN.test(`${element.name ?? ''} ${element.selectorHint ?? ''}`);
  }

  isCancelled(): boolean {
    return this.session.isCancelled() || this.scanControl.isCancelled();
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
      throw new BrowserTestingCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new BrowserTestingTimeoutError();
    }
  }
}
