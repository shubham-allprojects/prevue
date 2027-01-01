import { execSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TestProject } from 'vitest/node';
import { E2E_DATA_ROOT, requireRunDir, TEMPLATE_DATABASE, toDatabaseUrl } from './e2e-storage.js';

// Migrates one empty template database per run. Each test file gets its own copy.
export default function setup(project: TestProject): () => void {
  const runDir = requireRunDir(project.config.env.PREVUE_E2E_RUN_DIR);
  mkdirSync(runDir, { recursive: true });

  execSync('pnpm exec prisma migrate deploy', {
    cwd: resolve(import.meta.dirname, '../..'),
    env: {
      ...process.env,
      PREVUE_DATA_DIR: runDir,
      DATABASE_URL: toDatabaseUrl(resolve(runDir, TEMPLATE_DATABASE)),
    },
    stdio: 'pipe',
  });

  return () => {
    rmSync(requireRunDir(runDir), {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
    if (readdirSync(E2E_DATA_ROOT).length === 0) {
      rmdirSync(E2E_DATA_ROOT);
    }
  };
}
