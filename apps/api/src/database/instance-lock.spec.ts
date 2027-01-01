import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InstanceLock, InstanceLockedError } from './instance-lock.js';

describe('InstanceLock', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'prevue-lock-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('allows one owner at a time and frees the folder on release', () => {
    const first = new InstanceLock();
    const second = new InstanceLock();
    first.acquire(directory, 0);
    first.acquire(directory, 0);
    expect(() => second.acquire(directory, 50)).toThrow(InstanceLockedError);

    first.release();
    second.acquire(directory, 0);
    second.release();
  });

  it('keeps ownership when a worker did not stop', () => {
    const first = new InstanceLock();
    first.acquire(directory, 0);
    first.holdUntilExit();
    first.onApplicationShutdown();
    expect(() => new InstanceLock().acquire(directory, 50)).toThrow(InstanceLockedError);

    (first as unknown as { held: boolean }).held = false;
    first.release();
  });

  it('is freed when the owning process is killed', async () => {
    const script = `
      const { DatabaseSync } = require('node:sqlite');
      globalThis.lock = new DatabaseSync(process.argv[1]);
      lock.exec('BEGIN EXCLUSIVE');
      console.log('ready');
      setInterval(() => lock, 1000);`;
    const owner = spawn(process.execPath, ['-e', script, join(directory, 'prevue-api.lock')]);
    await once(owner.stdout, 'data');
    const lock = new InstanceLock();
    expect(() => lock.acquire(directory, 50)).toThrow(InstanceLockedError);

    owner.kill('SIGKILL');
    await once(owner, 'exit');
    lock.acquire(directory, 3000);
    lock.release();
  });
});
