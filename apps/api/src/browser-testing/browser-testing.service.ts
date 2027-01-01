import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { ConsoleMessage, Locator, Page, Request, Response } from 'playwright';
import { normalizeAndValidateTargetUrl, registeredTrafficOrigins } from '../applications/target-url.js';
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
import { observeInteraction, type InteractionEffects } from './interaction-probe.js';

const DESTRUCTIVE_PATTERN =
  /\b(delete|remove|logout|sign[\s-]?out|pay|purchase|destroy|unsubscribe|cancel account)\b/i;
const SAFE_INPUT_VALUE = 'prevue-check';
const BLOCKED_BY_PREVUE = 'Blocked by the Prevue network policy.';
// Errors an application raises when a request it depends on does not go through.
const REQUEST_FAILURE_PATTERN = /failed to fetch|networkerror|load failed|network error/i;
const RESPONSE_BODY_LIMIT = 4000;
const CLICK_TIMEOUT_MS = 5000;

// What was seen and how to see it again. A failure cannot be recorded without one.
type Observation = {
  observation: string;
  steps: string[];
};

type CheckResultDraft = {
  checkId: string;
  target: string;
} & ({ outcome: 'pass' | 'untested' } | ({ outcome: 'fail' } & Observation));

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
  uiChanges?: string[];
  requests: NetworkObservation[];
  screenshotPath: string | null;
  consoleErrors: string[];
};

type RouteEvidence = {
  routeUrl: string;
  loadedUrl: string;
  // True while Prevue reloads the page for its own checks, so that traffic is not recorded twice.
  paused: boolean;
  // The step being carried out, so an error can be traced to what caused it.
  action: string | null;
  consoleErrors: string[];
  pageErrors: string[];
  requests: NetworkObservation[];
  interactions: InteractionObservation[];
  bodyJobs: Array<Promise<void>>;
};

