import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { closeRateLimitStore, rateLimitMiddleware, resetRateLimitBuckets } from './rate-limit.js';

const execFileAsync = promisify(execFile);

function prepareStore(): string {
  const dataDir = mkdtempSync(resolve(tmpdir(), 'prevue-rate-limit-'));
  mkdirSync(resolve(dataDir, 'evidence'), { recursive: true });
  const databasePath = resolve(dataDir, 'prevue.db');
  const database = new DatabaseSync(databasePath);
  database.exec(`
    CREATE TABLE "RateLimitBucket" (
      "key" TEXT NOT NULL PRIMARY KEY,
      "count" INTEGER NOT NULL,
      "resetAt" INTEGER NOT NULL
    );
  `);
  database.close();
  vi.stubEnv('PREVUE_PUBLIC', '1');
  vi.stubEnv('PREVUE_DATA_DIR', dataDir);
  vi.stubEnv('DATABASE_URL', `file:${databasePath.replaceAll('\\', '/')}`);
  return dataDir;
}

function run(method: string, options: { remoteAddress?: string; forwardedFor?: string } = {}) {
  const response = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json() {
      return this;
    },
    setHeader() {
      return this;
    },
  };
  let continued = false;
  rateLimitMiddleware(
    {
      method,
      socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
      headers:
        options.forwardedFor === undefined ? {} : { 'x-forwarded-for': options.forwardedFor },
    } as never,
    response as never,
    () => {
      continued = true;
    },
  );
  return { status: response.statusCode, continued };
}

describe('rateLimitMiddleware', () => {
  let dataDir: string | undefined;

  beforeEach(() => {
    vi.stubEnv('PREVUE_PUBLIC', '');
  });

  afterEach(() => {
    if (dataDir !== undefined) {
      resetRateLimitBuckets();
      closeRateLimitStore();
      rmSync(dataDir, { recursive: true, force: true });
      dataDir = undefined;
    }
    vi.unstubAllEnvs();
  });

  it('does nothing outside public mode', () => {
    expect(run('POST')).toEqual({ status: 200, continued: true });
  });

  it('returns 429 after the public write limit', () => {
    dataDir = prepareStore();
    for (let index = 0; index < 30; index += 1) {
      expect(run('POST', { forwardedFor: '203.0.113.8' }).continued).toBe(true);
    }
    expect(run('POST', { forwardedFor: '203.0.113.8' })).toEqual({ status: 429, continued: false });
  });

  it('keeps the public write limit after the process store is reopened', () => {
    dataDir = prepareStore();
    for (let index = 0; index < 30; index += 1) {
      expect(run('POST', { forwardedFor: '203.0.113.8' }).continued).toBe(true);
    }
    closeRateLimitStore();
    expect(run('POST', { forwardedFor: '203.0.113.8' })).toEqual({ status: 429, continued: false });
  });

  it('returns 429 after the public read limit', () => {
    dataDir = prepareStore();
    for (let index = 0; index < 120; index += 1) {
      expect(run('GET', { forwardedFor: '203.0.113.9' }).continued).toBe(true);
    }
    expect(run('GET', { forwardedFor: '203.0.113.9' })).toEqual({ status: 429, continued: false });
  });

  it('ignores a forwarded client address unless the TCP peer is a trusted proxy', () => {
    dataDir = prepareStore();
    for (let index = 0; index < 30; index += 1) {
      expect(
        run('POST', { remoteAddress: '198.51.100.20', forwardedFor: '203.0.113.8' }).continued,
      ).toBe(true);
    }
    expect(run('POST', { remoteAddress: '198.51.100.20', forwardedFor: '203.0.113.8' })).toEqual({
      status: 429,
      continued: false,
    });
    expect(run('POST', { remoteAddress: '198.51.100.21', forwardedFor: '203.0.113.8' })).toEqual({
      status: 200,
      continued: true,
    });
  });

  it('keeps the public write limit when two processes update the same IP together', async () => {
    dataDir = prepareStore();
    const workerPath = resolve(dataDir, 'rate-limit-worker.mjs');
    const loaderPath = resolve(dataDir, 'ts-js-loader.mjs');
    const rateLimitUrl = pathToFileURL(resolve(import.meta.dirname, 'rate-limit.ts')).href;
    writeFileSync(
      loaderPath,
      `export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.js')) {
    try {
      return await nextResolve(specifier.slice(0, -3) + '.ts', context);
    } catch {}
  }
  return nextResolve(specifier, context);
}
`,
    );
    writeFileSync(
      workerPath,
      `import { register } from 'node:module';
register(${JSON.stringify(pathToFileURL(loaderPath).href)});
const { closeRateLimitStore, rateLimitMiddleware } = await import(${JSON.stringify(rateLimitUrl)});
let allowed = 0;
for (let index = 0; index < 20; index += 1) {
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json() { return this; }, setHeader() { return this; } };
  let continued = false;
  rateLimitMiddleware(
    { method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '203.0.113.8' } },
    response,
    () => { continued = true; },
  );
  if (continued) allowed += 1;
}
closeRateLimitStore();
process.stdout.write(String(allowed));
`,
    );

    const runWorker = () =>
      execFileAsync(process.execPath, [workerPath], {
        env: process.env,
        encoding: 'utf8',
      });
    const [first, second] = await Promise.all([runWorker(), runWorker()]);
    const allowed = Number(first.stdout) + Number(second.stdout);
    expect(allowed).toBe(30);
    expect(run('POST', { forwardedFor: '203.0.113.8' })).toEqual({ status: 429, continued: false });
  });
});
