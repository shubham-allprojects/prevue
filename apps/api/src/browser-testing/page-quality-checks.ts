import type { Page } from 'playwright';
import type { DiscoveryLimits } from '../discovery/discovery-limits.js';
import type { CheckResultDraft, Observation, RouteRecord } from './browser-testing.types.js';
import {
  collectPageQuality,
  interpretBusyIndicators,
  type PageQualityIssue,
} from './page-quality.js';

const BUSY_WAIT_MS = 4000;
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

export type PageQualityHost = {
  record(scanId: string, page: Page, result: CheckResultDraft): Promise<void>;
  recordCheck(
    scanId: string,
    page: Page,
    checkId: string,
    target: string,
    problem: Observation | null,
  ): Promise<void>;
};

export class PageQualityChecks {
  constructor(private readonly host: PageQualityHost) {}

  async inspect(
    scanId: string,
    page: Page,
    route: RouteRecord,
    limits: DiscoveryLimits,
  ): Promise<void> {
    await page
      .evaluate(() => {
        const store = window as Window & { __prevueLongTasks?: number[] };
        store.__prevueLongTasks = [];
        try {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              store.__prevueLongTasks?.push(entry.duration);
            }
          });
          observer.observe({ type: 'longtask', buffered: true });
        } catch {
          // Long-task timing is unavailable in this browser.
        }
      })
      .catch(() => undefined);
    await this.recordIssues(scanId, page, route.url, await this.readIssues(page));
    await this.checkBusy(scanId, page, route.url);
    await this.checkKeyboard(scanId, page, route.url);
    await this.checkResponsive(scanId, page, route.url);
    await this.checkLongTasks(scanId, page, route.url);
    await this.checkBackForward(scanId, page, route, limits);
  }

  private async checkLongTasks(scanId: string, page: Page, routeUrl: string): Promise<void> {
    const longest = await page
      .evaluate(async () => {
        const stored = (window as Window & { __prevueLongTasks?: number[] }).__prevueLongTasks ?? [];
        const entries = performance.getEntriesByType('longtask') as PerformanceEntry[];
        return Math.max(0, ...stored, ...entries.map((entry) => entry.duration));
      })
      .catch(() => 0);
    await this.host.recordCheck(
      scanId,
      page,
      'perf.long_task',
      `${routeUrl}#perf.long_task`,
      longest >= 200
        ? {
            observation: `A long JavaScript task lasted ${Math.round(longest)}ms on ${routeUrl}.`,
            steps: [`Open ${routeUrl}`, 'Measure long tasks in the browser performance timeline.'],
          }
        : null,
    );
  }

  private async readIssues(page: Page): Promise<PageQualityIssue[]> {
    const snapshot = await page.evaluate(collectPageQuality).catch(() => ({
      issues: [],
      busyIndicators: [],
    }));
    return snapshot.issues;
  }

  private async recordIssues(
    scanId: string,
    page: Page,
    routeUrl: string,
    issues: PageQualityIssue[],
  ): Promise<void> {
    const byCheck = new Map<string, PageQualityIssue>();
    for (const issue of issues) {
      if (!byCheck.has(issue.checkId)) {
        byCheck.set(issue.checkId, issue);
      }
    }
    const expected = [
      'ui.overflow',
      'ui.broken_image',
      'ui.clipped_text',
      'ui.overlap',
      'ui.hidden_content',
      'ui.covered',
      'ui.offscreen',
      'sec.dom.javascript_url',
      'sec.dom.reflected_query',
      'a11y.unnamed_control',
    ];
    const potential = ['sec.dom.unsafe_blank', 'sec.dom.inline_handler'];
    for (const checkId of expected) {
      const issue = byCheck.get(checkId);
      await this.host.recordCheck(
        scanId,
        page,
        checkId,
        `${routeUrl}#${checkId}`,
        issue
          ? {
              observation: issue.observation,
              steps: [`Open ${routeUrl}`, 'Inspect the rendered page for the recorded problem.'],
            }
          : null,
      );
    }
    for (const checkId of potential) {
      const issue = byCheck.get(checkId);
      if (issue === undefined) {
        await this.host.record(scanId, page, {
          checkId,
          target: `${routeUrl}#${checkId}`,
          outcome: 'pass',
        });
        continue;
      }
      await this.host.record(scanId, page, {
        checkId,
        target: `${routeUrl}#${checkId}`,
        outcome: 'potential_issue',
        observation: issue.observation,
        steps: [`Open ${routeUrl}`, 'Inspect the recorded security observation.'],
      });
    }
  }

  private async checkBusy(scanId: string, page: Page, routeUrl: string): Promise<void> {
    const first = await page.evaluate(collectPageQuality).catch(() => ({
      issues: [],
      busyIndicators: [] as string[],
    }));
    if (first.busyIndicators.length === 0) {
      await this.host.record(scanId, page, {
        checkId: 'ui.loading_stuck',
        target: `${routeUrl}#ui.loading_stuck`,
        outcome: 'pass',
      });
      return;
    }
    await page.waitForTimeout(BUSY_WAIT_MS);
    const later = await page.evaluate(collectPageQuality).catch(() => first);
    const problem = interpretBusyIndicators(later.busyIndicators, BUSY_WAIT_MS);
    await this.host.recordCheck(
      scanId,
      page,
      'ui.loading_stuck',
      `${routeUrl}#ui.loading_stuck`,
      problem
        ? {
            observation: problem.observation,
            steps: [`Open ${routeUrl}`, 'Wait for the loading indicator to finish.'],
          }
        : null,
    );
  }

  private async checkKeyboard(scanId: string, page: Page, routeUrl: string): Promise<void> {
    const reachable = new Set<string>();
    let missingFocus: string | null = null;
    // Focusing the document starts Tab from the top without activating a control under the pointer.
    await page
      .evaluate(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        if (!document.body.hasAttribute('tabindex')) {
          document.body.setAttribute('tabindex', '-1');
        }
        document.body.focus();
      })
      .catch(() => undefined);
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || active === document.body) {
          return null;
        }
        const style = window.getComputedStyle(active);
        return {
          name: (active.getAttribute('aria-label') || active.innerText || active.id || active.tagName)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80),
          tag: active.tagName.toLowerCase(),
          outline: style.outlineStyle !== 'none' && style.outlineWidth !== '0px',
          shadow: style.boxShadow !== 'none',
        };
      });
      if (focused === null) {
        continue;
      }
      reachable.add(`${focused.tag}:${focused.name}`);
      if (
        missingFocus === null &&
        (focused.tag === 'button' || focused.tag === 'a') &&
        !focused.outline &&
        !focused.shadow
      ) {
        missingFocus = focused.name || focused.tag;
      }
    }

    const missing = await page.evaluate((seen) => {
      const names = new Set(seen);
      const controls = Array.from(
        document.querySelectorAll('button, a[href], input, select, textarea, [role="tab"]'),
      ).filter((node) => {
        const style = window.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          rect.width > 0 &&
          rect.height > 0 &&
          !(node as HTMLButtonElement).disabled
        );
      });
      for (const node of controls.slice(0, 30)) {
        const html = node as HTMLElement;
        const name = (html.getAttribute('aria-label') || html.innerText || html.id || html.tagName)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
        if (!names.has(`${html.tagName.toLowerCase()}:${name}`) && html.tabIndex >= 0) {
          return name || html.tagName.toLowerCase();
        }
      }
      return null;
    }, [...reachable]);

    await this.host.recordCheck(
      scanId,
      page,
      'a11y.keyboard',
      `${routeUrl}#a11y.keyboard`,
      missing
        ? {
            observation: `${missing} is visible and enabled, but keyboard Tab did not reach it.`,
            steps: [`Open ${routeUrl}`, 'Press Tab through the page controls.'],
          }
        : null,
    );
    await this.host.recordCheck(
      scanId,
      page,
      'a11y.focus_visible',
      `${routeUrl}#a11y.focus_visible`,
      missingFocus
        ? {
            observation: `${missingFocus} received keyboard focus without a visible outline or shadow.`,
            steps: [
              `Open ${routeUrl}`,
              'Press Tab until the control is focused.',
              'Look for a focus indicator.',
            ],
          }
        : null,
    );
  }

  private async checkResponsive(scanId: string, page: Page, routeUrl: string): Promise<void> {
    const original = page.viewportSize() ?? DESKTOP;
    try {
      await page.setViewportSize(MOBILE);
      await page.waitForTimeout(200);
      const mobile = await page.evaluate(collectPageQuality);
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.waitForTimeout(200);
      const tablet = await page.evaluate(collectPageQuality);
      const problem =
        mobile.issues.find((issue) => issue.checkId === 'ui.overflow' || issue.checkId === 'ui.covered') ??
        tablet.issues.find((issue) => issue.checkId === 'ui.overflow' || issue.checkId === 'ui.hidden_content') ??
        mobile.issues.find((issue) => issue.checkId === 'ui.hidden_content') ??
        null;
      await this.host.recordCheck(
        scanId,
        page,
        'ui.responsive',
        `${routeUrl}#ui.responsive`,
        problem
          ? {
              observation: `At 390px width, ${problem.observation}`,
              steps: [`Open ${routeUrl}`, 'Resize the viewport to a phone width.', 'Inspect the layout.'],
            }
          : null,
      );
    } finally {
      await page.setViewportSize(original).catch(() => undefined);
    }
  }

  private async checkBackForward(
    scanId: string,
    page: Page,
    route: RouteRecord,
    limits: DiscoveryLimits,
  ): Promise<void> {
    const href = await page
      .locator('a[href]')
      .evaluateAll((anchors) =>
        anchors
          .map((anchor) => (anchor as HTMLAnchorElement).href)
          .find((value) => {
            try {
              const next = new URL(value);
              return (
                next.origin === location.origin &&
                (next.pathname !== location.pathname || next.search !== location.search)
              );
            } catch {
              return false;
            }
          }),
      )
      .catch(() => undefined);
    if (href === undefined) {
      await this.host.record(scanId, page, {
        checkId: 'nav.back_forward',
        target: `${route.url}#nav.back_forward`,
        outcome: 'untested',
      });
      return;
    }
    const start = page.url();
    try {
      await page.goto(href, { waitUntil: 'domcontentloaded', timeout: limits.navigationTimeoutMs });
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: limits.navigationTimeoutMs });
      await page.waitForURL(start, { timeout: limits.navigationTimeoutMs }).catch(() => undefined);
      const afterBack = page.url();
      await page.goForward({ waitUntil: 'domcontentloaded', timeout: limits.navigationTimeoutMs });
      await page.waitForURL(href, { timeout: limits.navigationTimeoutMs }).catch(() => undefined);
      const afterForward = page.url();
      const failed = afterBack !== start || afterForward !== href;
      await this.host.recordCheck(
        scanId,
        page,
        'nav.back_forward',
        `${route.url}#nav.back_forward`,
        failed
          ? {
              observation: `Back returned ${afterBack} and forward returned ${afterForward}.`,
              steps: [`Open ${route.url}`, `Open ${href}`, 'Use the browser Back and Forward buttons.'],
            }
          : null,
      );
    } catch {
      await this.host.record(scanId, page, {
        checkId: 'nav.back_forward',
        target: `${route.url}#nav.back_forward`,
        outcome: 'untested',
      });
    } finally {
      await page.goto(route.url, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      }).catch(() => undefined);
    }
  }
}
