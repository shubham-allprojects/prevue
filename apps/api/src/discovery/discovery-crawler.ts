import { Injectable } from '@nestjs/common';
import type { Page } from 'playwright';
import {
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from '../applications/target-url.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
import type { ScanBrowser } from '../browser/scan-browser.js';
import { gotoWithRecovery, isDisconnectedFailure } from '../browser-testing/browser-recovery.js';
import { ScanControl } from '../scans/scan-control.js';
import { scanTimedOut } from '../scans/scan-progress.js';
import { shouldRethrowTransientFailure } from '../scans/scan-retry.js';
import type { DiscoveryLimits } from './discovery-limits.js';

export type DiscoveredElementDraft = {
  role: string;
  name: string | null;
  selectorHint: string;
  isInteractive: boolean;
};

export type DiscoveredRouteDraft = {
  url: string;
  httpStatus: number | null;
  title: string | null;
  discoverySource: string;
  elements: DiscoveredElementDraft[];
  recoveredNavigation?: { attempts: number; failure: string };
};

export class DiscoveryCancelledError extends Error {
  constructor() {
    super('Discovery was cancelled.');
    this.name = 'DiscoveryCancelledError';
  }
}

export class DiscoveryTimeoutError extends Error {
  constructor() {
    super('Discovery execution timed out.');
    this.name = 'DiscoveryTimeoutError';
  }
}

type QueueItem = {
  url: string;
  depth: number;
  source: string;
};

@Injectable()
export class DiscoveryCrawler {
  constructor(
    private readonly session: PlaywrightSession,
    private readonly scanControl: ScanControl,
  ) {}

  isBrowserOpen(): boolean {
    return this.session.isOpen();
  }

  async cancel(): Promise<void> {
    await this.session.cancel();
  }

  resetCancellation(): void {
    this.session.resetCancellation();
  }

  async crawl(
    startUrl: string,
    limits: DiscoveryLimits,
    onRoute: (route: DiscoveredRouteDraft, links: string[]) => Promise<void>,
    resume?: { completedLinks: Record<string, string[]> },
    allowedOrigins: readonly string[] = [],
    browser: ScanBrowser = 'chromium',
  ): Promise<void> {
    const startedAt = Date.now();
    const origin = new URL(startUrl).origin;
    const visited = new Set<string>();
    const queue: QueueItem[] = [{ url: startUrl, depth: 0, source: 'seed' }];
    const completedLinks = resume?.completedLinks ?? {};

    this.scanControl.throwIfCancelled();
    await this.session.open(origin, { allowedOrigins, browser });
    this.scanControl.throwIfCancelled();

    try {
      while (queue.length > 0) {
        this.assertActive(startedAt, limits.executionTimeoutMs);
        if (visited.size >= limits.maxPages) {
          break;
        }

        const next = queue.shift();
        if (next === undefined || visited.has(next.url)) {
          continue;
        }

        visited.add(next.url);
        const storedLinks = completedLinks[next.url];
        const pageResult =
          storedLinks !== undefined
            ? { route: null, links: storedLinks }
            : await this.inspectPage(next, origin, limits, allowedOrigins, browser);
        if (pageResult.route !== null) {
          await onRoute(pageResult.route, pageResult.links);
        }

        if (next.depth >= limits.maxDepth) {
          continue;
        }

        for (const link of pageResult.links) {
          if (!visited.has(link) && !queue.some((item) => item.url === link)) {
            queue.push({
              url: link,
              depth: next.depth + 1,
              source: 'internal_link',
            });
          }
        }
      }
    } finally {
      await this.session.close();
    }
  }

  private async inspectPage(
    item: QueueItem,
    origin: string,
    limits: DiscoveryLimits,
    allowedOrigins: readonly string[],
    browser: ScanBrowser,
    recoveredDisconnect = false,
  ): Promise<{ route: DiscoveredRouteDraft; links: string[] }> {
    const page = this.session.requirePage();
    let httpStatus: number | null = null;
    let title: string | null = null;
    let recoveredNavigation: DiscoveredRouteDraft['recoveredNavigation'];

    try {
      const recovery = await gotoWithRecovery(page, item.url, limits.navigationTimeoutMs);
      if (recovery.recovered) {
        recoveredNavigation = {
          attempts: recovery.attempts,
          failure: recovery.failure ?? 'transient navigation failure',
        };
      }
      const response = recovery.response;
      httpStatus = response?.status() ?? null;
      const finalUrl = await this.validateNavigableUrl(page.url(), origin);
      if (finalUrl !== item.url) {
        item = { ...item, url: finalUrl };
      }
      title = (await page.title()).trim() || null;
    } catch (error) {
      if (this.session.isCancelled() || this.scanControl.isCancelled()) {
        throw new DiscoveryCancelledError();
      }
      if (isDisconnectedFailure(error) && !recoveredDisconnect) {
        await this.session.open(origin, { allowedOrigins, browser });
        const retried = await this.inspectPage(
          item,
          origin,
          limits,
          allowedOrigins,
          browser,
          true,
        );
        if (retried.route !== null) {
          retried.route.recoveredNavigation = {
            attempts: 2,
            failure: error instanceof Error ? error.message.split('\n')[0] : 'browser disconnected',
          };
        }
        return retried;
      }
      if (item.source === 'seed' || shouldRethrowTransientFailure(error)) {
        throw error;
      }
      return {
        route: {
          url: item.url,
          httpStatus,
          title,
          discoverySource: item.source,
          elements: [],
        },
        links: [],
      };
    }

    const links = await this.collectInternalLinks(page, origin);
    const elements = await this.collectInteractiveElements(page);

    return {
      route: {
        url: item.url,
        httpStatus,
        title,
        discoverySource: item.source,
        elements,
        recoveredNavigation,
      },
      links,
    };
  }

  private async collectInternalLinks(page: Page, origin: string): Promise<string[]> {
    const hrefs = await page.$$eval('a[href]', (anchors) =>
      anchors
        .map((anchor) => (anchor as unknown as { href: string }).href)
        .filter((href) => href.length > 0),
    );

    const links: string[] = [];
    for (const href of hrefs) {
      try {
        const normalized = await this.validateNavigableUrl(href, origin);
        if (!links.includes(normalized)) {
          links.push(normalized);
        }
      } catch {
        // Skip off-origin, unsafe, or invalid links.
      }
    }
    return links;
  }

  private async collectInteractiveElements(page: Page): Promise<DiscoveredElementDraft[]> {
    const elements = await page.$$eval(
      'a[href], button, input, select, textarea, form, summary, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="combobox"]',
      (nodes) => {
        const drafts: Array<{
          role: string;
          name: string | null;
          selectorHint: string;
          isInteractive: boolean;
        }> = [];

        type DomNode = {
          tagName: string;
          id: string;
          textContent: string | null;
          parentElement: DomNode | null;
          children: ArrayLike<DomNode>;
          getAttribute(name: string): string | null;
        };

        const cssPath = (element: DomNode): string => {
          if (element.id) {
            return `${element.tagName.toLowerCase()}#${element.id}`;
          }
          const name = element.getAttribute('name');
          if (name) {
            return `${element.tagName.toLowerCase()}[name="${name}"]`;
          }
          const href = element.getAttribute('href');
          if (href) {
            return `${element.tagName.toLowerCase()}[href="${href}"]`;
          }
          const parent = element.parentElement;
          if (!parent) {
            return element.tagName.toLowerCase();
          }
          const siblings = Array.from(parent.children).filter(
            (child) => child.tagName === element.tagName,
          );
          const index = siblings.indexOf(element) + 1;
          return `${element.tagName.toLowerCase()}:nth-of-type(${index})`;
        };

        const accessibleName = (element: DomNode): string | null => {
          const labelled =
            element.getAttribute('aria-label') ??
            element.getAttribute('placeholder') ??
            element.getAttribute('name') ??
            element.getAttribute('value') ??
            element.textContent;
          const trimmed = labelled?.replace(/\s+/g, ' ').trim() ?? '';
          return trimmed.length > 0 ? trimmed.slice(0, 200) : null;
        };

        for (const rawNode of nodes) {
          const node = rawNode as unknown as DomNode;
          const tag = node.tagName.toLowerCase();
          const inputType = node.getAttribute('type')?.toLowerCase() ?? 'text';
          let role = tag;
          if (tag === 'a') {
            role = 'link';
          } else if (tag === 'button' || node.getAttribute('role') === 'button') {
            role = 'button';
          } else if (['tab', 'menuitem', 'switch'].includes(node.getAttribute('role') ?? '')) {
            role = node.getAttribute('role') ?? 'button';
          } else if (tag === 'summary' || node.getAttribute('role') === 'combobox') {
            role = 'button';
          } else if (tag === 'input' && ['button', 'submit', 'reset'].includes(inputType)) {
            role = 'button';
          } else if (tag === 'input') {
            role = 'input';
          } else if (tag === 'select') {
            role = 'select';
          } else if (tag === 'textarea') {
            role = 'textarea';
          } else if (tag === 'form') {
            role = 'form';
          }

          drafts.push({
            role,
            name: accessibleName(node),
            selectorHint: cssPath(node),
            isInteractive: true,
          });
        }

        return drafts;
      },
    );

    const unique = new Map<string, DiscoveredElementDraft>();
    for (const element of elements) {
      unique.set(`${element.role}:${element.selectorHint}`, element);
    }
    return [...unique.values()];
  }

  private async validateNavigableUrl(value: string, origin: string): Promise<string> {
    const normalized = await normalizeAndValidateTargetUrl(value);
    if (new URL(normalized).origin !== origin) {
      throw new TargetUrlValidationError('URL is outside the registered origin.');
    }
    return normalized;
  }

  private assertActive(startedAt: number, executionTimeoutMs: number): void {
    if (this.session.isCancelled() || this.scanControl.isCancelled()) {
      throw new DiscoveryCancelledError();
    }
    if (scanTimedOut(startedAt, executionTimeoutMs, this.scanControl.pausedDurationMs())) {
      throw new DiscoveryTimeoutError();
    }
  }
}
