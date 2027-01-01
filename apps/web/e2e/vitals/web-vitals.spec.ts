import { expect, test, type Page } from '@playwright/test';
import { percentile75 } from '../../lib/web-vitals';

// Google's limits for a "good" result.
const LIMITS = { lcpMs: 2500, cls: 0.1, inpMs: 200 };
const VISITS = 5;

type Vitals = { lcpMs: number; cls: number; inpMs: number };
type VitalsWindow = Window & { prevueVitals: Vitals };
type Condition = {
  name: string;
  viewport: { width: number; height: number };
  cpuRate?: number;
  network?: { downloadKbps: number; uploadKbps: number; latencyMs: number };
  enforceLimits: boolean;
};

function recordVitals() {
  const vitals: Vitals = { lcpMs: 0, cls: 0, inpMs: 0 };
  (window as unknown as VitalsWindow).prevueVitals = vitals;
  let sessionValue = 0;
  let sessionStart = 0;
  let lastShift = 0;
  const observe = (
    type: string,
    read: (entry: PerformanceEntry) => void,
    extra?: PerformanceObserverInit,
  ) => {
    new PerformanceObserver((list) => list.getEntries().forEach(read)).observe({
      type,
      buffered: true,
      ...extra,
    });
  };
  observe('largest-contentful-paint', (entry) => {
    vitals.lcpMs = entry.startTime;
  });
  observe('layout-shift', (entry) => {
    const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
    if (shift.hadRecentInput) {
      return;
    }
    if (
      sessionValue &&
      entry.startTime - lastShift < 1000 &&
      entry.startTime - sessionStart < 5000
    ) {
      sessionValue += shift.value;
    } else {
      sessionValue = shift.value;
      sessionStart = entry.startTime;
    }
    lastShift = entry.startTime;
    vitals.cls = Math.max(vitals.cls, sessionValue);
  });
  observe(
    'event',
    (entry) => {
      if ((entry as PerformanceEntry & { interactionId: number }).interactionId > 0) {
        vitals.inpMs = Math.max(vitals.inpMs, entry.duration);
      }
    },
    { durationThreshold: 16 } as PerformanceObserverInit,
  );
}

async function firstLoadScriptKb(page: Page, html: string): Promise<number> {
  const paths = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]);
  return page
    .evaluate((sources) => {
      const wanted = new Set(sources.map((source) => new URL(source, location.href).href));
      return performance
        .getEntriesByType('resource')
        .filter((entry) => wanted.has(entry.name))
        .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0);
    }, paths)
    .then((bytes) => bytes / 1024);
}

const scenarios: Array<{ path: string; ready: RegExp; interact: (page: Page) => Promise<void> }> = [
  {
    path: '/',
    ready: /Showing 1-10 of 11 scans/,
    interact: async (page) => {
      await page.getByRole('button', { name: 'Standard Scan' }).click();
      await page.getByLabel('Application URL').pressSequentially('example');
      await page.getByRole('button', { name: 'Next page' }).click();
      await expect(page).toHaveURL('/?page=2');
    },
  },
  {
    path: '/scans/scan-1',
    ready: /Missing page heading/,
    interact: async (page) => {
      await page.getByRole('button', { name: 'Export Fix Report' }).click();
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: /Missing page heading/ }).click();
      await expect(page.getByText('"ok": true')).toBeVisible();
    },
  },
  {
    path: '/scans/scan-1?finding=finding-high',
    ready: /"ok": true/,
    interact: async (page) => {
      await page.getByRole('button', { name: /Hide evidence/i }).click();
    },
  },
  {
    path: '/recycle-bin',
    ready: /archived\.example\.com/,
    interact: async (page) => {
      await page.getByRole('radio', { name: 'Light' }).click();
      await expect(page.getByRole('radio', { name: 'Light' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
    },
  },
];

const conditions: Condition[] = [
  { name: 'desktop', viewport: { width: 1280, height: 800 }, enforceLimits: true },
  { name: 'mobile', viewport: { width: 390, height: 844 }, enforceLimits: true },
  {
    name: 'mobile slow CPU and network',
    viewport: { width: 390, height: 844 },
    cpuRate: 4,
    // Chrome DevTools Slow 4G.
    network: { downloadKbps: 1600, uploadKbps: 750, latencyMs: 150 },
    enforceLimits: false,
  },
];

async function applyCondition(page: Page, condition: Condition): Promise<void> {
  await page.setViewportSize(condition.viewport);
  if (!condition.cpuRate && !condition.network) {
    return;
  }
  const session = await page.context().newCDPSession(page);
  if (condition.cpuRate) {
    await session.send('Emulation.setCPUThrottlingRate', { rate: condition.cpuRate });
  }
  if (condition.network) {
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: condition.network.latencyMs,
      downloadThroughput: (condition.network.downloadKbps * 1024) / 8,
      uploadThroughput: (condition.network.uploadKbps * 1024) / 8,
    });
  }
}

async function measureVisit(
  page: Page,
  path: string,
  ready: RegExp,
  interact: (page: Page) => Promise<void>,
): Promise<Vitals & { scriptKb: number }> {
  await page.addInitScript(recordVitals);
  const response = await page.goto(path);
  await expect(page.getByText(ready).first()).toBeVisible();
  await page.waitForTimeout(500);
  const scriptKb = await firstLoadScriptKb(page, (await response?.text()) ?? '');
  await interact(page);
  await page.waitForTimeout(500);
  const vitals = await page.evaluate(() => (window as unknown as VitalsWindow).prevueVitals);
  return { ...vitals, scriptKb };
}

for (const condition of conditions) {
  for (const { path, ready, interact } of scenarios) {
    test(`Core Web Vitals for ${path} on ${condition.name}`, async ({ page }) => {
      test.setTimeout(condition.network ? 120_000 : 60_000);
      await applyCondition(page, condition);

      const visits: Array<Vitals & { scriptKb: number }> = [];
      for (let visit = 0; visit < VISITS; visit += 1) {
        visits.push(await measureVisit(page, path, ready, interact));
      }

      const lcpMs = percentile75(visits.map((visit) => visit.lcpMs));
      const cls = percentile75(visits.map((visit) => visit.cls));
      const inpMs = percentile75(visits.map((visit) => visit.inpMs).filter((value) => value > 0));
      const scriptKb = percentile75(visits.map((visit) => visit.scriptKb));

      console.log(
        `${condition.name} ${path}: p75 LCP ${lcpMs?.toFixed(0)} ms, CLS ${cls?.toFixed(3)}, ` +
          `INP ${inpMs?.toFixed(0) ?? 'n/a'} ms, first-load scripts ${scriptKb?.toFixed(1)} KB`,
      );

      expect(lcpMs).toBeGreaterThan(0);
      expect(inpMs).toBeGreaterThan(0);
      if (condition.enforceLimits) {
        expect(lcpMs).toBeLessThanOrEqual(LIMITS.lcpMs);
        expect(cls).toBeLessThanOrEqual(LIMITS.cls);
        expect(inpMs).toBeLessThanOrEqual(LIMITS.inpMs);
      }
    });
  }
}
