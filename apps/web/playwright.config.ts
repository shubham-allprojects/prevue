import { defineConfig, devices } from '@playwright/test';

const webPort = 3110;
const mockApiOrigin = 'http://127.0.0.1:3111';
const baseURL = `http://localhost:${webPort}`;

export default defineConfig({
  testDir: './e2e',
  // Measured against the production build. See playwright.vitals.config.ts.
  testIgnore: 'vitals/**',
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
  // One project for each engine in the supported browsers. See README.md. Edge uses Chromium.
  // Mobile projects run the main journeys only. Desktop projects run the full suite.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 5'] },
      testMatch:
        /(?:page-load|scan-history|scan-selection|findings-filters|finding-drawer|export-report|recycle-bin|responsive-keyboard|keyboard-journeys|url-validation)\.spec\.ts/,
    },
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 12'] },
      testMatch:
        /(?:page-load|scan-history|scan-selection|findings-filters|finding-drawer|export-report|recycle-bin|responsive-keyboard|keyboard-journeys|url-validation)\.spec\.ts/,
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
        PREVUE_E2E: '1',
      },
    },
  ],
});
