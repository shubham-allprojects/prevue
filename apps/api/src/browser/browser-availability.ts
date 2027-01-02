import { chromium, firefox, webkit, type BrowserType } from 'playwright';
import { SCAN_BROWSERS, type ScanBrowser } from './scan-browser.js';

export type BrowserAvailability = {
  browser: ScanBrowser;
  available: boolean;
  reason: string | null;
};

const DETECT_TIMEOUT_MS = 30_000;

export async function detectLaunchableBrowsers(): Promise<BrowserAvailability[]> {
  const results: BrowserAvailability[] = [];
  for (const browser of SCAN_BROWSERS) {
    results.push(await detectBrowser(browser));
  }
  return results;
}

async function detectBrowser(browser: ScanBrowser): Promise<BrowserAvailability> {
  const engine = browserEngine(browser);
  let launched: Awaited<ReturnType<BrowserType['launch']>> | null = null;
  try {
    launched = await engine.launch({
      headless: true,
      handleSIGINT: false,
      timeout: DETECT_TIMEOUT_MS,
    });
    if (!launched.isConnected()) {
      return {
        browser,
        available: false,
        reason: `${browser} disconnected during startup.`,
      };
    }
    const context = await launched.newContext();
    const page = await context.newPage();
    await page.close();
    await context.close();
    return { browser, available: true, reason: null };
  } catch (error) {
    return {
      browser,
      available: false,
      reason: launchFailureReason(browser, error),
    };
  } finally {
    await launched?.close().catch(() => undefined);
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

function launchFailureReason(browser: ScanBrowser, error: unknown): string {
  if (!(error instanceof Error)) {
    return `${browser} could not be launched.`;
  }
  const detail = error.message
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('at '))
    .slice(0, 8)
    .join(' ');
  if (detail.length === 0) {
    return `${browser} could not be launched.`;
  }
  return `${browser} could not be launched. ${detail.slice(0, 500)}`;
}
