import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const runDir = resolve(import.meta.dirname, '.e2e-data', `run-${Date.now()}-${process.pid}`);

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/setup/e2e-global-setup.ts'],
    setupFiles: ['./test/setup/e2e-isolate-storage.ts'],
    // These values take precedence over apps/api/.env, because dotenv keeps existing variables.
    env: {
      PREVUE_E2E_RUN_DIR: runDir,
      PREVUE_DATA_DIR: runDir,
      DATABASE_URL: `file:${resolve(runDir, 'unassigned.db').replaceAll('\\', '/')}`,
      OPENAI_API_KEY: '',
      IS_LOCAL: 'true',
      PREVUE_BACKUP_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    },
    testTimeout: 300000,
    hookTimeout: 180000,
    fileParallelism: false,
  },
});
