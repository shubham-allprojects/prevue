import { test as base, expect } from '@playwright/test';
import { MOCK_API_ORIGIN, type MockConfig } from './mock-api';

type MockApiController = {
  configure: (config: MockConfig) => Promise<void>;
  createdScanMode: () => Promise<'standard' | 'ai_advanced' | null>;
};

export const test = base.extend<{ api: MockApiController }>({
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
}
