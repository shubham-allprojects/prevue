import { nextProgressPercent, stageProgress } from './scan-progress.js';
import { ScanCancelledSignal, ScanControl } from './scan-control.js';

describe('scan progress helpers', () => {
  it('never decreases progress and never reports 100 before completion', () => {
    expect(nextProgressPercent(50, 40)).toBe(50);
    expect(nextProgressPercent(50, 80)).toBe(80);
    expect(nextProgressPercent(98, 100)).toBe(99);
  });

  it('maps stage completion into a bounded range', () => {
    expect(stageProgress(5, 49, 0, 10)).toBe(5);
    expect(stageProgress(5, 49, 10, 10)).toBe(49);
  });
});

describe('ScanControl', () => {
  it('waits at a checkpoint until resume and ignores repeated pause requests', async () => {
    const updates: Array<{ status: string }> = [];
    const prisma = {
      scan: {
        updateMany: async ({ data }: { data: { status: string } }) => {
          updates.push({ status: data.status });
          return { count: 1 };
        },
      },
    };
    const control = new ScanControl(prisma as never);
    control.bind('scan-1');
    control.requestPause('scan-1');
    control.requestPause('scan-1');

    const checkpoint = control.checkpoint('scan-1');
    await delay(20);
    expect(updates).toEqual([{ status: 'paused' }]);

    control.requestResume('scan-1');
    control.requestResume('scan-1');
    await checkpoint;
    expect(updates).toEqual([{ status: 'paused' }, { status: 'running' }]);
  });

  it('does not hang if cancel arrives before the pause waiter is registered', async () => {
    const holder: { control: ScanControl | null } = { control: null };
    const prisma = {
      scan: {
        updateMany: async () => {
          holder.control?.requestCancel('scan-1');
          return { count: 1 };
        },
      },
    };
    const control = new ScanControl(prisma as never);
    holder.control = control;
    control.bind('scan-1');
    control.requestPause('scan-1');
    await expect(control.checkpoint('scan-1')).rejects.toBeInstanceOf(ScanCancelledSignal);
  });

  it('wakes a paused checkpoint when the scan is cancelled', async () => {
    const prisma = {
      scan: {
        updateMany: async () => ({ count: 1 }),
      },
    };
    const control = new ScanControl(prisma as never);
    control.bind('scan-1');
    control.requestPause('scan-1');
    const checkpoint = control.checkpoint('scan-1');
    await delay(20);
    control.requestCancel('scan-1');
    await expect(checkpoint).rejects.toBeInstanceOf(ScanCancelledSignal);
  });
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
