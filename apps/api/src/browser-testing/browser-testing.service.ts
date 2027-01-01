import { Injectable } from '@nestjs/common';
import type { ConsoleMessage, Page, Request, Response } from 'playwright';
import { normalizeAndValidateTargetUrl, registeredTrafficOrigins } from '../applications/target-url.js';
import { storeEvidenceFile } from '../browser/evidence-store.js';
import { takeRedactedScreenshot } from '../browser/redacted-screenshot.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import { Prisma, type TestOutcome } from '../generated/prisma/client.js';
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

const DESTRUCTIVE_PATTERN =
  /\b(delete|remove|logout|sign[\s-]?out|pay|purchase|destroy|unsubscribe|cancel account)\b/i;
const SAFE_INPUT_VALUE = 'prevue-check';
const BLOCKED_BY_PREVUE = 'Blocked by the Prevue network policy.';
// Errors an application raises when a request it depends on does not go through.
const REQUEST_FAILURE_PATTERN = /failed to fetch|networkerror|load failed|network error/i;
const RESPONSE_BODY_LIMIT = 4000;

type CheckResultDraft = {
  checkId: string;
  target: string;
  outcome: TestOutcome;
  screenshot: boolean;
};

type RouteRecord = {
  id: string;
  url: string;
};

type ElementRecord = {
  id: string;
  routeId: string | null;
  role: string | null;
  name: string | null;
  selectorHint: string | null;
};

type NetworkObservation = {
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
  contentType: string | null;
  resourceType: string | null;
  source: 'browser';
  pageUrl: string;
  failed: boolean;
  failureText: string | null;
  body: string | null;
  startedAt: number | null;
};

type InteractionObservation = {
  kind: 'page' | 'interaction';
  routeUrl: string;
  action: string;
  elementId: string | null;
  elementName: string | null;
  role: string | null;
  beforeUrl: string;
  afterUrl: string;
  beforeText: string;
  afterText: string;
  uiUnchanged: boolean;
  requests: NetworkObservation[];
  screenshotPath: string | null;
  consoleErrors: string[];
};

type RouteEvidence = {
  routeUrl: string;
  consoleErrors: string[];
  requests: NetworkObservation[];
  interactions: InteractionObservation[];
  bodyJobs: Array<Promise<void>>;
};

