import { Injectable } from '@nestjs/common';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { assertBrowserRequestAllowed } from '../applications/target-url.js';
import { startSsrfProxy, type SsrfProxy } from './ssrf-proxy.js';

@Injectable()
export class PlaywrightSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private proxy: SsrfProxy | null = null;
  private cancelled = false;
  private debuggingPort: number | null = null;

  isOpen(): boolean {
    return this.browser?.isConnected() === true;
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  getDebuggingPort(): number | null {
    return this.debuggingPort;
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.close();
  }

  resetCancellation(): void {
    this.cancelled = false;
  }

  async open(origin: string, options?: { remoteDebuggingPort?: number }): Promise<Page> {
    if (this.cancelled) {
      throw new Error('Browser session was cancelled.');
    }
    await this.close();
    const remoteDebuggingPort = options?.remoteDebuggingPort;
    this.debuggingPort = remoteDebuggingPort ?? null;
    this.proxy = await startSsrfProxy(origin);
    this.browser = await chromium.launch({
      headless: true,
      args: [
        `--proxy-server=http://127.0.0.1:${this.proxy.port}`,
        '--proxy-bypass-list=<-loopback>',
        ...(remoteDebuggingPort === undefined ? [] : [`--remote-debugging-port=${remoteDebuggingPort}`]),
      ],
    });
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
        );
        await route.continue();
      } catch {
        await route.abort();
      }
    });
    this.page = await this.context.newPage();
    return this.page;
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
