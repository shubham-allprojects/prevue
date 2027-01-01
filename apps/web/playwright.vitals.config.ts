import { defineConfig, devices } from '@playwright/test';

const webPort = 3120;
// The production build always uses this address for the API. Playwright stops with an error when
// the real Prevue API is already running there, so live data is never used.
const apiPort = 3101;

export default defineConfig({
  testDir: './e2e/vitals',
  workers: 1,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${webPort}` },
  webServer: [
    {
      command: 'node --experimental-strip-types ./e2e/mock-server.ts',
      url: `http://127.0.0.1:${apiPort}/__mock/health`,
      reuseExistingServer: false,
      env: { MOCK_API_PORT: String(apiPort) },
    },
    {
      command: `pnpm exec next start --port ${webPort} --hostname localhost`,
      url: `http://localhost:${webPort}`,
      reuseExistingServer: false,
    },
  ],
});
