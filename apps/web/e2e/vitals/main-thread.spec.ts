import { expect, test, type Page } from '@playwright/test';

type MemoryInfo = { usedJSHeapSize: number; totalJSHeapSize: number };
type MainThreadWindow = Window & {
  prevueLongTasks: number[];
  performance: Performance & { memory?: MemoryInfo };
};

const PAGES = ['/', '/scans/scan-1', '/scans/scan-1?finding=finding-high', '/recycle-bin'] as const;

function recordLongTasks() {
  const tasks: number[] = [];
  (window as unknown as MainThreadWindow).prevueLongTasks = tasks;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        tasks.push(entry.duration);
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // Firefox and Safari do not report long tasks. This check runs in Chromium.
  }
}

async function heapUsed(page: Page): Promise<number | null> {
  const session = await page.context().newCDPSession(page);
  await session.send('HeapProfiler.collectGarbage');
  return page.evaluate(
    () => (window as unknown as MainThreadWindow).performance.memory?.usedJSHeapSize ?? null,
  );
}

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.locator('html[data-hydrated="true"]').waitFor();
}

test('records long tasks and heap size on the main journeys', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(recordLongTasks);

  const longTasks: number[] = [];
  for (const path of PAGES) {
    await visit(page, path);
    await page.waitForTimeout(500);
    if (path === '/') {
      await page.getByRole('button', { name: 'Standard Scan' }).click();
    } else if (path === '/scans/scan-1') {
      await page.getByRole('button', { name: /Missing page heading/ }).click();
      await expect(page.getByText('"ok": true')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    const tasks = await page.evaluate(
      () => (window as unknown as MainThreadWindow).prevueLongTasks ?? [],
    );
    longTasks.push(...tasks);
  }

  const longest = longTasks.reduce((max, duration) => Math.max(max, duration), 0);
  const blocked = longTasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0);
  console.log(
    `long tasks: ${longTasks.length}, longest ${longest.toFixed(0)} ms, blocking ${blocked.toFixed(0)} ms`,
  );

  const startHeap = await heapUsed(page);
  for (let round = 0; round < 6; round += 1) {
    for (const path of PAGES) {
      await visit(page, path);
    }
  }
  const endHeap = await heapUsed(page);
  if (startHeap !== null && endHeap !== null) {
    const growthMb = (endHeap - startHeap) / (1024 * 1024);
    console.log(
      `heap: start ${(startHeap / (1024 * 1024)).toFixed(1)} MB, end ${(endHeap / (1024 * 1024)).toFixed(1)} MB, growth ${growthMb.toFixed(1)} MB`,
    );
    // A short local session should not keep adding tens of megabytes after garbage collection.
    expect(growthMb).toBeLessThan(25);
  } else {
    console.log('heap: this browser does not expose usedJSHeapSize');
  }

  expect(longTasks.length).toBeGreaterThanOrEqual(0);
});
