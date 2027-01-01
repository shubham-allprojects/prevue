import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureStorageDirectories, getPrevueDataDir } from './storage-paths.js';

const LOCK_FILE = 'prevue-api.lock';
const SQLITE_BUSY = 5;
// Long enough for a previous process to finish exiting during a quick restart.
const WAIT_MS = 3000;

export class InstanceLockedError extends Error {
  constructor() {
    super(
      'Another Prevue API process is already using this data folder. Stop it before starting a new one.',
    );
    this.name = 'InstanceLockedError';
  }
}

// Lets one API process own the data folder. The operating system drops the lock if that process
// crashes, so a leftover lock file never blocks the next start.
@Injectable()
export class InstanceLock implements OnApplicationShutdown {
  private handle: DatabaseSync | null = null;
  private held = false;

  acquire(directory?: string, waitMs = WAIT_MS): void {
    if (this.handle !== null) {
      return;
    }
    if (directory === undefined) {
      ensureStorageDirectories();
    }
    const handle = new DatabaseSync(resolve(directory ?? getPrevueDataDir(), LOCK_FILE), {
      timeout: waitMs,
    });
    try {
      handle.exec('BEGIN EXCLUSIVE');
    } catch (error) {
      handle.close();
      throw (error as { errcode?: number }).errcode === SQLITE_BUSY
        ? new InstanceLockedError()
        : error;
    }
    this.handle = handle;
  }

  // Used when a worker did not stop in time. It may still write, so nobody else may take over before exit.
  holdUntilExit(): void {
    this.held = true;
  }

  release(): void {
    if (this.held) {
      return;
    }
    this.handle?.close();
    this.handle = null;
  }

  // Runs after every onModuleDestroy hook, when scan state has been saved.
  onApplicationShutdown(): void {
    this.release();
  }
}
