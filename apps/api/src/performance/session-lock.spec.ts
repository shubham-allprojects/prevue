import { LighthouseSessionLock } from './session-lock.js';

describe('Lighthouse session lock', () => {
  it('runs Lighthouse work one session at a time', async () => {
    const lock = new LighthouseSessionLock();
    const order: number[] = [];
    let concurrent = 0;
    let maxConcurrent = 0;

    const task = async (id: number) =>
      lock.runExclusive(async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        order.push(id);
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        concurrent -= 1;
      });

    await Promise.all([task(1), task(2), task(3)]);
    expect(maxConcurrent).toBe(1);
    expect(order).toEqual([1, 2, 3]);
    expect(lock.activeSessions).toBe(0);
  });
});
