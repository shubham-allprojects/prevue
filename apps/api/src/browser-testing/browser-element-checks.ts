import type { Locator, Page } from 'playwright';
import { normalizeAndValidateTargetUrl } from '../applications/target-url.js';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import {
  describeElement,
  errorMessage,
  isScanLifecycleControl,
} from './browser-testing.helpers.js';
import type {
  CheckResultDraft,
  ElementRecord,
  Observation,
  PressResult,
  RouteEvidence,
  RouteRecord,
} from './browser-testing.types.js';
import { fillWithRecovery } from './browser-recovery.js';
import { observeInteraction, type InteractionEffects } from './interaction-probe.js';
import { verifyWidgetOutcome } from './widget-workflows.js';

const SAFE_INPUT_VALUE = 'prevue-check';
const CLICK_TIMEOUT_MS = 5000;

export type BrowserElementHost = {
  record(scanId: string, page: Page, result: CheckResultDraft): Promise<void>;
  recordCheck(
    scanId: string,
    page: Page,
    checkId: string,
    target: string,
    problem: Observation | null,
  ): Promise<void>;
  reopenRoute(
    page: Page,
    route: RouteRecord,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void>;
  readBodyText(page: Page): Promise<string>;
  persistScreenshot(scanId: string, page: Page, name: string): Promise<string | null>;
  isDestructive(element: ElementRecord): boolean;
  isCancelled(): boolean;
};

export class BrowserElementChecks {
  constructor(private readonly host: BrowserElementHost) {}

  async testElement(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    origin: string,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    if (element.selectorHint === null || element.role === null) {
      await this.host.record(scanId, page, {
        checkId: 'element.untested',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    evidence.action = null;
    // An earlier check may have moved to another page.
    if (page.url() !== evidence.loadedUrl) {
      await this.host.reopenRoute(page, route, limits, evidence);
    }

    if (
      element.role === 'button' ||
      element.role === 'tab' ||
      element.role === 'menuitem' ||
      element.role === 'switch'
    ) {
      await this.testButton(scanId, page, route, element, element.selectorHint, limits, evidence);
      return;
    }

    const locator = page.locator(element.selectorHint).first();
    if ((await locator.count()) === 0) {
      await this.host.reopenRoute(page, route, limits, evidence);
    }
    if ((await locator.count()) === 0) {
      // Content can differ between visits, so a missing element is not proof of a defect.
      await this.host.record(scanId, page, {
        checkId: `${element.role}.missing`,
        target: element.id,
        outcome: 'untested',
      });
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

    await this.host.record(scanId, page, {
      checkId: 'element.untested',
      target: element.id,
      outcome: 'untested',
    });
  }

  async testButton(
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
      await this.host.reopenRoute(page, route, limits, evidence);
      button = await this.findUsableButton(page, element, selector);
    }
    if (button === null) {
      // Hidden, disabled and already selected buttons are normal, and there is nothing to click.
      await this.host.record(scanId, page, {
        checkId: 'button.visible_enabled',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }
    await this.host.record(scanId, page, {
      checkId: 'button.visible_enabled',
      target: element.id,
      outcome: 'pass',
    });

    if (this.host.isDestructive(element) || isScanLifecycleControl(element, route.url)) {
      await this.host.record(scanId, page, {
        checkId: 'button.interaction',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    let result = await this.pressButton(scanId, page, route, element, button, limits, evidence);
    if (result === null || !result.responded) {
      // Only a button that also does nothing on a fresh page counts as broken.
      await this.host.reopenRoute(page, route, limits, evidence);
      button = await this.findUsableButton(page, element, selector);
      result =
        button === null
          ? null
          : await this.pressButton(scanId, page, route, element, button, limits, evidence);
    }

    if (result === null || (!result.responded && result.effects.hasCanvas)) {
      await this.host.record(scanId, page, {
        checkId: 'button.interaction',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }
    await this.host.recordCheck(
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
              (result.errors.length > 0
                ? ` Errors after the click: ${result.errors.join('; ')}`
                : ''),
            steps: [
              `Open ${route.url}`,
              `Click ${describeElement(element)}.`,
              'Observe that the page does not change and no request is sent.',
            ],
          },
    );
    const runtimeErrors = result.errors.filter(
      (entry) => !/failed to load resource|net::ERR_/i.test(entry),
    );
    await this.host.recordCheck(
      scanId,
      page,
      'button.runtime_error',
      element.id,
      runtimeErrors.length === 0 || !result.responded
        ? null
        : {
            observation: `Clicking ${describeElement(element)} produced: ${runtimeErrors.slice(0, 3).join('; ')}`,
            steps: [
              `Open ${route.url}`,
              `Click ${describeElement(element)}.`,
              'Read the browser console.',
            ],
          },
    );
    if (result.responded) {
      await verifyWidgetOutcome(
        this.host,
        scanId,
        page,
        route,
        element,
        selector,
        limits,
        evidence,
      );
    }
  }

  // Clicks the button and reports what happened, or returns null when the click could not be made.
  async pressButton(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    button: Locator,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<PressResult | null> {
    const beforeText = await this.host.readBodyText(page);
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
      if (this.host.isCancelled() || page.isClosed()) {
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
      afterText: await this.host.readBodyText(page),
      uiUnchanged: effects.changes.length === 0 && !effects.hasCanvas,
      uiChanges: effects.changes,
      requests,
      screenshotPath: await this.host.persistScreenshot(scanId, page, `interaction-${element.id}`),
      consoleErrors: evidence.consoleErrors.slice(consoleStart),
    });
    return {
      responded:
        effects.changes.length > 0 ||
        effects.activity.length > 0 ||
        requests.some((request) => request.resourceType !== 'ping'),
      effects,
      errors: [
        ...evidence.pageErrors.slice(pageErrorStart),
        ...evidence.consoleErrors.slice(consoleStart),
      ],
    };
  }

  // A selector can match several buttons, so the recorded name decides which one was discovered.
  async findUsableButton(
    page: Page,
    element: ElementRecord,
    selector: string,
  ): Promise<Locator | null> {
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

  async testLink(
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
      await this.host.recordCheck(scanId, page, 'link.visible_navigation', element.id, {
        observation: `${describeElement(element)} is visible but has an empty destination.`,
        steps,
      });
      return;
    }

    // Hidden, script, mail, phone and off-site links are not followed, so nothing is known about them.
    const absolute =
      visible && href !== null
        ? await normalizeAndValidateTargetUrl(URL.parse(href, route.url)?.toString() ?? '').catch(
            () => null,
          )
        : null;
    if (
      absolute === null ||
      new URL(absolute).origin !== origin ||
      this.host.isDestructive(element)
    ) {
      await this.host.record(scanId, page, {
        checkId: 'link.visible_navigation',
        target: element.id,
        outcome: 'untested',
      });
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
      await this.host.recordCheck(
        scanId,
        page,
        'link.visible_navigation',
        element.id,
        valid
          ? null
          : {
              observation: `${describeElement(element)} leads to ${absolute}, which returned HTTP ${response.status()}.`,
              steps,
            },
      );
    } catch (error) {
      if (/ERR_ABORTED|NS_BINDING_ABORTED|Load request cancelled|download is starting/i.test(errorMessage(error))) {
        // The link starts a download or the page cancelled the visit.
        await this.host.record(scanId, page, {
          checkId: 'link.visible_navigation',
          target: element.id,
          outcome: 'untested',
        });
        return;
      }
      await this.host.recordCheck(scanId, page, 'link.visible_navigation', element.id, {
        observation: `${describeElement(element)} leads to ${absolute}, which could not be opened: ${errorMessage(error)}`,
        steps,
      });
    } finally {
      await this.host.reopenRoute(page, route, limits, evidence);
    }
  }

  async testInput(
    scanId: string,
    page: Page,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    const visible = await locator.isVisible().catch(() => false);
    const editable = await (
      element.role === 'select' ? locator.isEnabled() : locator.isEditable()
    ).catch(() => false);
    if (!visible || !editable) {
      await this.host.record(scanId, page, {
        checkId: 'input.interaction',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    evidence.action = `Enter a value in ${describeElement(element)}.`;
    try {
      let interacted = false;
      if (element.role === 'select') {
        const options = locator.locator('option');
        const count = await options.count();
        const index = count > 1 ? 1 : 0;
        const value = count > 0 ? await options.nth(index).getAttribute('value') : null;
        if (value !== null) {
          await locator.selectOption(value, { timeout: limits.navigationTimeoutMs });
        }
        interacted = value === null || (await locator.inputValue()) === value;
      } else {
        // A field may reformat what is typed or accept only digits. It fails only when it ignores both values.
        for (const value of [SAFE_INPUT_VALUE, '123']) {
          const before = await locator.inputValue();
          const filled = await fillWithRecovery(locator, value, limits.navigationTimeoutMs);
          if (filled.recovered) {
            await this.host.record(scanId, page, {
              checkId: 'runtime.interaction_recovered',
              target: element.id,
              outcome: 'potential_issue',
              observation: `Entering a value in ${describeElement(element)} failed once (${filled.failure ?? 'transient error'}) and succeeded on attempt ${filled.attempts}. The first failure was kept.`,
              steps: [
                `Open ${evidence.routeUrl}`,
                `Enter a value in ${describeElement(element)}.`,
                'Retry the safe fill once after a transient failure.',
              ],
            });
          }
          const current = await locator.inputValue();
          interacted = current === value || current !== before;
          if (interacted) {
            break;
          }
        }
      }
      await this.host.recordCheck(
        scanId,
        page,
        'input.interaction',
        element.id,
        interacted
          ? null
          : {
              observation: `${describeElement(element)} did not keep the value that was entered.`,
              steps: [
                `Open ${evidence.routeUrl}`,
                `Enter a value in ${describeElement(element)}.`,
                'Observe that the value is not kept.',
              ],
            },
      );
    } catch {
      // Checkboxes, dates and similar fields do not accept text, which says nothing about whether they work.
      await this.host.record(scanId, page, {
        checkId: 'input.interaction',
        target: element.id,
        outcome: 'untested',
      });
    }
  }

  async testForm(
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
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    if (this.host.isDestructive(element)) {
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    const sensitive = await locator.locator('input[type="password"], input[autocomplete*="cc-"]').count();
    if (sensitive > 0) {
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
      await this.host.record(scanId, page, {
        checkId: 'form.invalid_value',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    await this.testInvalidFormValue(scanId, page, route, element, locator, limits, evidence);

    const requiredCount = await locator.locator('[required]').count();
    if (requiredCount === 0) {
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    const method = ((await locator.getAttribute('method')) ?? 'get').toLowerCase();
    if (method !== 'get' && method !== 'post') {
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    // Earlier input checks may have filled the fields in.
    const emptyRequired = locator.locator('[required]:invalid');
    if ((await emptyRequired.count()) === 0) {
      await this.host.reopenRoute(page, route, limits, evidence);
    }
    const submit = locator
      .locator('button[type="submit"], input[type="submit"], button:not([type])')
      .first();
    if (
      (await emptyRequired.count()) === 0 ||
      (await submit.count()) === 0 ||
      !(await submit.isEnabled())
    ) {
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    const beforeUrl = page.url();
    const beforeText = await this.host.readBodyText(page);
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
      const afterText = await this.host.readBodyText(page);
      const screenshotPath = await this.host.persistScreenshot(scanId, page, `form-${element.id}`);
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
      await this.host.recordCheck(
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
              steps: [
                `Open ${route.url}`,
                `Submit ${describeElement(element)} without filling it in.`,
              ],
            },
      );
    } catch {
      await this.host.record(scanId, page, {
        checkId: 'form.required_validation',
        target: element.id,
        outcome: 'untested',
      });
    }
  }

  async testInvalidFormValue(
    scanId: string,
    page: Page,
    route: RouteRecord,
    element: ElementRecord,
    locator: ReturnType<Page['locator']>,
    limits: DiscoveryLimits,
    evidence: RouteEvidence,
  ): Promise<void> {
    const field = locator.locator('input[type="email"], input[type="url"], input[type="number"]').first();
    const submit = locator
      .locator('button[type="submit"], input[type="submit"], button:not([type])')
      .first();
    if ((await field.count()) === 0 || (await submit.count()) === 0 || !(await submit.isEnabled())) {
      await this.host.record(scanId, page, {
        checkId: 'form.invalid_value',
        target: element.id,
        outcome: 'untested',
      });
      return;
    }

    const type = (await field.getAttribute('type')) ?? 'email';
    const invalid = type === 'number' ? 'not-a-number' : type === 'url' ? 'not-a-url' : 'not-an-email';
    evidence.action = `Submit ${describeElement(element)} with an invalid ${type} value.`;
    try {
      await field.fill(invalid, { timeout: limits.navigationTimeoutMs });
      const beforeUrl = page.url();
      await submit.click({ timeout: limits.navigationTimeoutMs });
      await page.waitForTimeout(300);
      const afterText = await this.host.readBodyText(page);
      const rejected = /invalid|error|must be|required|enter a valid/i.test(afterText);
      const succeeded = /thanks|success|saved|submitted|received/i.test(afterText);
      const accepted = !rejected && (succeeded || page.url() !== beforeUrl);
      await this.host.recordCheck(
        scanId,
        page,
        'form.invalid_value',
        element.id,
        accepted
          ? {
              observation: `${describeElement(element)} accepted ${invalid} in a ${type} field.`,
              steps: [
                `Open ${route.url}`,
                `Enter ${invalid} in the ${type} field.`,
                `Submit ${describeElement(element)}.`,
              ],
            }
          : null,
      );
      if (!accepted) {
        const valid = type === 'number' ? '2' : type === 'url' ? 'https://example.com' : 'tester@example.com';
        await field.fill(valid, { timeout: limits.navigationTimeoutMs });
        await submit.click({ timeout: limits.navigationTimeoutMs });
        await page.waitForTimeout(300);
        const corrected = await this.host.readBodyText(page);
        const recovered =
          /thanks|success|saved|submitted|received/i.test(corrected) ||
          !/invalid|error|must be|enter a valid/i.test(corrected);
        await this.host.recordCheck(
          scanId,
          page,
          'form.correction',
          element.id,
          recovered
            ? null
            : {
                observation: `${describeElement(element)} still rejected a corrected ${type} value.`,
                steps: [
                  `Open ${route.url}`,
                  `Enter ${invalid} in the ${type} field.`,
                  'Submit and confirm the form rejects it.',
                  `Correct the value to ${valid} and submit again.`,
                ],
              },
        );
      }
    } catch {
      await this.host.record(scanId, page, {
        checkId: 'form.invalid_value',
        target: element.id,
        outcome: 'untested',
      });
    } finally {
      await this.host.reopenRoute(page, route, limits, evidence);
    }
  }
}
