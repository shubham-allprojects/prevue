import { defineConfig, devices } from '@playwright/test';

const webPort = 3110;
const mockApiOrigin = 'http://127.0.0.1:3111';
const baseURL = `http://localhost:${webPort}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'node --experimental-strip-types ./e2e/mock-server.ts',
      url: `${mockApiOrigin}/__mock/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `pnpm exec next dev --port ${webPort} --hostname localhost`,
      url: baseURL,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...(process.env as Record<string, string>),
        NEXT_PUBLIC_API_URL: mockApiOrigin,
      },
    },
  ],
});
