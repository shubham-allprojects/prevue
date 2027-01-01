import { test as base, expect } from '@playwright/test';
import { MOCK_API_ORIGIN, type MockConfig } from './mock-api';

type MockApiController = {
  configure: (config: MockConfig) => Promise<void>;
  createdScanMode: () => Promise<'standard' | 'ai_advanced' | null>;
};

async function waitForHydration(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('html[data-hydrated="true"]').waitFor();
}

export const test = base.extend<{ api: MockApiController }>({
  page: async ({ page }, run) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const response = await goto(url, options);
      // A commit-only navigation is used to catch the loading skeleton before hydration.
      if (options?.waitUntil !== 'commit') {
        await waitForHydration(page);
      }
      return response;
    };
    await run(page);
  },
  api: [
    async ({ request }, run) => {
      await request.post(`${MOCK_API_ORIGIN}/__mock/reset`);
      await run({
        configure: async (config) => {
          await request.post(`${MOCK_API_ORIGIN}/__mock/config`, { data: config });
        },
        createdScanMode: async () => {
          const response = await request.get(`${MOCK_API_ORIGIN}/__mock/state`);
          const body = (await response.json()) as {
            createdScanMode: 'standard' | 'ai_advanced' | null;
          };
          return body.createdScanMode;
        },
      });
    },
    { auto: true },
  ],
});

export { expect };

export async function openCompletedScan(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('link', { name: /https:\/\/example.com\// }).click();
  await expect(page.getByRole('heading', { name: 'https://example.com/' })).toBeVisible();
  await waitForHydration(page);
}
