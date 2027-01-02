import { Injectable } from '@nestjs/common';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type Page,
  type Request,
} from 'playwright';
import { parseScanBrowser, type ScanBrowser } from './scan-browser.js';
import { assertBrowserRequestAllowed } from '../applications/target-url.js';
import { BLOCKED_HEADER, isPolicyBlock, startSsrfProxy, type SsrfProxy } from './ssrf-proxy.js';

const PAGE_DEPENDENCIES = new Set(['fetch', 'xhr', 'script', 'eventsource', 'stylesheet']);

@Injectable()
export class PlaywrightSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private proxy: SsrfProxy | null = null;
  private cancelled = false;
  private debuggingPort: number | null = null;
  private blockedRequests = new WeakSet<Request>();
  private blockedUrls = new Set<string>();
  private blockedDependencies = 0;
  private browserName: ScanBrowser = 'chromium';

  isOpen(): boolean {
    return this.browser?.isConnected() === true;
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  getDebuggingPort(): number | null {
    return this.debuggingPort;
  }

  browserKind(): ScanBrowser {
    return this.browserName;
  }

  useBrowser(value: unknown): void {
    this.browserName = parseScanBrowser(value);
  }

  // True when Prevue's own network policy stopped the request, so it says nothing about the application.
  wasBlocked(request: Request): boolean {
    return this.blockedRequests.has(request);
  }

  isBlockedUrl(url: string): boolean {
    return this.blockedUrls.has(url);
  }

  // Counts blocked scripts and API calls, whose absence can break the page under test.
  blockedDependencyCount(): number {
    return this.blockedDependencies;
  }

  private markBlocked(request: Request): void {
    if (this.blockedRequests.has(request)) {
      return;
    }
    this.blockedRequests.add(request);
    for (
      let current: Request | null = request;
      current !== null;
      current = current.redirectedFrom()
    ) {
      this.blockedUrls.add(current.url());
    }
    if (PAGE_DEPENDENCIES.has(request.resourceType())) {
      this.blockedDependencies += 1;
    }
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.close();
  }

  resetCancellation(): void {
    this.cancelled = false;
  }

  async open(
    origin: string,
    options?: {
      remoteDebuggingPort?: number;
      allowedOrigins?: readonly string[];
      browser?: ScanBrowser;
    },
  ): Promise<Page> {
    if (this.cancelled) {
      throw new Error('Browser session was cancelled.');
    }
    await this.close();
    this.browserName = options?.browser ?? this.browserName;
    const remoteDebuggingPort = options?.remoteDebuggingPort;
    const allowedOrigins = options?.allowedOrigins ?? [];
    this.debuggingPort = remoteDebuggingPort ?? null;
    this.blockedRequests = new WeakSet();
    this.blockedUrls = new Set();
    this.blockedDependencies = 0;
    try {
      this.proxy = await startSsrfProxy(origin, allowedOrigins);
      const engine = browserEngine(this.browserName);
      const proxyServer = `http://127.0.0.1:${this.proxy.port}`;
      try {
        this.browser = await engine.launch({
          headless: true,
          handleSIGINT: false,
          timeout: 30_000,
          ...(this.browserName === 'chromium'
            ? {
                args: [
                  `--proxy-server=${proxyServer}`,
                  '--proxy-bypass-list=<-loopback>',
                  ...(remoteDebuggingPort === undefined
                    ? []
                    : [`--remote-debugging-port=${remoteDebuggingPort}`]),
                ],
              }
            : { proxy: { server: proxyServer } }),
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message.split('\n')[0] : 'launch failed';
        throw new Error(`${this.browserName} could not be launched. ${detail}`, { cause: error });
      }
      if (this.browser === null || !this.browser.isConnected()) {
        throw new Error(`${this.browserName} could not be launched. The browser disconnected during startup.`);
      }
      if (this.cancelled) {
        throw new Error('Browser session was cancelled.');
      }
      this.context = await this.browser.newContext({
        javaScriptEnabled: true,
        bypassCSP: false,
      });
      await this.context.route('**/*', async (route) => {
        const request = route.request();
        try {
          await assertBrowserRequestAllowed(
            request.url(),
            origin,
            request.resourceType() === 'document' || request.isNavigationRequest(),
            allowedOrigins,
          );
          await route.continue();
        } catch (error) {
          if (isPolicyBlock(error)) {
            this.markBlocked(request);
          }
          await route.abort();
        }
      });
      // Redirects are not routed again, so the proxy reports those blocks with a response header.
      this.context.on('response', (response) => {
        if (response.headers()[BLOCKED_HEADER] !== undefined) {
          this.markBlocked(response.request());
        }
      });
      this.page = await this.context.newPage();
      return this.page;
    } catch (error) {
      if (this.cancelled) {
        throw new Error('Browser session was cancelled.', { cause: error });
      }
      throw error;
    }
  }

  requirePage(): Page {
    if (this.page === null) {
      throw new Error('Browser page is not available.');
    }
    return this.page;
  }

  async close(): Promise<void> {
    const page = this.page;
    const context = this.context;
    const browser = this.browser;
    const proxy = this.proxy;
    this.page = null;
    this.context = null;
    this.browser = null;
    this.proxy = null;
    this.debuggingPort = null;

    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await proxy?.close().catch(() => undefined);
  }
}

function browserEngine(name: ScanBrowser): BrowserType {
  if (name === 'firefox') {
    return firefox;
  }
  if (name === 'webkit') {
    return webkit;
  }
  return chromium;
}