@Injectable()
export class BrowserTestingService {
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
      consoleErrors,
      requests: [],
      interactions: [],
      bodyJobs: [],
    };
    const requestStartedAt = new Map<string, number>();

    const blockedBefore = this.session.blockedDependencyCount();
    const causedByBlock = (message: string): boolean =>
      this.session.blockedDependencyCount() > blockedBefore && REQUEST_FAILURE_PATTERN.test(message);
    const onConsole = (message: ConsoleMessage) => {
      if (
        message.type() === 'error' &&
        !this.session.isBlockedUrl(message.location().url) &&
        !causedByBlock(message.text())
      ) {
        consoleErrors.push(message.text());
      }
    };
    const onPageError = (error: Error) => {
      if (!causedByBlock(error.message)) {
        pageErrors.push(error.message);
      }
    };
    const onRequest = (request: Request) => {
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
      if (this.session.wasBlocked(response.request())) {
        recordBlocked(response.request());
        return;
      }
      if (response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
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
      if (this.session.wasBlocked(request)) {
        recordBlocked(request);
        return;
      }
      const failureText = request.failure()?.errorText ?? 'failed';
      failedRequests.push(`${request.url()} ${failureText}`);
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

    try {
      const response = await page.goto(route.url, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      await normalizeAndValidateTargetUrl(page.url());
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => undefined);
      await Promise.all(evidence.bodyJobs);

      if (response === null || response.status() >= 400) {
        await this.record(scanId, page, {
          checkId: 'page.http_error',
          target: route.url,
          outcome: 'fail',
          screenshot: true,
        });
      } else {
        await this.record(scanId, page, {
          checkId: 'page.http_error',
          target: route.url,
          outcome: 'pass',
          screenshot: false,
        });
      }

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
        await this.testElement(scanId, page, route, element, origin, limits, evidence);
      }

      await Promise.all(evidence.bodyJobs);
      await this.record(scanId, page, {
        checkId: 'console.error',
        target: route.url,
        outcome: consoleErrors.length > 0 ? 'fail' : 'pass',
        screenshot: consoleErrors.length > 0,
      });
      await this.record(scanId, page, {
        checkId: 'page.error',
        target: route.url,
        outcome: pageErrors.length > 0 ? 'fail' : 'pass',
        screenshot: pageErrors.length > 0,
      });
      await this.record(scanId, page, {
        checkId: 'network.request_failed',
        target: route.url,
        outcome:
          failedRequests.length > 0 || failedResponses.length > 0 ? 'fail' : blockedRequests > 0 ? 'untested' : 'pass',
        screenshot: failedRequests.length > 0 || failedResponses.length > 0,
      });
      await this.persistNetworkEvidence(scanId, evidence.requests);
      await this.persistJsonEvidence(scanId, 'console', `console-${route.url}`, {
        routeUrl: route.url,
        errors: consoleErrors,
      });
      for (const interaction of evidence.interactions) {
        interaction.consoleErrors = [...consoleErrors];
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
      await this.record(scanId, page, {
        checkId: 'page.unreachable',
        target: route.url,
        outcome: 'fail',
        screenshot: true,
      });
    } finally {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('request', onRequest);
      page.off('requestfailed', onObservedRequestFailed);
      page.off('response', onResponse);
    }
  }

  private async testElement(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    origin: string,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    if (element.selectorHint === null || element.role === null) {
      await this.record(scanId, page, {
        checkId: 'element.untested',
        target: element.id,
        outcome: 'untested',
        screenshot: false,
      });
      return;
    }

    const locator = page.locator(element.selectorHint).first();
    const count = await locator.count();
    if (count === 0) {
      await this.record(scanId, page, {
        checkId: `${element.role}.missing`,
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
      return;
    }

    if (element.role === 'button') {
      await this.testButton(scanId, page, route, element, locator, limits, evidence);
      return;
    }
    if (element.role === 'link') {
      await this.testLink(scanId, page, route, element, locator, origin, limits);
      return;
    }
    if (element.role === 'input' || element.role === 'textarea' || element.role === 'select') {
      await this.testInput(scanId, page, element, locator, limits);
      return;
    }
    if (element.role === 'form') {
      await this.testForm(scanId, page, route, element, locator, limits, evidence);
      return;
    }

    await this.record(scanId, page, {
      checkId: 'element.untested',
      target: element.id,
      outcome: 'untested',
      screenshot: false,
    });
  }

  private async testButton(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    const enabled = await locator.isEnabled().catch(() => false);
    if (!visible || !enabled) {
      await this.record(scanId, page, {
        checkId: 'button.visible_enabled',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
      return;
    }

    await this.record(scanId, page, {
      checkId: 'button.visible_enabled',
      target: element.id,
      outcome: 'pass',
      screenshot: false,
    });

    if (this.isDestructive(element)) {
      await this.record(scanId, page, {
        checkId: 'button.interaction',
        target: element.id,
        outcome: 'untested',
        screenshot: false,
      });
      return;
    }

    const before = await this.snapshot(page);
    const beforeText = await this.readBodyText(page);
    const beforeUrl = page.url();
    const requestStart = evidence.requests.length;
    try {
      await locator.click({ timeout: limits.navigationTimeoutMs });
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => undefined);
      await Promise.all(evidence.bodyJobs);
      const after = await this.snapshot(page);
      const afterText = await this.readBodyText(page);
      const changed = before !== after;
      const screenshotPath = await this.persistScreenshot(scanId, page, `interaction-${element.id}`);
      evidence.interactions.push({
        kind: 'interaction',
        routeUrl: route.url,
        action: 'click',
        elementId: element.id,
        elementName: element.name,
        role: element.role,
        beforeUrl,
        afterUrl: page.url(),
        beforeText,
        afterText,
        uiUnchanged: !changed,
        requests: evidence.requests.slice(requestStart),
        screenshotPath,
        consoleErrors: [...evidence.consoleErrors],
      });
      await this.record(scanId, page, {
        checkId: 'button.interaction',
        target: element.id,
        outcome: changed ? 'pass' : 'fail',
        screenshot: !changed,
      });
    } catch {
      await this.record(scanId, page, {
        checkId: 'button.interaction',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
    }
  }

  private async testLink(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    origin: string,
    limits: DiscoveryLimits,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    const href = await locator.getAttribute('href');
    if (!visible || href === null || href.trim() === '' || href.startsWith('javascript:')) {
      await this.record(scanId, page, {
        checkId: 'link.visible_navigation',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
      return;
    }

    let absolute: string;
    try {
      absolute = await normalizeAndValidateTargetUrl(new URL(href, route.url).toString());
    } catch {
      await this.record(scanId, page, {
        checkId: 'link.visible_navigation',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
      return;
    }

    if (new URL(absolute).origin !== origin || this.isDestructive(element)) {
      await this.record(scanId, page, {
        checkId: 'link.visible_navigation',
        target: element.id,
        outcome: 'untested',
        screenshot: false,
      });
      return;
    }

    try {
      const response = await page.goto(absolute, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      const valid = response !== null && response.status() < 400;
      await this.record(scanId, page, {
        checkId: 'link.visible_navigation',
        target: element.id,
        outcome: valid ? 'pass' : 'fail',
        screenshot: !valid,
      });
    } catch {
      await this.record(scanId, page, {
        checkId: 'link.visible_navigation',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
    } finally {
      await page.goto(route.url, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      }).catch(() => undefined);
    }
  }

  private async testInput(
    scanId: string,
    page: Page,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    limits: DiscoveryLimits,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    const enabled = await locator.isEnabled().catch(() => false);
    if (!visible || !enabled) {
      await this.record(scanId, page, {
        checkId: 'input.interaction',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
      return;
    }

    try {
      if (element.role === 'select') {
        const value = await locator.locator('option').first().getAttribute('value');
        if (value !== null) {
          await locator.selectOption(value, { timeout: limits.navigationTimeoutMs });
        }
      } else {
        await locator.fill(SAFE_INPUT_VALUE, { timeout: limits.navigationTimeoutMs });
      }
      const current =
        element.role === 'select' ? await locator.inputValue() : await locator.inputValue();
      const interacted =
        element.role === 'select' ? current.length > 0 : current === SAFE_INPUT_VALUE;
      await this.record(scanId, page, {
        checkId: 'input.interaction',
        target: element.id,
        outcome: interacted ? 'pass' : 'fail',
        screenshot: !interacted,
      });
    } catch {
      await this.record(scanId, page, {
        checkId: 'input.interaction',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
    }
  }

  private async testForm(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    if (!visible) {
      await this.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'fail',
        screenshot: true,
      });
      return;
    }

    if (this.isDestructive(element)) {
      await this.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
        screenshot: false,
      });
      return;
    }

    const requiredCount = await locator.locator('[required]').count();
    if (requiredCount === 0) {
      await this.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
        screenshot: false,
      });
      return;
    }

    const method = ((await locator.getAttribute('method')) ?? 'get').toLowerCase();
    if (method !== 'get' && method !== 'post') {
      await this.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
        screenshot: false,
      });
      return;
    }

    const beforeUrl = page.url();
    const beforeText = await this.readBodyText(page);
    const requestStart = evidence.requests.length;
    const submit = locator.locator('button[type="submit"], input[type="submit"], button').first();
    try {
      if ((await submit.count()) > 0) {
        await submit.click({ timeout: limits.navigationTimeoutMs });
      }
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => undefined);
      await Promise.all(evidence.bodyJobs);
      const invalidCount = await locator.locator(':invalid').count();
      const stayed = page.url() === beforeUrl;
      const passed = stayed && invalidCount > 0;
      const afterText = await this.readBodyText(page);
      const screenshotPath = await this.persistScreenshot(scanId, page, `form-${element.id}`);
      evidence.interactions.push({
        kind: 'interaction',
        routeUrl: route.url,
        action: 'submit',
        elementId: element.id,
        elementName: element.name,
        role: element.role,
        beforeUrl,
        afterUrl: page.url(),
        beforeText,
        afterText,
        uiUnchanged: beforeText === afterText && stayed,
        requests: evidence.requests.slice(requestStart),
        screenshotPath,
        consoleErrors: [...evidence.consoleErrors],
      });
      await this.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: passed ? 'pass' : 'fail',
        screenshot: !passed,
      });
    } catch {
      await this.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'potential_issue',
        screenshot: true,
      });
    }
  }

  private async persistNetworkEvidence(scanId: string, requests: NetworkObservation[]): Promise<void> {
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
    type: 'network' | 'console' | 'snapshot',
    name: string,
    payload: unknown,
  ): Promise<void> {
    const fileName = `${name.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.json`;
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

  private async persistScreenshot(scanId: string, page: Page, name: string): Promise<string | null> {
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

  private async record(
    scanId: string,
    page: Page,
    result: CheckResultDraft,
  ): Promise<void> {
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

    if (!result.screenshot || (result.outcome !== 'fail' && result.outcome !== 'potential_issue')) {
      return;
    }

    const image = await takeRedactedScreenshot(page).catch(() => null);
    if (image === null) {
      return;
    }

    const stored = storeEvidenceFile(
      scanId,
      `${result.checkId}-${result.target.replaceAll(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)}.png`,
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
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
  }

  private async snapshot(page: Page): Promise<string> {
    const title = await page.title();
    const body = await this.readBodyText(page);
    return `${page.url()}|${title}|${body}`;
  }

  private async readBodyText(page: Page): Promise<string> {
    return page.locator('body').innerText().catch(() => '');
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

  private isDestructive(element: ElementRecord): boolean {
    return DESTRUCTIVE_PATTERN.test(`${element.name ?? ''} ${element.selectorHint ?? ''}`);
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
