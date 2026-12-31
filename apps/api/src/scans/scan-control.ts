import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export class ScanCancelledSignal extends Error {
  constructor() {
    super('Scan was cancelled.');
    this.name = 'ScanCancelledSignal';
  }
}

@Injectable()
export class ScanControl {
  private scanId: string | null = null;
  private pauseRequested = false;
  private cancelled = false;
  private pausedAccumulatedMs = 0;
  private pauseStartedAt: number | null = null;
  private waiters: Array<() => void> = [];

  constructor(private readonly prisma: PrismaService) {}

  bind(scanId: string): void {
    this.scanId = scanId;
    this.pauseRequested = false;
    this.cancelled = false;
    this.pausedAccumulatedMs = 0;
    this.pauseStartedAt = null;
    this.waiters = [];
  }

  release(scanId: string): void {
    if (this.scanId !== scanId) {
      return;
    }
    this.scanId = null;
    this.pauseRequested = false;
    this.cancelled = false;
    this.pauseStartedAt = null;
    this.flushWaiters();
  }

  activeScanId(): string | null {
    return this.scanId;
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  isPauseRequested(): boolean {
    return this.pauseRequested;
  }

  requestPause(scanId: string): void {
    if (this.scanId !== scanId) {
      return;
    }
    this.pauseRequested = true;
  }

  requestResume(scanId: string): void {
    if (this.scanId !== scanId) {
      return;
    }
    this.pauseRequested = false;
    this.flushWaiters();
  }

  requestCancel(scanId: string): void {
    if (this.scanId !== null && this.scanId !== scanId) {
      return;
    }
    this.cancelled = true;
    this.pauseRequested = false;
    this.flushWaiters();
  }

  pausedDurationMs(): number {
    const currentPause =
      this.pauseStartedAt === null ? 0 : Math.max(0, Date.now() - this.pauseStartedAt);
    return this.pausedAccumulatedMs + currentPause;
  }

  throwIfCancelled(): void {
    if (this.cancelled) {
      throw new ScanCancelledSignal();
    }
  }

  async checkpoint(scanId: string): Promise<void> {
    this.throwIfCancelled();
    const boundScanId = this.scanId ?? scanId;
    if (boundScanId === null || !this.pauseRequested) {
      return;
    }

    await this.prisma.scan.updateMany({
      where: { id: boundScanId, status: 'running' },
      data: { status: 'paused' },
    });
    this.beginPauseClock();

    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
      if (this.cancelled || !this.pauseRequested || this.scanId !== boundScanId) {
        this.flushWaiters();
      }
    });

    this.endPauseClock();
    this.throwIfCancelled();

    await this.prisma.scan.updateMany({
      where: { id: boundScanId, status: 'paused' },
      data: { status: 'running' },
    });
  }

  private beginPauseClock(): void {
    if (this.pauseStartedAt === null) {
      this.pauseStartedAt = Date.now();
    }
  }

  private endPauseClock(): void {
    if (this.pauseStartedAt !== null) {
      this.pausedAccumulatedMs += Math.max(0, Date.now() - this.pauseStartedAt);
      this.pauseStartedAt = null;
    }
  }

  private flushWaiters(): void {
    const pending = this.waiters.splice(0, this.waiters.length);
    for (const waiter of pending) {
      waiter();
    }
  }
}
