import { Injectable } from '@nestjs/common';
import type { Page } from 'playwright';
import {
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from '../applications/target-url.js';
import { PlaywrightSession } from '../browser/playwright-session.js';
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
  ): Promise<void> {
    const startedAt = Date.now();
    const origin = new URL(startUrl).origin;
    const visited = new Set<string>();
    const queue: QueueItem[] = [{ url: startUrl, depth: 0, source: 'seed' }];
    const completedLinks = resume?.completedLinks ?? {};

    this.scanControl.throwIfCancelled();
    await this.session.open(origin, { allowedOrigins });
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
            : await this.inspectPage(next, origin, limits);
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
  ): Promise<{ route: DiscoveredRouteDraft; links: string[] }> {
    const page = this.session.requirePage();
    let httpStatus: number | null = null;
    let title: string | null = null;

    try {
      const response = await page.goto(item.url, {
        waitUntil: 'domcontentloaded',
        timeout: limits.navigationTimeoutMs,
      });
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
      'a[href], button, input, select, textarea, form, [role="button"]',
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