type PressResult = {
  responded: boolean;
  effects: InteractionEffects;
  errors: string[];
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
      this.session.blockedDependencyCount() > blockedBefore && REQUEST_FAILURE_PATTERN.test(message);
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
        await this.testElement(scanId, page, route, element, origin, limits, evidence);
      }

      await Promise.all(evidence.bodyJobs);
      await this.recordCheck(
        scanId,
        page,
        'console.error',
        route.url,
        listObservation(route.url, 'Console errors', consoleErrors, causes, 'Open the browser console and read the errors.'),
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
        await this.record(scanId, page, { checkId: 'network.request_failed', target: route.url, outcome: 'untested' });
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
        await this.record(scanId, page, { checkId: 'page.unreachable', target: route.url, outcome: 'untested' });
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
      await this.record(scanId, page, { checkId: 'element.untested', target: element.id, outcome: 'untested' });
      return;
    }

    evidence.action = null;
    // An earlier check may have moved to another page.
    if (page.url() !== evidence.loadedUrl) {
      await this.reopenRoute(page, route, limits, evidence);
    }

    if (element.role === 'button') {
      await this.testButton(scanId, page, route, element, element.selectorHint, limits, evidence);
      return;
    }

    const locator = page.locator(element.selectorHint).first();
    if ((await locator.count()) === 0) {
      await this.reopenRoute(page, route, limits, evidence);
    }
    if ((await locator.count()) === 0) {
      // Content can differ between visits, so a missing element is not proof of a defect.
      await this.record(scanId, page, { checkId: `${element.role}.missing`, target: element.id, outcome: 'untested' });
      return;
    }

    if (element.role === 'link') {
      await this.testLink(scanId, page, route, element, locator, origin, limits, evidence);
      return;
    }
    if (element.role === 'input' || element.role === 'textarea' || element.role === 'select') {
      await this.testInput(scanId, page, element, locator, limits, evidence);
      return;
    }
    if (element.role === 'form') {
      await this.testForm(scanId, page, route, element, locator, limits, evidence);
      return;
    }

    await this.record(scanId, page, { checkId: 'element.untested', target: element.id, outcome: 'untested' });
  }

  private async testButton(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    selector: string,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    let button = await this.findUsableButton(page, element, selector);
    if (button === null) {
      // An earlier click can hide or replace a button, so look once more on a fresh page.
      await this.reopenRoute(page, route, limits, evidence);
      button = await this.findUsableButton(page, element, selector);
    }
    if (button === null) {
      // Hidden, disabled and already selected buttons are normal, and there is nothing to click.
      await this.record(scanId, page, { checkId: 'button.visible_enabled', target: element.id, outcome: 'untested' });
      return;
    }
    await this.record(scanId, page, { checkId: 'button.visible_enabled', target: element.id, outcome: 'pass' });

    if (this.isDestructive(element)) {
      await this.record(scanId, page, { checkId: 'button.interaction', target: element.id, outcome: 'untested' });
      return;
    }

    let result = await this.pressButton(scanId, page, route, element, button, limits, evidence);
    if (result === null || !result.responded) {
      // Only a button that also does nothing on a fresh page counts as broken.
      await this.reopenRoute(page, route, limits, evidence);
      button = await this.findUsableButton(page, element, selector);
      result = button === null ? null : await this.pressButton(scanId, page, route, element, button, limits, evidence);
    }

    if (result === null || (!result.responded && result.effects.hasCanvas)) {
      await this.record(scanId, page, { checkId: 'button.interaction', target: element.id, outcome: 'untested' });
      return;
    }
    await this.recordCheck(
      scanId,
      page,
      'button.interaction',
      element.id,
      result.responded
        ? null
        : {
            observation:
              `${describeElement(element)} is visible and enabled, but clicking it did nothing. ` +
              'It was clicked again after reloading the page. Nothing changed on the page, nothing opened and no request was sent.' +
              (result.errors.length > 0 ? ` Errors after the click: ${result.errors.join('; ')}` : ''),
            steps: [
              `Open ${route.url}`,
              `Click ${describeElement(element)}.`,
              'Observe that the page does not change and no request is sent.',
            ],
          },
    );
  }

  // Clicks the button and reports what happened, or returns null when the click could not be made.
  private async pressButton(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    button: Locator,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<PressResult | null> {
    const beforeText = await this.readBodyText(page);
    const beforeUrl = page.url();
    const consoleStart = evidence.consoleErrors.length;
    const pageErrorStart = evidence.pageErrors.length;
    const timeout = Math.min(limits.navigationTimeoutMs, CLICK_TIMEOUT_MS);
    let requestStart = evidence.requests.length;
    let effects: InteractionEffects;
    evidence.action = `Click ${describeElement(element)}.`;
    try {
      // Hovering first keeps tooltips and hover styles from looking like a response to the click.
      await button.hover({ timeout });
      effects = await observeInteraction(page, async () => {
        requestStart = evidence.requests.length;
        await button.click({ timeout });
      });
    } catch (error) {
      if (this.session.isCancelled() || this.scanControl.isCancelled() || page.isClosed()) {
        throw error;
      }
      return null;
    }
    await Promise.all(evidence.bodyJobs);

    const requests = evidence.requests.slice(requestStart);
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
      afterText: await this.readBodyText(page),
      uiUnchanged: effects.changes.length === 0 && !effects.hasCanvas,
      uiChanges: effects.changes,
      requests,
      screenshotPath: await this.persistScreenshot(scanId, page, `interaction-${element.id}`),
      consoleErrors: evidence.consoleErrors.slice(consoleStart),
    });
    return {
      responded:
        effects.changes.length > 0 ||
        effects.activity.length > 0 ||
        requests.some((request) => request.resourceType !== 'ping'),
      effects,
      errors: [...evidence.pageErrors.slice(pageErrorStart), ...evidence.consoleErrors.slice(consoleStart)],
    };
  }

  // A selector can match several buttons, so the recorded name decides which one was discovered.
  private async findUsableButton(page: Page, element: ElementRecord, selector: string): Promise<Locator | null> {
    const matches = page.locator(selector);
    const names = await matches.evaluateAll((nodes) =>
      nodes.map((node) => {
        const name =
          node.getAttribute('aria-label') ??
          node.getAttribute('placeholder') ??
          node.getAttribute('name') ??
          node.getAttribute('value') ??
          node.textContent ??
          '';
        const unavailable =
          node.closest('[aria-disabled="true"], [inert]') !== null ||
          getComputedStyle(node).pointerEvents === 'none' ||
          node.getAttribute('aria-selected') === 'true' ||
          (node.getAttribute('role') === 'radio' && node.getAttribute('aria-checked') === 'true') ||
          !['', 'false'].includes(node.getAttribute('aria-current') ?? '');
        return unavailable ? null : name.replace(/\s+/g, ' ').trim().slice(0, 200);
      }),
    );
    for (const [index, name] of names.entries()) {
      const match = matches.nth(index);
      if (name === (element.name ?? '') && (await match.isVisible()) && (await match.isEnabled())) {
        return match;
      }
    }
    return null;
  }

  private async reopenRoute(
    page: Page,
    route: RouteRecord,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    evidence.paused = true;
    evidence.action = null;
    try {
      await page.goto(route.url, { waitUntil: 'domcontentloaded', timeout: limits.navigationTimeoutMs });
      await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => undefined);
    } catch {
      // The checks that follow find nothing to test on a page that did not load.
    } finally {
      evidence.paused = false;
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
    evidence: RouteEvidence,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    const href = await locator.getAttribute('href');
    const steps = [`Open ${route.url}`, `Follow ${describeElement(element)}.`];
    if (visible && href?.trim() === '') {
      await this.recordCheck(scanId, page, 'link.visible_navigation', element.id, {
        observation: `${describeElement(element)} is visible but has an empty destination.`,
        steps,
      });
      return;
    }

    // Hidden, script, mail, phone and off-site links are not followed, so nothing is known about them.
    const absolute =
      visible && href !== null
        ? await normalizeAndValidateTargetUrl(URL.parse(href, route.url)?.toString() ?? '').catch(() => null)
        : null;
    if (absolute === null || new URL(absolute).origin !== origin || this.isDestructive(element)) {
      await this.record(scanId, page, { checkId: 'link.visible_navigation', target: element.id, outcome: 'untested' });
      return;
    }

    // Problems on the linked page belong to that page and not to this one.
    evidence.paused = true;
    try {
      const response = await page.goto(absolute, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
      // A link to another part of the same page gives no new response.
      const valid = response === null || response.status() < 400;
      await this.recordCheck(
        scanId,
        page,
        'link.visible_navigation',
        element.id,
        valid
          ? null
          : { observation: `${describeElement(element)} leads to ${absolute}, which returned HTTP ${response.status()}.`, steps },
      );
    } catch (error) {
      if (/ERR_ABORTED|download is starting/i.test(errorMessage(error))) {
        // The link starts a download or the page cancelled the visit.
        await this.record(scanId, page, { checkId: 'link.visible_navigation', target: element.id, outcome: 'untested' });
        return;
      }
      await this.recordCheck(scanId, page, 'link.visible_navigation', element.id, {
        observation: `${describeElement(element)} leads to ${absolute}, which could not be opened: ${errorMessage(error)}`,
        steps,
      });
    } finally {
      await this.reopenRoute(page, route, limits, evidence);
    }
  }

  private async testInput(
    scanId: string,
    page: Page,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    const editable = await (element.role === 'select' ? locator.isEnabled() : locator.isEditable()).catch(() => false);
    if (!visible || !editable) {
      await this.record(scanId, page, { checkId: 'input.interaction', target: element.id, outcome: 'untested' });
      return;
    }

    evidence.action = `Enter a value in ${describeElement(element)}.`;
    try {
      let interacted = false;
      if (element.role === 'select') {
        const value = await locator.locator('option').first().getAttribute('value');
        if (value !== null) {
          await locator.selectOption(value, { timeout: limits.navigationTimeoutMs });
        }
        interacted = value === null || (await locator.inputValue()) === value;
      } else {
        // A field may reformat what is typed or accept only digits. It fails only when it ignores both values.
        for (const value of [SAFE_INPUT_VALUE, '123']) {
          const before = await locator.inputValue();
          await locator.fill(value, { timeout: limits.navigationTimeoutMs });
          const current = await locator.inputValue();
          interacted = current === value || current !== before;
          if (interacted) {
            break;
          }
        }
      }
      await this.recordCheck(
        scanId,
        page,
        'input.interaction',
        element.id,
        interacted
          ? null
          : {
              observation: `${describeElement(element)} did not keep the value that was entered.`,
              steps: [`Open ${evidence.routeUrl}`, `Enter a value in ${describeElement(element)}.`, 'Observe that the value is not kept.'],
            },
      );
    } catch {
      // Checkboxes, dates and similar fields do not accept text, which says nothing about whether they work.
      await this.record(scanId, page, { checkId: 'input.interaction', target: element.id, outcome: 'untested' });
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
      await this.record(scanId, page, { checkId: 'form.required_validation', target: element.id, outcome: 'untested' });
      return;
    }

    if (this.isDestructive(element)) {
      await this.record(scanId, page, { checkId: 'form.required_validation', target: element.id, outcome: 'untested' });
      return;
    }

    const requiredCount = await locator.locator('[required]').count();
    if (requiredCount === 0) {
      await this.record(scanId, page, { checkId: 'form.required_validation', target: element.id, outcome: 'untested' });
      return;
    }

    const method = ((await locator.getAttribute('method')) ?? 'get').toLowerCase();
    if (method !== 'get' && method !== 'post') {
      await this.record(scanId, page, { checkId: 'form.required_validation', target: element.id, outcome: 'untested' });
      return;
    }

    // Earlier input checks may have filled the fields in.
    const emptyRequired = locator.locator('[required]:invalid');
    if ((await emptyRequired.count()) === 0) {
      await this.reopenRoute(page, route, limits, evidence);
    }
    const submit = locator.locator('button[type="submit"], input[type="submit"], button:not([type])').first();
    if ((await emptyRequired.count()) === 0 || (await submit.count()) === 0 || !(await submit.isEnabled())) {
      await this.record(scanId, page, { checkId: 'form.required_validation', target: element.id, outcome: 'untested' });
      return;
    }

    const beforeUrl = page.url();
    const beforeText = await this.readBodyText(page);
    const consoleStart = evidence.consoleErrors.length;
    let requestStart = evidence.requests.length;
    evidence.action = `Submit ${describeElement(element)} without filling it in.`;
    try {
      const effects = await observeInteraction(page, async () => {
        requestStart = evidence.requests.length;
        await submit.click({ timeout: limits.navigationTimeoutMs });
      });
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
        uiUnchanged: effects.changes.length === 0 && !effects.hasCanvas,
        uiChanges: effects.changes,
        requests: evidence.requests.slice(requestStart),
        screenshotPath,
        consoleErrors: evidence.consoleErrors.slice(consoleStart),
      });
      await this.recordCheck(
        scanId,
        page,
        'form.required_validation',
        element.id,
        passed
          ? null
          : {
              observation: stayed
                ? `${describeElement(element)} has empty required fields, but none was marked invalid after submitting it.`
                : `${describeElement(element)} has empty required fields, but submitting it went to ${page.url()}.`,
              steps: [`Open ${route.url}`, `Submit ${describeElement(element)} without filling it in.`],
            },
      );
    } catch {
      await this.record(scanId, page, { checkId: 'form.required_validation', target: element.id, outcome: 'untested' });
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

  // Passes when there is nothing to report.
  private recordCheck(
    scanId: string,
    page: Page,
    checkId: string,
    target: string,
    problem: Observation | null,
  ): Promise<void> {
    return this.record(
      scanId,
      page,
      problem === null ? { checkId, target, outcome: 'pass' } : { checkId, target, outcome: 'fail', ...problem },
    );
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

    if (result.outcome !== 'fail') {
      return;
    }

    const target = result.target.replaceAll(/[^a-zA-Z0-9._-]+/g, '_');
    // Long addresses can share their first 80 characters, so those names also get a hash.
    const suffix =
      target.length > 80 ? `-${createHash('sha256').update(result.target).digest('hex').slice(0, 8)}` : '';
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

    const stored = storeEvidenceFile(
      scanId,
      `${name}.png`,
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

function describeElement(element: ElementRecord): string {
  const kind = element.role ?? 'element';
  return element.name ? `the "${element.name}" ${kind}` : `the unnamed ${kind} ${element.selectorHint ?? ''}`.trim();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0] : 'unknown error';
}

function listObservation(
  url: string,
  label: string,
  entries: string[],
  causes: Map<string, string | null>,
  lastStep: string,
): Observation | null {
  const shown = [...new Set(entries)].slice(0, 5);
  if (shown.length === 0) {
    return null;
  }
  const actions = new Set(shown.map((entry) => causes.get(entry) ?? '').filter((action) => action !== ''));
  return { observation: `${label} on ${url}: ${shown.join('; ')}`, steps: [`Open ${url}`, ...actions, lastStep] };
}
